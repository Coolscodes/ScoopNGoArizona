// The daily visit generator, run for real against an in-memory database.
import './env';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POST } from '../app/api/jobs/generate/route';
import { PATCH } from '../app/api/clients/[id]/route';
import { isHeldForCard } from '../lib/card-hold';
import { addDaysISO, mondayOfISO } from '../lib/signup-plan';
import { todayISO } from '../lib/format';

// supabase-js wants a WebSocket to exist, which Node 20 lacks. Nothing opens one.
(globalThis as { WebSocket?: unknown }).WebSocket ??= class {};
process.env.CRON_SECRET = 'test-cron';

type Row = Record<string, any>;
let db: Record<string, Row[]> = {};
let n = 0;

function matches(r: Row, key: string, expr: string): boolean {
  if (expr === 'not.is.null') return r[key] != null;
  const [, op, v] = expr.match(/^(\w+)\.(.*)$/)!;
  const mine = String(r[key]);
  if (op === 'eq') return mine === v;
  if (op === 'neq') return mine !== v;
  if (op === 'gte') return mine >= v;
  throw new Error(`test database: no ${op}`);
}

globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  const u = new URL(String(url));
  assert.equal(u.host, 'supabase.test');
  const table = (db[u.pathname.split('/').pop()!] ??= []);
  const method = init?.method ?? 'GET';
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  const filters = Array.from(u.searchParams).filter(([k]) => !['select', 'limit', 'order'].includes(k));
  let hits = table.filter((r) => filters.every(([k, v]) => matches(r, k, v)));
  if (method === 'POST') table.push(...(hits = [{ id: `n${++n}`, ...body }]));
  if (method === 'PATCH') hits.forEach((r) => Object.assign(r, body));
  const one = new Headers(init?.headers).get('accept')?.includes('pgrst.object');
  return new Response(JSON.stringify(one ? hits[0] : hits), { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

const today = todayISO();
const plus = (d: number) => addDaysISO(today, d);
const client = (over: Row = {}): Row => ({
  id: 'c1', active: true, frequency_weeks: 1, flags: [], next_visit_date: plus(1), stripe_payment_method_id: 'pm_1', ...over,
});
const run = async () => {
  const res = await POST(new Request('http://hq.test', { method: 'POST', headers: { 'x-cron-secret': 'test-cron' } }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.failed, []);
  return body;
};
const days = () => db.appointments.filter((a) => a.status === 'scheduled').map((a) => a.scheduled_at).sort();

test('a month is booked, and a second run changes nothing', async () => {
  db = { customers: [client(), client({ id: 'c2', frequency_weeks: 2 })], appointments: [], invoices: [] };
  await run();
  const of = (id: string) => db.appointments.filter((a) => a.customer_id === id).map((a) => a.scheduled_at);
  assert.deepEqual(of('c1'), [1, 8, 15, 22, 29].map(plus));
  assert.deepEqual(of('c2'), [1, 15, 29].map(plus));
  assert.equal((await run()).created.length, 0);
});

test('no card means no visits, unless they are flagged as not needing one', async () => {
  db = {
    customers: [client({ stripe_payment_method_id: null }), client({ id: 'c2', stripe_payment_method_id: null, flags: ['No Card Needed'] })],
    appointments: [],
    invoices: [],
  };
  const r = await run();
  assert.deepEqual(r.held, [{ customer_id: 'c1', next_visit_date: plus(1) }]);
  assert.ok(db.appointments.length && db.appointments.every((a) => a.customer_id === 'c2'));
  assert.equal(isHeldForCard({ flags: ['bill monthly'], stripe_payment_method_id: undefined }), true);
});

test('saving a card later starts them on the next regular day, free visit included', async () => {
  const monday = mondayOfISO(plus(-3));
  db = {
    customers: [client({ stripe_payment_method_id: null, next_visit_date: plus(-3) })],
    appointments: [],
    invoices: [{ id: 'i1', customer_id: 'c1', period_start: monday, due_date: plus(-3), amount: 0, status: 'paid', notes: 'first visit free (signup offer)' }],
  };
  await run();
  assert.equal(db.customers[0].next_visit_date, plus(4));
  assert.equal(db.invoices[0].due_date, plus(4));
  db.customers[0].stripe_payment_method_id = 'pm_1';
  await run();
  assert.equal(days()[0], plus(4));
});

test('changing how often rebuilds the booked month and keeps extra visits', async () => {
  db = { customers: [client()], appointments: [], invoices: [] };
  await run();
  db.appointments.push({ id: 'extra', customer_id: 'c1', scheduled_at: plus(4), status: 'scheduled' });
  const patch = (frequency_weeks: number) =>
    PATCH(new Request('http://hq.test', { method: 'PATCH', body: JSON.stringify({ frequency_weeks, active: true }) }), { params: { id: 'c1' } });
  assert.equal((await patch(2)).status, 200);
  await run();
  assert.deepEqual(days(), [1, 4, 15, 29].map(plus));
  assert.equal((await patch(1)).status, 200);
  await run();
  assert.deepEqual(days(), [1, 4, 8, 15, 22, 29].map(plus));
});

// The signup link that does not expire. Stripe and the database are faked.
import './env';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { POST } from '../app/api/signup/start/route';
import { firstVisitFor } from '../lib/signup-link';
import { stripe } from '../lib/stripe';
import { addDaysISO } from '../lib/signup-plan';
import { todayISO } from '../lib/format';

(globalThis as { WebSocket?: unknown }).WebSocket ??= class {};
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';

const TODAY = todayISO();
let customer: any, sessions: any[], payments: any[], visits: any[], created: any[], expired: string[], paymentQuery: string;
const session = (over: any = {}) => ({
  id: 'cs_1', created: 1000, status: 'expired', payment_status: 'unpaid', url: null, payment_intent: null,
  metadata: { signup: 'true', signup_amount: '50', covered_visits: '3', free_visits: '1', first_visit: addDaysISO(TODAY, 3) },
  ...over,
});

beforeEach(() => {
  customer = { id: 'c1', first_name: 'Sam', active: true, stripe_customer_id: 'cus_1', frequency_weeks: 2, price_per_visit: 25, portal_token: 'tok' };
  sessions = [session()];
  payments = []; visits = []; created = []; expired = []; paymentQuery = '';
  const cs = (stripe() as any).checkout.sessions;
  cs.list = async () => ({ data: sessions });
  cs.expire = async (id: string) => { expired.push(id); };
  cs.create = async (args: any) => { created.push(args); return { url: 'https://stripe.test/new' }; };
});

globalThis.fetch = (async (input: unknown) => {
  const url = new URL(String(input));
  assert.equal(url.hostname, 'supabase.test');
  const table = url.pathname.split('/').pop();
  if (table === 'payments') paymentQuery = decodeURIComponent(url.search);
  const body =
    table === 'customers' ? (url.searchParams.get('portal_token') === `eq.${customer.portal_token}` ? [customer] : [])
    : table === 'payments' ? payments : visits;
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

async function tap(token: unknown = 'tok') {
  const res = await POST(new Request('http://hq.test', { method: 'POST', body: JSON.stringify({ token, amount: 1 }) }));
  return { status: res.status, body: await res.json() };
}

test('an expired page is replaced with the same offer, whatever the browser asks for', async () => {
  assert.deepEqual(await tap(), { status: 200, body: { url: 'https://stripe.test/new' } });
  assert.equal(created[0].line_items[0].price_data.unit_amount, 5000);
  assert.equal(created[0].payment_intent_data.setup_future_usage, 'off_session');
  const m = created[0].metadata;
  assert.deepEqual([m.customer_id, m.signup, m.signup_amount, m.covered_visits, m.free_visits, m.first_visit],
    ['c1', 'true', '50', '3', '1', addDaysISO(TODAY, 3)]);
  assert.match(created[0].cancel_url, /\/start\/tok$/);
});

test('a page still open is reused, so two taps do not make two', async () => {
  sessions = [session({ status: 'open', url: 'https://stripe.test/open' })];
  assert.equal((await tap()).body.url, 'https://stripe.test/open');
  assert.equal(created.length, 0);
});

test('a first visit that passed moves forward and turns the old page off', async () => {
  const old = session().metadata;
  sessions = [session({ status: 'open', url: 'https://stripe.test/open', metadata: { ...old, first_visit: addDaysISO(TODAY, -1) } })];
  assert.equal((await tap()).status, 200);
  assert.deepEqual(expired, ['cs_1']);
  assert.equal(created[0].metadata.first_visit, addDaysISO(TODAY, 13));
  assert.equal(firstVisitFor('2026-12-30', 1, '2027-01-01', true), '2026-12-30'); // it happened, so it stays
});

test('nobody can pay twice, by card or after paying in cash', async () => {
  sessions = [session({ status: 'complete', payment_status: 'paid' })];
  assert.equal((await tap()).status, 409);
  sessions = [session({ status: 'open', url: 'https://stripe.test/open' })];
  payments = [{ id: 'p1' }];
  assert.equal((await tap()).status, 409);
  assert.match(paymentQuery, /customer_id=eq\.c1/);
  assert.match(paymentQuery, /created_at=gte\.1970-01-01T00:16:40/);
  assert.equal(created.length, 0);
});

test('a wrong code, an archived client or no offer opens nothing', async () => {
  for (const t of ['nope', '', null, { a: 1 }]) assert.equal((await tap(t)).status, 404);
  customer.active = false;
  assert.equal((await tap()).status, 404);
  customer.active = true;
  sessions = [];
  assert.equal((await tap()).status, 404);
  assert.equal(created.length, 0);
});

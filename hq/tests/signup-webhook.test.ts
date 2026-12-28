// Paid signup links reaching the books through the Stripe webhook. Every network
// call is faked: no Stripe, no database.
import './env';
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { coveredVisits } from '../lib/signup-plan';

type Row = Record<string, any>;
let invoices: Row[];
let payments: Row[];
let customers: Row[];
let failPayments: boolean;
const realFetch = globalThis.fetch;
const realError = console.error;
const realSecret = process.env.STRIPE_WEBHOOK_SECRET;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  invoices = [];
  payments = [];
  customers = [{ id: 'c1', frequency_weeks: 2 }];
  failPayments = false;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  console.error = () => {};
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    const method = init.method || 'GET';
    if (url.hostname === 'api.stripe.com') return json({ id: 'x', payment_method: 'pm_1' });
    assert.ok(url.hostname.endsWith('.supabase.co'), `unexpected call to ${url.hostname}`);
    const table = url.pathname.split('/').pop();
    const body = init.body ? JSON.parse(init.body) : null;
    const id = url.searchParams.get('id')?.replace('eq.', '');
    if (table === 'customers') {
      return method === 'GET' ? json(customers.filter((c) => c.id === id)) : new Response(null, { status: 204 });
    }
    if (table === 'payments') {
      if (method === 'GET') {
        const pi = url.searchParams.get('notes')!.replace('like.', '').replaceAll('*', '');
        return json(payments.filter((p) => p.notes.includes(pi)));
      }
      if (failPayments) return json({ message: 'down' }, 503);
      payments.push(body);
      return json([body], 201);
    }
    if (method === 'GET') return json(invoices);
    if (method === 'PATCH') {
      Object.assign(invoices.find((i) => i.id === id)!, body);
      return new Response(null, { status: 204 });
    }
    const row = { id: `inv${invoices.length + 1}`, ...body };
    invoices.push(row);
    return json([row], 201);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
  if (realSecret !== undefined) process.env.STRIPE_WEBHOOK_SECRET = realSecret;
});

async function pay(meta: Row = {}): Promise<number> {
  const file = pathToFileURL(path.resolve(__dirname, '../../api/stripe-webhook.js')).href;
  const mod: any = await import(file);
  const handler = typeof mod.default === 'function' ? mod.default : mod.default.default;
  const event = {
    type: 'checkout.session.completed',
    data: {
      object: {
        mode: 'payment', payment_status: 'paid', customer: 'cus_1', payment_intent: 'pi_1', amount_total: 5000,
        metadata: {
          signup: 'true', customer_id: 'c1', signup_amount: '50', covered_visits: '3',
          free_visits: '1', first_visit: '2026-12-23', ...meta,
        },
      },
    },
  };
  const req: any = Readable.from([JSON.stringify(event)]);
  req.method = 'POST';
  req.headers = {};
  let status = 0;
  const res: any = { status(s: number) { status = s; return res; }, json() { return res; }, end() { return res; } };
  await handler(req, res);
  return status;
}

test('a paid signup books the same weeks HQ would, free week already there', async () => {
  invoices = [{ id: 'free', period_start: '2026-12-21', status: 'paid', amount: 0 }];
  assert.equal(await pay(), 200);
  assert.deepEqual(invoices.slice(1).map((i) => [i.period_start, i.amount, i.status]), [
    ['2027-01-04', 25, 'paid'],
    ['2027-01-18', 25, 'paid'],
  ]);
  assert.equal(payments.length, 2);
});

test('weeks, amounts and labels match hq/lib/signup-plan', async () => {
  for (const [freq, covered, free, total, first] of [
    [1, 4, 1, 50, '2026-12-27'],
    [2, 3, 0, 69, '2026-12-23'],
    [4, 2, 1, 45.01, '2027-03-01'],
  ] as [number, number, number, number, string][]) {
    invoices = [];
    payments = [];
    customers = [{ id: 'c1', frequency_weeks: freq }];
    await pay({ signup_amount: String(total), covered_visits: String(covered), free_visits: String(free), first_visit: first });
    const want = coveredVisits(first, {
      price_per_visit: 20, frequency_weeks: freq, covered_visits: covered, free_visits: free, signup_total: total,
    });
    assert.deepEqual(
      invoices.map((i) => [i.due_date, i.period_start, i.period_end, i.amount]),
      want.map((w) => [w.visitDate, w.periodStart, w.periodEnd, w.amount])
    );
    invoices.forEach((inv, i) => assert.ok(inv.notes.startsWith(`Week of ${want[i].weekLabel},`)));
  }
});

test('a repeated event records nothing new, even after a visit was moved', async () => {
  await pay();
  invoices[1].period_start = '2027-01-11';
  assert.equal(await pay(), 200);
  assert.equal(invoices.length, 3);
  assert.equal(payments.length, 2);
});

test('an open invoice for a covered week is paid, not duplicated', async () => {
  invoices = [{ id: 'open', period_start: '2027-01-04', status: 'sent', amount: 25 }];
  await pay();
  assert.equal(invoices.filter((i) => i.period_start === '2027-01-04').length, 1);
  assert.equal(invoices[0].status, 'paid');
});

test('a failed write asks Stripe to retry, and the retry finishes the job', async () => {
  failPayments = true;
  assert.equal(await pay(), 500);
  failPayments = false;
  assert.equal(await pay(), 200);
  assert.equal(payments.reduce((s, p) => s + p.amount, 0), 50);
  assert.equal(invoices.length, 3);
  assert.ok(invoices.every((i) => i.status === 'paid'));
});

test('a payment that is not an HQ signup books nothing', async () => {
  await pay({ signup: 'false' });
  assert.equal(invoices.length, 0);
});

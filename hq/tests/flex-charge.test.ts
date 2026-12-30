// A month, tip or extra charge at any amount. Stripe and the database are faked.
import './env';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { splitMonth } from '../lib/charge-split';
import { chargeFlexible } from '../lib/flex-charge';
import type { MonthlyBill } from '../lib/monthly-billing';
import { supabaseServer } from '../lib/supabase';

(globalThis as { WebSocket?: unknown }).WebSocket ??= class {};

type Row = Record<string, any>;
let invoices: Row[] = [];
let payments: Row[] = [];
let emails: Row[] = [];
let charges: { params: Row; options: Row }[] = [];
let decline = false;
beforeEach(() => { invoices = []; payments = []; emails = []; charges = []; decline = false; });

globalThis.fetch = (async (input: unknown, init: RequestInit = {}) => {
  const url = new URL(String(input));
  const body = init.body ? JSON.parse(String(init.body)) : null;
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
  if (url.hostname === 'api.resend.com') { emails.push(body); return json({ id: 'e1' }); }
  assert.equal(url.hostname, 'supabase.test');
  const table = url.pathname.split('/').pop();
  if ((init.method ?? 'GET') === 'GET') {
    const pi = url.searchParams.get('stripe_payment_intent_id')?.replace('eq.', '');
    return json(pi ? invoices.filter((i) => i.stripe_payment_intent_id === pi && !i.period_start) : invoices);
  }
  if (table === 'payments') { payments.push(body); return json(null, 201); }
  const row = { id: `i${invoices.length + 1}`, ...body };
  invoices.push(row);
  return json(row, 201);
}) as typeof fetch;

const sk = {
  customers: { retrieve: async () => ({ invoice_settings: { default_payment_method: 'pm_1' } }) },
  paymentIntents: {
    create: async (params: Row, options: Row) => {
      charges.push({ params, options });
      if (decline) throw new Error('Your card was declined.');
      return { id: 'pi_1', status: 'succeeded' };
    },
  },
} as any;
const client = { id: 'c1', first_name: 'Pat', last_name: 'Lee', email: 'pat@example.com', stripe_customer_id: 'cus_1', price_per_visit: 15 } as any;
const dates = ['2026-12-30', '2027-01-04', '2027-01-13', '2027-01-18', '2027-01-27'];
const mondays = ['2026-12-28', '2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25'];
const bill = {
  month: '2027-01', label: 'January 2027', price: 15, amount: 75, visitDates: dates, carriedOver: ['2026-12-30'],
  weeks: dates.map((visitDate, i) => ({ visitDate, periodStart: mondays[i], periodEnd: mondays[i], weekLabel: mondays[i], amount: 15, free: false })),
} as MonthlyBill;
const run = (o: Partial<Parameters<typeof chargeFlexible>[3]>) =>
  chargeFlexible(supabaseServer(), sk, client, { amount: 90, what: 'month', runId: 'run12345', bill, ...o });
const sum = (rows: Row[]) => rows.reduce((t, r) => t + r.amount, 0);

test('an amount fills whole visits first', () => {
  assert.deepEqual(splitMonth(5, 15, 90), { covered: 5, left: 15 });
  assert.deepEqual(splitMonth(5, 15, 75), { covered: 5, left: 0 });
  assert.deepEqual(splitMonth(5, 15, 40), { covered: 2, left: 10 });
  assert.deepEqual(splitMonth(5, 17.5, 52.5), { covered: 3, left: 0 });
  assert.deepEqual(splitMonth(0, 15, 20), { covered: 0, left: 20 });
});

test('five visits and a tip are one card charge, and the books add up', async () => {
  const r = await run({});
  assert.deepEqual([r.status, (r as any).amount, (r as any).reason], ['charged', 90, undefined]);
  assert.equal(charges.length, 1);
  assert.equal(charges[0].params.amount, 9000);
  assert.equal(charges[0].options.idempotencyKey, 'flex-run12345-c1');
  assert.deepEqual(invoices.filter((i) => i.period_start).map((i) => [i.period_start, i.amount, i.status]), mondays.map((m) => [m, 15, 'paid']));
  const tip = invoices.filter((i) => !i.period_start);
  assert.equal(tip.length, 1);
  assert.equal(tip[0].amount, 15);
  assert.match(tip[0].notes, /^Tip/);
  assert.equal(sum(invoices), 90);
  assert.equal(sum(payments), 90);
  assert.equal(emails.length, 1);
  assert.match(emails[0].text, /Amount paid: \$90\.00/);
  assert.match(emails[0].text, /Tip included: \$15\.00/);
});

test('less than the month covers the oldest visits and leaves the rest unpaid', async () => {
  await run({ amount: 40 });
  assert.deepEqual(invoices.filter((i) => i.period_start).map((i) => i.period_start), mondays.slice(0, 2));
  assert.match(invoices.find((i) => !i.period_start)!.notes, /^Extra charge/);
  assert.equal(sum(invoices), 40);
});

test('a tip or extra never marks a week paid, and a retry is not booked twice', async () => {
  await run({ amount: 20, what: 'tip', bill: undefined });
  await run({ amount: 20, what: 'tip', bill: undefined });
  assert.equal(invoices.length, 1);
  assert.equal(invoices[0].period_start, undefined);
  assert.equal(charges[0].options.idempotencyKey, charges[1].options.idempotencyKey);
});

test('a declined card records nothing', async () => {
  decline = true;
  const r = await run({});
  assert.deepEqual([r.status, (r as any).reason], ['failed', 'Your card was declined.']);
  assert.equal(invoices.length + payments.length + emails.length, 0);
});

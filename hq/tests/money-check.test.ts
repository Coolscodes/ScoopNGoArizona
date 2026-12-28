// The Money check rules. No network, no database.
import './env';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMoneyCheck, type MoneyInvoice } from '../lib/money-check';

const client = (over = {}) => ({
  id: 'c1', first_name: 'Pat', last_name: 'Lee', active: true, price_per_visit: 20, frequency_weeks: 1,
  flags: [], stripe_customer_id: 'cus_1', stripe_payment_method_id: 'pm_1', ...over,
});
const inv = (week: string, amount: number, over: Partial<MoneyInvoice> = {}): MoneyInvoice => ({
  customer_id: 'c1', period_start: week, due_date: week, amount, status: 'paid', notes: '', payments: [], ...over,
});
const pay = (amount: number, notes = 'Marked paid in HQ', method = 'card') => ({ amount, method, paid_at: '2026-12-26T18:00:00Z', notes });
const visit = (day: string, status = 'completed') => ({ customer_id: 'c1', scheduled_at: day, status });
const charge = (net: number, pi = 'pi_A') => ({ payment_intent: pi, customer: 'cus_1', net, created: '2026-12-20' });
const run = (over: object) =>
  buildMoneyCheck({ today: '2026-12-28', customers: [client()], invoices: [], visits: [], charges: [], ...over });
const kinds = (r: ReturnType<typeof run>) => r.problems.map((p) => p.kind);

test('a signup paid in Stripe but not booked is caught', () => {
  assert.deepEqual(kinds(run({ charges: [charge(50)] })), ['not_in_hq']);
  assert.match(run({ charges: [charge(50)] }).problems[0].text, /pick the first day/);
  assert.match(run({ charges: [charge(50)], visits: [visit('2026-12-30', 'scheduled')] }).problems[0].text, /not recorded here/);
  assert.deepEqual(kinds(run({ charges: [charge(50)], invoices: [inv('2026-12-28', 50, { payments: [pay(50, 'Stripe pi_A')] })] })).filter((k) => k === 'not_in_hq'), []);
});

test('card money marked by hand explains a charge once, and no more', () => {
  const invoices = [inv('2026-12-21', 20, { payments: [pay(20)] })];
  assert.deepEqual(kinds(run({ charges: [charge(20)], invoices })), []);
  assert.deepEqual(kinds(run({ charges: [], invoices })), ['not_in_stripe']);
  assert.deepEqual(kinds(run({ charges: null, invoices })), []);
});

test('a refund that is still on the books is caught', () => {
  const invoices = [inv('2026-12-21', 20, { payments: [pay(20, 'Stripe pi_A')] })];
  assert.deepEqual(kinds(run({ charges: [charge(0)], invoices })), ['over_recorded']);
});

test('finished visits need a bill, except for monthly clients', () => {
  assert.deepEqual(kinds(run({ visits: [visit('2026-12-23')] })), ['unbilled_visit']);
  assert.deepEqual(kinds(run({ visits: [visit('2026-12-23')], customers: [client({ flags: ['bill monthly'] })] })), []);
  assert.deepEqual(kinds(run({ visits: [visit('2026-12-23')], invoices: [inv('2026-12-21', 0)] })), []);
});

test('paid skips, lump sums and inactive clients on the route are caught', () => {
  assert.deepEqual(kinds(run({ visits: [visit('2026-12-23', 'skipped')], invoices: [inv('2026-12-21', 20)] })), ['paid_skip']);
  assert.deepEqual(kinds(run({ invoices: [inv('2026-12-14', 60)] })), ['lump_sum']);
  assert.deepEqual(kinds(run({ invoices: [inv('2026-12-14', 40, { notes: 'charged to card on file, includes $20 Christmas tip' })] })), []);
  assert.deepEqual(kinds(run({ invoices: [inv('2026-12-14', 60, { notes: 'includes $5 tip' })] })), ['lump_sum']);
  assert.deepEqual(kinds(run({ customers: [client({ active: false })], visits: [visit('2027-01-01', 'scheduled')] })), ['inactive_visit']);
});

test('prepaid visits are listed with the first regular charge', () => {
  const invoices = [
    inv('2026-12-28', 20, { due_date: '2026-12-30', notes: 'prepaid in the $40.00 signup' }),
    inv('2027-01-04', 20, { due_date: '2027-01-06', notes: 'prepaid in the $40.00 signup' }),
  ];
  const r = run({ invoices, visits: [visit('2026-12-30', 'scheduled')] });
  assert.deepEqual(r.prepaid.map((p) => [p.visits, p.firstCharge]), [[['2026-12-30', '2027-01-06'], '2027-01-13']]);
  const used = run({ invoices, visits: [visit('2026-12-30')] });
  assert.deepEqual(used.prepaid[0].visits, ['2027-01-06']);
});

test('a free first visit with no way to pay after it is flagged', () => {
  const free = inv('2026-12-28', 0, { notes: 'Week of Dec 28, first visit free (signup offer)' });
  assert.deepEqual(kinds(run({ customers: [client({ stripe_payment_method_id: null })], invoices: [free] })), ['after_free']);
  assert.deepEqual(kinds(run({ invoices: [free] })), []);
});

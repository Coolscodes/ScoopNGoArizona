// Skipping a visit and turning a client inactive. The database is a small
// in-memory stand-in, so nothing here can touch real clients.
import './env';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moneyAfterSkip, moneyAfterUnskip } from '../lib/skip-visit';
import { afterArchive, afterReturn, nextVisitOnReturn } from '../lib/archive-client';

type Row = Record<string, any>;
function fakeDb(tables: Record<string, Row[]>): any {
  return {
    from(name: string) {
      let patch: Row | null = null;
      let one = false;
      const tests: ((r: Row) => boolean)[] = [];
      const q: any = {
        select: () => q,
        update: (p: Row) => ((patch = p), q),
        eq: (k: string, v: unknown) => (tests.push((r) => r[k] === v), q),
        gte: (k: string, v: string) => (tests.push((r) => r[k] >= v), q),
        single: () => ((one = true), q),
        maybeSingle: () => ((one = true), q),
        then: (ok: any, no: any) => {
          const hits = (tables[name] ?? []).filter((r) => tests.every((t) => t(r)));
          const rows = hits.map((r) => ({ ...r, ...patch })); // copies, like a real database
          if (patch) hits.forEach((r) => Object.assign(r, patch));
          return Promise.resolve({ data: one ? rows[0] ?? null : rows, error: null }).then(ok, no);
        },
      };
      return q;
    },
  };
}
const visit = (id: string, day: string, status = 'scheduled') => ({ id, customer_id: 'c1', scheduled_at: day, status });
const invoice = (id: string, week: string, amount: number, status: string, notes = '') => ({
  id, customer_id: 'c1', period_start: week, period_end: null, due_date: week, amount, status, notes,
});
const world = (over: Row = {}) => ({
  customers: [{ id: 'c1', active: true, frequency_weeks: 1, flags: [], next_visit_date: '2027-01-13', ...over.customer }],
  appointments: over.visits ?? [],
  invoices: over.invoices ?? [],
});
const skipped = visit('v1', '2026-12-30', 'skipped');

test('skipping an unpaid week clears its bill, and undo puts it back', async () => {
  const w = world({ visits: [skipped], invoices: [invoice('i1', '2026-12-28', 20, 'sent')] });
  const r = await moneyAfterSkip(fakeDb(w), skipped);
  assert.equal(r.message, 'Cleared the $20 bill for that week.');
  assert.deepEqual([w.invoices[0].status, w.invoices[0].amount], ['paid', 0]);
  await moneyAfterUnskip(fakeDb(w), skipped);
  assert.deepEqual([w.invoices[0].status, w.invoices[0].amount], ['sent', 20]);
});

test('a prepaid week moves past weeks already paid, and undo brings it back', async () => {
  const w = world({
    visits: [skipped, visit('v2', '2027-01-06')],
    invoices: [
      invoice('i1', '2026-12-28', 20, 'paid', 'Week of Dec 28 to Jan 3, 2026, prepaid in the $40.00 signup'),
      invoice('i2', '2027-01-04', 20, 'paid', 'prepaid'),
    ],
  });
  const r = await moneyAfterSkip(fakeDb(w), skipped);
  assert.equal(r.action, 'moved');
  assert.deepEqual([w.invoices[0].period_start, w.invoices[0].due_date], ['2027-01-11', '2027-01-13']);
  assert.match(w.invoices[0].notes, /prepaid in the \$40\.00 signup \(moved from 2026-12-30, skipped\)$/);
  await moneyAfterUnskip(fakeDb(w), skipped);
  assert.equal(w.invoices[0].period_start, '2026-12-28');
  assert.doesNotMatch(w.invoices[0].notes, /moved from/);
});

test('every other week clients move two weeks, onto a booked visit when there is one', async () => {
  const paid = () => [invoice('i1', '2026-12-28', 30, 'paid', 'prepaid')];
  const a = world({ customer: { frequency_weeks: 2 }, visits: [skipped], invoices: paid() });
  await moneyAfterSkip(fakeDb(a), skipped);
  assert.equal(a.invoices[0].due_date, '2027-01-13');
  const b = world({ customer: { frequency_weeks: 2 }, visits: [skipped, visit('v2', '2027-01-08')], invoices: paid() });
  await moneyAfterSkip(fakeDb(b), skipped);
  assert.equal(b.invoices[0].due_date, '2027-01-08');
});

test('a free first visit moves too', async () => {
  const w = world({ visits: [skipped], invoices: [invoice('i1', '2026-12-28', 0, 'paid', 'first visit free (signup offer)')] });
  assert.equal((await moneyAfterSkip(fakeDb(w), skipped)).message, 'Moved their free visit to Jan 6.');
});

test('monthly clients, and weeks with another visit, are left alone', async () => {
  const bill = () => [invoice('i1', '2026-12-28', 20, 'sent')];
  const monthly = world({ customer: { flags: ['bill monthly'] }, visits: [skipped], invoices: bill() });
  assert.equal((await moneyAfterSkip(fakeDb(monthly), skipped)).action, 'none');
  const twice = world({ visits: [skipped, visit('v2', '2027-01-01')], invoices: bill() });
  assert.equal((await moneyAfterSkip(fakeDb(twice), skipped)).action, 'none');
  assert.equal(twice.invoices[0].amount, 20);
});

test('going inactive clears what is ahead and keeps what is owed', async () => {
  const w = world({
    visits: [visit('v0', '2026-12-23', 'completed'), visit('v1', '2026-12-30'), visit('v2', '2027-01-06')],
    invoices: [
      invoice('old', '2026-12-21', 20, 'sent'),
      invoice('now', '2026-12-28', 20, 'sent'),
      invoice('pre', '2027-01-04', 20, 'paid', 'prepaid'),
    ],
  });
  const lines = await afterArchive(fakeDb(w), 'c1', '2026-12-29');
  assert.deepEqual(lines, [
    'Took 2 upcoming visits off the route.',
    'They still have $20 prepaid, so decide on a refund.',
    'They still owe $20 for past weeks.',
  ]);
  assert.deepEqual(w.appointments.map((v: Row) => v.status), ['completed', 'cancelled', 'cancelled']);
  assert.deepEqual(w.invoices.map((i: Row) => i.amount), [20, 0, 20]);
  assert.equal(w.customers[0].next_visit_date, '2026-12-30');
  await afterReturn(fakeDb(w), 'c1', '2026-12-29');
  assert.deepEqual([w.invoices[1].status, w.invoices[1].amount], ['sent', 20]);
});

test('a visit done this week is still owed after going inactive', async () => {
  const w = world({ visits: [visit('v0', '2026-12-28', 'completed')], invoices: [invoice('i1', '2026-12-28', 20, 'sent')] });
  assert.deepEqual(await afterArchive(fakeDb(w), 'c1', '2026-12-29'), ['They still owe $20 for past weeks.']);
});

test('coming back keeps their day and rhythm without inventing missed visits', () => {
  assert.equal(nextVisitOnReturn('2026-10-07', 2, '2026-12-29'), '2026-12-30');
  assert.equal(nextVisitOnReturn('2027-01-06', 1, '2026-12-29'), null);
  assert.equal(nextVisitOnReturn(null, 1, '2026-12-29'), null);
});

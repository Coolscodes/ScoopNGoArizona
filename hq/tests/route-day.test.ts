// Service day counting and the Route work screen. No network, no database.
import './env';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countVisitsByWeek, serviceDay } from '../lib/visits';
import { weekOfDate } from '../lib/charge-core';
import { allDoneText, callUrl, daySummary, methodLabel, navigateUrl, onMyWayText, payGroups, payState, settledLabel, textUrl } from '../lib/route-day';

const stop = { status: 'scheduled', price: 20, invoice: null, has_card: true, bills_monthly: false };

test('a visit belongs to its scheduled day, not when Done was pressed', () => {
  const log = { completed_at: '2026-12-22T18:00:00Z', appointments: { scheduled_at: '2026-12-16' } };
  assert.equal(serviceDay(log), '2026-12-16');
  assert.equal(serviceDay({ ...log, appointments: [{ scheduled_at: '2026-12-16' }] }), '2026-12-16');
});

test('a log with no appointment uses the Phoenix day', () => {
  assert.equal(serviceDay({ completed_at: '2026-12-21T03:00:00Z', appointments: null }), '2026-12-20');
});

test('weeks run Monday to Sunday and carry flagged visits', () => {
  const out = countVisitsByWeek(
    [
      { id: 'a', scheduled_at: '2026-12-14' },
      { id: 'b', scheduled_at: '2026-12-20' },
      { id: 'c', scheduled_at: '2026-12-21' },
    ],
    new Set(['b'])
  );
  assert.deepEqual(out.get('2026-12-14'), { count: 2, issues: 1 });
  assert.deepEqual(out.get('2026-12-21'), { count: 1, issues: 0 });
});

test('a stop bills the week it was scheduled in, across a year end', () => {
  assert.equal(weekOfDate('2026-12-20').periodStart, '2026-12-14');
  assert.equal(weekOfDate('2027-01-01').periodStart, '2026-12-28');
});

test('pay state never offers to charge a paid, monthly, cardless or unpriced stop', () => {
  assert.deepEqual(payState(stop), { kind: 'chargeable', amount: 20 });
  assert.deepEqual(payState({ ...stop, invoice: { status: 'sent', amount: 35 } }), { kind: 'chargeable', amount: 35 });
  assert.equal(payState({ ...stop, invoice: { status: 'paid', amount: 20 } }).kind, 'paid');
  assert.equal(payState({ ...stop, bills_monthly: true }).kind, 'monthly');
  assert.equal(payState({ ...stop, has_card: false }).kind, 'no_card');
  assert.equal(payState({ ...stop, price: 0 }).kind, 'no_price');
});

test('the day summary leaves out skipped stops', () => {
  const s = daySummary([
    { ...stop, status: 'completed', invoice: { status: 'paid', amount: 25 } },
    { ...stop, status: 'completed' },
    { ...stop, status: 'completed', bills_monthly: true },
    stop,
    { ...stop, status: 'skipped' },
  ]);
  assert.deepEqual(s, { left: 1, done: 3, total: 4, earned: 65, dayValue: 85, collected: 25, toCollect: 20 });
});

test('everyone on the day lands in one pay group, and the paid ones add up to collected', () => {
  const day = [
    { ...stop, id: 'card', status: 'completed', invoice: { status: 'paid', amount: 25, method: 'card' } },
    { ...stop, id: 'prepaid', invoice: { status: 'paid', amount: 20 } },
    { ...stop, id: 'free', invoice: { status: 'paid', amount: 0 } },
    { ...stop, id: 'owes', status: 'completed', invoice: { status: 'sent', amount: 20 } },
    { ...stop, id: 'waiting', has_card: false },
    { ...stop, id: 'monthly', status: 'completed', bills_monthly: true },
    { ...stop, id: 'skipped', status: 'skipped' },
  ];
  const g = payGroups(day);
  const ids = Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v.map((s) => s.id)]));
  assert.deepEqual(ids, { paid: ['card', 'prepaid'], owes: ['owes'], waiting: ['waiting'], covered: ['free', 'monthly'] });
  assert.equal(g.paid.reduce((t, s) => t + s.invoice!.amount, 0), daySummary(day).collected);
  assert.deepEqual([methodLabel('applepay'), methodLabel(null)], ['Apple Pay', 'Paid']);
});

test('links are built from messy phone numbers and addresses', () => {
  assert.equal(callUrl('(480) 555-0100'), 'tel:+14805550100');
  assert.equal(callUrl('555'), null);
  assert.equal(navigateUrl({ address: ' ' }), null);
  assert.match(navigateUrl({ address: '1 Main St #4', city: 'Mesa' })!, /^https:\/\/maps\.apple\.com\/\?dirflg=d&daddr=1%20Main%20St%20%234%2C%20Mesa%2C%20AZ$/);
  assert.match(textUrl('480 555 0100', 'a & b')!, /^sms:\+14805550100\?&body=a%20%26%20b$/);
});

test('texts carry no dash punctuation', () => {
  for (const t of [onMyWayText('Sam'), allDoneText()]) assert.doesNotMatch(t, /[\u2013\u2014]| - /);
});

test('a free visit is not labelled the same as a paid one', () => {
  const s = { price: 25, has_card: true, bills_monthly: false };
  assert.equal(settledLabel({ ...s, invoice: { status: 'paid', amount: 0 } }), 'Free visit');
  assert.equal(settledLabel({ ...s, invoice: { status: 'paid', amount: 25 } }), 'Paid');
  assert.equal(settledLabel({ ...s, invoice: null }), null);
});

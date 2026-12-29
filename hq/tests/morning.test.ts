import './env';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moneyRecap, type RecapInput } from '../lib/money-recap';
import { clock, hours, parseWeekPlan, planDay, planWeek, stopsByDay } from '../lib/week-plan';

const plan = { shifts: { Friday: [['05:30', '07:30'], ['11:00', '16:00']] as [string, string][], Saturday: [['14:00', '25:00']] as [string, string][] } };

test('shifts move out of the way of the route', () => {
  const quiet = planDay(plan, '2027-01-01', 0);
  assert.equal(quiet.moved, false);
  assert.equal(hours(quiet.shifts), 7);
  const busy = planDay(plan, '2027-01-01', 12); // 9:00 to 1:00
  assert.deepEqual(busy.route, [540, 780]);
  assert.deepEqual(busy.shifts, [[330, 450], [810, 960]]);
  assert.equal(busy.moved, true);
});

test('late nights and odd times read right', () => {
  assert.equal(clock(25 * 60), '1am');
  assert.equal(clock(12 * 60 + 5), '12:05pm');
  assert.equal(hours(planWeek(plan, '2026-12-28', {})[5].shifts), 11);
  assert.equal(parseWeekPlan({ shifts: { Monday: [['nine', '10:00']] } }), null);
  assert.equal(parseWeekPlan({}), null);
});

test('stops count booked visits and regulars not booked yet, once each', () => {
  const c = (id: string, next: string, weeks = 1, active = true) => ({ id, active, next_visit_date: next, frequency_weeks: weeks });
  const stops = stopsByDay('2027-01-04', [{ customer_id: 'a', day: '2027-01-06' }], [
    c('a', '2027-01-13'), c('b', '2027-01-08'), c('d', '2027-01-01', 2), c('e', '2027-01-01'), c('f', '2027-01-08', 1, false),
  ]);
  assert.deepEqual(stops, { '2027-01-06': 1, '2027-01-08': 2 });
});

const base: RecapInput = {
  today: '2027-01-03',
  payments: [{ amount: 20, day: '2026-12-28' }, { amount: 30.5, day: '2027-01-03' }, { amount: 99, day: '2026-12-27' }, { amount: 1, day: '2026-12-20' }],
  open: [{ customer_id: 'a', amount: 20 }, { customer_id: 'a', amount: 20 }],
  clients: [
    { id: 'a', first_name: 'Ann', active: true, created: '2026-06-01' },
    { id: 'b', first_name: 'Bo', phone: '4802214310', active: true, created: '2026-12-29' },
    { id: 'c', first_name: 'Cy', active: false, created: '2026-06-01' },
    { id: 't', first_name: 'Jett', last_name: 'Test', active: true, created: '2026-12-29' },
  ],
  leads: [{ phone: '+14802214310', notes: 'Lead source: Meta Lead Ads / x', day: '2026-12-28' }],
};

test('the recap adds up', () => {
  const r = moneyRecap({ ...base, activeBefore: ['a', 'c'], adPerDay: 40 });
  assert.equal(r.collected, 50.5);
  assert.equal(r.lastWeek, 99);
  assert.deepEqual(r.owed, [{ name: 'Ann', amount: 40 }]);
  assert.deepEqual(r.newClients, ['Bo (no card yet)']);
  assert.deepEqual(r.lost, ['Cy']);
  assert.equal(r.adClients, 0);
  assert.equal(r.costPerClient, null);
});

test('an ad client counts toward cost once a card is on file', () => {
  const clients = [
    ...base.clients.map((c) => (c.id === 'b' ? { ...c, stripe_payment_method_id: 'pm_1' } : c)),
    { id: 'l', first_name: 'Lin', phone: '4804665905', active: true, created: '2026-12-29' },
  ];
  const leads = [...base.leads, { phone: '+14804665905', notes: 'Lead source: Meta Lead Ads / x', day: '2026-12-28' }];
  const r = moneyRecap({ ...base, clients, leads, adPerDay: 40 });
  assert.equal(r.adClients, 1);
  assert.equal(r.costPerClient, 280);
  assert.deepEqual(r.newClients, ['Bo', 'Lin (no card yet)']);
});

test('the recap does not guess what it does not know', () => {
  const r = moneyRecap(base);
  assert.equal(r.lost, null);
  assert.equal(r.adSpend, null);
  assert.equal(moneyRecap({ ...base, leads: [], adPerDay: 40 }).costPerClient, null);
});

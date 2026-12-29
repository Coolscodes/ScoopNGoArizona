// Done by times, and ordering a day by itself. No network, no database.
import './env';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doneBy, lateness, limitsFor } from '../lib/done-by';
import { orderDay, type DayStop } from '../lib/auto-optimize';
import { bestOrder, tripCost, type Matrix } from '../lib/route-optimize';

function rng(seed: number) {
  return () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
}
function town(n: number, seed: number): Matrix {
  const r = rng(seed);
  const p = Array.from({ length: n + 1 }, () => [r() * 2000, r() * 2000]);
  return p.map((a) => p.map((b) => Math.hypot(a[0] - b[0], a[1] - b[1])));
}
function permutations(items: number[]): number[][] {
  if (items.length < 2) return [items];
  return items.flatMap((x, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((p) => [x, ...p]));
}

test('reads the flag, and nothing else', () => {
  assert.equal(doneBy(['bill monthly', 'Done by 11am']), 660);
  assert.equal(doneBy(['done by 12:30 pm']), 750);
  assert.equal(doneBy(['before 12am']), 0);
  for (const f of ['done by 13pm', 'done by noon', 'do not service if raining', '11am']) assert.equal(doneBy([f]), null);
  assert.equal(limitsFor([[], null, undefined], 540), undefined);
});

test('with a cutoff it still finds the shortest order that meets it', () => {
  let moved = 0;
  for (let seed = 1; seed <= 15; seed++) {
    const m = town(6, seed);
    const flags = [[], [], [], [], [], ['done by 10:15am']];
    const limits = limitsFor(flags, 540)!;
    const all = permutations([1, 2, 3, 4, 5, 6]).filter((o) => lateness(o, m, limits) === 0);
    const got = bestOrder(m, limits);
    if (!all.length) continue;
    assert.equal(lateness(got, m, limits), 0);
    assert.ok(Math.abs(tripCost(got, m) - Math.min(...all.map((o) => tripCost(o, m)))) < 1e-6, `seed ${seed}`);
    if (tripCost(got, m) > tripCost(bestOrder(m), m) + 1e-6) moved++;
  }
  assert.ok(moved > 0, 'the cutoff should change some of these');
});

test('big days keep the cutoff too, and an impossible one goes first', () => {
  const m = town(20, 7);
  const flags = Array.from({ length: 20 }, (_, i) => (i === 19 ? ['done by 10:30am'] : []));
  const limits = limitsFor(flags, 540)!;
  assert.equal(lateness(bestOrder(m, limits), m, limits), 0);
  const never = limitsFor([[], [], ['done by 8am']], 540)!;
  assert.equal(bestOrder(town(3, 5), never)[0], 3);
});

const at = (id: string, step: number, over: Partial<DayStop> = {}): DayStop => ({
  id, position: null, isNew: true, point: [33.3 + step * 0.02, -111.8], flags: [], ...over,
});
const home: [number, number] = [33.3, -111.8];

test('a new day is ordered, with stops not on the map last', () => {
  const order = orderDay([at('lost', 0, { point: undefined }), at('b', 2), at('a', 1), at('z', -1)], home, false);
  assert.equal(order.length, 4);
  assert.equal(order[3], 'lost');
  assert.ok(Math.abs(order.indexOf('a') - order.indexOf('b')) === 1);
});

test('a day he ordered keeps his order, and a new stop slots in', () => {
  const mine = [at('far', 5, { position: 1, isNew: false }), at('near', 1, { position: 2, isNew: false }), at('mid', 3, { position: 3, isNew: false })];
  assert.deepEqual(orderDay([...mine, at('new', 4)], home, true).filter((x) => x !== 'new'), ['far', 'near', 'mid']);
  assert.deepEqual(orderDay(mine, home, true), ['far', 'near', 'mid']);
});

// The route sorter, drive estimates and address lookup replies. No network.
import './env';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestOrder, fullAddress, mappableAddress, tripCost, type Matrix } from '../lib/route-optimize';
import { driveSeconds, gridMeters } from '../lib/drive-estimate';
import { parseMatches } from '../lib/places';

// Repeatable random numbers, so a failure can be reproduced.
function rng(seed: number) {
  return () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
}
function town(n: number, seed: number): Matrix {
  const r = rng(seed);
  const p = Array.from({ length: n + 1 }, () => [r() * 100, r() * 100]);
  return p.map((a) => p.map((b) => Math.hypot(a[0] - b[0], a[1] - b[1]) * (1 + r() * 0.2)));
}
function permutations(items: number[]): number[][] {
  if (items.length < 2) return [items];
  return items.flatMap((x, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((p) => [x, ...p]));
}

test('matches checking every possible order', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const m = town(6, seed);
    const truth = Math.min(...permutations([1, 2, 3, 4, 5, 6]).map((o) => tripCost(o, m)));
    assert.ok(Math.abs(tripCost(bestOrder(m), m) - truth) < 1e-6, `seed ${seed}`);
  }
});

test('every stop appears once, from no stops up to the 24 limit, quickly', () => {
  for (const n of [0, 1, 2, 9, 15, 16, 24]) {
    const m = town(n, n + 3);
    const began = Date.now();
    const order = bestOrder(m);
    assert.deepEqual([...order].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i + 1));
    assert.ok(tripCost(order, m) <= tripCost(Array.from({ length: n }, (_, i) => i + 1), m) + 1e-6);
    assert.ok(Date.now() - began < 8000, `${n} stops took ${Date.now() - began}ms`);
  }
});

test('avoids a leg with no road', () => {
  const m = [[0, 1, 5], [5, 0, Infinity], [1, 1, 0]];
  assert.deepEqual(bestOrder(m), [2, 1]);
});

test('addresses are not doubled up, and vague ones are refused', () => {
  assert.equal(fullAddress({ address: '1 E Oak Rd Gilbert, AZ  85234 United States', zip: '85234' }), '1 E Oak Rd Gilbert, AZ 85234 United States');
  assert.equal(fullAddress({ address: '1 E Oak Rd', city: 'Mesa', zip: '85201' }), '1 E Oak Rd, Mesa, AZ, 85201');
  assert.equal(mappableAddress({ address: '1 n desert drive' }), null);
  assert.equal(mappableAddress({ address: '1 S Mill Ave, 85284' }), '1 S Mill Ave, 85284, AZ');
  assert.equal(mappableAddress({ address: '  ' }), null);
});

test('distance follows the street grid, and longer drives average faster', () => {
  const mile = gridMeters([33.3, -111.8], [33.3 + 1609.344 / 111195, -111.8]);
  assert.ok(Math.abs(mile - 1609.344) < 1);
  const corner = gridMeters([33.3, -111.8], [33.31, -111.79]);
  assert.ok(Math.abs(corner - gridMeters([33.3, -111.8], [33.31, -111.8]) - gridMeters([33.31, -111.8], [33.31, -111.79])) < 1);
  assert.ok(driveSeconds(mile * 20) < driveSeconds(mile) * 20);
});

test('reads found, missing, tied and out of state replies', () => {
  const found = parseMatches([
    '"0","1 A St, , , ","Match","Exact","1 A ST, MESA, AZ, 85201","-111.83,33.41","1","L"',
    '"1","2 B St, , , ","No_Match"',
    '"2","3 C St, , , ","Tie"',
    '"3","4 D St, , , ","Match","Non_Exact","4 D ST, MESA, TX, 75149","-96.6,32.7","1","L"',
    '',
  ].join('\n'));
  assert.deepEqual([...found], [[0, [33.41, -111.83]]]);
});

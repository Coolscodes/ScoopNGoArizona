// Finds the quickest order for a day's stops. Pure: no network, no database.
//
// Stops are numbered 1..n. cost[i][j] is seconds of driving from i to j, where
// row 0 is the starting point and column 0 is home. Drives are not symmetric
// (one way streets, freeway ramps), so cost[i][j] need not equal cost[j][i].

import { lateness, type Limits } from './done-by';

export type Matrix = number[][];

export function tripCost(order: number[], cost: Matrix): number {
  let total = 0;
  let at = 0;
  for (const stop of order) {
    total += cost[at][stop];
    at = stop;
  }
  return order.length ? total + cost[at][0] : 0;
}

// Exact answer. 15 stops is about 7 million steps, a fraction of a second.
const EXACT_LIMIT = 15;

// Null when no order meets every cutoff. The quickest way to reach a stop is also
// the earliest, so dropping late arrivals along the way still finds the best.
function exact(cost: Matrix, limits?: Limits): number[] | null {
  const n = cost.length - 1;
  const size = 1 << n;
  const best = new Float64Array(size * n).fill(Infinity);
  const from = new Int8Array(size * n).fill(-1);
  for (let j = 0; j < n; j++) {
    if (!limits || cost[0][j + 1] <= limits.latest[j + 1]) best[(1 << j) * n + j] = cost[0][j + 1];
  }
  for (let mask = 1; mask < size; mask++) {
    let yards = 0;
    if (limits) for (let j = 0; j < n; j++) if (mask & (1 << j)) yards += limits.yard;
    for (let j = 0; j < n; j++) {
      const here = best[mask * n + j];
      if (here === Infinity) continue;
      for (let k = 0; k < n; k++) {
        if (mask & (1 << k)) continue;
        const slot = (mask | (1 << k)) * n + k;
        const c = here + cost[j + 1][k + 1];
        if (limits && c + yards > limits.latest[k + 1]) continue;
        if (c < best[slot]) {
          best[slot] = c;
          from[slot] = j;
        }
      }
    }
  }
  let mask = size - 1;
  let last = 0;
  for (let j = 1; j < n; j++) {
    if (best[mask * n + j] + cost[j + 1][0] < best[mask * n + last] + cost[last + 1][0]) last = j;
  }
  if (limits && best[mask * n + last] === Infinity) return null;
  const order: number[] = [];
  while (last >= 0) {
    order.push(last + 1);
    const prev = from[mask * n + last];
    mask &= ~(1 << last);
    last = prev;
  }
  return order.reverse();
}

// For bigger days: start from every "closest next" route, then keep moving and
// reversing runs of stops for as long as that saves time.
function improved(cost: Matrix, limits?: Limits): number[] {
  // Being late costs far more than any drive.
  const score = (o: number[]) => tripCost(o, cost) + lateness(o, cost, limits) * 100;
  const n = cost.length - 1;
  let winner: number[] = [];
  let winnerCost = Infinity;
  for (let first = 1; first <= n; first++) {
    let order = [first];
    while (order.length < n) {
      const at = order[order.length - 1];
      let next = 0;
      for (let k = 1; k <= n; k++) {
        if (!order.includes(k) && (!next || cost[at][k] < cost[at][next])) next = k;
      }
      order.push(next);
    }
    let c = score(order);
    for (let better = true; better; ) {
      better = false;
      for (let i = 0; i < n; i++) {
        for (let len = 1; len <= n - i; len++) {
          const run = order.slice(i, i + len);
          const rest = [...order.slice(0, i), ...order.slice(i + len)];
          const flipped = [...run].reverse();
          const tries = [[...order.slice(0, i), ...flipped, ...order.slice(i + len)]];
          if (len <= 3) {
            for (let p = 0; p <= rest.length; p++) {
              tries.push([...rest.slice(0, p), ...run, ...rest.slice(p)]);
              tries.push([...rest.slice(0, p), ...flipped, ...rest.slice(p)]);
            }
          }
          for (const t of tries) {
            const tc = score(t);
            if (tc < c - 1e-6) {
              order = t;
              c = tc;
              better = true;
            }
          }
        }
      }
    }
    if (c < winnerCost) {
      winner = order;
      winnerCost = c;
    }
  }
  return winner;
}

export function bestOrder(cost: Matrix, limits?: Limits): number[] {
  const n = cost.length - 1;
  if (n <= 0) return [];
  // When a cutoff cannot be met at all, get as close to it as possible.
  return (n <= EXACT_LIMIT ? exact(cost, limits) : null) ?? improved(cost, limits);
}

type Place = { address?: string | null; city?: string | null; zip?: string | null };

// One line address. City, state and ZIP are only added when the street line does
// not already carry them, since some clients were saved with it all in one box.
export function fullAddress(p: Place | null | undefined): string | null {
  const street = p?.address?.trim().replace(/\s+/g, ' ');
  if (!street) return null;
  const has = (x: string) => street.toLowerCase().includes(x.toLowerCase());
  const parts = [street];
  const city = p?.city?.trim();
  const zip = p?.zip?.trim();
  if (city && !has(city)) parts.push(city);
  if (!/\b(az|arizona)\b/i.test(street)) parts.push('AZ');
  if (zip && !has(zip)) parts.push(zip);
  return parts.join(', ');
}

// A bare street name could match a street in the wrong town, so a stop needs a
// city or ZIP before it is trusted on the map.
export function mappableAddress(p: Place | null | undefined): string | null {
  const line = fullAddress(p);
  if (!line) return null;
  const known = p?.city?.trim() || p?.zip?.trim() || /\b8[56]\d{3}\b/.test(line) || /\b(az|arizona)\b/i.test(p?.address ?? '');
  return known ? line : null;
}

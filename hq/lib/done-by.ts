// "Done by 11am" as an admin flag on a client. The route optimizer keeps that
// stop early enough. Pure: no network, no database.

import type { Matrix } from './route-optimize';
import { YARD_MINUTES } from './time-left';

export const ROUTE_START = 9 * 60; // minutes after midnight, when no shift plan says otherwise
const CUSHION = 30; // minutes kept free before the cutoff, for traffic and slow yards

/** Minutes after midnight, or null when no flag sets a time. */
export function doneBy(flags?: string[] | null): number | null {
  for (const f of flags ?? []) {
    const m = f.trim().match(/^(?:done by|before)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i);
    if (!m || Number(m[1]) < 1 || Number(m[1]) > 12 || Number(m[2] ?? 0) > 59) continue;
    return (Number(m[1]) % 12) * 60 + Number(m[2] ?? 0) + (m[3].toLowerCase() === 'pm' ? 720 : 0);
  }
  return null;
}

export interface Limits {
  latest: number[]; // seconds from the start each stop must be reached by, index 0 unused
  yard: number; // seconds spent at each stop
}

export function limitsFor(flags: (string[] | null | undefined)[], startMinute: number): Limits | undefined {
  const by = flags.map(doneBy);
  if (by.every((b) => b === null)) return undefined;
  const yard = YARD_MINUTES * 60;
  return {
    yard,
    latest: [Infinity, ...by.map((b) => (b === null ? Infinity : (b - CUSHION - startMinute) * 60 - yard))],
  };
}

/** Seconds past the cutoffs, added up. Zero means every one is met. */
export function lateness(order: number[], cost: Matrix, limits?: Limits): number {
  if (!limits) return 0;
  let clock = 0;
  let at = 0;
  let late = 0;
  for (const s of order) {
    clock += cost[at][s];
    late += Math.max(0, clock - limits.latest[s]);
    clock += limits.yard;
    at = s;
  }
  return late;
}

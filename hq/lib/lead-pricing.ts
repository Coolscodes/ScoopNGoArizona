// What a new client pays, and which days we are near them. Every number a lead
// is texted comes from here.
//
// Prices set by Jett on 2026-12-28. The website still shows the older 3 and 4
// dog prices on purpose, so these are NOT the same as PRICE_TABLE in index.html.

import { normalizeZip } from './service-area';
import { addDaysISO, weekdayName } from './signup-plan';

export type Plan = 'weekly' | 'biweekly' | 'monthly' | 'onetime';

const PRICES: Record<Exclude<Plan, 'onetime'>, readonly [number, number, number, number]> = {
  weekly: [15, 20, 23, 26],
  biweekly: [25, 30, 35, 38],
  monthly: [45, 55, 60, 70],
};
const ONE_TIME_EXTRA = 10; // a one time cleanup is the monthly price plus this
/** Visits the signup pays for, after the free one. What Jett's closed clients paid. */
export function prepaidVisits(plan: Plan): number {
  return plan === 'biweekly' ? 2 : 3;
}

export interface Dogs {
  count: number;
  /** "4 or more": the price is a floor until they say how many. */
  orMore: boolean;
}

export function parseDogs(raw?: string | null): Dogs | null {
  const m = (raw ?? '').match(/\d+/);
  const n = m ? Number(m[0]) : 0;
  if (n < 1) return null;
  return { count: n, orMore: n > 4 || /\+|more/i.test(raw ?? '') };
}

// "every other week" contains "week", so order matters. Anything we do not have
// a price for (twice a week, blank) is null, and the text asks instead.
export function parsePlan(raw?: string | null): Plan | null {
  const s = (raw ?? '').toLowerCase();
  if (/once a week|every week/.test(s)) return 'weekly';
  if (/one.?time|once/.test(s)) return 'onetime';
  if (/twice/.test(s)) return null;
  if (/other week|bi.?week|2 weeks|two weeks/.test(s)) return 'biweekly';
  if (/month/.test(s)) return 'monthly';
  if (/week/.test(s)) return 'weekly';
  return null;
}

export function visitPrice(plan: Plan, dogs: Dogs): number {
  const i = Math.min(dogs.count, 4) - 1;
  return plan === 'onetime' ? PRICES.monthly[i] + ONE_TIME_EXTRA : PRICES[plan][i];
}

/** First cleanup free, then a few visits prepaid. Weekly and every other week only. */
export function hasFreeFirst(plan: Plan): boolean {
  return plan === 'weekly' || plan === 'biweekly';
}

// Route days by city, from the December 2026 visits. 1 is Monday.
const ROUTE_DAYS: Record<string, readonly number[]> = {
  mesa: [1, 3],
  gilbert: [3],
  chandler: [3],
  tempe: [3],
  'queen creek': [5],
  'san tan valley': [5],
  'apache junction': [5],
};

// Zips that run on a different day than the rest of their city. 85212 is far
// southeast Mesa, next to Queen Creek, so it goes with the Friday route.
const ROUTE_DAYS_BY_ZIP: Record<string, readonly number[]> = { '85212': [5] };

/** The next day we are in this city, tomorrow at the earliest. Null when unknown. */
export function nextRouteDay(city: string, todayISO: string, zip?: string | null): string | null {
  const days = ROUTE_DAYS_BY_ZIP[normalizeZip(zip)] ?? ROUTE_DAYS[city.trim().toLowerCase()];
  if (!days) return null;
  for (let i = 1; i <= 7; i++) {
    const iso = addDaysISO(todayISO, i);
    if (days.includes(new Date(`${iso}T00:00:00Z`).getUTCDay())) return iso;
  }
  return null;
}

/** "tomorrow", "Friday", or "next Friday" when today is already a Friday. */
export function dayPhrase(iso: string, todayISO: string): string {
  if (iso === addDaysISO(todayISO, 1)) return 'tomorrow';
  const name = weekdayName(iso);
  return iso === addDaysISO(todayISO, 7) ? `next ${name}` : name;
}

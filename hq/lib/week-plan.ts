// Fits driving shifts around the route. Pure: no database.
// The shifts themselves live in the automations table (key week_plan), never in
// the code, because the repo is public.

import { addDaysISO, weekdayName } from './signup-plan';

export interface WeekPlanConfig {
  shifts: Record<string, [string, string][]>; // Monday: [["05:00","08:00"]]. Past midnight is 25:00.
  optional?: string[]; // days that are only if he feels like it
  route_start?: string;
  minutes_per_stop?: number; // driving included
}
export interface DayPlan {
  day: string;
  weekday: string;
  stops: number;
  route: [number, number] | null; // minutes after midnight
  shifts: [number, number][];
  moved: boolean; // a shift was shortened to fit the route
  optional: boolean;
}

const BREAK = 30; // minutes between the route and driving

function mins(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + (m || 0);
}

export function clock(m: number): string {
  const h = Math.floor(m / 60) % 24;
  const min = m % 60;
  return `${h % 12 || 12}${min ? `:${String(min).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}
export const span = ([a, b]: [number, number]) => `${clock(a)} to ${clock(b)}`;
export const hours = (spans: [number, number][]) => spans.reduce((t, [a, b]) => t + b - a, 0) / 60;

export function parseWeekPlan(raw: unknown): WeekPlanConfig | null {
  const c = raw as WeekPlanConfig | null;
  if (!c?.shifts || typeof c.shifts !== 'object') return null;
  const ok = Object.values(c.shifts).every(
    (day) => Array.isArray(day) && day.every((s) => Array.isArray(s) && s.length === 2 && s.every((t) => /^\d{1,2}:\d{2}$/.test(t)))
  );
  return ok ? c : null;
}

export function planDay(config: WeekPlanConfig, day: string, stops: number): DayPlan {
  const weekday = weekdayName(day);
  const start = mins(config.route_start ?? '09:00');
  const route: [number, number] | null = stops
    ? [start, start + Math.ceil((stops * (config.minutes_per_stop ?? 20)) / 15) * 15]
    : null;
  let moved = false;
  const shifts: [number, number][] = [];
  for (const [from, to] of config.shifts[weekday] ?? []) {
    const [a, b] = [mins(from), mins(to)];
    if (!route || b <= route[0] || a >= route[1] + BREAK) {
      shifts.push([a, b]);
      continue;
    }
    moved = true;
    if (route[0] - BREAK - a >= 60) shifts.push([a, route[0] - BREAK]);
    if (b - (route[1] + BREAK) >= 60) shifts.push([route[1] + BREAK, b]);
  }
  return { day, weekday, stops, route, shifts, moved, optional: (config.optional ?? []).includes(weekday) };
}

export interface PlanClient {
  id: string;
  active: boolean;
  next_visit_date?: string | null;
  frequency_weeks?: number | null;
}

/** Stops per day: booked visits, plus regular ones not booked yet. */
export function stopsByDay(
  monday: string,
  booked: { customer_id: string; day: string }[],
  clients: PlanClient[]
): Record<string, number> {
  const sunday = addDaysISO(monday, 6);
  const out: Record<string, number> = {};
  const inWeek = booked.filter((b) => b.day >= monday && b.day <= sunday);
  for (const b of inWeek) out[b.day] = (out[b.day] ?? 0) + 1;
  for (const c of clients) {
    if (!c.active || !c.next_visit_date || inWeek.some((b) => b.customer_id === c.id)) continue;
    const step = 7 * (c.frequency_weeks && c.frequency_weeks > 0 ? c.frequency_weeks : 1);
    let d = c.next_visit_date.slice(0, 10);
    while (d < monday) d = addDaysISO(d, step);
    if (d <= sunday) out[d] = (out[d] ?? 0) + 1;
  }
  return out;
}

export function planWeek(config: WeekPlanConfig, monday: string, stops: Record<string, number>): DayPlan[] {
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDaysISO(monday, i);
    return planDay(config, day, stops[day] ?? 0);
  });
}

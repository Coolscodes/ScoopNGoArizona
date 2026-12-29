// Puts newly booked route days in the quickest order. Server-only.
//
// A day he has put in order himself keeps that order. A stop booked onto it
// later goes in the spot that adds the least driving.

import type { supabaseServer } from './supabase';
import { lateness, limitsFor, ROUTE_START } from './done-by';
import { driveSeconds, gridMeters, type Point } from './drive-estimate';
import { locate } from './places';
import { getRouteHome } from './route-home';
import { bestOrder, mappableAddress, tripCost } from './route-optimize';
import { addDaysISO } from './signup-plan';
import type { Customer } from './types';

type Supa = ReturnType<typeof supabaseServer>;

export const HAND_ORDERED_KEY = 'route_hand_ordered';

async function handOrdered(sb: Supa): Promise<string[]> {
  const { data, error } = await sb.from('automations').select('config').eq('key', HAND_ORDERED_KEY).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as { config?: { days?: string[] } } | null)?.config?.days ?? [];
}

export async function markHandOrdered(sb: Supa, day: string, today: string): Promise<void> {
  const days = await handOrdered(sb);
  if (days.includes(day)) return;
  const recent = days.filter((d) => d >= addDaysISO(today, -7));
  const { error } = await sb.from('automations').upsert(
    { key: HAND_ORDERED_KEY, label: 'Route days ordered by hand (system)', enabled: false, config: { days: [...recent, day] } },
    { onConflict: 'key' }
  );
  if (error) throw new Error(error.message);
}

export interface DayStop {
  id: string;
  position: number | null;
  isNew: boolean;
  point?: Point;
  flags?: string[] | null;
}

/** The order for one day, as stop ids. Stops not on the map go last. */
export function orderDay(stops: DayStop[], home: Point, keep: boolean): string[] {
  const seq = [...stops].sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || 0);
  const placed = seq.filter((s) => s.point);
  const lost = seq.filter((s) => !s.point);
  const points = [home, ...placed.map((s) => s.point as Point)];
  const cost = points.map((a) => points.map((b) => driveSeconds(gridMeters(a, b))));
  const limits = limitsFor(placed.map((s) => s.flags), ROUTE_START);

  let order: number[];
  if (keep) {
    order = placed.flatMap((s, i) => (s.isNew ? [] : [i + 1]));
    placed.forEach((s, i) => {
      if (!s.isNew) return;
      const tries = Array.from({ length: order.length + 1 }, (_, p) => [...order.slice(0, p), i + 1, ...order.slice(p)]);
      const score = (o: number[]) => tripCost(o, cost) + lateness(o, cost, limits) * 100;
      order = tries.reduce((a, b) => (score(b) < score(a) ? b : a));
    });
  } else {
    order = bestOrder(cost, limits);
  }
  return [...order.map((k) => placed[k - 1].id), ...lost.map((s) => s.id)];
}

/** Orders these days. newIds are the visits just booked. Returns the days done. */
export async function optimizeDays(sb: Supa, days: string[], newIds: Set<string>): Promise<string[]> {
  if (!days.length) return [];
  const home = await getRouteHome();
  if (!home) return [];
  const [mine, res] = await Promise.all([
    handOrdered(sb),
    sb
      .from('appointments')
      .select('id, customer_id, scheduled_at, route_position')
      .in('scheduled_at', days)
      .eq('status', 'scheduled'),
  ]);
  if (res.error) throw new Error(res.error.message);
  const visits = (res.data ?? []) as { id: string; customer_id: string; scheduled_at: string; route_position: number | null }[];
  const custs = await sb
    .from('customers')
    .select('id, address, city, zip, flags')
    .in('id', Array.from(new Set(visits.map((v) => v.customer_id))));
  if (custs.error) throw new Error(custs.error.message);
  const byId = new Map(((custs.data ?? []) as Customer[]).map((c) => [c.id, c]));
  const address = (id: string) => mappableAddress(byId.get(id));

  const points = await locate([home, ...visits.flatMap((v) => address(v.customer_id) ?? [])]);
  const start = points.get(home);
  if (!start) return [];

  const done: string[] = [];
  for (const day of days) {
    const today = visits.filter((v) => v.scheduled_at.slice(0, 10) === day);
    if (today.length < 2) continue;
    const order = orderDay(
      today.map((v) => ({
        id: v.id,
        position: v.route_position,
        isNew: newIds.has(v.id),
        point: points.get(address(v.customer_id) ?? ''),
        flags: byId.get(v.customer_id)?.flags,
      })),
      start,
      mine.includes(day)
    );
    const before = new Map(today.map((v) => [v.id, v.route_position]));
    const writes = await Promise.all(
      order.flatMap((id, i) =>
        before.get(id) === i + 1 ? [] : [sb.from('appointments').update({ route_position: i + 1 }).eq('id', id)]
      )
    );
    const failed = writes.find((w) => w.error);
    if (failed?.error) throw new Error(failed.error.message);
    done.push(day);
  }
  return done;
}


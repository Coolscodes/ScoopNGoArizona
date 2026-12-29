// Works out the quickest order for the stops still to do. Saves nothing: the
// Route page shows the result first, then saves through PATCH /api/route.
//
// POST { date, ids }   ids: unfinished appointment ids, in their current order
//   -> 200 RoutePlan
//   -> 409 { code: 'no_home' } when no home address is saved yet
import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase';
import { getRouteHome } from '@/lib/route-home';
import { locate, PlacesError } from '@/lib/places';
import { driveSeconds, gridMeters, type Point } from '@/lib/drive-estimate';
import { bestOrder, mappableAddress, tripCost } from '@/lib/route-optimize';
import { lateness, limitsFor, ROUTE_START } from '@/lib/done-by';
import { BUSINESS_TZ, fullName, todayISO } from '@/lib/format';
import type { Customer } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export interface RoutePlan {
  order: string[]; // appointment ids, best first, any it could not place last
  start: string | null; // the finished stop it starts from, null for home
  before: { minutes: number; miles: number };
  after: { minutes: number; miles: number };
  unplaced: string[]; // names with an address the map could not use
  far: string[]; // names that landed far from everything else
}

type Row = { id: string; customer_id: string; status: string };
const MAX_STOPS = 24;
const FAR_METERS = 64_000; // about 40 miles from the nearest other point

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { date?: unknown; ids?: unknown } | null;
  const date = body?.date;
  const ids = body?.ids;
  if (
    typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Array.isArray(ids) || ids.some((id) => typeof id !== 'string')
  ) {
    return NextResponse.json({ error: 'date and ids are required' }, { status: 400 });
  }

  try {
    const home = await getRouteHome();
    if (!home) return NextResponse.json({ error: 'Add your start address first.', code: 'no_home' }, { status: 409 });

    const sb = supabaseServer();
    const { data: apptData, error } = await sb
      .from('appointments')
      .select('id, customer_id, status')
      .eq('scheduled_at', date)
      .in('status', ['scheduled', 'completed']);
    if (error) throw error;
    const rows = (apptData ?? []) as Row[];
    const { data: custData, error: custError } = await sb
      .from('customers')
      .select('id, first_name, last_name, address, city, zip, flags')
      .in('id', rows.map((r) => r.customer_id));
    if (custError) throw custError;
    const customers = new Map(((custData ?? []) as Customer[]).map((c) => [c.id, c]));
    const byId = new Map(rows.map((r) => [r.id, r]));

    const stops = (ids as string[]).flatMap((id) => {
      const row = byId.get(id);
      if (row?.status !== 'scheduled') return [];
      const c = customers.get(row.customer_id);
      return [{ id, name: (c && fullName(c)) || 'Unnamed client', address: mappableAddress(c), flags: c?.flags }];
    });
    // Partway through today, start from the last stop he finished.
    let last: Customer | undefined;
    const done = rows.filter((r) => r.status === 'completed');
    if (date === todayISO() && done.length) {
      const { data: logs } = await sb
        .from('service_logs')
        .select('customer_id, completed_at')
        .in('appointment_id', done.map((r) => r.id))
        .order('completed_at', { ascending: false })
        .limit(1);
      last = customers.get((logs ?? [])[0]?.customer_id);
    }
    const lastAddress = mappableAddress(last);

    const points = await locate([
      home,
      ...(lastAddress ? [lastAddress] : []),
      ...stops.flatMap((s) => (s.address ? [s.address] : [])),
    ]);
    const homePoint = points.get(home);
    if (!homePoint) {
      return NextResponse.json({ error: 'Your start address could not be found. Check it and try again.' }, { status: 422 });
    }
    const lastPoint = lastAddress ? points.get(lastAddress) : undefined;
    const startName = last && lastPoint ? fullName(last) : null;

    const placed = stops.filter((s) => s.address && points.has(s.address));
    if (placed.length < 2) {
      return NextResponse.json({ error: 'Fewer than 2 of these addresses could be found. Check them on the client pages.' }, { status: 422 });
    }
    if (placed.length > MAX_STOPS) {
      return NextResponse.json({ error: `This works for up to ${MAX_STOPS} stops at a time.` }, { status: 400 });
    }

    // Row 0 is where he starts, column 0 is home. See lib/route-optimize.ts.
    const at = placed.map((s) => points.get(s.address as string) as Point);
    const meters = [lastPoint ?? homePoint, ...at].map((a) => [homePoint, ...at].map((b) => gridMeters(a, b)));
    const seconds = meters.map((row) => row.map(driveSeconds));

    const now = placed.map((_, k) => k + 1);
    // Once he is out working, the clock runs from now.
    const [h, min] = new Date().toLocaleTimeString('en-GB', { timeZone: BUSINESS_TZ }).split(':').map(Number);
    const startAt = date === todayISO() ? Math.max(lastPoint ? 0 : ROUTE_START, h * 60 + min) : ROUTE_START;
    const limits = limitsFor(placed.map((s) => s.flags), startAt);
    const best = bestOrder(seconds, limits);
    // A tie is not worth shuffling his day for.
    const score = (o: number[]) => tripCost(o, seconds) + lateness(o, seconds, limits) * 100;
    const order = score(best) < score(now) - 30 ? best : now;

    const totals = (o: number[]) => ({
      minutes: Math.round(tripCost(o, seconds) / 60),
      miles: Math.round(tripCost(o, meters) / 160.9344) / 10,
    });
    const unplaced = stops.filter((s) => !placed.includes(s));
    const plan: RoutePlan = {
      order: [...order.map((k) => placed[k - 1].id), ...unplaced.map((s) => s.id)],
      start: startName,
      before: totals(now),
      after: totals(order),
      unplaced: unplaced.map((s) => s.name),
      far: placed
        .filter((_, k) => Math.min(...meters[k + 1].filter((_, j) => j !== k + 1)) > FAR_METERS)
        .map((s) => s.name),
    };
    return NextResponse.json(plan);
  } catch (err) {
    if (err instanceof PlacesError) return NextResponse.json({ error: err.message }, { status: 502 });
    console.error('route optimize failed', err instanceof Error ? err.message : 'unknown');
    return NextResponse.json({ error: 'Could not optimize the route. Try again.' }, { status: 500 });
  }
}

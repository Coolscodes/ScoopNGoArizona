// What the Route page needs to work out the time left. Saves nothing but the
// map points it had to look up.
//
// GET ?date=YYYY-MM-DD
//   -> 200 { points: { [stopId]: [lat, lng] }, home?, doneAt: { [stopId]: ms } }
import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase';
import { getRouteHome } from '@/lib/route-home';
import { locate } from '@/lib/places';
import { mappableAddress } from '@/lib/route-optimize';
import type { Point } from '@/lib/drive-estimate';
import type { Customer } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function GET(request: Request) {
  const date = new URL(request.url).searchParams.get('date');
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: 'date is required' }, { status: 400 });
  }
  try {
    const sb = supabaseServer();
    const { data, error } = await sb.from('appointments').select('id, customer_id').eq('scheduled_at', date);
    if (error) throw error;
    const visits = (data ?? []) as { id: string; customer_id: string }[];
    const [custs, logs, home] = await Promise.all([
      sb.from('customers').select('id, address, city, zip').in('id', visits.map((v) => v.customer_id)),
      sb.from('service_logs').select('appointment_id, completed_at').in('appointment_id', visits.map((v) => v.id)),
      getRouteHome(),
    ]);
    if (custs.error) throw custs.error;
    if (logs.error) throw logs.error;
    const address = new Map(((custs.data ?? []) as Customer[]).map((c) => [c.id, mappableAddress(c)]));

    // Without the map it still works, on typical drive times.
    const wanted = [home, ...Array.from(address.values())].filter((a): a is string => Boolean(a));
    const found = await locate(wanted).catch(() => new Map<string, Point>());

    const points: Record<string, Point> = {};
    for (const v of visits) {
      const p = found.get(address.get(v.customer_id) ?? '');
      if (p) points[v.id] = p;
    }
    const doneAt: Record<string, number> = {};
    for (const l of (logs.data ?? []) as { appointment_id: string; completed_at: string }[]) {
      doneAt[l.appointment_id] = Date.parse(l.completed_at);
    }
    return NextResponse.json({ points, home: home ? found.get(home) : undefined, doneAt });
  } catch (err) {
    console.error('route time failed', err instanceof Error ? err.message : 'unknown');
    return NextResponse.json({ error: 'Could not estimate the time left.' }, { status: 500 });
  }
}

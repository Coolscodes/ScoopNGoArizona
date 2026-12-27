// Turns street addresses into map points. Server-only.
//
// Uses the US Census Bureau geocoder, which is free and needs no account. It is
// sent street addresses and nothing else: no names, no phone numbers. Each one
// is looked up once, then remembered in a system row of the automations table.
import { supabaseServer } from './supabase';
import type { Point } from './drive-estimate';

export const PLACES_KEY = 'route_places';
const URL = 'https://geocoding.geo.census.gov/geocoder/locations/addressbatch';

export class PlacesError extends Error {}

// Reads the reply: "id","address sent","Match","Exact","address found","lng,lat",...
export function parseMatches(csv: string): Map<number, Point> {
  const out = new Map<number, Point>();
  for (const line of csv.split('\n')) {
    const cols = Array.from(line.matchAll(/"([^"]*)"/g), (m) => m[1]);
    if (cols[2] !== 'Match' || !/, AZ,/.test(cols[4] ?? '')) continue;
    const [lng, lat] = (cols[5] ?? '').split(',').map(Number);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat && lng) out.set(Number(cols[0]), [lat, lng]);
  }
  return out;
}

async function lookUp(addresses: string[]): Promise<Map<string, Point>> {
  const csv = addresses
    .map((a, i) => `${i},"${a.replace(/["\r\n]/g, ' ').replace(/,?\s*(united states|usa)\.?\s*$/i, '')}",,,`)
    .join('\n');
  const form = new FormData();
  form.append('benchmark', 'Public_AR_Current');
  form.append('addressFile', new Blob([csv], { type: 'text/csv' }), 'addresses.csv');
  let text: string;
  try {
    const res = await fetch(URL, { method: 'POST', body: form, cache: 'no-store', signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(String(res.status));
    text = await res.text();
  } catch (err) {
    console.error('places: lookup failed', err instanceof Error ? err.name : '');
    throw new PlacesError('The address lookup is not answering. Try again in a minute.');
  }
  const found = parseMatches(text);
  return new Map(addresses.flatMap((a, i) => (found.has(i) ? [[a, found.get(i) as Point] as const] : [])));
}

// Points for these addresses. Any it could not find are left out of the map.
export async function locate(addresses: string[]): Promise<Map<string, Point>> {
  const sb = supabaseServer();
  const { data } = await sb.from('automations').select('config').eq('key', PLACES_KEY).maybeSingle();
  const saved = ((data as { config?: Record<string, Point> } | null)?.config ?? {}) as Record<string, Point>;
  const out = new Map<string, Point>();
  const missing: string[] = [];
  for (const a of Array.from(new Set(addresses))) {
    if (Object.hasOwn(saved, a)) out.set(a, saved[a]);
    else missing.push(a);
  }
  if (!missing.length) return out;

  const found = await lookUp(missing);
  found.forEach((point, a) => out.set(a, point));
  if (found.size) {
    // Only a shortcut for next time, so a failed save does not matter.
    await sb.from('automations').upsert(
      {
        key: PLACES_KEY,
        label: 'Route map points (system)',
        enabled: false,
        config: { ...saved, ...Object.fromEntries(found) },
      },
      { onConflict: 'key' }
    );
  }
  return out;
}

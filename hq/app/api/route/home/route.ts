// The address the route starts and ends at. Staff only (middleware).
//   GET -> { address: string | null }
//   PUT { address } -> { ok: true }
import { NextResponse } from 'next/server';
import { getRouteHome, saveRouteHome } from '@/lib/route-home';
import { locate, PlacesError } from '@/lib/places';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json({ address: await getRouteHome() });
  } catch {
    return NextResponse.json({ error: 'Could not load the address' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const body = (await request.json().catch(() => null)) as { address?: unknown } | null;
  const address = typeof body?.address === 'string' ? body.address.trim() : '';
  if (address.length > 200 || !/\d/.test(address) || !/\s/.test(address)) {
    return NextResponse.json({ error: 'Enter the full street address, with city and ZIP.' }, { status: 400 });
  }
  try {
    if (!(await locate([address])).size) {
      return NextResponse.json({ error: 'That address could not be found. Check the spelling, city and ZIP.' }, { status: 422 });
    }
    await saveRouteHome(address);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof PlacesError ? err.message : 'Could not save the address';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

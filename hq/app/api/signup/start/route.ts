// POST /api/signup/start { token } -> 200 { url }, the Stripe page for a client
// who tapped the button on /start/<token>. Public: the token is the key, and the
// amount always comes from the offer Jett made, never from the browser.

import { NextResponse } from 'next/server';
import { openSignup, signupState } from '@/lib/signup-start';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
  const token = typeof body?.token === 'string' ? body.token : '';
  try {
    const state = await signupState(token);
    if (state.kind === 'missing') return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (state.kind === 'paid') return NextResponse.json({ error: 'Already paid' }, { status: 409 });
    return NextResponse.json({ url: await openSignup(state, token) });
  } catch (err) {
    console.error('signup start failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Could not open the payment page' }, { status: 502 });
  }
}

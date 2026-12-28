// Finish setting up a client who bought a plan on the website.
//   GET  /api/signup/website?customer_id=  -> 200 { purchase: WebsitePurchase | null }
//   POST /api/signup/website { customer_id, first_visit } -> 200 { ok }
// Staff session only. Takes no money, the client already paid.

import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { stripe } from '@/lib/stripe';
import { supabaseServer } from '@/lib/supabase';
import { todayISO } from '@/lib/format';
import { addDaysISO, isISODate } from '@/lib/signup-plan';
import { pendingPurchase, schedulePurchase } from '@/lib/website-purchase';
import type { Customer } from '@/lib/types';

export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const signedIn = async () => Boolean(await getCurrentUser().catch(() => null));

async function find(customerId: string) {
  const sb = supabaseServer();
  const { data, error } = await sb.from('customers').select('*').eq('id', customerId).maybeSingle();
  if (error) throw new Error(error.message);
  const customer = data as Customer | null;
  return { sb, customer, purchase: customer ? await pendingPurchase(stripe(), sb, customer) : null };
}

export async function GET(request: Request) {
  if (!(await signedIn())) return fail('Unauthorized', 401);
  const id = new URL(request.url).searchParams.get('customer_id');
  if (!id) return fail('customer_id is required', 400);
  try {
    return NextResponse.json({ purchase: (await find(id)).purchase });
  } catch (err) {
    return fail(err instanceof Error ? err.message : 'Could not check Stripe', 502);
  }
}

export async function POST(request: Request) {
  if (!(await signedIn())) return fail('Unauthorized', 401);
  const body = (await request.json().catch(() => null)) as { customer_id?: string; first_visit?: string } | null;
  const first = body?.first_visit;
  if (!body?.customer_id || !isISODate(first)) return fail('Pick the first visit day', 400);
  const today = todayISO();
  if (first < addDaysISO(today, -60) || first > addDaysISO(today, 90)) {
    return fail('That day is too far away. Check the date.', 400);
  }
  try {
    const { sb, customer, purchase } = await find(body.customer_id);
    if (!customer) return fail('Client not found', 404);
    if (!purchase) return fail('This purchase is already set up, or it was refunded.', 409);
    await schedulePurchase(sb, customer, purchase, first);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return fail(err instanceof Error ? err.message : 'Could not book it', 500);
  }
}

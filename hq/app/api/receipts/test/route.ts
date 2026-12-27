// Send a sample receipt to a client's saved email without charging anything.
//
//   POST /api/receipts/test   { customer_id }
//   -> 200 { ok, sent_to }
//
// Uses the same sendReceiptEmail as real charges, so it proves the whole email
// path. Touches no money: no Stripe, no invoices, no payments. The address is
// always the one on the client record, never one from the request.
//
// Staff session only.

import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase';
import { getCurrentUser } from '@/lib/auth';
import { currentWeek, sendReceiptEmail } from '@/lib/charge-core';
import type { Customer } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = (await request.json().catch(() => null)) as { customer_id?: unknown } | null;
  if (typeof body?.customer_id !== 'string') {
    return NextResponse.json({ error: 'customer_id is required' }, { status: 400 });
  }

  const { data, error } = await supabaseServer()
    .from('customers')
    .select('*')
    .eq('id', body.customer_id)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const customer = data as Customer | null;
  if (!customer) return NextResponse.json({ error: 'Client not found' }, { status: 404 });
  if (!customer.email?.trim()) {
    return NextResponse.json({ error: 'No email saved for this client' }, { status: 400 });
  }

  const ok = await sendReceiptEmail(customer, {
    amount: customer.price_per_visit || 1,
    period: `Week of ${currentWeek().weekLabel}`,
    test: true,
  });
  if (!ok) {
    return NextResponse.json({ error: 'Resend did not accept the email. Check the logs.' }, { status: 502 });
  }
  return NextResponse.json({ ok: true, sent_to: customer.email.trim() });
}

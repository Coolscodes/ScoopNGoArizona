// Charge a "bill monthly" client for a whole month in one card payment.
//
//   GET  /api/charge/month?customer_id=...&month=YYYY-MM
//     -> 200 { month, label, amount, visit_dates, carried_over, weeks }
//        A preview. Charges nothing, writes nothing.
//   POST /api/charge/month  { customer_id, month? }
//     -> 200 { charged: true, amount, label, weeks, problems? }
//     -> 402 card declined or no card (nothing is written)
//     -> 409 nothing left to charge for that month
//
// month defaults to defaultBillingMonth(): this month, or next month from the
// 25th on. See lib/monthly-billing.ts for what a month includes.
//
// The amount is always recomputed on the server from the schedule and the
// paid weeks, never taken from the browser, so a stale preview can not charge
// the wrong total. The Stripe idempotency key covers the exact weeks being
// charged, so a double tap or a retry can not charge the same month twice.
//
// Staff session only.

import { NextResponse } from 'next/server';
import { stripe, dollarsToCents } from '@/lib/stripe';
import { supabaseServer } from '@/lib/supabase';
import { getCurrentUser } from '@/lib/auth';
import { defaultPaymentMethodFor, sendReceiptEmail } from '@/lib/charge-core';
import { bookCoveredWeeks } from '@/lib/signup-booking';
import { fullName } from '@/lib/format';
import type { Customer } from '@/lib/types';
import {
  buildMonthlyBill,
  defaultBillingMonth,
  isBillingMonth,
  isMonthlyBilled,
  visitList,
  type MonthlyBill,
} from '@/lib/monthly-billing';

export const dynamic = 'force-dynamic';

async function staffOnly(): Promise<NextResponse | null> {
  try {
    if (await getCurrentUser()) return null;
  } catch {
    /* fall through */
  }
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
}

async function loadClient(customerId: string | null | undefined) {
  if (!customerId) {
    return { error: NextResponse.json({ error: 'customer_id is required' }, { status: 400 }) };
  }
  const sb = supabaseServer();
  const { data } = await sb.from('customers').select('*').eq('id', customerId).maybeSingle();
  const customer = data as Customer | null;
  if (!customer) {
    return { error: NextResponse.json({ error: 'Client not found' }, { status: 404 }) };
  }
  if (!isMonthlyBilled(customer)) {
    return {
      error: NextResponse.json(
        { error: 'This client is not set to bill monthly. Add the "bill monthly" flag first.' },
        { status: 400 }
      ),
    };
  }
  if (!customer.price_per_visit) {
    return { error: NextResponse.json({ error: 'No price per visit set' }, { status: 400 }) };
  }
  return { sb, customer };
}

function preview(bill: MonthlyBill) {
  return {
    month: bill.month,
    label: bill.label,
    price: bill.price,
    amount: bill.amount,
    visit_dates: bill.visitDates,
    carried_over: bill.carriedOver,
    weeks: bill.weeks.map((w) => ({ period_start: w.periodStart, visit_date: w.visitDate })),
  };
}

export async function GET(request: Request) {
  const denied = await staffOnly();
  if (denied) return denied;

  const params = new URL(request.url).searchParams;
  const month = isBillingMonth(params.get('month')) ? params.get('month')! : defaultBillingMonth();
  const loaded = await loadClient(params.get('customer_id'));
  if ('error' in loaded) return loaded.error;

  try {
    const bill = await buildMonthlyBill(loaded.sb, loaded.customer, month);
    return NextResponse.json(preview(bill));
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not build the bill' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const denied = await staffOnly();
  if (denied) return denied;

  let body: { customer_id?: string; month?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const month = isBillingMonth(body.month) ? body.month : defaultBillingMonth();
  const loaded = await loadClient(body.customer_id);
  if ('error' in loaded) return loaded.error;
  const { sb, customer } = loaded;

  let bill: MonthlyBill;
  try {
    bill = await buildMonthlyBill(sb, customer, month);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not build the bill' },
      { status: 500 }
    );
  }
  if (!bill.weeks.length || bill.amount <= 0) {
    return NextResponse.json(
      { error: `Nothing to charge for ${bill.label}. Every visit is already paid.` },
      { status: 409 }
    );
  }
  if (!customer.stripe_customer_id) {
    return NextResponse.json({ error: 'No card on file. Send a card setup link first.' }, { status: 402 });
  }

  const sk = stripe();
  let piId: string;
  try {
    const pmId = await defaultPaymentMethodFor(sk, customer.stripe_customer_id);
    if (!pmId) {
      return NextResponse.json({ error: 'No saved card found. Send a card setup link first.' }, { status: 402 });
    }
    const name = fullName(customer);
    const pi = await sk.paymentIntents.create(
      {
        amount: dollarsToCents(bill.amount),
        currency: 'usd',
        customer: customer.stripe_customer_id,
        payment_method: pmId,
        confirm: true,
        off_session: true,
        description: `Scoop N Go Arizona: ${bill.label}, ${bill.weeks.length} visits (${visitList(bill.visitDates)})`,
        metadata: {
          customer_id: customer.id,
          customer_name: name,
          monthly: 'true',
          billing_month: bill.month,
          period_starts: bill.weeks.map((w) => w.periodStart).join(','),
        },
      },
      {
        idempotencyKey: `month-${customer.id}-${bill.month}-${bill.weeks.map((w) => w.periodStart).join('_')}`,
      }
    );
    if (pi.status !== 'succeeded') {
      return NextResponse.json(
        { error: `Card was not charged (${pi.status}). Nothing was recorded.` },
        { status: 402 }
      );
    }
    piId = pi.id;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Charge failed' },
      { status: 402 }
    );
  }

  const { weeks: booked, problems } = await bookCoveredWeeks(sb, customer, bill.weeks, {
    method: 'card',
    label: `$${bill.amount.toFixed(2)} ${bill.label} charge`,
    reference: piId,
  });

  await sendReceiptEmail(customer, {
    amount: bill.amount,
    period: bill.label,
    visits: visitList(bill.visitDates),
  });

  return NextResponse.json({
    charged: true,
    amount: bill.amount,
    label: bill.label,
    weeks: booked.map((w) => ({ period_start: w.periodStart, booked: w.booked })),
    ...(problems.length ? { problems } : {}),
  });
}

// Workstream 6, Manual / weekly auto-charge.
// The charging core (PaymentIntent, invoice upsert, payments row, receipt and
// failure emails, AR record on decline) lives in lib/charge-core.ts, shared
// with the charge-on-completion hooks in /api/route and /api/visits.
//
// Auth: CRON_SECRET (Bearer or x-cron-secret; used by Vercel cron) OR a
// logged-in staff session (the Charge Clients modal). Fail closed if
// CRON_SECRET is unset.

import { NextResponse } from 'next/server';
import { stripe } from '@/lib/stripe';
import { supabaseServer } from '@/lib/supabase';
import { getCurrentUser } from '@/lib/auth';
import {
  currentWeek,
  weekFromPeriodStart,
  oldestOpenInvoice,
  chargeCustomerForWeek,
  type ChargeResult,
} from '@/lib/charge-core';
import type { Customer } from '@/lib/types';
import { fullName } from '@/lib/format';
import { buildMonthlyBill, defaultBillingMonth, isMonthlyBilled, type MonthlyBill } from '@/lib/monthly-billing';
import { isChargeFor, type ChargeFor } from '@/lib/charge-split';
import { chargeFlexible } from '@/lib/flex-charge';

export const dynamic = 'force-dynamic';

// --- auth ------------------------------------------------------------------

function hasCronSecret(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // fail closed if unset
  const auth = request.headers.get('authorization');
  const bearer = auth?.startsWith('Bearer ') ? auth.slice(7) : '';
  const header = request.headers.get('x-cron-secret') || '';
  return bearer === secret || header === secret;
}

async function authorized(request: Request): Promise<boolean> {
  if (hasCronSecret(request)) return true;
  try {
    return Boolean(await getCurrentUser());
  } catch {
    return false;
  }
}

// --- handler ----------------------------------------------------------------

export async function POST(request: Request) {
  if (!(await authorized(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: {
    customer_ids?: unknown; amounts?: unknown; weeks?: unknown;
    what?: unknown; month_weeks?: unknown; run_id?: unknown;
  } = {};
  try {
    body = ((await request.json()) ?? {}) as typeof body;
  } catch {
    // Empty body is allowed below; treated as no selection.
  }

  const customerIds = Array.isArray(body.customer_ids)
    ? (body.customer_ids as unknown[]).filter((v): v is string => typeof v === 'string')
    : [];

  // Optional per-client amount overrides from the Charge Clients modal. Only
  // values >= $1 are honored; anything else falls back to price_per_visit.
  const overrides = new Map<string, number>();
  if (body.amounts && typeof body.amounts === 'object' && !Array.isArray(body.amounts)) {
    for (const [id, v] of Object.entries(body.amounts as Record<string, unknown>)) {
      const n = typeof v === 'number' ? v : parseFloat(String(v));
      if (!Number.isNaN(n) && n >= 1) overrides.set(id, Math.round(n * 100) / 100);
    }
  }

  // Optional per-client week picks (period_start YYYY-MM-DD) from the modal.
  // Without a pick, the charge applies to the client's oldest unpaid week, or
  // the current week when they are caught up.
  const weekPicks = new Map<string, string>();
  if (body.weeks && typeof body.weeks === 'object' && !Array.isArray(body.weeks)) {
    for (const [id, v] of Object.entries(body.weeks as Record<string, unknown>)) {
      if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) weekPicks.set(id, v);
    }
  }

  // What the money is for, when it is not one plain week: a monthly client's
  // month, a tip, or an extra charge. These always need a typed amount.
  const whatFor = new Map<string, ChargeFor>();
  if (body.what && typeof body.what === 'object') {
    for (const [id, v] of Object.entries(body.what as Record<string, unknown>)) {
      if (isChargeFor(v)) whatFor.set(id, v);
    }
  }
  const runId = typeof body.run_id === 'string' && /^[\w-]{8,64}$/.test(body.run_id) ? body.run_id : null;
  if (whatFor.size && !runId) {
    return NextResponse.json({ error: 'Refresh the page and try again' }, { status: 400 });
  }

  const week = currentWeek();

  if (!customerIds.length) {
    return NextResponse.json({ error: 'No customers selected' }, { status: 400 });
  }

  const sb = supabaseServer();
  const sk = stripe();

  // Fetch only the selected customers.
  const { data: custData } = await sb
    .from('customers')
    .select('*')
    .in('id', customerIds)
    .order('first_name', { ascending: true });
  const customers = (custData ?? []) as Customer[];

  if (!customers.length) {
    return NextResponse.json({
      message: 'No customers found',
      week: week.weekLabel,
      results: [],
    });
  }

  // Only skip if already PAID this week, don't skip "sent" invoices.
  const { data: paidData } = await sb
    .from('invoices')
    .select('customer_id')
    .eq('period_start', week.periodStart)
    .eq('status', 'paid');
  const alreadyPaid = new Set(
    ((paidData ?? []) as { customer_id: string }[]).map((i) => i.customer_id)
  );

  const results: ChargeResult[] = [];

  for (const c of customers) {
    const name = fullName(c);

    const what = whatFor.get(c.id);
    if (what && runId) {
      const amount = overrides.get(c.id);
      if (!amount) {
        results.push({ name, status: 'skipped', reason: 'Enter an amount of at least $1' });
        continue;
      }
      let bill: MonthlyBill | undefined;
      if (what === 'month') {
        try {
          bill = await buildMonthlyBill(sb, c, defaultBillingMonth());
        } catch {
          results.push({ name, status: 'skipped', reason: 'Could not load the visits. Not charged.' });
          continue;
        }
        // Only charge against the visits he was shown.
        const shown = (body.month_weeks as Record<string, unknown> | undefined)?.[c.id];
        if (!isMonthlyBilled(c) || !bill.weeks.length || String(shown) !== bill.weeks.map((w) => w.periodStart).join(',')) {
          results.push({ name, status: 'skipped', reason: 'Their visits changed. Not charged. Close this and open it again.' });
          continue;
        }
      }
      results.push(await chargeFlexible(sb, sk, c, { amount, what, runId, bill }));
      continue;
    }

    // Monthly clients pay for the month in one charge (/api/charge/month). A
    // weekly charge here would bill a week the monthly charge also covers.
    if (isMonthlyBilled(c)) {
      results.push({ name, status: 'skipped', reason: 'Bills monthly. Pick the month, a tip or an extra charge in Charge Clients' });
      continue;
    }

    const chargeAmount = overrides.get(c.id) ?? c.price_per_visit ?? 0;
    if (!chargeAmount) {
      results.push({ name, status: 'skipped', reason: 'No price set' });
      continue;
    }
    if (!c.stripe_customer_id) {
      results.push({ name, status: 'skipped', reason: 'No card on file' });
      continue;
    }

    // Which week does this money apply to? Explicit pick from the modal wins,
    // then the oldest unpaid week, then the current week.
    const picked = weekPicks.get(c.id);
    let targetWeek = week;
    if (picked) {
      targetWeek = weekFromPeriodStart(picked);
      const { data: pickedPaid } = await sb
        .from('invoices')
        .select('id')
        .eq('customer_id', c.id)
        .eq('period_start', picked)
        .eq('status', 'paid')
        .limit(1);
      if ((pickedPaid ?? []).length > 0) {
        results.push({
          name,
          status: 'skipped',
          reason: `Week of ${targetWeek.weekLabel} already paid`,
        });
        continue;
      }
    } else {
      const open = await oldestOpenInvoice(sb, c.id);
      if (open?.period_start) {
        targetWeek = weekFromPeriodStart(open.period_start);
      } else if (alreadyPaid.has(c.id)) {
        results.push({ name, status: 'skipped', reason: 'Already charged this week' });
        continue;
      }
    }

    results.push(await chargeCustomerForWeek(sb, sk, c, targetWeek, chargeAmount));
  }

  const charged = results.filter((r) => r.status === 'charged').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  const skipped = results.filter((r) => r.status === 'skipped').length;
  const total = results
    .filter((r): r is Extract<ChargeResult, { status: 'charged' }> => r.status === 'charged')
    .reduce((s, r) => s + (r.amount || 0), 0);

  return NextResponse.json({
    week: week.weekLabel,
    charged,
    failed,
    skipped,
    total,
    results,
  });
}

// GET /api/charge, eligibility preview for the Charge Clients modal.
// Returns every active client with the state needed for an accurate run:
// price, card on file, whether this week is already paid, and any open
// (sent/overdue) invoice amount for the week (used to pre-fill amounts).
export async function GET(request: Request) {
  if (!(await authorized(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const week = currentWeek();
  const sb = supabaseServer();

  const { data: custData } = await sb
    .from('customers')
    .select('*')
    .eq('active', true)
    .order('first_name', { ascending: true });
  const customers = (custData ?? []) as Customer[];

  const { data: invData } = await sb
    .from('invoices')
    .select('customer_id, amount, status, period_start')
    .or(`period_start.eq.${week.periodStart},status.in.(sent,overdue)`)
    .order('period_start', { ascending: true });
  const invoices = (invData ?? []) as {
    customer_id: string;
    amount: number;
    status: string;
    period_start: string | null;
  }[];

  const paid = new Set(
    invoices
      .filter((i) => i.status === 'paid' && i.period_start === week.periodStart)
      .map((i) => i.customer_id)
  );
  const openAmount = new Map<string, number>();
  // Every unpaid week per client, oldest first, for the modal's week picker.
  const openWeeks = new Map<
    string,
    { periodStart: string; label: string; amount: number }[]
  >();
  for (const i of invoices) {
    if (i.status !== 'sent' && i.status !== 'overdue') continue;
    if (i.period_start === week.periodStart) {
      openAmount.set(
        i.customer_id,
        (openAmount.get(i.customer_id) ?? 0) + (Number(i.amount) || 0)
      );
    }
    if (i.period_start) {
      const list = openWeeks.get(i.customer_id) ?? [];
      list.push({
        periodStart: i.period_start,
        label: weekFromPeriodStart(i.period_start).weekLabel,
        amount: Number(i.amount) || 0,
      });
      openWeeks.set(i.customer_id, list);
    }
  }

  // What each monthly client would pay for the month right now.
  const bills = new Map<string, MonthlyBill>();
  await Promise.all(
    customers.filter((c) => isMonthlyBilled(c) && c.price_per_visit).map(async (c) => {
      try {
        bills.set(c.id, await buildMonthlyBill(sb, c, defaultBillingMonth()));
      } catch {
        // They can still be charged a tip or an extra.
      }
    })
  );

  return NextResponse.json({
    week: {
      label: week.weekLabel,
      periodStart: week.periodStart,
      periodEnd: week.periodEnd,
    },
    clients: customers.map((c) => ({
      id: c.id,
      name: fullName(c),
      serviceType: c.service_type ?? null,
      preferredDay: c.preferred_day ?? null,
      price: c.price_per_visit ?? null,
      hasCard: Boolean(c.stripe_payment_method_id),
      stripeCustomerId: c.stripe_customer_id ?? null,
      email: c.email ?? null,
      paidThisWeek: paid.has(c.id),
      openThisWeek: openAmount.get(c.id) ?? null,
      openWeeks: openWeeks.get(c.id) ?? [],
      autoCharge: Boolean(c.auto_charge),
      billsMonthly: isMonthlyBilled(c),
      month: bills.get(c.id)?.weeks.length
        ? {
            label: bills.get(c.id)!.label,
            price: bills.get(c.id)!.price,
            amount: bills.get(c.id)!.amount,
            weeks: bills.get(c.id)!.weeks.map((w) => ({ periodStart: w.periodStart, visitDate: w.visitDate })),
          }
        : null,
    })),
  });
}

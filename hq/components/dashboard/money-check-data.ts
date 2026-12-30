// Loads the rows behind the Money check. Server-only. Reads only, never writes.

import { stripe } from '@/lib/stripe';
import { supabaseServer } from '@/lib/supabase';
import { BUSINESS_TZ, todayISO } from '@/lib/format';
import { addDaysISO } from '@/lib/signup-plan';
import {
  CHECK_DAYS,
  buildMoneyCheck,
  type MoneyCharge,
  type MoneyCheck,
  type MoneyCustomer,
  type MoneyInvoice,
  type MoneyVisit,
} from '@/lib/money-check';

async function recentCharges(since: string): Promise<MoneyCharge[] | null> {
  try {
    const out: MoneyCharge[] = [];
    const created = { gte: Math.floor(new Date(`${since}T07:00:00Z`).getTime() / 1000) };
    let after: string | undefined;
    // Five pages is 500 charges, far past what 45 days holds today.
    for (let page = 0; page < 5; page++) {
      const list = await stripe().charges.list(
        { limit: 100, created, ...(after ? { starting_after: after } : {}) },
        { timeout: 8000, maxNetworkRetries: 1 }
      );
      for (const c of list.data) {
        const pi = typeof c.payment_intent === 'string' ? c.payment_intent : c.payment_intent?.id;
        const customer = typeof c.customer === 'string' ? c.customer : c.customer?.id ?? null;
        // Tips and one-off payments have no Stripe customer and are not invoiced.
        if (c.status !== 'succeeded' || !pi || !customer) continue;
        out.push({
          payment_intent: pi,
          customer,
          net: (c.amount - c.amount_refunded) / 100,
          created: new Date(c.created * 1000).toLocaleDateString('en-CA', { timeZone: BUSINESS_TZ }),
          name: c.billing_details?.name,
        });
      }
      if (!list.has_more) return out;
      after = list.data[list.data.length - 1]?.id;
    }
    return out;
  } catch {
    return null;
  }
}

export async function getMoneyCheck(): Promise<(MoneyCheck & { stripeOk: boolean }) | null> {
  const today = todayISO();
  const since = addDaysISO(today, -CHECK_DAYS);
  try {
    const sb = supabaseServer();
    // A signup payment can be booked to weeks before and after it, so look a
    // little further back than the charges do.
    const [cust, inv, vis, charges] = await Promise.all([
      sb.from('customers').select('id, first_name, last_name, active, price_per_visit, frequency_weeks, flags, stripe_customer_id, stripe_payment_method_id'),
      sb
        .from('invoices')
        .select('customer_id, period_start, due_date, amount, status, notes, payments(amount, method, paid_at, notes)')
        // Tips and extra charges have no week on them.
        .or(`period_start.gte.${addDaysISO(since, -45)},period_start.is.null`)
        .limit(1000),
      sb
        .from('appointments')
        .select('customer_id, scheduled_at, status')
        .gte('scheduled_at', addDaysISO(since, -7))
        .lte('scheduled_at', addDaysISO(today, 90))
        .limit(1000),
      recentCharges(since),
    ]);
    if (cust.error || inv.error || vis.error) return null;
    const result = buildMoneyCheck({
      today,
      customers: (cust.data ?? []) as MoneyCustomer[],
      invoices: (inv.data ?? []) as unknown as MoneyInvoice[],
      visits: (vis.data ?? []) as MoneyVisit[],
      charges,
    });
    return { ...result, stripeOk: charges !== null };
  } catch {
    return null;
  }
}

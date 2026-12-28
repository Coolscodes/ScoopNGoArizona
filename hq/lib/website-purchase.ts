// Plans bought on the marketing site. Server-only.
//
// Checkout there asks "when should we start?" but never for a real date, so the
// purchase waits until the first visit day is picked on the client page. Then
// this books the visit, the free and prepaid weeks, and the ongoing schedule.
// The session metadata is written by api/stripe-subscription.js.

import type Stripe from 'stripe';
import type { supabaseServer } from './supabase';
import type { Customer } from './types';
import { bookCoveredWeeks } from './signup-booking';
import { addDaysISO, coveredVisits, round2, weekdayName, type SignupPlan } from './signup-plan';

type Supa = ReturnType<typeof supabaseServer>;

export interface WebsitePurchase {
  paymentIntent: string;
  planLabel: string;
  oneTime: boolean;
  plan: SignupPlan;
  wants: string | null; // what they answered at checkout
}

const PLANS: Record<string, { label: string; weeks: number }> = {
  weekly: { label: 'Weekly', weeks: 1 },
  biweekly: { label: 'Bi-weekly', weeks: 2 },
  monthly: { label: 'Monthly', weeks: 4 },
  onetime: { label: 'One-time', weeks: 1 },
};
const WANTS: Record<string, string> = {
  asap: 'as soon as possible',
  thisweek: 'later that week',
  nextweek: 'the week after they bought',
  flexible: 'flexible, text them to schedule',
};

export function readPurchase(s: Stripe.Checkout.Session): WebsitePurchase | null {
  const meta = s.metadata ?? {};
  const kind = PLANS[meta.plan ?? ''];
  const pi = s.payment_intent;
  if (!kind || s.payment_status !== 'paid' || !pi) return null;
  const charge = typeof pi === 'string' ? null : pi.latest_charge;
  if (charge && typeof charge !== 'string' && charge.amount_refunded > 0) return null;

  const paid = Math.max(1, parseInt(meta.paid_visits ?? '') || 1);
  const free = meta.free_first_cleanup === 'true' ? 1 : 0;
  const total = (s.amount_total ?? 0) / 100;
  return {
    paymentIntent: typeof pi === 'string' ? pi : pi.id,
    planLabel: kind.label,
    oneTime: meta.plan === 'onetime',
    plan: {
      price_per_visit: (parseInt(meta.per_visit_cents ?? '') || 0) / 100 || round2(total / paid),
      frequency_weeks: kind.weeks,
      covered_visits: paid + free,
      free_visits: free,
      signup_total: total,
    },
    wants: WANTS[s.custom_fields?.find((f) => f.key === 'first_cleanup')?.dropdown?.value ?? ''] ?? null,
  };
}

async function recordedFor(sb: Supa, paymentIntent: string): Promise<number> {
  const { data, error } = await sb.from('payments').select('amount').like('notes', `%${paymentIntent}%`);
  if (error) throw new Error(error.message);
  return round2(((data ?? []) as { amount: number }[]).reduce((sum, p) => sum + Number(p.amount), 0));
}

// The newest website purchase whose money or first visit is not in HQ yet.
export async function pendingPurchase(
  sk: Stripe,
  sb: Supa,
  customer: Pick<Customer, 'stripe_customer_id' | 'start_date'>
): Promise<WebsitePurchase | null> {
  if (!customer.stripe_customer_id) return null;
  const list = await sk.checkout.sessions.list({
    customer: customer.stripe_customer_id,
    limit: 20,
    expand: ['data.payment_intent.latest_charge'],
  });
  for (const s of [...list.data].sort((a, b) => b.created - a.created)) {
    const found = readPurchase(s);
    if (!found) continue;
    const recorded = await recordedFor(sb, found.paymentIntent);
    if (recorded < found.plan.signup_total || !customer.start_date) return found;
  }
  return null;
}

// Safe to run again after a failure: start_date is written last, and everything
// before it checks for what is already there.
export async function schedulePurchase(
  sb: Supa,
  customer: Customer,
  purchase: WebsitePurchase,
  firstVisit: string
): Promise<void> {
  const { plan, oneTime, paymentIntent } = purchase;

  if ((await recordedFor(sb, paymentIntent)) < plan.signup_total) {
    const { problems } = await bookCoveredWeeks(sb, customer, coveredVisits(firstVisit, plan), {
      method: 'card',
      label: `$${plan.signup_total.toFixed(2)} signup`,
      reference: paymentIntent,
    });
    if (problems.length) throw new Error(`Some weeks did not save. ${problems.join('; ')}`);
  }

  const { data: there, error: readError } = await sb
    .from('appointments')
    .select('id')
    .eq('customer_id', customer.id)
    .eq('scheduled_at', firstVisit)
    .neq('status', 'cancelled')
    .limit(1);
  if (readError) throw new Error(readError.message);
  if (!there?.length) {
    const { error } = await sb.from('appointments').insert({
      customer_id: customer.id,
      scheduled_at: firstVisit,
      status: 'scheduled',
      service_type: customer.service_type ?? null,
      route_position: customer.route_order ?? null,
    });
    if (error) throw new Error(error.message);
  }

  const { error } = await sb
    .from('customers')
    .update({
      start_date: firstVisit,
      preferred_day: weekdayName(firstVisit),
      // The daily job adds visits from here on. A one-time cleanup has no next one.
      next_visit_date: oneTime ? null : addDaysISO(firstVisit, plan.frequency_weeks * 7),
      ...(oneTime ? {} : { frequency_weeks: plan.frequency_weeks }),
      ...(customer.price_per_visit ? {} : { price_per_visit: plan.price_per_visit }),
    })
    .eq('id', customer.id);
  if (error) throw new Error(error.message);
}

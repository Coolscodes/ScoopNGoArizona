// Charges that are not one plain week: a monthly client's whole month at any
// amount, a tip, or an extra charge. Used by POST /api/charge. Server-only.
//
// Tips and extras go on their own invoice with no week on it. Giving them a
// week would make that week look paid when the visit has not been.

import type Stripe from 'stripe';
import type { supabaseServer } from './supabase';
import type { Customer } from './types';
import { defaultPaymentMethodFor, sendReceiptEmail, type ChargeResult } from './charge-core';
import { splitMonth, type ChargeFor } from './charge-split';
import { fullName, todayISO } from './format';
import { visitList, type MonthlyBill } from './monthly-billing';
import { bookCoveredWeeks } from './signup-booking';
import { dollarsToCents } from './stripe';

type Supa = ReturnType<typeof supabaseServer>;

export async function chargeFlexible(
  sb: Supa,
  sk: Stripe,
  c: Customer,
  opts: { amount: number; what: ChargeFor; runId: string; bill?: MonthlyBill }
): Promise<ChargeResult> {
  const { amount, what, runId, bill } = opts;
  const name = fullName(c);
  const usd = (n: number) => `$${n.toFixed(2)}`;
  if (!c.stripe_customer_id) return { name, status: 'skipped', reason: 'No card on file' };

  const split = bill ? splitMonth(bill.weeks.length, bill.price, amount) : { covered: 0, left: amount };
  const weeks = bill ? bill.weeks.slice(0, split.covered) : [];
  const leftIsTip = what === 'tip' || (what === 'month' && weeks.length > 0 && weeks.length === bill?.weeks.length);
  const visits = visitList(weeks.map((w) => w.visitDate));
  const period = bill && weeks.length ? bill.label : leftIsTip ? 'Tip' : 'Extra charge';

  let piId: string;
  try {
    const pmId = await defaultPaymentMethodFor(sk, c.stripe_customer_id);
    if (!pmId) return { name, status: 'skipped', reason: 'No payment method found, send card setup link' };
    const pi = await sk.paymentIntents.create(
      {
        amount: dollarsToCents(amount),
        currency: 'usd',
        customer: c.stripe_customer_id,
        payment_method: pmId,
        confirm: true,
        off_session: true,
        description: `Scoop N Go Arizona: ${period}${visits ? ` (${visits})` : ''}`,
        metadata: {
          customer_id: c.id,
          customer_name: name,
          charge_for: what,
          period_starts: weeks.map((w) => w.periodStart).join(','),
        },
      },
      // The same screen can never charge the same client twice.
      { idempotencyKey: `flex-${runId}-${c.id}` }
    );
    if (pi.status !== 'succeeded') return { name, status: 'failed', reason: `Card was not charged (${pi.status})` };
    piId = pi.id;
  } catch (err) {
    return { name, status: 'failed', reason: err instanceof Error ? err.message : 'Charge failed' };
  }

  // The money has moved. From here on a problem is reported, never raised.
  const problems: string[] = [];
  const label = `${usd(amount)} ${bill && weeks.length ? `${bill.label} charge` : 'charge'}`;
  if (weeks.length) {
    const booked = await bookCoveredWeeks(sb, c, weeks, { method: 'card', label, reference: piId });
    problems.push(...booked.problems);
  }
  if (split.left > 0) {
    try {
      const { data: seen } = await sb.from('invoices').select('id').eq('stripe_payment_intent_id', piId).is('period_start', null).limit(1);
      if (!(seen ?? []).length) {
        const { data, error } = await sb
          .from('invoices')
          .insert({
            customer_id: c.id,
            amount: split.left,
            status: 'paid',
            due_date: todayISO(),
            notes: `${leftIsTip ? 'Tip' : 'Extra charge'}, part of the ${label}`,
            stripe_payment_intent_id: piId,
          })
          .select('id')
          .single();
        if (error) throw new Error(error.message);
        const pay = await sb.from('payments').insert({
          invoice_id: (data as { id: string }).id,
          amount: split.left,
          method: 'card',
          paid_at: new Date().toISOString(),
          notes: `${label}, Stripe ${piId}`,
        });
        if (pay.error) throw new Error(pay.error.message);
      }
    } catch (err) {
      problems.push(`${leftIsTip ? 'tip' : 'extra'}: ${err instanceof Error ? err.message : 'write failed'}`);
    }
  }

  await sendReceiptEmail(c, {
    amount,
    period,
    ...(visits ? { visits } : {}),
    ...(weeks.length && split.left > 0 ? { extra: { label: leftIsTip ? 'Tip included' : 'Extra included', amount: split.left } } : {}),
  });

  return {
    name,
    status: 'charged',
    amount,
    ...(problems.length ? { reason: `Card was charged, but HQ could not record all of it: ${problems.join('; ')}. Do not charge again.` } : {}),
  };
}

// Rules for sending a signup payment link again. Server-only.
//
// Stripe Checkout links die after 24 hours, so a client who does not pay the
// same day needs a new one. The earlier session still carries the offer they
// were given, which is where the numbers for the new link come from.

import type Stripe from 'stripe';
import { isISODate } from './signup-plan';

export interface PriorSignup {
  paid: boolean; // some signup link for this client was paid, and not refunded
  offer: {
    amount: number;
    covered_visits: number;
    free_visits: number;
    first_visit: string | null;
    status: string; // open, expired or complete
  } | null;
}

type Session = Stripe.Checkout.Session;

export async function signupSessions(sk: Stripe, stripeCustomerId: string): Promise<Session[]> {
  const list = await sk.checkout.sessions.list({
    customer: stripeCustomerId,
    limit: 100,
    expand: ['data.payment_intent.latest_charge'],
  });
  return list.data
    .filter((s) => s.metadata?.signup === 'true')
    .sort((a, b) => b.created - a.created);
}

function wasRefunded(session: Session): boolean {
  const pi = session.payment_intent;
  const charge = pi && typeof pi !== 'string' ? pi.latest_charge : null;
  return Boolean(charge && typeof charge !== 'string' && charge.amount_refunded > 0);
}

export function readPriorSignup(sessions: Session[]): PriorSignup {
  const paid = sessions.some((s) => s.payment_status === 'paid' && !wasRefunded(s));
  const latest = sessions[0];
  if (!latest) return { paid, offer: null };
  const meta = latest.metadata ?? {};
  return {
    paid,
    offer: {
      amount: Number(meta.signup_amount) || (latest.amount_total ?? 0) / 100,
      covered_visits: Math.max(0, parseInt(meta.covered_visits ?? '') || 0),
      free_visits: Math.max(0, parseInt(meta.free_visits ?? '') || 0),
      first_visit: isISODate(meta.first_visit) ? meta.first_visit : null,
      status: latest.status ?? '',
    },
  };
}

// Two live links means the client can pay twice, so the old ones go first. Stripe
// refuses to expire a session that was just paid, and that error is meant to
// stop the new link from being made.
export async function retireOpenLinks(sk: Stripe, sessions: Session[]): Promise<number> {
  const open = sessions.filter((s) => s.status === 'open');
  for (const s of open) await sk.checkout.sessions.expire(s.id);
  return open.length;
}

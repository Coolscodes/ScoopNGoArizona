// The signup payment link. Server-only.
//
// Stripe Checkout links die after 24 hours, so clients are never sent one. They
// get /start/<token>, which does not expire: each tap opens the Stripe page that
// is still good, or makes a new one. The newest Stripe session carries the offer
// they were given, which is where the numbers for the next one come from.

import type Stripe from 'stripe';
import { WEBSITE } from './checkout-result';
import { fullName } from './format';
import { dollarsToCents } from './stripe';
import { addDaysISO, cadenceLabel, isISODate } from './signup-plan';
import type { Customer } from './types';

const ORIGIN = process.env.NEXT_PUBLIC_BASE_URL || 'https://hq.scoopngoarizona.com';

export const startUrl = (token: string) => `${ORIGIN}/start/${token}`;

export interface SignupOffer {
  amount: number;
  covered_visits: number;
  free_visits: number;
  first_visit: string;
}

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

/**
 * The first visit to book when a link is paid late. An agreed day that came and
 * went moves to their next one, unless that visit really happened.
 */
export function firstVisitFor(agreed: string, frequencyWeeks: number, today: string, visited: boolean): string {
  let day = agreed;
  while (!visited && day < today) day = addDaysISO(day, frequencyWeeks * 7);
  return day;
}

/** One Stripe page that takes the signup money and keeps the card for later. */
export async function createSignupSession(
  sk: Stripe,
  customer: Customer,
  stripeCustomerId: string,
  offer: SignupOffer,
  token: string
): Promise<Session> {
  const name = fullName(customer) || 'Customer';
  const { amount, covered_visits: covered, free_visits: free } = offer;
  const freq = customer.frequency_weeks && customer.frequency_weeks > 0 ? customer.frequency_weeks : 1;
  const description = covered
    ? `${covered} visits${free ? `, first ${free > 1 ? `${free} ` : ''}free` : ''}, then ${
        customer.price_per_visit ? `$${customer.price_per_visit}` : 'your rate'
      } every ${cadenceLabel(freq)}`
    : 'Signup';

  return sk.checkout.sessions.create({
    customer: stripeCustomerId,
    mode: 'payment',
    payment_method_types: ['card'],
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: 'usd',
          unit_amount: dollarsToCents(amount),
          product_data: {
            name: 'Scoop N Go Arizona signup',
            description,
            images: [`${WEBSITE}/scoopngo-logo-shield.png`],
          },
        },
      },
    ],
    // This is the whole point: keep the card she pays with, so the ongoing
    // visits can be charged later without asking her for it again.
    payment_intent_data: {
      setup_future_usage: 'off_session',
      description: `Scoop N Go Arizona signup: ${name}`,
      metadata: { customer_id: customer.id, customer_name: name, signup: 'true' },
    },
    success_url: `${ORIGIN}/payment-success?type=intro&session_id={CHECKOUT_SESSION_ID}`,
    // Backing out lands on their own page, never the staff login.
    cancel_url: startUrl(token),
    // Read back by the webhook and /api/signup/confirm, so the weeks booked do
    // not depend on whatever the browser happens to be holding at the time.
    metadata: {
      customer_id: customer.id,
      customer_name: name,
      signup: 'true',
      signup_amount: String(amount),
      covered_visits: String(covered),
      free_visits: String(free),
      paid_visits: String(Math.max(0, covered - free)),
      first_visit: offer.first_visit,
    },
  });
}

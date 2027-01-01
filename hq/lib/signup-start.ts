// What a client's own signup page shows, and where its button goes. Server-only.

import { customerForToken } from '@/components/portal/data';
import { todayISO } from './format';
import { stripe } from './stripe';
import { supabaseServer } from './supabase';
import { createSignupSession, firstVisitFor, readPriorSignup, retireOpenLinks, signupSessions, type SignupOffer } from './signup-link';
import type { Customer } from './types';

export type SignupState =
  | { kind: 'missing' } // no such link, or they were archived
  | { kind: 'paid' }
  | { kind: 'ready'; customer: Customer; stripeCustomerId: string; offer: SignupOffer; openUrl: string | null; sessions: Awaited<ReturnType<typeof signupSessions>> };

export async function signupState(token: string): Promise<SignupState> {
  const customer = await customerForToken(token);
  if (!customer?.active || !customer.stripe_customer_id) return { kind: 'missing' };

  const sessions = await signupSessions(stripe(), customer.stripe_customer_id);
  const { paid, offer } = readPriorSignup(sessions);
  if (paid) return { kind: 'paid' };
  if (!offer || offer.amount <= 0) return { kind: 'missing' };

  // This link lasts, so they may have paid in cash since it was sent. Any payment
  // after the offer means it is settled, and nobody gets to pay it twice.
  const sb = supabaseServer();
  const since = new Date(sessions[0].created * 1000).toISOString();
  const [payments, visits] = await Promise.all([
    sb.from('payments').select('id, invoices!inner(customer_id)').eq('invoices.customer_id', customer.id).gte('created_at', since).limit(1),
    sb.from('appointments').select('id').eq('customer_id', customer.id).eq('status', 'completed').limit(1),
  ]);
  if (payments.error) throw payments.error;
  if (visits.error) throw visits.error;
  if (payments.data?.length) return { kind: 'paid' };

  const today = todayISO();
  const freq = customer.frequency_weeks && customer.frequency_weeks > 0 ? customer.frequency_weeks : 1;
  const agreed = offer.first_visit ?? customer.start_date ?? today;
  const first_visit = firstVisitFor(agreed, freq, today, Boolean(visits.data?.length));
  return {
    kind: 'ready',
    customer,
    stripeCustomerId: customer.stripe_customer_id,
    offer: { amount: offer.amount, covered_visits: offer.covered_visits, free_visits: offer.free_visits, first_visit },
    // A page still open carries the old first visit, so only reuse it when that holds.
    sessions,
    openUrl: sessions[0].status === 'open' && first_visit === agreed ? sessions[0].url : null,
  };
}

/** The Stripe page to send them to. Reuses an open one so two taps make one. */
export async function openSignup(state: Extract<SignupState, { kind: 'ready' }>, token: string): Promise<string> {
  if (state.openUrl) return state.openUrl;
  const sk = stripe();
  await retireOpenLinks(sk, state.sessions); // never two live pages to pay on
  const session = await createSignupSession(sk, state.customer, state.stripeCustomerId, state.offer, token);
  if (!session.url) throw new Error('Stripe did not return a Checkout URL');
  return session.url;
}

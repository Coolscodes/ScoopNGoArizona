// The signup payment link: one hosted Stripe page that takes the signup money
// AND keeps the card she pays with.
//
//   POST /api/signup/link
//     { customer_id, amount, covered_visits, free_visits, first_visit_date?, replace? }
//     -> 200 { url, session_id, stripe_customer_id }
//     replace: true turns off any earlier link still open, and refuses (409)
//     when a signup link was already paid. The client page sends this.
//
//   GET /api/signup/link?customer_id=...
//     -> 200 { paid, offer }  the client's last signup offer, to fill in a new link
//
// Why this exists next to /api/stripe/setup: that link saves a card and charges
// nothing, which means a new client has to get out her card twice, once to save
// it and once to pay the signup. This is a Checkout session in `payment` mode
// with setup_future_usage set to off_session, so the card that pays the $60 is
// attached to the Stripe customer and can be charged again later without her
// doing anything. The setup link stays for clients who are not prepaying.
//
// Nothing is written to the books here. Stripe tells us it was paid, and
// POST /api/signup/confirm is what reads that and marks the weeks.
//
// Staff session only.

import { NextResponse } from 'next/server';
import { stripe, dollarsToCents } from '@/lib/stripe';
import { supabaseServer } from '@/lib/supabase';
import { getCurrentUser } from '@/lib/auth';
import { fullName, todayISO } from '@/lib/format';
import type { Customer } from '@/lib/types';
import { cadenceLabel, isISODate, round2 } from '@/lib/signup-plan';
import { WEBSITE } from '@/lib/checkout-result';
import { readPriorSignup, retireOpenLinks, signupSessions } from '@/lib/signup-link';

export const dynamic = 'force-dynamic';

const ORIGIN = process.env.NEXT_PUBLIC_BASE_URL || 'https://hq.scoopngoarizona.com';

function num(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : parseFloat(String(value));
  return Number.isFinite(n) ? n : fallback;
}

export async function GET(request: Request) {
  try {
    if (!(await getCurrentUser())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const id = new URL(request.url).searchParams.get('customer_id');
  if (!id) return NextResponse.json({ error: 'customer_id is required' }, { status: 400 });

  const { data, error } = await supabaseServer()
    .from('customers')
    .select('stripe_customer_id')
    .eq('id', id)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Client not found' }, { status: 404 });

  const stripeCustomerId = (data as Pick<Customer, 'stripe_customer_id'>).stripe_customer_id;
  if (!stripeCustomerId) return NextResponse.json({ paid: false, offer: null });
  try {
    return NextResponse.json(readPriorSignup(await signupSessions(stripe(), stripeCustomerId)));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not reach Stripe';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

export async function POST(request: Request) {
  try {
    if (!(await getCurrentUser())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: {
    customer_id?: string;
    amount?: number;
    covered_visits?: number;
    free_visits?: number;
    first_visit_date?: string;
    replace?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body.customer_id) {
    return NextResponse.json({ error: 'customer_id is required' }, { status: 400 });
  }
  const amount = round2(num(body.amount, 0));
  if (amount <= 0) {
    return NextResponse.json({ error: 'Amount must be more than $0' }, { status: 400 });
  }

  const sb = supabaseServer();
  const { data } = await sb
    .from('customers')
    .select('*')
    .eq('id', body.customer_id)
    .maybeSingle();
  const customer = data as Customer | null;
  if (!customer) {
    return NextResponse.json({ error: 'Client not found' }, { status: 404 });
  }

  const covered = Math.max(0, Math.round(num(body.covered_visits, 0)));
  const free = Math.min(covered, Math.max(0, Math.round(num(body.free_visits, 0))));
  const firstVisit = isISODate(body.first_visit_date)
    ? body.first_visit_date
    : customer.start_date && isISODate(customer.start_date)
    ? customer.start_date
    : todayISO();
  const name = fullName(customer) || 'Customer';

  try {
    const sk = stripe();

    // Same customer the card setup link would have used, created here when she
    // has never been billed before.
    let stripeCustomerId = customer.stripe_customer_id;
    if (body.replace && stripeCustomerId) {
      const earlier = await signupSessions(sk, stripeCustomerId);
      if (readPriorSignup(earlier).paid) {
        return NextResponse.json(
          { error: 'They already paid a signup link. Press Check signup payment instead.' },
          { status: 409 }
        );
      }
      await retireOpenLinks(sk, earlier);
    }
    if (!stripeCustomerId) {
      const created = await sk.customers.create({
        name,
        ...(customer.email ? { email: customer.email } : {}),
        metadata: { supabase_id: customer.id },
      });
      stripeCustomerId = created.id;
      await sb
        .from('customers')
        .update({ stripe_customer_id: stripeCustomerId })
        .eq('id', customer.id);
    }

    const freq = customer.frequency_weeks && customer.frequency_weeks > 0 ? customer.frequency_weeks : 1;
    const paidVisits = Math.max(0, covered - free);
    const description = covered
      ? `${covered} visits${free ? `, first ${free > 1 ? `${free} ` : ''}free` : ''}, then ${
          customer.price_per_visit ? `$${customer.price_per_visit}` : 'your rate'
        } every ${cadenceLabel(freq)}`
      : 'Signup';

    const session = await sk.checkout.sessions.create({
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
              images: ['https://www.scoopngoarizona.com/scoopngo-logo-shield.png'],
            },
          },
        },
      ],
      // This is the whole point: keep the card she pays with, so the ongoing
      // visits can be charged later without asking her for it again.
      payment_intent_data: {
        setup_future_usage: 'off_session',
        description: `Scoop N Go Arizona signup: ${name}`,
        metadata: {
          customer_id: customer.id,
          customer_name: name,
          signup: 'true',
        },
      },
      success_url: `${ORIGIN}/payment-success?type=intro&session_id={CHECKOUT_SESSION_ID}`,
      // The client sees this page, so never send them to the staff login.
      cancel_url: `${WEBSITE}/`,
      // Read back by /api/signup/confirm, so the weeks it books do not depend
      // on whatever the browser happens to be holding at the time.
      metadata: {
        customer_id: customer.id,
        customer_name: name,
        signup: 'true',
        signup_amount: String(amount),
        covered_visits: String(covered),
        free_visits: String(free),
        paid_visits: String(paidVisits),
        first_visit: firstVisit,
      },
    });

    if (!session.url) throw new Error('Stripe did not return a Checkout URL');
    return NextResponse.json({
      url: session.url,
      session_id: session.id,
      stripe_customer_id: stripeCustomerId,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Stripe error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

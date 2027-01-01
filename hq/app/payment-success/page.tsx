// Where Stripe sends a client after the signup link or the save a card link.
// Public, because clients have no HQ login. Shows nothing about the client.

import type { Metadata } from 'next';
import { stripe } from '@/lib/stripe';
import { WEBSITE, lookupCheckout, type CheckoutResult } from '@/lib/checkout-result';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Scoop N Go Arizona',
  description: 'Dog waste removal in the East Valley',
  robots: { index: false },
};

const COPY: Record<CheckoutResult, { title: string; body: string }> = {
  paid: {
    title: "You're all set!",
    body: "Your payment went through and your card is saved for future visits. Welcome to the Scoop N Go family! We'll text you to confirm your service day.",
  },
  card_saved: {
    title: "You're all set!",
    body: 'Your card is saved securely with Stripe. Nothing was charged today.',
  },
  unpaid: {
    title: "Your payment didn't go through",
    body: 'Open the link we texted you to try again, or reply to that text and we will help.',
  },
  unknown: {
    title: "We couldn't confirm your payment",
    body: 'Please do not pay again. Reply to the text we sent you and we will check it for you.',
  },
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function PaymentSuccessPage({
  searchParams,
}: {
  searchParams: { type?: string | string[]; session_id?: string | string[] };
}) {
  const result = await lookupCheckout(
    first(searchParams.session_id),
    first(searchParams.type),
    (id) => stripe().checkout.sessions.retrieve(id)
  );
  const { title, body } = COPY[result];

  return (
    <main className="min-h-screen flex items-center justify-center px-5 py-10">
      <div className="w-full max-w-sm text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`${WEBSITE}/scoopngo-logo-shield.png`}
          alt="Scoop N Go Arizona"
          className="mx-auto mb-6 h-28 w-auto"
        />
        <h1 className="font-heading text-3xl font-extrabold text-ink">{title}</h1>
        <p className="text-muted mt-3">{body}</p>
        <a href={WEBSITE} className="mt-8 inline-block font-semibold text-ink underline">
          Go to our website
        </a>
      </div>
    </main>
  );
}

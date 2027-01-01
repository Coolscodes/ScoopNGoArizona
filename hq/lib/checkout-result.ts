// What the thank you page may tell a client who just came back from Stripe.

import type Stripe from 'stripe';

export const WEBSITE = 'https://www.scoopngoarizona.com';

export type CheckoutResult = 'paid' | 'card_saved' | 'unpaid' | 'unknown';

type SessionLike = Pick<Stripe.Checkout.Session, 'mode' | 'status' | 'payment_status'>;

export function checkoutResult(session: SessionLike): CheckoutResult {
  if (session.status !== 'complete') return 'unpaid';
  if (session.mode === 'setup') return 'card_saved';
  return session.payment_status === 'unpaid' ? 'unpaid' : 'paid';
}

// Links sent before the session id was added to the address have nothing to look
// up. Stripe only sends a client to this page once checkout is complete, so those
// go by the type in the address.
export async function lookupCheckout(
  sessionId: string | undefined,
  type: string | undefined,
  retrieve: (id: string) => Promise<SessionLike>
): Promise<CheckoutResult> {
  if (!sessionId) {
    if (type === 'intro') return 'paid';
    return type === 'card_saved' ? 'card_saved' : 'unknown';
  }
  try {
    return checkoutResult(await retrieve(sessionId));
  } catch {
    return 'unknown';
  }
}

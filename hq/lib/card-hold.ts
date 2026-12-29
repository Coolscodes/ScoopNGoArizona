// New clients stay off the route until a card is on file. The daily visit
// generator checks this. A client who pays some other way opts out with the
// admin flag below (Flags editor on the client page).

import type { Customer } from './types';

export const NO_CARD_FLAG = 'no card needed';

export function isHeldForCard(c: Pick<Customer, 'flags' | 'stripe_payment_method_id'>): boolean {
  if (c.stripe_payment_method_id) return false;
  return !(c.flags ?? []).some((f) => f.trim().toLowerCase() === NO_CARD_FLAG);
}

// Whether an active client counts in the books yet. Until there is a card or
// real money, they are still a lead. A free first visit is not a payment.
export function isSignedUp(c: Pick<Customer, 'id' | 'stripe_payment_method_id'>, paid: Set<string>): boolean {
  return Boolean(c.stripe_payment_method_id) || paid.has(c.id);
}

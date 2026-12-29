// New clients stay off the route until a card is on file. The daily visit
// generator checks this. A client who pays some other way opts out with the
// admin flag below (Flags editor on the client page).

import type { Customer } from './types';

export const NO_CARD_FLAG = 'no card needed';

export function isHeldForCard(c: Pick<Customer, 'flags' | 'stripe_payment_method_id'>): boolean {
  if (c.stripe_payment_method_id) return false;
  return !(c.flags ?? []).some((f) => f.trim().toLowerCase() === NO_CARD_FLAG);
}

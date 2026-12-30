// How a typed amount is spread over a month of visits. Pure, and shared by the
// Charge Clients screen and the server, so what he reads is what gets booked.

export type ChargeFor = 'month' | 'tip' | 'extra';

export function isChargeFor(v: unknown): v is ChargeFor {
  return v === 'month' || v === 'tip' || v === 'extra';
}

/** Whole visits first, oldest first. What is left is a tip once every visit is
 *  covered, and an extra charge before that. */
export function splitMonth(visits: number, price: number, amount: number): { covered: number; left: number } {
  const total = Math.round(amount * 100);
  const each = Math.round(price * 100);
  const covered = each > 0 ? Math.min(visits, Math.floor(total / each)) : 0;
  return { covered, left: (total - covered * each) / 100 };
}

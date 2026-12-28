// The rules behind the dashboard Money check. Pure: no database, no Stripe, so
// every rule can be tested. components/dashboard/money-check-data.ts loads the
// rows and calls this.
//
// It answers two questions: who still has prepaid visits, and where do the books
// disagree with Stripe or with the visits that really happened.

import { addDaysISO, dayLabel, mondayOfISO } from './signup-plan';
import { isMonthlyBilled } from './monthly-billing';

export const CHECK_DAYS = 45;

export interface MoneyCustomer {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  active: boolean;
  price_per_visit?: number | null;
  frequency_weeks?: number | null;
  flags?: string[] | null;
  stripe_customer_id?: string | null;
  stripe_payment_method_id?: string | null;
}
export interface MoneyPayment {
  amount: number;
  method?: string | null;
  paid_at: string;
  notes?: string | null;
}
export interface MoneyInvoice {
  customer_id: string;
  period_start: string | null;
  due_date?: string | null;
  amount: number;
  status: string;
  notes?: string | null;
  payments: MoneyPayment[];
}
export interface MoneyVisit {
  customer_id: string;
  scheduled_at: string;
  status: string;
}
export interface MoneyCharge {
  payment_intent: string;
  customer: string | null;
  net: number; // dollars kept, after refunds
  created: string; // YYYY-MM-DD, Phoenix
  name?: string | null;
}

export interface PrepaidRow {
  customerId: string;
  name: string;
  visits: string[]; // YYYY-MM-DD, soonest first
  firstCharge: string; // the first visit they pay for normally
  price: number;
}
export type ProblemKind =
  | 'not_in_hq'
  | 'not_in_stripe'
  | 'over_recorded'
  | 'unbilled_visit'
  | 'paid_skip'
  | 'lump_sum'
  | 'after_free'
  | 'inactive_visit';
export interface MoneyProblem {
  kind: ProblemKind;
  customerId: string | null;
  name: string;
  text: string;
}
export interface MoneyCheck {
  prepaid: PrepaidRow[];
  problems: MoneyProblem[];
}

const usd = (n: number) => (Math.abs(n % 1) < 0.005 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`);
const cents = (n: number) => Math.round(Number(n) * 100);
const PI = /pi_[A-Za-z0-9]+/;

export function buildMoneyCheck(input: {
  today: string;
  customers: MoneyCustomer[];
  invoices: MoneyInvoice[];
  visits: MoneyVisit[];
  charges: MoneyCharge[] | null; // null when Stripe could not be reached
}): MoneyCheck {
  const { today, customers, invoices, visits, charges } = input;
  const since = addDaysISO(today, -CHECK_DAYS);
  const thisMonday = mondayOfISO(today);
  const problems: MoneyProblem[] = [];
  const prepaid: PrepaidRow[] = [];

  const nameOf = (c: MoneyCustomer) =>
    `${c.first_name ?? ''} ${c.last_name ?? ''}`.replace(/\s+/g, ' ').trim() || 'Unknown client';
  const group = <T extends { customer_id: string }>(rows: T[]) => {
    const map = new Map<string, T[]>();
    for (const r of rows) map.set(r.customer_id, [...(map.get(r.customer_id) ?? []), r]);
    return map;
  };
  const invoicesBy = group(invoices);
  const visitsBy = group(visits);

  const recorded = new Map<string, number>(); // PaymentIntent id -> cents in HQ
  for (const inv of invoices) {
    for (const p of inv.payments) {
      const id = p.notes?.match(PI)?.[0];
      if (id) recorded.set(id, (recorded.get(id) ?? 0) + cents(p.amount));
    }
  }
  const byStripeId = new Map(
    customers.filter((c) => c.stripe_customer_id).map((c) => [c.stripe_customer_id as string, c])
  );

  // Card money marked by hand carries no Stripe id, so it is matched by amount:
  // first it explains charges HQ has no record of, and whatever is left over was
  // never a real charge.
  const byHand = new Map<string, number>();
  for (const c of customers) {
    const total = (invoicesBy.get(c.id) ?? [])
      .flatMap((i) => i.payments)
      .filter((p) => p.method === 'card' && p.paid_at.slice(0, 10) >= since && !PI.test(p.notes ?? ''))
      .reduce((sum, p) => sum + cents(p.amount), 0);
    if (total > 0) byHand.set(c.id, total);
  }

  for (const ch of charges ?? []) {
    const c = ch.customer ? byStripeId.get(ch.customer) : undefined;
    let gap = cents(ch.net) - (recorded.get(ch.payment_intent) ?? 0);
    if (c && gap > 0) {
      const used = Math.min(gap, byHand.get(c.id) ?? 0);
      gap -= used;
      byHand.set(c.id, (byHand.get(c.id) ?? 0) - used);
    }
    const name = c ? nameOf(c) : ch.name || 'Unknown payer';
    if (gap > 0) {
      problems.push({
        kind: 'not_in_hq',
        customerId: c?.id ?? null,
        name,
        text: c && !invoicesBy.has(c.id) && !visitsBy.has(c.id)
          ? `Paid ${usd(ch.net)} on ${dayLabel(ch.created)} and has no visits yet. Open them to pick the first day.`
          : c
          ? `Paid ${usd(ch.net)} in Stripe on ${dayLabel(ch.created)}, but ${usd(gap / 100)} is not recorded here.`
          : `Paid ${usd(ch.net)} in Stripe on ${dayLabel(ch.created)}, but no client here matches.`,
      });
    } else if (gap < 0) {
      problems.push({
        kind: 'over_recorded',
        customerId: c?.id ?? null,
        name,
        text: `HQ shows ${usd(-gap / 100)} more than Stripe kept from the ${dayLabel(ch.created)} payment. Was it refunded?`,
      });
    }
  }

  for (const c of customers) {
    const name = nameOf(c);
    const add = (kind: ProblemKind, text: string) =>
      problems.push({ kind, customerId: c.id, name, text });
    const invs = (invoicesBy.get(c.id) ?? []).filter((i) => i.period_start);
    const vis = visitsBy.get(c.id) ?? [];
    const weekOf = (i: MoneyInvoice) => mondayOfISO(i.period_start as string);
    const visitsIn = (monday: string) =>
      vis.filter((v) => v.status !== 'cancelled' && mondayOfISO(v.scheduled_at.slice(0, 10)) === monday);
    const price = Number(c.price_per_visit) || 0;
    const freq = c.frequency_weeks && c.frequency_weeks > 0 ? c.frequency_weeks : 1;

    const leftover = byHand.get(c.id) ?? 0;
    if (charges && leftover > 0) {
      add('not_in_stripe', `${usd(leftover / 100)} is marked paid by card, but Stripe has no matching charge.`);
    }

    if (!c.active) {
      const next = vis
        .filter((v) => v.status === 'scheduled' && v.scheduled_at.slice(0, 10) >= today)
        .map((v) => v.scheduled_at.slice(0, 10))
        .sort()[0];
      if (next) add('inactive_visit', `Inactive, but still on the route for ${dayLabel(next)}.`);
      continue;
    }

    // Visits done with nothing on the books for that week. Monthly clients are
    // billed for the whole month at once, so their weeks look empty by design.
    if (!isMonthlyBilled({ flags: c.flags ?? [] }) && price > 0) {
      const weeks = new Set(
        vis
          .filter((v) => v.status === 'completed' && v.scheduled_at.slice(0, 10) >= since)
          .map((v) => mondayOfISO(v.scheduled_at.slice(0, 10)))
      );
      for (const monday of Array.from(weeks).sort()) {
        if (invs.some((i) => weekOf(i) === monday)) continue;
        const day = visitsIn(monday).find((v) => v.status === 'completed')!.scheduled_at.slice(0, 10);
        add('unbilled_visit', `Visit done ${dayLabel(day)}, but it was never billed or marked paid.`);
      }
    }

    const paidWeeks = invs.filter((i) => i.status === 'paid' && Number(i.amount) > 0);
    for (const i of paidWeeks) {
      const there = visitsIn(weekOf(i));
      if (weekOf(i) >= mondayOfISO(since) && there.length > 0 && there.every((v) => v.status === 'skipped')) {
        add('paid_skip', `Paid ${usd(Number(i.amount))} for the week of ${dayLabel(weekOf(i))}, but that visit was skipped.`);
      }
      // A note like "includes $20 tip" explains that much of the extra.
      const tip = Number(i.notes?.match(/\$(\d+(?:\.\d+)?)[^$,]* tip\b/i)?.[1] ?? 0);
      if (price > 0 && Number(i.amount) - tip >= price * 2 && weekOf(i) >= mondayOfISO(since)) {
        add('lump_sum', `Paid ${usd(Number(i.amount))} on one ${usd(price)} visit (week of ${dayLabel(weekOf(i))}). Was some of it for later visits?`);
      }
    }

    const ahead = paidWeeks
      .filter((i) => weekOf(i) >= thisMonday)
      .filter((i) => /prepaid|moved from/i.test(i.notes ?? '') || weekOf(i) > thisMonday)
      .filter((i) => {
        const there = visitsIn(weekOf(i));
        return !there.length || there.some((v) => v.status === 'scheduled');
      })
      .map((i) => {
        const booked = visitsIn(weekOf(i)).find((v) => v.status === 'scheduled');
        return (booked?.scheduled_at ?? i.due_date ?? (i.period_start as string)).slice(0, 10);
      })
      .sort();
    if (ahead.length) {
      prepaid.push({
        customerId: c.id,
        name,
        visits: ahead,
        firstCharge: addDaysISO(ahead[ahead.length - 1], freq * 7),
        price,
      });
    } else {
      const free = invs.find(
        (i) =>
          Number(i.amount) === 0 && /visit free/i.test(i.notes ?? '') && weekOf(i) >= addDaysISO(thisMonday, -7)
      );
      const paidSince = free && paidWeeks.some((i) => weekOf(i) > weekOf(free));
      if (free && !paidSince && !c.stripe_payment_method_id) {
        add('after_free', 'First visit is free, but there is no card or payment yet for the ones after it.');
      }
    }
  }

  prepaid.sort((a, b) => a.firstCharge.localeCompare(b.firstCharge) || a.name.localeCompare(b.name));
  return { prepaid, problems };
}

// Monthly billing for clients who pay for the whole month up front.
//
// Built for Shirley Smith (Nov 2026): weekly visits on alternating days, paid
// once at the start of each month. A client opts in with the admin flag
// "bill monthly" (Flags editor on the client page). For those clients:
//   - the weekly auto-invoice skips them, so no $20 "sent" invoice appears
//     every week looking unpaid, and
//   - the weekly Charge now / Charge Clients flow skips them, and
//   - "Charge month" on the client page charges the month in one card payment.
//
// What a month costs: price_per_visit for every billing week (Monday to
// Sunday) that has a scheduled or completed visit dated in that month, plus
// any earlier week from the last LOOKBACK_DAYS that had a visit and was never
// paid. That carry-over is how a visit nobody paid for (Shirley's Dec 30,
// after her signup weeks ran out) lands on the next month's charge instead of
// being lost. Weeks already paid, such as signup weeks, are never charged
// again.
//
// The money is written the same way a signup is: one paid invoice per week,
// each with its share of the payment, via bookCoveredWeeks. The weekly
// revenue chart and the "already paid this week?" checks keep working
// unchanged because of that.

import type { supabaseServer } from './supabase';
import type { Customer } from './types';
import { invoiceStatusByWeek } from './signup-booking';
import {
  addDaysISO,
  dayLabel,
  isISODate,
  mondayOfISO,
  round2,
  weekLabelFor,
  type CoveredVisit,
} from './signup-plan';
import { BUSINESS_TZ } from './format';

type Supa = ReturnType<typeof supabaseServer>;

export const MONTHLY_FLAG = 'bill monthly';
const LOOKBACK_DAYS = 45;

export function isMonthlyBilled(c: Pick<Customer, 'flags'> | null | undefined): boolean {
  return (c?.flags ?? []).some((f) => f.trim().toLowerCase() === MONTHLY_FLAG);
}

// "YYYY-MM" for the month this charge is for. Late in a month (the 25th on)
// the next month is the natural one to bill, since it is paid in advance.
export function defaultBillingMonth(now: Date = new Date()): string {
  const today = now.toLocaleDateString('en-CA', { timeZone: BUSINESS_TZ }); // YYYY-MM-DD
  const [y, m, d] = today.split('-').map(Number);
  if (d >= 25) return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function isBillingMonth(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function monthBounds(month: string): { start: string; end: string } {
  const start = `${month}-01`;
  const [y, m] = month.split('-').map(Number);
  const nextStart = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return { start, end: addDaysISO(nextStart, -1) };
}

export interface MonthlyBill {
  month: string;
  label: string; // "January 2027"
  price: number;
  weeks: CoveredVisit[]; // one per unpaid billing week, in date order
  visitDates: string[]; // every visit counted, for the confirm text
  carriedOver: string[]; // visit dates from before the month that were never paid
  amount: number;
}

// Pure read: what "Charge month" would charge right now. Writes nothing.
export async function buildMonthlyBill(
  sb: Supa,
  customer: Customer,
  month: string
): Promise<MonthlyBill> {
  const price = Number(customer.price_per_visit) || 0;
  const { start, end } = monthBounds(month);
  const lookback = addDaysISO(start, -LOOKBACK_DAYS);

  const { data, error } = await sb
    .from('appointments')
    .select('scheduled_at, status')
    .eq('customer_id', customer.id)
    .in('status', ['scheduled', 'completed'])
    .gte('scheduled_at', lookback)
    .lte('scheduled_at', end)
    .order('scheduled_at', { ascending: true });
  if (error) throw error;

  // First visit of each billing week, so a week is never billed twice.
  const visitByWeek = new Map<string, string>();
  for (const a of (data ?? []) as { scheduled_at: string }[]) {
    const day = String(a.scheduled_at).slice(0, 10);
    if (!isISODate(day)) continue;
    const monday = mondayOfISO(day);
    if (!visitByWeek.has(monday)) visitByWeek.set(monday, day);
  }

  const paidStatus = await invoiceStatusByWeek(sb, customer.id, [...visitByWeek.keys()]);

  const weeks: CoveredVisit[] = [];
  const carriedOver: string[] = [];
  for (const [monday, visitDate] of visitByWeek) {
    if (paidStatus.get(monday)?.status === 'paid') continue;
    if (visitDate < start) carriedOver.push(visitDate);
    weeks.push({
      visitDate,
      periodStart: monday,
      periodEnd: addDaysISO(monday, 6),
      weekLabel: weekLabelFor(monday),
      amount: price,
      free: false,
    });
  }

  return {
    month,
    label: monthLabel(month),
    price,
    weeks,
    visitDates: weeks.map((w) => w.visitDate),
    carriedOver,
    amount: round2(price * weeks.length),
  };
}

// "Dec 30, Jan 4, Jan 13" for the confirm dialog and toasts.
export function visitList(dates: string[]): string {
  return dates.map((d) => dayLabel(d)).join(', ');
}

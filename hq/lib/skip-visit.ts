// What a skipped visit does to the money for its week. Server-only.
//
//   - Nothing paid yet: the week's bill is cleared, since nothing is owed.
//   - Already paid (prepaid, or charged early): the payment moves to the
//     client's next visit that is not already covered.
//   - First visit free: the free visit moves the same way.
//
// Undoing the skip puts it back. Both directions leave a trail in the invoice
// notes, which is also what the undo reads, so no extra columns are needed.

import type { supabaseServer } from './supabase';
import { isMonthlyBilled } from './monthly-billing';
import { addDaysISO, dayLabel, mondayOfISO, weekLabelFor } from './signup-plan';

type Supa = ReturnType<typeof supabaseServer>;

interface InvoiceRow {
  id: string;
  period_start: string | null;
  due_date: string | null;
  amount: number;
  status: string;
  notes: string | null;
}
interface VisitRow {
  id: string;
  scheduled_at: string;
  status: string;
}
export interface SkipOutcome {
  action: 'none' | 'cleared' | 'moved' | 'restored';
  message: string | null; // for the toast, null when nothing about money changed
}

const NONE: SkipOutcome = { action: 'none', message: null };
const CLEARED = /, skipped, nothing owed \(was \$(\d+(?:\.\d+)?)\)/;
const movedTag = (day: string) => ` (moved from ${day}, skipped)`;
const MOVED = / \(moved from (\d{4}-\d{2}-\d{2}), skipped\)/;
const usd = (n: number) => `$${Number(n).toFixed(2).replace(/\.00$/, '')}`;

function must<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

async function load(sb: Supa, customerId: string) {
  const [cust, inv, vis] = await Promise.all([
    sb.from('customers').select('frequency_weeks, flags').eq('id', customerId).maybeSingle(),
    sb
      .from('invoices')
      .select('id, period_start, due_date, amount, status, notes')
      .eq('customer_id', customerId),
    sb.from('appointments').select('id, scheduled_at, status').eq('customer_id', customerId),
  ]);
  return {
    customer: must(cust) as { frequency_weeks: number | null; flags: string[] | null } | null,
    invoices: (must(inv) ?? []) as unknown as InvoiceRow[],
    visits: (must(vis) ?? []) as unknown as VisitRow[],
  };
}

// Swap the "Week of ..." part of a note for the new week, keeping the rest.
function relabel(note: string | null, monday: string): string {
  const rest = (note ?? '').replace(MOVED, '').replace(/^Week of [^,]+, \d{4}/, '');
  return `Week of ${weekLabelFor(monday)}${rest && !/^[ ,(-]/.test(rest) ? ', ' : ''}${rest}`;
}

export async function moneyAfterSkip(
  sb: Supa,
  visit: { id: string; customer_id: string; scheduled_at: string }
): Promise<SkipOutcome> {
  const day = visit.scheduled_at.slice(0, 10);
  const monday = mondayOfISO(day);
  const { customer, invoices, visits } = await load(sb, visit.customer_id);
  // Monthly clients pay for the month as a whole, so one skip moves no money.
  if (!customer || isMonthlyBilled({ flags: customer.flags ?? [] })) return NONE;

  // Another visit the same week still needs that week's bill.
  const live = visits.filter((v) => v.id !== visit.id && !['skipped', 'cancelled'].includes(v.status));
  if (live.some((v) => mondayOfISO(v.scheduled_at.slice(0, 10)) === monday)) return NONE;

  const weekOf = (i: InvoiceRow) => (i.period_start ? mondayOfISO(i.period_start) : null);
  const week = invoices.filter((i) => weekOf(i) === monday);

  const open = week.filter((i) => ['draft', 'sent', 'overdue'].includes(i.status));
  if (open.length) {
    for (const i of open) {
      must(
        await sb
          .from('invoices')
          .update({
            status: 'paid',
            amount: 0,
            notes: `Week of ${weekLabelFor(monday)}, skipped, nothing owed (was $${Number(i.amount).toFixed(2)})`,
          })
          .eq('id', i.id)
          .select('id')
      );
    }
    const total = open.reduce((s, i) => s + Number(i.amount), 0);
    return { action: 'cleared', message: `Cleared the ${usd(total)} bill for that week.` };
  }

  const paid = week.find(
    (i) => i.status === 'paid' && (Number(i.amount) > 0 || /visit free/i.test(i.notes ?? ''))
  );
  if (!paid) return NONE;

  // Next real visit whose week has nothing on it, or the next one their
  // schedule would bring if none is booked that far out.
  const taken = new Set(invoices.filter((i) => i.id !== paid.id).map(weekOf));
  const booked = live
    .filter((v) => v.status === 'scheduled')
    .map((v) => v.scheduled_at.slice(0, 10))
    .filter((d) => d > day)
    .sort();
  let target = booked.find((d) => !taken.has(mondayOfISO(d)));
  if (!target) {
    const step = 7 * (customer.frequency_weeks && customer.frequency_weeks > 0 ? customer.frequency_weeks : 1);
    // Follow the schedule from the last booked visit, which may have shifted.
    target = addDaysISO(booked[booked.length - 1] ?? day, step);
    for (let n = 0; n < 60 && taken.has(mondayOfISO(target)); n++) target = addDaysISO(target, step);
  }
  const to = mondayOfISO(target);
  must(
    await sb
      .from('invoices')
      .update({
        period_start: to,
        period_end: addDaysISO(to, 6),
        due_date: target,
        notes: relabel(paid.notes, to) + movedTag(day),
      })
      .eq('id', paid.id)
      .select('id')
  );
  const what = Number(paid.amount) > 0 ? `${usd(paid.amount)} already paid` : 'free visit';
  return { action: 'moved', message: `Moved their ${what} to ${dayLabel(target)}.` };
}

export async function moneyAfterUnskip(
  sb: Supa,
  visit: { customer_id: string; scheduled_at: string }
): Promise<SkipOutcome> {
  const day = visit.scheduled_at.slice(0, 10);
  const monday = mondayOfISO(day);
  const { invoices } = await load(sb, visit.customer_id);

  const cleared = invoices.filter(
    (i) => i.period_start && mondayOfISO(i.period_start) === monday && CLEARED.test(i.notes ?? '')
  );
  for (const i of cleared) {
    must(
      await sb
        .from('invoices')
        .update({
          status: 'sent',
          amount: Number((i.notes as string).match(CLEARED)![1]),
          notes: `Week of ${weekLabelFor(monday)}, skip undone`,
        })
        .eq('id', i.id)
        .select('id')
    );
  }
  if (cleared.length) return { action: 'restored', message: 'Put the bill for that week back.' };

  const moved = invoices.find((i) => i.notes?.match(MOVED)?.[1] === day);
  if (!moved) return NONE;
  must(
    await sb
      .from('invoices')
      .update({
        period_start: monday,
        period_end: addDaysISO(monday, 6),
        due_date: day,
        notes: relabel(moved.notes, monday),
      })
      .eq('id', moved.id)
      .select('id')
  );
  return { action: 'restored', message: `Moved their paid visit back to ${dayLabel(day)}.` };
}

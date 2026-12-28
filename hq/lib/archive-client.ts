// What turning a client inactive (or active again) does to their schedule and
// bills. Server-only. Money still owed for finished visits is always kept.

import type { supabaseServer } from './supabase';
import { addDaysISO, mondayOfISO, weekLabelFor } from './signup-plan';

type Supa = ReturnType<typeof supabaseServer>;

function must<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}
const usd = (n: number) => `$${n.toFixed(2).replace(/\.00$/, '')}`;

export async function afterArchive(sb: Supa, customerId: string, today: string): Promise<string[]> {
  const cancelled = must(
    await sb
      .from('appointments')
      .update({ status: 'cancelled' })
      .eq('customer_id', customerId)
      .eq('status', 'scheduled')
      .gte('scheduled_at', today)
      .select('id, scheduled_at')
  ) as { id: string; scheduled_at: string }[];

  // Point the schedule back at the first visit just cancelled, so turning them
  // on again brings it back. Only if it is one of their regular days.
  const first = cancelled.map((v) => v.scheduled_at.slice(0, 10)).sort()[0];
  if (first) {
    const row = must(
      await sb.from('customers').select('next_visit_date, frequency_weeks').eq('id', customerId).single()
    ) as { next_visit_date: string | null; frequency_weeks: number | null };
    const step = 7 * (row.frequency_weeks && row.frequency_weeks > 0 ? row.frequency_weeks : 1);
    let d = first;
    while (row.next_visit_date && d < row.next_visit_date) d = addDaysISO(d, step);
    if (row.next_visit_date && first < row.next_visit_date && d === row.next_visit_date) {
      must(await sb.from('customers').update({ next_visit_date: first }).eq('id', customerId).select('id'));
    }
  }

  const [inv, vis] = await Promise.all([
    sb.from('invoices').select('id, period_start, amount, status, notes').eq('customer_id', customerId),
    sb.from('appointments').select('scheduled_at').eq('customer_id', customerId).eq('status', 'completed'),
  ]);
  const invoices = (must(inv) ?? []) as {
    id: string; period_start: string | null; amount: number; status: string; notes: string | null;
  }[];
  const done = new Set(
    ((must(vis) ?? []) as { scheduled_at: string }[]).map((v) => mondayOfISO(v.scheduled_at.slice(0, 10)))
  );
  const thisMonday = mondayOfISO(today);

  let owed = 0;
  let prepaid = 0;
  for (const i of invoices) {
    if (!i.period_start) continue;
    const monday = mondayOfISO(i.period_start);
    const upcoming = monday >= thisMonday && !done.has(monday);
    if (['draft', 'sent', 'overdue'].includes(i.status)) {
      if (!upcoming) {
        owed += Number(i.amount);
        continue;
      }
      must(
        await sb
          .from('invoices')
          .update({
            status: 'paid',
            amount: 0,
            notes: `Week of ${weekLabelFor(monday)}, client went inactive, nothing owed (was $${Number(i.amount).toFixed(2)})`,
          })
          .eq('id', i.id)
          .select('id')
      );
    } else if (i.status === 'paid' && upcoming) {
      prepaid += Number(i.amount);
    }
  }

  const out: string[] = [];
  if (cancelled.length) {
    out.push(`Took ${cancelled.length} upcoming ${cancelled.length === 1 ? 'visit' : 'visits'} off the route.`);
  }
  if (prepaid > 0) out.push(`They still have ${usd(prepaid)} prepaid, so decide on a refund.`);
  if (owed > 0) out.push(`They still owe ${usd(owed)} for past weeks.`);
  return out;
}

const CLEARED = /, client went inactive, nothing owed \(was \$(\d+(?:\.\d+)?)\)/;

// Put back the bills afterArchive cleared, for weeks that are not over yet.
export async function afterReturn(sb: Supa, customerId: string, today: string): Promise<void> {
  const rows = (must(
    await sb.from('invoices').select('id, period_start, notes').eq('customer_id', customerId)
  ) ?? []) as { id: string; period_start: string | null; notes: string | null }[];
  for (const i of rows) {
    const was = i.notes?.match(CLEARED)?.[1];
    if (!was || !i.period_start || mondayOfISO(i.period_start) < mondayOfISO(today)) continue;
    must(
      await sb
        .from('invoices')
        .update({
          status: 'sent',
          amount: Number(was),
          notes: `Week of ${weekLabelFor(mondayOfISO(i.period_start))}, client active again`,
        })
        .eq('id', i.id)
        .select('id')
    );
  }
}

// The visit generator fills in every date since next_visit_date. For a client
// who was away for months, that would invent weeks of missed visits, so bring
// the date up to today first, keeping their day and every-other-week rhythm.
export function nextVisitOnReturn(
  nextVisit: string | null | undefined,
  frequencyWeeks: number | null | undefined,
  today: string
): string | null {
  if (!nextVisit || nextVisit >= today) return null;
  const step = 7 * (frequencyWeeks && frequencyWeeks > 0 ? frequencyWeeks : 1);
  let d = nextVisit;
  while (d < today) d = addDaysISO(d, step);
  return d;
}

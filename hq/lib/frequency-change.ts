// Visits are booked a month ahead, so a client who changes how often they are
// served already has visits on the old schedule. Server-only.

import type { supabaseServer } from './supabase';
import { addDaysISO } from './signup-plan';

type Supa = ReturnType<typeof supabaseServer>;

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

// Keeps the next visit, takes off the later ones that no longer fit, and points
// the generator at the one after next. It fills in the rest on its daily run,
// leaving alone any visit already there. Visits added by hand on other days stay.
export async function afterFrequencyChange(
  sb: Supa,
  customerId: string,
  oldWeeks: number,
  newWeeks: number,
  today: string
): Promise<void> {
  const { data, error } = await sb
    .from('appointments')
    .select('id, scheduled_at')
    .eq('customer_id', customerId)
    .eq('status', 'scheduled')
    .gte('scheduled_at', today);
  if (error) throw new Error(error.message);
  const visits = ((data ?? []) as { id: string; scheduled_at: string }[])
    .map((v) => ({ id: v.id, day: v.scheduled_at.slice(0, 10) }))
    .sort((a, b) => (a.day < b.day ? -1 : 1));
  if (!visits.length) return;

  const first = visits[0].day;
  for (const v of visits.slice(1)) {
    const gap = daysBetween(first, v.day);
    if (gap % (oldWeeks * 7) !== 0 || gap % (newWeeks * 7) === 0) continue;
    const res = await sb.from('appointments').update({ status: 'cancelled' }).eq('id', v.id);
    if (res.error) throw new Error(res.error.message);
  }
  const res = await sb
    .from('customers')
    .update({ next_visit_date: addDaysISO(first, newWeeks * 7) })
    .eq('id', customerId);
  if (res.error) throw new Error(res.error.message);
}

// When a visit counts as having happened. Server-only (takes a Supabase client).
//
// A visit belongs to the day it was SCHEDULED for (appointments.scheduled_at),
// never to when Done was pressed (service_logs.completed_at). Stops often get
// closed out in batches days later, which used to put them in the wrong week.

import type { supabaseServer } from './supabase';
import { mondayOfISO } from './signup-plan';
import { BUSINESS_TZ } from './format';

type Supa = ReturnType<typeof supabaseServer>;

export interface VisitLog {
  completed_at: string;
  appointment_id?: string | null;
  appointments?: { scheduled_at: string } | { scheduled_at: string }[] | null;
}

// Pulls the appointment's date along with the log.
export const WITH_SERVICE_DAY = 'appointments(scheduled_at)';

// The service day (YYYY-MM-DD) of a log. Logs with no appointment fall back to
// the Phoenix day they were written.
export function serviceDay(log: VisitLog): string {
  const appt = Array.isArray(log.appointments) ? log.appointments[0] : log.appointments;
  if (appt?.scheduled_at) return String(appt.scheduled_at).slice(0, 10);
  return new Date(log.completed_at).toLocaleDateString('en-CA', { timeZone: BUSINESS_TZ });
}

export interface WeekVisits {
  count: number;
  issues: number;
}

// Completed visits per Monday-to-Sunday week, by service day.
export function countVisitsByWeek(
  completed: { id: string; scheduled_at: string }[],
  flaggedAppointmentIds: Set<string>
): Map<string, WeekVisits> {
  const out = new Map<string, WeekVisits>();
  for (const a of completed) {
    const week = mondayOfISO(String(a.scheduled_at).slice(0, 10));
    const bucket = out.get(week) ?? { count: 0, issues: 0 };
    bucket.count += 1;
    if (flaggedAppointmentIds.has(a.id)) bucket.issues += 1;
    out.set(week, bucket);
  }
  return out;
}

// The client's most recent visit by service day, for the customer portal.
export async function lastVisitFor(
  sb: Supa,
  customerId: string
): Promise<{ completed_at: string; gate_photo_url?: string } | null> {
  const { data } = await sb
    .from('service_logs')
    .select(`completed_at, gate_photo_url, ${WITH_SERVICE_DAY}`)
    .eq('customer_id', customerId)
    .order('completed_at', { ascending: false })
    .limit(10);
  const logs = (data ?? []) as unknown as (VisitLog & { gate_photo_url?: string })[];
  if (!logs.length) return null;
  const latest = logs.reduce((a, b) => (serviceDay(b) > serviceDay(a) ? b : a));
  return { completed_at: serviceDay(latest), gate_photo_url: latest.gate_photo_url };
}

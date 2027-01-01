// Workstream 2, Route view (server component).
// Fetches the selected day's stops with supabaseServer(), then hands them to the
// client RouteList for drag-to-reorder, mark-done/skip, and add-stop.

import { PageHeader } from '@/components/ui';
import { supabaseServer } from '@/lib/supabase';
import { todayISO, dayMonth } from '@/lib/format';
import { weekOfDate } from '@/lib/charge-core';
import { isMonthlyBilled } from '@/lib/monthly-billing';
import type { Appointment, ApptStatus, Customer, Invoice } from '@/lib/types';
import { RouteList, type RouteStop } from '@/components/route/RouteList';
import { DaySelector } from '@/components/route/DaySelector';
import { MorningTexts } from '@/components/route/MorningTexts';
import { MORNING_TEXT_TYPE, morningReminders } from '@/lib/morning-reminder';

export const dynamic = 'force-dynamic';

// Skipped stops stay listed so an accidental Skip can be undone.
const ROUTE_STATUSES: ApptStatus[] = ['scheduled', 'completed', 'skipped'];

async function loadStops(date: string): Promise<RouteStop[]> {
  try {
    const sb = supabaseServer();

    const { data: apptData, error } = await sb
      .from('appointments')
      .select('*')
      .eq('scheduled_at', date)
      .in('status', ROUTE_STATUSES);
    if (error) throw error;
    const appointments = (apptData ?? []) as Appointment[];

    const customerIds = Array.from(new Set(appointments.map((a) => a.customer_id)));
    const customerMap = new Map<string, Customer>();
    const dogCounts = new Map<string, number>();
    const invoices = new Map<string, { status: string; amount: number; method?: string | null }>();

    if (customerIds.length > 0) {
      const [{ data: custs }, { data: dogs }, { data: invs }] = await Promise.all([
        sb.from('customers').select('*').in('id', customerIds),
        sb.from('dogs').select('customer_id').in('customer_id', customerIds),
        // Money for the week this route falls in, so a stop shows if it is paid.
        sb
          .from('invoices')
          .select('id, customer_id, status, amount')
          .in('customer_id', customerIds)
          .eq('period_start', weekOfDate(date).periodStart),
      ]);
      const bills = (invs ?? []) as Pick<Invoice, 'id' | 'customer_id' | 'status' | 'amount'>[];
      // How each one was paid. Only a label, so the page does without it if this fails.
      const { data: pays } = bills.length
        ? await sb.from('payments').select('invoice_id, method').in('invoice_id', bills.map((i) => i.id))
        : { data: [] };
      const method = new Map(((pays ?? []) as { invoice_id: string; method: string | null }[]).map((p) => [p.invoice_id, p.method]));
      for (const i of bills) {
        if (invoices.get(i.customer_id)?.status === 'paid') continue;
        invoices.set(i.customer_id, { status: i.status, amount: Number(i.amount) || 0, method: method.get(i.id) ?? null });
      }
      for (const c of (custs ?? []) as Customer[]) customerMap.set(c.id, c);
      for (const d of (dogs ?? []) as { customer_id: string }[]) {
        dogCounts.set(d.customer_id, (dogCounts.get(d.customer_id) ?? 0) + 1);
      }
    }

    // Order by the appointment's saved position, falling back to the client's
    // STANDING route_order, then created_at. So a freshly generated route (no
    // per-day position yet) still comes up in your saved order.
    const orderOf = (a: Appointment) =>
      a.route_position ?? customerMap.get(a.customer_id)?.route_order ?? Number.POSITIVE_INFINITY;
    appointments.sort((a, b) => {
      const oa = orderOf(a);
      const ob = orderOf(b);
      if (oa !== ob) return oa - ob;
      return (a.created_at ?? '') < (b.created_at ?? '') ? -1 : 1;
    });

    return appointments.map((a) => {
      const c = customerMap.get(a.customer_id);
      return {
        id: a.id,
        customer_id: a.customer_id,
        scheduled_at: a.scheduled_at,
        status: a.status,
        route_position: a.route_position ?? null,
        service_type: a.service_type ?? null,
        notes: a.notes ?? null,
        customer: c
          ? {
              id: c.id,
              first_name: c.first_name,
              last_name: c.last_name,
              address: c.address,
              city: c.city,
              zip: c.zip,
              phone: c.phone,
              gate_code: c.gate_code,
              yard_notes: c.yard_notes,
              email: c.email,
            }
          : null,
        dog_count: dogCounts.get(a.customer_id) ?? 0,
        flags: c?.flags ?? [],
        auto_charge: Boolean(c?.auto_charge),
        price: Number(c?.price_per_visit) || 0,
        has_card: Boolean(c?.stripe_payment_method_id),
        bills_monthly: isMonthlyBilled(c),
        invoice: invoices.get(a.customer_id) ?? null,
      };
    });
  } catch {
    return [];
  }
}

// Null when it could not be read, so he is never told to text someone twice.
async function loadMorningSent(ids: string[]): Promise<string[] | null> {
  if (ids.length === 0) return [];
  try {
    const { data, error } = await supabaseServer()
      .from('notifications')
      .select('appointment_id')
      .eq('type', MORNING_TEXT_TYPE)
      .in('appointment_id', ids);
    if (error) throw error;
    return ((data ?? []) as { appointment_id: string }[]).map((n) => n.appointment_id);
  } catch {
    return null;
  }
}

async function loadActiveCustomers(): Promise<{ id: string; name: string }[]> {
  try {
    const sb = supabaseServer();
    const { data } = await sb
      .from('customers')
      .select('id, first_name, last_name')
      .eq('active', true)
      .order('first_name', { ascending: true });
    return ((data ?? []) as Customer[]).map((c) => ({
      id: c.id,
      name: `${c.first_name ?? ''} ${c.last_name ?? ''}`.trim() || 'Unnamed',
    }));
  } catch {
    return [];
  }
}

export default async function RoutePage({
  searchParams,
}: {
  searchParams: { date?: string };
}) {
  const today = todayISO();
  const dateParam = searchParams.date;
  const date = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : today;

  const [stops, activeCustomers] = await Promise.all([loadStops(date), loadActiveCustomers()]);
  const morning = date === today ? morningReminders(stops) : null;
  const morningSent = morning && (await loadMorningSent(morning.reminders.map((r) => r.id)));

  return (
    <div>
      <PageHeader
        title="Route"
        subtitle={`Stops for ${dayMonth(date)}${date === today ? ' (today)' : ''}`}
      />

      <div className="mb-5">
        <DaySelector today={today} selected={date} />
      </div>

      {morning && (morningSent ? (
        <MorningTexts {...morning} initialSent={morningSent} />
      ) : (
        <p className="text-sm text-danger mb-5">Could not load the good morning texts. Refresh to try again.</p>
      ))}

      <RouteList
        key={date}
        date={date}
        week={{ start: weekOfDate(date).periodStart, label: weekOfDate(date).weekLabel }}
        initialStops={stops}
        activeCustomers={activeCustomers}
      />
    </div>
  );
}

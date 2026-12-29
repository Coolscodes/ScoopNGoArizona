// Gathers the morning email. Server-only. Each part stands alone, so one that
// fails is left out instead of costing him the whole email.

import { isHeldForCard } from './card-hold';
import { isRealClient, withoutClients, type ClientText } from './client-texts';
import { loadClientTexts } from './client-texts-data';
import { phoenixDay, todaysList, type Suggestion } from './lead-followup';
import { moneyRecap, type MoneyRecap } from './money-recap';
import type { Morning } from './morning-email';
import { addDaysISO, mondayOfISO, weekdayName } from './signup-plan';
import type { supabaseServer } from './supabase';
import type { Automation, Customer, Lead } from './types';
import { parseWeekPlan, planDay, planWeek, stopsByDay, type DayPlan } from './week-plan';

type Supa = ReturnType<typeof supabaseServer>;

function rows<T>(res: { data: unknown; error: { message: string } | null }): T[] {
  if (res.error) throw new Error(res.error.message);
  return (res.data ?? []) as T[];
}

export async function loadMorning(
  sb: Supa,
  today: string,
  hqUrl: string
): Promise<{ morning: Morning; failed: string[]; activeIds: string[] }> {
  const failed: string[] = [];
  async function part<T>(name: string, empty: T, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      console.error(`morning email: ${name} failed`, (err as { message?: string })?.message ?? err);
      failed.push(name);
      return empty;
    }
  }

  const [autos, clients] = await Promise.all([
    sb.from('automations').select('*').then((r) => rows<Automation>(r)),
    sb.from('customers').select('*').then((r) => rows<Customer>(r)),
  ]);
  const auto = (key: string) => autos.find((a) => a.key === key && a.enabled);
  const sunday = weekdayName(today) === 'Sunday';
  const config = parseWeekPlan(auto('week_plan')?.config);
  const price = new Map(clients.map((c) => [c.id, Number(c.price_per_visit) || 0]));

  const booked = (from: string, to: string) =>
    sb
      .from('appointments')
      .select('customer_id, scheduled_at')
      .eq('status', 'scheduled')
      .gte('scheduled_at', from)
      .lt('scheduled_at', addDaysISO(to, 1))
      .then((r) =>
        rows<{ customer_id: string; scheduled_at: string }>(r).map((a) => ({
          customer_id: a.customer_id,
          day: a.scheduled_at.slice(0, 10),
        }))
      );

  const [route, texts, leads, week, recap] = await Promise.all([
    part('route', { stops: 0, value: 0 }, async () => {
      const stops = await booked(today, today);
      return { stops: stops.length, value: stops.reduce((t, s) => t + (price.get(s.customer_id) ?? 0), 0) };
    }),
    part<ClientText[]>('client texts', [], () => loadClientTexts(sb, today)),
    part<Suggestion[]>('leads', [], async () => {
      if (!auto('lead_followup')) return [];
      const open = rows<Lead>(await sb.from('leads').select('*').in('status', ['new', 'contacted']));
      return todaysList(withoutClients(open, clients), today);
    }),
    part<DayPlan[] | null>('week plan', null, async () => {
      if (!sunday || !config) return null;
      const monday = addDaysISO(today, 1);
      return planWeek(config, monday, stopsByDay(monday, await booked(monday, addDaysISO(monday, 6)), clients.filter((c) => !isHeldForCard(c))));
    }),
    part<MoneyRecap | null>('money recap', null, async () => {
      const on = auto('money_recap');
      if (!sunday || !on) return null;
      const from = addDaysISO(mondayOfISO(today), -8);
      const [payments, open, allLeads] = await Promise.all([
        sb.from('payments').select('amount, paid_at').gte('paid_at', from).limit(1000).then((r) => rows<{ amount: number; paid_at: string }>(r)),
        sb.from('invoices').select('customer_id, amount').in('status', ['sent', 'overdue']).then((r) => rows<{ customer_id: string; amount: number }>(r)),
        sb.from('leads').select('phone, notes, created_at').limit(1000).then((r) => rows<Lead>(r)),
      ]);
      const saved = (on.config ?? {}) as { active_ids?: string[]; ad_per_day?: number };
      return moneyRecap({
        today,
        payments: payments.map((p) => ({ amount: p.amount, day: phoenixDay(p.paid_at) })),
        open,
        clients: clients.map((c) => ({ ...c, created: phoenixDay(c.created_at) })),
        leads: allLeads.map((l) => ({ phone: l.phone, notes: l.notes, day: phoenixDay(l.created_at) })),
        activeBefore: saved.active_ids ?? null,
        adPerDay: saved.ad_per_day ?? null,
      });
    }),
  ]);

  return {
    failed,
    activeIds: clients.filter((c) => c.active && isRealClient(c)).map((c) => c.id),
    morning: {
      today,
      hqUrl,
      route,
      plan: config ? planDay(config, today, route.stops) : null,
      clients: texts,
      leads,
      week,
      recap,
    },
  };
}

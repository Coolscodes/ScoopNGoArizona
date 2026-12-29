// The Sunday money recap. Pure: no database.

import { fullName } from './format';
import { addDaysISO, mondayOfISO } from './signup-plan';
import { isRealClient } from './client-texts';

const digits = (s?: string | null) => (s ?? '').replace(/\D/g, '').slice(-10);

export interface RecapClient {
  id: string;
  first_name: string;
  last_name?: string;
  phone?: string | null;
  active: boolean;
  flags?: string[];
  stripe_payment_method_id?: string | null;
  created: string; // YYYY-MM-DD, Phoenix
}
export interface RecapInput {
  today: string;
  payments: { amount: number; day: string }[];
  open: { customer_id: string; amount: number }[];
  clients: RecapClient[];
  leads: { phone?: string | null; notes?: string | null; day: string }[];
  /** Who was active at the last recap. Missing the first time. */
  activeBefore?: string[] | null;
  adPerDay?: number | null;
}
export interface MoneyRecap {
  collected: number;
  lastWeek: number;
  owed: { name: string; amount: number }[];
  owedTotal: number;
  newClients: string[];
  lost: string[] | null; // null until there is a last week to compare with
  newLeads: number;
  adClients: number;
  adSpend: number | null;
  costPerClient: number | null;
}

export function moneyRecap(i: RecapInput): MoneyRecap {
  const monday = mondayOfISO(i.today);
  const before = addDaysISO(monday, -7);
  const total = (from: string, to: string) =>
    i.payments.filter((p) => p.day >= from && p.day < to).reduce((t, p) => t + Number(p.amount), 0);
  const real = i.clients.filter(isRealClient);
  const byId = new Map(i.clients.map((c) => [c.id, c]));

  const owed = new Map<string, number>();
  for (const o of i.open) owed.set(o.customer_id, (owed.get(o.customer_id) ?? 0) + Number(o.amount));
  const owedList = Array.from(owed, ([id, amount]) => ({ name: fullName(byId.get(id)) || 'Unknown client', amount }))
    .filter((o) => o.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  const fresh = real.filter((c) => c.active && c.created >= monday && c.created <= i.today);
  const adPhones = new Set(
    i.leads.filter((l) => /Meta Lead Ads/i.test(l.notes ?? '')).map((l) => digits(l.phone)).filter((p) => p.length === 10)
  );
  // No card yet means still a lead, so it must not make the ads look cheaper.
  const adClients = fresh.filter((c) => c.stripe_payment_method_id && adPhones.has(digits(c.phone))).length;
  const adSpend = i.adPerDay ? i.adPerDay * 7 : null;

  return {
    collected: total(monday, addDaysISO(monday, 7)),
    lastWeek: total(before, monday),
    owed: owedList,
    owedTotal: owedList.reduce((t, o) => t + o.amount, 0),
    newClients: fresh.map((c) => fullName(c) + (c.stripe_payment_method_id ? '' : ' (no card yet)')),
    lost: i.activeBefore ? real.filter((c) => !c.active && i.activeBefore!.includes(c.id)).map(fullName) : null,
    newLeads: i.leads.filter((l) => l.day >= monday && l.day <= i.today).length,
    adClients,
    adSpend,
    costPerClient: adSpend && adClients ? adSpend / adClients : null,
  };
}

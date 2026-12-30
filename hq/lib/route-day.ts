// Pure helpers for the Route work screen: money state, links and texts for a
// stop. No database, no React, so all of it is testable.

import { fullAddress } from './route-optimize';

export interface StopMoney {
  price: number; // standing price per visit
  invoice: { status: string; amount: number; method?: string | null } | null; // for the week of this visit
  has_card: boolean;
  bills_monthly: boolean;
}

export type PayState =
  | { kind: 'paid'; amount: number }
  | { kind: 'monthly' }
  | { kind: 'chargeable'; amount: number }
  | { kind: 'no_card'; amount: number }
  | { kind: 'no_price' };

export function payState(s: StopMoney): PayState {
  if (s.invoice?.status === 'paid') return { kind: 'paid', amount: s.invoice.amount };
  if (s.bills_monthly) return { kind: 'monthly' };
  const amount = s.invoice?.amount || s.price;
  if (!amount) return { kind: 'no_price' };
  return s.has_card ? { kind: 'chargeable', amount } : { kind: 'no_card', amount };
}

export interface DaySummary {
  left: number;
  done: number;
  total: number;
  earned: number; // value of the stops finished so far
  dayValue: number; // value of every stop that was not skipped
  collected: number; // already paid, for this day's stops
  toCollect: number; // finished, unpaid, and not on a monthly bill
}

export function daySummary(stops: (StopMoney & { status: string })[]): DaySummary {
  const live = stops.filter((s) => s.status === 'scheduled' || s.status === 'completed');
  const value = (s: StopMoney) => s.invoice?.amount ?? s.price;
  const sum = (list: StopMoney[]) => list.reduce((t, s) => t + value(s), 0);
  const done = live.filter((s) => s.status === 'completed');
  return {
    left: live.length - done.length,
    done: done.length,
    total: live.length,
    earned: sum(done),
    dayValue: sum(live),
    collected: sum(live.filter((s) => s.invoice?.status === 'paid')),
    toCollect: sum(done.filter((s) => s.invoice?.status !== 'paid' && !s.bills_monthly)),
  };
}

// Who has paid and who has not, for one day. Skipped stops are left out.
export function payGroups<T extends StopMoney & { status: string }>(stops: T[]) {
  const out = { paid: [] as T[], owes: [] as T[], waiting: [] as T[], covered: [] as T[] };
  for (const s of stops) {
    if (s.status !== 'scheduled' && s.status !== 'completed') continue;
    const pay = payState(s);
    if (pay.kind === 'paid') (pay.amount > 0 ? out.paid : out.covered).push(s);
    else if (pay.kind === 'monthly') out.covered.push(s);
    else (s.status === 'completed' ? out.owes : out.waiting).push(s);
  }
  return out;
}

/** Money already settled for this visit. Null when it is not, or he bills monthly. */
export function settledLabel(s: StopMoney): string | null {
  const pay = payState(s);
  if (pay.kind !== 'paid') return null;
  return pay.amount > 0 ? 'Paid' : 'Free visit';
}

const METHODS: Record<string, string> = {
  card: 'Card', cash: 'Cash', venmo: 'Venmo', zelle: 'Zelle', check: 'Check', applepay: 'Apple Pay',
};
export function methodLabel(method?: string | null): string {
  return (method && METHODS[method]) || 'Paid';
}

// Driving directions in Apple Maps, from wherever he is now.
export function navigateUrl(p: Parameters<typeof fullAddress>[0]): string | null {
  const address = fullAddress(p);
  return address && `https://maps.apple.com/?dirflg=d&daddr=${encodeURIComponent(address)}`;
}

function dialable(phone?: string | null): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}

export function callUrl(phone?: string | null): string | null {
  const n = dialable(phone);
  return n && `tel:${n}`;
}

// Opens Messages with the text filled in. Nothing sends until he taps send.
export function textUrl(phone: string | null | undefined, body: string): string | null {
  const n = dialable(phone);
  return n && `sms:${n}?&body=${encodeURIComponent(body)}`;
}

export function onMyWayText(firstName?: string): string {
  return `Hi ${firstName?.trim() || 'there'}, it's Jett with Scoop N Go. I'm on my way to your yard now.`;
}

export function allDoneText(firstName?: string): string {
  return `Hi ${firstName?.trim() || 'there'}, it's Jett with Scoop N Go. Your yard is all scooped and the gate is closed. Have a great day!`;
}

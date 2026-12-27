// Pure helpers for the Route work screen: money state, links and texts for a
// stop. No database, no React, so all of it is testable.

export interface StopMoney {
  price: number; // standing price per visit
  invoice: { status: string; amount: number } | null; // for the week of this visit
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

type Place = { address?: string | null; city?: string | null; zip?: string | null };

// Driving directions in Apple Maps, from wherever he is now.
export function navigateUrl(p: Place | null): string | null {
  if (!p?.address?.trim()) return null;
  const parts = [p.address, p.city, 'AZ', p.zip].map((x) => x?.trim()).filter(Boolean);
  return `https://maps.apple.com/?dirflg=d&daddr=${encodeURIComponent(parts.join(', '))}`;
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

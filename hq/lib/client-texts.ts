// Which clients to text today, and the words. Pure rules, no database.
//
// Nothing here sends. HQ drafts the text and Jett sends it from his own phone.
// What he sent or skipped is read back from the notifications table.

import { fullName } from './format';
import { daysBetween } from './lead-followup';
import { smsLink } from './lead-reply';
import type { Customer } from './types';

export type ClientTextKind = 'card_failed' | 'review_request' | 'winback' | 'referral';
export const CLIENT_TEXT_KINDS: ClientTextKind[] = ['card_failed', 'review_request', 'winback', 'referral'];

export const REVIEW_AFTER_VISITS = 4;
const REFERRAL_AFTER_VISITS = 4;
const REFERRAL_AFTER_DAYS = 60;
const WINBACK_FIRST = 30; // days since their last visit
const WINBACK_GAP = 30;
const WINBACK_STOP = 120;
const QUIET_DAYS = 14; // between two favors asked of the same client

export type TextClient = Pick<
  Customer,
  'id' | 'first_name' | 'last_name' | 'phone' | 'active' | 'price_per_visit' | 'flags' | 'portal_token'
>;
export interface TextLog {
  customer_id: string;
  type: string;
  status?: string | null;
  day: string; // YYYY-MM-DD, Phoenix
}
export interface FailedCharge {
  customer_id: string;
  amount: number;
}
export interface ClientTextInput {
  today: string;
  clients: TextClient[];
  visits: { customer_id: string; day: string }[]; // completed only
  failed: FailedCharge[];
  owing: Set<string>; // clients with any open balance
  everPaid: Set<string>; // clients who have paid at least once
  log: TextLog[];
  enabled: Partial<Record<ClientTextKind, boolean>>;
  reviewUrl?: string | null;
  cardUrl: (client: TextClient) => string | null;
}
export interface ClientText {
  id: string; // customer id
  name: string;
  first: string;
  kind: ClientTextKind;
  reason: string;
  text: string;
  href: string;
}

const usd = (n: number) => `$${n.toFixed(2).replace(/\.00$/, '')}`;
const digits = (s?: string | null) => (s ?? '').replace(/\D/g, '').slice(-10);

/** Test records and marked duplicates are not people to text. */
export function isRealClient(c: Pick<TextClient, 'first_name' | 'last_name' | 'flags'>): boolean {
  if (/\btest\b/i.test(`${c.first_name ?? ''} ${c.last_name ?? ''}`)) return false;
  return !(c.flags ?? []).some((f) => /duplicate/i.test(f));
}

/**
 * A lead who became a client should not be chased as a lead. A client record
 * alone is not enough: until there is a card on file, they are still a lead.
 */
export function withoutClients<L extends { phone?: string | null }>(
  leads: L[],
  clients: { phone?: string | null; active: boolean; stripe_payment_method_id?: string | null }[]
): L[] {
  const phones = new Set(clients
      .filter((c) => c.active && c.stripe_payment_method_id)
      .map((c) => digits(c.phone))
      .filter((p) => p.length === 10)
  );
  return leads.filter((l) => !phones.has(digits(l.phone)));
}

export function clientTexts(input: ClientTextInput): ClientText[] {
  const { today, enabled } = input;
  const out: ClientText[] = [];
  const activePhones = new Set(input.clients.filter((c) => c.active).map((c) => digits(c.phone)));

  for (const c of input.clients) {
    if (!isRealClient(c)) continue;
    const first = (c.first_name ?? '').trim();
    const hey = first ? `Hey ${first}` : 'Hey there';
    const intro = `${hey}, it's Jett with Scoop N Go.`;
    const log = input.log.filter((l) => l.customer_id === c.id);
    const of = (kind: ClientTextKind) => log.filter((l) => l.type === kind).sort((a, b) => a.day.localeCompare(b.day));
    const since = (rows: TextLog[]) => (rows.length ? daysBetween(rows[rows.length - 1].day, today) : Infinity);
    const add = (kind: ClientTextKind, reason: string, text: string) => {
      const href = smsLink(c.phone, text);
      if (href) out.push({ id: c.id, name: fullName(c) || 'Unnamed', first: first || 'them', kind, reason, text, href });
    };

    const owed = input.failed.filter((f) => f.customer_id === c.id).reduce((t, f) => t + Number(f.amount), 0);
    if (owed > 0) {
      const url = input.cardUrl(c);
      const past = of('card_failed');
      const tries = past.filter((l) => l.status === 'sent').length;
      if (enabled.card_failed && url && since(past) >= (tries >= 3 ? 7 : 3)) {
        const text =
          tries === 0
            ? `${intro} Your card didn't go through for ${usd(owed)}. You can update it here: ${url}`
            : tries === 1
              ? `${hey}, just checking on that ${usd(owed)}. Here's the link to update your card: ${url}`
              : `${hey}, I still show ${usd(owed)} open. Would another card or another way to pay be easier? ${url}`;
        add('card_failed', `Card failed, ${usd(owed)} owed. If they updated it, retry the charge first.`, text);
      }
      continue; // never ask a favor of someone with a payment problem
    }

    if (input.owing.has(c.id)) continue;
    const favors = log
      .filter((l) => l.type !== 'card_failed' && l.type !== 'reminder')
      .sort((a, b) => a.day.localeCompare(b.day));
    if (since(favors) < QUIET_DAYS) continue;

    const days = input.visits.filter((v) => v.customer_id === c.id).map((v) => v.day).sort();
    if (days.length === 0) continue;

    if (!c.active) {
      const gone = daysBetween(days[days.length - 1], today);
      const past = of('winback');
      if (!enabled.winback || !input.everPaid.has(c.id) || activePhones.has(digits(c.phone)) || gone < WINBACK_FIRST || gone > WINBACK_STOP) continue;
      if (past.length >= 2 || since(past) < WINBACK_GAP) continue;
      const price = Number(c.price_per_visit) || 0;
      add(
        'winback',
        `Last visit was ${gone} days ago`,
        past.length === 0
          ? `${intro} Want me to get your yard back on the schedule? ${price ? `Same ${usd(price)} a visit, no contract.` : 'No contract, stop anytime.'}`
          : `${hey}, was there something I could have done better? If you ever want the yard handled again, I'd love to have you back.`
      );
      continue;
    }

    if (enabled.review_request && input.reviewUrl && days.length >= REVIEW_AFTER_VISITS && of('review_request').length === 0) {
      add(
        'review_request',
        `${days.length} visits done, never asked for a review`,
        `${intro} Would you mind leaving a quick review? It really helps a small business like mine: ${input.reviewUrl}`
      );
      continue;
    }

    if (
      enabled.referral &&
      days.length >= REFERRAL_AFTER_VISITS &&
      daysBetween(days[0], today) >= REFERRAL_AFTER_DAYS &&
      of('referral').length === 0
    ) {
      add(
        'referral',
        `${days.length} visits done, never asked for a referral`,
        `${intro} Know anyone nearby who'd want their yard done too? If they sign up, you both get a free visit.`
      );
    }
  }

  return out.sort((a, b) => CLIENT_TEXT_KINDS.indexOf(a.kind) - CLIENT_TEXT_KINDS.indexOf(b.kind) || a.name.localeCompare(b.name));
}

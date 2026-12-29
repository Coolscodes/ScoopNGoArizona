// Who to text today, and what happens after. Pure rules, no database.
//
// Nothing here sends. HQ suggests a text, Jett sends it from his own phone, and
// the lead only moves forward once he confirms it went out.
//
// The schedule counts from the last text sent, landing on days 1, 3, 7, 14 and
// 30 when each goes out on time. A late one pushes the rest back instead of
// stacking them up.

import { BUSINESS_TZ } from './format';
import { parseLeadNotes } from './lead-notes';
import { smsLink } from './lead-reply';
import { leadText, type TextKind } from './lead-texts';
import { addDaysISO } from './signup-plan';
import type { FollowupState, Lead } from './types';

export const FINAL_STEP = 5;

// Days to wait after sending step N before the next one. 0 is the first text.
const GAP_AFTER: readonly number[] = [1, 2, 4, 7, 16];
const REPLIED_GAP = 3; // they answered, then went quiet
const QUIET_GAP = 7;
const FORGET_AFTER = 60; // leads from before this existed, too old to chase
const WAIT_LEAD_DAYS = 5; // reach out this long before the month they named

export interface NextText {
  kind: TextKind;
  step: number;
  dueOn: string; // YYYY-MM-DD, Phoenix
}

export interface FollowupPatch {
  status: Lead['status'];
  followup_step: number;
  followup_at: string | null;
  followup_state: FollowupState;
  followup_on: string | null;
}

export function phoenixDay(iso: string | Date): string {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: BUSINESS_TZ });
}

export function daysBetween(fromISO: string, toISO: string): number {
  return Math.round((Date.parse(toISO) - Date.parse(fromISO)) / 86_400_000);
}

/** False until the database update has been run. */
export function tracksFollowup(lead: Lead): boolean {
  return lead.followup_state !== undefined;
}

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november', 'december',
];

// "Wants to start in January" typed into the notes counts as a date.
function monthTheyNamed(lead: Lead): string | null {
  for (const { text } of parseLeadNotes(lead.notes).notes) {
    const m = text.toLowerCase().match(new RegExp(`\\b(?:start|starting|wait|back|until)\\b.*?\\b(${MONTHS.join('|')})\\b`));
    if (!m) continue;
    const [year, month] = phoenixDay(lead.created_at).split('-').map(Number);
    const target = MONTHS.indexOf(m[1]) + 1;
    const y = target < month ? year + 1 : year;
    return addDaysISO(`${y}-${String(target).padStart(2, '0')}-01`, -WAIT_LEAD_DAYS);
  }
  return null;
}

/** The next text this lead should get, or null when there is nothing left to send. */
export function nextText(lead: Lead, today: string): NextText | null {
  if (lead.status !== 'new' && lead.status !== 'contacted') return null;
  const step = lead.followup_step ?? 0;
  const state = lead.followup_state ?? 'active';

  if (state !== 'active') {
    if (!lead.followup_on) return null;
    return { kind: state === 'waiting' ? 'waiting' : 'quiet', step, dueOn: lead.followup_on };
  }
  if (lead.followup_at) {
    if (!lead.followup_on || step >= FINAL_STEP) return null;
    return { kind: 'nudge', step: step + 1, dueOn: lead.followup_on };
  }

  // Never tracked: work out where they are from their age.
  const created = phoenixDay(lead.created_at);
  const age = daysBetween(created, today);
  if (age > FORGET_AFTER) return null;
  const named = monthTheyNamed(lead);
  if (named) return { kind: 'waiting', step, dueOn: named };
  if (lead.status === 'new') return { kind: 'first', step: 0, dueOn: created };
  const at = age < 3 ? 1 : age < 7 ? 2 : age < 14 ? 3 : age < 30 ? 4 : 5;
  return { kind: 'nudge', step: at, dueOn: addDaysISO(created, 1) };
}

export function afterSent(sent: NextText, today: string, now: Date): FollowupPatch {
  const base = { status: 'contacted' as const, followup_at: now.toISOString() };
  if (sent.kind === 'waiting') {
    return { ...base, followup_step: sent.step, followup_state: 'replied', followup_on: addDaysISO(today, REPLIED_GAP) };
  }
  if (sent.kind === 'quiet') {
    // Back into the schedule near the end: a different plan, then the last note.
    return { ...base, followup_step: Math.max(sent.step, 3), followup_state: 'active', followup_on: addDaysISO(today, QUIET_GAP) };
  }
  const gap = GAP_AFTER[sent.step];
  return {
    ...base,
    followup_step: sent.step,
    followup_state: 'active',
    followup_on: gap === undefined ? null : addDaysISO(today, gap),
  };
}

export function afterReplied(lead: Lead, today: string): FollowupPatch {
  return {
    status: 'contacted',
    followup_step: lead.followup_step ?? 0,
    followup_at: lead.followup_at ?? null,
    followup_state: 'replied',
    followup_on: addDaysISO(today, REPLIED_GAP),
  };
}

export function afterLater(lead: Lead, on: string): FollowupPatch {
  return {
    status: 'contacted',
    followup_step: lead.followup_step ?? 0,
    followup_at: lead.followup_at ?? null,
    followup_state: 'waiting',
    followup_on: on,
  };
}

export interface Suggestion {
  lead: Lead;
  next: NextText;
  text: string;
  /** Opens Messages, or an email when the number is no good. */
  href: string;
  via: 'text' | 'email';
}

export function suggest(lead: Lead, today: string): Suggestion | null {
  const next = nextText(lead, today);
  if (!next) return null;
  const text = leadText(lead, next.kind, next.step, today);
  const sms = smsLink(lead.phone, text);
  if (sms) return { lead, next, text, href: sms, via: 'text' };
  if (!lead.email) return null;
  const mail = `mailto:${encodeURIComponent(lead.email)}?subject=${encodeURIComponent('Your Scoop N Go request')}&body=${encodeURIComponent(text)}`;
  return { lead, next, text, href: mail, via: 'email' };
}

// New leads first, then anyone who already talked to us, then the routine
// follow-ups, newest first since the freshest are the likeliest to say yes.
const RANK: Record<TextKind, number> = { first: 0, waiting: 1, quiet: 2, nudge: 3 };

/** Everyone due a text today, or overdue for one. */
export function todaysList(leads: Lead[], today: string): Suggestion[] {
  return leads
    .filter(tracksFollowup)
    .map((l) => suggest(l, today))
    .filter((s): s is Suggestion => s !== null && s.next.dueOn <= today)
    .sort(
      (a, b) =>
        RANK[a.next.kind] - RANK[b.next.kind] ||
        Date.parse(b.lead.created_at) - Date.parse(a.lead.created_at)
    );
}

export function reasonFor(s: Suggestion, today: string): string {
  switch (s.next.kind) {
    case 'first':
      return 'Not texted yet';
    case 'waiting':
      return 'Asked you to check back';
    case 'quiet':
      return 'Replied, then went quiet';
    default: {
      const age = daysBetween(phoenixDay(s.lead.created_at), today);
      return `Follow-up ${s.next.step} of ${FINAL_STEP}, ${age === 1 ? '1 day' : `${age} days`} old`;
    }
  }
}

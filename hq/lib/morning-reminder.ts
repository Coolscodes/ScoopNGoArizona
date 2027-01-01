// The text every client on today's route gets in the morning. Pure: no database.
//
// HQ never sends these. Jett sends them from his own phone, either one at a time
// or all at once through a Shortcut on his iPhone, which texts each person alone.

import { isRealClient } from './client-texts';
import { fullName } from './format';
import { smsLink, toE164 } from './lead-reply';

export const MORNING_TEXT_TYPE = 'morning_text'; // notifications.type
export const SHORTCUT_NAME = 'Route Texts';

export interface ReminderStop {
  id: string; // appointment id
  status: string;
  flags: string[];
  customer: { first_name: string; last_name?: string; phone?: string } | null;
}
export interface Reminder {
  id: string;
  name: string;
  first: string;
  to: string;
  text: string;
  href: string;
}

export function goodMorningText(firstName?: string): string {
  const first = firstName?.trim();
  return [
    `Hey${first ? ` ${first}` : ''}! Just a quick reminder that you're on today's Scoop N Go route 🐾`,
    "I'll text you again when I'm on my way.",
    'Thank you!',
  ].join('\n\n');
}

/** Everyone still to be visited, in route order, and who has no number that works. */
export function morningReminders(stops: ReminderStop[]): { reminders: Reminder[]; noPhone: string[] } {
  const reminders: Reminder[] = [];
  const noPhone: string[] = [];
  for (const s of stops) {
    const c = s.customer;
    if (s.status !== 'scheduled' || !c || !isRealClient({ ...c, flags: s.flags })) continue;
    const name = fullName(c) || 'Unnamed';
    const text = goodMorningText(c.first_name);
    const href = smsLink(c.phone, text);
    if (!href) noPhone.push(name);
    else reminders.push({ id: s.id, name, first: c.first_name?.trim() || name, to: toE164(c.phone), text, href });
  }
  return { reminders, noPhone };
}

/** Opens the iPhone Shortcut with the whole list, so one tap texts everyone. */
export function shortcutUrl(list: Reminder[]): string {
  const input = JSON.stringify({ texts: list.map((r) => ({ to: r.to, body: r.text })) });
  return `shortcuts://run-shortcut?name=${encodeURIComponent(SHORTCUT_NAME)}&input=text&text=${encodeURIComponent(input)}`;
}

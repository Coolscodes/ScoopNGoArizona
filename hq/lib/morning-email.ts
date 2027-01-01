// The one morning email. It goes to Jett only. Pure: no database.

import type { ClientText } from './client-texts';
import { fullName } from './format';
import { esc } from './lead-alert';
import { reasonFor, type Suggestion } from './lead-followup';
import type { MoneyRecap } from './money-recap';
import { dayLabel } from './signup-plan';
import { hours, span, type DayPlan } from './week-plan';

export interface Morning {
  today: string;
  hqUrl: string;
  route: { stops: number; value: number };
  plan: DayPlan | null;
  clients: ClientText[];
  leads: Suggestion[];
  recap: MoneyRecap | null; // Sundays
  week: DayPlan[] | null; // Sundays, the week ahead
}
interface Card {
  name: string;
  why: string;
  text: string;
  contact?: string;
  href?: string;
  button?: string;
}
interface Section {
  title: string;
  lines?: string[];
  cards?: Card[];
}

const usd = (n: number) => `$${n.toFixed(2).replace(/\.00$/, '')}`;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const listOf = (names: string[]) => (names.length ? names.join(', ') : 'none');
const hrs = (n: number) => `${Math.round(n * 10) / 10} hours`;

export function morningSubject(m: Morning): string {
  const texts = m.clients.length + m.leads.length;
  const parts = [
    m.recap ? `${usd(m.recap.collected)} this week` : m.route.stops ? count(m.route.stops, 'stop') : '',
    texts ? `${texts} to text` : '',
  ].filter(Boolean);
  return `${m.recap ? 'Sunday' : 'Today'}: ${parts.join(', ') || 'nothing due'}`;
}

function daySummary(d: DayPlan): string {
  const parts: string[] = [];
  if (d.route) parts.push(`route ${span(d.route)} (${count(d.stops, 'stop')})`);
  if (d.shifts.length) parts.push(`Uber ${d.shifts.map(span).join(' and ')}${d.optional ? ', optional' : ''}`);
  return `${parts.join(', ') || 'off'}${d.moved ? '. Uber was cut to fit the route' : ''}`;
}

export function morningSections(m: Morning): Section[] {
  const out: Section[] = [];

  const today: string[] = [];
  if (m.route.stops) today.push(`${count(m.route.stops, 'stop')} on the route, worth ${usd(m.route.value)}`);
  if (m.plan) today.push(`Plan: ${daySummary(m.plan)}`);
  if (today.length) out.push({ title: 'Today', lines: today });

  if (m.recap) {
    const r = m.recap;
    out.push({
      title: 'Your money this week',
      lines: [
        `Collected: ${usd(r.collected)} (last week ${usd(r.lastWeek)})`,
        r.owed.length ? `Owed to you: ${usd(r.owedTotal)}. ${r.owed.map((o) => `${o.name} ${usd(o.amount)}`).join(', ')}` : 'Owed to you: nothing',
        `New clients: ${listOf(r.newClients)}`,
        r.lost === null ? 'Lost clients: starts next Sunday, once there is a week to compare' : `Lost clients: ${listOf(r.lost)}`,
        `New leads: ${r.newLeads}`,
        r.adSpend === null
          ? 'Ad cost per client: set your daily ad spend on the Automations page'
          : `Ads: about ${usd(r.adSpend)}, ${count(r.adClients, 'new client')} with a card from ads${r.costPerClient ? `, about ${usd(Math.round(r.costPerClient))} each` : ''}`,
      ],
    });
  }

  if (m.week) {
    const sure = m.week.filter((d) => !d.optional);
    const uber = hours(sure.flatMap((d) => d.shifts));
    const route = hours(m.week.flatMap((d) => (d.route ? [d.route] : [])));
    out.push({
      title: 'The week ahead',
      lines: [
        ...m.week.map((d) => `${d.weekday}, ${dayLabel(d.day)}: ${daySummary(d)}`),
        `Total: about ${hrs(uber + route)}. ${hrs(uber)} of Uber and ${hrs(route)} of route.`,
      ],
    });
  }

  const clientCards = (list: ClientText[]) =>
    list.map((t) => ({ name: t.name, why: t.reason, text: t.text, href: t.href, button: `Text ${t.first}` }));
  const cards = m.clients.filter((t) => t.kind === 'card_failed');
  const favors = m.clients.filter((t) => t.kind !== 'card_failed');
  if (cards.length) out.push({ title: 'Failed cards', cards: clientCards(cards) });
  if (m.leads.length) {
    out.push({
      title: 'Leads to text',
      cards: m.leads.map((s) => ({
        name: fullName(s.lead) || 'Unnamed',
        why: reasonFor(s, m.today),
        text: s.text,
        contact: s.via === 'text' ? s.lead.phone : `${s.lead.email}, no working phone number`,
        href: s.href,
        button: `${s.via === 'text' ? 'Text' : 'Email'} ${s.lead.first_name || 'them'}`,
      })),
    });
  }
  if (favors.length) out.push({ title: 'Clients to text', cards: clientCards(favors) });
  return out;
}

export function morningText(m: Morning): string {
  return [
    ...morningSections(m).map((s) =>
      [s.title.toUpperCase(), ...(s.lines ?? []), ...(s.cards ?? []).map((c) => [`${c.name} (${c.why})`, c.contact, c.text].filter(Boolean).join('\n'))].join('\n\n')
    ),
    ...(m.route.stops ? [`Text today's route: ${m.hqUrl}/route#morning-texts`] : []),
    `Mark texts sent in HQ. Clients: ${m.hqUrl}/dashboard  Leads: ${m.hqUrl}/leads`,
  ].join('\n\n\n');
}

// Inline styles only, because Gmail strips <style>.
export function morningHtml(m: Morning): string {
  const p = (style: string, body: string) => `<p style="margin:0;${style}">${body}</p>`;
  const card = (c: Card) =>
    `<div style="border-top:1px solid #e2e5db;padding:18px 0">` +
    p('font-size:17px;font-weight:700;color:#171a15', esc(c.name)) +
    p('margin:2px 0 10px;font-size:14px;color:#5e645b', esc(c.why)) +
    p('margin:0 0 14px;font-size:15px;line-height:1.5;color:#171a15;white-space:pre-line', esc(c.text)) +
    `<a href="${esc(c.href ?? '')}" style="display:inline-block;background:#446b15;color:#ffffff;font-size:16px;font-weight:700;text-decoration:none;padding:12px 24px;border-radius:8px">${esc(c.button ?? '')}</a></div>`;
  const section = (s: Section) =>
    `<h2 style="margin:28px 0 10px;font-size:20px;color:#171a15">${esc(s.title)}</h2>` +
    (s.lines ?? []).map((l) => p('padding:4px 0;font-size:15px;line-height:1.5;color:#171a15', esc(l))).join('') +
    (s.cards ?? []).map(card).join('');
  const link = (path: string, label: string) => `<a href="${esc(m.hqUrl)}${path}" style="color:#446b15">${label}</a>`;
  return (
    `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:520px;margin:0 auto;padding:0 24px 24px">` +
    (m.route.stops
      ? `<a href="${esc(m.hqUrl)}/route#morning-texts" style="display:block;text-align:center;background:#446b15;color:#ffffff;font-size:16px;font-weight:700;text-decoration:none;padding:14px 24px;border-radius:8px;margin-top:24px">Text today's route</a>`
      : '') +
    morningSections(m).map(section).join('') +
    `<p style="border-top:1px solid #e2e5db;margin:20px 0 0;padding-top:18px;font-size:14px;color:#5e645b">After you text someone, mark it sent in HQ: ${link('/dashboard', 'clients')} or ${link('/leads', 'leads')}.</p></div>`
  );
}

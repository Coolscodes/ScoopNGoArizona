// Every text we suggest sending a lead. Fixed wording with the lead's own
// answers filled in: no AI, and nothing here sends anything.
//
// HOW THESE ARE WRITTEN
// =====================
// From what closed Jett's first ad clients (rewritten January 2027):
// - The first text gives the whole price, the soonest day and what is due to
//   start, then asks for the address. It is the one long text.
// - Every follow-up is 160 characters or fewer and ends on one easy question.
// - Only promises Jett keeps on every visit: a text that morning, one on the way
//   and one when he is done. No contract.
// - No dashes as punctuation.

import { parseLeadNotes } from './lead-notes';
import { dayPhrase, hasFreeFirst, nextRouteDay, parseDogs, parsePlan, prepaidVisits, visitPrice, type Plan } from './lead-pricing';
import { isOutOfArea } from './service-area';

export type TextKind =
  | 'first' // never texted
  | 'nudge' // steps 1 to 5
  | 'link' // has the signup link, has not paid
  | 'quiet' // they replied, then stopped
  | 'waiting'; // they asked us to come back later

export interface TextLead {
  first_name?: string | null;
  zip?: string | null;
  dogs?: string | null;
  service_type?: string | null;
  notes?: string | null;
}

const EVERY: Record<Plan, string> = {
  weekly: 'every week',
  biweekly: 'every other week',
  monthly: 'once a month',
  onetime: 'for a one time cleanup',
};

function firstName(raw?: string | null): string {
  const name = (raw ?? '').trim();
  return name === name.toLowerCase() ? name.replace(/^./, (c) => c.toUpperCase()) : name;
}

/** Everything about a lead the wording needs, worked out once. */
function facts(lead: TextLead, todayISO: string) {
  const name = firstName(lead.first_name);
  const farZip = isOutOfArea(lead.zip);
  const city = farZip ? '' : parseLeadNotes(lead.notes).city.trim();
  const routeDay = farZip ? null : nextRouteDay(city, todayISO, lead.zip);
  const dogs = parseDogs(lead.dogs);
  const plan = parsePlan(lead.service_type);
  const price = dogs && plan ? visitPrice(plan, dogs) : null;
  return {
    name,
    farZip,
    city: routeDay ? city : '', // only name a city we drive to
    day: routeDay ? dayPhrase(routeDay, todayISO) : 'this week',
    dogs,
    plan,
    price,
    from: dogs?.orMore ? 'from ' : '',
    dogWords: dogs ? (dogs.orMore ? '4 or more dogs' : `${dogs.count} ${dogs.count === 1 ? 'dog' : 'dogs'}`) : '',
    free: plan ? hasFreeFirst(plan) : false,
  };
}

function firstText(f: ReturnType<typeof facts>): string {
  const intro = `Hey ${f.name || 'there'}! This is Jett, I own Scoop N Go, thanks for reaching out`;
  // A form zip outside the route is often just wrong, so ask before quoting a day.
  if (f.farZip) {
    return [intro, "What's the address for the cleanup? I'll make sure it's on my route and get you a start day"].join('\n\n');
  }
  if (f.price === null || !f.plan || !f.dogs) {
    return [intro, "How many dogs do you have, and how often would you like me out? I'll text you an exact price"].join('\n\n');
  }
  const rate = `${f.from}$${f.price}`;
  const ask = f.dogs.orMore ? "What's your address, and how many dogs do you have?" : "What's your address?";

  if (!f.free) {
    const offer = visitPrice('biweekly', f.dogs);
    return [
      intro,
      `I can clean up the whole yard as soon as ${f.day}. For ${f.dogWords} it's ${rate} ${EVERY[f.plan]}`,
      `Or every other week is ${f.from}$${offer} a visit and your first cleanup is free. No contract, cancel anytime`,
      ask,
    ].join('\n\n');
  }
  const paid = prepaidVisits(f.plan);
  return [
    intro,
    `Your first cleanup is free and I can do it as soon as ${f.day}. After that it's ${rate} a visit ${EVERY[f.plan]} for ${f.dogWords}`,
    // "4 or more" has no exact price yet, so there is no exact total either.
    f.dogs.orMore
      ? 'No contract, cancel anytime'
      : `It's $${f.price * paid} to get started, which covers your first ${paid + 1} visits including the free one. No contract, cancel anytime`,
    ask,
  ].join('\n\n');
}

export function leadText(lead: TextLead, kind: TextKind, step: number, todayISO: string): string {
  const f = facts(lead, todayISO);
  if (kind === 'first') return firstText(f);
  const hey = `Hey ${f.name || 'there'}`;
  const cleanup = f.free ? 'your free first cleanup' : 'your cleanup';

  if (kind === 'waiting') {
    return `${hey}, you asked me to check back about now. I can do ${cleanup} ${f.day}. Want me to save you a spot?`;
  }
  if (kind === 'quiet') {
    return `${hey}, want me to save you a spot ${f.day} for ${cleanup}?${f.price === null ? '' : ` It's ${f.from}$${f.price} ${f.free ? 'a visit after that' : 'total'}.`}`;
  }
  if (kind === 'link') {
    return step < 20
      ? `${hey}, want me to hold your spot for ${f.day}? Once the signup goes through you're locked in.`
      : `${hey}, if the link gave you any trouble we can do the signup over the phone. It takes about 2 minutes. When's a good time to call?`;
  }
  if (f.farZip && step === 1) {
    return `${hey}, what's the address for the cleanup? I'll make sure it's on my route and get you a start day.`;
  }

  switch (step) {
    case 1: // filling the route the night before
      return `${hey}, I'm putting together ${f.day}'s ${f.city ? `${f.city} ` : ''}route and still have room for you. Want me to save you a spot?`;

    case 2: // whatever is really in the way
      return `${hey}, what's holding you back? Is it the price, the schedule or the timing?`;

    case 3: // the price and one yes or no
      if (f.price === null) return `${hey}, how many dogs do you have? I'll text you an exact price. No contract.`;
      return f.free
        ? `${hey}, it's ${f.from}$${f.price} a visit for ${f.dogWords} and your first cleanup is free. Want me to put you down for ${f.day}?`
        : `${hey}, it's ${f.from}$${f.price} for the whole yard, bagged and in your bin. Want me to put you down for ${f.day}?`;

    case 4: // after a call, one real day
      return `${hey}, I'll be ${f.city ? `in ${f.city}` : 'in your area'} ${f.day} and can do ${cleanup} then. Does that work for you?`;

    default: // an easy way out, which is what gets quiet people to answer
      return `${hey}, should I close this out, or do you still want help with the yard? Either way is fine.`;
  }
}

/** Once the signup is paid: confirm it, and say what service days look like. */
export function paidText(first?: string | null): string {
  const name = firstName(first);
  return `Got your payment, thank you${name ? ` ${name}` : ''}! You're all set.\n\nOn your day I'll text you that morning, again when I'm on my way, and once more when I'm done. Is there a gate code or anything I should know about the yard?`;
}

export interface QuickReply {
  label: string;
  text: string;
}

/** Answers for what leads usually say back, with their own numbers in them. */
export function quickReplies(lead: TextLead, todayISO: string): QuickReply[] {
  const f = facts(lead, todayISO);
  const hi = f.name ? ` ${f.name}` : '';
  const rate = f.price === null ? '' : ` It's ${f.from}$${f.price}${f.free ? ' a visit after the first one, which is free' : ''}.`;
  // Every other week comes to more a month than monthly does, so never offer it there.
  const other = f.dogs && f.plan !== 'biweekly' && f.plan !== 'monthly' ? visitPrice('biweekly', f.dogs) : null;
  return [
    {
      label: 'Needs to ask someone',
      text: `No problem at all${hi}! Here's the quick version for them: I scoop the whole yard, bag it and leave it in your bin.${rate} No contract, cancel anytime.\n\nWant me to hold a spot for ${f.day} while you two talk it over?`,
    },
    {
      label: 'Too expensive',
      text:
        other === null
          ? `I totally get it${hi}. What were you hoping to pay? There's no contract, so you can stop anytime.`
          : `I totally get it${hi}. Every other week is ${f.from}$${other} a visit and your first cleanup is free. Would that fit better?`,
    },
    {
      label: 'Already has someone',
      text: `Good to know${hi}! Is there anything you wish they did better? With me you get a text that morning, one when I'm on my way and one when I'm done, so you always know when I'm coming.`,
    },
    {
      label: 'They paid',
      text: paidText(f.name),
    },
  ];
}

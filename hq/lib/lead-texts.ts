// Every text we suggest sending a lead. Fixed wording with the lead's own
// answers filled in: no AI, and nothing here sends anything.
//
// HOW THESE ARE WRITTEN
// =====================
// - 160 characters or fewer. Short texts get far more replies.
// - Each one gives a new reason to say yes instead of "just checking in".
// - Each ends on one easy question, usually naming a real day we are nearby.
// - Only promises the website already makes: no contract, no need to be home,
//   a gate photo every visit.
// - No dashes as punctuation.

import { frequencyLabel, parseLeadNotes } from './lead-notes';
import {
  dayPhrase,
  hasFreeFirst,
  nextRouteDay,
  parseDogs,
  parsePlan,
  PREPAID_VISITS,
  visitPrice,
} from './lead-pricing';
import { isOutOfArea } from './service-area';

export type TextKind =
  | 'first' // never texted
  | 'nudge' // steps 1 to 5
  | 'quiet' // they replied, then stopped
  | 'waiting'; // they asked us to come back later

export interface TextLead {
  first_name?: string | null;
  zip?: string | null;
  dogs?: string | null;
  service_type?: string | null;
  notes?: string | null;
}

function firstName(raw?: string | null): string {
  const name = (raw ?? '').trim();
  return name === name.toLowerCase() ? name.replace(/^./, (c) => c.toUpperCase()) : name;
}

export function leadText(lead: TextLead, kind: TextKind, step: number, todayISO: string): string {
  const name = firstName(lead.first_name);
  const hi = name ? `Hi ${name}` : 'Hi there';
  const hey = name ? `Hey ${name}` : 'Hey there';
  const intro = `${hi}, it's Jett with Scoop N Go.`;

  // A form zip outside the route is often just wrong, so ask before quoting a day.
  const farZip = isOutOfArea(lead.zip);
  if (farZip && (kind === 'first' || (kind === 'nudge' && step === 1))) {
    const ask = `What's the address for the cleanup? I'll make sure it's on my route and get you a start day.`;
    return kind === 'first' ? `${intro} ${ask}` : `${hey}, ${ask.replace('What', 'what')}`;
  }

  const city = parseLeadNotes(lead.notes).city;
  const routeDay = farZip ? null : nextRouteDay(city, todayISO);
  const day = routeDay ? dayPhrase(routeDay, todayISO) : 'this week';

  const dogs = parseDogs(lead.dogs);
  const plan = parsePlan(lead.service_type);
  const price = dogs && plan ? visitPrice(plan, dogs) : null;
  const from = dogs?.orMore ? 'from ' : '';
  const free = plan ? hasFreeFirst(plan) : false;
  const dogWords = dogs ? (dogs.orMore ? '4 or more dogs' : `${dogs.count} ${dogs.count === 1 ? 'dog' : 'dogs'}`) : '';

  if (kind === 'waiting') {
    return `${hey}, you asked me to check back about now. Ready to get the yard handled? I can start you ${day}${free ? ' and the first cleanup is free' : ''}.`;
  }

  if (kind === 'quiet') {
    if (price === null) return `${hey}, still want help with the yard? I can start you ${day}.`;
    return free
      ? `${hey}, want me to lock in ${day} for your free first cleanup? After that it's ${from}$${price} a visit.`
      : `${hey}, want me to lock in ${day} for your cleanup? It's ${from}$${price}, no contract.`;
  }

  if (kind === 'first') {
    if (price === null || !plan) {
      return `${intro} How many dogs do you have, and how often would you like me out? I'll text you an exact price.`;
    }
    const label = plan === 'onetime' ? 'a one time cleanup' : frequencyLabel(lead.service_type).toLowerCase();
    return free
      ? `${intro} For ${dogWords}, ${label} is ${from}$${price} a visit and your first cleanup is free. Want me to start you ${day}?`
      : `${intro} For ${dogWords}, ${label} is ${from}$${price}. Want me to put you down for ${day}?`;
  }

  switch (step) {
    case 1: // the hassle
      return `${hey}, you don't need to be home. I clear the whole yard and send you a photo of the closed gate. Want me to start you ${day}?`;

    case 2: // the money
      if (price === null) {
        return `${hey}, how many dogs do you have? I'll text you an exact price. No contract, and you can stop anytime.`;
      }
      if (!free) {
        return `${hey}, it's ${from}$${price} for the whole yard, bagged and in your bin. No contract. Should I put you down for ${day}?`;
      }
      return dogs?.orMore
        ? `${hey}, how many dogs do you have? I'll text you an exact price. First cleanup is free, no contract, stop anytime.`
        : `${hey}, first cleanup is free, then $${price * PREPAID_VISITS} covers your next ${PREPAID_VISITS} visits. No contract, stop anytime. Should I put you down for ${day}?`;

    case 3: // whatever is really in the way
      return `${hey}, what's holding you back? If it's the price, the schedule or the timing, tell me and I'll see what I can do.`;

    case 4: { // a different plan
      if (!dogs || !plan) return `${hey}, would weekly or every other week work better for you? Your first cleanup is free either way.`;
      if (plan === 'biweekly') {
        return `${hey}, weekly is only ${from}$${visitPrice('weekly', dogs)} a visit, so the yard never piles up. First cleanup is free either way. Which fits you better?`;
      }
      const alt = visitPrice('biweekly', dogs);
      return plan === 'weekly'
        ? `${hey}, would every other week fit better? It's ${from}$${alt} a visit and your first cleanup is still free.`
        : `${hey}, every other week is ${from}$${alt} a visit and your first cleanup is free. Would that work better for you?`;
    }

    default: // an easy way out, which is what gets quiet people to answer
      return `${hey}, have you given up on getting the yard handled? Either way is fine, just let me know and I'll close this out.`;
  }
}

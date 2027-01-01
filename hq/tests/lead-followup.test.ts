import './env';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertHtml } from '../lib/lead-alert';
import { morningHtml, morningText, type Morning } from '../lib/morning-email';
import {
  afterLater,
  afterLink,
  callFirst,
  afterReplied,
  afterSent,
  FINAL_STEP,
  nextText,
  suggest,
  todaysList,
} from '../lib/lead-followup';
import { dayPhrase, nextRouteDay, parseDogs, parsePlan, visitPrice } from '../lib/lead-pricing';
import { leadText, paidText, quickReplies, type TextKind } from '../lib/lead-texts';
import { addDaysISO } from '../lib/signup-plan';
import type { Lead } from '../lib/types';

const TODAY = '2026-12-28'; // a Monday
let n = 0;
function lead(over: Partial<Lead> = {}): Lead {
  return {
    id: String(++n),
    created_at: `${TODAY}T18:00:00Z`,
    first_name: 'Sam',
    last_name: 'Test',
    phone: '4802214310',
    email: 'sam@example.com',
    zip: '85143',
    dogs: '2 dogs',
    service_type: 'weekly',
    notes: 'City answer: San Tan Valley',
    status: 'new',
    followup_step: 0,
    followup_at: null,
    followup_state: 'active',
    followup_on: null,
    ...over,
  };
}
const daysAgo = (d: number) => `${addDaysISO(TODAY, -d)}T18:00:00Z`;
const at = (day: string) => new Date(`${day}T18:00:00Z`);

test('prices match the table Jett set on 2026-12-28', () => {
  const row = (d: string) =>
    (['weekly', 'biweekly', 'monthly', 'onetime'] as const).map((p) => visitPrice(p, parseDogs(d)!));
  assert.deepEqual(row('1 dog'), [15, 25, 45, 55]);
  assert.deepEqual(row('2 dogs'), [20, 30, 55, 65]);
  assert.deepEqual(row('3 dogs'), [23, 35, 60, 70]);
  assert.deepEqual(row('4 or more'), [26, 38, 70, 80]);
});

test('reads the plan however the form worded it', () => {
  assert.equal(parsePlan('every other week'), 'biweekly');
  assert.equal(parsePlan('Bi-Weekly'), 'biweekly');
  assert.equal(parsePlan('once a week'), 'weekly');
  assert.equal(parsePlan('one time cleanup'), 'onetime');
  assert.equal(parsePlan('twice a week'), null);
  assert.deepEqual(parseDogs('4+ dogs'), { count: 4, orMore: true });
  assert.deepEqual(parseDogs('4 dogs'), { count: 4, orMore: false });
  assert.equal(parseDogs(''), null);
});

test('names the next real route day', () => {
  assert.equal(nextRouteDay('San Tan Valley', TODAY), '2027-01-01');
  assert.equal(nextRouteDay('Mesa', TODAY), '2026-12-30');
  assert.equal(nextRouteDay('Phoenix', TODAY), null);
  assert.equal(nextRouteDay('Mesa', TODAY, '85212'), '2027-01-01'); // far southeast Mesa runs Friday
  assert.equal(dayPhrase('2026-12-29', TODAY), 'tomorrow');
  assert.equal(dayPhrase('2027-01-01', TODAY), 'Friday');
  assert.equal(dayPhrase('2027-01-08', '2027-01-01'), 'next Friday');
});

test('every text is dash free, and short after the first one and has no blanks in it', () => {
  const kinds: [TextKind, number][] = [
    ['first', 0], ['nudge', 1], ['nudge', 2], ['nudge', 3], ['nudge', 4], ['nudge', 5], ['quiet', 2], ['waiting', 0], ['link', 10], ['link', 23],
  ];
  const clean = /[-\u2013\u2014]|undefined|null|NaN|  |\$0/;
  for (const first_name of ['Christopher', '']) {
    for (const dogs of ['1 dog', '2 dogs', '3 dogs', '4 or more', '']) {
      for (const service_type of ['weekly', 'every other week', 'monthly', 'one time cleanup', 'twice a week', '']) {
        for (const zip of ['85143', '85041', '']) {
          const l = lead({ first_name, dogs, service_type, zip });
          for (const [kind, step] of kinds) {
            const t = leadText(l, kind, step, TODAY);
            assert.ok(t.length <= (kind === 'first' ? 420 : 160), `${t.length}: ${t}`);
            assert.doesNotMatch(t, clean, t);
          }
          for (const r of quickReplies(l, TODAY)) assert.doesNotMatch(r.text, clean, r.text);
        }
      }
    }
  }
});

test('free first cleanup is never offered on the plan a monthly or one time lead asked for', () => {
  for (const service_type of ['monthly', 'one time cleanup']) {
    // The first text may only offer it on every other week.
    assert.match(leadText(lead({ service_type }), 'first', 0, TODAY), /every other week is \$30 a visit and your first cleanup is free/);
    for (const [k, s] of [['nudge', 3], ['nudge', 4], ['quiet', 2], ['waiting', 0]] as [TextKind, number][]) {
      assert.doesNotMatch(leadText(lead({ service_type }), k, s, TODAY), /free/);
    }
  }
});

test('a zip outside the route asks for the address instead of being skipped', () => {
  assert.match(leadText(lead({ zip: '85041' }), 'first', 0, TODAY), /address/);
  assert.equal(todaysList([lead({ zip: '85041' })], TODAY).length, 1);
});

test('sent on time, the texts land on days 2, 4, 8, 15 and 31, then stop', () => {
  let l = lead(); // Friday route, so the two day cap applies
  let day = TODAY;
  const landed: number[] = [];
  for (let i = 0; i <= FINAL_STEP; i++) {
    const next = nextText(l, day)!;
    assert.equal(next.step, i);
    assert.equal(next.dueOn, day);
    landed.push(Math.round((Date.parse(day) - Date.parse(TODAY)) / 864e5));
    l = { ...l, ...afterSent(l, next, day, at(day)) };
    if (l.followup_on) day = l.followup_on;
  }
  assert.deepEqual(landed, [0, 2, 4, 8, 15, 31]);
  assert.equal(nextText(l, addDaysISO(day, 90)), null);
});

test('replied pauses three days, then suggests the went quiet text', () => {
  const l = { ...lead(), ...afterReplied(lead({ status: 'contacted' }), TODAY) };
  assert.equal(todaysList([l], TODAY).length, 0);
  const later = addDaysISO(TODAY, 3);
  const next = nextText(l, later)!;
  assert.deepEqual([next.kind, next.dueOn], ['quiet', later]);
  const after = { ...l, ...afterSent(l, next, later, at(later)) };
  assert.equal(nextText(after, later)!.step, 4);
});

test('not now holds until the date picked', () => {
  const l = { ...lead(), ...afterLater(lead(), '2027-02-10') };
  assert.equal(todaysList([l], '2027-02-09').length, 0);
  assert.equal(todaysList([l], '2027-02-10')[0].next.kind, 'waiting');
});

test('a month in the notes counts as a date, even past the usual cutoff', () => {
  const l = lead({
    status: 'contacted',
    created_at: daysAgo(37),
    notes: 'Update 12/26: Wants to start in January when she goes back to work | City answer: San Tan Valley',
  });
  assert.deepEqual(nextText(l, TODAY), { kind: 'waiting', step: 0, dueOn: '2026-12-27' });
});

test('older leads join at the step their age has reached', () => {
  const step = (d: number) => nextText(lead({ status: 'contacted', created_at: daysAgo(d) }), TODAY)?.step;
  assert.deepEqual([1, 3, 7, 14, 30, 61].map(step), [1, 2, 3, 4, 5, undefined]);
  // Texted today by hand: nothing more until tomorrow.
  assert.equal(todaysList([lead({ status: 'contacted' })], TODAY).length, 0);
});

test('everyone due is listed, new leads first, then people who asked us back', () => {
  const old = Array.from({ length: 20 }, () => lead({ status: 'contacted', created_at: daysAgo(10) }));
  const back = lead({ followup_state: 'waiting', followup_on: TODAY });
  const list = todaysList([...old, back, lead()], TODAY);
  assert.equal(list.length, 22);
  assert.deepEqual(list.slice(0, 3).map((s) => s.next.kind), ['first', 'waiting', 'nudge']);
});

test('closed leads and untracked rows never show', () => {
  assert.equal(todaysList([lead({ status: 'lost' }), lead({ status: 'converted' })], TODAY).length, 0);
  assert.equal(todaysList([lead({ followup_state: undefined })], TODAY).length, 0);
});

test('a bad number falls back to email, and nothing at all is left out', () => {
  assert.match(suggest(lead({ phone: '1111111111' }), TODAY)!.href, /^mailto:sam%40example\.com/);
  assert.equal(suggest(lead({ phone: '', email: '' }), TODAY), null);
});

test('emails escape what strangers typed', () => {
  const leads = todaysList([lead({ first_name: '<b>x</b>' })], TODAY);
  const m: Morning = {
    today: TODAY, hqUrl: 'https://hq.test', route: { stops: 0, value: 0 },
    plan: null, clients: [], leads, recap: null, week: null,
  };
  assert.equal(leads.length, 1);
  assert.doesNotMatch(morningHtml(m), /<b>/);
  assert.match(morningText(m), /https:\/\/hq\.test\/leads/);
  const html = alertHtml({
    createdAt: daysAgo(0), first: 'Sam', last: '', email: '', phone: '4802214310', zip: '85143',
    city: 'San Tan Valley', dogs: '3 dogs', frequency: 'weekly', suspectPhone: false,
  });
  assert.match(html, /\$23 a visit every week for 3 dogs/);
  assert.match(html, /\$69 to get started, which covers your first 4 visits/);
});

test('the first text is the one Jett approved', () => {
  const l = lead({ first_name: 'Ann', dogs: '1 dog', zip: '85234', notes: 'City answer: Gilbert' });
  assert.equal(
    leadText(l, 'first', 0, '2026-12-27'),
    [
      'Hey Ann! This is Jett, I own Scoop N Go, thanks for reaching out',
      "Your first cleanup is free and I can do it as soon as Wednesday. After that it's $15 a visit every week for 1 dog",
      "It's $45 to get started, which covers your first 4 visits including the free one. No contract, cancel anytime",
      "What's your address?",
    ].join('\n\n')
  );
  const two = leadText(lead({ service_type: 'every other week' }), 'first', 0, TODAY);
  assert.match(two, /\$60 to get started, which covers your first 3 visits/);
  assert.doesNotMatch(leadText(lead({ dogs: '4 or more' }), 'first', 0, TODAY), /to get started/);
});

test('the first follow up lands the evening before their route day', () => {
  const gilbert = lead({ zip: '85234', notes: 'City answer: Gilbert' }); // Wednesdays
  const first = (day: string, hourUTC: string) => {
    const l = { ...gilbert, created_at: `${day}T12:00:00Z` };
    return afterSent(l, nextText(l, day)!, day, new Date(`${day}T${hourUTC}:00:00Z`)).followup_on;
  };
  assert.equal(first('2026-12-28', '18'), '2026-12-29'); // Monday, so Tuesday evening
  assert.equal(first('2026-12-29', '18'), '2026-12-29'); // Tuesday morning, so tonight
  assert.equal(first('2026-12-29', '23'), '2026-12-29'); // 4pm in Phoenix
  assert.equal(first('2026-12-30', '18'), '2027-01-01'); // a week out, so two days at most
  // 6pm Tuesday in Phoenix is already Wednesday in UTC.
  const late = afterSent(gilbert, { kind: 'first', step: 0, dueOn: '2026-12-29' }, '2026-12-29', new Date('2026-12-30T01:00:00Z'));
  assert.equal(late.followup_on, '2026-12-30');
  const l = { ...gilbert, ...afterSent(gilbert, nextText(gilbert, TODAY)!, TODAY, at(TODAY)) };
  assert.match(suggest(l, '2026-12-29')!.text, /tomorrow's Gilbert route and still have room for you/);
});

test('link sent: a text that evening, a call the next day, then back where they were', () => {
  const was = lead({ status: 'contacted', followup_step: 2, followup_at: daysAgo(1), followup_on: TODAY });
  let l: Lead = { ...was, ...afterLink(was, TODAY, at(TODAY)) };
  let next = nextText(l, TODAY)!;
  assert.deepEqual([next.kind, next.dueOn, callFirst(next)], ['link', TODAY, false]);
  assert.match(suggest(l, TODAY)!.text, /want me to hold your spot for Friday\?/);
  l = { ...l, ...afterSent(l, next, TODAY, at(TODAY)) };
  const tomorrow = addDaysISO(TODAY, 1);
  next = nextText(l, tomorrow)!;
  assert.deepEqual([next.kind, next.dueOn, callFirst(next)], ['link', tomorrow, true]);
  l = { ...l, ...afterSent(l, next, tomorrow, at(tomorrow)) };
  assert.deepEqual([l.followup_step, nextText(l, tomorrow)!.kind, nextText(l, tomorrow)!.step], [2, 'nudge', 3]);
  // Sent late in the day, the evening text waits for tomorrow.
  assert.equal(afterLink(was, TODAY, new Date('2026-12-29T01:00:00Z')).followup_on, tomorrow);
  // Sending it twice, replying or waiting never loses their place.
  const again = { ...was, followup_step: 12 };
  assert.equal(afterLink(again, TODAY, at(TODAY)).followup_step, 12);
  assert.equal(afterReplied(again, TODAY).followup_step, 2);
  assert.equal(afterLater(again, '2027-02-01').followup_step, 2);
});

test('someone past the last follow up gets the link texts, then nothing', () => {
  const done = lead({ status: 'contacted', followup_step: 25, followup_at: daysAgo(1), followup_on: TODAY });
  const after = { ...done, ...afterSent(done, nextText(done, TODAY)!, TODAY, at(TODAY)) };
  assert.equal(nextText(after, '2027-03-01'), null);
});

test('quick replies use their own numbers, and the paid text names the three texts', () => {
  const r = Object.fromEntries(quickReplies(lead(), TODAY).map((q) => [q.label, q.text]));
  assert.match(r['Needs to ask someone'], /\$20 a visit after the first one, which is free/);
  assert.match(r['Too expensive'], /Every other week is \$30 a visit/);
  for (const service_type of ['every other week', 'monthly']) {
    const q = quickReplies(lead({ service_type }), TODAY).find((x) => x.label === 'Too expensive')!;
    assert.doesNotMatch(q.text, /\$/);
  }
  assert.equal(r['They paid'], paidText('Sam'));
  assert.match(paidText('sam'), /that morning.*on my way.*when I'm done/);
});

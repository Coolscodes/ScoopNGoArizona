import './env';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientTexts, withoutClients, type ClientTextInput, type TextClient } from '../lib/client-texts';
import { addDaysISO } from '../lib/signup-plan';

const TODAY = '2026-12-28';
const ago = (n: number) => addDaysISO(TODAY, -n);
const ON = { card_failed: true, review_request: true, winback: true, referral: true };
const sam: TextClient = { id: 'c1', first_name: 'Sam', last_name: 'Lee', phone: '4802214310', active: true, price_per_visit: 20 };
const weekly = (n: number, last = 3) => Array.from({ length: n }, (_, i) => ({ customer_id: 'c1', day: ago(last + 7 * i) }));

function run(over: Partial<ClientTextInput>, client: Partial<TextClient> = {}) {
  return clientTexts({
    today: TODAY, clients: [{ ...sam, ...client }], visits: weekly(12), failed: [], log: [],
    owing: new Set(), everPaid: new Set(['c1', 'c2']),
    enabled: ON, reviewUrl: 'https://g.page/r/x', cardUrl: () => 'https://hq.test/card/abc', ...over,
  });
}
const sent = (type: string, days: number, status = 'sent') => ({ customer_id: 'c1', type, status, day: ago(days) });

test('a failed card comes first, repeats every few days, and blocks favors', () => {
  const failed = [{ customer_id: 'c1', amount: 30 }];
  const [t, ...rest] = run({ failed });
  assert.equal(rest.length, 0);
  assert.equal(t.kind, 'card_failed');
  assert.match(t.text, /\$30\. You can update it here: https:\/\/hq\.test\/card\/abc$/);
  assert.equal(run({ failed, log: [sent('card_failed', 2)] }).length, 0);
  assert.match(run({ failed, log: [sent('card_failed', 3)] })[0].text, /just checking/);
  const three = [sent('card_failed', 12), sent('card_failed', 8), sent('card_failed', 5)];
  assert.equal(run({ failed, log: three }).length, 0);
});

test('review first, then a referral two weeks later, each only once', () => {
  assert.deepEqual(run({}).map((t) => t.kind), ['review_request']);
  assert.equal(run({ visits: weekly(3) }).length, 0);
  assert.equal(run({ log: [sent('review_request', 13)] }).length, 0);
  assert.deepEqual(run({ log: [sent('review_request', 14)] }).map((t) => t.kind), ['referral']);
  assert.equal(run({ log: [sent('review_request', 40), sent('referral', 20, 'dismissed')] }).length, 0);
});

test('no review link means no review text, and referrals wait 60 days', () => {
  assert.deepEqual(run({ reviewUrl: null }).map((t) => t.kind), ['referral']);
  assert.equal(run({ reviewUrl: null, visits: weekly(5) }).length, 0);
});

test('past clients get two check ins, not more, and not if they came back', () => {
  const gone = { active: false };
  assert.equal(run({ visits: weekly(3, 29) }, gone).length, 0);
  assert.match(run({ visits: weekly(3, 30) }, gone)[0].text, /Same \$20 a visit/);
  assert.match(run({ visits: weekly(3, 65), log: [sent('winback', 30)] }, gone)[0].text, /done better/);
  assert.equal(run({ visits: weekly(3, 95), log: [sent('winback', 60), sent('winback', 30)] }, gone).length, 0);
  assert.equal(run({ visits: weekly(3, 121) }, gone).length, 0);
  assert.equal(run({ visits: weekly(3, 30), everPaid: new Set() }, gone).length, 0);
  const both = [{ ...sam, active: false }, { ...sam, id: 'c2' }];
  assert.equal(run({ clients: both, visits: weekly(3, 40) }).length, 0);
});

test('switches, test records, duplicates and never served clients are respected', () => {
  assert.equal(run({ enabled: {} }).length, 0);
  assert.equal(run({ owing: new Set(['c1']) }).length, 0);
  assert.equal(run({}, { last_name: 'Test' }).length, 0);
  assert.equal(run({}, { flags: ['duplicate record, do not use'] }).length, 0);
  assert.equal(run({ visits: [] }, { active: false }).length, 0);
});

test('texts have no dashes and stay short', () => {
  const all = [
    ...run({ failed: [{ customer_id: 'c1', amount: 30 }] }), ...run({}), ...run({ reviewUrl: null }),
    ...run({ visits: weekly(3, 40) }, { active: false }),
  ];
  assert.equal(all.length, 4);
  for (const t of all) {
    const words = t.text.replace(/https:\S+/, '');
    assert.doesNotMatch(words, /[\u2013\u2014]| - /);
    assert.ok(words.length <= 160, t.text);
  }
});

test('a lead who is already a client is not chased', () => {
  const leads = [{ phone: '+14802214310' }, { phone: '4802214311' }, { phone: '' }];
  assert.equal(withoutClients(leads, [{ phone: '(480) 221-4310', active: true, stripe_payment_method_id: 'pm_1' }, { phone: '', active: true }]).length, 2);
  assert.equal(withoutClients(leads, [{ phone: '4802214310', active: false, stripe_payment_method_id: 'pm_1' }]).length, 3);
  // Signed up but no card yet: still a lead.
  assert.equal(withoutClients(leads, [{ phone: '4802214310', active: true }]).length, 3);
});

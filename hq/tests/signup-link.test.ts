// Sending a signup payment link again. Stripe is faked.
import './env';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPriorSignup, retireOpenLinks, signupSessions } from '../lib/signup-link';

const session = (over: Record<string, unknown> = {}): any => ({
  id: 'cs_1', created: 1, status: 'expired', payment_status: 'unpaid', amount_total: 5000, payment_intent: null,
  metadata: { signup: 'true', signup_amount: '50', covered_visits: '3', free_visits: '1', first_visit: '2026-12-30' },
  ...over,
});
const fakeStripe = (data: any[], expire: (id: string) => Promise<unknown> = async () => ({})): any => ({
  checkout: { sessions: { list: async () => ({ data }), expire } },
});

test('the offer comes from the newest signup link, ignoring card setup links', async () => {
  const rows = await signupSessions(
    fakeStripe([
      session({ id: 'old' }),
      session({ id: 'new', created: 5, metadata: { ...session().metadata, signup_amount: '84', covered_visits: '4' } }),
      session({ id: 'setup', created: 9, metadata: { setup_for: 'card_on_file' } }),
    ]),
    'cus_1'
  );
  assert.deepEqual(rows.map((r) => r.id), ['new', 'old']);
  assert.deepEqual(readPriorSignup(rows), {
    paid: false,
    offer: { amount: 84, covered_visits: 4, free_visits: 1, first_visit: '2026-12-30', status: 'expired' },
  });
});

test('no earlier link means no offer', () => {
  assert.deepEqual(readPriorSignup([]), { paid: false, offer: null });
});

test('a paid link blocks a new one, unless it was refunded', () => {
  const paid = (refunded: number) =>
    session({ payment_status: 'paid', status: 'complete', payment_intent: { latest_charge: { amount_refunded: refunded } } });
  assert.equal(readPriorSignup([session({ created: 9 }), paid(0)]).paid, true);
  assert.equal(readPriorSignup([paid(5000)]).paid, false);
});

test('only open links are turned off', async () => {
  const gone: string[] = [];
  const sk = fakeStripe([], async (id) => gone.push(id));
  assert.equal(await retireOpenLinks(sk, [session({ id: 'a', status: 'open' }), session({ id: 'b' })]), 1);
  assert.deepEqual(gone, ['a']);
});

test('a link paid a moment ago stops the new one', async () => {
  const sk = fakeStripe([], async () => { throw new Error('already complete'); });
  await assert.rejects(retireOpenLinks(sk, [session({ status: 'open' })]), /already complete/);
});

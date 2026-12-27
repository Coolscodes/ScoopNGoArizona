// Receipt emails, against a stand-in Resend, Stripe and Supabase. Nothing here
// touches the network or charges a card. Run with: npm test
import './env';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { chargeCustomerForWeek, sendReceiptEmail, weekFromPeriodStart } from '../lib/charge-core';
import type { Customer } from '../lib/types';

type Mail = { to: string; bcc?: string; subject: string; html: string };
let sent: Mail[] = [];
let mode: 'ok' | 'refused' | 'down' = 'ok';

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  assert.equal(String(input), 'https://api.resend.com/emails');
  if (mode === 'down') throw new Error('resend is down');
  sent.push(JSON.parse(String(init?.body)));
  return new Response('{}', { status: mode === 'ok' ? 200 : 422 });
}) as typeof fetch;

beforeEach(() => {
  sent = [];
  mode = 'ok';
});

const client = (email?: string | null) =>
  ({
    id: 'c1', first_name: 'Pat', last_name: 'Test', email,
    service_type: 'Bi-Weekly', stripe_customer_id: 'cus_test',
  }) as unknown as Customer;

const receipt = { amount: 80, period: 'January 2027', visits: 'Jan 4, Jan 13' };

test('goes to the client when there is an email', async () => {
  await sendReceiptEmail(client(' pat@example.com '), receipt);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'pat@example.com');
  assert.equal(sent[0].bcc, 'scoopngoarizona@gmail.com');
  assert.match(sent[0].subject, /^Your Scoop N Go Arizona receipt, \$80\.00$/);
  assert.match(sent[0].html, /\$80\.00/);
  assert.match(sent[0].html, /Jan 4, Jan 13/);
  assert.doesNotMatch(sent[0].html, /did not get this receipt/);
});

test('without an email the owner is told the client got nothing', async () => {
  for (const email of ['', '  ', null, undefined]) await sendReceiptEmail(client(email), receipt);
  assert.equal(sent.length, 4);
  for (const m of sent) {
    assert.equal(m.to, 'scoopngoarizona@gmail.com');
    assert.equal(m.bcc, undefined); // no second copy of the same email
    assert.match(m.subject, /^No email on file for Pat Test/);
  }
});

test('a receipt problem never turns a good charge into a failure', async () => {
  // Any Supabase query chain resolves to an id; any insert or update is accepted.
  const chain: unknown = new Proxy(() => {}, {
    get: (_t, k) =>
      k === 'then' ? (ok: (v: unknown) => void) => ok({ data: { id: 'inv1' } }) : () => chain,
  });
  const sb = { from: () => chain } as never;
  const sk = {
    customers: { retrieve: async () => ({ invoice_settings: { default_payment_method: 'pm_1' } }) },
    paymentIntents: { create: async () => ({ id: 'pi_1', status: 'succeeded' }) },
  } as never;
  const week = weekFromPeriodStart('2026-12-21');
  for (const m of ['ok', 'refused', 'down'] as const) {
    mode = m;
    const r = await chargeCustomerForWeek(sb, sk, client('pat@example.com'), week, 30);
    assert.equal(r.status, 'charged');
  }
  assert.match(sent[0].html, /Week of Dec 21 to Dec 27, 2026/);
});

test('a test receipt says so, a real one does not', async () => {
  assert.equal(await sendReceiptEmail(client('pat@example.com'), { ...receipt, test: true }), true);
  assert.equal(await sendReceiptEmail(client('pat@example.com'), receipt), true);
  assert.match(sent[0].subject, /^TEST: Your /);
  assert.match(sent[0].html, /No card was charged/);
  assert.match(sent[1].subject, /^Your /);
  assert.doesNotMatch(sent[1].html, /No card was charged/);
  mode = 'refused';
  assert.equal(await sendReceiptEmail(client('pat@example.com'), receipt), false);
});

test('tip links go to the tip page and client text cannot inject html', async () => {
  const c = { ...client('pat@example.com'), first_name: '<b>Pat</b>' } as Customer;
  await sendReceiptEmail(c, receipt);
  const { html } = sent[0];
  for (const n of [3, 5, 10]) {
    assert.ok(html.includes(`https://www.scoopngoarizona.com/tip?tech=Jett&amp;amount=${n}"`));
  }
  assert.ok(!html.includes('<b>Pat'));
  assert.doesNotMatch(html.replace(/<style>[\s\S]*?<\/style>/, ''), /[\u2013\u2014]/);
});

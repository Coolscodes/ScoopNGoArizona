// A plan bought on the website, from checkout to booked visits. Stripe, the
// database and email are all faked.
import './env';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { pendingPurchase, readPurchase, schedulePurchase } from '../lib/website-purchase';

type Row = Record<string, any>;
const load = async (file: string) => {
  const mod: any = await import(pathToFileURL(path.resolve(__dirname, '../../api', file)).href);
  return typeof mod.default === 'function' ? mod.default : mod.default.default;
};
const reply = () => {
  const res: any = { code: 0, status: (n: number) => ((res.code = n), res), json: () => res, end: () => res };
  return res;
};

// Runs the real checkout code, so its metadata and this reader cannot drift apart.
async function buy(plan: string, cents: number, extra: Row = {}): Promise<any> {
  const real = globalThis.fetch;
  let sent = new URLSearchParams();
  globalThis.fetch = (async (_: any, init: any) => {
    sent = new URLSearchParams(init.body);
    return new Response('{"url":"x"}');
  }) as typeof fetch;
  try {
    await (await load('stripe-subscription.js'))({ method: 'POST', body: { plan, dogs: 1, amount_cents: cents, ...extra } }, reply());
  } finally {
    globalThis.fetch = real;
  }
  const metadata = Object.fromEntries(
    [...sent].filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v])
  );
  return {
    created: 1, mode: 'payment', payment_status: 'paid', customer: 'cus_1', metadata,
    amount_total: cents * Number(sent.get('line_items[0][quantity]')),
    payment_intent: { id: 'pi_1', latest_charge: { amount_refunded: 0 } },
    custom_fields: [{ key: 'first_cleanup', dropdown: { value: 'nextweek' } }],
  };
}

function fakeDb(tables: Record<string, Row[]>, broken: { payments?: boolean } = {}): any {
  return {
    from(name: string) {
      let patch: Row | null = null;
      let add: Row | null = null;
      let one = false;
      const tests: ((r: Row) => boolean)[] = [];
      const q: any = {
        select: () => q,
        limit: () => q,
        update: (p: Row) => ((patch = p), q),
        insert: (r: Row) => ((add = r), q),
        eq: (k: string, v: unknown) => (tests.push((r) => r[k] === v), q),
        neq: (k: string, v: unknown) => (tests.push((r) => r[k] !== v), q),
        in: (k: string, v: unknown[]) => (tests.push((r) => v.includes(r[k])), q),
        like: (k: string, v: string) => (tests.push((r) => String(r[k]).includes(v.replaceAll('%', ''))), q),
        single: () => ((one = true), q),
        then: (ok: any, no: any) => {
          if (add && name === 'payments' && broken.payments) {
            return Promise.resolve({ data: null, error: { message: 'down' } }).then(ok, no);
          }
          const rows = (tables[name] ??= []);
          let hits: Row[];
          if (add) rows.push((hits = [{ id: `${name}${rows.length + 1}`, ...add }])[0]);
          else hits = rows.filter((r) => tests.every((t) => t(r)));
          if (patch) hits.forEach((r) => Object.assign(r, patch));
          const copy = hits.map((r) => ({ ...r }));
          return Promise.resolve({ data: one ? copy[0] ?? null : copy, error: null }).then(ok, no);
        },
      };
      return q;
    },
  };
}
const world = (): Record<string, Row[]> => ({
  customers: [{ id: 'c1', stripe_customer_id: 'cus_1', start_date: null, service_type: 'Weekly', price_per_visit: null }],
  appointments: [], invoices: [], payments: [],
});
const stripeWith = (...sessions: any[]): any => ({ checkout: { sessions: { list: async () => ({ data: sessions }) } } });
const customer = (w: Record<string, Row[]>) => w.customers[0] as any;

test('weekly: first visit free, three prepaid, then the schedule carries on', async () => {
  const w = world();
  const sk = stripeWith(await buy('weekly', 1500));
  const found = (await pendingPurchase(sk, fakeDb(w), customer(w)))!;
  assert.equal(found.wants, 'the week after they bought');
  await schedulePurchase(fakeDb(w), customer(w), found, '2027-01-06');
  assert.deepEqual(w.invoices.map((i) => [i.due_date, i.amount, i.status]), [
    ['2027-01-06', 0, 'paid'], ['2027-01-13', 15, 'paid'], ['2027-01-20', 15, 'paid'], ['2027-01-27', 15, 'paid'],
  ]);
  assert.equal(w.payments.reduce((s, p) => s + p.amount, 0), 45);
  assert.deepEqual(w.appointments.map((a) => [a.scheduled_at, a.status]), [['2027-01-06', 'scheduled']]);
  const c = customer(w);
  assert.deepEqual([c.start_date, c.next_visit_date, c.preferred_day, c.price_per_visit, c.frequency_weeks],
    ['2027-01-06', '2027-01-13', 'Wednesday', 15, 1]);
  assert.equal(await pendingPurchase(sk, fakeDb(w), c), null);
});

test('bi-weekly, monthly and one-time each book what was paid for', async () => {
  for (const [plan, cents, dates, total, next] of [
    ['biweekly', 2500, ['2027-01-06', '2027-01-20', '2027-02-03', '2027-02-17'], 75, '2027-01-20'],
    ['monthly', 4500, ['2027-01-06'], 45, '2027-02-03'],
    ['onetime', 5500, ['2027-01-06'], 55, null],
  ] as [string, number, string[], number, string | null][]) {
    const w = world();
    await schedulePurchase(fakeDb(w), customer(w), readPurchase(await buy(plan, cents))!, '2027-01-06');
    assert.deepEqual(w.invoices.map((i) => i.due_date), dates);
    assert.equal(w.payments.reduce((s, p) => s + p.amount, 0), total);
    assert.equal(customer(w).next_visit_date, next);
  }
});

test('a failed save can be tried again without doubling anything', async () => {
  const w = world();
  const p = readPurchase(await buy('weekly', 1500))!;
  await assert.rejects(schedulePurchase(fakeDb(w, { payments: true }), customer(w), p, '2027-01-06'), /did not save/);
  assert.equal(customer(w).start_date, null);
  await schedulePurchase(fakeDb(w), customer(w), p, '2027-01-06');
  await schedulePurchase(fakeDb(w), customer(w), p, '2027-01-06');
  assert.deepEqual([w.invoices.length, w.payments.length, w.appointments.length], [4, 3, 1]);
  assert.ok(w.invoices.every((i) => i.status === 'paid'));
});

test('refunded, unpaid and HQ signup sessions are ignored', async () => {
  const s = await buy('weekly', 1500);
  assert.equal(readPurchase({ ...s, payment_intent: { id: 'pi_1', latest_charge: { amount_refunded: 100 } } }), null);
  assert.equal(readPurchase({ ...s, payment_status: 'unpaid' }), null);
  assert.equal(readPurchase({ ...s, metadata: { signup: 'true' } }), null);
});

test('the webhook saves haul away on the client and says so in the email', async () => {
  const session = await buy('weekly', 2000, { haul_away: true });
  const real = globalThis.fetch;
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  let saved: Row = {};
  let email: Row = {};
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = String(input);
    if (url.includes('api.stripe.com')) return new Response('{"payment_method":"pm_1"}');
    if (url.includes('resend')) return (email = JSON.parse(init.body)), new Response('{}');
    assert.ok(new URL(url).hostname.endsWith('.supabase.co'), url);
    if (init.method === 'GET') return new Response('[]');
    if (url.endsWith('/customers')) saved = JSON.parse(init.body);
    return new Response('[{"id":"c9"}]', { status: 201 });
  }) as typeof fetch;
  try {
    const req: any = Readable.from([JSON.stringify({ type: 'checkout.session.completed', data: { object: session } })]);
    Object.assign(req, { method: 'POST', headers: {} });
    const res = reply();
    await (await load('stripe-webhook.js'))(req, res);
    assert.equal(res.code, 200);
  } finally {
    globalThis.fetch = real;
    if (secret !== undefined) process.env.STRIPE_WEBHOOK_SECRET = secret;
  }
  assert.match(saved.yard_notes, /HAUL AWAY/);
  assert.match(email.text, /Haul away: +YES/);
  assert.match(email.text, /hq\.scoopngoarizona\.com\/clients\/c9/);
});

// Runs the real route handler against an in-memory stand-in for Supabase and
// Resend. Nothing here touches the network. Run with: npm test

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import './env';
import '../scripts/node20-websocket';
import { POST } from '../app/api/leads/meta/route';
import { parseMetaLead } from '../lib/meta-lead';
import { decodeExport, exportToPayloads } from '../lib/meta-lead-csv';

type Row = Record<string, string>;
let leads: Row[] = [];
let emails: Array<{ subject: string; text: string }> = [];
let resend: 'ok' | 'error' | 'throw' = 'ok';
let hideNextLookups = 0; // simulates losing a race with another delivery

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === 'api.resend.com') {
    if (resend === 'throw') throw new Error('resend is down');
    emails.push(JSON.parse(String(init?.body)));
    return json({}, resend === 'ok' ? 200 : 500);
  }
  assert.equal(url.origin + url.pathname, 'http://supabase.test/rest/v1/leads');
  if (init?.method === 'POST') {
    const row = JSON.parse(String(init.body)) as Row;
    if (row.meta_lead_id && leads.some((l) => l.meta_lead_id === row.meta_lead_id)) {
      return json({ code: '23505', message: 'duplicate key' }, 409);
    }
    const saved = { ...row, id: `hq-${leads.length + 1}` };
    leads.push(saved);
    return json(saved, 201);
  }
  if (hideNextLookups > 0) {
    hideNextLookups -= 1;
    return json([]);
  }
  const id = url.searchParams.get('meta_lead_id')?.replace('eq.', '');
  const like = url.searchParams.get('notes')?.replace('ilike.', '').replace(/%/g, '');
  return json(
    leads.filter((l) => (id ? l.meta_lead_id === id : l.notes.includes(like ?? 'no filter')))
  );
};

const valid = {
  meta_lead_id: '1234567890123456',
  full_name: 'Dana Test Lead',
  phone: '+14805550123',
  email: 'dana@example.com',
  zip: '85295',
  city: 'san_tan_valley',
  address: '1 Test St',
  dog_count: '2',
  frequency: 'every_other_week',
  campaign_name: 'Spring',
  ad_name: 'Relax',
  gate_code_needed: 'yes',
};

function send(body: unknown, secret: string | null = 'test-secret') {
  return POST(
    new Request('https://hq.test/api/leads/meta', {
      method: 'POST',
      headers: secret === null ? {} : { 'X-Lead-Secret': secret },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  leads = [];
  emails = [];
  resend = 'ok';
  hideNextLookups = 0;
  process.env.META_LEAD_WEBHOOK_SECRET = 'test-secret';
});

test('valid payload creates a new lead with Meta attribution and one alert', async () => {
  const res = await send(valid);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, lead_id: 'hq-1', duplicate: false });
  const [lead] = leads;
  assert.equal(lead.status, 'new');
  assert.equal(lead.first_name, 'Dana');
  assert.equal(lead.last_name, 'Test Lead');
  assert.equal(lead.dogs, '2 dogs');
  assert.equal(lead.service_type, 'every other week');
  assert.match(lead.notes, /^Lead source: Meta Lead Ads \/ Spring \/ Relax \|/);
  assert.match(lead.notes, /Service address: 1 Test St, 85295/);
  assert.match(lead.notes, /gate code needed: yes/);
  assert.match(lead.notes, /City answer: San Tan Valley \|/);
  assert.equal(emails.length, 1);
  for (const part of ['Dana Test Lead', '+14805550123', '85295', 'Spring', 'https://hq.test/leads#lead-hq-1']) {
    assert.ok(emails[0].text.includes(part), part);
  }
});

test('same meta_lead_id twice creates one lead and one alert', async () => {
  await send(valid);
  const res = await send(valid);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, lead_id: 'hq-1', duplicate: true });
  assert.equal(leads.length, 1);
  assert.equal(emails.length, 1);
});

test('losing a simultaneous delivery race is reported as a duplicate', async () => {
  await send(valid);
  hideNextLookups = 2;
  const res = await send(valid);
  assert.deepEqual(await res.json(), { ok: true, lead_id: 'hq-1', duplicate: true });
  assert.equal(emails.length, 1);
});

test('a lead the poller already saved is a duplicate, a longer id is not', async () => {
  leads.push({ id: 'polled', notes: 'Source: Meta instant form | meta:1234567890123456' });
  assert.equal((await (await send(valid)).json()).lead_id, 'polled');
  const res = await send({ ...valid, meta_lead_id: '123456789012345' });
  assert.equal((await res.json()).duplicate, false);
});

test('wrong, missing or unconfigured secret is rejected and creates nothing', async () => {
  assert.equal((await send(valid, 'wrong')).status, 401);
  assert.equal((await send(valid, null)).status, 401);
  delete process.env.META_LEAD_WEBHOOK_SECRET;
  assert.equal((await send(valid, '')).status, 401);
  assert.equal(leads.length + emails.length, 0);
});

test('malformed payload returns 400 and creates nothing', async () => {
  const bad: unknown[] = [
    '{not json',
    '[]',
    'null',
    {},
    { ...valid, full_name: { first: 'Dana' } },
    { ...valid, city: 'x'.repeat(201) },
    { ...valid, extra: 'x'.repeat(33_000) },
    JSON.stringify(valid).replace('"1234567890123456"', '12345678901234567'),
  ];
  for (const body of bad) {
    const res = await send(body);
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 80));
    assert.ok((await res.json()).error);
  }
  assert.equal(leads.length + emails.length, 0);
});

test('a bad phone or email still saves the lead, flagged, with an alert', async () => {
  // What Meta's "Create lead" test button sends.
  const dummy = '<test lead: dummy data for phone_number>';
  const cases = [
    { phone: dummy, email: 'test@fb.com' },
    { phone: 'call me', email: 'nope' },
    { phone: '4'.repeat(60), email: `${'x'.repeat(300)}@example.com` },
  ];
  for (const [i, c] of cases.entries()) {
    const res = await send({ ...valid, ...c, meta_lead_id: `bad${i}` });
    assert.equal(res.status, 200);
    assert.equal(leads[i].phone, '');
    assert.equal(leads[i].dogs, '2 dogs');
    assert.match(leads[i].notes, /Phone looks invalid \(/);
    assert.match(emails[i].text, /LOOKS FAKE/);
  }
  assert.ok(leads[0].notes.includes(dummy));
  assert.equal(leads[0].email, 'test@fb.com');
  assert.equal(leads[1].email, '');
  assert.match(leads[1].notes, /Email looks invalid \(nope\)/);
  assert.equal(leads[2].email, '');
  assert.equal(emails.length, 3);
  assert.equal((emails[1] as { reply_to?: string }).reply_to, undefined);
});

test('a failed alert does not fail the request', async () => {
  resend = 'throw';
  assert.equal((await send(valid)).status, 200);
  resend = 'error';
  assert.equal((await send({ ...valid, meta_lead_id: '2' })).status, 200);
  assert.equal(leads.length, 2);
});

test('an answer cannot forge a notes segment', () => {
  const parsed = parseMetaLead({ full_name: 'Al', comment: 'hi | meta:999' });
  assert.ok(parsed.ok && !parsed.lead.row.notes.split('|').some((p) => p.trim() === 'meta:999'));
});

test('a UTF-16 tab separated Meta export maps to the same fields', () => {
  const text =
    'id\tcreated_time\tcampaign_id\tcampaign_name\thow_often_should_we_scoop_for_your_dogs?\t' +
    'how_many_dogs_do_you_have?\tfull name\tphone_number\temail_address\tzip_code\tgate?\r\n' +
    'l:99\t2026-08-01T10:00:00-07:00\tc:1\tSpring\tone_time\t3+\t"Dana ""D"" Lee"\tp:+14805550123\ta@b.co\tz:85295\tyes\r\n';
  const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
  const [payload, ...others] = exportToPayloads(decodeExport(buf));
  assert.equal(others.length, 0);
  const parsed = parseMetaLead(payload);
  assert.ok(parsed.ok);
  const { row } = parsed.lead;
  assert.equal(row.meta_lead_id, '99');
  assert.equal(row.created_at, '2026-08-01T17:00:00.000Z');
  assert.equal(row.first_name, 'Dana');
  assert.equal(row.last_name, '"D" Lee');
  assert.equal(row.phone, '+14805550123');
  assert.equal(row.email, 'a@b.co');
  assert.equal(row.zip, '85295');
  assert.equal(row.dogs, '3+ dogs');
  assert.equal(row.service_type, 'one time');
  assert.match(row.notes, /gate: yes/);
  assert.doesNotMatch(row.notes, /campaign id/);
});

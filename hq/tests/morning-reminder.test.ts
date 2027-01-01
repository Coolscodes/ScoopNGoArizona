import './env';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { goodMorningText, morningReminders, shortcutUrl } from '../lib/morning-reminder';
import { DELETE, POST } from '../app/api/route/reminders/route';

(globalThis as { WebSocket?: unknown }).WebSocket ??= class {};

const stop = (id: string, over = {}, customer = {}) => ({
  id, status: 'scheduled', flags: [] as string[],
  customer: { first_name: 'Ann', last_name: 'Lee', phone: '(480) 221-4310', ...customer }, ...over,
});

test('only people still to be visited get a text, in route order', () => {
  const { reminders, noPhone } = morningReminders([
    stop('a'),
    stop('b', { status: 'skipped' }),
    stop('c', { status: 'completed' }),
    stop('d', {}, { first_name: 'Jett', last_name: 'Test' }),
    stop('e', { flags: ['Duplicate'] }),
    stop('f', { customer: null }),
    stop('g', {}, { first_name: 'Bo', phone: '111-111-1111' }),
    stop('h', {}, { first_name: 'Cy' }),
  ]);
  assert.deepEqual(reminders.map((r) => r.id), ['a', 'h']);
  assert.deepEqual(noPhone, ['Bo Lee']);
});

test('the wording works without a name and has no dashes', () => {
  assert.match(goodMorningText('Ann'), /^Hey Ann! [^]*Thank you!$/);
  assert.match(goodMorningText(' '), /^Hey! /);
  assert.doesNotMatch(goodMorningText('Ann'), /[-\u2013\u2014]/);
});

test('the shortcut gets each person on their own', () => {
  const { reminders } = morningReminders([stop('a'), stop('b', {}, { first_name: 'Zoë & Co', phone: '6025551234' })]);
  const url = new URL(shortcutUrl(reminders));
  assert.equal(url.searchParams.get('name'), 'Route Texts');
  const { texts } = JSON.parse(url.searchParams.get('text') ?? '');
  assert.deepEqual(texts.map((t: { to: string }) => t.to), ['+14802214310', '+16025551234']);
  assert.match(texts[1].body, /Zoë & Co/);
});

type Call = { method: string; url: string; body: unknown };
let calls: Call[] = [];
let logged: unknown[] = [];
beforeEach(() => { calls = []; logged = []; });
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  const u = String(url);
  calls.push({ method: init?.method ?? 'GET', url: u, body: init?.body ? JSON.parse(String(init.body)) : null });
  const out = u.includes('/appointments') ? [{ id: 'a', customer_id: 'c1' }, { id: 'b', customer_id: 'c2' }] : logged;
  return new Response(JSON.stringify(out), { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;
const req = (method: string, body: unknown) => new Request('http://hq.test/api', { method, body: JSON.stringify(body) });
const writes = () => calls.filter((c) => c.method !== 'GET');

test('marking sent skips anyone already logged, and only writes our log', async () => {
  logged = [{ appointment_id: 'a' }];
  assert.equal((await POST(req('POST', { ids: ['a', 'b'] }))).status, 200);
  assert.deepEqual((writes()[0].body as { appointment_id: string; type: string }[]).map((r) => [r.appointment_id, r.type]), [['b', 'morning_text']]);
  assert.ok(calls.every((c) => c.url.startsWith('http://supabase.test/')));
});

test('bad requests save nothing and undo only reaches these texts', async () => {
  for (const b of [null, {}, { ids: [] }, { ids: [1] }]) assert.equal((await POST(req('POST', b))).status, 400);
  assert.equal(calls.length, 0);
  assert.equal((await DELETE(req('DELETE', { ids: ['a'] }))).status, 200);
  assert.match(writes()[0].url, /type=eq\.morning_text/);
});

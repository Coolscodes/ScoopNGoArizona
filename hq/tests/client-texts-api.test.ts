import './env';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DELETE, POST } from '../app/api/client-texts/route';
import { PATCH } from '../app/api/automations/route';

// supabase-js wants a WebSocket to exist, which Node 20 lacks. Nothing opens one.
(globalThis as { WebSocket?: unknown }).WebSocket ??= class {};

type Call = { method: string; url: string; body: Record<string, unknown> | null };
let calls: Call[] = [];
let recent: unknown[] = [];
beforeEach(() => { calls = []; recent = []; });

globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  const u = String(url);
  calls.push({ method, url: u, body: init?.body ? JSON.parse(String(init.body)) : null });
  const row = u.includes('/automations') ? { config: { active_ids: ['a'] } } : { id: 'n1' };
  const out = method === 'GET' && u.includes('/notifications') ? recent : method === 'DELETE' ? [row] : row;
  return new Response(JSON.stringify(out), { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

const req = (method: string, body: unknown) => new Request('http://hq.test/api', { method, body: JSON.stringify(body) });
const writes = () => calls.filter((c) => c.method !== 'GET');

test('sent and skip are recorded, and only in our own log', async () => {
  assert.equal((await POST(req('POST', { customer_id: 'c1', kind: 'referral', action: 'sent', message: 'hi' }))).status, 200);
  await POST(req('POST', { customer_id: 'c1', kind: 'winback', action: 'skip' }));
  assert.deepEqual(writes().map((c) => [c.body?.type, c.body?.status]), [['referral', 'sent'], ['winback', 'dismissed']]);
  assert.ok(calls.every((c) => c.url.startsWith('http://supabase.test/')));
});

test('a double tap or a bad request saves nothing', async () => {
  recent = [{ id: 'n0' }];
  assert.equal((await POST(req('POST', { customer_id: 'c1', kind: 'referral', action: 'sent' }))).status, 409);
  recent = [];
  for (const b of [null, {}, { customer_id: 'c1', kind: 'reminder', action: 'sent' }, { customer_id: 'c1', kind: 'referral', action: 'x' }]) {
    assert.equal((await POST(req('POST', b))).status, 400);
  }
  assert.equal(writes().length, 0);
});

test('undo only reaches our own kinds', async () => {
  assert.equal((await DELETE(req('DELETE', { id: 'n1' }))).status, 200);
  assert.match(decodeURIComponent(writes()[0].url), /type=in\.\(card_failed,review_request,winback,referral\)/);
});

test('settings are checked and keep what else is saved', async () => {
  assert.equal((await PATCH(req('PATCH', { key: 'money_recap', setting: '40' }))).status, 200);
  assert.deepEqual(writes()[0].body, { config: { active_ids: ['a'], ad_per_day: 40 } });
  for (const b of [{ key: 'money_recap', setting: 'lots' }, { key: 'review_request', setting: 'javascript:x' }, { key: 'week_plan', setting: '1' }]) {
    assert.equal((await PATCH(req('PATCH', b))).status, 400);
  }
  assert.equal(writes().length, 1);
});

import './env';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { PATCH } from '../app/api/leads/route';
import { todayISO } from '../lib/format';
import { addDaysISO } from '../lib/signup-plan';

// supabase-js wants a WebSocket to exist, which Node 20 lacks. Nothing opens one.
(globalThis as { WebSocket?: unknown }).WebSocket ??= class {};

let row: Record<string, unknown>;
beforeEach(() => {
  row = {
    id: 'a1', created_at: new Date().toISOString(), first_name: 'Sam', phone: '4802214310', zip: '85143',
    dogs: '2 dogs', service_type: 'weekly', notes: '', status: 'new',
    followup_step: 0, followup_at: null, followup_state: 'active', followup_on: null,
  };
});

globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
  if (init?.method === 'PATCH') Object.assign(row, JSON.parse(String(init.body)));
  return new Response(JSON.stringify(row), { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

async function send(followup: unknown) {
  const res = await PATCH(
    new Request('http://hq.test/api/leads', { method: 'PATCH', body: JSON.stringify({ id: 'a1', followup }) })
  );
  return { status: res.status, body: await res.json() };
}

test('sent moves the lead once, a double tap does not, and undo puts it back', async () => {
  const before = { ...row };
  const first = await send({ action: 'sent', kind: 'first', step: 0 });
  assert.equal(first.status, 200);
  assert.equal(row.status, 'contacted');
  assert.equal(row.followup_on, addDaysISO(todayISO(), 1));
  assert.equal((await send({ action: 'sent', kind: 'first', step: 0 })).status, 409);
  assert.equal((await send({ action: 'undo', prev: first.body.prev })).status, 200);
  assert.deepEqual(row, before);
});

test('lost, later and replied save what they say', async () => {
  await send({ action: 'replied' });
  assert.deepEqual([row.followup_state, row.followup_on], ['replied', addDaysISO(todayISO(), 3)]);
  const on = addDaysISO(todayISO(), 20);
  await send({ action: 'later', on });
  assert.deepEqual([row.followup_state, row.followup_on], ['waiting', on]);
  await send({ action: 'lost' });
  assert.equal(row.status, 'lost');
});

test('bad input changes nothing', async () => {
  const before = { ...row };
  for (const f of [null, 'x', {}, { action: 'later', on: todayISO() }, { action: 'later', on: 'soon' },
    { action: 'undo' }, { action: 'undo', prev: { status: 'converted', followup_step: 99 } }]) {
    assert.equal((await send(f)).status, 400);
  }
  assert.deepEqual(row, before);
  row.status = 'converted';
  assert.equal((await send({ action: 'lost' })).status, 409);
});

test('refuses politely until the database update has run', async () => {
  for (const k of ['followup_step', 'followup_at', 'followup_state', 'followup_on']) delete row[k];
  assert.equal((await send({ action: 'replied' })).status, 409);
});

test('link sent saves, its texts save, and undo accepts a link step', async () => {
  const sent = await send({ action: 'link' });
  assert.deepEqual([sent.status, row.followup_step, row.status], [200, 10, 'contacted']);
  const after = { ...row };
  const nudged = await send({ action: 'sent', kind: 'link', step: 10 });
  assert.deepEqual([nudged.status, row.followup_step], [200, 20]);
  assert.equal((await send({ action: 'undo', prev: nudged.body.prev })).status, 200);
  assert.deepEqual(row, after);
  assert.equal((await send({ action: 'undo', prev: { ...nudged.body.prev, followup_step: 17 } })).status, 400);
});

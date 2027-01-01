import test from 'node:test';
import assert from 'node:assert/strict';
import { checkoutResult, lookupCheckout } from '../lib/checkout-result';

const session = (mode: string, status: string, payment_status: string) =>
  ({ mode, status, payment_status }) as Parameters<typeof checkoutResult>[0];

test('only a completed, paid checkout says paid', () => {
  assert.equal(checkoutResult(session('payment', 'complete', 'paid')), 'paid');
  assert.equal(checkoutResult(session('payment', 'complete', 'unpaid')), 'unpaid');
  assert.equal(checkoutResult(session('payment', 'open', 'unpaid')), 'unpaid');
  assert.equal(checkoutResult(session('setup', 'complete', 'no_payment_required')), 'card_saved');
});

test('Stripe decides, not the type in the address', async () => {
  const open = async () => session('payment', 'open', 'unpaid');
  assert.equal(await lookupCheckout('cs_1', 'intro', open), 'unpaid');
});

test('a failed lookup never claims the payment worked', async () => {
  const fail = async () => { throw new Error('no such session'); };
  assert.equal(await lookupCheckout('cs_bad', 'intro', fail), 'unknown');
});

test('links sent before the session id still land on the right page', async () => {
  const never = async () => { throw new Error('should not be called'); };
  assert.equal(await lookupCheckout(undefined, 'intro', never), 'paid');
  assert.equal(await lookupCheckout(undefined, 'card_saved', never), 'card_saved');
  assert.equal(await lookupCheckout(undefined, undefined, never), 'unknown');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frequencyLabel, parseLeadNotes } from '../lib/lead-notes';

test('separates the human note from Meta tracking', () => {
  const p = parseLeadNotes(
    'Update 12/26: Ghosting | Lead source: Meta Lead Ads / Fall / Ad 1 | Form: v5 | City answer: Mesa | OUT OF SERVICE AREA (85041) | meta:123'
  );
  assert.deepEqual(p.notes, [{ date: '12/26', text: 'Ghosting' }]);
  assert.equal(p.city, 'Mesa');
  assert.equal(p.source, 'Facebook ad: Fall / Ad 1');
  assert.equal(p.form, 'v5');
});

test('reads website notes and keeps anything unrecognized visible', () => {
  const p = parseLeadNotes('Service address: 85298\nLead source: Direct\nGate code: 1234');
  assert.equal(p.address, '85298');
  assert.equal(p.source, 'Direct');
  assert.deepEqual(p.notes, [{ date: '', text: 'Gate code: 1234' }]);
  assert.deepEqual(parseLeadNotes(null).notes, []);
});

test('frequency labels are consistent across forms', () => {
  assert.equal(frequencyLabel('Bi-Weekly'), 'Every other week');
  assert.equal(frequencyLabel('every other week'), 'Every other week');
  assert.equal(frequencyLabel('once a week'), 'Weekly');
  assert.equal(frequencyLabel('one time cleanup'), 'One time');
  assert.equal(frequencyLabel('something else'), 'something else');
});

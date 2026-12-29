import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roughly, timeLeft, YARD_MINUTES } from '../lib/time-left';

const MIN = 60_000;
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.01, `${a} is not ${b}`);
const stops = (...status: string[]) => status.map((s, i) => ({ id: `s${i}`, status: s }));
// With no map points every drive counts as 12 minutes.
const base = { points: {}, doneAt: {}, now: 0, live: true };

test('before starting it is every drive and every yard, then the drive home', () => {
  const t = timeLeft({ ...base, stops: stops('scheduled', 'scheduled', 'skipped') })!;
  near(t.minutes, 2 * (12 + YARD_MINUTES));
  near(t.homeMinutes, t.minutes + 12);
  assert.equal(t.started, false);
});

test('it counts down between stops but never past the one he is on', () => {
  const at = (now: number) =>
    timeLeft({ ...base, stops: stops('completed', 'scheduled', 'scheduled'), doneAt: { s0: 0 }, now: now * MIN })!.minutes;
  near(at(0), 44);
  near(at(10), 34);
  near(at(300), 24); // 2 minutes for this stop, all of the next
});

test('the yard time follows his real pace, and ignores batches and breaks', () => {
  const s = stops('completed', 'completed', 'completed', 'completed', 'scheduled');
  const yard = (...m: number[]) =>
    timeLeft({ ...base, stops: s, doneAt: Object.fromEntries(m.map((x, i) => [`s${i}`, x * MIN])), now: 0 })!.yardMinutes;
  near(yard(0, 32, 64, 96), 15); // 20 minute yards pull 10 up to 15
  near(yard(0, 0.1, 0.2, 0.3), YARD_MINUTES);
  near(yard(0, 90, 180, 270), YARD_MINUTES);
});

test('nothing left means nothing to show, and another day never counts down', () => {
  assert.equal(timeLeft({ ...base, stops: stops('completed', 'skipped') }), null);
  const t = timeLeft({ ...base, stops: stops('completed', 'scheduled'), doneAt: { s0: 0 }, now: 9 * MIN, live: false })!;
  near(t.minutes, 22);
});

test('closer stops take less time', () => {
  const s = stops('scheduled');
  const to = (lat: number) => timeLeft({ ...base, stops: s, home: [33.3, -111.7], points: { s0: [lat, -111.7] } })!.minutes;
  assert.ok(to(33.31) < to(33.4));
});

test('the wording rounds to 5 minutes', () => {
  assert.deepEqual([1, 47, 60, 163].map(roughly), ['5 min', '45 min', '1 hr', '2 hr 45 min']);
});

// How long is left on today's route. Pure: no network, no database.
//
// Time left is the estimated drives plus a few minutes in each yard. The yard
// time starts as a guess and moves toward his real pace as stops get marked
// done one by one. Stops marked in a batch say nothing about pace.

import { driveSeconds, gridMeters, type Point } from './drive-estimate';

export const YARD_MINUTES = 10; // the starting guess
const GUESS_WEIGHT = 3; // the guess counts as much as this many real stops
const UNKNOWN_DRIVE = 12; // minutes, when an address is not on the map
const LAST_MINUTES = 2; // a stop running over still needs a little longer

export interface TimedStop {
  id: string;
  status: string;
}
export interface TimeLeft {
  minutes: number; // until the last stop is done
  homeMinutes: number; // until he is home
  yardMinutes: number; // what each yard is counted as
  started: boolean;
}

function drive(a: Point | undefined, b: Point | undefined): number {
  return a && b ? driveSeconds(gridMeters(a, b)) / 60 : UNKNOWN_DRIVE;
}

export function timeLeft(i: {
  stops: TimedStop[]; // in route order
  points: Record<string, Point>; // by stop id
  home?: Point;
  doneAt: Record<string, number>; // by stop id, milliseconds
  now: number;
  live: boolean; // false for any day but today
}): TimeLeft | null {
  const left = i.stops.filter((s) => s.status === 'scheduled');
  if (!left.length) return null;

  const done = i.live
    ? i.stops
        .filter((s) => s.status === 'completed' && i.doneAt[s.id] != null)
        .sort((a, b) => i.doneAt[a.id] - i.doneAt[b.id])
    : [];

  const samples: number[] = [];
  for (let k = 1; k < done.length; k++) {
    const gap = (i.doneAt[done[k].id] - i.doneAt[done[k - 1].id]) / 60_000;
    // Under 3 minutes is a batch, over an hour is a break.
    if (gap < 3 || gap > 60) continue;
    samples.push(Math.min(40, Math.max(3, gap - drive(i.points[done[k - 1].id], i.points[done[k].id]))));
  }
  const yard =
    (YARD_MINUTES * GUESS_WEIGHT + samples.reduce((t, s) => t + s, 0)) / (GUESS_WEIGHT + samples.length);

  const last = done[done.length - 1];
  let at = last ? i.points[last.id] : i.home;
  let minutes = 0;
  left.forEach((s, k) => {
    let need = drive(at, i.points[s.id]) + yard;
    // Count down the stop he is on now.
    if (k === 0 && last) need = Math.max(LAST_MINUTES, need - Math.max(0, i.now - i.doneAt[last.id]) / 60_000);
    minutes += need;
    at = i.points[s.id];
  });
  return { minutes, homeMinutes: minutes + drive(at, i.home), yardMinutes: yard, started: Boolean(last) };
}

// Rounded to 5 minutes, since it is an estimate.
export function roughly(minutes: number): string {
  const m = Math.max(5, Math.round(minutes / 5) * 5);
  const h = Math.floor(m / 60);
  return [h ? `${h} hr` : '', m % 60 ? `${m % 60} min` : ''].filter(Boolean).join(' ');
}

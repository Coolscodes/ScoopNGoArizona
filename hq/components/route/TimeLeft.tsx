'use client';

import { useEffect, useRef, useState } from 'react';
import { BUSINESS_TZ, todayISO } from '@/lib/format';
import type { Point } from '@/lib/drive-estimate';
import { roughly, timeLeft, type TimedStop } from '@/lib/time-left';

type Info = { points: Record<string, Point>; home?: Point; doneAt: Record<string, number> };

const clock = (ms: number) =>
  new Date(Math.round(ms / 300_000) * 300_000).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: BUSINESS_TZ,
  });

// Counts down as stops get done, skipped, added or moved.
export function TimeLeft({ date, stops }: { date: string; stops: TimedStop[] }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // Stops finished on this screen, timed on the spot so a weak signal is no problem.
  const [tapped, setTapped] = useState<Record<string, number>>({});
  const before = useRef<Record<string, string>>({});

  const ids = stops.map((s) => s.id).sort().join();
  useEffect(() => {
    let gone = false;
    fetch(`/api/route/time?date=${date}`)
      .then((r) => (r.ok && !r.redirected ? r.json() : null))
      .then((d: Info | null) => {
        if (!gone && d?.points) setInfo(d);
      })
      .catch(() => {}); // The rest of the page works without it.
    return () => {
      gone = true;
    };
  }, [date, ids]);

  useEffect(() => {
    const fresh = stops.filter((s) => s.status === 'completed' && before.current[s.id] === 'scheduled');
    before.current = Object.fromEntries(stops.map((s) => [s.id, s.status]));
    const t = Date.now();
    setNow(t);
    if (fresh.length) setTapped((old) => ({ ...old, ...Object.fromEntries(fresh.map((s) => [s.id, t])) }));
  }, [stops]);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);

  const live = date === todayISO();
  const t = info && timeLeft({ stops, ...info, doneAt: { ...info.doneAt, ...tapped }, now, live });
  if (!t || date < todayISO()) return null;

  const end = `done by ${clock(now + t.minutes * 60_000)}, home by ${clock(now + t.homeMinutes * 60_000)}`;
  return (
    <div className="bg-white border border-line rounded-card py-3 px-4 mb-2 flex items-baseline justify-between gap-x-3 flex-wrap">
      <div>
        <span className="text-xs text-muted block">{t.started ? 'Time left' : 'Whole route'}</span>
        <span className="font-heading font-black text-ink text-2xl">About {roughly(t.minutes)}</span>
      </div>
      <span className="text-sm text-muted">
        {t.started ? end.charAt(0).toUpperCase() + end.slice(1) : live ? `Leave now and you're ${end}` : 'Driving included'}
      </span>
    </div>
  );
}

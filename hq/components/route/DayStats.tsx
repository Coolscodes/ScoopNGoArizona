'use client';

import { useState, type ReactNode } from 'react';
import { cn } from '@/components/ui';
import { fullName, money } from '@/lib/format';
import { daySummary, methodLabel, payGroups } from '@/lib/route-day';
import type { RouteStop } from './RouteList';

type Key = 'left' | 'earned' | 'collected';

// The three boxes at the top of the Route page. Tap one to see who is behind
// the number, tap a name to jump to that stop.
export function DayStats({
  stops,
  chargeButton,
  paidElsewhere,
  onJump,
}: {
  stops: RouteStop[];
  chargeButton: (stop: RouteStop) => ReactNode;
  paidElsewhere: string[];
  onJump: (id: string) => void;
}) {
  const [open, setOpen] = useState<Key | null>(null);
  const day = daySummary(stops);
  const pay = payGroups(stops);
  const number = new Map(stops.map((s, i) => [s.id, i + 1]));
  const worth = (s: RouteStop) => s.invoice?.amount ?? s.price;

  const tiles: [Key, string, string][] = [
    ['left', 'Stops left', `${day.left} of ${day.total}`],
    ['earned', 'Earned', money(day.earned)],
    ['collected', 'Collected', money(day.collected)],
  ];

  function row(s: RouteStop, detail: string, right: ReactNode) {
    return (
      <li key={s.id} className="flex items-center gap-2 min-h-[48px] border-t border-line first:border-t-0">
        <button type="button" onClick={() => onJump(s.id)} className="flex-1 min-w-0 text-left py-1.5">
          <span className="block font-heading font-bold text-ink truncate">
            {number.get(s.id)}. {s.customer ? fullName(s.customer) : 'Unknown client'}
          </span>
          {detail && <span className="block text-xs text-muted truncate">{detail}</span>}
        </button>
        <span className="shrink-0 font-heading font-bold text-ink">{right}</span>
      </li>
    );
  }

  function group(title: string, list: RouteStop[], total: number | null, each: (s: RouteStop) => ReactNode) {
    if (!list.length) return null;
    return (
      <section className="mb-4 last:mb-0">
        <h3 className="flex justify-between text-sm text-muted font-bold mb-1">
          <span>{title} ({list.length})</span>
          {total !== null && <span>{money(total)}</span>}
        </h3>
        <ul>{list.map(each)}</ul>
      </section>
    );
  }

  const sum = (list: RouteStop[]) => list.reduce((t, s) => t + worth(s), 0);
  const left = stops.filter((s) => s.status === 'scheduled');
  const done = stops.filter((s) => s.status === 'completed');

  return (
    <div className="mb-4">
      <div className="grid grid-cols-3 gap-2 text-center">
        {tiles.map(([key, label, value]) => (
          <button
            key={key}
            type="button"
            aria-expanded={open === key}
            aria-controls="day-stats"
            onClick={() => setOpen(open === key ? null : key)}
            className={cn(
              'bg-white border rounded-card py-2.5 px-1 transition-colors active:bg-tan',
              open === key ? 'border-brand ring-1 ring-brand' : 'border-line hover:border-brand'
            )}
          >
            <span className="flex items-center justify-center gap-1 text-xs text-muted">
              {label}
              <svg
                width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden
                className={cn('transition-transform motion-reduce:transition-none', open === key && 'rotate-180')}
              >
                <path d="M2 3.5 5 6.5 8 3.5" />
              </svg>
            </span>
            <span className="block font-heading font-black text-ink text-lg">{value}</span>
          </button>
        ))}
      </div>

      <div id="day-stats">
        {open && (
          <div className="bg-white border border-line rounded-card p-4 mt-2">
            {open === 'left' &&
              (left.length
                ? group('Still to do', left, sum(left), (s) =>
                    row(s, [s.customer?.address, s.customer?.city].filter(Boolean).join(', '), money(worth(s)))
                  )
                : <p className="text-sm text-muted">Every stop is done.</p>)}

            {open === 'earned' && (
              <>
                {done.length
                  ? group('Finished', done, day.earned, (s) => row(s, '', money(worth(s))))
                  : <p className="text-sm text-muted">Nothing finished yet.</p>}
                <p className="text-sm text-muted mt-3">The whole route is worth {money(day.dayValue)}.</p>
              </>
            )}

            {open === 'collected' && (
              <>
                {!pay.paid.length && <p className="text-sm text-muted mb-4">Nobody on this route has paid yet.</p>}
                {group('Paid', pay.paid, sum(pay.paid), (s) =>
                  row(s, methodLabel(s.invoice?.method), <span className="text-brand">{money(worth(s))}</span>)
                )}
                {group('Done, not paid', pay.owes, sum(pay.owes), (s) =>
                  row(
                    s,
                    paidElsewhere.includes(s.id)
                      ? 'Marked paid another way, not recorded yet'
                      : `Owes ${money(worth(s))}${s.has_card ? '' : ', no card on file'}`,
                    chargeButton(s) ?? money(worth(s))
                  )
                )}
                {group('Not done yet, not paid', pay.waiting, sum(pay.waiting), (s) =>
                  row(s, s.has_card ? 'Card on file' : 'No card on file', money(worth(s)))
                )}
                {group('Nothing to collect today', pay.covered, null, (s) =>
                  row(s, '', <span className="text-sm text-muted">{s.bills_monthly ? 'Bills monthly' : 'Free visit'}</span>)
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

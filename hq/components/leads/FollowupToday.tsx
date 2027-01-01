'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { QuickReplies } from '@/components/leads/QuickReplies';
import { Button, Card, cn } from '@/components/ui';
import { fullName, todayISO } from '@/lib/format';
import {
  callFirst,
  reasonFor,
  todaysList,
  tracksFollowup,
  type FollowupPatch,
  type Suggestion,
} from '@/lib/lead-followup';
import { telLink } from '@/lib/lead-reply';
import { addDaysISO } from '@/lib/signup-plan';
import type { Lead } from '@/lib/types';

const LINK =
  'inline-flex items-center justify-center rounded-[7px] font-heading font-bold text-[0.82rem] px-4 py-2.5 ' +
  'transition-colors touch-manipulation focus-visible:outline focus-visible:outline-2 ' +
  'focus-visible:outline-offset-2 focus-visible:outline-brand-dark';

type Body = Record<string, unknown>;

export function FollowupToday({ leads }: { leads: Lead[] }) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [undo, setUndo] = useState<{ id: string; label: string; prev: FollowupPatch; tel?: string } | null>(null);

  if (!leads.some(tracksFollowup)) return null;
  const today = todayISO();
  const list = todaysList(leads, today);

  async function save(id: string, body: Body, label?: string, tel?: string) {
    setBusyId(id);
    setError('');
    try {
      const res = await fetch('/api/leads', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, followup: body }),
      });
      const data = (await res.json()) as { error?: string; prev?: FollowupPatch };
      if (!res.ok) throw new Error(data.error);
      setUndo(label && data.prev ? { id, label, prev: data.prev, tel } : null);
    } catch (err) {
      setError((err as Error).message || 'Could not save that. Try again.');
    }
    setBusyId(null);
    router.refresh();
  }

  return (
    <section aria-labelledby="followup-title" className="mb-8">
      <h2 id="followup-title" className="font-heading text-[1.05rem] font-extrabold text-ink mb-3">
        Follow up today
        {list.length > 0 && <span className="ml-2 font-body font-normal text-muted">{list.length}</span>}
      </h2>

      <div aria-live="polite">
        {undo && (
          <p className="text-sm text-ink mb-3">
            {undo.label}{' '}
            {undo.tel && (
              <a href={undo.tel} className="font-bold text-brand underline px-1 py-1">
                Call
              </a>
            )}
            <button
              type="button"
              disabled={busyId !== null}
              onClick={() => save(undo.id, { action: 'undo', prev: undo.prev })}
              className="font-bold text-brand underline px-1 py-1"
            >
              Undo
            </button>
          </p>
        )}
        {error && <p className="text-sm text-danger mb-3">{error}</p>}
      </div>

      <Card>
        {list.length === 0 ? (
          <p className="px-4 sm:px-5 py-5 text-sm text-muted">Nobody left to text today.</p>
        ) : (
          <ul>
            {list.map((s) => (
              <FollowupRow
                key={`${s.lead.id}-${s.next.kind}-${s.next.step}`}
                item={s}
                today={today}
                busy={busyId === s.lead.id}
                onSave={(body, label, tel) => save(s.lead.id, body, label, tel)}
              />
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}

function FollowupRow({
  item,
  today,
  busy,
  onSave,
}: {
  item: Suggestion;
  today: string;
  busy: boolean;
  onSave: (body: Body, label: string, tel?: string) => void;
}) {
  const [opened, setOpened] = useState(false);
  const [picking, setPicking] = useState(false);
  const [date, setDate] = useState('');
  const { lead, next, text, href, via } = item;
  const name = fullName(lead) || 'Unnamed';
  const first = lead.first_name || 'This lead';
  const tel = telLink(lead.phone);
  const call = tel && callFirst(next);
  const dateId = `later-${lead.id}`;

  return (
    <li className="border-t border-line first:border-t-0 px-4 sm:px-5 py-4">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-heading font-bold text-ink">{name}</span>
        <span className="text-sm text-muted">{reasonFor(item, today)}</span>
      </div>
      <p className="text-[0.95rem] text-ink mt-1.5 max-w-2xl break-words whitespace-pre-line">{text}</p>

      <div className="flex flex-wrap items-center gap-2 mt-3">
        {call && (
          <a href={tel} className={cn(LINK, 'bg-brand text-white hover:bg-brand-dark')}>
            Call {first}
          </a>
        )}
        {opened ? (
          <>
            <Button
              variant="primary"
              disabled={busy}
              onClick={() =>
                next.kind === 'first' && tel
                  ? onSave(
                      { action: 'sent', kind: next.kind, step: next.step },
                      `Marked ${first} as sent. If they don't answer in 5 minutes, call them.`,
                      tel
                    )
                  : onSave({ action: 'sent', kind: next.kind, step: next.step }, `Marked ${first} as sent.`)
              }
            >
              {busy ? 'Saving…' : 'I sent it'}
            </Button>
            <a href={href} className={cn(LINK, 'border border-line text-ink hover:border-brand hover:text-brand')}>
              Open again
            </a>
          </>
        ) : (
          <a
            href={href}
            onClick={() => setOpened(true)}
            className={cn(
              LINK,
              call
                ? 'border border-line text-ink hover:border-brand hover:text-brand'
                : 'bg-brand text-white hover:bg-brand-dark'
            )}
          >
            {via === 'text' ? 'Text' : 'Email'} {first}
          </a>
        )}
        {tel && !call && (
          <a href={tel} className={cn(LINK, 'border border-line text-ink hover:border-brand hover:text-brand')}>
            Call
          </a>
        )}
        <span className="flex flex-wrap -ml-2.5 sm:ml-auto">
          <Button
            variant="ghost" className="!px-2.5"
            disabled={busy}
            onClick={() => onSave({ action: 'replied' }, `Paused ${first} for 3 days.`)}
          >
            Replied
          </Button>
          {next.kind !== 'link' && (
          <Button
            variant="ghost" className="!px-2.5"
            disabled={busy}
            onClick={() => onSave({ action: 'link' }, `Marked the signup link as sent to ${first}.`)}
          >
            Link sent
          </Button>
          )}
          <Button variant="ghost" className="!px-2.5" disabled={busy} aria-expanded={picking} onClick={() => setPicking((p) => !p)}>
            Not now
          </Button>
          <Button
            variant="ghost" className="!px-2.5"
            disabled={busy}
            onClick={() => onSave({ action: 'lost' }, `Marked ${first} as lost.`)}
          >
            Lost
          </Button>
        </span>
      </div>

      <QuickReplies lead={lead} />

      {picking && (
        <div className="flex flex-wrap items-end gap-2 mt-3">
          <label htmlFor={dateId} className="text-sm text-muted">
            Check back on
            <input
              id={dateId}
              type="date"
              value={date}
              min={addDaysISO(today, 1)}
              max={addDaysISO(today, 366)}
              onChange={(e) => setDate(e.target.value)}
              className="block mt-1 px-3 py-2 border-2 border-line rounded-lg text-base text-ink bg-white outline-none focus:border-brand"
            />
          </label>
          <Button
            variant="primary"
            disabled={busy || !date}
            onClick={() => onSave({ action: 'later', on: date }, `I'll remind you about ${first} then.`)}
          >
            Save
          </Button>
        </div>
      )}
    </li>
  );
}

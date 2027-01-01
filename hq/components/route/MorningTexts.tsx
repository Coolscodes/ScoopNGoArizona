'use client';

// Good morning texts for today's route. HQ only opens Messages or the iPhone
// Shortcut. Every text goes out from Jett's own phone, to one person at a time.

import { useState } from 'react';
import { Button, Card, cn } from '@/components/ui';
import { SHORTCUT_NAME, shortcutUrl, type Reminder } from '@/lib/morning-reminder';

const LINK =
  'inline-flex items-center justify-center min-h-[48px] rounded-[7px] font-heading font-bold text-[0.9rem] px-4 ' +
  'transition-colors touch-manipulation focus-visible:outline focus-visible:outline-2 ' +
  'focus-visible:outline-offset-2 focus-visible:outline-brand-dark';
const SOLID = 'bg-brand text-white hover:bg-brand-dark';
const LINED = 'border-2 border-line text-ink hover:border-brand hover:text-brand';

export function MorningTexts({
  reminders,
  noPhone,
  initialSent,
}: {
  reminders: Reminder[];
  noPhone: string[];
  initialSent: string[];
}) {
  const [sent, setSent] = useState<string[]>(initialSent);
  const [openedId, setOpenedId] = useState<string | null>(null);
  const [ranAll, setRanAll] = useState<string[] | null>(null); // ids handed to the Shortcut
  const [error, setError] = useState('');

  const left = reminders.filter((r) => !sent.includes(r.id));
  const opened = left.find((r) => r.id === openedId) ?? null;
  const next = left.find((r) => r.id !== openedId) ?? null;

  // Shows right away and puts it back if the save fails. keepalive lets the save
  // finish while the phone switches over to Messages.
  async function save(method: 'POST' | 'DELETE', ids: string[]) {
    const mark = (on: boolean) =>
      setSent((prev) => [...prev.filter((id) => !ids.includes(id)), ...(on ? ids : [])]);
    setError('');
    mark(method === 'POST');
    try {
      const res = await fetch('/api/route/reminders', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
        keepalive: true,
      });
      // A lapsed login redirects to the login page, which answers 200.
      if (!res.ok || res.redirected) throw new Error();
    } catch {
      mark(method !== 'POST');
      setError('Could not save who was texted. Check the list below before texting anyone again.');
    }
  }

  function openNext(r: Reminder) {
    if (opened) void save('POST', [opened.id]);
    setOpenedId(r.id);
  }

  if (reminders.length === 0 && noPhone.length === 0) return null;

  return (
    <section id="morning-texts" aria-labelledby="morning-texts-title" className="mb-5 scroll-mt-4">
      <Card className="p-4 sm:p-5">
        <h2 id="morning-texts-title" className="font-heading font-bold text-ink text-lg">Good morning texts</h2>
        <p className="text-sm text-muted mt-0.5" aria-live="polite">
          {left.length === 0
            ? 'Everyone on the route has been texted.'
            : `${left.length} of ${reminders.length} still to text`}
        </p>
        {noPhone.length > 0 && (
          <p className="text-sm text-danger mt-1">No working phone number: {noPhone.join(', ')}</p>
        )}
        {error && <p role="alert" className="text-sm text-danger mt-2">{error}</p>}

        {left.length > 0 && ranAll ? (
          <div className="mt-3">
            <p className="text-[0.95rem] text-ink mb-2">Did all {ranAll.length} texts go out?</p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                className="min-h-[48px]"
                onClick={() => {
                  void save('POST', ranAll);
                  setRanAll(null);
                }}
              >
                Yes, mark them sent
              </Button>
              <Button className="min-h-[48px]" onClick={() => setRanAll(null)}>No, go back</Button>
            </div>
          </div>
        ) : left.length > 0 && (
          <>
            <p className="text-[0.95rem] text-ink mt-3 max-w-2xl whitespace-pre-line">{(opened ?? left[0]).text}</p>
            <div className="flex flex-wrap gap-2 mt-3">
              {opened && !next && (
                <Button variant="primary" className="min-h-[48px]" onClick={() => void save('POST', [opened.id])}>
                  I sent {opened.first}&apos;s
                </Button>
              )}
              {next && (
                <a href={next.href} onClick={() => openNext(next)} className={cn(LINK, opened ? SOLID : LINED)}>
                  {opened ? `Sent, now text ${next.first}` : `Text ${next.first} first`}
                </a>
              )}
              {opened ? (
                <a href={opened.href} className={cn(LINK, LINED)}>Open {opened.first}&apos;s again</a>
              ) : (
                <a href={shortcutUrl(left)} onClick={() => setRanAll(left.map((r) => r.id))} className={cn(LINK, SOLID, 'order-first')}>
                  Text all {left.length} at once
                </a>
              )}
            </div>
          </>
        )}

        <details className="mt-3">
          <summary className="text-sm text-muted cursor-pointer py-2">See everyone</summary>
          <ul>
            {reminders.map((r) => {
              const done = sent.includes(r.id);
              return (
                <li key={r.id} className="flex items-center gap-3 border-t border-line py-1">
                  <span className="flex-1 min-w-0 truncate text-ink">{r.name}</span>
                  {done && <span className="text-sm text-brand font-heading font-bold">Sent</span>}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="min-h-[44px]"
                    aria-label={`${done ? 'Undo' : 'Mark sent'}, ${r.name}`}
                    onClick={() => void save(done ? 'DELETE' : 'POST', [r.id])}
                  >
                    {done ? 'Undo' : 'Mark sent'}
                  </Button>
                </li>
              );
            })}
          </ul>
        </details>

        <details>
          <summary className="text-sm text-muted cursor-pointer py-2">Set up “all at once” on your iPhone</summary>
          <p className="text-sm text-ink">
            You do this one time. In the Shortcuts app, make a new shortcut named exactly <strong>{SHORTCUT_NAME}</strong> and add these actions in order:
          </p>
          <ol className="list-decimal pl-5 mt-2 text-sm text-ink space-y-1.5">
            <li><strong>Get Dictionary from Input</strong>. Set the input to Shortcut Input.</li>
            <li><strong>Get Dictionary Value</strong>. Get the value for <strong>texts</strong> in Dictionary.</li>
            <li><strong>Repeat with Each</strong>. Use the Dictionary Value from step 2. Steps 4 to 7 go inside the repeat.</li>
            <li><strong>Get Dictionary Value</strong>. Get the value for <strong>to</strong> in Repeat Item.</li>
            <li><strong>Set Variable</strong>. Name it <strong>Phone</strong>.</li>
            <li><strong>Get Dictionary Value</strong>. Get the value for <strong>body</strong> in Repeat Item.</li>
            <li><strong>Send Message</strong>. Send the Dictionary Value from step 6 to <strong>Phone</strong>, and turn off Show When Run.</li>
          </ol>
          <p className="text-sm text-muted mt-2">
            The first time, your iPhone may ask for permission to send. Choose Always Allow.
          </p>
        </details>
      </Card>
    </section>
  );
}

'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, cn } from '@/components/ui';
import type { ClientText } from '@/lib/client-texts';

const LINK =
  'inline-flex items-center justify-center rounded-[7px] font-heading font-bold text-[0.82rem] px-4 py-2.5 ' +
  'transition-colors touch-manipulation focus-visible:outline focus-visible:outline-2 ' +
  'focus-visible:outline-offset-2 focus-visible:outline-brand-dark';

// Drafted texts for clients. HQ only opens Messages; Jett presses send there.
export function ClientTexts({ items }: { items: ClientText[] }) {
  const router = useRouter();
  const [opened, setOpened] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [undo, setUndo] = useState<{ id: string; label: string } | null>(null);
  if (items.length === 0 && !undo) return null;

  async function call(method: 'POST' | 'DELETE', key: string, body: unknown, label?: string) {
    setBusy(key);
    setError('');
    try {
      const res = await fetch('/api/client-texts', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { id?: string; error?: string };
      if (!res.ok) throw new Error(data.error);
      setUndo(label && data.id ? { id: data.id, label } : null);
      setOpened(null);
    } catch (err) {
      setError((err as Error).message || 'Could not save that. Try again.');
    }
    setBusy(null);
    router.refresh();
  }

  return (
    <section aria-labelledby="client-texts-title" className="mb-6">
      <h2
        id="client-texts-title"
        className="font-heading text-[0.8rem] font-bold text-muted uppercase tracking-wider mb-2"
      >
        Clients to text
      </h2>
      <div aria-live="polite">
        {undo && (
          <p className="text-sm text-ink mb-3">
            {undo.label}{' '}
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => call('DELETE', undo.id, { id: undo.id })}
              className="font-bold text-brand underline px-1 py-1"
            >
              Undo
            </button>
          </p>
        )}
        {error && <p className="text-sm text-danger mb-3">{error}</p>}
      </div>
      {items.length > 0 && (
        <Card>
          <ul>
            {items.map((t) => {
              const key = `${t.id}-${t.kind}`;
              const save = (action: 'sent' | 'skip', label: string) =>
                call('POST', key, { customer_id: t.id, kind: t.kind, action, message: t.text }, label);
              return (
                <li key={key} className="border-t border-line first:border-t-0 px-4 sm:px-5 py-4">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-heading font-bold text-ink">{t.name}</span>
                    <span className="text-sm text-muted">{t.reason}</span>
                  </div>
                  <p className="text-[0.95rem] text-ink mt-1.5 max-w-2xl break-words">{t.text}</p>
                  <div className="flex flex-wrap items-center gap-2 mt-3">
                    {opened === key ? (
                      <>
                        <Button
                          variant="primary"
                          disabled={busy === key}
                          onClick={() => save('sent', `Marked ${t.first} as sent.`)}
                        >
                          {busy === key ? 'Saving…' : 'I sent it'}
                        </Button>
                        <a href={t.href} className={cn(LINK, 'border border-line text-ink hover:border-brand hover:text-brand')}>
                          Open again
                        </a>
                      </>
                    ) : (
                      <a
                        href={t.href}
                        onClick={() => setOpened(key)}
                        className={cn(LINK, 'bg-brand text-white hover:bg-brand-dark')}
                      >
                        Text {t.first}
                      </a>
                    )}
                    <Button variant="ghost" disabled={busy === key} onClick={() => save('skip', `Skipped ${t.first}.`)}>
                      Skip
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </section>
  );
}

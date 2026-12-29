'use client';

// "Optimize route": asks for the quickest order, shows it next to the current
// one, and only changes the day when he taps Use this order.

import { useState } from 'react';
import { Button, FormField, Input, Modal } from '@/components/ui';
import type { RoutePlan } from '@/app/api/route/optimize/route';

type View =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'home'; first: boolean }
  | { kind: 'plan'; plan: RoutePlan };

function drive(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} hr` : '', m || !h ? `${m} min` : ''].filter(Boolean).join(' ');
}

export function OptimizeRoute({
  date,
  stops,
  onApply,
}: {
  date: string;
  stops: { id: string; name: string }[]; // unfinished stops, in their current order
  onApply: (ids: string[]) => Promise<boolean>;
}) {
  const [view, setView] = useState<View | null>(null);
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [homeError, setHomeError] = useState('');

  async function run() {
    setView({ kind: 'loading' });
    try {
      const res = await fetch('/api/route/optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, ids: stops.map((s) => s.id) }),
      });
      if (res.redirected) throw new Error('You were signed out. Refresh the page and sign in.');
      const data = (await res.json()) as RoutePlan & { error?: string; code?: string };
      if (data.code === 'no_home') return setView({ kind: 'home', first: true });
      if (!res.ok) throw new Error(data.error);
      setView({ kind: 'plan', plan: data });
    } catch (err) {
      const message = err instanceof Error && !(err instanceof TypeError || err instanceof SyntaxError) ? err.message : '';
      setView({ kind: 'error', message: message || 'Could not optimize the route. Check your signal and try again.' });
    }
  }

  async function editHome() {
    setHomeError('');
    setView({ kind: 'home', first: false });
    const res = await fetch('/api/route/home').catch(() => null);
    const data = (await res?.json().catch(() => null)) as { address?: string | null } | null;
    if (data?.address) setAddress((typed) => typed || data.address || '');
  }

  async function saveHome(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setHomeError('');
    try {
      const res = await fetch('/api/route/home', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!data.ok) return setHomeError(data.error || 'Could not save the address');
      await run();
    } catch {
      setHomeError('Could not save the address. Check your signal and try again.');
    } finally {
      setBusy(false);
    }
  }

  const names = new Map(stops.map((s) => [s.id, s.name]));
  const plan = view?.kind === 'plan' ? view.plan : null;
  const same = plan ? plan.order.every((id, i) => id === stops[i]?.id) : false;

  return (
    <>
      <Button variant="primary" size="sm" className="min-h-[40px]" onClick={run}>
        Optimize route
      </Button>
      <Modal
        open={Boolean(view)}
        onClose={() => !busy && setView(null)}
        title={view?.kind === 'home' ? 'Where do you start and end?' : 'Optimize route'}
      >
        {view?.kind === 'loading' && <p role="status">Finding the best order…</p>}

        {view?.kind === 'error' && (
          <>
            <p role="alert">{view.message}</p>
            <div className="flex gap-2 mt-5">
              <Button variant="primary" onClick={run}>Try again</Button>
              <Button onClick={editHome}>Change start address</Button>
            </div>
          </>
        )}

        {view?.kind === 'home' && (
          <form onSubmit={saveHome}>
            <FormField label="Your address" hint="Saved privately in HQ. Include the city and ZIP.">
              <Input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                autoComplete="street-address"
                placeholder="123 E Main St, Gilbert, AZ 85234"
                required
              />
            </FormField>
            {homeError && <p role="alert" className="text-sm text-danger mb-3">{homeError}</p>}
            <div className="flex gap-2">
              <Button type="submit" variant="primary" disabled={busy || !address.trim()}>
                {busy ? 'Saving…' : 'Save and optimize'}
              </Button>
              <Button type="button" disabled={busy} onClick={() => setView(null)}>Cancel</Button>
            </div>
          </form>
        )}

        {plan && (
          <>
            {same ? (
              <p className="font-heading font-black text-xl">Your order is already the quickest</p>
            ) : (
              <p className="font-heading font-black text-xl">
                About {drive(plan.after.minutes)} of driving
                <span className="block text-sm font-body font-normal text-muted mt-1">
                  Your current order is about {drive(plan.before.minutes)}. Miles go from {plan.before.miles} to {plan.after.miles}.
                </span>
              </p>
            )}
            {same && <p className="text-sm text-muted mt-1">About {drive(plan.after.minutes)} of driving, {plan.after.miles} miles.</p>}
            <p className="text-sm text-muted mt-3">
              Starts {plan.start ? `at ${plan.start}, your last finished stop` : 'at home'}
            </p>
            <ol className="my-2 max-h-[38vh] overflow-y-auto border-y border-line divide-y divide-line">
              {plan.order.map((id, i) => (
                <li key={id} className="flex gap-3 py-2 text-sm">
                  <span className="w-5 text-right text-muted">{i + 1}</span>
                  <span className="font-semibold min-w-0 break-words">{names.get(id) ?? 'Unknown client'}</span>
                </li>
              ))}
            </ol>
            <p className="text-sm text-muted">Ends at home. Times are estimates, without live traffic. &ldquo;Done by&rdquo; flags are kept, counting on a 9am start.</p>
            {plan.unplaced.length > 0 && (
              <p className="text-sm mt-2 text-warn">
                Left at the end because the address could not be found: {plan.unplaced.join(', ')}.
              </p>
            )}
            {plan.far.length > 0 && (
              <p className="text-sm mt-2 text-warn">
                Far from every other stop, so check the address: {plan.far.join(', ')}.
              </p>
            )}
            <div className="flex flex-wrap gap-2 mt-4">
              {same ? (
                <Button variant="primary" onClick={() => setView(null)}>Got it</Button>
              ) : (
                <>
                  <Button
                    variant="primary"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      const ok = await onApply(plan.order);
                      setBusy(false);
                      if (ok) setView(null);
                    }}
                  >
                    {busy ? 'Saving…' : 'Use this order'}
                  </Button>
                  <Button disabled={busy} onClick={() => setView(null)}>Keep mine</Button>
                </>
              )}
              <Button variant="ghost" disabled={busy} onClick={editHome}>Change start address</Button>
            </div>
          </>
        )}
      </Modal>
    </>
  );
}

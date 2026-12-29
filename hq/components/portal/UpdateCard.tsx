'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';

export function UpdateCard({ customerId, token }: { customerId: string; token: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function start() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/stripe/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer_id: customerId, token }),
      });
      const data = (await res.json()) as { url?: string };
      if (!res.ok || !data.url) throw new Error();
      window.location.href = data.url;
    } catch {
      setError('That did not open. Try again, or reply to our text.');
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="primary" onClick={start} disabled={busy} className="w-full">
        {busy ? 'Opening…' : 'Add a new card'}
      </Button>
      {error && <p role="alert" className="text-sm text-danger mt-3">{error}</p>}
    </>
  );
}

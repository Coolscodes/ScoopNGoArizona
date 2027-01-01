'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';

export function StartButton({ token, label }: { token: string; label: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function start() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/signup/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      if (res.status === 409) return window.location.reload(); // paid since this page opened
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
        {busy ? 'Opening…' : label}
      </Button>
      {error && <p role="alert" className="text-sm text-danger mt-3">{error}</p>}
    </>
  );
}

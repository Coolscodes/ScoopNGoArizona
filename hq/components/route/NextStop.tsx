'use client';

// The stop he is driving to or standing in. Everything needed at the gate, with
// thumb-sized buttons. Rendered with key={stop.id}, so the photo resets per stop.

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/components/ui';
import { fullName, money } from '@/lib/format';
import { callUrl, navigateUrl, onMyWayText, payState, settledLabel, textUrl } from '@/lib/route-day';
import type { RouteStop } from './RouteList';

const LINK =
  'flex items-center justify-center min-h-[48px] rounded-[8px] border border-white/25 font-heading font-bold text-sm text-white hover:bg-white/10 touch-manipulation';

function Action({ href, label, external }: { href: string | null; label: string; external?: boolean }) {
  if (!href) {
    return <span className={cn(LINK, 'opacity-40')} aria-disabled="true">{label}</span>;
  }
  return (
    <a href={href} className={LINK} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}>
      {label}
    </a>
  );
}

export function NextStop({
  stop,
  number,
  busy,
  onDone,
  onSkip,
}: {
  stop: RouteStop;
  number: number;
  busy: boolean;
  onDone: (opts: { photo: File | null; noCharge?: boolean }) => void;
  onSkip: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!photo) return setPreview(null);
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const c = stop.customer;
  const pay = payState(stop);
  const auto = stop.auto_charge && pay.kind === 'chargeable';
  const nav = navigateUrl(c);
  const address = [c?.address, c?.city, c?.zip].filter(Boolean).join(', ');
  const payLabel =
    pay.kind === 'paid' ? settledLabel(stop)
    : pay.kind === 'monthly' ? 'Bills monthly'
    : pay.kind === 'no_price' ? 'No price set'
    : pay.kind === 'no_card' ? `${money(pay.amount)}, no card`
    : money(pay.amount);

  return (
    <section aria-label="Next stop" className="bg-brand-dark text-white rounded-card p-4 sm:p-5 mb-4">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-heading font-bold text-[#8ecb35]">Next stop, number {number}</span>
        <span className="text-sm text-white/75">{payLabel}</span>
      </div>

      <h2 className="font-heading font-black text-2xl leading-tight mt-1 break-words">
        {c ? fullName(c) : 'Unknown customer'}
      </h2>
      <p className="text-white/80 mt-0.5">{address || 'No address on file'}</p>

      {stop.flags.length > 0 && (
        <ul className="flex flex-wrap gap-1.5 mt-3">
          {stop.flags.map((f) => (
            <li key={f} className="bg-[#ffd54f] text-ink text-xs font-heading font-bold px-2.5 py-1 rounded-full">{f}</li>
          ))}
        </ul>
      )}

      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[0.95rem]">
        <dt className="text-white/60">Dogs</dt>
        <dd>{stop.dog_count || 'None listed'}</dd>
        {c?.gate_code && (<><dt className="text-white/60">Gate</dt><dd className="font-bold">{c.gate_code}</dd></>)}
        {c?.yard_notes && (<><dt className="text-white/60">Notes</dt><dd className="whitespace-pre-line break-words">{c.yard_notes}</dd></>)}
        {stop.notes && (<><dt className="text-white/60">Today</dt><dd className="whitespace-pre-line break-words">{stop.notes}</dd></>)}
      </dl>

      {nav ? (
        <a
          href={nav}
          target="_blank"
          rel="noreferrer"
          className="mt-4 flex items-center justify-center min-h-[54px] rounded-[8px] bg-white text-ink font-heading font-black text-base touch-manipulation"
        >
          Navigate
        </a>
      ) : (
        <p className="mt-4 text-sm text-[#ffd54f]">Add an address on their client page to navigate.</p>
      )}
      <div className="grid grid-cols-2 gap-2 mt-2">
        <Action href={callUrl(c?.phone)} label="Call" />
        <Action href={textUrl(c?.phone, onMyWayText(c?.first_name))} label="Text on my way" />
      </div>

      <div className="mt-4 pt-4 border-t border-white/15">
        {preview && (
          <div className="flex items-center gap-3 mb-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview} alt="Gate photo" className="w-16 h-16 rounded-[8px] object-cover" />
            <span className="text-sm text-white/80 flex-1">Photo saves when you tap Done.</span>
            <button type="button" className="text-sm underline p-2" disabled={busy} onClick={() => setPhoto(null)}>Remove</button>
          </div>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          aria-label="Gate photo"
          onChange={(e) => {
            setPhoto(e.target.files?.[0] ?? null);
            e.target.value = '';
          }}
        />
        <button type="button" className={cn(LINK, 'w-full')} disabled={busy} onClick={() => fileRef.current?.click()}>
          {photo ? 'Retake gate photo' : 'Take gate photo'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onDone({ photo })}
          className="mt-2 w-full min-h-[58px] rounded-[8px] bg-[#8ecb35] text-ink font-heading font-black text-lg disabled:opacity-60 touch-manipulation"
        >
          {busy ? 'Saving…' : auto ? `Done, charge ${money(pay.amount)}` : 'Done'}
        </button>
        <div className="flex justify-center gap-6 mt-1">
          {auto && (
            <button type="button" className="text-sm text-white/75 underline min-h-[44px]" disabled={busy} onClick={() => onDone({ photo, noCharge: true })}>
              Done, no charge
            </button>
          )}
          <button type="button" className="text-sm text-white/75 underline min-h-[44px]" disabled={busy} onClick={onSkip}>
            Skip this stop
          </button>
        </div>
      </div>
    </section>
  );
}

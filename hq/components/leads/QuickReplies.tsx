'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui';
import { todayISO } from '@/lib/format';
import { smsLink } from '@/lib/lead-reply';
import { quickReplies } from '@/lib/lead-texts';
import type { Lead } from '@/lib/types';

// Answers for what leads usually say back. Each opens Messages with the text
// written. Nothing is sent or saved from here.
export function QuickReplies({ lead }: { lead: Lead }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!smsLink(lead.phone, 'x')) return null;
  return (
    <div className="mt-2">
      <Button variant="ghost" className="-ml-4" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        {open ? 'Hide quick replies' : 'Quick replies'}
      </Button>
      {open && (
        <ul id={id} className="max-w-2xl border-t border-line mt-1">
          {quickReplies(lead, todayISO()).map((r) => (
            <li key={r.label} className="border-b border-line py-3">
              <div className="flex items-center justify-between gap-3">
                <span className="font-heading font-bold text-sm text-ink">{r.label}</span>
                <a
                  href={smsLink(lead.phone, r.text)}
                  aria-label={`Text: ${r.label}`}
                  className="inline-flex items-center rounded-[7px] border border-line px-4 py-2 font-heading font-bold text-[0.78rem] text-ink hover:border-brand hover:text-brand touch-manipulation focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-dark"
                >
                  Text
                </a>
              </div>
              <p className="text-sm text-muted mt-1 whitespace-pre-line break-words">{r.text}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

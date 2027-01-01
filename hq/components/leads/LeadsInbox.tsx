'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { QuickReplies } from '@/components/leads/QuickReplies';
import { Button, Card, EmptyState, Input, cn } from '@/components/ui';
import { phone as fmtPhone, fullName, shortDate, todayISO } from '@/lib/format';
import { nextText, suggest, tracksFollowup } from '@/lib/lead-followup';
import { frequencyLabel, parseLeadNotes } from '@/lib/lead-notes';
import { dogPhrase, smsLink, telLink } from '@/lib/lead-reply';
import { dayLabel } from '@/lib/signup-plan';
import { isOutOfArea } from '@/lib/service-area';
import type { Lead, LeadStatus } from '@/lib/types';

type FilterKey = LeadStatus | 'all';

const STATUS_OPTIONS: LeadStatus[] = ['new', 'contacted', 'converted', 'lost'];
const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'new', label: 'New' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'converted', label: 'Converted' },
  { key: 'lost', label: 'Lost' },
];

// Opens Messages from Jett's own number, with the next suggested text filled in
// when this lead has one coming.
function textLink(l: Lead): string {
  return smsLink(l.phone, suggest(l, todayISO())?.text ?? '');
}

// Where this lead stands, or null when there is nothing coming.
function followupLabel(l: Lead): string | null {
  if (!tracksFollowup(l)) return null;
  const today = todayISO();
  const next = nextText(l, today);
  if (!next) return null;
  if (next.kind === 'link') return 'Link sent, not paid';
  if (next.dueOn <= today) return 'Text due';
  if (next.kind === 'waiting') return `Back ${dayLabel(next.dueOn)}`;
  if (next.kind === 'quiet') return 'Replied';
  return `Next ${dayLabel(next.dueOn)}`;
}

const FOCUS =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-dark';

const TEXT_LINK_CLASS =
  'inline-flex items-center justify-center rounded-[7px] font-heading font-bold text-[0.78rem] ' +
  'px-4 py-2 border border-line bg-white text-ink hover:border-brand hover:text-brand ' +
  'transition-colors touch-manipulation ' +
  FOCUS;

const STATUS_STYLE: Record<LeadStatus, string> = {
  new: 'bg-[#e3f2fd] text-[#0d4f94]',
  contacted: 'bg-[#fff3d6] text-[#7a4a00]',
  converted: 'bg-brand-light text-brand',
  lost: 'bg-[#f0f0ee] text-muted',
};

// Meta sends "+14805551234", the website sends ten bare digits.
function displayPhone(raw?: string | null): string {
  return fmtPhone((raw ?? '').replace(/^\+?1(?=\d{10}$)/, ''));
}

function ageLabel(createdAt: string): string {
  const days = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 86_400_000));
  return days === 0 ? 'Today' : `${days}d ago`;
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-sm text-ink break-words">{children}</dd>
    </div>
  );
}

function LeadRow({
  lead,
  busy,
  onStatus,
  onConvert,
  onLinkSent,
}: {
  lead: Lead;
  busy: boolean;
  onStatus: (status: LeadStatus) => void;
  onConvert: () => void;
  onLinkSent: () => void;
}) {
  const [open, setOpen] = useState(false);
  const info = parseLeadNotes(lead.notes);
  const name = fullName(lead) || 'Unnamed';
  const summary = [info.city || lead.zip, dogPhrase(lead.dogs), frequencyLabel(lead.service_type)]
    .filter(Boolean)
    .join(' · ');
  const followup = followupLabel(lead);
  const sms = textLink(lead);
  const tel = telLink(lead.phone);
  const phoneText = displayPhone(lead.phone);
  const detailsId = `lead-details-${lead.id}`;

  return (
    <li
      id={`lead-${lead.id}`}
      className="border-t border-line first:border-t-0 target:bg-[#f1f7e2] scroll-mt-44"
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_8.5rem_7rem_7.5rem_9rem] items-start md:items-center gap-x-4 gap-y-2 px-4 sm:px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-heading font-bold text-ink break-words min-w-0">{name}</span>
            {isOutOfArea(lead.zip) && (
              <span
                title={`${lead.zip} is not in your service area`}
                className="text-xs font-bold text-danger whitespace-nowrap"
              >
                Out of area
              </span>
            )}
          </div>
          {summary && <p className="text-sm text-muted mt-0.5">{summary}</p>}
          {info.notes.map((n, i) => (
            <p key={i} className="text-sm text-ink mt-1 break-words">
              {n.date && <span className="text-muted">{n.date} </span>}
              {n.text}
            </p>
          ))}
        </div>

        <div className="hidden md:block text-sm whitespace-nowrap">
          {tel ? (
            <a href={tel} className={cn('text-ink hover:text-brand hover:underline', FOCUS)}>
              {phoneText}
            </a>
          ) : (
            <span className="text-muted">{phoneText || 'No phone'}</span>
          )}
        </div>

        <div className="order-3 md:order-none text-sm self-center">
          <div className="text-muted whitespace-nowrap">{ageLabel(lead.created_at)}</div>
          {followup && <div className="text-xs text-muted whitespace-nowrap">{followup}</div>}
        </div>

        <div className="relative justify-self-end md:justify-self-start">
          <select
            aria-label={`Status for ${name}`}
            value={lead.status}
            onChange={(e) => onStatus(e.target.value as LeadStatus)}
            disabled={busy || lead.status === 'converted'}
            className={cn(
              'appearance-none rounded-full font-heading font-bold text-[0.78rem] capitalize py-1.5 pl-3',
              lead.status === 'converted' ? 'pr-3' : 'pr-7 cursor-pointer',
              busy && 'opacity-50',
              'disabled:opacity-100',
              FOCUS,
              STATUS_STYLE[lead.status]
            )}
          >
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          {lead.status !== 'converted' && (
            <Chevron className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none w-3 h-3" />
          )}
        </div>

        <div className="order-4 md:order-none flex items-center justify-end gap-1">
          {sms && (
            <a href={sms} aria-label={`Text ${name}`} className={TEXT_LINK_CLASS}>
              Text
            </a>
          )}
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls={detailsId}
            aria-label={`Details for ${name}`}
            className={cn(
              'w-10 h-10 inline-flex items-center justify-center rounded-[7px] text-muted hover:bg-black/5 touch-manipulation',
              FOCUS
            )}
          >
            <Chevron className={cn('w-4 h-4 transition-transform', open && 'rotate-180')} />
          </button>
        </div>
      </div>

      {open && (
        <div id={detailsId} className="px-4 sm:px-5 pb-5">
          <dl className="grid sm:grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-3 border-t border-line pt-4">
            <Detail label="Phone">
              {tel ? (
                <a href={tel} className="text-brand hover:underline">
                  {phoneText}
                </a>
              ) : (
                phoneText || 'None given'
              )}
            </Detail>
            <Detail label="Email">
              {lead.email ? (
                <a href={`mailto:${lead.email}`} className="text-brand hover:underline">
                  {lead.email}
                </a>
              ) : (
                'None given'
              )}
            </Detail>
            <Detail label="Zip">{lead.zip || 'None given'}</Detail>
            {info.address && info.address !== lead.zip && (
              <Detail label="Service address">{info.address}</Detail>
            )}
            <Detail label="Came in">{shortDate(lead.created_at)}</Detail>
            {info.source && <Detail label="Source">{info.source}</Detail>}
            {info.form && <Detail label="Form">{info.form}</Detail>}
          </dl>
          <div className="flex flex-wrap gap-2 mt-4 empty:hidden">
            {lead.status !== 'converted' && (
              <Button variant="primary" size="md" onClick={onConvert} disabled={busy}>
                {busy ? 'Working…' : 'Convert to client'}
              </Button>
            )}
            {(lead.status === 'new' || lead.status === 'contacted') && tracksFollowup(lead) && (
              <Button size="md" onClick={onLinkSent} disabled={busy}>
                I sent the signup link
              </Button>
            )}
          </div>
          {lead.status !== 'lost' && <QuickReplies lead={lead} />}
        </div>
      )}
    </li>
  );
}

function Chevron({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

export function LeadsInbox({ leads }: { leads: Lead[] }) {
  const router = useRouter();
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter((l) => {
      if (filter !== 'all' && l.status !== filter) return false;
      if (!q) return true;
      return (
        fullName(l).toLowerCase().includes(q) ||
        (l.email ?? '').toLowerCase().includes(q) ||
        (l.phone ?? '').toLowerCase().includes(q) ||
        (l.zip ?? '').toLowerCase().includes(q)
      );
    });
  }, [leads, filter, search]);

  async function setStatus(id: string, status: LeadStatus) {
    setBusyId(id);
    setError('');
    const res = await fetch('/api/leads', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, status }),
    });
    setBusyId(null);
    if (!res.ok) {
      setError('Could not update status');
      return;
    }
    router.refresh();
  }

  async function linkSent(id: string) {
    setBusyId(id);
    setError('');
    const res = await fetch('/api/leads', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, followup: { action: 'link' } }),
    });
    setBusyId(null);
    if (!res.ok) {
      setError('Could not save that the link was sent');
      return;
    }
    router.refresh();
  }

  async function convert(id: string) {
    setBusyId(id);
    setError('');
    const res = await fetch('/api/leads', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, action: 'convert' }),
    });
    setBusyId(null);
    if (!res.ok) {
      setError('Could not convert lead');
      return;
    }
    const data = (await res.json()) as { customer?: { id: string } };
    if (data.customer?.id) {
      router.push(`/clients/${data.customer.id}`);
    } else {
      router.refresh();
    }
  }

  return (
    <div>
      <div className="flex flex-col-reverse lg:flex-row lg:items-center gap-3 mb-4">
        <div
          role="group"
          aria-label="Filter leads"
          className="flex flex-wrap gap-1 lg:flex-1"
        >
          {FILTERS.map((f) => {
            const count =
              f.key === 'all'
                ? leads.length
                : leads.filter((l) => l.status === f.key).length;
            const active = filter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                aria-pressed={active}
                className={cn(
                  'px-3 py-2 rounded-full text-[0.8rem] font-heading font-bold whitespace-nowrap transition-colors touch-manipulation',
                  FOCUS,
                  active ? 'bg-brand text-white' : 'text-muted hover:bg-black/5'
                )}
              >
                {f.label}
                <span className="ml-1.5 font-body font-normal tabular-nums">{count}</span>
              </button>
            );
          })}
        </div>
        <div className="w-full lg:w-64">
          <Input
            type="search"
            aria-label="Search leads"
            placeholder="Search leads"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-danger mb-3">
          {error}
        </p>
      )}

      {rows.length === 0 ? (
        leads.length === 0 ? (
          <EmptyState
            title="No requests yet"
            hint="New requests will show up here as they come in."
          />
        ) : (
          <EmptyState title="No matches" hint="Try another filter or search." />
        )
      ) : (
        <Card>
          <ul>
            {rows.map((l) => (
              <LeadRow
                key={l.id}
                lead={l}
                busy={busyId === l.id}
                onStatus={(status) => setStatus(l.id, status)}
                onConvert={() => convert(l.id)}
                onLinkSent={() => linkSent(l.id)}
              />
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

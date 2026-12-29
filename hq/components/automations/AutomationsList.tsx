'use client';

import { useState } from 'react';
import { Button, Card, CardBody, useToast, cn } from '@/components/ui';
import type { Automation } from '@/lib/types';

// Short, human descriptions for each known automation key. Falls back to the
// label if a key isn't in this map (so new seeded rows still render sensibly).
const DESCRIPTIONS: Record<string, string> = {
  on_my_way:
    'Text the client an "on my way" message when their stop becomes the next one on the route.',
  visit_complete:
    'Text the client a "visit complete" confirmation with the gate photo after each visit.',
  weekly_charge:
    'Automatically charge cards on file each week for completed visits (billing engine).',
  review_request:
    'Draft a text asking for a Google review after a client\'s 4th visit. You send it.',
  failed_payment:
    'Alert you (and optionally the client) when a card charge fails.',
  lead_followup:
    'Put the leads to text, and the exact message for each, in your morning email. You send them from your own phone.',
  card_failed:
    'Draft a text with a link to update the card when a charge fails, every few days until it is paid. You send it.',
  winback:
    'Draft a check in for past clients 30 days after their last visit, and once more a month later. You send it.',
  referral:
    'Draft a referral ask after a client\'s first 60 days. They both get a free visit. You send it.',
  money_recap:
    'Add your week to the Sunday email: collected, owed, new and lost clients, and ad cost per client.',
  week_plan:
    'Put your Uber shifts and route in the morning email, and the whole week ahead on Sundays.',
};

// Rows the daily cron writes for its own bookkeeping. They are state, not
// settings, so they must never appear as something with a switch next to it.
const SYSTEM_KEYS = new Set(['cron_heartbeat']);

// Grouping so the page reads sensibly instead of a flat list.
const GROUPS: { title: string; hint: string; keys: string[] }[] = [
  {
    title: 'Leads',
    hint: 'Chasing people who asked for a quote and have not replied yet.',
    keys: ['lead_followup'],
  },
  {
    title: 'Texts you send',
    hint: 'HQ drafts these on the Today page. Nothing goes out until you press send in Messages.',
    keys: ['card_failed', 'review_request', 'winback', 'referral'],
  },
  {
    title: 'Morning email',
    hint: 'One email to you each morning.',
    keys: ['money_recap', 'week_plan'],
  },
  {
    title: 'Client messaging',
    hint: 'Texts sent to clients around their visits.',
    keys: ['on_my_way', 'visit_complete'],
  },
  {
    title: 'Billing',
    hint: 'Money movement and payment alerts.',
    keys: ['weekly_charge', 'failed_payment'],
  },
];

// Two automations need one thing from him before they can do their job.
const SETTINGS: Record<string, { field: string; label: string; type: 'url' | 'number'; placeholder: string }> = {
  review_request: { field: 'url', label: 'Google review link', type: 'url', placeholder: 'https://g.page/r/…' },
  money_recap: { field: 'ad_per_day', label: 'Ad spend per day, in dollars', type: 'number', placeholder: '40' },
};

function Setting({ item }: { item: Automation }) {
  const toast = useToast();
  const s = SETTINGS[item.key];
  const [value, setValue] = useState(String(item.config?.[s.field] ?? ''));
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const res = await fetch('/api/automations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: item.key, setting: value.trim() }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error);
      toast(`${s.label} saved`);
    } catch (err) {
      toast((err as Error).message || 'Could not save that', 'error');
    }
    setBusy(false);
  }

  return (
    <div className="flex items-end gap-2 mt-3">
      <label className="text-sm text-muted min-w-0 flex-1">
        {s.label}
        <input
          type={s.type}
          inputMode={s.type === 'number' ? 'decimal' : 'url'}
          min={0}
          value={value}
          placeholder={s.placeholder}
          onChange={(e) => setValue(e.target.value)}
          className="block mt-1 w-full px-3 py-2 border-2 border-line rounded-lg text-base text-ink bg-white outline-none focus:border-brand"
        />
      </label>
      <Button variant="primary" disabled={busy} onClick={save}>
        Save
      </Button>
    </div>
  );
}

function Toggle({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        checked ? 'bg-brand' : 'bg-line'
      )}
    >
      <span
        className={cn(
          'inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform',
          checked ? 'translate-x-[22px]' : 'translate-x-0.5'
        )}
      />
    </button>
  );
}

export function AutomationsList({ initial }: { initial: Automation[] }) {
  const toast = useToast();
  const [items, setItems] = useState<Automation[]>(initial);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const byKey = new Map(items.map((a) => [a.key, a]));
  // Any seeded rows whose key isn't in a defined group still render in "Other",
  // minus the system rows, which have no business being toggleable.
  const grouped = new Set(GROUPS.flatMap((g) => g.keys));
  const ungrouped = items.filter((a) => !grouped.has(a.key) && !SYSTEM_KEYS.has(a.key));

  async function toggle(item: Automation) {
    const nextEnabled = !item.enabled;
    setSavingKey(item.key);
    // Optimistic flip.
    setItems((prev) =>
      prev.map((a) => (a.key === item.key ? { ...a, enabled: nextEnabled } : a))
    );
    try {
      const res = await fetch('/api/automations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: item.key, enabled: nextEnabled }),
      });
      if (!res.ok) throw new Error('save failed');
      toast(`${item.label} ${nextEnabled ? 'on' : 'off'}`);
    } catch {
      // Roll back.
      setItems((prev) =>
        prev.map((a) => (a.key === item.key ? { ...a, enabled: item.enabled } : a))
      );
      toast('Could not update that automation', 'error');
    } finally {
      setSavingKey(null);
    }
  }

  function row(item: Automation) {
    return (
      <div
        key={item.key}
        className="flex items-start justify-between gap-4 py-4 first:pt-0 last:pb-0 border-b border-line last:border-b-0"
      >
        <div className="min-w-0 flex-1">
          <div className="font-heading font-bold text-ink">{item.label}</div>
          <p className="text-sm text-muted mt-0.5">
            {DESCRIPTIONS[item.key] ?? 'Automation toggle.'}
          </p>
          {SETTINGS[item.key] && <Setting item={item} />}
        </div>
        <Toggle
          checked={item.enabled}
          disabled={savingKey === item.key}
          onChange={() => toggle(item)}
          label={`Toggle ${item.label}`}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 max-w-2xl">
      {GROUPS.map((group) => {
        const rows = group.keys
          .map((k) => byKey.get(k))
          .filter((a): a is Automation => Boolean(a));
        if (rows.length === 0) return null;
        return (
          <section key={group.title}>
            <h2 className="font-heading text-[0.8rem] font-bold text-muted uppercase tracking-wider mb-2">
              {group.title}
            </h2>
            <Card>
              <CardBody>{rows.map(row)}</CardBody>
            </Card>
            <p className="text-[0.78rem] text-muted mt-1.5">{group.hint}</p>
          </section>
        );
      })}

      {ungrouped.length > 0 && (
        <section>
          <h2 className="font-heading text-[0.8rem] font-bold text-muted uppercase tracking-wider mb-2">
            Other
          </h2>
          <Card>
            <CardBody>{ungrouped.map(row)}</CardBody>
          </Card>
        </section>
      )}
    </div>
  );
}

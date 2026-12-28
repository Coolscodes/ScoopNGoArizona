'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Input, useToast } from '@/components/ui';
import { dollars } from '@/components/signup/SignupFlow';
import { todayISO } from '@/lib/format';
import { addDaysISO, coveredVisits, dayLabel, firstChargedVisit, isISODate } from '@/lib/signup-plan';
import type { WebsitePurchase } from '@/lib/website-purchase';

// Wednesday and Friday, the days the route runs. Any other day can be typed in.
const ROUTE_DAYS = [3, 5];

function nextRouteDays(count: number): string[] {
  const out: string[] = [];
  for (let d = todayISO(); out.length < count; d = addDaysISO(d, 1)) {
    if (ROUTE_DAYS.includes(new Date(`${d}T00:00:00Z`).getUTCDay())) out.push(d);
  }
  return out;
}

// Shows only for a client who paid on the website and has no first visit yet.
export function WebsitePurchaseCard({ customerId }: { customerId: string }) {
  const toast = useToast();
  const router = useRouter();
  const [purchase, setPurchase] = useState<WebsitePurchase | null>(null);
  const [day, setDay] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/signup/website?customer_id=${customerId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => live && setPurchase(d?.purchase ?? null))
      .catch(() => {}); // the Money check still shows the payment
    return () => {
      live = false;
    };
  }, [customerId]);

  if (!purchase) return null;
  const { plan, oneTime } = purchase;
  const visits = isISODate(day) ? coveredVisits(day, plan) : [];

  async function book() {
    setBusy(true);
    try {
      const res = await fetch('/api/signup/website', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer_id: customerId, first_visit: day }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!data?.ok) throw new Error(data?.error || 'Could not book it. Try again.');
      toast(`Booked, starting ${dayLabel(day, true)}`);
      setPurchase(null);
      router.refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not book it', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-card border border-[#ffe0b2] bg-[#fff8e1] p-5 mb-4">
      <h2 className="font-heading font-bold text-ink">Paid online, pick their first visit</h2>
      <p className="text-sm text-ink/75 mt-1">
        {purchase.planLabel}, {dollars(plan.signup_total)} paid.
        {purchase.wants ? ` They asked for: ${purchase.wants}.` : ''}
      </p>
      <div className="flex flex-wrap gap-2 mt-3">
        {nextRouteDays(4).map((d) => (
          <Button key={d} size="sm" variant={d === day ? 'primary' : 'outline'} aria-pressed={d === day} onClick={() => setDay(d)}>
            {dayLabel(d, true)}
          </Button>
        ))}
      </div>
      <label className="block text-sm text-ink/75 mt-3 max-w-xs">
        Or another day
        <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
      </label>
      {visits.length > 0 && (
        <p className="text-sm text-ink mt-3">
          {oneTime
            ? `One cleanup on ${dayLabel(day, true)}, already paid.`
            : `Covered: ${visits.map((v) => dayLabel(v.visitDate) + (v.free ? ' (free)' : '')).join(', ')}. Charge ${dollars(
                plan.price_per_visit
              )} a visit from ${dayLabel(firstChargedVisit(day, plan))}.`}
        </p>
      )}
      <Button className="mt-3" variant="primary" disabled={!visits.length || busy} onClick={book}>
        {busy ? 'Booking…' : oneTime ? 'Book the cleanup' : 'Book their visits'}
      </Button>
    </section>
  );
}

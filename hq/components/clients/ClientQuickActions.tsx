'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, useToast } from '@/components/ui';
import { PaymentLinkButton } from './PaymentLinkButton';
import { RecordPaymentButton } from './RecordPaymentButton';
import { useCardSetupLink } from './useCardSetupLink';

// Charge the card on file (this week's visit price), record an outside payment,
// or send a card-setup link. Mirrors the invoices page actions so behavior is
// consistent across the app.
export function ClientQuickActions({
  customerId,
  customerName,
  email,
  stripeCustomerId,
  hasCard,
  price,
  phone,
  frequencyWeeks,
  startDate,
  monthly = false,
}: {
  customerId: string;
  customerName: string;
  email?: string;
  stripeCustomerId?: string;
  hasCard: boolean;
  price?: number;
  phone?: string;
  frequencyWeeks?: number;
  startDate?: string;
  monthly?: boolean; // "bill monthly" flag: Charge month replaces Charge now
}) {
  const router = useRouter();
  const toast = useToast();
  const cardLink = useCardSetupLink();
  const [busy, setBusy] = useState(false);

  async function chargeNow() {
    if (!hasCard) {
      toast('No card on file, send a setup link first', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/charge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer_ids: [customerId] }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        charged?: number;
        failed?: number;
        results?: { reason?: string }[];
      };
      if (!res.ok) {
        toast(data.error || 'Charge failed', 'error');
        return;
      }
      if (data.charged) toast(`Charged ${customerName}`);
      else if (data.failed) toast(`Charge failed: ${data.results?.[0]?.reason || 'declined'}`, 'error');
      else toast(`Skipped: ${data.results?.[0]?.reason || 'no charge made'}`, 'info');
      router.refresh();
    } catch {
      toast('Charge failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  // Monthly clients: ask the server what the month comes to, show it, and only
  // charge on a yes. The server recomputes the amount on the charge itself, so
  // what is confirmed here can never be more than the schedule says.
  async function chargeMonth() {
    if (!hasCard) {
      toast('No card on file, send a setup link first', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/charge/month?customer_id=${encodeURIComponent(customerId)}`);
      const bill = (await res.json().catch(() => ({}))) as {
        error?: string;
        month?: string;
        label?: string;
        amount?: number;
        visit_dates?: string[];
        carried_over?: string[];
      };
      if (!res.ok) {
        toast(bill.error || 'Could not work out the month', 'error');
        return;
      }
      if (!bill.amount || !bill.visit_dates?.length) {
        toast(`Nothing to charge for ${bill.label}. Every visit is already paid.`, 'info');
        return;
      }
      const day = (d: string) =>
        new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
      const carried = bill.carried_over?.length
        ? `\n\nIncludes ${bill.carried_over.map(day).join(', ')} from before ${bill.label}, which was never paid.`
        : '';
      const ok = window.confirm(
        `Charge ${customerName} $${bill.amount.toFixed(2)} for ${bill.label}?\n\n` +
          `${bill.visit_dates.length} visits: ${bill.visit_dates.map(day).join(', ')}${carried}`
      );
      if (!ok) return;

      const charge = await fetch('/api/charge/month', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer_id: customerId, month: bill.month }),
      });
      const data = (await charge.json().catch(() => ({}))) as {
        error?: string;
        amount?: number;
        problems?: string[];
      };
      if (!charge.ok) {
        toast(data.error || 'Charge failed', 'error');
        return;
      }
      toast(
        data.problems?.length
          ? `Charged $${data.amount?.toFixed(2)}, but check: ${data.problems[0]}`
          : `Charged ${customerName} $${data.amount?.toFixed(2)} for ${bill.label}`,
        data.problems?.length ? 'error' : 'success'
      );
      router.refresh();
    } catch {
      toast('Charge failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  // Backup for a signup payment that never reached the books. This asks Stripe,
  // keeps the card if none is on file, and marks the weeks the payment bought.
  // It is the same endpoint the signup screen calls, and it charges nothing.
  // It stays available with a card on file, because a saved card does not prove
  // the weeks were recorded.
  async function checkSignup() {
    setBusy(true);
    try {
      const res = await fetch('/api/signup/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer_id: customerId }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        paid?: boolean;
        card_saved?: boolean;
        amount?: number;
        weeks?: { booked: string }[];
        problems?: string[];
        reason?: string;
        error?: string;
      };
      if (!res.ok) {
        toast(data.error || 'Could not check with Stripe', 'error');
        return;
      }
      if (!data.paid) {
        toast(data.reason || 'No signup payment found', 'info');
        return;
      }
      const marked = (data.weeks ?? []).filter((w) => w.booked !== 'already paid').length;
      toast(
        data.problems?.length
          ? `Paid, but check: ${data.problems[0]}`
          : `Signup found. ${data.card_saved ? 'Card saved' : 'Card not saved'}${
              marked ? `, ${marked} week${marked > 1 ? 's' : ''} marked paid` : ', weeks already recorded'
            }.`,
        data.problems?.length ? 'error' : 'success'
      );
      router.refresh();
    } catch {
      toast('Could not check with Stripe', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function setupLink() {
    setBusy(true);
    try {
      const ok = await cardLink.request({
        customer_id: customerId,
        customer_name: customerName,
        customer_email: email,
        stripe_customer_id: stripeCustomerId,
      });
      if (ok) router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-2 flex-wrap">
      {monthly ? (
        <Button
          variant="primary"
          size="sm"
          disabled={busy || !hasCard}
          onClick={chargeMonth}
          title="Bills monthly: charges every unpaid visit this month (next month from the 25th on)"
        >
          {busy ? 'Working…' : 'Charge month'}
        </Button>
      ) : (
        <Button variant="primary" size="sm" disabled={busy || !hasCard} onClick={chargeNow}>
          {busy ? 'Working…' : 'Charge now'}
        </Button>
      )}
      <RecordPaymentButton
        customerId={customerId}
        customerName={customerName}
        price={price}
      />
      {!hasCard && (
        <PaymentLinkButton
          customerId={customerId}
          customerName={customerName}
          phone={phone}
          price={price}
          frequencyWeeks={frequencyWeeks}
          startDate={startDate}
          disabled={busy}
        />
      )}
      <Button variant="outline" size="sm" disabled={busy} onClick={setupLink}>
        {hasCard ? 'New card link' : 'Card setup link'}
      </Button>
      {(!hasCard || stripeCustomerId) && (
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={checkSignup}
          title="Did they pay a signup link? Saves their card and marks the weeks it covered."
        >
          Check signup payment
        </Button>
      )}
      {cardLink.modal}
    </div>
  );
}

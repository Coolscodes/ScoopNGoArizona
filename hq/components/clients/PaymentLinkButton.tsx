'use client';

import { useState } from 'react';
import { Button, FormField, Input, Modal, Textarea, useToast } from '@/components/ui';
import { CopyButton, dollars, signupMessage } from '@/components/signup/SignupFlow';
import { useCopyableLink } from './useCardSetupLink';
import {
  coveredVisits,
  dayLabel,
  firstChargedVisit,
  isISODate,
  type SignupPlan,
} from '@/lib/signup-plan';
import type { PriorSignup } from '@/lib/signup-link';

// A fresh signup payment link for a client who is already on the books. The
// signup screen only makes one right after adding a client. The link itself does
// not expire, so this is for changing the offer. Fills in the offer from their last link, and everything can be
// changed. When they pay, the Stripe webhook books the weeks.
export function PaymentLinkButton({
  customerId,
  customerName,
  phone,
  price,
  frequencyWeeks,
  startDate,
  disabled,
}: {
  customerId: string;
  customerName: string;
  phone?: string;
  price?: number;
  frequencyWeeks?: number;
  startDate?: string;
  disabled?: boolean;
}) {
  const toast = useToast();
  // Its fallback modal is not rendered: the text and copy buttons below do that job.
  const copyLink = useCopyableLink();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState('');
  const [paidVisits, setPaidVisits] = useState('');
  const [freeVisits, setFreeVisits] = useState('');
  const [firstVisit, setFirstVisit] = useState('');
  const [url, setUrl] = useState<string | null>(null);

  const freq = frequencyWeeks && frequencyWeeks > 0 ? frequencyWeeks : 1;
  const free = Math.max(0, Math.round(Number(freeVisits) || 0));
  const paid = Math.max(0, Math.round(Number(paidVisits) || 0));
  const plan: SignupPlan = {
    price_per_visit: price ?? 0,
    frequency_weeks: freq,
    covered_visits: free + paid,
    free_visits: free,
    signup_total: Number(amount) || 0,
  };
  const ready = plan.signup_total > 0 && paid > 0 && free + paid <= 60 && isISODate(firstVisit);
  const visits = ready ? coveredVisits(firstVisit, plan) : [];

  async function openModal() {
    setLoading(true);
    try {
      const res = await fetch(`/api/signup/link?customer_id=${customerId}`);
      const data = (await res.json().catch(() => ({}))) as Partial<PriorSignup> & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not check for earlier links');
      if (data.paid) {
        toast('They already paid a signup link. Press Check signup payment instead.', 'info');
        return;
      }
      const offer = data.offer;
      setAmount(offer ? String(offer.amount) : '');
      setPaidVisits(offer ? String(Math.max(0, offer.covered_visits - offer.free_visits)) : '');
      setFreeVisits(offer ? String(offer.free_visits) : '0');
      setFirstVisit(offer?.first_visit ?? startDate ?? '');
      setNote(
        !offer
          ? 'No earlier link found, so fill in the offer.'
          : offer.status === 'open'
          ? 'Filled in from their last link, which still works. Save a new offer only if something changed.'
          : 'Filled in from their last link.'
      );
      setUrl(null);
      setOpen(true);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not check for earlier links', 'error');
    } finally {
      setLoading(false);
    }
  }

  // Runs synchronously off the tap so the clipboard write survives iOS (see
  // useCopyableLink).
  function createLink() {
    setBusy(true);
    copyLink
      .request(
        async () => {
          const res = await fetch('/api/signup/link', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              customer_id: customerId,
              amount: plan.signup_total,
              covered_visits: plan.covered_visits,
              free_visits: plan.free_visits,
              first_visit_date: firstVisit,
              replace: true,
            }),
          });
          const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
          if (!res.ok || !data.url) throw new Error(data.error || 'Could not create the link');
          return data.url;
        },
        { name: customerName, what: 'Payment link' }
      )
      .then((made) => {
        if (made) setUrl(made);
      })
      .finally(() => setBusy(false));
  }

  const message = url
    ? signupMessage(customerName.split(' ')[0], url, plan, 'signup')
    : '';
  const smsHref = `sms:${(phone ?? '').replace(/[^\d+]/g, '')}&body=${encodeURIComponent(message)}`;

  return (
    <>
      <Button variant="outline" size="sm" disabled={disabled || loading} onClick={openModal}>
        {loading ? 'Checking…' : 'New payment link'}
      </Button>
      <Modal
        open={open}
        onClose={() => !busy && setOpen(false)}
        title={`Payment link for ${customerName}`}
      >
        <div className="max-h-[70vh] overflow-y-auto">
          {url ? (
            <>
              <FormField label="The text to send" hint="This link does not expire.">
                <Textarea readOnly value={message} rows={8} />
              </FormField>
              <div className="flex items-center gap-2 flex-wrap">
                {phone && (
                  <a
                    href={smsHref}
                    className="inline-flex items-center rounded-[7px] bg-brand text-white px-4 py-2.5 text-[0.82rem] font-heading font-bold hover:bg-brand-dark"
                  >
                    Open Messages
                  </a>
                )}
                <CopyButton label="Copy the text" value={message} />
                <CopyButton label="Copy just the link" value={url} />
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-muted mb-4">{note}</p>
              <div className="grid grid-cols-2 gap-x-3">
                <FormField label="Amount ($)">
                  <Input
                    type="number"
                    min={1}
                    step="0.01"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </FormField>
                <FormField label="Paid visits">
                  <Input
                    type="number"
                    min={1}
                    inputMode="numeric"
                    value={paidVisits}
                    onChange={(e) => setPaidVisits(e.target.value)}
                  />
                </FormField>
                <FormField label="Free visits">
                  <Input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    value={freeVisits}
                    onChange={(e) => setFreeVisits(e.target.value)}
                  />
                </FormField>
                <FormField label="First visit">
                  <Input
                    type="date"
                    value={firstVisit}
                    onChange={(e) => setFirstVisit(e.target.value)}
                  />
                </FormField>
              </div>
              {ready && (
                <p className="text-sm text-ink mb-4">
                  Covers{' '}
                  {visits
                    .map((v) => `${dayLabel(v.visitDate)} (${v.free ? 'free' : dollars(v.amount)})`)
                    .join(', ')}
                  . First regular charge: {dayLabel(firstChargedVisit(firstVisit, plan))}.
                </p>
              )}
              <Button variant="primary" disabled={!ready || busy} onClick={createLink}>
                {busy ? 'Making it…' : 'Copy new link'}
              </Button>
            </>
          )}
        </div>
      </Modal>
    </>
  );
}

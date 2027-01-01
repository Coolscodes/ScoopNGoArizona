// What the signup page says for each state of a client's link.

import type { ReactNode } from 'react';
import { StartButton } from './StartButton';
import { cadenceLabel, dayLabel } from '@/lib/signup-plan';
import type { SignupState } from '@/lib/signup-start';

const dollars = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <h1 className="font-heading text-2xl font-extrabold text-ink">{title}</h1>
      <p className="text-muted mt-2">{children}</p>
    </>
  );
}

export function StartCard({ state, token }: { state: SignupState | { kind: 'error' }; token: string }) {
  if (state.kind === 'missing') {
    return <Message title="This link doesn't work">Reply to the text it came in and we&apos;ll send you a new one.</Message>;
  }
  if (state.kind === 'error') {
    return <Message title="Something went wrong">Try again in a minute, or reply to the text this link came in.</Message>;
  }
  if (state.kind === 'paid') {
    return <Message title="You're all set!">Your signup is already paid, so there is nothing left to do here.</Message>;
  }

  const { customer, offer } = state;
  const freq = customer.frequency_weeks && customer.frequency_weeks > 0 ? customer.frequency_weeks : 1;
  const visits = offer.covered_visits;
  return (
    <>
      <h1 className="font-heading text-2xl font-extrabold text-ink">Ready when you are, {customer.first_name}</h1>
      <p className="text-muted mt-2">
        {dollars(offer.amount)} today
        {visits > 0 &&
          ` covers your first ${visits === 1 ? 'visit' : `${visits} visits`}${
            offer.free_visits === 1 ? ', including the free one' : offer.free_visits > 1 ? `, including ${offer.free_visits} free` : ''
          }`}
        . No contract, cancel anytime.
      </p>
      <dl className="my-6 border-y border-line divide-y divide-line text-sm">
        <div className="flex justify-between py-3">
          <dt className="text-muted">First visit</dt>
          <dd className="font-bold text-ink">{dayLabel(offer.first_visit, true)}</dd>
        </div>
        {customer.price_per_visit ? (
          <div className="flex justify-between py-3">
            <dt className="text-muted">After that</dt>
            <dd className="font-bold text-ink">
              {dollars(customer.price_per_visit)} every {cadenceLabel(freq)}
            </dd>
          </div>
        ) : null}
      </dl>
      <StartButton token={token} label={`Pay ${dollars(offer.amount)} and get started`} />
      <p className="text-sm text-muted mt-4">
        Payment is handled by Stripe. Your card is saved and charged for future visits.
      </p>
    </>
  );
}

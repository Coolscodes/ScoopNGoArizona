// The signup link we text a new client. Public, guarded by the token, and it does
// not expire. Stripe is only opened on a tap, so a link preview creates nothing.

import type { Metadata } from 'next';
import { StartCard } from '@/components/signup/StartCard';
import { WEBSITE } from '@/lib/checkout-result';
import { signupState, type SignupState } from '@/lib/signup-start';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Get started | Scoop N Go Arizona',
  description: 'Dog waste removal in the East Valley',
  robots: { index: false },
};

export default async function StartPage({ params }: { params: { token: string } }) {
  let state: SignupState | { kind: 'error' };
  try {
    state = await signupState(params.token);
  } catch (err) {
    console.error('signup page failed:', err instanceof Error ? err.message : err);
    state = { kind: 'error' };
  }
  return (
    <main className="min-h-screen flex items-center justify-center px-5 py-10">
      <div className="w-full max-w-sm">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`${WEBSITE}/scoopngo-logo-shield.png`} alt="Scoop N Go Arizona" className="mb-6 h-24 w-auto" />
        <StartCard state={state} token={params.token} />
      </div>
    </main>
  );
}

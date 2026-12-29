// The page behind the card link we text a client. Public, guarded by the token.
// Stripe is only opened on a tap, so a phone's link preview creates nothing.

import type { Metadata } from 'next';
import { UpdateCard } from '@/components/portal/UpdateCard';
import { customerForToken } from '@/components/portal/data';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Update your card | Scoop N Go Arizona',
  robots: { index: false },
};

export default async function CardPage({ params }: { params: { token: string } }) {
  const customer = await customerForToken(params.token);
  return (
    <main className="min-h-screen flex items-center justify-center px-5 py-10">
      <div className="w-full max-w-sm">
        <p className="font-heading font-extrabold text-ink mb-6">Scoop N Go Arizona</p>
        {customer ? (
          <>
            <h1 className="font-heading text-2xl font-extrabold text-ink">Update your card</h1>
            <p className="text-muted mt-2 mb-6">
              Hi {customer.first_name}. Your new card is saved securely by Stripe, and it replaces the one we have now.
            </p>
            <UpdateCard customerId={customer.id} token={params.token} />
          </>
        ) : (
          <>
            <h1 className="font-heading text-2xl font-extrabold text-ink">This link doesn&apos;t work</h1>
            <p className="text-muted mt-2">Reply to the text it came in and we&apos;ll send you a new one.</p>
          </>
        )}
      </div>
    </main>
  );
}

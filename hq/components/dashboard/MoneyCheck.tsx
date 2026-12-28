import Link from 'next/link';
import { dayLabel } from '@/lib/signup-plan';
import { money } from '@/lib/format';
import { getMoneyCheck } from './money-check-data';

const HEADING = 'font-heading text-[0.8rem] font-bold text-muted uppercase tracking-wider mb-2';

export function MoneyCheckLoading() {
  return (
    <div className="mb-6">
      <h2 className={HEADING}>Money check</h2>
      <div className="rounded-card border border-line bg-white px-5 py-4 text-sm text-muted">
        Comparing HQ with Stripe…
      </div>
    </div>
  );
}

// Who is still prepaid, and anywhere HQ, Stripe and the visits disagree.
export async function MoneyCheck() {
  const check = await getMoneyCheck();
  if (!check) {
    return (
      <div className="mb-6">
        <h2 className={HEADING}>Money check</h2>
        <div className="rounded-card border border-line bg-white px-5 py-4 text-sm text-muted">
          Could not run the money check. Refresh to try again.
        </div>
      </div>
    );
  }
  const { problems, prepaid, stripeOk } = check;

  return (
    <div className="mb-6">
      <h2 className={HEADING}>Money check</h2>

      {!stripeOk && (
        <div className="rounded-card border border-[#ffe0b2] bg-[#fff8e1] px-5 py-3 text-sm text-ink mb-3">
          Could not reach Stripe, so payments were not compared this time.
        </div>
      )}

      {problems.length > 0 ? (
        <div className="rounded-card border border-[#ffe0b2] bg-[#fff8e1] divide-y divide-[#ffe0b2] mb-3">
          {problems.map((p, i) => (
            <div key={i} className="flex items-center justify-between gap-3 px-5 py-3">
              <div className="min-w-0">
                <div className="font-heading font-bold text-ink">{p.name}</div>
                <div className="text-[0.82rem] text-ink/75">{p.text}</div>
              </div>
              {p.customerId && (
                <Link
                  href={`/clients/${p.customerId}`}
                  aria-label={`Open ${p.name}`}
                  className="shrink-0 py-2 text-[0.82rem] font-heading font-bold text-brand-dark hover:underline"
                >
                  Open
                </Link>
              )}
            </div>
          ))}
        </div>
      ) : (
        stripeOk && (
          <div className="rounded-card border border-line bg-white px-5 py-3 text-sm text-ink mb-3">
            ✓ HQ matches Stripe for the last 45 days, and every finished visit is billed.
          </div>
        )
      )}

      {prepaid.length > 0 && (
        <details className="rounded-card border border-line bg-white group">
          <summary className="cursor-pointer px-5 py-3 text-sm font-heading font-bold text-ink">
            {prepaid.length} prepaid {prepaid.length === 1 ? 'client' : 'clients'}, do not charge yet
          </summary>
          <div className="divide-y divide-line border-t border-line">
            {prepaid.map((p) => (
              <Link
                key={p.customerId}
                href={`/clients/${p.customerId}`}
                className="flex items-start justify-between gap-3 px-5 py-3 hover:bg-black/[0.02]"
              >
                <div className="min-w-0">
                  <div className="font-heading font-bold text-ink">{p.name}</div>
                  <div className="text-[0.82rem] text-muted">
                    {p.visits.length === 1 ? 'Last prepaid visit: ' : `${p.visits.length} left: `}
                    {p.visits.map((v) => dayLabel(v)).join(', ')}
                  </div>
                </div>
                <div className="text-right text-[0.82rem] text-muted shrink-0">
                  Charge from
                  <div className="font-heading font-bold text-ink">
                    {dayLabel(p.firstCharge)}
                    {p.price > 0 ? `, ${money(p.price).replace('.00', '')}` : ''}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

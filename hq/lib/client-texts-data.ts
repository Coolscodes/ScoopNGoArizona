// Loads what lib/client-texts.ts needs. Server-only.

import { randomBytes } from 'node:crypto';
import { CLIENT_TEXT_KINDS, clientTexts, type ClientText, type ClientTextKind, type TextClient } from './client-texts';
import { phoenixDay } from './lead-followup';
import type { supabaseServer } from './supabase';

type Supa = ReturnType<typeof supabaseServer>;
const HQ_URL = 'https://hq.scoopngoarizona.com';

/** Marker charge-core.ts writes on an invoice when the card is declined. */
export const CARD_FAILED_NOTE = 'card charge failed';

/** Every finished visit. The database hands out 1000 rows at a time. */
async function completedVisits(sb: Supa): Promise<{ customer_id: string; day: string }[]> {
  const out: { customer_id: string; day: string }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb
      .from('appointments')
      .select('customer_id, scheduled_at')
      .eq('status', 'completed')
      .order('id')
      .range(from, from + 999);
    if (error) throw error;
    const rows = (data ?? []) as { customer_id: string; scheduled_at: string }[];
    out.push(...rows.map((r) => ({ customer_id: r.customer_id, day: r.scheduled_at.slice(0, 10) })));
    if (rows.length < 1000) return out;
  }
}

/** The code in a client's own links, which keep working. Stripe's die in a day. */
export async function ensureCardToken(sb: Supa, client: Pick<TextClient, 'id' | 'portal_token'>): Promise<string | null> {
  if (client.portal_token) return client.portal_token;
  const { data } = await sb
    .from('customers')
    .update({ portal_token: randomBytes(16).toString('base64url') })
    .eq('id', client.id)
    .is('portal_token', null)
    .select('portal_token')
    .maybeSingle();
  return (data as { portal_token?: string } | null)?.portal_token ?? null;
}

export async function loadClientTexts(sb: Supa, today: string): Promise<ClientText[]> {
  const [autos, clients, visits, open, paid, log] = await Promise.all([
    sb.from('automations').select('key, enabled, config').in('key', CLIENT_TEXT_KINDS),
    sb.from('customers').select('id, first_name, last_name, phone, active, price_per_visit, flags, portal_token'),
    completedVisits(sb),
    sb.from('invoices').select('customer_id, amount, notes').in('status', ['sent', 'overdue']),
    // Only past clients need this, so ask only about them.
    sb.from('invoices').select('customer_id, customers!inner(active)').eq('status', 'paid').gt('amount', 0).eq('customers.active', false).limit(1000),
    sb.from('notifications').select('customer_id, type, status, created_at').in('type', CLIENT_TEXT_KINDS).limit(1000),
  ]);
  for (const r of [autos, clients, open, paid, log]) if (r.error) throw r.error;

  const rows = (autos.data ?? []) as { key: ClientTextKind; enabled: boolean; config?: { url?: string } | null }[];
  const people = (clients.data ?? []) as TextClient[];
  const unpaid = (open.data ?? []) as { customer_id: string; amount: number; notes: string | null }[];
  const failures = unpaid.filter((i) => i.notes?.includes(CARD_FAILED_NOTE));

  if (rows.some((r) => r.key === 'card_failed' && r.enabled)) {
    for (const c of people) {
      if (failures.some((f) => f.customer_id === c.id)) c.portal_token = (await ensureCardToken(sb, c)) ?? undefined;
    }
  }

  return clientTexts({
    today,
    clients: people,
    visits,
    failed: failures,
    owing: new Set(unpaid.filter((i) => Number(i.amount) > 0).map((i) => i.customer_id)),
    everPaid: new Set(((paid.data ?? []) as { customer_id: string }[]).map((i) => i.customer_id)),
    log: ((log.data ?? []) as { customer_id: string; type: string; status: string; created_at: string }[]).map((l) => ({
      customer_id: l.customer_id,
      type: l.type,
      status: l.status,
      day: phoenixDay(l.created_at),
    })),
    enabled: Object.fromEntries(rows.map((r) => [r.key, r.enabled])),
    reviewUrl: rows.find((r) => r.key === 'review_request')?.config?.url ?? null,
    cardUrl: (c) => (c.portal_token ? `${HQ_URL}/card/${c.portal_token}` : null),
  });
}

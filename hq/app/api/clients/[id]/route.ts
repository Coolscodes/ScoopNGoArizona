// Workstream 3, Clients API (single record).
//   GET    /api/clients/:id  -> 200 { client, dogs }
//   PATCH  /api/clients/:id  { ...fields } -> 200 { client, archived?: string[] }
//          Turning active off also clears upcoming visits, see lib/archive-client.ts.
//   DELETE /api/clients/:id  -> 200 { ok }  (soft archive: active=false, preserves history)

import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase';
import type { Customer, Dog } from '@/lib/types';
import { describeDbError } from '@/lib/db-error';
import { todayISO } from '@/lib/format';
import { afterFrequencyChange } from '@/lib/frequency-change';
import { afterArchive, afterReturn, nextVisitOnReturn } from '@/lib/archive-client';

export const dynamic = 'force-dynamic';

const EDITABLE: (keyof Customer)[] = [
  'first_name', 'last_name', 'phone', 'email', 'address', 'city', 'zip',
  'gate_code', 'yard_notes', 'service_type', 'preferred_day', 'price_per_visit',
  'active', 'auto_charge', 'frequency_weeks', 'start_date', 'next_visit_date', 'flags', 'route_order',
];

function pick(body: Record<string, unknown>): Partial<Customer> {
  const out: Record<string, unknown> = {};
  for (const k of EDITABLE) {
    if (body[k] !== undefined) out[k] = body[k] === '' ? null : body[k];
  }
  return out as Partial<Customer>;
}

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    const sb = supabaseServer();
    const [{ data: client, error: e1 }, { data: dogs, error: e2 }] = await Promise.all([
      sb.from('customers').select('*').eq('id', params.id).single(),
      sb.from('dogs').select('*').eq('customer_id', params.id).order('name'),
    ]);
    if (e1) throw e1;
    if (e2) throw e2;
    return NextResponse.json({ client: client as Customer, dogs: (dogs ?? []) as Dog[] });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load client';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  try {
    const sb = supabaseServer();
    const fields = pick(body);
    const today = todayISO();
    let wasActive: boolean | null = null;
    let oldWeeks: number | null = null;
    if (fields.active !== undefined || fields.frequency_weeks !== undefined) {
      const { data: row, error: readError } = await sb
        .from('customers')
        .select('active, next_visit_date, frequency_weeks')
        .eq('id', params.id)
        .single();
      if (readError) throw readError;
      const old = row as Pick<Customer, 'active' | 'next_visit_date' | 'frequency_weeks'>;
      wasActive = Boolean(old.active);
      oldWeeks = old.frequency_weeks || 1;
      if (!wasActive && fields.active) {
        const next = nextVisitOnReturn(
          fields.next_visit_date ?? old.next_visit_date,
          fields.frequency_weeks ?? old.frequency_weeks,
          today
        );
        if (next) fields.next_visit_date = next;
      }
    }
    const { data, error } = await sb
      .from('customers')
      .update(fields)
      .eq('id', params.id)
      .select('*')
      .single();
    if (error) throw error;
    const archived =
      wasActive && fields.active === false ? await afterArchive(sb, params.id, today) : undefined;
    const newWeeks = Number(fields.frequency_weeks);
    if (wasActive && fields.active !== false && oldWeeks && newWeeks > 0 && newWeeks !== oldWeeks) {
      await afterFrequencyChange(sb, params.id, oldWeeks, newWeeks, today);
    }
    if (wasActive === false && fields.active) await afterReturn(sb, params.id, today);
    return NextResponse.json({ client: data as Customer, archived });
  } catch (err) {
    const message = describeDbError(err, 'Failed to update client');
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  try {
    const sb = supabaseServer();
    const { error } = await sb
      .from('customers')
      .update({ active: false })
      .eq('id', params.id);
    if (error) throw error;
    const archived = await afterArchive(sb, params.id, todayISO());
    return NextResponse.json({ ok: true, archived });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to archive client';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

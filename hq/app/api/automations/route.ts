// Workstream 8, Automations toggles API.
//
// JSON contract
// =============
// GET  /api/automations
//   -> 200 { automations: Automation[] }   (ordered by key)
//   -> 500 { error }
//
// PATCH /api/automations
//   body: { key?: string, id?: string, enabled: boolean }   // identify by key OR id
//   -> 200 { ok: true, automation: Automation }
//   body: { key, setting: string }   // review link or daily ad spend, '' clears it
//   -> 200 { ok: true }
//   -> 400 on a malformed body (missing key/id or non-boolean enabled)
//   -> 404 if no row matches
//   -> 500 on a database error

import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase';
import type { Automation } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const sb = supabaseServer();
    const { data, error } = await sb
      .from('automations')
      .select('*')
      .order('key', { ascending: true });
    if (error) throw error;
    return NextResponse.json({ automations: (data ?? []) as Automation[] });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load automations';
    return NextResponse.json({ error: message, automations: [] }, { status: 500 });
  }
}

// The one value each of these can hold. Anything else in config is HQ's own.
const SETTINGS: Record<string, { field: string; parse: (v: string) => string | number | null }> = {
  review_request: { field: 'url', parse: (v) => (/^https:\/\/\S+$/.test(v) ? v : null) },
  money_recap: {
    field: 'ad_per_day',
    parse: (v) => (/^\d+(\.\d{1,2})?$/.test(v) && Number(v) <= 1000 ? Number(v) : null),
  },
};

async function saveSetting(key: string | undefined, raw: string) {
  const s = key ? SETTINGS[key] : undefined;
  if (!s) return NextResponse.json({ error: 'That one has no setting' }, { status: 400 });
  const value = raw === '' ? undefined : s.parse(raw);
  if (value === null) {
    return NextResponse.json(
      { error: s.field === 'url' ? 'Paste the full link, starting with https' : 'Enter a dollar amount' },
      { status: 400 }
    );
  }
  const sb = supabaseServer();
  const { data, error } = await sb.from('automations').select('config').eq('key', key as string).maybeSingle();
  if (error || !data) return NextResponse.json({ error: 'Could not save that' }, { status: 500 });
  const config = { ...((data as Automation).config ?? {}), [s.field]: value };
  const { error: saveError } = await sb.from('automations').update({ config }).eq('key', key as string);
  if (saveError) return NextResponse.json({ error: 'Could not save that' }, { status: 500 });
  return NextResponse.json({ ok: true });
}

interface PatchBody {
  setting?: unknown;
  key?: unknown;
  id?: unknown;
  enabled?: unknown;
}

export async function PATCH(request: Request) {
  let parsed: PatchBody;
  try {
    parsed = (await request.json()) as PatchBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const key = typeof parsed.key === 'string' && parsed.key ? parsed.key : undefined;
  const id = typeof parsed.id === 'string' && parsed.id ? parsed.id : undefined;
  const enabled = parsed.enabled;

  if (typeof parsed.setting === 'string') return saveSetting(key, parsed.setting);

  if (typeof enabled !== 'boolean') {
    return NextResponse.json(
      { error: 'enabled (boolean) is required' },
      { status: 400 }
    );
  }
  if (!key && !id) {
    return NextResponse.json(
      { error: 'Provide a key or id to identify the automation' },
      { status: 400 }
    );
  }

  try {
    const sb = supabaseServer();
    let query = sb.from('automations').update({ enabled });
    query = id ? query.eq('id', id) : query.eq('key', key as string);

    const { data, error } = await query.select('*').maybeSingle();
    if (error) throw error;
    if (!data) {
      return NextResponse.json({ error: 'Automation not found' }, { status: 404 });
    }

    return NextResponse.json({ ok: true, automation: data as Automation });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to update automation';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

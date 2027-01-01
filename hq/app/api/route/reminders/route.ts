// Records which morning texts Jett sent. It never sends anything.
//
// POST   { ids: string[] } -> { ok }   appointment ids he texted
// DELETE { ids: string[] } -> { ok }   (undo)
//
// Staff only: middleware requires a signed in session for this path.

import { NextResponse } from 'next/server';
import { MORNING_TEXT_TYPE } from '@/lib/morning-reminder';
import { supabaseServer } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function readIds(request: Request): Promise<string[] | null> {
  const body = (await request.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = body?.ids;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100) return null;
  return ids.every((id) => typeof id === 'string') ? Array.from(new Set(ids as string[])) : null;
}

export async function POST(request: Request) {
  const ids = await readIds(request);
  if (!ids) return bad('Bad request');
  const sb = supabaseServer();
  const [appts, logged] = await Promise.all([
    sb.from('appointments').select('id, customer_id').in('id', ids),
    sb.from('notifications').select('appointment_id').eq('type', MORNING_TEXT_TYPE).in('appointment_id', ids),
  ]);
  if (appts.error || logged.error) return bad('Could not save that. Try again.', 500);

  // A double tap must not log the same text twice.
  const done = new Set(((logged.data ?? []) as { appointment_id: string }[]).map((n) => n.appointment_id));
  const rows = ((appts.data ?? []) as { id: string; customer_id: string }[])
    .filter((a) => !done.has(a.id))
    .map((a) => ({
      customer_id: a.customer_id,
      appointment_id: a.id,
      type: MORNING_TEXT_TYPE,
      channel: 'sms',
      status: 'sent',
      sent_at: new Date().toISOString(),
    }));
  if (rows.length) {
    const { error } = await sb.from('notifications').insert(rows);
    if (error) return bad('Could not save that. Try again.', 500);
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  const ids = await readIds(request);
  if (!ids) return bad('Bad request');
  const { error } = await supabaseServer()
    .from('notifications')
    .delete()
    .eq('type', MORNING_TEXT_TYPE)
    .in('appointment_id', ids);
  if (error) return bad('Could not undo that.', 500);
  return NextResponse.json({ ok: true });
}

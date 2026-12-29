// Records what Jett did with a drafted client text. It never sends anything.
//
// POST   { customer_id, kind, action: 'sent' | 'skip', message? } -> { ok, id }
// DELETE { id } -> { ok }   (undo)
//
// Staff only: middleware requires a signed in session for this path.

import { NextResponse } from 'next/server';
import { CLIENT_TEXT_KINDS, type ClientTextKind } from '@/lib/client-texts';
import { supabaseServer } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const kind = body?.kind as ClientTextKind;
  if (typeof body?.customer_id !== 'string' || !CLIENT_TEXT_KINDS.includes(kind)) return bad('Bad request');
  if (body.action !== 'sent' && body.action !== 'skip') return bad('Bad request');
  const sb = supabaseServer();

  // A double tap must not count as two texts.
  const { data: recent, error: readError } = await sb
    .from('notifications')
    .select('id')
    .eq('customer_id', body.customer_id)
    .eq('type', kind)
    .gte('created_at', new Date(Date.now() - 12 * 3600_000).toISOString())
    .limit(1);
  if (readError) return bad('Could not save that. Try again.', 500);
  if ((recent ?? []).length > 0) return bad('Already saved today.', 409);

  const { data, error } = await sb
    .from('notifications')
    .insert({
      customer_id: body.customer_id,
      type: kind,
      channel: 'sms',
      message: typeof body.message === 'string' ? body.message.slice(0, 500) : null,
      status: body.action === 'sent' ? 'sent' : 'dismissed',
      sent_at: new Date().toISOString(),
    })
    .select('id')
    .single();
  if (error) return bad('Could not save that. Try again.', 500);
  return NextResponse.json({ ok: true, id: (data as { id: string }).id });
}

export async function DELETE(request: Request) {
  const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
  if (typeof body?.id !== 'string') return bad('Bad request');
  // Only something saved moments ago, and only these kinds.
  const { data, error } = await supabaseServer()
    .from('notifications')
    .delete()
    .eq('id', body.id)
    .in('type', CLIENT_TEXT_KINDS)
    .gte('created_at', new Date(Date.now() - 3600_000).toISOString())
    .select('id');
  if (error || !data?.length) return bad('Could not undo that.', 409);
  return NextResponse.json({ ok: true });
}

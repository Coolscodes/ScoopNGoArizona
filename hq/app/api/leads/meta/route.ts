// Meta instant form leads, pushed in by Zapier or Make.
//
//   POST /api/leads/meta   (X-Lead-Secret: <META_LEAD_WEBHOOK_SECRET>)
//     -> 200 { ok: true, lead_id, duplicate }
//     -> 400 malformed payload, 401 bad secret, 500 not saved (safe to retry)
//
// Middleware exempts this path from the staff login, so the secret is the only
// gate. Needs migration 006. Mapping and dedupe live in lib/meta-lead.ts.

import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase';
import { notifyNewMetaLead, parseMetaLead, saveMetaLead } from '@/lib/meta-lead';

export const dynamic = 'force-dynamic';

const MAX_BODY_CHARS = 32_000;

function authorized(request: Request): boolean {
  const secret = process.env.META_LEAD_WEBHOOK_SECRET;
  if (!secret) {
    console.error('leads/meta: META_LEAD_WEBHOOK_SECRET is not set, rejecting');
    return false; // fail closed
  }
  // Hashing gives equal lengths, which timingSafeEqual requires.
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(request.headers.get('x-lead-secret') ?? ''), digest(secret));
}

export async function POST(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_CHARS) {
    return NextResponse.json({ ok: false, error: 'Payload is too large' }, { status: 400 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = parseMetaLead(body);
  if (!parsed.ok) {
    return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  }

  let saved: { id: string; duplicate: boolean };
  try {
    saved = await saveMetaLead(supabaseServer(), parsed.lead);
  } catch (err) {
    console.error('leads/meta: save failed', (err as { message?: string })?.message ?? err);
    return NextResponse.json({ ok: false, error: 'Could not save lead' }, { status: 500 });
  }

  if (!saved.duplicate) {
    // The host that took this request is HQ. NEXT_PUBLIC_BASE_URL is not used
    // because other routes treat it as possibly being the marketing site.
    await notifyNewMetaLead({
      ...parsed.lead.alert,
      hqUrl: `${new URL(request.url).origin}/leads#lead-${saved.id}`,
    });
  }

  return NextResponse.json({ ok: true, lead_id: saved.id, duplicate: saved.duplicate });
}

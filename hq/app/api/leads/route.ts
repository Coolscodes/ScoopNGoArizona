// Workstream 4, Leads API (collection).
//   GET   /api/leads?status=          -> 200 { leads: Lead[] }
//   PATCH /api/leads                   -> update status OR convert-to-client
//     { id, status }                   -> 200 { lead }            (status update)
//     { id, followup: {...} }          -> 200 { lead, prev }      (see saveFollowup)
//     { id, action: 'convert' }        -> 200 { lead, customer }  (creates a customer)

import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase';
import { todayISO } from '@/lib/format';
import {
  afterLater,
  afterLink,
  afterReplied,
  afterSent,
  isFollowupStep,
  nextText,
  tracksFollowup,
  type FollowupPatch,
} from '@/lib/lead-followup';
import { addDaysISO, isISODate } from '@/lib/signup-plan';
import type { Lead, Customer, LeadStatus } from '@/lib/types';

export const dynamic = 'force-dynamic';

const STATUSES: LeadStatus[] = ['new', 'contacted', 'converted', 'lost'];

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const status = (searchParams.get('status') || '').trim();
  try {
    const sb = supabaseServer();
    let query = sb.from('leads').select('*').order('created_at', { ascending: false });
    if (status && STATUSES.includes(status as LeadStatus)) {
      query = query.eq('status', status);
    }
    const { data, error } = await query;
    if (error) throw error;
    return NextResponse.json({ leads: (data ?? []) as Lead[] });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load leads';
    return NextResponse.json({ error: message, leads: [] }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const id = typeof body.id === 'string' ? body.id : '';
  if (!id) {
    return NextResponse.json({ error: 'id is required' }, { status: 400 });
  }

  const sb = supabaseServer();

  // Load the lead first (needed for both paths).
  const { data: leadRow, error: loadErr } = await sb
    .from('leads')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (loadErr) {
    return NextResponse.json({ error: loadErr.message }, { status: 500 });
  }
  if (!leadRow) {
    return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
  }
  const lead = leadRow as Lead;

  // --- Convert to client -------------------------------------------------
  if (body.action === 'convert') {
    try {
      // Reuse an already-linked customer if one exists (idempotent).
      const { data: existing } = await sb
        .from('customers')
        .select('*')
        .eq('lead_id', id)
        .maybeSingle();

      let customer = existing as Customer | null;
      if (!customer) {
        const { data: inserted, error: insErr } = await sb
          .from('customers')
          .insert({
            lead_id: lead.id,
            first_name: lead.first_name,
            last_name: lead.last_name,
            phone: lead.phone,
            email: lead.email,
            zip: lead.zip,
            service_type: normalizeServiceType(lead.service_type),
            active: true,
          })
          .select('*')
          .single();
        if (insErr) throw insErr;
        customer = inserted as Customer;
      }

      const { data: updatedLead, error: updErr } = await sb
        .from('leads')
        .update({ status: 'converted' })
        .eq('id', id)
        .select('*')
        .single();
      if (updErr) throw updErr;

      return NextResponse.json({ lead: updatedLead as Lead, customer });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to convert lead';
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  // --- Follow-up ----------------------------------------------------------
  if (body.followup !== undefined) return saveFollowup(lead, body.followup);

  // --- Status update -----------------------------------------------------
  const status = typeof body.status === 'string' ? body.status : '';
  if (!STATUSES.includes(status as LeadStatus)) {
    return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
  }
  try {
    const { data, error } = await sb
      .from('leads')
      .update({ status })
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw error;
    return NextResponse.json({ lead: data as Lead });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to update lead';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// What Jett tapped on the Follow up today list:
//   { action: 'sent', kind, step }   the text he confirms he sent
//   { action: 'link' }               he sent them the signup link
//   { action: 'replied' }            they answered
//   { action: 'later', on }          they asked us to come back on a date
//   { action: 'lost' }               stop for good
//   { action: 'undo', prev }         put back what an earlier call returned
async function saveFollowup(lead: Lead, input: unknown): Promise<NextResponse> {
  const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
  if (typeof input !== 'object' || input === null) return bad('Invalid follow-up');
  if (!tracksFollowup(lead)) return bad('Run migration 007 first', 409);
  const f = input as Record<string, unknown>;
  const today = todayISO();

  const prev: FollowupPatch = {
    status: lead.status,
    followup_step: lead.followup_step ?? 0,
    followup_at: lead.followup_at ?? null,
    followup_state: lead.followup_state ?? 'active',
    followup_on: lead.followup_on ?? null,
  };

  let patch: FollowupPatch;
  if (f.action === 'undo') {
    const p = readPatch(f.prev);
    if (!p || lead.status === 'converted') return bad('Nothing to undo');
    patch = p;
  } else {
    if (lead.status !== 'new' && lead.status !== 'contacted') return bad('This lead is closed', 409);
    if (f.action === 'sent') {
      // A double tap or a stale page must not skip a step.
      const next = nextText(lead, today);
      if (!next || next.kind !== f.kind || next.step !== f.step) {
        return bad('This lead already moved on', 409);
      }
      patch = afterSent(lead, next, today, new Date());
    } else if (f.action === 'link') {
      patch = afterLink(lead, today, new Date());
    } else if (f.action === 'replied') {
      patch = afterReplied(lead, today);
    } else if (f.action === 'lost') {
      patch = { ...prev, status: 'lost' };
    } else if (f.action === 'later') {
      if (!isISODate(f.on) || f.on <= today || f.on > addDaysISO(today, 366)) {
        return bad('Pick a date in the next year');
      }
      patch = afterLater(lead, f.on);
    } else {
      return bad('Invalid follow-up');
    }
  }

  const { data, error } = await supabaseServer()
    .from('leads')
    .update(patch)
    .eq('id', lead.id)
    .select('*')
    .single();
  if (error) return bad(error.message, 500);
  return NextResponse.json({ lead: data as Lead, prev });
}

function readPatch(raw: unknown): FollowupPatch | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const p = raw as FollowupPatch;
  const ok =
    STATUSES.includes(p.status) &&
    isFollowupStep(p.followup_step) &&
    ['active', 'replied', 'waiting'].includes(p.followup_state) &&
    (p.followup_on === null || isISODate(p.followup_on)) &&
    (p.followup_at === null || Number.isFinite(Date.parse(String(p.followup_at))));
  if (!ok) return null;
  return {
    status: p.status,
    followup_step: p.followup_step,
    followup_at: p.followup_at,
    followup_state: p.followup_state,
    followup_on: p.followup_on,
  };
}

// Map a free-text lead service_type onto the customer ServiceType enum where possible.
function normalizeServiceType(raw?: string): Customer['service_type'] {
  const s = (raw ?? '').toLowerCase();
  if (s.includes('bi') || s.includes('every other')) return 'Bi-Weekly';
  if (s.includes('one') || s.includes('once') || s.includes('single')) return 'One-Time';
  if (s.includes('week')) return 'Weekly';
  return undefined;
}

// Turning a Meta lead into a row in `leads`. Shared by the webhook
// (/api/leads/meta) and the CSV backfill (scripts/import-meta-leads.ts) so both
// map, flag and dedupe identically.
//
// NOTES FORMAT
// ============
// The leads table has no source, address or city column, so those go in notes,
// joined with " | ". Two readers depend on that shape:
//   parseLeadNotes() reads "City answer: X" up to the next pipe
//   /api/cron/meta-leads finds leads it already has by the "meta:<id>" marker
// Pipes inside answers are replaced, so an answer can never fake a segment.

import type { SupabaseClient } from '@supabase/supabase-js';
import { alertHtml, alertSms, alertSubject, alertText, type LeadAlert } from './lead-alert';
import { phoneLooksFake } from './lead-reply';
import { sendEmail } from './resend';
import { isOutOfArea } from './service-area';

const DEFAULT_ALERT_EMAIL = 'jettbrown44@gmail.com'; // same as the Meta poller
const ALERT_TIMEOUT_MS = 8000;

const MAX_LENGTH = {
  meta_lead_id: 64,
  full_name: 200,
  phone: 40,
  email: 254,
  zip: 200, // free text on some forms, whole addresses have shown up here
  city: 200,
  address: 300,
  dog_count: 200,
  frequency: 200,
  campaign_name: 300,
  ad_name: 300,
  form_name: 300,
  created_time: 64,
} as const;

type Field = keyof typeof MAX_LENGTH;
const FIELDS = Object.keys(MAX_LENGTH) as Field[];

export interface MetaLeadInput {
  metaId: string | null;
  alert: LeadAlert;
  row: Record<string, string>;
}

export type ParseResult = { ok: true; lead: MetaLeadInput } | { ok: false; error: string };

// One line, no control characters, no pipes.
function clean(s: string): string {
  return s
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\|/g, '/')
    .replace(/\s+/g, ' ')
    .trim();
}

// Multiple choice answers arrive as option keys: "every_other_week".
function humanize(s: string): string {
  return s.replace(/_/g, ' ').trim();
}

// "san_tan_valley" and "gilbert" both end up in texts to the customer.
function placeName(s: string): string {
  const name = humanize(s);
  return name === name.toLowerCase() ? name.replace(/\b[a-z]/g, (c) => c.toUpperCase()) : name;
}

function parseTime(raw: string): string | null {
  const t = /^\d{10}$/.test(raw) ? Number(raw) * 1000 : new Date(raw).getTime();
  if (!Number.isFinite(t) || t > Date.now() + 5 * 60_000) return null;
  return new Date(t).toISOString();
}

export function parseMetaLead(body: unknown): ParseResult {
  const fail = (error: string): ParseResult => ({ ok: false, error });
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return fail('Body must be a JSON object');
  }
  const input = body as Record<string, unknown>;

  const f = {} as Record<Field, string>;
  const tooLong = new Set<Field>();
  for (const key of FIELDS) {
    const value = input[key] ?? '';
    if (typeof value !== 'string' && typeof value !== 'number') {
      return fail(`${key} must be a string`);
    }
    // Meta ids can exceed what a JSON number holds, which would silently change
    // the last digits and break dedupe.
    if (typeof value === 'number' && !Number.isSafeInteger(value)) {
      return fail(`${key} must be sent as a string, the number is too large to be exact`);
    }
    f[key] = clean(String(value));
    if (f[key].length > MAX_LENGTH[key]) {
      if (key === 'phone' || key === 'email') {
        tooLong.add(key);
        f[key] = f[key].slice(0, MAX_LENGTH[key]);
        continue;
      }
      return fail(`${key} is too long (max ${MAX_LENGTH[key]} characters)`);
    }
  }

  // Meta's CSV export prefixes some values: l:123, p:+1480..., z:85295.
  const metaId = f.meta_lead_id.replace(/^l:/i, '');
  const phone = f.phone.replace(/^p:/i, '').trim();
  const zip = f.zip.replace(/^z:/i, '').trim();

  if (metaId && !/^[A-Za-z0-9_-]+$/.test(metaId)) {
    return fail('meta_lead_id may only contain letters, numbers, dashes and underscores');
  }
  // A bad phone or email must not cost us the lead. The typed value goes in notes
  // and the column stays empty, so nothing tries to text or email it.
  const digits = phone.replace(/\D/g, '').length;
  const badPhone =
    Boolean(phone) &&
    (tooLong.has('phone') || !/^[+\d\s().-]+$/.test(phone) || digits < 7 || digits > 15);
  const badEmail =
    Boolean(f.email) &&
    (tooLong.has('email') || !/^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/.test(f.email));
  const email = badEmail ? '' : f.email;
  // An entirely blank lead means the Zap mapping is wrong, so say so.
  if (!f.full_name && !phone && !f.email) {
    return fail('At least one of full_name, phone or email is required');
  }

  const [first = '', ...rest] = f.full_name.split(' ');
  const last = rest.join(' ');
  // Same labels the website form uses ("2 dogs").
  const dogs = /^\d+\+?$/.test(f.dog_count)
    ? `${f.dog_count} ${f.dog_count === '1' ? 'dog' : 'dogs'}`
    : humanize(f.dog_count);
  const frequency = humanize(f.frequency);
  const city = placeName(f.city);
  const createdAt = f.created_time ? parseTime(f.created_time) : null;
  const suspectPhone = badPhone || (Boolean(phone) && phoneLooksFake(phone));

  const extras = Object.entries(input)
    .filter(([key, v]) => !(key in MAX_LENGTH) && v !== null && v !== undefined && v !== '')
    .map(([key, v]) => {
      const text = clean(typeof v === 'object' ? JSON.stringify(v) : String(v));
      return text && `${humanize(clean(key))}: ${text}`;
    });

  const notes = [
    // "Lead source:" is the label website leads already carry.
    `Lead source: ${['Meta Lead Ads', f.campaign_name, f.ad_name].filter(Boolean).join(' / ')}`,
    f.form_name && `Form: ${f.form_name}`,
    f.address && `Service address: ${[f.address, zip].filter(Boolean).join(', ')}`,
    city && `City answer: ${city}`,
    isOutOfArea(zip) && `OUT OF SERVICE AREA (${zip})`,
    suspectPhone && `Phone looks invalid (${phone})`,
    badEmail && `Email looks invalid (${f.email})`,
    f.created_time && !createdAt && `Submitted: ${f.created_time}`,
    ...extras,
    metaId && `meta:${metaId}`,
  ]
    .filter(Boolean)
    .join(' | ');

  return {
    ok: true,
    lead: {
      metaId: metaId || null,
      alert: {
        createdAt: createdAt ?? new Date().toISOString(),
        first,
        last,
        email,
        phone,
        zip,
        city,
        dogs,
        frequency,
        suspectPhone: suspectPhone || !phone,
        campaign: f.campaign_name,
      },
      row: {
        first_name: first,
        last_name: last,
        phone: badPhone ? '' : phone,
        email,
        zip,
        dogs,
        service_type: frequency,
        notes,
        status: 'new',
        ...(createdAt ? { created_at: createdAt } : {}),
        ...(metaId ? { meta_lead_id: metaId } : {}),
      },
    },
  };
}

/** The HQ id of a lead we already have for this Meta id, or null. */
export async function findMetaLead(sb: SupabaseClient, metaId: string): Promise<string | null> {
  const { data, error } = await sb
    .from('leads')
    .select('id')
    .eq('meta_lead_id', metaId)
    .limit(1);
  if (error) throw error;
  if (data?.[0]) return data[0].id as string;

  // Leads saved by the poller only carry the marker in notes. The LIKE can match
  // a longer id, so confirm the exact segment here.
  const marker = `meta:${metaId}`;
  const { data: marked, error: markedErr } = await sb
    .from('leads')
    .select('id, notes')
    .ilike('notes', `%${marker}%`);
  if (markedErr) throw markedErr;
  const hit = (marked ?? []).find((l) =>
    String(l.notes ?? '').split('|').some((part) => part.trim() === marker)
  );
  return hit ? (hit.id as string) : null;
}

export async function saveMetaLead(
  sb: SupabaseClient,
  lead: MetaLeadInput
): Promise<{ id: string; duplicate: boolean }> {
  if (lead.metaId) {
    const existing = await findMetaLead(sb, lead.metaId);
    if (existing) return { id: existing, duplicate: true };
  }

  const { data, error } = await sb.from('leads').insert(lead.row).select('id').single();
  if (error) {
    // Two deliveries at the same instant both pass the check above. The unique
    // index stops the second one, which is a duplicate and not a failure.
    if (error.code === '23505' && lead.metaId) {
      const existing = await findMetaLead(sb, lead.metaId);
      if (existing) return { id: existing, duplicate: true };
    }
    throw error;
  }
  return { id: data.id as string, duplicate: false };
}

/** Email (and carrier text) the owner. Never throws: the lead is already saved. */
export async function notifyNewMetaLead(alert: LeadAlert): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const sends = [
      sendEmail({
        to: [process.env.LEAD_ALERT_EMAIL || DEFAULT_ALERT_EMAIL],
        subject: alertSubject(alert),
        text: alertText(alert),
        html: alertHtml(alert),
        reply_to: alert.email || undefined,
      }),
    ];
    const sms = process.env.LEAD_ALERT_SMS_EMAIL;
    if (sms) sends.push(sendEmail({ to: [sms], subject: 'New lead', text: alertSms(alert) }));

    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), ALERT_TIMEOUT_MS);
    });
    const results = await Promise.race([Promise.all(sends), timeout]);
    if (results.includes(false)) console.error('leads/meta: lead saved but an alert did not send');
  } catch (err) {
    console.error('leads/meta: lead saved but the alert failed', err);
  } finally {
    clearTimeout(timer);
  }
}

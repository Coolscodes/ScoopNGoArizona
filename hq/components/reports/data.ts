// Reports data layer, Reports & Insights module.
// Shared by the /reports server component and the /api/reports route handler
// so both return identical numbers. Server-only: it calls supabaseServer(),
// which throws if ever run in the browser (the service-role key must never
// ship to the client). Only imported by a server component and a route handler.
//
// READ-ONLY: this module never inserts/updates/deletes any row.

import { supabaseServer } from '@/lib/supabase';
import type { Customer } from '@/lib/types';
import { isSignedUp } from '@/lib/card-hold';
import { todayISO } from '@/lib/format';
import { countVisitsByWeek } from '@/lib/visits';

export interface HeadlineMetrics {
  activeClients: number; // with a card on file or a payment made
  waitingOnCard: number; // active, but neither yet, so left out of the MRR
  mrrEstimate: number;
  collectedThisMonth: number;
  outstandingAR: number;
}

export interface MonthlyRevenuePoint {
  month: string; // e.g. "Feb"
  total: number;
}

export interface ArAgingBucket {
  label: string; // e.g. "0-14d"
  total: number;
}

export interface LeadFunnelData {
  counts: Record<'new' | 'contacted' | 'converted' | 'lost', number>;
  total: number;
  conversionRate: number; // 0-100
}

export interface WeeklyVisitPoint {
  weekStart: string; // YYYY-MM-DD (Monday)
  count: number;
  issues: number;
}

export interface WeeklyRevenuePoint {
  weekStart: string; // YYYY-MM-DD (Monday)
  total: number;
  visits: number;
}

export interface ClientRevenue {
  customerId: string;
  name: string;
  total: number;
}

export interface ReportsData {
  headline: HeadlineMetrics;
  monthlyRevenue: MonthlyRevenuePoint[];
  arAging: ArAgingBucket[];
  leadFunnel: LeadFunnelData;
  weeklyVisits: WeeklyVisitPoint[];
  weeklyRevenue: WeeklyRevenuePoint[];
  clientRevenue: ClientRevenue[];
  // True when no data store is reachable (placeholder env / query error).
  // The UI still renders gracefully; this just lets callers know it's empty-by-default.
  degraded: boolean;
}

// Defensive wrapper: never throw, always resolve to an array. The DB may be
// empty or the env keys may be placeholders, reports must not crash.
async function safeRows<T>(
  run: () => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<{ rows: T[]; ok: boolean }> {
  try {
    const { data, error } = await run();
    if (error) return { rows: [], ok: false };
    return { rows: data ?? [], ok: true };
  } catch {
    return { rows: [], ok: false };
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function fullName(c: { first_name?: string; last_name?: string } | null | undefined): string {
  if (!c) return 'Unknown client';
  const name = `${c.first_name ?? ''} ${c.last_name ?? ''}`.trim();
  return name || 'Unknown client';
}

// Estimate visits/month for a client based on frequency_weeks, falling back to
// the service_type label when frequency is missing.
function visitsPerMonth(c: Pick<Customer, 'frequency_weeks' | 'service_type'>): number {
  if (c.frequency_weeks === 1) return 4.33;
  if (c.frequency_weeks === 2) return 2.17;
  if (c.frequency_weeks && c.frequency_weeks > 0) return 4.33 / c.frequency_weeks;

  const type = (c.service_type ?? '').toLowerCase();
  if (type.includes('bi-weekly') || type.includes('biweekly') || type.includes('bi weekly')) {
    return 2.17;
  }
  if (type.includes('weekly')) return 4.33;
  return 0; // one-time / unknown, don't count toward recurring MRR
}

// UTC-safe start-of-month string (YYYY-MM-01).
function monthStartISO(monthsAgo: number, ref: Date = new Date()): { iso: string; label: string } {
  const d = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - monthsAgo, 1));
  const iso = d.toISOString().slice(0, 10);
  const label = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  return { iso, label };
}

// Monday of the week containing `ref`, UTC-safe, as YYYY-MM-DD.
function mondayOfWeek(ref: Date): string {
  const d = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate()));
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diffToMon);
  return d.toISOString().slice(0, 10);
}

function addDaysISO(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00.000Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetween(a: Date, b: Date): number {
  return Math.floor((a.getTime() - b.getTime()) / (1000 * 60 * 60 * 24));
}

export async function getReportsData(): Promise<ReportsData> {
  const sb = supabaseServer();
  const now = new Date();
  // The Phoenix calendar day, so Sunday evening is not already next week.
  const today = new Date(`${todayISO()}T00:00:00Z`);

  // Window bounds computed up front so all queries can run in parallel.
  const sixMonthsAgoStart = monthStartISO(5, today).iso; // oldest of the 6 months we show
  const eightWeeksAgoStart = addDaysISO(mondayOfWeek(today), -7 * 7); // oldest of the 8 weeks we show

  const [
    customersRes,
    paymentsAllRes,
    invoicesUnpaidRes,
    leadsRes,
    completedVisitsRes,
    flaggedLogsRes,
    invoicesAllRes,
  ] = await Promise.all([
    safeRows<Customer>(() => sb.from('customers').select('*').eq('active', true)),
    safeRows<{ amount: number | null; paid_at: string | null; invoice_id: string }>(() =>
      sb
        .from('payments')
        .select('amount, paid_at, invoice_id')
        .gte('paid_at', sixMonthsAgoStart)
    ),
    safeRows<{
      id: string;
      customer_id: string;
      amount: number | null;
      status: string;
      created_at: string;
      due_date: string | null;
    }>(() =>
      sb
        .from('invoices')
        .select('id, customer_id, amount, status, created_at, due_date')
        .in('status', ['sent', 'overdue'])
    ),
    safeRows<{ id: string; status: string }>(() => sb.from('leads').select('id, status')),
    // Visits are counted by the day they were scheduled for, not the moment
    // Done was pressed. See lib/visits.ts.
    safeRows<{ id: string; scheduled_at: string }>(() =>
      sb
        .from('appointments')
        .select('id, scheduled_at')
        .eq('status', 'completed')
        .gte('scheduled_at', eightWeeksAgoStart)
    ),
    safeRows<{ appointment_id: string | null }>(() =>
      sb.from('service_logs').select('appointment_id').eq('issue_flagged', true)
    ),
    // All invoices: paid ones are the source of truth for revenue. Legacy
    // charges (pre-payments-table) exist ONLY as paid invoices, so computing
    // revenue from the payments table alone undercounts.
    safeRows<{
      id: string;
      customer_id: string;
      amount: number | null;
      status: string;
      period_start: string | null;
      created_at: string;
    }>(() =>
      sb.from('invoices').select('id, customer_id, amount, status, period_start, created_at')
    ),
  ]);

  const degraded =
    !customersRes.ok &&
    !paymentsAllRes.ok &&
    !invoicesUnpaidRes.ok &&
    !leadsRes.ok &&
    !completedVisitsRes.ok &&
    !invoicesAllRes.ok;

  // ---- Headline metrics ----
  const everPaid = new Set(
    invoicesAllRes.rows.filter((i) => i.status === 'paid' && Number(i.amount) > 0).map((i) => i.customer_id)
  );
  const signedUp = customersRes.rows.filter((c) => isSignedUp(c, everPaid));
  const activeClients = signedUp.length;
  const waitingOnCard = customersRes.rows.length - activeClients;

  const mrrEstimate = signedUp.reduce((sum, c) => {
    const price = Number(c.price_per_visit) || 0;
    return sum + price * visitsPerMonth(c);
  }, 0);

  // Revenue source of truth: PAID invoices. The payments table only exists in
  // the new schema, so legacy charges are paid invoices with no payments row.
  // When a payment row exists we use its paid_at as the revenue date; otherwise
  // fall back to the invoice's period_start, then created_at.
  const paidAtByInvoice = new Map<string, string>();
  for (const p of paymentsAllRes.rows) {
    if (p.paid_at) paidAtByInvoice.set(p.invoice_id, p.paid_at);
  }
  const paidInvoices = invoicesAllRes.rows.filter((i) => i.status === 'paid');
  const revenueDate = (inv: (typeof paidInvoices)[number]): string =>
    paidAtByInvoice.get(inv.id) ?? inv.period_start ?? inv.created_at ?? '';

  const monthStartThis = monthStartISO(0, today).iso;
  const collectedThisMonth = paidInvoices
    .filter((i) => revenueDate(i) >= monthStartThis)
    .reduce((sum, i) => sum + (Number(i.amount) || 0), 0);

  const outstandingAR = invoicesUnpaidRes.rows.reduce(
    (sum, i) => sum + (Number(i.amount) || 0),
    0
  );

  // ---- Monthly revenue (last 6 calendar months of paid invoices) ----
  const months = Array.from({ length: 6 }, (_, i) => monthStartISO(5 - i, today));
  const monthTotals = new Map<string, number>(months.map((m) => [m.iso, 0]));
  for (const inv of paidInvoices) {
    const date = revenueDate(inv);
    if (!date) continue;
    const bucket = months
      .slice()
      .reverse()
      .find((m) => date >= m.iso);
    if (bucket) {
      monthTotals.set(bucket.iso, (monthTotals.get(bucket.iso) ?? 0) + (Number(inv.amount) || 0));
    }
  }
  const monthlyRevenue: MonthlyRevenuePoint[] = months.map((m) => ({
    month: m.label,
    total: round2(monthTotals.get(m.iso) ?? 0),
  }));

  // ---- A/R aging (unpaid invoices bucketed by age since created_at) ----
  const agingBuckets: ArAgingBucket[] = [
    { label: '0-14d', total: 0 },
    { label: '15-30d', total: 0 },
    { label: '31-60d', total: 0 },
    { label: '60d+', total: 0 },
  ];
  for (const inv of invoicesUnpaidRes.rows) {
    const created = inv.created_at ? new Date(inv.created_at) : now;
    const age = Math.max(0, daysBetween(now, created));
    const amount = Number(inv.amount) || 0;
    let idx = 3;
    if (age <= 14) idx = 0;
    else if (age <= 30) idx = 1;
    else if (age <= 60) idx = 2;
    agingBuckets[idx].total += amount;
  }
  for (const b of agingBuckets) b.total = round2(b.total);

  // ---- Lead funnel ----
  const counts = { new: 0, contacted: 0, converted: 0, lost: 0 };
  for (const lead of leadsRes.rows) {
    const status = lead.status as keyof typeof counts;
    if (status in counts) counts[status]++;
  }
  const totalLeads = leadsRes.rows.length;
  const conversionRate = totalLeads > 0 ? round2((counts.converted / totalLeads) * 100) : 0;

  // ---- Weekly visits (completed visits by service day, last 8 weeks) ----
  const weekStarts = Array.from({ length: 8 }, (_, i) =>
    addDaysISO(mondayOfWeek(today), -7 * (7 - i))
  );
  const weekBuckets = countVisitsByWeek(
    completedVisitsRes.rows,
    new Set(flaggedLogsRes.rows.flatMap((l) => (l.appointment_id ? [l.appointment_id] : [])))
  );
  const weeklyVisits: WeeklyVisitPoint[] = weekStarts.map((w) => ({
    weekStart: w,
    count: weekBuckets.get(w)?.count ?? 0,
    issues: weekBuckets.get(w)?.issues ?? 0,
  }));

  // ---- Weekly revenue (same 8 weeks, so the two charts read side by side) ----
  // Credited to the week SERVICED (invoice period_start), not the day the money
  // arrived. That is what makes it comparable to the visit count above it: nine
  // visits and $187.50 are the same week's work. The monthly chart answers the
  // other question, when cash landed, and uses the payment date instead.
  const revenueByWeek = new Map<string, number>(weekStarts.map((w) => [w, 0]));
  for (const inv of paidInvoices) {
    if (!inv.period_start) continue;
    const bucket = revenueByWeek.get(inv.period_start);
    if (bucket === undefined) continue;
    revenueByWeek.set(inv.period_start, bucket + (Number(inv.amount) || 0));
  }
  const weeklyRevenue: WeeklyRevenuePoint[] = weekStarts.map((w) => ({
    weekStart: w,
    total: round2(revenueByWeek.get(w) ?? 0),
    visits: weekBuckets.get(w)?.count ?? 0,
  }));

  // ---- Client revenue (lifetime collected = all-time PAID invoices) ----
  // Every client appears, not a top slice. Ranking only the top few hid clients
  // who were merely tied: Lindsay, Matthew and Paula all sat at $195 and two of
  // them fell off an arbitrary cutoff.
  const totalsByCustomer = new Map<string, number>();
  for (const inv of paidInvoices) {
    totalsByCustomer.set(
      inv.customer_id,
      (totalsByCustomer.get(inv.customer_id) ?? 0) + (Number(inv.amount) || 0)
    );
  }
  // An active client who has never been invoiced still belongs on the list, at $0.
  for (const c of customersRes.rows) {
    if (!totalsByCustomer.has(c.id)) totalsByCustomer.set(c.id, 0);
  }

  const customerIds = Array.from(totalsByCustomer.keys());
  const namesById = new Map<string, string>();
  if (customerIds.length > 0) {
    const custRes = await safeRows<{
      id: string;
      first_name?: string;
      last_name?: string;
    }>(() => sb.from('customers').select('id, first_name, last_name').in('id', customerIds));
    for (const c of custRes.rows) namesById.set(c.id, fullName(c));
  }

  const clientRevenue: ClientRevenue[] = Array.from(totalsByCustomer.entries())
    .map(([customerId, total]) => ({
      customerId,
      name: namesById.get(customerId) ?? 'Unknown client',
      total: round2(total),
    }))
    // Name breaks ties, so equal earners keep a stable order run to run.
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  return {
    headline: {
      activeClients,
      waitingOnCard,
      mrrEstimate: round2(mrrEstimate),
      collectedThisMonth: round2(collectedThisMonth),
      outstandingAR: round2(outstandingAR),
    },
    monthlyRevenue,
    arAging: agingBuckets,
    leadFunnel: {
      counts,
      total: totalLeads,
      conversionRate,
    },
    weeklyVisits,
    weeklyRevenue,
    clientRevenue,
    degraded,
  };
}

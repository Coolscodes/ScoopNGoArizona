'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  DragDropContext,
  Droppable,
  Draggable,
  type DropResult,
} from '@hello-pangea/dnd';
import { Button, EmptyState, Modal, StatusPill, Avatar, Select, useToast, cn } from '@/components/ui';
import { fullName, initials, phone, money } from '@/lib/format';
import { allDoneText, daySummary, payState, textUrl, type StopMoney } from '@/lib/route-day';
import { NextStop } from './NextStop';
import { OptimizeRoute } from './OptimizeRoute';
import { TimeLeft } from './TimeLeft';
import { DayStats } from './DayStats';
import { shrinkPhoto } from './shrinkPhoto';

export interface RouteStop extends StopMoney {
  id: string;
  customer_id: string;
  scheduled_at: string;
  status: 'scheduled' | 'completed' | 'skipped' | 'cancelled';
  route_position: number | null;
  service_type: string | null;
  notes: string | null;
  customer: {
    id: string;
    first_name: string;
    last_name?: string;
    address?: string;
    city?: string;
    zip?: string;
    phone?: string;
    gate_code?: string;
    yard_notes?: string;
    email?: string;
  } | null;
  dog_count: number;
  flags: string[];
  auto_charge: boolean;
}

// Charge outcome returned by PATCH /api/route when a stop is marked done
// (charge-on-completion for opted-in clients).
interface ChargeOutcome {
  attempted: boolean;
  reason?: string;
  result?:
    | { name: string; status: 'charged'; amount: number }
    | { name: string; status: 'skipped' | 'failed'; reason: string };
}

function addressLine(c: RouteStop['customer']): string {
  if (!c) return 'No address on file';
  const parts = [c.address, c.city, c.zip].filter(Boolean);
  return parts.length ? parts.join(', ') : 'No address on file';
}

function chargeFailed(charge: ChargeOutcome | null): boolean {
  return Boolean(charge?.attempted && charge.result?.status === 'failed');
}

function doneMessage(
  next: RouteStop['status'],
  noCharge: boolean,
  charge: ChargeOutcome | null
): string {
  if (next === 'skipped') return 'Stop skipped';
  if (next === 'scheduled') return 'Stop reopened';
  if (noCharge) return 'Stop marked done, no charge';
  if (charge?.attempted && charge.result) {
    const r = charge.result;
    if (r.status === 'charged') return `Stop marked done, charged ${money(r.amount)}`;
    if (r.status === 'failed') return `Stop done, but card charge failed: ${r.reason}`;
    return `Stop marked done, charge skipped: ${r.reason}`;
  }
  return 'Stop marked done';
}

// Flags that read as a warning get a red badge; the rest are neutral/amber.
function flagClass(flag: string): string {
  const f = flag.toLowerCase();
  if (f.includes('aggress') || f.startsWith('do not') || f.includes('hazard')) {
    return 'bg-[#ffebee] text-danger';
  }
  return 'bg-[#fff8e1] text-[#f57f17]';
}

export function RouteList({
  date,
  week,
  initialStops,
  activeCustomers,
}: {
  date: string;
  week: { start: string; label: string };
  initialStops: RouteStop[];
  activeCustomers: { id: string; name: string }[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [stops, setStops] = useState<RouteStop[]>(initialStops);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [adding, setAdding] = useState(false);
  const [pickId, setPickId] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [justDoneId, setJustDoneId] = useState<string | null>(null);
  const [charging, setCharging] = useState<RouteStop | null>(null);
  const [chargeBusy, setChargeBusy] = useState(false);
  // Stops finished as "no charge" here, so we never turn around and offer to charge them.
  const [paidElsewhere, setPaidElsewhere] = useState<string[]>([]);
  const [jumpedId, setJumpedId] = useState<string | null>(null);
  useEffect(() => {
    if (!jumpedId) return;
    const timer = setTimeout(() => setJumpedId(null), 2500);
    return () => clearTimeout(timer);
  }, [jumpedId]);
  // The order before Optimize, for its Undo button.
  const [beforeOptimize, setBeforeOptimize] = useState<string[] | null>(null);

  // Keep local state in sync when the server re-renders (e.g. after add-stop).
  // Not mid-save: an auto refresh would briefly put a finished stop back up.
  const savingRef = useRef(false);
  savingRef.current = savingId !== null;
  useEffect(() => {
    if (!savingRef.current) setStops(initialStops);
  }, [initialStops]);

  // Dragging normally saves the client's usual order too. Once a day has been
  // optimized, its order is a one off, so later drags stay on that day.
  const oneOffKey = `route-optimized-${date}`;
  function isOneOff(): boolean {
    try {
      return localStorage.getItem(oneOffKey) === '1';
    } catch {
      return beforeOptimize !== null;
    }
  }
  function setOneOff(on: boolean) {
    try {
      if (on) localStorage.setItem(oneOffKey, '1');
      else localStorage.removeItem(oneOffKey);
    } catch {
      // Private browsing. The undo state above still covers this visit.
    }
  }

  // Put the unfinished stops in the given order. Finished and skipped stops keep
  // their places ahead of them. This day only.
  async function applyOrder(ids: string[], undo: boolean): Promise<boolean> {
    const byId = new Map(stops.map((s) => [s.id, s]));
    const listed = new Set(ids);
    const picked = ids.flatMap((id) => byId.get(id) ?? []);
    const next = [...stops.filter((s) => !listed.has(s.id)), ...picked].map((s, i) => ({ ...s, route_position: i + 1 }));
    const before = stops.map((s) => s.id);
    setReordering(true);
    try {
      const res = await fetch('/api/route', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reorder', date, order: next.map((s) => s.id), standing: false }),
      });
      if (!res.ok || res.redirected) throw new Error('reorder failed');
      setStops(next);
      setBeforeOptimize(undo ? null : before);
      setOneOff(!undo);
      toast(undo ? 'Back to your order' : 'Route optimized');
      return true;
    } catch {
      toast('Could not save the new order', 'error');
      return false;
    } finally {
      setReordering(false);
    }
  }

  async function persistOrder(ordered: RouteStop[]) {
    setReordering(true);
    try {
      const res = await fetch('/api/route', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reorder',
          date,
          order: ordered.map((s) => s.id),
          standing: !isOneOff(),
        }),
      });
      if (!res.ok) throw new Error('reorder failed');
      toast('Route order saved');
    } catch {
      toast('Could not save the new order', 'error');
    } finally {
      setReordering(false);
    }
  }

  function onDragEnd(result: DropResult) {
    const { source, destination } = result;
    if (!destination || destination.index === source.index) return;
    const next = Array.from(stops);
    const [moved] = next.splice(source.index, 1);
    next.splice(destination.index, 0, moved);
    const renumbered = next.map((s, i) => ({ ...s, route_position: i + 1 }));
    setStops(renumbered);
    void persistOrder(renumbered);
  }

  async function setStatus(
    stop: RouteStop,
    next: RouteStop['status'],
    noCharge = false,
    photo: File | null = null
  ) {
    const prevStatus = stop.status;
    setSavingId(stop.id);
    // With a photo, wait for the upload before moving on: the card holds the
    // only copy, so a failed send must leave it there to try again.
    if (!photo) setStops((prev) => prev.map((s) => (s.id === stop.id ? { ...s, status: next } : s)));
    try {
      const res = photo
        ? await fetch('/api/visits', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              appointmentId: stop.id,
              customer_id: stop.customer_id,
              no_charge: noCharge,
              photo: await shrinkPhoto(photo),
            }),
          })
        : await fetch('/api/route', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'status', id: stop.id, status: next, no_charge: noCharge }),
          });
      // A lapsed login redirects to the login page, which answers 200.
      if (!res.ok || res.redirected) throw new Error('status failed');
      setStops((prev) => prev.map((s) => (s.id === stop.id ? { ...s, status: next } : s)));
      setJustDoneId(next === 'completed' ? stop.id : null);
      setPaidElsewhere((prev) => [
        ...prev.filter((id) => id !== stop.id),
        ...(next === 'completed' && noCharge ? [stop.id] : []),
      ]);
      const data = (await res.json().catch(() => ({}))) as {
        charge?: ChargeOutcome | null;
        paidThisWeek?: boolean;
        billing?: { message: string | null } | null;
        billingError?: boolean;
      };
      toast(doneMessage(next, noCharge, data.charge ?? null), chargeFailed(data.charge ?? null) ? 'error' : undefined);
      if (data.charge?.attempted) router.refresh();
      if (data.billing?.message) {
        toast(data.billing.message, 'info');
        router.refresh();
      }
      if (data.billingError) toast('The visit saved, but its bill did not update. Check their client page.', 'error');
      // Undo cannot un-charge: if their week is already paid, say so.
      if (next !== 'completed' && data.paidThisWeek) {
        toast('Heads up: this week was already charged. Undo does not refund, handle any refund in Stripe.', 'info');
      }
    } catch {
      setStops((prev) => prev.map((s) => (s.id === stop.id ? { ...s, status: prevStatus } : s)));
      toast(photo ? 'Could not save the photo. Try again, or remove it and tap Done.' : 'Could not update the stop', 'error');
    } finally {
      setSavingId(null);
    }
  }

  async function chargeStop(stop: RouteStop, amount: number) {
    setChargeBusy(true);
    try {
      const res = await fetch('/api/charge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_ids: [stop.customer_id],
          amounts: { [stop.customer_id]: amount },
          weeks: { [stop.customer_id]: week.start },
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        results?: { status: string; amount?: number; reason?: string }[];
        error?: string;
      } | null;
      const r = data?.results?.[0];
      if (!res.ok || !r) throw new Error(data?.error);
      if (r.status === 'charged') {
        const paid = { status: 'paid', amount: r.amount ?? amount, method: 'card' };
        setStops((prev) => prev.map((s) => (s.customer_id === stop.customer_id ? { ...s, invoice: paid } : s)));
        toast(`Charged ${money(paid.amount)}`);
      } else {
        toast(`Not charged. ${r.reason ?? ''}`.trim(), 'error');
      }
      setCharging(null);
    } catch (err) {
      // The charge may have gone through before the signal dropped, so check
      // rather than invite a second try. The server also refuses a paid week.
      toast((err instanceof Error && err.message) || 'Lost connection. Check if it shows Paid before trying again.', 'error');
      setCharging(null);
    } finally {
      setChargeBusy(false);
      router.refresh();
    }
  }

  async function addStop() {
    if (!pickId) return;
    setAddBusy(true);
    try {
      const res = await fetch('/api/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, customer_id: pickId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Could not add stop', 'error');
        return;
      }
      toast(data.duplicate ? 'Already on this day' : 'Stop added');
      setPickId('');
      setAdding(false);
      router.refresh();
    } catch {
      toast('Could not add stop', 'error');
    } finally {
      setAddBusy(false);
    }
  }

  const onRoute = new Set(stops.map((s) => s.customer_id));
  const addable = activeCustomers.filter((c) => !onRoute.has(c.id));
  const day = daySummary(stops);
  const unfinished = stops.filter((s) => s.status === 'scheduled');
  const nextIndex = stops.findIndex((s) => s.status === 'scheduled');
  const next = nextIndex >= 0 ? stops[nextIndex] : null;
  const justDone = stops.find((s) => s.id === justDoneId && s.status === 'completed') ?? null;
  const doneTextUrl = textUrl(justDone?.customer?.phone, allDoneText(justDone?.customer?.first_name));
  const chargingPay = charging && payState(charging);

  // Bring a stop into view and outline it for a moment.
  function jumpTo(id: string) {
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(`stop-${id}`)?.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
    setJumpedId(id);
  }

  function chargeButton(stop: RouteStop) {
    const pay = payState(stop);
    if (stop.status !== 'completed') return null;
    if (pay.kind === 'paid') return <span className="text-sm text-brand font-heading font-bold px-1">Paid</span>;
    if (pay.kind !== 'chargeable' || paidElsewhere.includes(stop.id)) return null;
    return (
      <Button variant="primary" size="sm" disabled={chargeBusy} onClick={() => setCharging(stop)}>
        Charge {money(pay.amount)}
      </Button>
    );
  }

  return (
    <div>
      <TimeLeft date={date} stops={stops} />
      {stops.length > 0 && (
        <DayStats stops={stops} chargeButton={chargeButton} paidElsewhere={paidElsewhere} onJump={jumpTo} />
      )}

      {justDone && (
        <div className="bg-brand-light rounded-card p-3 mb-3 flex items-center gap-2 flex-wrap" role="status">
          <span className="font-heading font-bold text-ink flex-1 basis-[9rem]">
            {justDone.customer ? fullName(justDone.customer) : 'Stop'} is done
          </span>
          {doneTextUrl && (
            <a
              href={doneTextUrl}
              className="inline-flex items-center min-h-[40px] px-3 rounded-[7px] border-2 border-brand text-brand font-heading font-bold text-[0.82rem]"
            >
              Text all done
            </a>
          )}
          {chargeButton(justDone)}
        </div>
      )}

      {next ? (
        <NextStop
          key={next.id}
          stop={next}
          number={nextIndex + 1}
          busy={savingId === next.id}
          onDone={({ photo, noCharge }) => setStatus(next, 'completed', noCharge, photo)}
          onSkip={() => setStatus(next, 'skipped')}
        />
      ) : day.total > 0 && (
        <div className="bg-brand-dark text-white rounded-card p-5 mb-4">
          <h2 className="font-heading font-black text-xl">That&apos;s every stop</h2>
          <p className="text-white/80 mt-1">
            {day.done} done, {money(day.earned)} earned.
            {day.toCollect > 0 ? ` ${money(day.toCollect)} still to collect.` : ' Nothing left to collect.'}
          </p>
        </div>
      )}

      <Modal
        open={Boolean(charging)}
        onClose={() => !chargeBusy && setCharging(null)}
        title={charging?.customer ? `Charge ${fullName(charging.customer)}?` : 'Charge?'}
      >
        {charging && chargingPay?.kind === 'chargeable' && (
          <>
            <p className="font-heading font-black text-3xl">{money(chargingPay.amount)}</p>
            <p className="text-sm text-muted mt-1">Card on file, week of {week.label}.</p>
            <p className="text-sm text-muted mt-1">
              {charging.customer?.email
                ? `The receipt goes to ${charging.customer.email}.`
                : 'No email saved, so the receipt comes to you.'}
            </p>
            <div className="flex gap-2 mt-5">
              <Button variant="primary" disabled={chargeBusy} onClick={() => chargeStop(charging, chargingPay.amount)}>
                {chargeBusy ? 'Charging…' : `Charge ${money(chargingPay.amount)}`}
              </Button>
              <Button disabled={chargeBusy} onClick={() => setCharging(null)}>Cancel</Button>
            </div>
          </>
        )}
      </Modal>

      <div className="flex items-center justify-between mb-3 gap-3 flex-wrap">
        <span className="text-sm text-muted">
          All stops
          {reordering && ' · saving order…'}
        </span>
        {adding ? (
          <div className="flex items-center gap-2">
            <Select value={pickId} onChange={(e) => setPickId(e.target.value)} className="w-48 py-1.5">
              <option value="">Add a client…</option>
              {addable.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
            <Button variant="primary" size="sm" disabled={!pickId || addBusy} onClick={addStop}>
              {addBusy ? 'Adding…' : 'Add'}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setAdding(false)}>Cancel</Button>
          </div>
        ) : (
          <div className="flex items-center gap-2 flex-wrap">
            {beforeOptimize && (
              <Button variant="ghost" size="sm" className="min-h-[40px]" disabled={reordering} onClick={() => applyOrder(beforeOptimize, true)}>
                Undo optimize
              </Button>
            )}
            {unfinished.length > 1 && (
              <OptimizeRoute
                date={date}
                stops={unfinished.map((s) => ({ id: s.id, name: s.customer ? fullName(s.customer) : 'Unknown client' }))}
                onApply={(ids) => applyOrder(ids, false)}
              />
            )}
            <Button variant="outline" size="sm" className="min-h-[40px]" onClick={() => setAdding(true)}>+ Add stop</Button>
          </div>
        )}
      </div>

      {stops.length === 0 ? (
        <EmptyState
          title="No stops scheduled"
          hint="No visits for this day yet. Use “Add stop”, or the nightly generator will create upcoming appointments."
        />
      ) : (
        <DragDropContext onDragEnd={onDragEnd}>
          <Droppable droppableId="route">
            {(provided) => (
              <ul ref={provided.innerRef} {...provided.droppableProps} className="flex flex-col gap-2">
                {stops.map((stop, index) => {
                  const dimmed = stop.status === 'completed' || stop.status === 'skipped';
                  const cust = stop.customer;
                  return (
                    // The handle is a <button>, which the library refuses to drag
                    // from unless this is set. Only the handle starts a drag.
                    <Draggable key={stop.id} draggableId={stop.id} index={index} disableInteractiveElementBlocking>
                      {(dp, snapshot) => (
                        <li
                          id={`stop-${stop.id}`}
                          ref={dp.innerRef}
                          {...dp.draggableProps}
                          className={cn(
                            'bg-white rounded-card border border-line flex items-center gap-3 p-3 transition-shadow flex-wrap',
                            snapshot.isDragging && 'shadow-lg border-brand',
                            dimmed && 'opacity-70',
                            jumpedId === stop.id && 'border-brand ring-2 ring-brand opacity-100'
                          )}
                        >
                          <button
                            type="button"
                            aria-label="Drag to reorder"
                            {...dp.dragHandleProps}
                            className="text-muted hover:text-brand cursor-grab active:cursor-grabbing px-1 shrink-0"
                          >
                            <svg width="14" height="20" viewBox="0 0 14 20" fill="currentColor" aria-hidden>
                              <circle cx="4" cy="4" r="1.6" /><circle cx="10" cy="4" r="1.6" />
                              <circle cx="4" cy="10" r="1.6" /><circle cx="10" cy="10" r="1.6" />
                              <circle cx="4" cy="16" r="1.6" /><circle cx="10" cy="16" r="1.6" />
                            </svg>
                          </button>

                          <div className="font-heading font-black text-brand-dark w-6 text-center shrink-0">
                            {index + 1}
                          </div>

                          <Avatar initials={initials(cust ?? undefined)} />

                          <div className="min-w-0 flex-1 basis-[12rem]">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-heading font-bold text-ink truncate">
                                {cust ? fullName(cust) : 'Unknown customer'}
                              </span>
                              <StatusPill status={stop.status} />
                              {stop.flags.map((f) => (
                                <span
                                  key={f}
                                  className={cn('text-[0.68rem] px-2 py-0.5 rounded-full font-heading font-bold', flagClass(f))}
                                >
                                  {f}
                                </span>
                              ))}
                            </div>
                            <div className="text-sm text-muted truncate">{addressLine(cust)}</div>
                            <div className="text-[0.78rem] text-muted mt-0.5 flex items-center gap-2 flex-wrap">
                              <span>{stop.dog_count} dog{stop.dog_count === 1 ? '' : 's'}</span>
                              {cust?.gate_code && (<><span aria-hidden>·</span><span>gate {cust.gate_code}</span></>)}
                              {stop.service_type && (<><span aria-hidden>·</span><span>{stop.service_type}</span></>)}
                              {cust?.phone && (<><span aria-hidden>·</span><span>{phone(cust.phone)}</span></>)}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end ml-auto">
                            {stop.status === 'scheduled' ? (
                              <>
                                <Button variant="primary" size="sm" disabled={savingId === stop.id} onClick={() => setStatus(stop, 'completed')}>
                                  {stop.auto_charge ? 'Done + charge' : 'Mark done'}
                                </Button>
                                {stop.auto_charge && (
                                  <Button variant="outline" size="sm" disabled={savingId === stop.id} onClick={() => setStatus(stop, 'completed', true)}>
                                    Done, no charge
                                  </Button>
                                )}
                                <Button variant="outline" size="sm" disabled={savingId === stop.id} onClick={() => setStatus(stop, 'skipped')}>
                                  Skip
                                </Button>
                              </>
                            ) : (
                              <>
                                {chargeButton(stop)}
                                <Button variant="ghost" size="sm" disabled={savingId === stop.id} onClick={() => setStatus(stop, 'scheduled')}>
                                  Undo
                                </Button>
                              </>
                            )}
                          </div>
                        </li>
                      )}
                    </Draggable>
                  );
                })}
                {provided.placeholder}
              </ul>
            )}
          </Droppable>
        </DragDropContext>
      )}
    </div>
  );
}

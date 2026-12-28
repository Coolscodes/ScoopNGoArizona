// Stripe webhook, handles payment completion events
export const config = { api: { bodyParser: false } };

const SUPABASE_URL = 'https://emvqtgsjdbyaionxguhq.supabase.co';

async function getRawBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => data += chunk);
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

async function supabase(path, method, body) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: {
      'apikey': process.env.SUPABASE_SERVICE_KEY,
      'Authorization': `Bearer ${process.env.SUPABASE_SERVICE_KEY}`,
      'Content-Type': 'application/json',
      'Prefer': method === 'POST' ? 'return=representation' : 'return=minimal',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

// Same as supabase(), but a rejected request throws instead of passing quietly.
async function supabaseOrThrow(path, method, body) {
  const res = await supabase(path, method, body);
  if (!res.ok) throw new Error(`${method} ${path.split('?')[0]}: HTTP ${res.status} ${await res.text()}`);
  return res;
}

const addDays = (iso, days) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const dayLabel = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// Puts a paid HQ signup on the books: one paid invoice per covered week, plus a
// payments row for each week that cost money. This mirrors coveredVisits() in
// hq/lib/signup-plan.ts and bookCoveredWeeks() in hq/lib/signup-booking.ts. This
// site deploys separately from HQ and cannot import them, so change them
// together (hq/tests/signup-webhook.test.ts compares the two).
//
// Safe to run twice: money already recorded and weeks already paid are skipped.
async function bookSignupWeeks(session, customerId, piId) {
  const meta = session.metadata || {};
  const covered = Math.max(0, parseInt(meta.covered_visits) || 0);
  if (!covered || !/^\d{4}-\d{2}-\d{2}$/.test(meta.first_visit || '')) return;
  const free = Math.min(covered, Math.max(0, parseInt(meta.free_visits) || 0));
  const totalCents = Math.round((parseFloat(meta.signup_amount) || (session.amount_total || 0) / 100) * 100);

  // Visits can be moved to other weeks after booking, so go by the payment
  // itself and not only by which weeks look paid.
  const seen = await (await supabaseOrThrow(`payments?notes=like.*${piId}*&select=amount`, 'GET')).json();
  const seenCents = seen.reduce((sum, p) => sum + Math.round(Number(p.amount) * 100), 0);
  if (totalCents > 0 && seenCents >= totalCents) return;

  const customers = await (
    await supabaseOrThrow(`customers?id=eq.${customerId}&select=frequency_weeks`, 'GET')
  ).json();
  if (!customers[0]) {
    console.error('stripe-webhook: paid signup for a client no longer in HQ:', customerId, piId);
    return;
  }
  const freq = customers[0].frequency_weeks > 0 ? customers[0].frequency_weeks : 1;

  const invoices = await (
    await supabaseOrThrow(`invoices?customer_id=eq.${customerId}&select=id,status,period_start`, 'GET')
  ).json();

  const paidCount = covered - free;
  const eachCents = paidCount ? Math.floor(totalCents / paidCount) : 0;
  const label = `$${(totalCents / 100).toFixed(2)} signup`;

  for (let i = 0; i < covered; i++) {
    const visitDate = addDays(meta.first_visit, i * freq * 7);
    const weekday = new Date(`${visitDate}T00:00:00Z`).getUTCDay(); // 0 is Sunday
    const start = addDays(visitDate, weekday === 0 ? -6 : 1 - weekday);
    const end = addDays(start, 6);
    const rows = invoices.filter((inv) => inv.period_start === start);
    if (rows.some((inv) => inv.status === 'paid')) continue;

    const isFree = i < free;
    // The last paid week takes any leftover cents.
    const cents = isFree ? 0 : i === covered - 1 ? totalCents - eachCents * (paidCount - 1) : eachCents;
    const amount = cents / 100;
    const week = `Week of ${dayLabel(start)} to ${dayLabel(end)}, ${start.slice(0, 4)}`;
    const fields = {
      amount,
      status: 'paid',
      notes: isFree ? `${week}, first visit free (signup offer)` : `${week}, prepaid in the ${label}`,
      stripe_payment_intent_id: piId,
    };

    let invoiceId = rows[0]?.id;
    if (invoiceId) {
      await supabaseOrThrow(`invoices?id=eq.${invoiceId}`, 'PATCH', fields);
    } else {
      const created = await (
        await supabaseOrThrow('invoices', 'POST', {
          customer_id: customerId,
          due_date: visitDate,
          period_start: start,
          period_end: end,
          ...fields,
        })
      ).json();
      invoiceId = created[0].id;
    }

    if (amount > 0) {
      try {
        await supabaseOrThrow('payments', 'POST', {
          invoice_id: invoiceId,
          amount,
          method: 'card',
          paid_at: new Date().toISOString(),
          notes: `${label}, Stripe ${piId}`,
        });
      } catch (err) {
        // Reopen the week, or the retry would see it as paid and skip it.
        await supabase(`invoices?id=eq.${invoiceId}`, 'PATCH', { status: 'sent' });
        throw err;
      }
    }
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();

  const rawBody = await getRawBody(req);
  const sig = req.headers['stripe-signature'];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  // Verify Stripe signature
  if (webhookSecret) {
    try {
      const crypto = await import('crypto');
      const parts = sig.split(',').reduce((acc, part) => {
        const [k, v] = part.split('=');
        acc[k] = v;
        return acc;
      }, {});
      const payload = `${parts.t}.${rawBody}`;
      const expected = crypto.createHmac('sha256', webhookSecret).update(payload).digest('hex');
      if (expected !== parts.v1) return res.status(400).json({ error: 'Invalid signature' });
    } catch {
      return res.status(400).json({ error: 'Signature verification failed' });
    }
  }

  let event;
  try { event = JSON.parse(rawBody); } catch { return res.status(400).json({ error: 'Invalid JSON' }); }

  // Most reliable: setup_intent.succeeded fires with payment_method directly on the object
  if (event.type === 'setup_intent.succeeded') {
    const si = event.data.object;
    const customerId = si.metadata?.customer_id;
    const pmId = si.payment_method;
    const stripeCustomerId = si.customer;

    if (customerId && pmId && stripeCustomerId) {
      // Set as default payment method on the Stripe customer
      await fetch(`https://api.stripe.com/v1/customers/${stripeCustomerId}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.STRIPE_SECRET_KEY}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: `invoice_settings[default_payment_method]=${pmId}`,
      });
      // Save to Supabase
      await supabase(`customers?id=eq.${customerId}`, 'PATCH', {
        stripe_payment_method_id: pmId,
        stripe_customer_id: stripeCustomerId,
      });
    }
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const {
      invoice_id, plan, dogs, deodorizer, haul_away, customer_name, customer_id,
      paid_visits, intro_visits, free_first_cleanup, cadence, per_visit_cents,
    } = session.metadata || {};

    // Fallback: also handle setup via checkout session in case setup_intent.succeeded isn't subscribed
    if (session.mode === 'setup' && customer_id && session.setup_intent) {
      const siRes = await fetch(`https://api.stripe.com/v1/setup_intents/${session.setup_intent}`, {
        headers: { 'Authorization': `Bearer ${process.env.STRIPE_SECRET_KEY}` },
      });
      const si = await siRes.json();
      if (si.payment_method) {
        await fetch(`https://api.stripe.com/v1/customers/${session.customer}`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${process.env.STRIPE_SECRET_KEY}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: `invoice_settings[default_payment_method]=${si.payment_method}`,
        });
        await supabase(`customers?id=eq.${customer_id}`, 'PATCH', {
          stripe_payment_method_id: si.payment_method,
          stripe_customer_id: session.customer,
        });
      }
    }

    // HQ signup links (hq/app/api/signup/link) are payment sessions that keep the
    // card via setup_future_usage. Stripe saves it on its side, but HQ reads
    // stripe_payment_method_id from Supabase to know there is a card on file, so
    // copy it over the moment the payment lands, then put the weeks it bought on
    // the books. "Check signup payment" in HQ does the same job by hand.
    if (
      session.mode === 'payment' &&
      session.metadata?.signup === 'true' &&
      session.payment_status === 'paid' &&
      customer_id &&
      session.customer &&
      session.payment_intent
    ) {
      const piId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
      const stripeCustomerId = typeof session.customer === 'string' ? session.customer : session.customer?.id;
      try {
        const piRes = await fetch(`https://api.stripe.com/v1/payment_intents/${piId}`, {
          headers: { 'Authorization': `Bearer ${process.env.STRIPE_SECRET_KEY}` },
        });
        const pi = await piRes.json();
        const pmId = typeof pi.payment_method === 'string' ? pi.payment_method : pi.payment_method?.id;
        if (pmId) {
          await fetch(`https://api.stripe.com/v1/customers/${stripeCustomerId}`, {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${process.env.STRIPE_SECRET_KEY}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: `invoice_settings[default_payment_method]=${pmId}`,
          });
          await supabase(`customers?id=eq.${customer_id}`, 'PATCH', {
            stripe_payment_method_id: pmId,
            stripe_customer_id: stripeCustomerId,
          });
        }
      } catch {
        // The money is in either way. "Check signup payment" in HQ saves the card too.
      }
      try {
        await bookSignupWeeks(session, customer_id, piId);
      } catch (err) {
        // A failure status makes Stripe send the event again later. Nothing below
        // runs for these sessions, and weeks already booked are skipped.
        console.error('stripe-webhook: paid signup NOT booked in HQ:', piId, err.message);
        return res.status(500).json({ error: 'Signup weeks not booked' });
      }
    }

    // 1. Mark invoice paid (admin-generated payment links) AND record the
    // payment itself so the books show how and when the money arrived.
    if (invoice_id) {
      const piId =
        typeof session.payment_intent === 'string'
          ? session.payment_intent
          : session.payment_intent?.id || null;
      await supabase(`invoices?id=eq.${invoice_id}`, 'PATCH', {
        status: 'paid',
        ...(piId ? { stripe_payment_intent_id: piId } : {}),
      });
      const amountPaid =
        typeof session.amount_total === 'number' ? session.amount_total / 100 : null;
      if (amountPaid) {
        await supabase('payments', 'POST', {
          invoice_id,
          amount: amountPaid,
          method: 'card',
          paid_at: new Date().toISOString(),
          notes: piId ? `Stripe payment link ${piId}` : 'Stripe payment link',
        });
      }
    }

    // 2. Auto-create customer when someone subscribes online
    if (plan && !invoice_id) {
      const stripeCustomerId = session.customer;
      const email = session.customer_details?.email || '';
      const phone = session.customer_details?.phone || '';
      const name = session.customer_details?.name || customer_name || '';
      const [firstName, ...rest] = name.split(' ');
      const lastName = rest.join(' ');

      // Service address collected at checkout (billing_address_collection: 'required')
      const addr = session.customer_details?.address || {};
      const street = [addr.line1, addr.line2].filter(Boolean).join(', ');

      // "When should we do your first cleanup?" dropdown answered at checkout
      const firstCleanValue = (session.custom_fields || []).find((f) => f.key === 'first_cleanup')?.dropdown?.value;
      const firstCleanLabel = {
        asap: 'As soon as possible',
        thisweek: 'Later this week',
        nextweek: 'Next week',
        flexible: 'Flexible, text to schedule',
      }[firstCleanValue] || '';

      const planLabel = { weekly: 'Weekly', biweekly: 'Bi-Weekly', monthly: 'Monthly', onetime: 'One-Time' }[plan] || plan;
      const isOneTime = plan === 'onetime';
      const dogCount = parseInt(dogs) || 1;
      const hasDeod = deodorizer === 'true';
      const hasHaul = haul_away === 'true';

      // Checkout never asks for an exact date, so the visits are booked from the client
      // page in HQ once the first day is agreed (hq/lib/website-purchase.ts).
      const paidVisits  = parseInt(paid_visits) || 0;
      const introVisits = parseInt(intro_visits) || paidVisits;
      const freeFirst   = free_first_cleanup === 'true';
      const perVisit    = per_visit_cents ? `$${(parseInt(per_visit_cents) / 100).toFixed(0)}` : '';
      const amountPaidLabel = typeof session.amount_total === 'number' ? `$${(session.amount_total / 100).toFixed(2)}` : 'see Stripe';
      const introLine = isOneTime
        ? 'Booked one-time cleanup online via Stripe (paid).'
        : `Paid intro block online via Stripe: ${introVisits} visit${introVisits > 1 ? 's' : ''}${freeFirst ? ` (first cleanup FREE + ${paidVisits} prepaid)` : ''}.`;

      // Keep the card that just paid as the customer's default so the ongoing subscription
      // can be created later without asking for it again.
      let savedPmId = null;
      if (!isOneTime && stripeCustomerId && session.payment_intent) {
        const piId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
        try {
          const piRes = await fetch(`https://api.stripe.com/v1/payment_intents/${piId}`, {
            headers: { 'Authorization': `Bearer ${process.env.STRIPE_SECRET_KEY}` },
          });
          const pi = await piRes.json();
          savedPmId = pi.payment_method || null;
          if (savedPmId) {
            await fetch(`https://api.stripe.com/v1/customers/${stripeCustomerId}`, {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${process.env.STRIPE_SECRET_KEY}`,
                'Content-Type': 'application/x-www-form-urlencoded',
              },
              body: `invoice_settings[default_payment_method]=${savedPmId}`,
            });
          }
        } catch {
          savedPmId = null; // card still charged, it just has to be picked manually later
        }
      }

      // Create customer record. Every key here must be a real column on customers:
      // one unknown key makes Supabase reject the whole row, which is how a paid
      // signup went missing from HQ in Dec 2026. Stripe can deliver the same event
      // twice, so a customer already saved for this checkout is left alone.
      let customerId = null;
      let alreadySaved = false;
      let saveError = '';
      try {
        if (stripeCustomerId) {
          const found = await supabase(`customers?stripe_customer_id=eq.${stripeCustomerId}&select=id`, 'GET');
          const rows = found.ok ? await found.json() : [];
          if (rows[0]) { customerId = rows[0].id; alreadySaved = true; }
        }
        if (!alreadySaved) {
          const custRes = await supabase('customers', 'POST', {
            first_name: firstName || 'Online',
            last_name: lastName || 'Subscriber',
            email,
            phone,
            address: street,
            city: addr.city || '',
            zip: addr.postal_code || '',
            service_type: planLabel,
            active: true,
            ...(isOneTime ? {} : {
              frequency_weeks: { weekly: 1, biweekly: 2, monthly: 4 }[plan] || 1,
              ...(per_visit_cents ? { price_per_visit: parseInt(per_visit_cents) / 100 } : {}),
            }),
            ...(stripeCustomerId ? { stripe_customer_id: stripeCustomerId } : {}),
            ...(savedPmId ? { stripe_payment_method_id: savedPmId } : {}),
            yard_notes: `${introLine} ${dogCount} dog${dogCount > 1 ? 's' : ''}${hasDeod ? ' + deodorizer' : ''}${hasHaul ? ' + HAUL AWAY, take the waste with you' : ''}.${firstCleanLabel ? ` First cleanup: ${firstCleanLabel}.` : ''} Address is the card billing address, confirm where the yard is.`,
          });
          const custData = await custRes.json().catch(() => null);
          customerId = Array.isArray(custData) ? custData[0]?.id || null : null;
          if (!customerId) saveError = custData?.message || `HTTP ${custRes.status}`;
        }
      } catch (err) {
        saveError = err.message || 'unknown error';
      }
      if (saveError) console.error('stripe-webhook: paid signup NOT saved to customers:', saveError);

      // Create dog record(s)
      if (customerId && !alreadySaved) {
        for (let i = 0; i < dogCount; i++) {
          await supabase('dogs', 'POST', {
            customer_id: customerId,
            name: dogCount === 1 ? 'Dog' : `Dog ${i + 1}`,
            breed: '',
            notes: '',
          });
        }
      }

      // Send owner notification email
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: 'Scoop N Go Arizona <onboarding@resend.dev>',
          to: 'scoopngoarizona@gmail.com',
          reply_to: email || 'noreply@stripe.com',
          subject: (saveError ? '⚠️ ADD TO HQ BY HAND: ' : '') + (isOneTime
            ? `💰 One-Time Cleanup Booked & Paid: ${name || 'New Client'}`
            : `💳 New Client Paid, Pick First Visit: ${name || 'New Client'} (${planLabel})`),
          text: `
${isOneTime ? 'One-time cleanup booked and PAID online!' : `${planLabel} plan PAID online. Pick their first visit day in HQ.`}

Name:        ${name || 'Unknown'}
Email:       ${email || 'Not provided'}
Phone:       ${phone || 'Not provided'}
Address:     ${[street, addr.city, addr.state, addr.postal_code].filter(Boolean).join(', ') || 'Not provided'}
Plan:        ${planLabel}
Dogs:        ${dogCount}
Deod:        ${hasDeod ? 'Yes' : 'No'}
Haul away:   ${hasHaul ? 'YES, take the waste with you' : 'No'}
First clean: ${firstCleanLabel || 'Not specified'}
Paid today:  ${amountPaidLabel}${isOneTime ? '' : ` (${introVisits} visit${introVisits > 1 ? 's' : ''}${freeFirst ? `, first cleanup free + ${paidVisits} prepaid` : ''})`}

NEXT STEPS
1. Text them to agree on the first day.
2. Open them in HQ and pick that day. HQ books the visit and marks what they paid for.
${isOneTime ? '' : `3. Their intro covers ${introVisits} visit${introVisits > 1 ? 's' : ''}. When those run out, bill them at ${perVisit || 'their per-visit rate'}/visit ${cadence || planLabel.toLowerCase()} from HQ.
4. Card on file: ${savedPmId ? 'saved, so HQ can charge it.' : 'NOT saved automatically, ask for it before the intro runs out.'}
`}
${saveError
  ? `WARNING: they PAID but could NOT be saved to HQ (${saveError}). Add them by hand.`
  : 'They are already in your Clients list in HQ. The address above is their card billing address, so confirm where the yard is.'}
${customerId ? `Open them in HQ: https://hq.scoopngoarizona.com/clients/${customerId}` : 'Log in at https://hq.scoopngoarizona.com'}

Stripe Customer ID: ${stripeCustomerId || 'N/A'}
          `.trim(),
        }),
      });
    }
  }

  return res.status(200).json({ received: true });
}

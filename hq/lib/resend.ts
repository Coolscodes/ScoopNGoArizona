// One place that talks to Resend.
//
// This started as a private helper inside the Meta lead poller. The follow-up
// cadence needs exactly the same call, and copying it a second time is how the
// from address drifts, so it moved here.
//
// Deliberately NOT used by lib/charge-core.ts. That file has its own copy and it
// sits in the payment path, where a shared dependency buys nothing and risks
// something.
//
// The domain scoopngoarizona.com is verified in Resend, so the from address
// below is the one that will not land in spam.

const ENDPOINT = 'https://api.resend.com/emails';
const FROM = 'Scoop N Go Leads <leads@scoopngoarizona.com>';

export interface EmailPayload {
  to: string[];
  subject: string;
  text: string;
  html?: string;
  reply_to?: string;
}

export function isResendConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY);
}

/**
 * Send one email. Returns false rather than throwing on any failure, including
 * a missing API key, because every caller is a cron: one bad send must never
 * abort the rest of the run.
 */
export async function sendEmail(payload: EmailPayload): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return false;

  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, ...payload }),
    });
    return res.ok;
  } catch (err) {
    console.error('resend: send failed', err);
    return false;
  }
}

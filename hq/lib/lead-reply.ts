// Phone checks and tap to send links for leads. The wording of every text lives
// in lib/lead-texts.ts.

// A phone is useless to us if it is all one repeated digit or too short to dial.
// The very first real lead came in as 11111111111, so junk numbers are the norm,
// not the exception, and every caller needs the same answer about them.
export function phoneLooksFake(raw?: string | null): boolean {
  const d = (raw ?? '').replace(/\D/g, '');
  if (d.length < 10) return true;
  // Strip a leading US country code before checking for a repeated digit, so
  // 1-111-111-1111 is caught the same as 111-111-1111.
  const local = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  return /^(\d)\1+$/.test(local);
}

// Meta gives phones back in a few shapes ("+14805551234", "4805551234",
// "(480) 555-1234"). Everything downstream wants E.164. Returns '' when there is
// nothing dialable, which callers use to decide whether to offer a text at all.
export function toE164(raw?: string | null): string {
  const d = (raw ?? '').replace(/\D/g, '');
  if (d.length === 10) return `+1${d}`;
  if (d.length >= 11 && d.length <= 15) return `+${d}`;
  return '';
}

// The dogs answer arrives as "2", "3+", or occasionally "2 dogs" depending on
// whether the form used a dropdown or a free text field.
export function dogPhrase(raw?: string | null): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  if (/dog/i.test(s)) return s.toLowerCase();
  const n = s.match(/^(\d+)\+?$/);
  if (n) return `${s} ${n[1] === '1' ? 'dog' : 'dogs'}`;
  return `${s} dogs`;
}

/**
 * A tap-to-send link that opens Messages with the recipient and the whole body
 * already filled in, so the text goes out from Jett's real number.
 *
 * iOS and macOS Messages want `sms:<number>&body=<text>` (Android would want a
 * `?`). Returns '' for a missing or junk number, so callers hide the button on a
 * bad lead rather than render a link that texts 111-111-1111.
 */
export function smsLink(phone: string | null | undefined, body: string): string {
  if (phoneLooksFake(phone)) return '';
  const to = toE164(phone);
  if (!to) return '';
  return `sms:${to}&body=${encodeURIComponent(body)}`;
}

export function telLink(phone: string | null | undefined): string {
  if (phoneLooksFake(phone)) return '';
  const to = toE164(phone);
  return to ? `tel:${to}` : '';
}

// What a receipt email looks like. Pure: builds the subject, html and text and
// sends nothing. lib/charge-core.ts does the sending.
//
// Email clients ignore most modern CSS, so this is tables and inline styles on
// purpose. Lime is only ever a fill or text on black, never text on the cream
// card, where it is unreadable.

import type { Customer } from './types';
import { BUSINESS_TZ, fullName } from './format';

export interface ReceiptDetails {
  amount: number;
  period: string; // what was paid for, "Week of Jun 29 to Jul 5, 2026" or "January 2027"
  visits?: string; // visit dates covered, when one charge pays for several
  extra?: { label: string; amount: number }; // a tip or extra inside the amount
  test?: boolean; // sample send with no charge behind it, labeled as such
}

const SITE = 'https://www.scoopngoarizona.com';
const TIP_AMOUNTS = [3, 5, 10];

const INK = '#0d0d0d';
const LIME = '#8ecb35';
const PAPER = '#f4f1ea';
const MID = '#5e645b';
const LINE = '#dedacf';
const SANS = "Inter,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";
const DISPLAY = `'Bebas Neue','Arial Narrow',${SANS}`;

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// The site's own tip page, which hands off to Stripe Checkout. The amount is
// only picked in advance; nothing is charged until they pay on Stripe.
function tipUrl(amount?: number): string {
  return `${SITE}/tip?tech=Jett${amount ? `&amount=${amount}` : ''}`;
}

export function renderReceipt(
  c: Customer,
  receipt: ReceiptDetails,
  now: Date = new Date()
): { subject: string; html: string; text: string } {
  const amount = `$${Number(receipt.amount).toFixed(2)}`;
  const paidOn = now.toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric', timeZone: BUSINESS_TZ,
  });
  const name = fullName(c);
  const hasEmail = Boolean(c.email?.trim());

  const details: [string, string][] = [
    ['Service', receipt.period],
    ...(receipt.visits ? [['Visits', receipt.visits] as [string, string]] : []),
    ...(receipt.extra ? [[receipt.extra.label, `$${receipt.extra.amount.toFixed(2)}`] as [string, string]] : []),
    ['Plan', c.service_type || 'Weekly'],
    ['Paid on', paidOn],
    ['Paid with', 'Card on file'],
  ];

  // Without a client email the owner gets this instead, labeled so it is
  // obvious the client never saw it.
  const notes = [
    ...(receipt.test ? ['This is a test. No card was charged and nothing is owed.'] : []),
    ...(hasEmail
      ? []
      : [`${name} did not get this receipt. There is no email saved for them. Add one on their client page in HQ and future receipts will go straight to them.`]),
  ];

  const subject = hasEmail
    ? `${receipt.test ? 'TEST: ' : ''}Your Scoop N Go Arizona receipt, ${amount}`
    : `No email on file for ${name}, receipt not sent: ${receipt.period}`;

  const noteHtml = notes
    .map(
      (n) =>
        `<tr><td style="background:#fff3cd;padding:14px 32px;font-family:${SANS};font-size:14px;line-height:1.5;color:#5c4400;">${esc(n)}</td></tr>`
    )
    .join('');

  const rowHtml = details
    .map(
      ([label, value]) => `<tr>
        <td valign="top" style="padding:12px 12px 12px 0;border-top:1px solid ${LINE};font-family:${SANS};font-size:14px;line-height:1.45;color:${MID};white-space:nowrap;">${label}</td>
        <td valign="top" align="right" style="padding:12px 0;border-top:1px solid ${LINE};font-family:${SANS};font-size:14px;line-height:1.45;font-weight:600;color:${INK};">${esc(value)}</td>
      </tr>`
    )
    .join('');

  const tipButton = (label: string, href: string) =>
    `<td width="25%" style="padding:0 4px;"><a href="${esc(href)}" style="display:block;padding:12px 0;border:1px solid #4a4a4a;border-radius:8px;font-family:${SANS};font-size:15px;font-weight:700;line-height:1.2;text-align:center;text-decoration:none;color:#ffffff;">${label}</a></td>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(subject)}</title>
<style>@import url('https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Caveat:wght@700&family=Inter:wght@400;600;700&display=swap');</style>
</head>
<body style="margin:0;padding:0;background:#e9e6de;">
<div style="display:none;max-height:0;overflow:hidden;">${amount} paid. ${esc(receipt.period)}. Thank you, ${esc(c.first_name)}!</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#e9e6de"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${INK}" style="max-width:560px;background:${INK};border-radius:16px;overflow:hidden;">
  ${noteHtml}
  <tr><td style="padding:32px 28px 26px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td valign="middle" style="font-family:${DISPLAY};font-size:38px;line-height:1.05;font-weight:700;font-synthesis:none;text-transform:uppercase;color:#ffffff;">You're all<br><span style="color:${LIME};">paid up.</span></td>
      <td valign="middle" align="right" width="104"><img src="${SITE}/scoopngo-logo-shield.png" width="104" alt="Scoop N Go Arizona" style="display:block;width:104px;height:auto;border:0;"></td>
    </tr></table>
  </td></tr>
  <tr><td style="padding:0 16px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAPER}" style="background:${PAPER};border-radius:12px;"><tr><td style="padding:28px 24px 24px;">
      <p style="margin:0 0 8px;font-family:${SANS};font-size:17px;font-weight:700;color:${INK};">Hi ${esc(c.first_name)},</p>
      <p style="margin:0 0 24px;font-family:${SANS};font-size:15px;line-height:1.6;color:#2b2e28;">Thanks for trusting us with your yard. Your payment went through, and here's your receipt.</p>
      <p style="margin:0 0 4px;font-family:${SANS};font-size:13px;color:${MID};">Amount paid</p>
      <p style="margin:0 0 20px;font-family:${DISPLAY};font-size:48px;line-height:1;font-weight:700;font-synthesis:none;color:${INK};">${amount}</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rowHtml}</table>
      <p style="margin:20px 0 0;font-family:Caveat,'Bradley Hand','Snell Roundhand',cursive;font-size:32px;line-height:1.1;font-weight:700;color:${INK};">Jett</p>
      <p style="margin:2px 0 0;font-family:${SANS};font-size:13px;color:${MID};">Owner, Scoop N Go Arizona</p>
    </td></tr></table>
  </td></tr>
  <tr><td align="center" style="padding:28px 24px 30px;">
    <p style="margin:0 0 4px;font-family:${SANS};font-size:15px;font-weight:700;color:#ffffff;">Happy with your yard?</p>
    <p style="margin:0 0 16px;font-family:${SANS};font-size:14px;line-height:1.5;color:#b5b8b0;">Tips are never expected, but always appreciated.</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:360px;"><tr>
      ${TIP_AMOUNTS.map((n) => tipButton(`$${n}`, tipUrl(n))).join('')}${tipButton('Other', tipUrl())}
    </tr></table>
  </td></tr>
  <tr><td align="center" bgcolor="${LIME}" style="background:${LIME};padding:16px 12px;font-family:${DISPLAY};font-size:15px;line-height:1.4;font-weight:700;font-synthesis:none;color:${INK};">
    <a href="${SITE}" style="color:${INK};text-decoration:none;white-space:nowrap;">SCOOPNGOARIZONA.COM</a> &nbsp;|&nbsp; <a href="tel:+16026220238" style="color:${INK};text-decoration:none;white-space:nowrap;">602 622 0238</a>
  </td></tr>
</table>
<p style="margin:16px 0 0;font-family:${SANS};font-size:12px;line-height:1.5;color:${MID};">Questions about this receipt? Just reply to this email.</p>
</td></tr></table>
</body>
</html>`;

  const text = [
    ...notes,
    `Hi ${c.first_name},`,
    "Thanks for trusting us with your yard. Your payment went through, and here's your receipt.",
    [`Amount paid: ${amount}`, ...details.map(([l, v]) => `${l}: ${v}`)].join('\n'),
    'Jett\nOwner, Scoop N Go Arizona',
    `Tips are never expected, but always appreciated: ${tipUrl()}`,
    'Questions? Reply to this email or text 602 622 0238.',
  ].join('\n\n');

  return { subject, html, text };
}

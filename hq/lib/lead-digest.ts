// The 7am email: today's follow-up list, one tap per lead. It goes to Jett only.
// Reading it changes nothing; a lead moves on when he marks it sent in HQ.

import { esc } from './lead-alert';
import { fullName } from './format';
import { reasonFor, type Suggestion } from './lead-followup';

export function digestSubject(list: Suggestion[]): string {
  const names = list.slice(0, 2).map((s) => s.lead.first_name || 'a lead');
  const more = list.length - names.length;
  const who = more > 0 ? `${names.join(', ')} and ${more} more` : names.join(' and ');
  return `Text ${who} today`;
}

export function digestText(list: Suggestion[], today: string, hqUrl: string): string {
  const blocks = list.map((s) =>
    [
      `${fullName(s.lead) || 'Unnamed'} (${reasonFor(s, today)})`,
      s.via === 'text' ? s.lead.phone : `${s.lead.email}, no working phone number`,
      s.text,
    ].join('\n')
  );
  return [...blocks, `Mark them sent in HQ: ${hqUrl}/leads`].join('\n\n');
}

// Inline styles only, because Gmail strips <style>.
export function digestHtml(list: Suggestion[], today: string, hqUrl: string): string {
  const cards = list
    .map(
      (s) =>
        `<div style="border-top:1px solid #e2e5db;padding:20px 0">` +
        `<p style="margin:0;font-size:17px;font-weight:700;color:#171a15">${esc(fullName(s.lead) || 'Unnamed')}</p>` +
        `<p style="margin:2px 0 12px;font-size:14px;color:#5e645b">${esc(reasonFor(s, today))}</p>` +
        `<p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#171a15">${esc(s.text)}</p>` +
        `<a href="${esc(s.href)}" style="display:inline-block;background:#446b15;color:#ffffff;` +
        `font-size:16px;font-weight:700;text-decoration:none;padding:12px 24px;border-radius:8px">` +
        `${s.via === 'text' ? 'Text' : 'Email'} ${esc(s.lead.first_name || 'them')}</a>` +
        `</div>`
    )
    .join('');
  return (
    `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:520px;margin:0 auto;padding:24px">` +
    `<h1 style="margin:0 0 16px;font-size:20px;color:#171a15">Follow up today</h1>` +
    cards +
    `<p style="border-top:1px solid #e2e5db;margin:0;padding-top:20px;font-size:14px;color:#5e645b">` +
    `After you text someone, <a href="${esc(hqUrl)}/leads" style="color:#446b15">mark it sent in HQ</a> so the next one is timed right.</p>` +
    `</div>`
  );
}

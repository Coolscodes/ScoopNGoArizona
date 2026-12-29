// Reads the `notes` column on a lead back into its parts.
//
// The Meta and website intakes both pack tracking details into notes, e.g.
//   "Update 12/26: Ghosting | Lead source: Meta Lead Ads / X / Y | Form: Z |
//    City answer: Mesa | OUT OF SERVICE AREA (85041) | meta:123"
// Only the first part is something a person wrote. This separates that from the
// tracking so the inbox can show one and tuck away the other. Anything not
// recognized counts as a human note, so nothing is ever hidden by accident.

export interface HumanNote {
  /** "12/26" when the note was written as "Update 12/26: ..." */
  date: string;
  text: string;
}

export interface ParsedLeadNotes {
  notes: HumanNote[];
  city: string;
  source: string;
  form: string;
  address: string;
}

export function parseLeadNotes(raw?: string | null): ParsedLeadNotes {
  const out: ParsedLeadNotes = { notes: [], city: '', source: '', form: '', address: '' };
  const parts = (raw ?? '')
    .split(/\s*\|\s*|\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  for (const part of parts) {
    const field = part.match(/^(Lead source|Form|City answer|Service address):\s*(.*)$/i);
    if (field) {
      const value = field[2].trim();
      const key = field[1].toLowerCase();
      if (key === 'lead source') out.source = value.replace(/^Meta Lead Ads\s*\/\s*/i, 'Facebook ad: ');
      else if (key === 'form') out.form = value;
      else if (key === 'city answer') out.city = value;
      else out.address = value;
      continue;
    }
    // The id is only for de-duping, and the zip check already flags the area.
    if (/^meta:\d+$/i.test(part) || /^OUT OF SERVICE AREA\b/i.test(part)) continue;

    const update = part.match(/^Update (\d{1,2}\/\d{1,2}):\s*(.+)$/i);
    out.notes.push(update ? { date: update[1], text: update[2] } : { date: '', text: part });
  }
  return out;
}

/** One consistent label for however the form worded the frequency. */
export function frequencyLabel(raw?: string | null): string {
  const s = (raw ?? '').trim();
  const l = s.toLowerCase();
  if (l === 'weekly' || l === 'every week' || l === 'once a week') return 'Weekly';
  if (/one.?time|once/.test(l)) return 'One time';
  if (l.includes('twice')) return 'Twice a week';
  if (/other week|bi.?week/.test(l)) return 'Every other week';
  if (l.includes('month')) return 'Monthly';
  return s;
}

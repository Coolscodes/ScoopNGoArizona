// Reads a Meta Ads Manager leads export into the same shape the webhook takes.

type Row = Record<string, string>;

/** Meta exports are often UTF-16 with tabs, even when the file is named .csv. */
export function decodeExport(buf: Buffer): string {
  const utf16 = buf[0] === 0xff && buf[1] === 0xfe;
  return buf.toString(utf16 ? 'utf16le' : 'utf8').replace(/^\uFEFF/, '');
}

export function parseDelimited(text: string): string[][] {
  const delimiter = text.split(/\r?\n/, 1)[0].includes('\t') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim())) rows.push(row);
    row = [];
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') endRow();
    else if (ch !== '\r') cell += ch;
  }
  if (quoted) throw new Error('The file ends inside a quoted value, it may be cut off');
  endRow();
  return rows;
}

// Meta bookkeeping, not answers from the form.
const IGNORED = new Set([
  'ad_id', 'adset_id', 'campaign_id', 'form_id', 'is_organic', 'lead_status',
]);

const EXACT: Record<string, string> = {
  id: 'meta_lead_id',
  lead_id: 'meta_lead_id',
  meta_lead_id: 'meta_lead_id',
  created_time: 'created_time',
  campaign_name: 'campaign_name',
  ad_name: 'ad_name',
  adset_name: 'adset_name',
  form_name: 'form_name',
  full_name: 'full_name',
  name: 'full_name',
  platform: 'platform',
};

// Question columns are named after the question text, which changes with every
// form, so match on words. Order matters: "how often should we scoop for your
// dogs" is a frequency, and "email_address" is an email.
const PATTERNS: Array<[RegExp, string]> = [
  [/phone/, 'phone'],
  [/email/, 'email'],
  [/zip|post_?code|postal/, 'zip'],
  [/address/, 'address'],
  [/city/, 'city'],
  [/often|frequen/, 'frequency'],
  [/how_many|number_of_dogs|dog_count|^dogs$/, 'dog_count'],
  [/service/, 'frequency'],
];

export function mapHeaders(headers: string[]): Array<string | null> {
  const used = new Set<string>();
  return headers.map((header, i) => {
    const key = header.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (IGNORED.has(key)) return null;
    const field = EXACT[key] ?? PATTERNS.find(([re]) => re.test(key))?.[1];
    // A second column matching the same field is kept as an extra answer.
    let name = field && !used.has(field) ? field : key || `column_${i + 1}`;
    while (used.has(name)) name += '_2';
    used.add(name);
    return name;
  });
}

export function exportToPayloads(text: string): Row[] {
  const [headers, ...rows] = parseDelimited(text);
  if (!headers) return [];
  const fields = mapHeaders(headers);
  return rows.map((cells) => {
    const out: Row = {};
    fields.forEach((field, i) => {
      const value = (cells[i] ?? '').trim();
      if (field && value) out[field] = value;
    });
    if (!out.full_name && (out.first_name || out.last_name)) {
      out.full_name = [out.first_name, out.last_name].filter(Boolean).join(' ');
      delete out.first_name;
      delete out.last_name;
    }
    return out;
  });
}

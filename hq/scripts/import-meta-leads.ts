// Import a Meta leads CSV export into HQ. Sends no alerts.
//
//   npm run import-meta-leads -- leads.csv            dry run, writes nothing
//   npm run import-meta-leads -- leads.csv --commit   actually create the leads
//
// Uses the Supabase keys in .env.local, which is the PRODUCTION database.
// Safe to run twice: leads already in HQ are skipped by Meta lead id.

import './node20-websocket';
import { readFileSync } from 'node:fs';
import { findMetaLead, parseMetaLead, saveMetaLead } from '../lib/meta-lead';
import { decodeExport, exportToPayloads } from '../lib/meta-lead-csv';
import { supabaseServer } from '../lib/supabase';

async function main() {
  const args = process.argv.slice(2);
  const commit = args.includes('--commit');
  const files = args.filter((a) => a !== '--commit');
  if (files.length !== 1 || files[0].startsWith('--')) {
    throw new Error('Usage: npm run import-meta-leads -- <export.csv> [--commit]');
  }

  const payloads = exportToPayloads(decodeExport(readFileSync(files[0])));
  const sb = supabaseServer();
  const seen = new Set<string>();
  let created = 0;
  let duplicates = 0;
  let invalid = 0;

  for (const [i, payload] of payloads.entries()) {
    const label = `Lead ${i + 1}`;
    const parsed = parseMetaLead(payload);
    if (!parsed.ok || !parsed.lead.metaId) {
      // Without an id a second run could not tell it was already imported.
      console.log(`${label}: INVALID, ${parsed.ok ? 'no Meta lead id' : parsed.error}`);
      invalid += 1;
      continue;
    }
    const { metaId } = parsed.lead;
    const duplicate =
      seen.has(metaId) ||
      (commit
        ? (await saveMetaLead(sb, parsed.lead)).duplicate
        : (await findMetaLead(sb, metaId)) !== null);
    seen.add(metaId);
    if (duplicate) duplicates += 1;
    else created += 1;
    console.log(`${label}: ${duplicate ? 'skip, already in HQ' : commit ? 'created' : 'would create'}`);
  }

  console.log(
    `\n${commit ? 'DONE' : 'DRY RUN, nothing written'}: ${payloads.length} rows, ` +
      `${created} ${commit ? 'created' : 'would be created'}, ` +
      `${duplicates} skipped as duplicates, ${invalid} skipped as invalid`
  );
}

main().catch((err) => {
  console.error('Import stopped:', (err as { message?: string })?.message ?? err);
  process.exitCode = 1;
});

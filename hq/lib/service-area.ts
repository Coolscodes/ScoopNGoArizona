// Which zip codes we actually drive to.
//
// WHY THIS EXISTS
// ===============
// Two of the first ten Meta leads were unservicable before anyone read them:
// 85139 is Maricopa, about 30 miles past the edge of the route, and 86327 is
// Chino Valley, up near Prescott and roughly 130 miles north. Both arrived from
// the early instant form, the one that asked for a zip and nothing else, and
// both got a text back before anyone noticed the distance.
//
// Meta's own radius targeting is not a fence. It expands on its own, which is
// what produced the out-of-area leads in the first place, so the check has to
// happen on our side of the wire, once, at the moment a lead lands.
//
// A lead outside this list still gets saved and still shows up in the inbox,
// flagged. We never silently drop someone: a neighbouring zip is a judgement
// call about whether the drive is worth it, not a hard no.

// ============================================================================
// JETT: CONFIRM THIS LIST.
// Seeded from your ten active clients plus every in-area lead Meta has sent so
// far. Your Ads Manager targeting uses 23 zips; paste that exact set over this
// one so the fence and the ad targeting agree. Anything you add here that is
// not in the ad targeting just means you would service it if asked.
// ============================================================================
export const SERVICE_ZIPS: ReadonlySet<string> = new Set([
  // Gilbert  (clients: Lisa Fotu 85295, Matthew King 85296; lead: Dani Martinez 85297)
  '85233',
  '85234',
  '85295',
  '85296',
  '85297',
  '85298',
  // Chandler  (leads: Paris 85225, Amber Bollinger 85248)
  '85224',
  '85225',
  '85226',
  '85248',
  '85249',
  '85286',
  // Mesa  (clients: Robert Griffin 85204, J Rob 85212; lead: Walker Hurley 85203)
  '85202',
  '85203',
  '85204',
  '85205',
  '85206',
  '85207',
  '85208',
  '85209',
  '85212',
  '85213',
  // Queen Creek  (clients: Christine, Paula Stellmach)
  '85142',
  // San Tan Valley  (clients: Charity W., Lindsay Tinker 85140; Heidi, Marianne 85143;
  //                  lead: Veronice Santos 85143)
  '85140',
  '85143',
  '85144',
  // Tempe  (existing clients)
  '85284',
  // Apache Junction  (existing client)
  '85119',
  // Florence area
  '85132',
]);

// Meta hands the zip answer back as free text, so it arrives as "85143", as
// "85143-1234", and at least once as an entire street address ("5041 E Black
// Opal Ln, San Tan Valley AZ 85143"). Pull the last standalone 5 digit run,
// which is where a US zip sits in all three shapes.
export function normalizeZip(raw?: string | null): string {
  const matches = (raw ?? '').match(/\b\d{5}\b/g);
  return matches ? matches[matches.length - 1] : '';
}

/**
 * True when we service this zip. Returns true for a missing or unparseable zip
 * on purpose: "we could not tell" must never read the same as "too far away",
 * because the cost of skipping a real customer is far higher than the cost of
 * one extra nudge. Use `isOutOfArea` when you want the confident negative.
 */
export function inServiceArea(raw?: string | null): boolean {
  const zip = normalizeZip(raw);
  if (!zip) return true;
  return SERVICE_ZIPS.has(zip);
}

/** Confident negative: a zip we could read, and it is not one of ours. */
export function isOutOfArea(raw?: string | null): boolean {
  const zip = normalizeZip(raw);
  return zip !== '' && !SERVICE_ZIPS.has(zip);
}

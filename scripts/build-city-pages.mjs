// Builds one page per city plus sitemap.xml. Run from the repo root after
// changing anything here:   node scripts/build-city-pages.mjs
//
// Prices must match PRICE_TABLE in index.html, and the check below stops the build
// if they do not. Each city needs its own real copy: near identical city pages
// can hurt a site on Google.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const SITE = 'https://www.scoopngoarizona.com';
const root = new URL('../', import.meta.url);
const PRICES = {
  weekly: [15, 20, 25],
  biweekly: [25, 30, 40],
  monthly: [45, 55, 65],
  onetime: [55, 65, 75],
};
const home = readFileSync(new URL('index.html', root), 'utf8');
for (const [plan, list] of Object.entries(PRICES)) {
  const live = home.match(new RegExp(`${plan}:\\s*\\[([\\d, ]+)\\]`))?.[1].split(',').slice(0, 3).map(Number);
  if (String(live) !== String(list)) throw new Error(`${plan} prices differ from index.html: ${live}`);
}

const CITIES = [
  {
    name: 'Gilbert', slug: 'gilbert', zips: ['85233', '85234', '85295', '85296', '85297', '85298'],
    lede: 'Weekly and every other week yard cleanups for Gilbert dog owners. We scoop the whole yard, double bag it, and leave you a clean place to walk barefoot.',
    title: 'Made for Gilbert backyards',
    body: [
      'A lot of Gilbert homes have a patch of grass, a patio and a side yard with rock, and dogs tend to use all three. We walk every part of the yard, not just the lawn, because the pile you miss is always the one behind the AC unit.',
      'If you live in a neighborhood with an HOA, a regular cleanup also keeps the smell from drifting over the block wall to the people next door. Pick weekly if the kids play out back, or every other week if you have one smaller dog.',
    ],
    faq: [
      ['Do you work in gated Gilbert neighborhoods?', 'Yes. Give us the gate code when you sign up and we will keep it with your account, along with any notes about getting into the yard.'],
      ['Which is better for one dog, weekly or every other week?', 'Weekly keeps the yard ready to use all the time and costs less per visit. Every other week works well for one smaller dog and a yard that is not used every day.'],
    ],
  },
  {
    name: 'Chandler', slug: 'chandler', zips: ['85224', '85225', '85226', '85248', '85249', '85286'],
    lede: 'Reliable dog poop pickup across Chandler, on a set schedule, with a price you can see before you book.',
    title: 'A cleaner yard in Chandler, without the weekend chore',
    body: [
      'Chandler yards range from compact patios near downtown to bigger lots with pools in the south. The job is the same either way: we cover the whole yard, bag what we find, and close the gate behind us.',
      'If you have a pool, regular scooping matters even more, since wind and a monsoon storm can carry a mess right into the water. Turf owners like the add on deodorizer, because artificial grass holds on to odor in the heat.',
    ],
    faq: [
      ['Do you clean artificial turf?', 'Yes. We pick up solids from turf the same way we do from grass and rock, and you can add a deodorizer treatment to any plan to help with the smell.'],
      ['Do I have to be home?', 'No. As long as we can get into the yard, we can do the job while you are at work.'],
    ],
  },
  {
    name: 'Mesa', slug: 'mesa', zips: ['85202', '85204', '85205', '85206', '85208', '85209', '85210', '85212'],
    lede: 'Dog waste removal for Mesa homes, from older neighborhoods with big lawns to newer builds out east.',
    title: 'Whatever kind of yard you have in Mesa',
    body: [
      'Mesa has some of the most varied yards in the East Valley. Some still have full grass lawns with shade trees, others are all gravel and desert plants. Rock hides waste better than grass does, so we take our time on it.',
      'Has it been a while? Plenty of people call us when the yard has gotten away from them. The first cleanup is free on weekly and bi-weekly plans, no matter how big that first job is.',
    ],
    faq: [
      ['My yard has months of buildup. Is that a problem?', 'Not at all. Start a weekly or bi-weekly plan and that first cleanup is free. If you only want it done once, book a one-time cleanup instead.'],
      ['Do you cover all of Mesa?', 'We cover most of south and east Mesa. Check the zip codes on this page, and if yours is not listed, send it to us and we will tell you straight away.'],
    ],
  },
  {
    name: 'Queen Creek', slug: 'queen-creek', zips: ['85142'],
    lede: 'Scheduled dog poop cleanup in Queen Creek, for new neighborhoods and larger lots alike.',
    title: 'More yard means more to pick up',
    body: [
      'Queen Creek is where many families move for the extra space, and the dogs enjoy it as much as anyone. The catch is that a bigger yard hides more, and it is easy to put off when it takes half of Saturday morning.',
      'We handle it on a set schedule so it never piles up. If your lot has a dog run, a side yard or a gravel RV area, tell us when you sign up and we will make it part of every visit.',
    ],
    faq: [
      ['Does a bigger lot cost more?', 'Our prices go by how many dogs you have and how often we come. You can see yours on the pricing tool before you book.'],
      ['Can you clean a dog run or side yard too?', 'Yes. Add a note about it when you sign up and we will include it.'],
    ],
  },
  {
    name: 'San Tan Valley', slug: 'san-tan-valley', zips: ['85140', '85143'],
    lede: 'Local dog waste removal in San Tan Valley. We are already on the road here every week, so you are not at the far edge of anyone’s route.',
    title: 'Yes, we really do come out to San Tan Valley',
    body: [
      'Many service companies stop at the Gilbert line. San Tan Valley is one of our busiest areas, so getting on the schedule here is simple.',
      'Between the dust, the heat and a long commute, scooping the yard is the last thing anyone wants to do after work. We take it off your list and leave the bags in your outdoor trash can, or haul them away if you prefer.',
    ],
    faq: [
      ['Is there an extra charge for driving out here?', 'No. San Tan Valley is part of our regular area and pays the same prices as everyone else.'],
      ['Can you take the waste with you?', 'Yes. We leave it double bagged in your outdoor trash can for free, or you can add haul away to your plan.'],
    ],
  },
];

const slugOf = (c) => `dog-waste-removal-${c.slug}-az`;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function page(c) {
  const url = `${SITE}/${slugOf(c)}`;
  const title = `Dog Poop Cleanup in ${c.name}, AZ | Scoop N Go Arizona`;
  const description = `Dog waste removal in ${c.name}, AZ from $${PRICES.weekly[0]} a visit. First cleanup free on weekly and bi-weekly plans. No contracts, fully insured, locally owned.`;
  const faq = [
    [`How much does dog waste removal cost in ${c.name}?`, `Weekly visits start at $${PRICES.weekly[0]} for one dog, bi-weekly at $${PRICES.biweekly[0]}, and monthly at $${PRICES.monthly[0]}. A one-time cleanup starts at $${PRICES.onetime[0]}.`],
    ...c.faq,
    ['Is there a contract?', 'No. You can stop any time.'],
  ];
  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Service',
        name: `Dog waste removal in ${c.name}, AZ`,
        serviceType: 'Dog waste removal',
        url,
        description,
        areaServed: { '@type': 'City', name: `${c.name}, AZ` },
        provider: { '@type': 'LocalBusiness', '@id': `${SITE}/#business`, name: 'Scoop N Go Arizona', url: `${SITE}/`, telephone: '+16026220238', image: `${SITE}/og-image.jpg`, address: { '@type': 'PostalAddress', addressLocality: 'Chandler', addressRegion: 'AZ', addressCountry: 'US' } },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
          { '@type': 'ListItem', position: 2, name: c.name, item: url },
        ],
      },
      { '@type': 'FAQPage', mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    ],
  };
  const row = (name, p) => `<tr><th scope="row">${name}</th>${p.map((n) => `<td>$${n}</td>`).join('')}</tr>`;
  return `<!DOCTYPE html>
<!-- Built by scripts/build-city-pages.mjs. Edit that file, not this one. -->
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>${title}</title>
  <meta name="description" content="${description}"/>
  <link rel="canonical" href="${url}"/>
  <meta property="og:title" content="${title}"/>
  <meta property="og:description" content="${description}"/>
  <meta property="og:image" content="${SITE}/og-image.jpg"/>
  <meta property="og:url" content="${url}"/>
  <meta property="og:type" content="website"/>
  <meta name="twitter:card" content="summary_large_image"/>
  <meta name="theme-color" content="#0d0d0d"/>
  <link rel="icon" href="/scoopngo-icon.png" type="image/png"/>
  <link rel="apple-touch-icon" href="/scoopngo-icon.png"/>
  <link rel="preconnect" href="https://fonts.googleapis.com"/>
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin/>
  <link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,800&family=Inter:wght@400;600;700&display=swap" rel="stylesheet"/>
  <link rel="stylesheet" href="/city.css"/>
  <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
</head>
<body>
<header class="bar">
  <a class="brand" href="/"><img src="/scoopngo-icon.png" alt="" width="40" height="40"/><span>Scoop N Go Arizona</span></a>
  <a class="call" href="tel:+16026220238">602-622-0238</a>
</header>
<main>
  <section class="hero">
    <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> <span aria-hidden="true">/</span> ${c.name}</nav>
    <h1>Dog Waste Removal in <em>${c.name}, AZ</em></h1>
    <p class="lede">${esc(c.lede)}</p>
    <p class="offer">First cleanup FREE on weekly and bi-weekly plans</p>
    <p class="actions"><a class="btn" href="/#pricing">Get My Price</a><a class="btn ghost" href="tel:+16026220238">Call or text</a></p>
  </section>

  <section>
    <h2>${esc(c.title)}</h2>
    ${c.body.map((p) => `<p>${esc(p)}</p>`).join('\n    ')}
  </section>

  <section>
    <h2>What it costs in ${c.name}</h2>
    <div class="table"><table>
      <thead><tr><th scope="col">Price per visit</th><th scope="col">1 dog</th><th scope="col">2 dogs</th><th scope="col">3 dogs</th></tr></thead>
      <tbody>
        ${row('Weekly', PRICES.weekly)}
        ${row('Bi-weekly', PRICES.biweekly)}
        ${row('Monthly', PRICES.monthly)}
        ${row('One-time', PRICES.onetime)}
      </tbody>
    </table></div>
    <p class="note">More dogs, deodorizer or haul away? <a href="/#pricing">See your exact price</a>.</p>
  </section>

  <section>
    <h2>${c.name} zip codes we cover</h2>
    <ul class="zips">${c.zips.map((z) => `<li>${z}</li>`).join('')}</ul>
    <p class="note">Not on the list? <a href="/#contact">Send us your zip code</a> and we will let you know.</p>
  </section>

  <section>
    <h2>Common questions</h2>
    ${faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('\n    ')}
  </section>

  <section class="cta">
    <h2>Ready for a clean yard in ${c.name}?</h2>
    <p>It takes about a minute to see your price.</p>
    <p class="actions"><a class="btn" href="/#pricing">Get My Price</a></p>
  </section>

  <section>
    <h2>We also serve</h2>
    <ul class="zips">${CITIES.filter((o) => o !== c).map((o) => `<li><a href="/${slugOf(o)}">${o.name}</a></li>`).join('')}</ul>
  </section>
</main>
<footer>
  <p>Scoop N Go Arizona, serving the East Valley Monday to Saturday, 6am to 6pm.</p>
  <p><a href="/">Home</a> <a href="/#pricing">Pricing</a> <a href="/#contact">Contact</a> <a href="/privacy">Privacy</a></p>
</footer>
</body>
</html>
`;
}

for (const c of CITIES) {
  mkdirSync(new URL(`${slugOf(c)}/`, root), { recursive: true });
  writeFileSync(new URL(`${slugOf(c)}/index.html`, root), page(c));
}
const urls = [`${SITE}/`, ...CITIES.map((c) => `${SITE}/${slugOf(c)}`), `${SITE}/privacy`];
writeFileSync(
  new URL('sitemap.xml', root),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${u}</loc></url>`).join('\n')}\n</urlset>\n`
);
console.log(`Built ${CITIES.length} city pages and a sitemap with ${urls.length} addresses.`);

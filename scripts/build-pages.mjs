// Writes a plain HTML page for each festival, plus the sitemap and robots.txt,
// so search engines can read what the app otherwise builds in the browser.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONTENT, VERSES } from '../js/content/index.js';
import { RELIGIONS, yearEvents } from '../js/festivals.js';
import { draw, paint } from '../js/art.js';

const SITE = 'https://howdie.si/';
const YEARS = [2026, 2027, 2028, 2029, 2030];
const DELHI = { lat: 28.6139, lon: 77.209, tz: 'Asia/Kolkata' };

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const json = (o) => JSON.stringify(o).replace(/</g, '\\u003c');
const day = (k, o) => new Date(`${k}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
const long = (k) => `${day(k, { weekday: 'long' })}, ${day(k, { day: 'numeric', month: 'long', year: 'numeric' })}`;
const short = (s, n) => (s.length <= n ? s : `${s.slice(0, s.lastIndexOf(' ', n - 1)).replace(/[,.;:]$/, '')}…`);
const url = (id = '') => `${SITE}festivals/${id ? `${id}/` : ''}`;

function head({ title, description, canonical, base, colors, ld }) {
  return `<!DOCTYPE html>
<html lang="en" style="${paint(colors)}">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${canonical}">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta property="og:type" content="article">
<meta property="og:site_name" content="howdie.si">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${SITE}og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${base}icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="${base}icon-180.png">
<link rel="stylesheet" href="${base}css/style.css">
<script type="application/ld+json">${json(ld)}</script>
</head>
`;
}
const crumbsLd = (list) => ({ '@type': 'BreadcrumbList', itemListElement: list.map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) });

export function build() {
  const files = {}, found = new Map();
  for (const y of YEARS) for (const e of yearEvents(y, DELHI)) found.set(e.id, [...(found.get(e.id) || []), e]);
  const all = Object.keys(CONTENT).map((id) => {
    const events = found.get(id) || [];
    return { id, c: CONTENT[id], events, religion: events[0]?.religion || 'hindu', kind: !events.length ? 'daily' : events[0].minor ? 'monthly' : 'yearly' };
  });

  for (const { id, c, events, religion, kind } of all) {
    const faith = RELIGIONS[religion].name, worship = ['hindu', 'jain'].includes(religion) ? 'Puja' : 'Worship';
    const yearly = kind === 'yearly', v = VERSES[c.verse];
    // The next year in the table is the one people look up now.
    const next = events.find((e) => e.date.startsWith('2027')) || events.at(-1);
    const title = yearly ? `${c.t} 2027: Date, ${worship}, Poem and Story` : `${c.t}: ${worship}, Poem and Story`;
    const lead = yearly ? `${c.t} is on ${day(next.date, { day: 'numeric', month: 'long', year: 'numeric' })} in India. ` : '';
    const description = short(`${lead}${c.tag}. ${c.story[0]}`, 158);
    const shown = yearly ? events : events.filter((e) => e.date.startsWith('2027'));
    const note = religion === 'muslim' ? 'Expected dates in India. They depend on the sighting of the moon, and are often a day earlier in the Middle East and the West.'
      : religion === 'jewish' ? 'The festival begins at sunset on the evening before.'
        : 'Worked out for New Delhi. Communities and places can differ by a day, and the app shows the date for your city.';
    const dates = shown.length ? `<section class="card"><h2>${yearly ? `When is ${c.t}?` : `${c.t} dates in 2027`}</h2><table class="dates">${shown.map((e) => `<tr><th scope="row">${yearly ? e.date.slice(0, 4) : day(e.date, { month: 'long' })}</th><td><time datetime="${e.date}">${yearly ? `${day(e.date, { weekday: 'long' })}, ${day(e.date, { day: 'numeric', month: 'long' })}` : `${day(e.date, { weekday: 'long' })}, ${day(e.date, { day: 'numeric' })}`}</time>${e.days > 1 ? `, for ${e.days} days` : ''}</td></tr>`).join('')}</table><p class="note">${note}</p></section>` : '';
    const related = all.filter((x) => x.id !== id && x.religion === religion && x.kind === kind);
    const at = all.findIndex((x) => x.id === id), near = related.sort((a, b) => Math.abs(all.indexOf(a) - at) - Math.abs(all.indexOf(b) - at)).slice(0, 6);
    const ld = { '@context': 'https://schema.org', '@graph': [
      { '@type': 'Article', headline: short(title, 108), description, image: `${SITE}og.png`, mainEntityOfPage: url(id), inLanguage: 'en', about: { '@type': 'Thing', name: c.t }, publisher: { '@type': 'Organization', name: 'howdie.si', url: SITE } },
      crumbsLd([['Panchang', SITE], ['Festivals', url()], [c.t, url(id)]]),
    ] };
    files[`festivals/${id}/index.html`] = `${head({ title, description, canonical: url(id), base: '../../', colors: c.c, ld })}<body class="page">
<header class="field"><div class="wrap"><nav class="crumbs" aria-label="Breadcrumb"><a href="../../">Today’s panchang</a><a href="../">All festivals</a></nav>
<div class="hero">${draw(c.art)}<div><h1>${c.t}</h1><p class="hello">${c.n}</p><p class="tag">${c.tag}</p><p class="when" style="display:inline-block">${faith}${yearly ? `, ${long(next.date)}` : kind === 'monthly' ? ', every lunar month' : ', every week'}</p></div></div></div></header>
<main class="sheet"><div class="wrap cols"><div class="col">
<section class="card story"><h2>The story</h2>${c.story.map((s) => `<p>${s}</p>`).join('')}</section>
<section class="card"><h2>${worship === 'Puja' ? 'Puja at home' : 'How it is observed'}</h2><ol class="steps">${c.puja.map((s) => `<li><span>${s}</span></li>`).join('')}</ol></section>
</div><div class="col">
${dates}
<section class="card"><h2>A poem</h2><div class="poem">${c.poem.split('\n').map((s) => `<span>${s}</span>`).join('')}</div>${v ? `<div class="verse"><h3>A traditional verse</h3><p class="orig"${v.rtl ? ' dir="rtl"' : ''}>${v.text}</p>${v.latin ? `<p class="latin">${v.latin}</p>` : ''}${v.meaning ? `<p class="mean">${v.meaning}</p>` : ''}<p class="src">${v.source}</p></div>` : ''}</section>
<a class="cta" href="../../${yearly ? `#${next.date}` : ''}">${yearly ? 'Good and bad times for that day' : 'Today’s panchang for your city'}</a>
${near.length ? `<section><h2 class="head">More ${faith} days</h2><div class="links">${near.map((x) => `<a href="../${x.id}/">${x.c.t}</a>`).join('')}</div></section>` : ''}
</div></div></main>
</body>
</html>
`;
  }

  const title = 'Festivals of 2027: Hindu, Sikh, Muslim, Christian, Jain and More';
  const description = 'Dates, puja, poems and stories for the festivals of eight religions, from Diwali and Holi to Eid, Vaisakhi, Vesak, Christmas and Hanukkah.';
  const row = (x) => { const e = x.events.find((y) => y.date.startsWith('2027')) || x.events.at(-1); return { ...x, date: x.kind === 'yearly' ? e.date : '' }; };
  const lists = Object.entries(RELIGIONS).map(([rid, r]) => {
    const rows = all.filter((x) => x.religion === rid).map(row).sort((a, b) => (a.kind !== 'yearly') - (b.kind !== 'yearly') || a.date.localeCompare(b.date));
    return `<section class="card"><h2>${r.name}</h2><table class="dates">${rows.map((x) => `<tr><th scope="row"><a href="${x.id}/">${x.c.t}</a></th><td>${x.date ? `<time datetime="${x.date}">${day(x.date, { day: 'numeric', month: 'short', year: 'numeric' })}</time>` : x.kind === 'monthly' ? 'Every lunar month' : 'Every week'}</td></tr>`).join('')}</table></section>`;
  });
  const ld = { '@context': 'https://schema.org', '@graph': [{ '@type': 'CollectionPage', name: title, description, url: url(), inLanguage: 'en' }, crumbsLd([['Panchang', SITE], ['Festivals', url()]])] };
  files['festivals/index.html'] = `${head({ title, description, canonical: url(), base: '../', colors: CONTENT.diwali.c, ld })}<body class="page">
<header class="field"><div class="wrap"><nav class="crumbs" aria-label="Breadcrumb"><a href="../">Today’s panchang</a></nav>
<div class="hero">${draw('diya')}<div><h1>Festivals of 2027</h1><p class="tag">Dates in India, with worship, a poem and a story for each day</p></div></div></div></header>
<main class="sheet"><div class="wrap cols"><div class="col">${lists[0]}</div><div class="col">${lists.slice(1).join('\n')}</div></div></main>
</body>
</html>
`;
  files['sitemap.xml'] = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[SITE, url(), ...all.map((x) => url(x.id))].map((u) => `<url><loc>${u}</loc></url>`).join('\n')}
</urlset>
`;
  files['robots.txt'] = `User-agent: *\nAllow: /\n\nSitemap: ${SITE}sitemap.xml\n`;
  const home = readFileSync(resolve(root, 'index.html'), 'utf8');
  files['index.html'] = home.replaceAll(home.match(/rel="canonical" href="([^"]+)"/)[1], SITE);
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = build();
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(resolve(root, path)), { recursive: true });
    writeFileSync(resolve(root, path), text);
  }
  console.log(`Wrote ${Object.keys(files).length} files`);
}

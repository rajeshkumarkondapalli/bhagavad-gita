// Writes a plain HTML page for each festival and one about party invitations, in each language, plus the sitemap and robots.txt,
// so search engines can read what the app otherwise builds in the browser.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONTENT } from '../js/content/index.js';
import { RELIGIONS, yearEvents } from '../js/festivals.js';
import { draw, paint } from '../js/art.js';
import { LANGS, DEFAULT_LANG, loadLang } from '../js/lang/index.js';
import { PARTY_TEXT } from './party-text.mjs';

const SITE = 'https://www.utsavday.com/'; // utsavday.com redirects here
const YEARS = [2026, 2027, 2028, 2029, 2030];
const LOOKED_UP = '2027'; // the next year in the table is the one people look up now
const PARTY = 'party-invitations';
const DESIGNS = { confetti: 'Confetti', elegant: 'Elegant', garden: 'Garden', neon: 'Neon Night', sunset: 'Sunset', baby: 'Baby Shower' }; // as in js/party.js
const DELHI = { lat: 28.6139, lon: 77.209, tz: 'Asia/Kolkata' };

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const json = (o) => JSON.stringify(o).replace(/</g, '\\u003c');
const short = (s, n) => (s.length <= n ? s : `${s.slice(0, s.lastIndexOf(' ', n - 1)).replace(/[,.;:]$/, '')}…`);
const langs = await Promise.all(Object.keys(LANGS).map(loadLang));
/** Where a page is kept: a festival by its id, the list of festivals by '', and the party page by PARTY. */
const folder = (lang, id = '') => `${lang === DEFAULT_LANG ? '' : `${lang}/`}${id === PARTY ? '' : 'festivals/'}${id ? `${id}/` : ''}`;
const url = (lang, id) => SITE + folder(lang, id);
/** The same page in every language, for the head of the page and the sitemap. */
const alternates = (id, tag) => [...langs.map((l) => [l.code, l.code]), ['x-default', DEFAULT_LANG]].map(([hreflang, code]) => `<${tag} rel="alternate" hreflang="${hreflang}" href="${url(code, id)}"${tag === 'link' ? '' : '/'}>`).join(tag === 'link' ? '\n' : '');

function head({ lang, id, title, description, base, colors, ld, type = 'article', image = 'og.png' }) {
  const canonical = url(lang, id);
  return `<!DOCTYPE html>
<html lang="${lang}" style="${paint(colors)}">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${canonical}">
${alternates(id, 'link')}
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="Utsav Day">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${SITE}${image}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${base}icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="${base}icon-180.png">
<link rel="stylesheet" href="${base}css/style.css">
<script type="application/ld+json">${json(ld)}</script>
</head>
`;
}
/** Links to the same page in the other languages. */
const switcher = (lang, id, base) => `<nav class="crumbs langs" aria-label="${esc(lang.tr('Language'))}">${langs.filter((l) => l !== lang).map((l) => `<a href="${base}${folder(l.code, id)}" lang="${l.code}" hreflang="${l.code}">${LANGS[l.code]}</a>`).join('')}</nav>`;
const crumbsLd = (list) => ({ '@type': 'BreadcrumbList', itemListElement: list.map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) });

/** The way from a festival page to the party page. */
const invite = (lang, base) => `<section><h2 class="head">${lang.tr('Invite family and friends')}</h2><div class="links"><a href="${base}${folder(lang.code, PARTY)}">${PARTY_TEXT[lang.code].h1}</a></div></section>`;

/** The page about party invitations in one language. It describes the feature. The parties themselves are private and are never listed. */
function partyPage(lang) {
  const { code, tr } = lang, t = PARTY_TEXT[code], base = code === DEFAULT_LANG ? '../' : '../../', home = base + (code === DEFAULT_LANG ? '' : `?lang=${code}`);
  const create = `<a class="cta" href="${home}#/new">${tr('Create an invitation')}</a>`;
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebApplication', name: t.name, description: t.description, url: url(code, PARTY), inLanguage: code, applicationCategory: 'LifestyleApplication', operatingSystem: 'Any', browserRequirements: 'Requires JavaScript', image: `${SITE}og-home.png`, featureList: t.list.map(([name]) => name), offers: { '@type': 'Offer', price: '0', priceCurrency: 'INR' }, publisher: { '@type': 'Organization', name: 'Utsav Day', url: SITE } },
    { '@type': 'FAQPage', inLanguage: code, mainEntity: t.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    crumbsLd([[tr('Home'), SITE], [t.name, url(code, PARTY)]]),
  ] };
  return `${head({ lang: code, id: PARTY, title: t.title, description: t.description, base, colors: ['#c2356b', '#7a3fb0'], ld, type: 'website', image: 'og-home.png' })}<body class="page">
<header class="field"><div class="wrap"><nav class="crumbs" aria-label="${tr('Breadcrumb')}"><a href="${home}">${tr('Home')}</a><a href="${base}${folder(code)}">${tr('All festivals')}</a></nav>
${switcher(lang, PARTY, base)}
<div class="hero">${draw('diya')}<div><h1>${t.h1}</h1><p class="tag">${t.tag}</p></div></div></div></header>
<main class="sheet"><div class="wrap cols"><div class="col">
<section class="card"><h2>${t.how}</h2><ol class="steps">${t.steps.map((s) => `<li><span>${s}</span></li>`).join('')}</ol></section>
${create}
<section><h2 class="head">${t.designs}</h2><div class="designs">${Object.entries(DESIGNS).map(([id, name]) => `<div class="inv d-${id}">${tr(name)}</div>`).join('')}</div></section>
<section class="card"><h2>${t.privacy}</h2><ul class="points">${t.private.map((s) => `<li>${s}</li>`).join('')}</ul></section>
</div><div class="col">
<section class="card points"><h2>${t.features}</h2>${t.list.map(([name, text]) => `<h3>${name}</h3><p>${text}</p>`).join('')}</section>
<section class="card points"><h2>${t.questions}</h2>${t.faq.map(([q, a]) => `<h3>${q}</h3><p>${a}</p>`).join('')}</section>
</div></div></main>
<script type="module" src="${base}js/visit.js"></script>
</body>
</html>
`;
}

/** The festival pages in one language. */
function pages(lang, found) {
  const { code, tr } = lang, files = {};
  const day = (k, o) => { const [y, m, d] = k.split('-').map(Number); return lang.date({ y, m, d }, o); };
  const long = (k) => `${day(k, { weekday: 'long' })}, ${day(k, { day: 'numeric', month: 'long', year: 'numeric' })}`;
  const up = code === DEFAULT_LANG ? '' : '../';
  const home = (base) => base + (code === DEFAULT_LANG ? '' : `?lang=${code}`);
  const all = Object.keys(CONTENT).map((id) => {
    const events = found.get(id) || [];
    return { id, c: lang.content(id), events, religion: events[0]?.religion || 'hindu', kind: !events.length ? 'daily' : events[0].minor ? 'monthly' : 'yearly' };
  });

  for (const { id, c, events, religion, kind } of all) {
    const faith = tr(RELIGIONS[religion].name), isPuja = ['hindu', 'jain'].includes(religion), worship = tr(isPuja ? 'Puja' : 'Worship');
    const yearly = kind === 'yearly', v = lang.verse(c.verse), base = `../../${up}`;
    const next = events.find((e) => e.date.startsWith(LOOKED_UP)) || events.at(-1);
    const title = tr(yearly ? '{title} {year}: Date, {worship}, Poem and Story' : '{title}: {worship}, Poem and Story', { title: c.t, year: LOOKED_UP, worship });
    const lead = yearly ? `${tr('{title} is on {date} in India.', { title: c.t, date: day(next.date, { day: 'numeric', month: 'long', year: 'numeric' }) })} ` : '';
    const description = short(`${lead}${c.tag}. ${c.story[0]}`, 158);
    const shown = yearly ? events : events.filter((e) => e.date.startsWith(LOOKED_UP));
    const note = tr(religion === 'muslim' ? 'Expected dates in India. They depend on the sighting of the moon, and are often a day earlier in the Middle East and the West.'
      : religion === 'jewish' ? 'The festival begins at sunset on the evening before.'
        : 'Worked out for New Delhi. Communities and places can differ by a day, and the app shows the date for your city.');
    const dates = shown.length ? `<section class="card"><h2>${tr(yearly ? 'When is {title}?' : '{title} dates in {year}', { title: c.t, year: LOOKED_UP })}</h2><table class="dates">${shown.map((e) => `<tr><th scope="row">${yearly ? e.date.slice(0, 4) : day(e.date, { month: 'long' })}</th><td><time datetime="${e.date}">${yearly ? `${day(e.date, { weekday: 'long' })}, ${day(e.date, { day: 'numeric', month: 'long' })}` : `${day(e.date, { weekday: 'long' })}, ${day(e.date, { day: 'numeric' })}`}</time>${e.days > 1 ? `, ${tr('for {n} days', { n: e.days })}` : ''}</td></tr>`).join('')}</table><p class="note">${note}</p></section>` : '';
    const related = all.filter((x) => x.id !== id && x.religion === religion && x.kind === kind);
    const at = all.findIndex((x) => x.id === id), near = related.sort((a, b) => Math.abs(all.indexOf(a) - at) - Math.abs(all.indexOf(b) - at)).slice(0, 6);
    const ld = { '@context': 'https://schema.org', '@graph': [
      { '@type': 'Article', headline: short(title, 108), description, image: `${SITE}og.png`, mainEntityOfPage: url(code, id), inLanguage: code, about: { '@type': 'Thing', name: c.t }, publisher: { '@type': 'Organization', name: 'Utsav Day', url: SITE } },
      crumbsLd([[tr('Panchang'), SITE], [tr('Festivals'), url(code)], [c.t, url(code, id)]]),
    ] };
    files[`${folder(code, id)}index.html`] = `${head({ lang: code, id, title, description, base, colors: c.c, ld })}<body class="page">
<header class="field"><div class="wrap"><nav class="crumbs" aria-label="${tr('Breadcrumb')}"><a href="${home(base)}">${tr('Today’s panchang')}</a><a href="../">${tr('All festivals')}</a></nav>
${switcher(lang, id, base)}
<div class="hero">${draw(c.art)}<div><h1>${c.t}</h1><p class="hello">${c.n}</p><p class="tag">${c.tag}</p><p class="when" style="display:inline-block">${faith}${yearly ? `, ${long(next.date)}` : `, ${tr(kind === 'monthly' ? 'every lunar month' : 'every week')}`}</p></div></div></div></header>
<main class="sheet"><div class="wrap cols"><div class="col">
<section class="card story"><h2>${tr('The story')}</h2>${c.story.map((s) => `<p>${s}</p>`).join('')}</section>
<section class="card"><h2>${tr(isPuja ? 'Puja at home' : 'How it is observed')}</h2><ol class="steps">${c.puja.map((s) => `<li><span>${s}</span></li>`).join('')}</ol></section>
</div><div class="col">
${dates}
<section class="card"><h2>${tr('A poem')}</h2><div class="poem">${c.poem.split('\n').map((s) => `<span>${s}</span>`).join('')}</div>${v ? `<div class="verse"><h3>${tr('A traditional verse')}</h3><p class="orig"${v.rtl ? ' dir="rtl"' : ''}>${v.text}</p>${v.latin ? `<p class="latin">${v.latin}</p>` : ''}${v.meaning ? `<p class="mean">${v.meaning}</p>` : ''}<p class="src">${v.source}</p></div>` : ''}</section>
<a class="cta" href="${home(base)}#${yearly ? next.date : 'calendar'}">${tr(yearly ? 'Good and bad times for that day' : 'Today’s panchang for your city')}</a>
${near.length ? `<section><h2 class="head">${tr('More {faith} days', { faith })}</h2><div class="links">${near.map((x) => `<a href="../${x.id}/">${x.c.t}</a>`).join('')}</div></section>` : ''}
${invite(lang, base)}
</div></div></main>
<script type="module" src="${base}js/visit.js"></script>
</body>
</html>
`;
  }

  const title = tr('Festivals of {year}: Hindu, Sikh, Muslim, Christian, Jain and More', { year: LOOKED_UP });
  const description = tr('Dates, puja, poems and stories for the festivals of eight religions, from Diwali and Holi to Eid, Vaisakhi, Vesak, Christmas and Hanukkah.');
  const row = (x) => { const e = x.events.find((y) => y.date.startsWith(LOOKED_UP)) || x.events.at(-1); return { ...x, date: x.kind === 'yearly' ? e.date : '' }; };
  const lists = Object.entries(RELIGIONS).map(([rid, r]) => {
    const rows = all.filter((x) => x.religion === rid).map(row).sort((a, b) => (a.kind !== 'yearly') - (b.kind !== 'yearly') || a.date.localeCompare(b.date));
    return `<section class="card"><h2>${tr(r.name)}</h2><table class="dates">${rows.map((x) => `<tr><th scope="row"><a href="${x.id}/">${x.c.t}</a></th><td>${x.date ? `<time datetime="${x.date}">${day(x.date, { day: 'numeric', month: 'short', year: 'numeric' })}</time>` : tr(x.kind === 'monthly' ? 'Every lunar month' : 'Every week')}</td></tr>`).join('')}</table></section>`;
  });
  const ld = { '@context': 'https://schema.org', '@graph': [{ '@type': 'CollectionPage', name: title, description, url: url(code), inLanguage: code }, crumbsLd([[tr('Panchang'), SITE], [tr('Festivals'), url(code)]])] };
  const base = `../${up}`;
  files[`${folder(code)}index.html`] = `${head({ lang: code, title, description, base, colors: CONTENT.diwali.c, ld })}<body class="page">
<header class="field"><div class="wrap"><nav class="crumbs" aria-label="${tr('Breadcrumb')}"><a href="${home(base)}">${tr('Today’s panchang')}</a></nav>
${switcher(lang, '', base)}
<div class="hero">${draw('diya')}<div><h1>${tr('Festivals of {year}', { year: LOOKED_UP })}</h1><p class="tag">${tr('Dates in India, with worship, a poem and a story for each day')}</p></div></div></div></header>
<main class="sheet"><div class="wrap cols"><div class="col">${lists[0]}</div><div class="col">${lists.slice(1).join('\n')}${invite(lang, base)}</div></div></main>
<script type="module" src="${base}js/visit.js"></script>
</body>
</html>
`;
  return files;
}

export function build() {
  const files = {}, found = new Map();
  for (const y of YEARS) for (const e of yearEvents(y, DELHI)) found.set(e.id, [...(found.get(e.id) || []), e]);
  for (const lang of langs) Object.assign(files, pages(lang, found), { [`${folder(lang.code, PARTY)}index.html`]: partyPage(lang) });
  files['sitemap.xml'] = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
<url><loc>${SITE}</loc></url>
${langs.flatMap((l) => [PARTY, '', ...Object.keys(CONTENT)].map((id) => `<url><loc>${url(l.code, id)}</loc>${alternates(id, 'xhtml:link')}</url>`)).join('\n')}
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

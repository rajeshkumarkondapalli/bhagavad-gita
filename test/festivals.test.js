import test from 'node:test';
import assert from 'node:assert/strict';
import { yearEvents, dayEvents } from '../js/festivals.js';
import { panchang } from '../js/panchang.js';

const delhi = { lat: 28.6139, lon: 77.209, tz: 'Asia/Kolkata' };
const newYork = { lat: 40.7128, lon: -74.006, tz: 'America/New_York' };
const dates = (year, id, place = delhi) => yearEvents(year, place).filter((e) => e.id === id).map((e) => e.date.slice(5)).join(' ');
const check = (year, table, place) => {
  const wrong = Object.entries(table).filter(([id, d]) => dates(year, id, place) !== d).map(([id, d]) => `${id}: got ${dates(year, id, place)}, expected ${d}`);
  assert.deepEqual(wrong, []);
};

test('Hindu festivals 2026 match the published New Delhi calendar', () => check(2026, {
  sankranti: '01-14', thaipusam: '02-01', 'vasant-panchami': '01-23', 'ratha-saptami': '01-25', shivaratri: '02-15', holika: '03-03', holi: '03-04',
  ugadi: '03-19', 'ram-navami': '03-26', 'hanuman-jayanti': '04-02', 'solar-new-year': '04-14', 'akshaya-tritiya': '04-19',
  'rath-yatra': '07-16', 'guru-purnima': '07-29', 'nag-panchami': '08-17', varalakshmi: '08-28', 'raksha-bandhan': '08-28',
  onam: '08-26', janmashtami: '09-04', 'ganesh-chaturthi': '09-14', 'anant-chaturdashi': '09-25', mahalaya: '10-10', navratri: '10-11',
  'durga-ashtami': '10-19', dussehra: '10-20', 'sharad-purnima': '10-25', 'karva-chauth': '10-29', dhanteras: '11-06',
  'narak-chaturdashi': '11-08', diwali: '11-08', govardhan: '11-10', 'bhai-dooj': '11-11', chhath: '11-15', 'tulsi-vivah': '11-21',
  'kartik-purnima': '11-24', 'kaal-bhairav': '12-01', 'vivah-panchami': '12-14', 'gita-jayanti': '12-20', 'datta-jayanti': '12-23',
}));

test('Hindu festivals 2027 match the published calendar', () => check(2027, {
  sankranti: '01-15', thaipusam: '01-22', 'vasant-panchami': '02-11', 'ratha-saptami': '02-13', shivaratri: '03-06', holika: '03-21',
  holi: '03-22', ugadi: '04-07', 'ram-navami': '04-15', 'hanuman-jayanti': '04-20', 'solar-new-year': '04-14', 'akshaya-tritiya': '05-09',
  'rath-yatra': '07-05', 'guru-purnima': '07-18', 'nag-panchami': '08-06', varalakshmi: '08-13', 'raksha-bandhan': '08-17', onam: '09-12',
  janmashtami: '08-25', 'ganesh-chaturthi': '09-04', 'anant-chaturdashi': '09-14', mahalaya: '09-29', 'durga-ashtami': '10-07',
  dussehra: '10-09', 'sharad-purnima': '10-14', 'karva-chauth': '10-18', dhanteras: '10-27', 'narak-chaturdashi': '10-28',
  diwali: '10-29', govardhan: '10-30', 'bhai-dooj': '10-31', chhath: '11-04', 'tulsi-vivah': '11-11', 'kaal-bhairav': '11-21',
  'vivah-panchami': '12-03', 'gita-jayanti': '12-09', 'datta-jayanti': '12-13',
}));

test('Ekadashi fasts 2026', () => {
  assert.equal(`${dates(2026, 'ekadashi')} ${dates(2026, 'gita-jayanti')}`,
    '01-29 02-13 02-27 03-15 03-29 04-13 04-27 05-13 05-27 06-11 06-25 07-10 07-25 08-09 08-23 09-07 09-22 10-06 10-22 11-05 11-20 12-04 12-20');
});

test('other religions 2026', () => check(2026, {
  'ash-wednesday': '02-18', 'palm-sunday': '03-29', 'good-friday': '04-03', easter: '04-05', 'orthodox-easter': '04-12', pentecost: '05-24',
  advent: '11-29', christmas: '12-25', nanak: '11-24', 'bandi-chhor': '11-08', vesak: '05-01', 'mahavir-jayanti': '03-31',
  purim: '03-03', pesach: '04-02', shavuot: '05-22', 'rosh-hashanah': '09-12', 'yom-kippur': '09-21', sukkot: '09-26', hanukkah: '12-05',
  'eid-al-fitr': '03-21', 'eid-al-adha': '05-28', 'parsi-new-year': '08-15',
}));
test('Muslim dates follow Umm al-Qura outside South Asia', () => check(2026, { ramadan: '02-18', 'eid-al-fitr': '03-20', 'eid-al-adha': '05-27' }, newYork));

test('25 December 2026 has a tab for each religion, Hindu first', () => {
  assert.deepEqual(dayEvents({ y: 2026, m: 12, d: 25 }, delhi).map((g) => [g.religion, g.events[0].id]),
    [['hindu', 'tulsi-pujan'], ['christian', 'christmas'], ['sikh', 'shaheedi']]);
});

test('panchang for New Delhi, 25 December 2026, matches published values', () => {
  const p = panchang({ y: 2026, m: 12, d: 25 }, delhi);
  const f = (t) => new Date(t).toLocaleTimeString('en-GB', { timeZone: delhi.tz, hour: '2-digit', minute: '2-digit' });
  const near = (t, hhmm) => {
    const m = (s) => +s.slice(0, 2) * 60 + +s.slice(3);
    assert.ok(Math.abs(m(f(t)) - m(hhmm)) <= 1, `${f(t)} should be ${hhmm}`);
  };
  near(p.sunrise, '07:11'); near(p.sunset, '17:31');
  assert.equal(p.tithi[0].name, 'Krishna Dwitiya'); near(p.tithi[0].end, '23:26');
  assert.equal(p.nakshatra[0].name, 'Punarvasu'); near(p.nakshatra[0].end, '22:49');
  near(p.yoga[0].end, '08:28');
  const at = (list, name) => p[list].find((x) => x.name === name);
  near(at('bad', 'Rahu Kaal').start, '11:04'); near(at('bad', 'Yamaganda').start, '14:56'); near(at('bad', 'Gulika Kaal').start, '08:29');
  near(at('bad', 'Varjyam').start, '12:18'); near(at('good', 'Abhijit Muhurta').start, '12:00'); near(at('good', 'Amrit Kalam').start, '20:43');
});

test('polar day and other time zones do not break', () => {
  const tromso = { lat: 69.65, lon: 18.96, tz: 'Europe/Oslo' };
  assert.equal(panchang({ y: 2026, m: 12, d: 25 }, tromso).polar, true);
  assert.ok(yearEvents(2026, tromso).length > 100);
  assert.equal(dates(2026, 'diwali', newYork).length, 5);
});

test('every observance has complete content', async () => {
  const { CONTENT, VERSES } = await import('../js/content/index.js');
  const ids = new Set(yearEvents(2026, delhi).concat(yearEvents(2027, delhi)).map((e) => e.id));
  for (const d of ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']) ids.add(d);
  for (const id of ids) {
    const c = CONTENT[id];
    assert.ok(c, `no content for ${id}`);
    assert.ok(c.t && c.n && c.tag && c.art && c.c.length === 2 && c.story.length > 1 && c.puja.length > 2 && c.poem, `incomplete: ${id}`);
    assert.ok(!c.verse || VERSES[c.verse], `unknown verse in ${id}`);
  }
  assert.deepEqual(Object.keys(CONTENT).filter((id) => !ids.has(id)), []);
});

test('the offline copy lists every file the site loads', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const root = new URL('../', import.meta.url);
  const listed = new Set(readFileSync(new URL('sw.js', root), 'utf8').match(/'[^']+\.(js|css|json|png|svg|html|webmanifest)'/g).map((s) => s.slice(1, -1)));
  const onDisk = ['js', 'css', 'data'].flatMap((d) => readdirSync(new URL(d, root), { recursive: true }).filter((f) => /\.\w+$/.test(f)).map((f) => `${d}/${f}`));
  onDisk.push(...readdirSync(root).filter((f) => /\.(html|png|svg|webmanifest)$/.test(f) && !/^og(-home)?\.png$/.test(f)));
  assert.deepEqual([...listed].sort(), onDisk.sort());
});

test('the festival pages for search engines are up to date', async () => {
  const { existsSync, readFileSync } = await import('node:fs');
  const { build } = await import('../scripts/build-pages.mjs');
  const stale = Object.entries(build()).filter(([path, text]) => {
    const file = new URL(`../${path}`, import.meta.url);
    return !existsSync(file) || readFileSync(file, 'utf8') !== text;
  }).map(([path]) => path);
  assert.deepEqual(stale, [], 'run: npm run pages');
});

test('every language covers the whole site', async () => {
  const { readFileSync } = await import('node:fs');
  const { CONTENT, VERSES } = await import('../js/content/index.js');
  const P = await import('../js/panchang.js');
  const { LANGS, DEFAULT_LANG } = await import('../js/lang/index.js');
  assert.deepEqual([DEFAULT_LANG, ...Object.keys(LANGS)], ['en', 'en', 'te', 'ta', 'kn', 'hi']);
  const lists = { star: P.NAKSHATRA, yoga: P.YOGA, sign: P.RASHI, month: P.MASA, weekday: P.VARA, season: P.RITU, year: P.SAMVATSARA, tithi: P.TITHI, karana: [...P.KARANA, ...P.KARANA_FIXED], planet: P.PLANETS };
  const source = ['js/app.js', 'js/party.js', 'js/account.js', 'scripts/build-pages.mjs'].map((f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')).join('\n');
  const used = [...source.matchAll(/\btr\('((?:[^'\\]|\\.)+)'/g)].map((m) => m[1]);
  assert.ok(used.length > 80);
  const script = { te: /[\u0c00-\u0c7f]/, ta: /[\u0b80-\u0bff]/, kn: /[\u0c80-\u0cff]/, hi: /[\u0900-\u097f]/ };
  // A letter from one of the other scripts is a slip in the translation.
  const stray = (code) => new RegExp(Object.entries(script).filter(([k]) => k !== code).map(([, r]) => r.source).join('|').replaceAll('\\u0900-\\u097f', '\\u0900-\\u0963\\u0970-\\u097f'));
  const holes = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
  for (const code of Object.keys(script)) {
    const L = (await import(`../js/lang/${code}.js`)).default, wrong = [];
    const check = (where, s) => { if (!s || !script[code].test(s) || stray(code).test(s)) wrong.push(`${where}: ${s}`); };
    for (const k of used) if (!L.words[k]) wrong.push(`no word for "${k}"`);
    for (const [k, s] of Object.entries(L.words)) { check(k, s); if (holes(k) !== holes(s)) wrong.push(`placeholders differ: ${k}`); }
    for (const [k, s] of Object.entries(L.places)) check(k, s);
    for (const [kind, list] of Object.entries(lists)) assert.equal(L.terms[kind].length, list.length, `${code} ${kind}`);
    assert.deepEqual(Object.values(L.dates).map((x) => x.length), [12, 12, 7, 7]);
    assert.deepEqual(Object.keys(L.verses).sort(), Object.keys(VERSES).sort());
    assert.deepEqual(Object.keys(L.festivals).sort(), Object.keys(CONTENT).sort());
    for (const [id, c] of Object.entries(L.festivals)) {
      for (const s of [c.t, c.n, c.tag, ...c.story, ...c.puja, ...c.poem.split('\n')]) check(id, s);
      if (c.story.length !== CONTENT[id].story.length || c.puja.length !== CONTENT[id].puja.length) wrong.push(`steps or story differ: ${id}`);
    }
    assert.deepEqual(wrong, [], code);
  }
});

test('the party invitations page has the same parts in every language', async () => {
  const { PARTY_TEXT } = await import('../scripts/party-text.mjs');
  const { LANGS } = await import('../js/lang/index.js');
  const shape = (x) => (typeof x === 'string' ? '' : Array.isArray(x) ? x.map(shape) : Object.fromEntries(Object.entries(x).map(([k, v]) => [k, shape(v)])));
  const strings = (x) => (typeof x === 'string' ? [x] : Object.values(x).flatMap(strings));
  const script = { te: /[\u0c00-\u0c7f]/, ta: /[\u0b80-\u0bff]/, kn: /[\u0c80-\u0cff]/, hi: /[\u0900-\u097f]/ };
  assert.deepEqual(Object.keys(PARTY_TEXT), Object.keys(LANGS));
  for (const [code, t] of Object.entries(PARTY_TEXT)) {
    assert.deepEqual(shape(t), shape(PARTY_TEXT.en), code);
    assert.ok(t.description.length <= 160, `${code} description is ${t.description.length} long`);
    for (const [k, r] of Object.entries(script)) for (const s of strings(t)) assert.equal(r.test(s.replace(/[\u0964\u0965]/g, '')), k === code, `${code}: ${s}`);
  }
});

test('search engines are told about the party page, never about a party', async () => {
  const { readFileSync } = await import('node:fs');
  const { build } = await import('../scripts/build-pages.mjs');
  const urls = [...build()['sitemap.xml'].matchAll(/<loc>([^<]+)/g)].map((m) => m[1]);
  assert.equal(urls.filter((u) => u.endsWith('/party-invitations/')).length, 5);
  assert.deepEqual(urls.filter((u) => /[#?]|\/p\/|\/api\//.test(u)), []);
  const { headers } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.deepEqual(headers.find((h) => h.source === '/api/(.*)').headers, [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }]);
});

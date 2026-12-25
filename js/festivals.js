// Festival rules: which civil date each observance falls on, for a place.
import { DAY, at, addDays, civil, key, fromKey, weekday, sun, lunarMonths, tithiSpan, sankranti, moonLon, sunLon, panchang } from './panchang.js';
import * as A from './vendor/astronomy.js';

export const RELIGIONS = {
  hindu: { name: 'Hindu', color: '#e8590c' },
  christian: { name: 'Christian', color: '#d6293e' },
  sikh: { name: 'Sikh', color: '#1f5fd1' },
  muslim: { name: 'Muslim', color: '#0a8754' },
  buddhist: { name: 'Buddhist', color: '#b7791f' },
  jain: { name: 'Jain', color: '#a62b8f' },
  jewish: { name: 'Jewish', color: '#0b7fab' },
  parsi: { name: 'Parsi', color: '#7a4bd0' },
};

/* ---------- parts of the day used to fix a tithi to a date ---------- */
export function windowOf(name, date, place) {
  const { rise, set } = sun(date, place);
  const len = set - rise;
  const day = (a, b) => ({ start: rise + len * a, end: rise + len * b });
  if (name === 'sunrise') return { start: rise, end: rise + 60000 };
  if (name === 'early') return day(0, 0.2);
  if (name === 'morning') return day(0, 0.5);
  if (name === 'midday') return day(0.4, 0.6);
  if (name === 'afternoon') return day(0.6, 0.8);
  if (name === 'predawn') return { start: rise - 96 * 60000, end: rise };
  if (name === 'sunset') return { start: set - 30 * 60000, end: set + 10 * 60000 };
  const night = sun(addDays(date, 1), place).rise - set;
  if (name === 'evening') return { start: set, end: set + night / 5 };
  if (name === 'midnight') return { start: set + (night * 7) / 15, end: set + (night * 8) / 15 };
  if (name === 'moonrise') {
    const r = A.SearchRiseSet(A.Body.Moon, new A.Observer(place.lat, place.lon, 0), +1, new Date(at(date, place.tz, 12)), 1);
    const t = r ? r.date.getTime() : set;
    return { start: t, end: t + 60000 };
  }
  throw new Error(`Unknown window ${name}`);
}

/** The date whose window best overlaps [start, end]; the start date if none does. */
function dayFor({ start, end }, name, place, preferLast = false) {
  let best = null, most = 0;
  const first = addDays(civil(start, place.tz), -1);
  for (let i = 0; i < 5; i++) {
    const d = addDays(first, i);
    const w = windowOf(name, d, place);
    const lap = Math.min(end, w.end) - Math.max(start, w.start);
    if (name === 'early' && lap < w.end - w.start) continue; // must last three muhurtas
    if (lap > most + (preferLast ? -1000 : 1000) && lap > 0) { most = lap; best = d; }
  }
  if (best) return best;
  const d = civil(start, place.tz);
  return start < sun(d, place).rise ? addDays(d, -1) : d;
}

/* ---------- rule builders: (context) => list of dates ---------- */
const S = (n) => n - 1, K = (n) => n + 14; // Shukla and Krishna tithi numbers
const lunar = (masa, tithi, win = 'sunrise') => (c) => c.months.filter((m) => m.masa === masa && !m.adhika).map((m) => dayFor(tithiSpan(m, tithi), win, c.place));
const monthly = (tithi, win = 'sunrise', preferLast = false) => (c) => c.months.map((m) => dayFor(tithiSpan(m, tithi), win, c.place, preferLast));
const fixed = (m, d) => (c) => [{ y: c.year, m, d }];
const offset = (rule, n) => (c) => rule(c).map((d) => addDays(d, n));
const solar = (sign) => (c) => {
  const t = sankranti(c.year, sign);
  const d = civil(t, c.place.tz);
  return [t > sun(d, c.place).set ? addDays(d, 1) : d];
};
const nakshatraAt = (ms) => Math.floor(moonLon(ms) / (360 / 27));
const noon = (d, place) => { const s = sun(d, place); return (s.rise + s.set) / 2; };
/** Day in a solar month whose midday falls in a nakshatra; the later one if two. */
const star = (sign, nak) => (c) => {
  const from = civil(sankranti(c.year, sign), c.place.tz);
  let hit = null;
  for (let i = 0; i < 31; i++) {
    const d = addDays(from, i);
    const t = noon(d, c.place);
    if (Math.floor(sunLon(t) / 30) === sign && nakshatraAt(t) === nak) hit = d;
  }
  return hit ? [hit] : [];
};
/** Pushya star nearest the full moon of the Tamil month Thai. */
const thaipusam = (c) => {
  const from = civil(sankranti(c.year, 9), c.place.tz);
  let best = null, gap = 999;
  for (let i = 0; i < 31; i++) {
    const d = addDays(from, i), t = noon(d, c.place);
    const off = Math.abs(A.MoonPhase(new Date(t)) - 180);
    if (nakshatraAt(t) === 7 && off < gap) { gap = off; best = d; }
  }
  return best ? [best] : [];
};
/** Ashtami at midnight, moving a day later when only that night has Rohini too. */
const janmashtami = (c) => c.months.filter((m) => m.masa === 4 && !m.adhika).map((m) => {
  const span = tithiSpan(m, 22), d = dayFor(span, 'midnight', c.place), next = addDays(d, 1);
  const rohini = (x) => nakshatraAt(windowOf('midnight', x, c.place).start) === 3;
  const rise = sun(next, c.place).rise;
  return rise > span.start && rise < span.end && rohini(next) && !rohini(d) ? next : d;
});
const holika = (c) => c.months.filter((m) => m.masa === 11 && !m.adhika).map((m) => {
  const span = tithiSpan(m, 14);
  const d = dayFor(span, 'evening', c.place);
  const next = addDays(d, 1), s = sun(next, c.place);
  const bhadraEnds = (span.start + span.end) / 2; // Bhadra is the first half of Purnima
  const late = bhadraEnds > at(next, c.place.tz) && span.end > s.rise + (s.set - s.rise) * 0.875;
  return late ? next : d;
});
const varalakshmi = (c) => lunar(4, S(15))(c).map((d) => addDays(d, -((weekday(d) + 2) % 7)));
function easterDate(year, orthodox) {
  if (orthodox) {
    const a = year % 4, b = year % 7, c = year % 19;
    const d = (19 * c + 15) % 30, e = (2 * a + 4 * b - d + 34) % 7;
    const n = d + e + 114;
    return addDays({ y: year, m: Math.floor(n / 31), d: (n % 31) + 1 }, 13);
  }
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return { y: year, m: Math.floor(n / 31), d: (n % 31) + 1 };
}
const easter = (n = 0) => (c) => [addDays(easterDate(c.year), n)];
const advent = (c) => { const x = { y: c.year, m: 12, d: 24 }; return [addDays(x, -weekday(x) - 21)]; };

const tables = new Map();
/** Every civil date of a year keyed by its date in another calendar. */
function table(calendar, year) {
  const id = calendar + year;
  if (!tables.has(id)) {
    const f = new Intl.DateTimeFormat('en-u-ca-' + calendar, { timeZone: 'UTC', month: calendar === 'hebrew' ? 'long' : 'numeric', day: 'numeric' });
    const map = new Map();
    for (let t = Date.UTC(year, 0, 1); t <= Date.UTC(year, 11, 31); t += DAY) {
      const p = Object.fromEntries(f.formatToParts(t).map((x) => [x.type, x.value]));
      const k = `${p.month} ${p.day}`;
      map.set(k, [...(map.get(k) || []), civil(t, 'UTC')]);
    }
    tables.set(id, map);
  }
  return tables.get(id);
}
const SOUTH_ASIA = /^Asia\/(Kolkata|Calcutta|Karachi|Dhaka|Colombo|Kathmandu|Katmandu)$/;
// Umm al-Qura calendar; South Asian sightings usually fall one day later.
const hijri = (m, d) => (c) => (table('islamic-umalqura', c.year).get(`${m} ${d}`) || []).map((x) => addDays(x, SOUTH_ASIA.test(c.place.tz) ? 1 : 0));
const hebrew = (month, d) => (c) => [].concat(month).flatMap((m) => table('hebrew', c.year).get(`${m} ${d}`) || []);
/** The Shahenshahi calendar has 365 days and no leap day. */
const parsi = (n) => (c) => {
  const base = Date.UTC(2023, 7, 16) + n * DAY;
  const k = Math.ceil((Date.UTC(c.year, 0, 1) - base) / (365 * DAY));
  return [civil(base + k * 365 * DAY, 'UTC')];
};

const diwali = lunar(6, K(15), 'evening');
const samvatsari = lunar(5, S(4));

// [id, religion, rule, days, time of worship]
const RULES = [
  ['sankranti', 'hindu', solar(9), 1, 'morning'],
  ['vasant-panchami', 'hindu', lunar(10, S(5), 'morning'), 1, 'morning'],
  ['ratha-saptami', 'hindu', lunar(10, S(7)), 1, 'sunrise'],
  ['thaipusam', 'hindu', thaipusam, 1, 'morning'],
  ['shivaratri', 'hindu', lunar(10, K(14), 'midnight'), 1, 'midnight'],
  ['holika', 'hindu', holika, 1, 'evening'],
  ['holi', 'hindu', offset(holika, 1), 1, 'morning'],
  ['ugadi', 'hindu', lunar(0, S(1)), 1, 'morning'],
  ['ram-navami', 'hindu', lunar(0, S(9), 'midday'), 1, 'midday'],
  ['hanuman-jayanti', 'hindu', lunar(0, S(15)), 1, 'sunrise'],
  ['solar-new-year', 'hindu', solar(0), 1, 'morning'],
  ['akshaya-tritiya', 'hindu', lunar(1, S(3), 'early'), 1, 'morning'],
  ['rath-yatra', 'hindu', lunar(3, S(2)), 1, 'morning'],
  ['guru-purnima', 'hindu', lunar(3, S(15)), 1, 'morning'],
  ['nag-panchami', 'hindu', lunar(4, S(5)), 1, 'morning'],
  ['varalakshmi', 'hindu', varalakshmi, 1, 'evening'],
  ['raksha-bandhan', 'hindu', lunar(4, S(15), 'early'), 1, 'morning'],
  ['onam', 'hindu', star(4, 21), 1, 'morning'],
  ['janmashtami', 'hindu', janmashtami, 1, 'midnight'],
  ['ganesh-chaturthi', 'hindu', lunar(5, S(4), 'midday'), 1, 'midday'],
  ['anant-chaturdashi', 'hindu', lunar(5, S(14)), 1, 'morning'],
  ['mahalaya', 'hindu', lunar(5, K(15), 'afternoon'), 1, 'afternoon'],
  ['navratri', 'hindu', lunar(6, S(1)), 'dussehra', 'morning'],
  ['durga-ashtami', 'hindu', lunar(6, S(8)), 1, 'morning'],
  ['dussehra', 'hindu', lunar(6, S(10), 'afternoon'), 1, 'afternoon'],
  ['sharad-purnima', 'hindu', lunar(6, S(15), 'evening'), 1, 'moonrise'],
  ['karva-chauth', 'hindu', lunar(6, K(4), 'moonrise'), 1, 'moonrise'],
  ['dhanteras', 'hindu', lunar(6, K(13), 'evening'), 1, 'evening'],
  ['diwali', 'hindu', diwali, 1, 'evening'],
  ['narak-chaturdashi', 'hindu', lunar(6, K(14), 'predawn'), 1, 'predawn'],
  ['govardhan', 'hindu', lunar(7, S(1)), 1, 'morning'],
  ['bhai-dooj', 'hindu', lunar(7, S(2), 'afternoon'), 1, 'afternoon'],
  ['chhath', 'hindu', lunar(7, S(6)), 1, 'sunset'],
  ['tulsi-vivah', 'hindu', lunar(7, S(12)), 1, 'evening'],
  ['kartik-purnima', 'hindu', lunar(7, S(15)), 1, 'evening'],
  ['kaal-bhairav', 'hindu', lunar(7, K(8)), 1, 'midnight'],
  ['vivah-panchami', 'hindu', lunar(8, S(5)), 1, 'morning'],
  ['gita-jayanti', 'hindu', lunar(8, S(11)), 1, 'morning'],
  ['datta-jayanti', 'hindu', lunar(8, S(15), 'evening'), 1, 'evening'],
  ['tulsi-pujan', 'hindu', fixed(12, 25), 1, 'morning'],

  ['ekadashi', 'hindu', (c) => [...monthly(S(11), 'sunrise', true)(c), ...monthly(K(11), 'sunrise', true)(c)], 1, 'morning'],
  ['pradosh', 'hindu', (c) => [...monthly(S(13), 'evening')(c), ...monthly(K(13), 'evening')(c)], 1, 'evening'],
  ['sankashti', 'hindu', monthly(K(4), 'moonrise'), 1, 'moonrise'],
  ['purnima', 'hindu', monthly(S(15)), 1, 'moonrise'],
  ['amavasya', 'hindu', monthly(K(15)), 1, 'midday'],

  ['orthodox-christmas', 'christian', fixed(1, 7)],
  ['epiphany', 'christian', fixed(1, 6)],
  ['ash-wednesday', 'christian', easter(-46)],
  ['palm-sunday', 'christian', easter(-7)],
  ['good-friday', 'christian', easter(-2)],
  ['easter', 'christian', easter()],
  ['orthodox-easter', 'christian', (c) => [easterDate(c.year, true)]],
  ['pentecost', 'christian', easter(49)],
  ['assumption', 'christian', fixed(8, 15)],
  ['all-saints', 'christian', fixed(11, 1)],
  ['advent', 'christian', advent],
  ['christmas', 'christian', fixed(12, 25)],

  ['gobind-singh', 'sikh', lunar(9, S(7))],
  ['hola-mohalla', 'sikh', offset(holika, 1)],
  ['vaisakhi', 'sikh', fixed(4, 14)],
  ['arjan-dev', 'sikh', lunar(2, S(4))],
  ['bandi-chhor', 'sikh', diwali],
  ['nanak', 'sikh', lunar(7, S(15))],
  ['tegh-bahadur', 'sikh', fixed(11, 24)],
  ['shaheedi', 'sikh', fixed(12, 20), 8],

  ['miraj', 'muslim', hijri(7, 27)],
  ['shab-e-barat', 'muslim', hijri(8, 15)],
  ['ramadan', 'muslim', hijri(9, 1), 'eid-al-fitr'],
  ['laylat-al-qadr', 'muslim', hijri(9, 27)],
  ['eid-al-fitr', 'muslim', hijri(10, 1)],
  ['eid-al-adha', 'muslim', hijri(12, 10)],
  ['hijri-new-year', 'muslim', hijri(1, 1)],
  ['ashura', 'muslim', hijri(1, 10)],
  ['mawlid', 'muslim', hijri(3, 12)],

  ['parinirvana', 'buddhist', fixed(2, 15)],
  ['vesak', 'buddhist', lunar(1, S(15))],
  ['dhamma-day', 'buddhist', lunar(3, S(15))],
  ['bodhi-day', 'buddhist', fixed(12, 8)],

  ['mahavir-jayanti', 'jain', lunar(0, S(13))],
  ['paryushan', 'jain', offset(samvatsari, -7), 7],
  ['samvatsari', 'jain', samvatsari],
  ['das-lakshan', 'jain', lunar(5, S(5)), 10],
  ['mahavir-nirvana', 'jain', diwali],

  ['tu-bishvat', 'jewish', hebrew('Shevat', 15)],
  ['purim', 'jewish', hebrew(['Adar', 'Adar II'], 14)],
  ['pesach', 'jewish', hebrew('Nisan', 15), 8],
  ['shavuot', 'jewish', hebrew('Sivan', 6), 2],
  ['rosh-hashanah', 'jewish', hebrew('Tishri', 1), 2],
  ['yom-kippur', 'jewish', hebrew('Tishri', 10)],
  ['sukkot', 'jewish', hebrew('Tishri', 15), 7],
  ['simchat-torah', 'jewish', hebrew('Tishri', 23)],
  ['hanukkah', 'jewish', hebrew('Kislev', 25), 8],

  ['nowruz', 'parsi', fixed(3, 21)],
  ['parsi-new-year', 'parsi', parsi(0)],
  ['khordad-sal', 'parsi', parsi(5)],
];
const MONTHLY = new Set(['ekadashi', 'pradosh', 'sankashti', 'purnima', 'amavasya']);

const years = new Map();
/** Every observance that begins in a civil year at a place, in date order. */
export function yearEvents(year, place) {
  const id = `${year},${place.lat},${place.lon},${place.tz}`;
  if (years.has(id)) return years.get(id);
  const c = { year, place, months: lunarMonths(Date.UTC(year - 1, 11, 1), Date.UTC(year + 1, 1, 1)) };
  const out = [], seen = new Set();
  for (const [fid, religion, rule, days = 1, time] of RULES) {
    for (const d of rule(c)) {
      const k = key(d);
      if (d.y !== year || seen.has(fid + k)) continue;
      seen.add(fid + k);
      out.push({ id: fid, religion, date: k, days, time, minor: MONTHLY.has(fid) });
    }
  }
  for (const e of out) { // a string means "until that festival"
    if (typeof e.days === 'string') {
      const until = out.find((x) => x.id === e.days && x.date > e.date);
      e.days = until ? Math.round((Date.parse(until.date) - Date.parse(e.date)) / DAY) : 1;
    }
    e.last = key(addDays(fromKey(e.date), e.days - 1));
  }
  // A named Hindu festival already covers the monthly fast it falls on.
  const named = new Set(out.filter((e) => e.religion === 'hindu' && !e.minor && e.id !== 'tulsi-pujan').map((e) => e.date));
  const list = out.filter((e) => !(['ekadashi', 'purnima', 'amavasya'].includes(e.id) && named.has(e.date)));
  list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.minor - b.minor));
  years.set(id, list);
  return list;
}

const WEEKDAY_IDS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** Observances on one date, grouped by religion. Hindu always has a weekday deity. */
export function dayEvents(date, place) {
  const k = key(date);
  const all = [...yearEvents(date.y - 1, place).filter((e) => e.last >= `${date.y}`), ...yearEvents(date.y, place)];
  const hits = all.filter((e) => e.date <= k && k <= e.last)
    .map((e) => ({ ...e, day: Math.round((Date.parse(k) - Date.parse(e.date)) / DAY) + 1 }));
  // One-day festivals lead, then festivals in progress, then monthly fasts.
  hits.sort((a, b) => a.minor - b.minor || (a.days > 1) - (b.days > 1));
  const groups = new Map();
  for (const e of hits) groups.set(e.religion, [...(groups.get(e.religion) || []), e]);
  const daily = { id: WEEKDAY_IDS[weekday(date)], religion: 'hindu', date: k, days: 1, day: 1, time: 'morning', daily: true };
  groups.set('hindu', [...(groups.get('hindu') || []), daily]);
  const rank = (r) => { const e = groups.get(r)[0]; return e.daily ? 3 : e.minor ? 2 : e.id === 'tulsi-pujan' ? 1 : 0; }; // that day is a recent observance
  return [...groups.keys()].sort((a, b) => rank(a) - rank(b)).map((religion) => ({ religion, events: groups.get(religion) }));
}
/** Next observances after a date. */
export function upcoming(date, place, count, religion) {
  const k = key(date);
  return [...yearEvents(date.y, place), ...yearEvents(date.y + 1, place)]
    .filter((e) => e.date > k && !e.minor && (!religion || e.religion === religion)).slice(0, count);
}
export { panchang };

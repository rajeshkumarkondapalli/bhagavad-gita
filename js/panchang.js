// Panchang engine: every value is computed from Sun and Moon positions for a
// place ({ lat, lon, tz }) and a civil date ({ y, m, d }). Times are epoch ms.
import * as A from './vendor/astronomy.js';

export const DAY = 86400000;
const MIN = 60000;
const mod = (a, n) => ((a % n) + n) % n;

export const TITHI = ['Pratipada', 'Dwitiya', 'Tritiya', 'Chaturthi', 'Panchami', 'Shashthi', 'Saptami', 'Ashtami', 'Navami', 'Dashami', 'Ekadashi', 'Dwadashi', 'Trayodashi', 'Chaturdashi', 'Purnima'];
export const NAKSHATRA = ['Ashwini', 'Bharani', 'Krittika', 'Rohini', 'Mrigashira', 'Ardra', 'Punarvasu', 'Pushya', 'Ashlesha', 'Magha', 'Purva Phalguni', 'Uttara Phalguni', 'Hasta', 'Chitra', 'Swati', 'Vishakha', 'Anuradha', 'Jyeshtha', 'Mula', 'Purva Ashadha', 'Uttara Ashadha', 'Shravana', 'Dhanishta', 'Shatabhisha', 'Purva Bhadrapada', 'Uttara Bhadrapada', 'Revati'];
export const YOGA = ['Vishkambha', 'Priti', 'Ayushman', 'Saubhagya', 'Shobhana', 'Atiganda', 'Sukarma', 'Dhriti', 'Shula', 'Ganda', 'Vriddhi', 'Dhruva', 'Vyaghata', 'Harshana', 'Vajra', 'Siddhi', 'Vyatipata', 'Variyana', 'Parigha', 'Shiva', 'Siddha', 'Sadhya', 'Shubha', 'Shukla', 'Brahma', 'Indra', 'Vaidhriti'];
export const RASHI = ['Mesha (Aries)', 'Vrishabha (Taurus)', 'Mithuna (Gemini)', 'Karka (Cancer)', 'Simha (Leo)', 'Kanya (Virgo)', 'Tula (Libra)', 'Vrishchika (Scorpio)', 'Dhanu (Sagittarius)', 'Makara (Capricorn)', 'Kumbha (Aquarius)', 'Meena (Pisces)'];
export const MASA = ['Chaitra', 'Vaishakha', 'Jyeshtha', 'Ashadha', 'Shravana', 'Bhadrapada', 'Ashwina', 'Kartika', 'Margashirsha', 'Pausha', 'Magha', 'Phalguna'];
export const VARA = ['Ravivara', 'Somavara', 'Mangalavara', 'Budhavara', 'Guruvara', 'Shukravara', 'Shanivara'];
export const RITU = ['Vasanta (spring)', 'Grishma (summer)', 'Varsha (monsoon)', 'Sharad (autumn)', 'Hemanta (early winter)', 'Shishira (late winter)'];
export const SAMVATSARA = 'Prabhava Vibhava Shukla Pramoda Prajapati Angirasa Shrimukha Bhava Yuva Dhatri Ishvara Bahudhanya Pramathi Vikrama Vrisha Chitrabhanu Svabhanu Tarana Parthiva Vyaya Sarvajit Sarvadhari Virodhi Vikriti Khara Nandana Vijaya Jaya Manmatha Durmukha Hemalamba Vilamba Vikari Sharvari Plava Shubhakrit Shobhakrit Krodhi Vishvavasu Parabhava Plavanga Kilaka Saumya Sadharana Virodhikrit Paridhavi Pramadi Ananda Rakshasa Nala Pingala Kalayukta Siddharthi Raudra Durmati Dundubhi Rudhirodgari Raktakshi Krodhana Akshaya'.split(' ');
export const KARANA = ['Bava', 'Balava', 'Kaulava', 'Taitila', 'Garaja', 'Vanija', 'Vishti (Bhadra)'];
export const KARANA_FIXED = ['Kimstughna', 'Shakuni', 'Chatushpada', 'Naga'];
export const PLANETS = ['Sun', 'Venus', 'Mercury', 'Moon', 'Saturn', 'Jupiter', 'Mars'];

/* ---------- civil time ---------- */
const formatters = new Map();
function parts(ms, tz) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    formatters.set(tz, f);
  }
  const o = {};
  for (const p of f.formatToParts(ms)) o[p.type] = +p.value;
  return o;
}
export function civil(ms, tz) {
  const p = parts(ms, tz);
  return { y: p.year, m: p.month, d: p.day };
}
/** Epoch ms of local wall-clock time on a civil date. */
export function at({ y, m, d }, tz, hour = 0) {
  const want = Date.UTC(y, m - 1, d) + hour * 3600000;
  let t = want;
  for (let i = 0; i < 3; i++) {
    const p = parts(t, tz);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    if (shown === want) break;
    t += want - shown;
  }
  return t;
}
export function addDays({ y, m, d }, n) {
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}
export const key = ({ y, m, d }) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
export const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return { y, m, d }; };
export const weekday = ({ y, m, d }) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();

/* ---------- longitudes ---------- */
const time = (ms) => A.MakeTime(new Date(ms));
function ayanamsa(t) { // Lahiri (Chitrapaksha), including nutation to match true longitudes
  const T = t.tt / 36525;
  return 23.857092 + 1.396971 * T + 0.0003086 * T * T + A.e_tilt(t).dpsi / 3600;
}
const sunTrop = (t) => A.SunPosition(t).elon;
const moonTrop = (t) => A.EclipticGeoMoon(t).lon;
export const sunLon = (ms) => { const t = time(ms); return mod(sunTrop(t) - ayanamsa(t), 360); };
export const moonLon = (ms) => { const t = time(ms); return mod(moonTrop(t) - ayanamsa(t), 360); };
export const elongation = (ms) => { const t = time(ms); return mod(moonTrop(t) - sunTrop(t), 360); };
const yogaSum = (ms) => { const t = time(ms); return mod(moonTrop(t) + sunTrop(t) - 2 * ayanamsa(t), 360); };

/** Time near `guess` at which a steadily growing angle equals `target`. */
function solve(fn, target, guess, perDay) {
  let t = guess;
  for (let i = 0; i < 12; i++) {
    const diff = mod(target - fn(t) + 180, 360) - 180;
    const step = (diff / perDay) * DAY;
    t += step;
    if (Math.abs(step) < 500) break;
  }
  return t;
}
function nextAngle(fn, target, from, perDay) {
  return solve(fn, target, from + (mod(target - fn(from), 360) / perDay) * DAY, perDay);
}
const R_TITHI = 12.19, R_MOON = 13.176, R_YOGA = 14.16, R_SUN = 0.9856;

/** Segments of an angular element that touch [from, to]. */
function segments(fn, size, count, perDay, from, to) {
  const out = [];
  let index = Math.floor(fn(from) / size) % count;
  let start = solve(fn, index * size, from - (mod(fn(from) - index * size, 360) / perDay) * DAY, perDay);
  while (start < to) {
    const end = nextAngle(fn, mod((index + 1) * size, 360), start + 60 * MIN, perDay);
    if (end > from) out.push({ index, start, end });
    index = (index + 1) % count;
    start = end;
  }
  return out;
}

/* ---------- rise and set ---------- */
const riseCache = new Map();
function riseSet(body, dir, place, from, limit) {
  const id = `${body}${dir}${place.lat},${place.lon},${from}`;
  if (!riseCache.has(id)) {
    if (riseCache.size > 9000) riseCache.clear();
    const r = A.SearchRiseSet(A.Body[body], new A.Observer(place.lat, place.lon, 0), dir, new Date(from), limit);
    riseCache.set(id, r ? r.date.getTime() : null);
  }
  return riseCache.get(id);
}
/** Sunrise and sunset for a civil date. `polar` marks days without one of them. */
export function sun(date, place) {
  const start = at(date, place.tz);
  let rise = riseSet('Sun', +1, place, start, 1);
  let set = rise && riseSet('Sun', -1, place, rise, 1);
  const polar = !rise || !set;
  if (polar) { // no true sunrise: fall back to 6 am and 6 pm local solar time
    const noon = Date.UTC(date.y, date.m - 1, date.d, 12) - (place.lon / 15) * 3600000;
    rise = noon - DAY / 4;
    set = noon + DAY / 4;
  }
  return { rise, set, polar };
}

/* ---------- names ---------- */
export function tithiName(i) {
  const n = i % 15;
  if (i === 29) return 'Amavasya';
  if (i === 14) return 'Purnima';
  return `${i < 15 ? 'Shukla' : 'Krishna'} ${TITHI[n]}`;
}
export function karanaName(i) {
  if (i === 0) return KARANA_FIXED[0];
  if (i >= 57) return KARANA_FIXED[i - 56];
  return KARANA[(i - 1) % 7];
}

/* ---------- lunar months ---------- */
const newMoonAfter = (ms) => nextAngle(elongation, 0, ms, R_TITHI);
const monthCache = new Map();
/** Amanta lunar months whose new moon falls in [from, to]. */
export function lunarMonths(from, to) {
  const id = `${from},${to}`;
  if (monthCache.has(id)) return monthCache.get(id);
  const out = [];
  let start = newMoonAfter(from - 31 * DAY);
  while (start < to) {
    const end = newMoonAfter(start + 20 * DAY);
    const a = Math.floor(sunLon(start) / 30), b = Math.floor(sunLon(end) / 30);
    out.push({ start, end, masa: (a + 1) % 12, adhika: a === b });
    start = end;
  }
  monthCache.set(id, out);
  return out;
}
/** Start and end of tithi `i` (0 to 29) in a lunar month. */
export function tithiSpan(month, i) {
  const edge = (k) => (k === 0 ? month.start : k === 30 ? month.end
    : solve(elongation, k * 12, month.start + (k / 30) * (month.end - month.start), R_TITHI));
  return { start: edge(i), end: edge(i + 1) };
}
/** Moment the Sun enters sidereal sign `sign` (0 = Mesha) in a civil year. */
export const sankranti = (year, sign) => nextAngle(sunLon, sign * 30, Date.UTC(year, 0, 1), R_SUN);

/* ---------- good and bad times ---------- */
const RAHU = [8, 2, 7, 5, 6, 4, 3], YAMA = [5, 4, 3, 2, 1, 7, 6], GULIKA = [7, 6, 5, 4, 3, 2, 1];
const DUR = [[14], [9, 12], [4], [8], [6, 12], [4, 9], [1, 2]];
const CHOGHADIYA_DAY = ['Udveg', 'Char', 'Labh', 'Amrit', 'Kaal', 'Shubh', 'Rog'];
const CHOGHADIYA_NIGHT = ['Shubh', 'Amrit', 'Char', 'Rog', 'Kaal', 'Labh', 'Udveg'];
const DAY_FIRST = [0, 3, 6, 2, 5, 1, 4], NIGHT_FIRST = [0, 2, 4, 6, 1, 3, 5];
const QUALITY = { Amrit: 'good', Shubh: 'good', Labh: 'good', Char: 'neutral', Udveg: 'bad', Kaal: 'bad', Rog: 'bad' };
export const CHOGHADIYA_USE = {
  Amrit: 'Best for all work', Shubh: 'Good for ceremonies and marriage', Labh: 'Good for business and learning',
  Char: 'Fine for travel', Udveg: 'Avoid, except government work', Kaal: 'Avoid new work', Rog: 'Avoid, brings disputes',
};
// Ghatis (1/60 of the nakshatra) at which Varjyam and Amrit Kalam begin.
const VARJYAM = [50, 24, 30, 40, 14, 21, 30, 20, 32, 30, 20, 18, 21, 20, 14, 14, 10, 14, 56, 24, 20, 10, 10, 18, 16, 24, 30];
const AMRITA = [42, 48, 54, 52, 38, 35, 54, 44, 56, 54, 44, 42, 45, 44, 38, 38, 34, 38, 44, 48, 44, 34, 34, 42, 40, 48, 54];

export function panchang(date, place) {
  const wd = weekday(date);
  const s = sun(date, place);
  const next = sun(addDays(date, 1), place);
  const prev = sun(addDays(date, -1), place);
  const { rise, set } = s;
  const end = next.rise;
  const dayLen = set - rise, nightLen = end - set, lastNight = rise - prev.set;
  const eighth = (n) => ({ start: rise + (dayLen * (n - 1)) / 8, end: rise + (dayLen * n) / 8 });
  const muhurta = (n) => ({ start: rise + (dayLen * (n - 1)) / 15, end: rise + (dayLen * n) / 15 });
  const night = (n) => ({ start: set + (nightLen * (n - 1)) / 15, end: set + (nightLen * n) / 15 });

  const tithi = segments(elongation, 12, 30, R_TITHI, rise, end).map((x) => ({ ...x, name: tithiName(x.index) }));
  const nakshatra = segments(moonLon, 360 / 27, 27, R_MOON, rise, end).map((x) => ({ ...x, name: NAKSHATRA[x.index] }));
  const yoga = segments(yogaSum, 360 / 27, 27, R_YOGA, rise, end).map((x) => ({ ...x, name: YOGA[x.index] }));
  const karana = segments(elongation, 6, 60, R_TITHI, rise, end).map((x) => ({ ...x, name: karanaName(x.index) }));

  const month = lunarMonths(at({ y: date.y, m: 1, d: 1 }, 'UTC'), at({ y: date.y, m: 12, d: 31 }, 'UTC') + DAY)
    .find((m) => rise >= m.start && rise < m.end);
  const waning = tithi[0].index >= 15;
  // The lunar year turns at Chaitra Shukla 1, so late-winter months in the
  // first months of a civil year still belong to the previous lunar year.
  const shaka = date.y - 78 - (month.masa >= 8 && date.m <= 4 ? 1 : 0);

  const good = [], bad = [];
  const add = (list, name, span, why) => { if (span.end > span.start) list.push({ name, ...span, why }); };
  add(good, 'Brahma Muhurta', { start: rise - (lastNight * 2) / 15, end: rise - lastNight / 15 }, 'Prayer, meditation and study');
  if (wd !== 3) add(good, 'Abhijit Muhurta', muhurta(8), 'Starting anything new');
  add(good, 'Vijaya Muhurta', muhurta(11), 'Journeys and winning efforts');
  add(good, 'Godhuli Muhurta', { start: set, end: set + 24 * MIN }, 'Evening lamp and blessings');
  add(good, 'Nishita Muhurta', night(8), 'Midnight worship');
  add(bad, 'Rahu Kaal', eighth(RAHU[wd]), 'Avoid beginning new work');
  add(bad, 'Yamaganda', eighth(YAMA[wd]), 'Avoid travel and money matters');
  add(bad, 'Gulika Kaal', eighth(GULIKA[wd]), 'Avoid what you would not repeat');
  for (const n of DUR[wd]) add(bad, 'Dur Muhurta', muhurta(n), 'Avoid auspicious ceremonies');
  if (wd === 2) add(bad, 'Dur Muhurta', night(7), 'Avoid auspicious ceremonies');
  for (const n of nakshatra) {
    const g = (n.end - n.start) / 60;
    const span = (from) => ({ start: n.start + from * g, end: n.start + (from + 4) * g });
    const starts = (x) => x.start >= rise && x.start < end;
    const am = span(AMRITA[n.index]);
    if (starts(am)) add(good, 'Amrit Kalam', am, 'Nectar time, good for all work');
    for (const v of n.index === 18 ? [20, 56] : [VARJYAM[n.index]]) if (starts(span(v))) add(bad, 'Varjyam', span(v), 'Avoid auspicious work');
  }
  for (const k of karana) {
    if (k.name.startsWith('Vishti')) add(bad, 'Bhadra', { start: Math.max(k.start, rise), end: Math.min(k.end, end) }, 'Avoid weddings, travel and tying rakhi');
  }
  good.sort((a, b) => a.start - b.start);
  bad.sort((a, b) => a.start - b.start);

  const chog = (names, first, from, len) => Array.from({ length: 8 }, (_, i) => {
    const name = names[(first + i) % 7];
    return { name, quality: QUALITY[name], start: from + (len * i) / 8, end: from + (len * (i + 1)) / 8 };
  });
  const lord = PLANETS.indexOf(['Sun', 'Moon', 'Mars', 'Mercury', 'Jupiter', 'Venus', 'Saturn'][wd]);
  const hora = Array.from({ length: 24 }, (_, i) => {
    const [from, len, n] = i < 12 ? [rise, dayLen, i] : [set, nightLen, i - 12];
    return { name: PLANETS[(lord + i) % 7], start: from + (len * n) / 12, end: from + (len * (n + 1)) / 12 };
  });

  const midnight = at(date, place.tz), tomorrow = at(addDays(date, 1), place.tz);
  const today = (t) => (t !== null && t < tomorrow ? t : null);
  const solar = Math.floor(sunLon(rise) / 30);
  return {
    date, place, weekday: wd, vara: VARA[wd], sunrise: rise, sunset: set, nextSunrise: end, polar: s.polar,
    moonrise: today(riseSet('Moon', +1, place, midnight, 2)), moonset: today(riseSet('Moon', -1, place, midnight, 2)),
    tithi, nakshatra, yoga, karana,
    paksha: waning ? 'Krishna Paksha (waning)' : 'Shukla Paksha (waxing)',
    amanta: (month.adhika ? 'Adhika ' : '') + MASA[month.masa],
    purnimanta: (month.adhika ? 'Adhika ' : '') + MASA[(month.masa + (waning && !month.adhika ? 1 : 0)) % 12],
    shaka, vikram: shaka + 135, samvatsara: SAMVATSARA[mod(shaka - 1909, 60)],
    sunSign: RASHI[solar], moonSign: RASHI[Math.floor(moonLon(rise) / 30)],
    ritu: RITU[Math.floor(month.masa / 2)], ayana: solar >= 9 || solar < 3 ? 'Uttarayana (northward)' : 'Dakshinayana (southward)',
    moonPhase: elongation(rise), good, bad,
    choghadiya: { day: chog(CHOGHADIYA_DAY, DAY_FIRST[wd], rise, dayLen), night: chog(CHOGHADIYA_NIGHT, NIGHT_FIRST[wd], set, nightLen) },
    hora,
  };
}

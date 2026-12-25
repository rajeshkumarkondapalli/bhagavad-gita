// Languages. English text is the key: each language file maps it to its own words,
// and anything it leaves out shows in English.
import { CONTENT, VERSES } from '../content/index.js';
import { NAKSHATRA, YOGA, RASHI, MASA, VARA, RITU, SAMVATSARA, TITHI, KARANA, KARANA_FIXED, PLANETS } from '../panchang.js';

export const LANGS = { en: 'English', te: 'తెలుగు', ta: 'தமிழ்', kn: 'ಕನ್ನಡ', hi: 'हिन्दी' };
export const DEFAULT_LANG = 'en';

const packs = {
  en: async () => ({}),
  te: () => import('./te.js'),
  ta: () => import('./ta.js'),
  kn: () => import('./kn.js'),
  hi: () => import('./hi.js'),
};
const TERMS = {
  star: NAKSHATRA, yoga: YOGA, sign: RASHI, month: MASA, weekday: VARA, season: RITU, year: SAMVATSARA, tithi: TITHI, karana: [...KARANA, ...KARANA_FIXED], planet: PLANETS,
};

const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, k) => values[k]);

function language(code, { words = {}, terms = {}, dates, places = {}, verses = {}, festivals = {} }) {
  const tr = (text, values = {}) => fill(words[text] ?? text, values);
  /** Name of a panchang element, such as term('star', 'Rohini'). */
  const term = (kind, name) => terms[kind]?.[TERMS[kind].indexOf(name)] ?? name;
  return {
    code, tr, term,
    tithi(name) {
      const [paksha, n] = name.split(' ');
      return n ? `${tr(paksha)} ${term('tithi', n)}` : tr(name);
    },
    month: (name) => (name.startsWith('Adhika ') ? `${tr('Adhika')} ${term('month', name.slice(7))}` : term('month', name)),
    place: (name) => name.split(', ').map((x) => places[x] ?? x).join(', '),
    /** A civil date, with the same options as toLocaleDateString. */
    date({ y, m, d }, o) {
      const t = new Date(Date.UTC(y, m - 1, d));
      if (!dates) return t.toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
      const wd = t.getUTCDay();
      const rest = [o.day && d, o.month && dates[o.month === 'long' ? 'months' : 'monthsShort'][m - 1], o.year && y].filter(Boolean).join(' ');
      const day = o.weekday && dates[o.weekday === 'long' ? 'days' : 'daysShort'][wd];
      return [day, rest].filter(Boolean).join(', ');
    },
    content: (id) => ({ ...CONTENT[id], ...festivals[id] }),
    verse: (id) => VERSES[id] && { ...VERSES[id], ...verses[id] },
  };
}

const loaded = new Map();
export async function loadLang(code) {
  if (!loaded.has(code)) loaded.set(code, language(code, (await packs[code]()).default ?? {}));
  return loaded.get(code);
}

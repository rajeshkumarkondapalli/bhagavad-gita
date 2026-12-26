import { panchang, civil, key, fromKey, addDays, weekday, CHOGHADIYA_USE } from './panchang.js';
import { RELIGIONS, dayEvents, yearEvents, upcoming, windowOf } from './festivals.js';
import { LANGS, DEFAULT_LANG, loadLang } from './lang/index.js';
import { draw, moonIcon, paint } from './art.js';
import { ZONES } from './zones.js';
import { $, esc, icon, store } from './util.js';
import { accountIcon, email, openAccount, startAccount } from './account.js';
import { createParty } from './party.js';

const ICONS = {
  pin: icon('<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.500C5 14.800 12 21 12 21z"/><circle cx="12" cy="9.500" r="2.500"/>'),
  lang: icon('<path d="M3 6h11M8.500 3.500V6M12 6c-1 4-4 7.500-8.500 9.500M5.500 9.500c1.500 2.800 4 5 7 6M12 20.500l4.500-10 4.500 10M13.600 17h5.800"/>'),
  check: icon('<path d="M5 12.500l4.500 4.500L19 7.500"/>'),
  left: icon('<path d="M15 5l-7 7 7 7"/>'), right: icon('<path d="M9 5l7 7-7 7"/>'), down: icon('<path d="M5 9l7 7 7-7"/>'),
  party: icon('<path d="M4 11l8-7 8 7v8.500a1 1 0 0 1-1 1h-4.500V15h-5v5.500H5a1 1 0 0 1-1-1z"/>'),
  invites: icon('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M4 8l8 6 8-6"/>'),
  calendar: icon('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
};

/* ---------- language ---------- */
let L = await loadLang(DEFAULT_LANG);
const tr = (text, values) => L.tr(text, values);
async function setLang(code) {
  L = await loadLang(code);
  store.set('lang', code);
}
/** A link can name the language, as in ?lang=te. It counts as the visitor's choice. */
async function startLang() {
  const asked = new URLSearchParams(location.search).get('lang');
  if (asked) history.replaceState(null, '', location.pathname + location.hash);
  const code = [asked, store.get('lang')].find((x) => Object.hasOwn(LANGS, x ?? ''));
  if (code) await setLang(code).catch(() => { /* not reachable: stay in English */ });
}

/* ---------- place ---------- */
function guessPlace() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone.replace('Calcutta', 'Kolkata');
  let hit = ZONES[tz];
  if (!hit) { // unknown zone name: use the big city with the same clock right now
    const clock = (z) => new Date().toLocaleString('en', { timeZone: z });
    const same = Object.keys(ZONES).find((z) => clock(z) === clock(tz));
    hit = ZONES[same] || ZONES['Asia/Kolkata'];
  }
  return { name: hit[0], region: hit[1], lat: hit[2], lon: hit[3], tz, guessed: true };
}
let cities = null;
async function loadCities() {
  if (!cities) {
    const res = await fetch('data/cities.json');
    if (!res.ok) throw new Error(`cities.json: ${res.status}`);
    const { zones, cities: rows } = await res.json();
    const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    cities = rows.map(([name, region, lat, lon, z]) => ({ name, region, lat, lon, tz: zones[z], find: plain(name) }));
    cities.plain = plain;
  }
  return cities;
}
function locate() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('unsupported'));
    navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 12000, maximumAge: 3600000 });
  }).then(async ({ coords }) => {
    const place = { name: 'My location', region: `${coords.latitude.toFixed(2)}, ${coords.longitude.toFixed(2)}`, lat: coords.latitude, lon: coords.longitude, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, gps: true };
    try {
      let near = null, best = 100; // km
      for (const x of await loadCities()) {
        const dy = (x.lat - place.lat) * 111, dx = (x.lon - place.lon) * 111 * Math.cos((place.lat * Math.PI) / 180);
        const km = Math.hypot(dx, dy);
        if (km < best) { best = km; near = x; }
      }
      if (near) { place.name = near.name; place.region = near.region; }
    } catch { /* the coordinates alone are enough */ }
    return place;
  });
}
function setPlace(place) {
  const wasToday = key(state.date) === key(now());
  state.place = place;
  store.set('place', place);
  if (wasToday) state.date = now();
  state.religion = null; state.event = 0;
  render();
}

/* ---------- state ---------- */
let jump = null; // the part of Calendar, 'muhurat' or 'month', that its next drawing opens at
const open = new Set(); // the lists of times that are unfolded
const state = { place: store.get('place') || guessPlace(), date: null, view: 'party', religion: null, event: 0, section: 'puja', night: null, month: null, filter: null };
const now = () => civil(Date.now(), state.place.tz);
state.date = now();
function readHash() {
  const h = location.hash.slice(1) || '/'; // the site opens on Home, with the festivals below it
  if (h.startsWith('/')) { // Home, Invitations and the party pages, or the way back from Google
    const next = party.open(h);
    if (!next) { state.view = 'party'; return; }
    history.replaceState(null, '', next);
    return readHash();
  }
  if (h === 'calendar' || h === 'today') state.view = 'calendar'; // Today was a tab of its own once, and links to it are still around
  else if (h === 'muhurat') { state.view = 'calendar'; jump = 'muhurat'; }
  else if (/^\d{4}-\d{2}-\d{2}$/.test(h) && key(fromKey(h)) === h && !Number.isNaN(Date.parse(h))) { state.view = 'calendar'; pick(fromKey(h)); }
}
function pick(date) { state.date = date; state.religion = null; state.event = 0; state.night = null; state.month = null; }

/* ---------- home: parties ---------- */
const party = createParty({
  tr: (text, values) => tr(text, values),
  date: (d, o) => L.date(d, o),
  day: () => state.date,
  // Under the parties: today's festivals, then the next ones. Each opens in Calendar.
  festivals: () => {
    const today = now(), events = dayEvents(today, state.place).flatMap((g) => g.events);
    const list = events.some((e) => !e.daily) ? events.filter((e) => !e.daily) : events;
    return `<section><h2 class="head">${tr('Festivals on this day')}<small>${D(today, { weekday: 'long', day: 'numeric', month: 'long' })}</small></h2><div class="feasts">${list.map((e) => festivalCard({ ...e, date: key(today) }, 'wide')).join('')}</div></section>
      <section><div class="headrow"><h2 class="head">${tr('Coming up')}</h2><button class="more" data-view="calendar" data-part="month">${tr('Calendar')}${ICONS.right}</button></div><div class="posters">${upcoming(today, state.place, 6).map((e) => festivalCard(e, 'poster')).join('')}</div></section>`;
  },
  guide: () => (embedded ? '' : `${folder()}party-invitations/`),
  redraw: () => { if (state.view === 'party') render(); },
  showing: () => state.view === 'party',
});

/* ---------- formats ---------- */
const opts = (o) => ({ timeZone: state.place.tz, ...o });
const T = (ms) => new Date(ms).toLocaleTimeString('en-US', opts({ hour: 'numeric', minute: '2-digit' }));
/** Time, with the weekday when it falls outside the shown date. */
const TD = (ms) => T(ms) + (key(civil(ms, state.place.tz)) === key(state.date) ? '' : ` ${L.date(civil(ms, state.place.tz), { weekday: 'short' })}`);
const span = (x) => tr('{a} to {b}', { a: TD(x.start), b: TD(x.end) });
const D = (d, o) => L.date(d, o);
const placeName = () => esc(L.place(tr(state.place.name)));
function daysAway(k) {
  const n = Math.round((Date.parse(k) - Date.parse(key(now()))) / 86400000);
  return n === 0 ? tr('Today') : n === 1 ? tr('Tomorrow') : n > 0 ? tr('In {n} days', { n }) : '';
}

/* ---------- good and bad right now ---------- */
const inside = (x, t) => x.start <= t && t < x.end;
const allChoghadiya = (p) => [...p.choghadiya.day, ...p.choghadiya.night];
function nowStatus() {
  const t = Date.now();
  let p = panchang(now(), state.place);
  if (t < p.sunrise) { // the Vedic day starts at sunrise, but Brahma Muhurta belongs to the coming one
    const y = panchang(addDays(now(), -1), state.place);
    p = { ...y, good: [...y.good, ...p.good], bad: y.bad };
  }
  const bad = p.bad.filter((x) => inside(x, t)), good = p.good.filter((x) => inside(x, t));
  const chog = allChoghadiya(p).find((x) => inside(x, t));
  const kind = bad.length ? 'bad' : good.length || chog?.quality === 'good' ? 'good' : chog?.quality || 'neutral';
  const reasons = kind === 'bad' && bad.length ? bad : kind === 'good' ? [...good, ...(chog?.quality === 'good' ? [chog] : [])] : [chog].filter(Boolean);
  const label = (x) => (x === chog ? tr('{name} choghadiya', { name: tr(x.name) }) : tr(x.name));
  const clear = allChoghadiya(p).filter((x) => x.quality === 'good' && x.start > t).find((x) => !p.bad.some((b) => b.start < x.end && b.end > x.start));
  return {
    kind, title: tr({ good: 'Good time now', bad: 'Avoid new work now', neutral: 'An ordinary time' }[kind]),
    detail: reasons.map((x) => tr('{name} until {time}', { name: label(x), time: T(x.end) })).join('. '),
    next: clear ? tr('Next clear good time: {a} to {b}', { a: T(clear.start), b: T(clear.end) }) : '',
  };
}
/** Longest stretch of good daytime choghadiya with every bad period removed. */
function bestTime(p) {
  let free = p.choghadiya.day.filter((x) => x.quality === 'good').map(({ start, end }) => ({ start, end }));
  free = free.reduce((out, x) => { const last = out.at(-1); if (last && x.start - last.end < 1000) last.end = x.end; else out.push(x); return out; }, []);
  for (const b of p.bad) free = free.flatMap((x) => (b.end <= x.start || b.start >= x.end ? [x] : [{ start: x.start, end: b.start }, { start: b.end, end: x.end }].filter((y) => y.end - y.start > 60000)));
  return free.sort((a, b) => b.end - b.start - (a.end - a.start))[0];
}

/* ---------- pieces ---------- */
const WHEN = { sunrise: 'sunrise', morning: 'morning', midday: 'midday', afternoon: 'afternoon', predawn: 'before dawn', sunset: 'sunset', evening: 'after sunset', midnight: 'midnight', moonrise: 'moonrise' };
function pujaTime(ev) {
  if (!ev.time) return '';
  const w = windowOf(ev.time, state.date, state.place);
  const text = ev.time === 'sunrise' ? tr('Sunrise, {time}', { time: T(w.start) }) : ev.time === 'moonrise' ? tr('Moonrise, {time}', { time: TD(w.start) }) : span(w);
  return `<div class="pujatime"><span>${tr('Time for worship, {when}', { when: tr(WHEN[ev.time]) })}</span><b>${text}</b></div>`;
}
const worshipWord = (r) => (r === 'hindu' || r === 'jain' ? 'Puja' : 'Worship');
function section(ev, c) {
  if (state.section === 'puja') return pujaTime(ev) + `<ol class="steps">${c.puja.map((s) => `<li><span>${s}</span></li>`).join('')}</ol>`;
  if (state.section === 'story') return `<div class="story">${c.story.map((s) => `<p>${s}</p>`).join('')}</div>`;
  const v = L.verse(c.verse);
  return `<div class="poem">${c.poem.split('\n').map((s) => `<span>${s}</span>`).join('')}</div>${v ? `<div class="verse"><h3>${tr('A traditional verse')}</h3><p class="orig"${v.rtl ? ' dir="rtl"' : ''}>${v.text}</p>${v.latin ? `<p class="latin">${v.latin}</p>` : ''}${v.meaning ? `<p class="mean">${v.meaning}</p>` : ''}<p class="src">${v.source}</p></div>` : ''}`;
}
function timeline(p) {
  const total = p.nextSunrise - p.sunrise, pos = (t) => ((t - p.sunrise) / total) * 100;
  const bars = (list, cls) => list.map((x) => { const a = Math.max(0, pos(x.start)), b = Math.min(100, pos(x.end)); return b > a ? `<i class="${cls || { good: 'g', bad: 'x', neutral: 'n' }[x.quality]}" style="left:${a}%;width:calc(${b - a}% - 1px)" title="${tr(x.name)}, ${span(x)}"></i>` : ''; }).join('');
  const t = Date.now(), live = t >= p.sunrise && t < p.nextSunrise;
  return `<div class="card line" style="--set:${pos(p.sunset)}%">
    <p class="lab">${tr('Day and night')}</p><div class="row sky"></div>
    <p class="lab">${tr('Good muhurtas')}</p><div class="row">${bars(p.good, 'g')}</div>
    <p class="lab">${tr('Times to avoid')}</p><div class="row">${bars(p.bad, 'x')}</div>
    <p class="lab">${tr('Choghadiya')}</p><div class="row">${bars(allChoghadiya(p))}</div>
    ${live ? `<div class="at" style="left:${pos(t)}%"></div>` : ''}
    <div class="hours"><span>${T(p.sunrise)}</span><span>${T((p.sunrise + p.nextSunrise) / 2)}</span><span>${T(p.nextSunrise)}</span></div></div>`;
}
const isLive = (x) => (inside(x, Date.now()) ? ' live' : '');
const badge = (x) => (inside(x, Date.now()) ? `<span class="badge">${tr('Now')}</span>` : '');
const times = (list, cls) => `<ul class="list ${cls}">${list.map((x) => `<li class="${isLive(x)}"><div><b>${tr(x.name)}</b>${badge(x)}<small>${tr(x.why)}</small></div><div class="t">${TD(x.start)}<br>${TD(x.end)}</div></li>`).join('')}</ul>`;
const eventRow = (e) => {
  const c = L.content(e.id);
  return `<button class="up" data-go="${e.date}" data-faith="${e.religion}" data-id="${e.id}" style="${paint(c.c)};--faith:${RELIGIONS[e.religion].color}">${draw(c.art)}<span><b>${c.t}</b><small><i class="dot"></i> ${tr(RELIGIONS[e.religion].name)}${e.days > 1 ? `, ${tr('{n} days', { n: e.days })}` : ''}</small></span><span class="t">${D(fromKey(e.date), { day: 'numeric', month: 'short' })}<br>${daysAway(e.date)}</span></button>`;
};
/** A festival as a coloured card on Home: `wide` for today, `poster` for the ones to come. */
const festivalCard = (e, shape) => {
  const c = L.content(e.id);
  return `<button class="feast ${shape}" data-go="${e.date}" data-faith="${e.religion}" data-id="${e.id}" style="${paint(c.c)}">${draw(c.art)}<span><b>${c.t}</b><small>${tr(RELIGIONS[e.religion].name)}${e.days > 1 ? `, ${tr('{n} days', { n: e.days })}` : ''}</small>${shape === 'poster' ? `<small class="when">${D(fromKey(e.date), { day: 'numeric', month: 'short' })} · ${daysAway(e.date)}</small>` : ''}</span></button>`;
};
const nowCard = () => { const s = nowStatus(); return `<div class="now ${s.kind}"><h3>${s.title}</h3><p>${s.detail}</p>${s.next ? `<p class="next">${s.next}</p>` : ''}</div>`; };
const statusLine = () => { const s = nowStatus(); return `<i class="${s.kind}"></i><span><b>${s.title}</b> ${s.detail.split('. ')[0]}</span>${ICONS.right}`; };
function until(list) { const x = list[0]; return tr('until {time}', { time: TD(x.end) }); }
function moonTile(p) {
  return `<div class="tile moon">${moonIcon(p.moonPhase)}<div><span>${tr('Tithi')}</span><b>${L.tithi(p.tithi[0].name)}</b><small>${until(p.tithi)}, ${tr(p.paksha)}</small></div></div>`;
}

/* ---------- install ---------- */
let installPrompt = null; // Chrome, Edge and Samsung Internet hand us their install dialog
let installHelp = false;
const embedded = self !== top;
/** Where the plain pages of the chosen language are. */
const folder = () => (L.code === 'en' ? '' : `${L.code}/`);
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function installSteps() {
  if (isApple) return ['Open this page in Safari and tap the Share button.', 'Choose “Add to Home Screen”.', 'Tap Add.'];
  if (/Android/.test(navigator.userAgent)) return ['Open the browser menu.', 'Choose “Install app” or “Add to Home screen”.'];
  return ['In Chrome or Edge, use the install icon in the address bar.', 'In Safari on a Mac, choose File, then “Add to Dock”.'];
}
function installCard() {
  if (embedded || installed()) return '';
  return `<section class="card install"><img src="icon-192.png" alt=""><div><h3>${tr('Get the app')}</h3><p>${tr('Opens from your home screen, even without internet.')}</p></div>${installHelp ? `<ol>${installSteps().map((x) => `<li>${tr(x)}</li>`).join('')}</ol>` : `<button id="install">${tr('Install app')}</button>`}</section>`;
}
async function install() {
  if (!installPrompt) { installHelp = true; return render(); }
  const prompt = installPrompt;
  installPrompt = null; // each prompt can be shown only once
  await prompt.prompt();
}
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });
addEventListener('appinstalled', () => { document.querySelector('.install')?.remove(); });

/* ---------- views ---------- */
const accountButton = () => `<button class="pill round" id="account-btn" aria-label="${email() ? tr('Account, signed in as {email}', { email: esc(email()) }) : tr('Sign in')}">${accountIcon()}</button>`;
const langButton = () => `<button class="pill" id="lang-btn" aria-label="${tr('Change language, now {name}', { name: LANGS[L.code] })}">${ICONS.lang}</button>`;
const placeButton = () => `<button class="pill" id="place-btn" aria-label="${tr('Change place, now {place}', { place: placeName() })}">${ICONS.pin}<span>${placeName()}</span></button>`;
/** Home has the festivals of the place, so its bar shows the place. Its heading is lower down, beside the cards. A party's own pages show neither. */
function partyHeader() {
  if (party.home()) {
    $('top').innerHTML = `<div class="field"><div class="wrap"><div class="bar"><img class="logo" src="icon.svg" alt=""><div class="tools">${langButton()}${placeButton()}${accountButton()}</div></div></div></div>`;
    return;
  }
  const { title, sub } = party.heading();
  $('top').innerHTML = `<div class="field"><div class="wrap"><div class="bar"><div><h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}</div><div class="tools">${langButton()}${accountButton()}</div></div></div></div>`;
  $('top').firstChild.style.paddingBottom = party.bare() ? '38px' : '';
}
function header() {
  const start = addDays(state.date, -3), today = key(now());
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const big = new Set([...new Set(days.map((d) => d.y))].flatMap((y) => yearEvents(y, state.place)).filter((e) => !e.minor).map((e) => e.date));
  $('top').innerHTML = `<div class="field"><div class="wrap"><div class="bar two"><div><h1><span class="sr">${tr('Festivals and panchang for')} </span>${D(state.date, { weekday: 'long' })}</h1><button class="sub" id="to-month" data-part="month">${D(state.date, { day: 'numeric', month: 'long', year: 'numeric' })}${ICONS.down}</button></div>
    <div class="tools">${key(state.date) === today ? '' : `<button class="pill" id="go-today">${tr('Today')}</button>`}
    ${langButton()}
    ${placeButton()}
    ${accountButton()}</div></div>
    <div class="week"><button class="step" id="prev-day" aria-label="${tr('Previous day')}">${ICONS.left}</button>${days.map((d) => { const k = key(d); return `<button data-day="${k}" class="${k === key(state.date) ? 'on' : ''} ${k === today ? 'cur' : ''} ${big.has(k) ? 'has' : ''}" aria-label="${D(d, { weekday: 'long', day: 'numeric', month: 'long' })}${big.has(k) ? `, ${tr('festival')}` : ''}"${k === key(state.date) ? ' aria-current="date"' : ''}>${D(d, { weekday: 'short' })}<b>${d.d}</b><i></i></button>`; }).join('')}<button class="step" id="next-day" aria-label="${tr('Next day')}">${ICONS.right}</button></div></div></div>`;
}
/** Calendar: the chosen day with its festivals and times, then the month. */
function calendarView() {
  return `${dayView()}${monthView()}</div>`;
}
function dayView() {
  const groups = dayEvents(state.date, state.place);
  const group = groups.find((g) => g.religion === state.religion) || groups[0];
  state.religion = group.religion;
  const ev = group.events[state.event] || group.events[0], c = L.content(ev.id);
  document.documentElement.style.cssText = paint(c.c);
  const p = panchang(state.date, state.place), best = bestTime(p), isToday = key(state.date) === key(now());
  const faiths = groups.length > 1 ? `<div class="faiths" role="tablist" aria-label="${tr('Religions with a festival on this day')}">${groups.map((g) => `<button role="tab" id="faith-${g.religion}" data-faith-tab="${g.religion}" aria-selected="${g === group}" style="--faith:${RELIGIONS[g.religion].color}">${tr(RELIGIONS[g.religion].name)}</button>`).join('')}</div>` : '';
  const kind = ev.daily ? tr('Observed every week') : ev.days > 1 ? tr('Day {n} of {total}', { n: ev.day, total: ev.days }) : ev.minor ? tr('Observed every lunar month') : '';
  // Every festival of the day, from all religions, leads the page.
  const fests = groups.flatMap((g) => g.events.map((e, i) => ({ e, i }))).filter((x) => !x.e.daily).sort((a, b) => a.e.minor - b.e.minor);
  const top = fests.length > 1 || (fests.length && groups.length > 1) ? `<div class="fests" role="group" aria-label="${tr('Festivals on this day')}">${fests.map(({ e, i }) => `<button id="fest-${e.id}" data-fest="${e.religion}" data-index="${i}" aria-pressed="${e === ev}">${draw(L.content(e.id).art)}<b>${L.content(e.id).t}</b><small>${tr(RELIGIONS[e.religion].name)}</small></button>`).join('')}</div>` : '';
  return `<div class="field"><div class="wrap">${top}${isToday ? `<button class="status" id="status" data-part="muhurat">${statusLine()}</button>` : ''}${faiths}<div class="hero">${draw(c.art)}<div><h2>${c.t}</h2><p class="hello">${c.n}</p><p class="tag">${c.tag}</p>${kind ? `<p class="when" style="display:inline-block">${kind}</p>` : ''}
    ${group.events.length > 1 ? `<div class="also" role="group" aria-label="${tr('Also on this day')}">${group.events.map((e, i) => `<button id="ev-${i}" data-event="${i}" aria-pressed="${e === ev}">${L.content(e.id).t}</button>`).join('')}</div>` : ''}</div></div></div></div>
  <div class="sheet"><div class="wrap cols"><div class="col">
    <div class="seg" role="tablist" aria-label="${c.t}">${[['puja', worshipWord(ev.religion)], ['poem', 'Poem'], ['story', 'Story']].map(([k, n]) => `<button role="tab" id="sec-${k}" data-section="${k}" aria-selected="${state.section === k}">${tr(n)}</button>`).join('')}</div>
    <div class="card" role="tabpanel" aria-labelledby="sec-${state.section}">${section(ev, c)}</div>
    ${installCard()}
  </div><div class="col">
    ${isToday ? `<section id="now">${nowCard()}</section>` : ''}
    <section><h2 class="head">${tr('Panchang')}<small>${tr('{place}, sunrise {a}, sunset {b}', { place: placeName(), a: T(p.sunrise), b: T(p.sunset) })}</small></h2><div class="grid">${moonTile(p)}
      <div class="tile"><span>${tr('Nakshatra')}</span><b>${L.term('star', p.nakshatra[0].name)}</b><small>${until(p.nakshatra)}</small></div>
      <div class="tile"><span>${tr('Best daytime')}</span><b>${best ? T(best.start) : tr('None clear')}</b><small>${best ? tr('to {time}', { time: T(best.end) }) : tr('see Muhurat')}</small></div>
      ${['Rahu Kaal', 'Yamaganda'].map((n) => { const x = p.bad.find((b) => b.name === n); return `<div class="tile"><span>${tr(n)}</span><b>${T(x.start)}</b><small>${tr('to {time}, avoid', { time: T(x.end) })}</small></div>`; }).join('')}
    </div></section>
  </div></div>${muhurat(p, best, isToday)}`;
}
/** A list under a heading that folds, so that the month below stays in reach. */
const fold = (id, title, body) => `<details class="fold" data-fold="${id}"${open.has(id) ? ' open' : ''}><summary id="fold-${id}"><h2 class="head">${title}</h2>${ICONS.down}</summary>${body}</details>`;
/** Every good and bad time of the day, and the full panchang. */
function muhurat(p, best, isToday) {
  if (state.night === null) state.night = isToday && Date.now() >= p.sunset;
  const chog = state.night ? p.choghadiya.night : p.choghadiya.day;
  const hora = state.night ? p.hora.slice(12) : p.hora.slice(0, 12);
  const all = (list, name) => list.map((x) => `${name(x.name)} <small>${tr('until {time}', { time: TD(x.end) })}</small>`).join('');
  const term = (kind) => (name) => L.term(kind, name);
  const facts = [
    ['Tithi', all(p.tithi, L.tithi)], ['Nakshatra', all(p.nakshatra, term('star'))], ['Yoga', all(p.yoga, term('yoga'))], ['Karana', all(p.karana, term('karana'))], ['Weekday', L.term('weekday', p.vara)], ['Paksha', tr(p.paksha)],
    ['Month, ending at new moon', L.month(p.amanta)], ['Month, ending at full moon', L.month(p.purnimanta)], ['Vikram Samvat', p.vikram], ['Shaka Samvat', `${p.shaka}, ${L.term('year', p.samvatsara)}`],
    ['Sun sign at sunrise', L.term('sign', p.sunSign)], ['Moon sign at sunrise', L.term('sign', p.moonSign)], ['Season', L.term('season', p.ritu)], ['Ayana', tr(p.ayana)],
    ['Sunrise', T(p.sunrise)], ['Sunset', T(p.sunset)], ['Moonrise', p.moonrise ? T(p.moonrise) : tr('None today')], ['Moonset', p.moonset ? T(p.moonset) : tr('None today')],
  ];
  return `<section class="wrap" id="muhurat" aria-labelledby="muhurat-title"><h2 class="part" id="muhurat-title">${tr('Muhurat')}<small>${tr('All good and bad times')}</small></h2><div class="cols"><div class="col">
    <section><h2 class="head">${tr('Sunrise to sunrise')}<small>${best ? tr('Best daytime stretch: {span}', { span: span(best) }) : tr('No clear daytime stretch on this day')}</small></h2>${timeline(p)}</section>
    ${p.polar ? `<p class="about">${tr('The Sun does not rise and set here on this date, so these times use 6 am and 6 pm local solar time.')}</p>` : ''}
    ${fold('good', tr('Good times'), times(p.good, 'good'))}
    ${fold('bad', tr('Times to avoid'), times(p.bad, 'bad'))}
  </div><div class="col">
    ${fold('panchang', tr('Full panchang'), `<div class="list">${facts.map(([k, v]) => `<div><span>${tr(k)}</span><span class="val"><b>${v}</b></span></div>`).join('')}</div>`)}
    ${fold('chog', tr('Choghadiya and hora'), `<div class="seg" role="tablist" aria-label="${tr('Part of the day')}"><button role="tab" id="chog-day" data-night="0" aria-selected="${!state.night}">${tr('Day')}</button><button role="tab" id="chog-night" data-night="1" aria-selected="${state.night}">${tr('Night')}</button></div>
      <ul class="list" style="margin-top:10px">${chog.map((x) => `<li class="q-${x.quality}${isLive(x)}"><div><b>${tr(x.name)}</b>${badge(x)}<small>${tr(CHOGHADIYA_USE[x.name])}</small></div><div class="t">${TD(x.start)}<br>${TD(x.end)}</div></li>`).join('')}</ul>
      <h2 class="head" style="margin-top:22px">${tr('Hora')}<small>${tr(state.night ? 'The planet that rules each part of the night' : 'The planet that rules each part of the day')}</small></h2><ul class="list q-neutral">${hora.map((x) => `<li class="${isLive(x)}"><div>${L.term('planet', x.name)}${badge(x)}</div><div class="t">${TD(x.start)}</div></li>`).join('')}</ul>`)}
  </div></div></section>`;
}
function monthView() {
  const m = state.month || { y: state.date.y, m: state.date.m, d: 1 };
  state.month = m;
  const count = new Date(Date.UTC(m.y, m.m, 0)).getUTCDate(), pad = weekday(m);
  const prefix = `${m.y}-${String(m.m).padStart(2, '0')}`;
  const list = yearEvents(m.y, state.place).filter((e) => e.date.startsWith(prefix) && (!state.filter || e.religion === state.filter));
  const cells = Array.from({ length: count }, (_, i) => {
    const d = { ...m, d: i + 1 }, k = key(d);
    const faiths = [...new Set(list.filter((e) => e.date === k && !e.minor).map((e) => e.religion))];
    return `<button data-go="${k}" class="${k === key(now()) ? 'today' : ''} ${k === key(state.date) ? 'on' : ''}" aria-label="${D(d, { day: 'numeric', month: 'long' })}${faiths.length ? `, ${tr('{faiths} festival', { faiths: faiths.map((f) => tr(RELIGIONS[f].name)).join(', ') })}` : ''}">${i + 1}<span class="dots">${faiths.slice(0, 4).map((f) => `<i style="--faith:${RELIGIONS[f].color}"></i>`).join('')}</span></button>`;
  }).join('');
  return `<section class="wrap" id="month"><div class="cols"><div class="col">
    <div class="card"><div class="month"><button id="prev-month" aria-label="${tr('Previous month')}">${ICONS.left}</button><h2 aria-live="polite">${D(m, { month: 'long', year: 'numeric' })}</h2><button id="next-month" aria-label="${tr('Next month')}">${ICONS.right}</button></div>
      <div class="cal">${Array.from({ length: 7 }, (_, i) => `<span>${D({ y: 2026, m: 2, d: 1 + i }, { weekday: 'short' })}</span>`).join('')}${'<i></i>'.repeat(pad)}${cells}</div></div>
    <div class="chips" role="group" aria-label="${tr('Show one religion')}"><button id="f-all" data-filter="" aria-pressed="${!state.filter}">${tr('All')}</button>${Object.entries(RELIGIONS).map(([id, r]) => `<button id="f-${id}" data-filter="${id}" aria-pressed="${state.filter === id}" style="--faith:${r.color}"><i class="dot"></i>${tr(r.name)}</button>`).join('')}</div>
  </div><div class="col"><section><h2 class="head">${D(m, { month: 'long' })}</h2>${list.length ? `<div class="list">${list.map(eventRow).join('')}</div>` : `<p class="card">${tr('No festivals this month for this religion.')}</p>`}</section>${about()}</div></div></section>`;
}
const about = () => `<div class="about"><p>${tr('Times are worked out from the positions of the Sun and Moon for {place}, with the Lahiri ayanamsa. Temples and communities may follow another rule, so a festival can fall a day either side.', { place: placeName() })}</p><p>${tr('Muslim dates follow the Umm al-Qura calendar, one day later in South Asia, and depend on the sighting of the moon. Jewish and Muslim days begin at sunset the evening before.')}</p><p>${tr('The poems were written for this site. Stories are short retellings of tradition.')}</p>${embedded ? '' : `<p><a href="${folder()}festivals/">${tr('All festivals, with dates and stories')}</a></p>`}<p>${tr('City data: city-timezones, from SimpleMaps. Astronomy: Astronomy Engine by Don Cross.')}</p></div>`;

/* ---------- render ---------- */
let shown = '';
const themeColor = () => { document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue('--a').trim(); };
const TABS = [['party', 'Home'], ['calendar', 'Calendar'], ['invites', 'Invitations']];
function tabbar() {
  $('tabbar').setAttribute('aria-label', tr('Sections'));
  const at = state.view === 'party' ? party.tab() : state.view;
  $('tabbar').innerHTML = TABS.map(([v, n]) => `<button id="tab-${v}" data-view="${v}"${at === v ? ' aria-current="page"' : ''}>${ICONS[v]}<span>${tr(n)}</span></button>`).join('');
}
function render() {
  document.documentElement.lang = L.code;
  shown = key(now());
  const focus = document.activeElement?.id;
  tabbar();
  if (state.view === 'party') {
    document.documentElement.style.cssText = paint(['#c2356b', '#7a3fb0']);
    partyHeader();
    document.title = tr('Utsav Day, Send Invite and Celebrate..!');
    party.draw();
    if (party.home()) askPlace();
    if (focus && document.activeElement?.id !== focus) $(focus)?.focus({ preventScroll: true });
    return themeColor();
  }
  document.title = tr('Utsav Day, Send Invite and Celebrate..!');
  $('view').innerHTML = calendarView();
  header();
  for (const x of document.querySelectorAll('.fests [aria-pressed="true"], .faiths [aria-selected="true"]')) {
    const row = x.parentElement; // keep the chosen one in sight
    row.scrollLeft = x.offsetLeft - row.offsetLeft - (row.clientWidth - x.clientWidth) / 2;
  }
  if (focus) $(focus)?.focus({ preventScroll: true });
  themeColor();
  if (jump) showPart(jump, 'auto');
  jump = null;
  askPlace();
}
/** Back to where the visitor was on the Home or Invitations tab. Tapped again there, it goes to the start of that tab, unless a party is being edited. */
function goParty(tab) {
  if (state.view !== 'party') location.hash = party.last(tab);
  else if (tab !== party.tab()) { party.keepDraft(); location.hash = party.last(tab); }
  else if (!party.editing()) location.hash = tab === 'invites' ? '/invitations' : '/';
  scrollTo(0, 0);
}
/** Scrolls to a part of Calendar. Whoever asks for the times gets the good and bad ones unfolded. */
function showPart(id, behavior) {
  if (id === 'muhurat') for (const x of document.querySelectorAll('[data-fold="good"], [data-fold="bad"]')) x.open = true;
  $(id).scrollIntoView({ behavior });
}
/** Opens Calendar at its top, or at one of its parts. */
function goCalendar(part = null) {
  const leaving = state.view === 'party'; // so that Back returns to the party or the list
  state.view = 'calendar';
  state.month = null;
  history[leaving ? 'pushState' : 'replaceState'](null, '', '#calendar');
  scrollTo(0, 0);
  jump = part;
  render();
}

/** Asks for the location once, and only when festivals or the calendar are showing: guests who open an invite are not asked. */
let asked = false;
function askPlace() {
  if (asked) return;
  asked = true;
  if (!store.get('place')) locate().then(setPlace).catch(() => { /* keep the time zone guess */ });
}

/* ---------- events ---------- */
function shiftMonth(n) {
  const t = new Date(Date.UTC(state.month.y, state.month.m - 1 + n, 1));
  state.month = { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: 1 };
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.closest('dialog')) return;
  const d = b.dataset;
  if (b.id === 'account-btn') return openAccount(tr);
  if (d.part && !d.view) return showPart(d.part, matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
  if (d.view) return ['party', 'invites'].includes(d.view) ? goParty(d.view) : goCalendar(d.part);
  if (d.go) {
    pick(fromKey(d.go));
    if (d.faith) {
      state.religion = d.faith;
      state.event = Math.max(0, dayEvents(state.date, state.place).find((g) => g.religion === d.faith).events.findIndex((x) => x.id === d.id));
    }
    return goCalendar();
  }
  if (b.id === 'place-btn') return openPlaces();
  if (b.id === 'lang-btn') return openLangs();
  if (b.id === 'install') return install();
  if (d.day) pick(fromKey(d.day));
  else if (b.id === 'go-today') pick(now());
  else if (b.id === 'prev-day') pick(addDays(state.date, -1));
  else if (b.id === 'next-day') pick(addDays(state.date, 1));
  else if (d.fest) { state.religion = d.fest; state.event = +d.index; }
  else if (d.faithTab) { state.religion = d.faithTab; state.event = 0; }
  else if (d.event) state.event = +d.event;
  else if (d.section) state.section = d.section;
  else if (d.night) state.night = d.night === '1';
  else if ('filter' in d) state.filter = d.filter || null;
  else if (b.id === 'prev-month') shiftMonth(-1);
  else if (b.id === 'next-month') shiftMonth(1);
  else return;
  render();
});
document.addEventListener('toggle', (e) => { // remembered, because every tap draws the page again
  const id = e.target.dataset?.fold;
  if (id) open[e.target.open ? 'add' : 'delete'](id);
}, true);
document.addEventListener('keydown', (e) => { // arrow keys move along a row of tabs
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || e.target.role !== 'tab') return;
  const tabs = [...e.target.parentElement.children], step = e.key === 'ArrowRight' ? 1 : -1;
  const next = tabs[(tabs.indexOf(e.target) + step + tabs.length) % tabs.length];
  next.focus();
  next.click();
});
addEventListener('hashchange', () => { readHash(); render(); if (state.view === 'party') scrollTo(0, 0); });

/* ---------- place sheet ---------- */
const starts = (x, q) => x.find.startsWith(q) || L.place(x.name).startsWith(q); // typed in either script
async function showCities() {
  const box = $('city-list');
  try {
    const all = await loadCities(), typed = $('city-search').value.trim(), q = /[^\u0000-\u024f]/.test(typed) ? typed : all.plain(typed);
    const hits = q ? [...all.filter((x) => starts(x, q)), ...all.filter((x) => !starts(x, q) && x.find.includes(q))].slice(0, 40) : all.filter((x) => x.region.endsWith('India')).slice(0, 25);
    box.replaceChildren();
    if (!hits.length) { box.textContent = tr('No city by that name. Try the nearest larger town.'); return; }
    const list = document.createElement('div');
    list.className = 'list';
    for (const x of hits) {
      const b = document.createElement('button');
      b.innerHTML = `<span><b>${esc(L.place(x.name))}</b><small>${esc(L.place(x.region))}</small></span>`;
      b.onclick = () => { const { find, ...place } = x; setPlace(place); $('places').close(); };
      list.append(b);
    }
    box.append(list);
  } catch { box.textContent = tr('The list of cities could not be loaded. Check your connection and open this again.'); }
}
function openPlaces() {
  $('locate').innerHTML = `${ICONS.pin}${tr('Use my location')}`;
  $('locate-note').textContent = tr(state.place.guessed ? 'Showing {place}, guessed from your time zone.' : 'Showing {place}.', { place: L.place(tr(state.place.name)) });
  $('places-title').textContent = tr('Your place');
  $('places-done').textContent = tr('Done');
  $('city-search').placeholder = $('city-label').textContent = tr('Search for a city');
  $('city-search').value = '';
  $('places').showModal();
  showCities();
}
$('city-search').addEventListener('input', showCities);
$('places-done').onclick = () => $('places').close();
$('places').addEventListener('click', (e) => { if (e.target === $('places')) $('places').close(); });
$('locate').onclick = async () => {
  $('locate-note').textContent = tr('Finding you…');
  try { setPlace(await locate()); $('places').close(); }
  catch { $('locate-note').textContent = tr('Your location is not available here. Search for your city below.'); }
};

/* ---------- language sheet ---------- */
function openLangs() {
  $('langs-title').textContent = tr('Language');
  $('langs-done').textContent = tr('Done');
  $('langs-note').textContent = '';
  $('lang-list').innerHTML = Object.entries(LANGS).map(([code, name]) => `<button lang="${code}" data-lang="${code}" aria-pressed="${code === L.code}"><b>${name}</b>${code === L.code ? ICONS.check : ''}</button>`).join('');
  $('langs').showModal();
}
$('lang-list').addEventListener('click', async (e) => {
  const code = e.target.closest('button')?.dataset.lang;
  if (!code) return;
  try { await setLang(code); } catch { $('langs-note').textContent = tr('This language could not be loaded. Check your connection and try again.'); return; }
  $('langs').close();
  render();
});
$('langs-done').onclick = () => $('langs').close();
$('langs').addEventListener('click', (e) => { if (e.target === $('langs')) $('langs').close(); });

/* ---------- start ---------- */
if ('serviceWorker' in navigator && !embedded) navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Offline copy unavailable', err));
await startLang();
startAccount(() => { party.signedOut(); render(); });
readHash();
render();
setInterval(() => {
  const today = key(now());
  if (shown !== today) { if (key(state.date) === shown) pick(now()); render(); return; }
  if ($('now')) $('now').innerHTML = nowCard();
  if ($('status')) $('status').innerHTML = statusLine();
}, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && shown !== key(now())) { if (key(state.date) === shown) pick(now()); render(); } });

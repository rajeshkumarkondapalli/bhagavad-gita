import { panchang, civil, key, fromKey, addDays, weekday, CHOGHADIYA_USE } from './panchang.js';
import { RELIGIONS, dayEvents, yearEvents, upcoming, windowOf } from './festivals.js';
import { CONTENT, VERSES } from './content/index.js';
import { draw, moonIcon, paint } from './art.js';
import { ZONES } from './zones.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const icon = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  pin: icon('<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.500C5 14.800 12 21 12 21z"/><circle cx="12" cy="9.500" r="2.500"/>'),
  left: icon('<path d="M15 5l-7 7 7 7"/>'), right: icon('<path d="M9 5l7 7-7 7"/>'),
  today: icon('<path d="M12 3c3.500 3.800 4.500 5.600 4.500 7.500a4.500 4.500 0 0 1-9 0C7.500 8.600 8.500 6.800 12 3z"/><path d="M3 17h18c-1 2.800-4 4-9 4s-8-1.200-9-4z"/>'),
  muhurat: icon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.500 2"/>'),
  calendar: icon('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
};
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: nothing to keep */ } },
};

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
const VIEWS = ['today', 'muhurat', 'calendar'];
const state = { place: store.get('place') || guessPlace(), date: null, view: 'today', religion: null, event: 0, section: 'puja', night: null, month: null, filter: null };
const now = () => civil(Date.now(), state.place.tz);
state.date = now();
function readHash() {
  const h = location.hash.slice(1);
  if (VIEWS.includes(h)) state.view = h;
  else if (/^\d{4}-\d{2}-\d{2}$/.test(h) && key(fromKey(h)) === h && !Number.isNaN(Date.parse(h))) { state.view = 'today'; pick(fromKey(h)); }
}
function pick(date) { state.date = date; state.religion = null; state.event = 0; state.night = null; }

/* ---------- formats ---------- */
const opts = (o) => ({ timeZone: state.place.tz, ...o });
const T = (ms) => new Date(ms).toLocaleTimeString('en-US', opts({ hour: 'numeric', minute: '2-digit' }));
/** Time, with the weekday when it falls outside the shown date. */
const TD = (ms) => T(ms) + (key(civil(ms, state.place.tz)) === key(state.date) ? '' : ` ${new Date(ms).toLocaleDateString('en-US', opts({ weekday: 'short' }))}`);
const span = (x) => `${TD(x.start)} to ${TD(x.end)}`;
const D = (d, o) => new Date(Date.UTC(d.y, d.m - 1, d.d)).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
function daysAway(k) {
  const n = Math.round((Date.parse(k) - Date.parse(key(now()))) / 86400000);
  return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n > 0 ? `In ${n} days` : '';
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
  const label = (x) => (x === chog ? `${x.name} choghadiya` : x.name);
  const clear = allChoghadiya(p).filter((x) => x.quality === 'good' && x.start > t).find((x) => !p.bad.some((b) => b.start < x.end && b.end > x.start));
  return {
    kind, title: { good: 'Good time now', bad: 'Avoid new work now', neutral: 'An ordinary time' }[kind],
    detail: reasons.map((x) => `${label(x)} until ${T(x.end)}`).join('. '),
    next: clear ? `Next clear good time: ${T(clear.start)} to ${T(clear.end)}` : '',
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
  const text = ev.time === 'sunrise' ? `Sunrise, ${T(w.start)}` : ev.time === 'moonrise' ? `Moonrise, ${TD(w.start)}` : span(w);
  return `<div class="pujatime"><span>Time for worship, ${WHEN[ev.time]}</span><b>${text}</b></div>`;
}
const worshipWord = (r) => (r === 'hindu' || r === 'jain' ? 'Puja' : 'Worship');
function section(ev, c) {
  if (state.section === 'puja') return pujaTime(ev) + `<ol class="steps">${c.puja.map((s) => `<li><span>${s}</span></li>`).join('')}</ol>`;
  if (state.section === 'story') return `<div class="story">${c.story.map((s) => `<p>${s}</p>`).join('')}</div>`;
  const v = VERSES[c.verse];
  return `<div class="poem">${c.poem.split('\n').map((s) => `<span>${s}</span>`).join('')}</div>${v ? `<div class="verse"><h3>A traditional verse</h3><p class="orig"${v.rtl ? ' dir="rtl"' : ''}>${v.text}</p>${v.latin ? `<p class="latin">${v.latin}</p>` : ''}${v.meaning ? `<p class="mean">${v.meaning}</p>` : ''}<p class="src">${v.source}</p></div>` : ''}`;
}
function timeline(p) {
  const total = p.nextSunrise - p.sunrise, pos = (t) => ((t - p.sunrise) / total) * 100;
  const bars = (list, cls) => list.map((x) => { const a = Math.max(0, pos(x.start)), b = Math.min(100, pos(x.end)); return b > a ? `<i class="${cls || { good: 'g', bad: 'x', neutral: 'n' }[x.quality]}" style="left:${a}%;width:calc(${b - a}% - 1px)" title="${x.name}, ${span(x)}"></i>` : ''; }).join('');
  const t = Date.now(), live = t >= p.sunrise && t < p.nextSunrise;
  return `<div class="card line" style="--set:${pos(p.sunset)}%">
    <p class="lab">Day and night</p><div class="row sky"></div>
    <p class="lab">Good muhurtas</p><div class="row">${bars(p.good, 'g')}</div>
    <p class="lab">Times to avoid</p><div class="row">${bars(p.bad, 'x')}</div>
    <p class="lab">Choghadiya</p><div class="row">${bars(allChoghadiya(p))}</div>
    ${live ? `<div class="at" style="left:${pos(t)}%"></div>` : ''}
    <div class="hours"><span>${T(p.sunrise)}</span><span>${T((p.sunrise + p.nextSunrise) / 2)}</span><span>${T(p.nextSunrise)}</span></div></div>`;
}
const isLive = (x) => (inside(x, Date.now()) ? ' live' : '');
const badge = (x) => (inside(x, Date.now()) ? '<span class="badge">Now</span>' : '');
const times = (list, cls) => `<ul class="list ${cls}">${list.map((x) => `<li class="${isLive(x)}"><div><b>${x.name}</b>${badge(x)}<small>${x.why}</small></div><div class="t">${TD(x.start)}<br>${TD(x.end)}</div></li>`).join('')}</ul>`;
const eventRow = (e) => {
  const c = CONTENT[e.id];
  return `<button class="up" data-go="${e.date}" data-faith="${e.religion}" data-id="${e.id}" style="${paint(c.c)};--faith:${RELIGIONS[e.religion].color}">${draw(c.art)}<span><b>${c.t}</b><small><i class="dot"></i> ${RELIGIONS[e.religion].name}${e.days > 1 ? `, ${e.days} days` : ''}</small></span><span class="t">${D(fromKey(e.date), { day: 'numeric', month: 'short' })}<br>${daysAway(e.date)}</span></button>`;
};
const nowCard = () => { const s = nowStatus(); return `<div class="now ${s.kind}"><h3>${s.title}</h3><p>${s.detail}</p>${s.next ? `<p class="next">${s.next}</p>` : ''}</div>`; };
const statusLine = () => { const s = nowStatus(); return `<i class="${s.kind}"></i><span><b>${s.title}</b> ${s.detail.split('. ')[0]}</span>${ICONS.right}`; };
function until(list) { const x = list[0]; return `until ${TD(x.end)}`; }
function moonTile(p) {
  return `<div class="tile moon">${moonIcon(p.moonPhase)}<div><span>Tithi</span><b>${p.tithi[0].name}</b><small>${until(p.tithi)}, ${p.paksha}</small></div></div>`;
}

/* ---------- install ---------- */
let installPrompt = null; // Chrome, Edge and Samsung Internet hand us their install dialog
let installHelp = false;
const embedded = self !== top;
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function installSteps() {
  if (isApple) return ['Open this page in Safari and tap the Share button.', 'Choose “Add to Home Screen”.', 'Tap Add.'];
  if (/Android/.test(navigator.userAgent)) return ['Open the browser menu.', 'Choose “Install app” or “Add to Home screen”.'];
  return ['In Chrome or Edge, use the install icon in the address bar.', 'In Safari on a Mac, choose File, then “Add to Dock”.'];
}
function installCard() {
  if (embedded || installed()) return '';
  return `<section class="card install"><img src="icon-192.png" alt=""><div><h3>Get the app</h3><p>Opens from your home screen, even without internet.</p></div>${installHelp ? `<ol>${installSteps().map((x) => `<li>${x}</li>`).join('')}</ol>` : '<button id="install">Install app</button>'}</section>`;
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
function header() {
  const start = addDays(state.date, -3), today = key(now());
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const big = new Set([...new Set(days.map((d) => d.y))].flatMap((y) => yearEvents(y, state.place)).filter((e) => !e.minor).map((e) => e.date));
  $('top').innerHTML = `<div class="field"><div class="wrap"><div class="bar"><div><h1><span class="sr">Festivals and panchang for </span>${D(state.date, { weekday: 'long' })}</h1><p class="sub">${D(state.date, { day: 'numeric', month: 'long', year: 'numeric' })}</p></div>
    ${key(state.date) === today ? '' : '<button class="pill" id="go-today">Today</button>'}
    <button class="pill" id="place-btn" aria-label="Change place, now ${esc(state.place.name)}">${ICONS.pin}<span>${esc(state.place.name)}</span></button></div>
    <div class="week"><button class="step" id="prev-day" aria-label="Previous day">${ICONS.left}</button>${days.map((d) => { const k = key(d); return `<button data-day="${k}" class="${k === key(state.date) ? 'on' : ''} ${k === today ? 'cur' : ''} ${big.has(k) ? 'has' : ''}" aria-label="${D(d, { weekday: 'long', day: 'numeric', month: 'long' })}${big.has(k) ? ', festival' : ''}"${k === key(state.date) ? ' aria-current="date"' : ''}>${D(d, { weekday: 'short' })}<b>${d.d}</b><i></i></button>`; }).join('')}<button class="step" id="next-day" aria-label="Next day">${ICONS.right}</button></div></div></div>`;
}
function todayView() {
  const groups = dayEvents(state.date, state.place);
  const group = groups.find((g) => g.religion === state.religion) || groups[0];
  state.religion = group.religion;
  const ev = group.events[state.event] || group.events[0], c = CONTENT[ev.id];
  document.documentElement.style.cssText = paint(c.c);
  const p = panchang(state.date, state.place), best = bestTime(p), isToday = key(state.date) === key(now());
  const faiths = groups.length > 1 ? `<div class="faiths" role="tablist" aria-label="Religions with a festival on this day">${groups.map((g) => `<button role="tab" id="faith-${g.religion}" data-faith-tab="${g.religion}" aria-selected="${g === group}" style="--faith:${RELIGIONS[g.religion].color}">${RELIGIONS[g.religion].name}</button>`).join('')}</div>` : '';
  const kind = ev.daily ? 'Observed every week' : ev.days > 1 ? `Day ${ev.day} of ${ev.days}` : ev.minor ? 'Observed every lunar month' : '';
  const next = upcoming(state.date, state.place, 5);
  // Every festival of the day, from all religions, leads the page.
  const fests = groups.flatMap((g) => g.events.map((e, i) => ({ e, i }))).filter((x) => !x.e.daily).sort((a, b) => a.e.minor - b.e.minor);
  const top = fests.length > 1 || (fests.length && groups.length > 1) ? `<div class="fests" role="group" aria-label="Festivals on this day">${fests.map(({ e, i }) => `<button id="fest-${e.id}" data-fest="${e.religion}" data-index="${i}" aria-pressed="${e === ev}">${draw(CONTENT[e.id].art)}<b>${CONTENT[e.id].t}</b><small>${RELIGIONS[e.religion].name}</small></button>`).join('')}</div>` : '';
  return `<div class="field"><div class="wrap">${top}${isToday ? `<button class="status" id="status" data-view="muhurat">${statusLine()}</button>` : ''}${faiths}<div class="hero">${draw(c.art)}<div><h2>${c.t}</h2><p class="hello">${c.n}</p><p class="tag">${c.tag}</p>${kind ? `<p class="when" style="display:inline-block">${kind}</p>` : ''}
    ${group.events.length > 1 ? `<div class="also" role="group" aria-label="Also on this day">${group.events.map((e, i) => `<button id="ev-${i}" data-event="${i}" aria-pressed="${e === ev}">${CONTENT[e.id].t}</button>`).join('')}</div>` : ''}</div></div></div></div>
  <div class="sheet"><div class="wrap cols"><div class="col">
    <div class="seg" role="tablist" aria-label="${c.t}">${[['puja', worshipWord(ev.religion)], ['poem', 'Poem'], ['story', 'Story']].map(([k, n]) => `<button role="tab" id="sec-${k}" data-section="${k}" aria-selected="${state.section === k}">${n}</button>`).join('')}</div>
    <div class="card" role="tabpanel" aria-labelledby="sec-${state.section}">${section(ev, c)}</div>
    ${installCard()}
  </div><div class="col">
    ${isToday ? `<section id="now">${nowCard()}</section>` : ''}
    <section><h2 class="head">Panchang<small>${esc(state.place.name)}, sunrise ${T(p.sunrise)}, sunset ${T(p.sunset)}</small></h2><div class="grid">${moonTile(p)}
      <div class="tile"><span>Nakshatra</span><b>${p.nakshatra[0].name}</b><small>${until(p.nakshatra)}</small></div>
      <div class="tile"><span>Best daytime</span><b>${best ? T(best.start) : 'None clear'}</b><small>${best ? `to ${T(best.end)}` : 'see Muhurat'}</small></div>
      ${['Rahu Kaal', 'Yamaganda'].map((n) => { const x = p.bad.find((b) => b.name === n); return `<div class="tile"><span>${n}</span><b>${T(x.start)}</b><small>to ${T(x.end)}, avoid</small></div>`; }).join('')}
    </div><button class="more" data-view="muhurat">All good and bad times</button></section>
    <section><h2 class="head">Coming up</h2><div class="list">${next.map(eventRow).join('')}</div></section>
  </div></div></div>`;
}
function muhuratView() {
  const p = panchang(state.date, state.place), isToday = key(state.date) === key(now());
  if (state.night === null) state.night = isToday && Date.now() >= p.sunset;
  const chog = state.night ? p.choghadiya.night : p.choghadiya.day;
  const hora = state.night ? p.hora.slice(12) : p.hora.slice(0, 12);
  const all = (list) => list.map((x) => `${x.name} <small>until ${TD(x.end)}</small>`).join('');
  const facts = [
    ['Tithi', all(p.tithi)], ['Nakshatra', all(p.nakshatra)], ['Yoga', all(p.yoga)], ['Karana', all(p.karana)], ['Weekday', p.vara], ['Paksha', p.paksha],
    ['Month, ending at new moon', p.amanta], ['Month, ending at full moon', p.purnimanta], ['Vikram Samvat', p.vikram], ['Shaka Samvat', `${p.shaka}, ${p.samvatsara}`],
    ['Sun sign at sunrise', p.sunSign], ['Moon sign at sunrise', p.moonSign], ['Season', p.ritu], ['Ayana', p.ayana],
    ['Sunrise', T(p.sunrise)], ['Sunset', T(p.sunset)], ['Moonrise', p.moonrise ? T(p.moonrise) : 'None today'], ['Moonset', p.moonset ? T(p.moonset) : 'None today'],
  ];
  const best = bestTime(p);
  return `<div class="sheet"><div class="wrap cols"><div class="col">
    ${isToday ? `<section id="now">${nowCard()}</section>` : ''}
    <section><h2 class="head">Sunrise to sunrise<small>${best ? `Best daytime stretch: ${span(best)}` : 'No clear daytime stretch on this day'}</small></h2>${timeline(p)}</section>
    ${p.polar ? '<p class="about">The Sun does not rise and set here on this date, so these times use 6 am and 6 pm local solar time.</p>' : ''}
    <section><h2 class="head">Good times</h2>${times(p.good, 'good')}</section>
    <section><h2 class="head">Times to avoid</h2>${times(p.bad, 'bad')}</section>
  </div><div class="col">
    <section><h2 class="head">Choghadiya and hora</h2><div class="seg" role="tablist" aria-label="Part of the day"><button role="tab" id="chog-day" data-night="0" aria-selected="${!state.night}">Day</button><button role="tab" id="chog-night" data-night="1" aria-selected="${state.night}">Night</button></div>
      <ul class="list" style="margin-top:10px">${chog.map((x) => `<li class="q-${x.quality}${isLive(x)}"><div><b>${x.name}</b>${badge(x)}<small>${CHOGHADIYA_USE[x.name]}</small></div><div class="t">${TD(x.start)}<br>${TD(x.end)}</div></li>`).join('')}</ul></section>
    <section><h2 class="head">Hora<small>The planet that rules each part of the ${state.night ? 'night' : 'day'}</small></h2><ul class="list q-neutral">${hora.map((x) => `<li class="${isLive(x)}"><div>${x.name}${badge(x)}</div><div class="t">${TD(x.start)}</div></li>`).join('')}</ul></section>
    <section><h2 class="head">Full panchang</h2><div class="list">${facts.map(([k, v]) => `<div><span>${k}</span><span class="val"><b>${v}</b></span></div>`).join('')}</div></section>
    ${about()}
  </div></div></div>`;
}
function calendarView() {
  const m = state.month || { y: state.date.y, m: state.date.m, d: 1 };
  state.month = m;
  const count = new Date(Date.UTC(m.y, m.m, 0)).getUTCDate(), pad = weekday(m);
  const prefix = `${m.y}-${String(m.m).padStart(2, '0')}`;
  const list = yearEvents(m.y, state.place).filter((e) => e.date.startsWith(prefix) && (!state.filter || e.religion === state.filter));
  const cells = Array.from({ length: count }, (_, i) => {
    const d = { ...m, d: i + 1 }, k = key(d);
    const faiths = [...new Set(list.filter((e) => e.date === k && !e.minor).map((e) => e.religion))];
    return `<button data-go="${k}" class="${k === key(now()) ? 'today' : ''} ${k === key(state.date) ? 'on' : ''}" aria-label="${D(d, { day: 'numeric', month: 'long' })}${faiths.length ? `, ${faiths.map((f) => RELIGIONS[f].name).join(' and ')} festival` : ''}">${i + 1}<span class="dots">${faiths.slice(0, 4).map((f) => `<i style="--faith:${RELIGIONS[f].color}"></i>`).join('')}</span></button>`;
  }).join('');
  return `<div class="sheet"><div class="wrap cols"><div class="col">
    <div class="card"><div class="month"><button id="prev-month" aria-label="Previous month">${ICONS.left}</button><h2 aria-live="polite">${D(m, { month: 'long', year: 'numeric' })}</h2><button id="next-month" aria-label="Next month">${ICONS.right}</button></div>
      <div class="cal">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<span>${d}</span>`).join('')}${'<i></i>'.repeat(pad)}${cells}</div></div>
    <div class="chips" role="group" aria-label="Show one religion"><button id="f-all" data-filter="" aria-pressed="${!state.filter}">All</button>${Object.entries(RELIGIONS).map(([id, r]) => `<button id="f-${id}" data-filter="${id}" aria-pressed="${state.filter === id}" style="--faith:${r.color}"><i class="dot"></i>${r.name}</button>`).join('')}</div>
  </div><div class="col"><section><h2 class="head">${D(m, { month: 'long' })}</h2>${list.length ? `<div class="list">${list.map(eventRow).join('')}</div>` : '<p class="card">No festivals this month for this religion.</p>'}</section>${about()}</div></div></div>`;
}
const about = () => `<div class="about"><p>Times are worked out from the positions of the Sun and Moon for ${esc(state.place.name)}, with the Lahiri ayanamsa. Temples and communities may follow another rule, so a festival can fall a day either side.</p><p>Muslim dates follow the Umm al-Qura calendar, one day later in South Asia, and depend on the sighting of the moon. Jewish and Muslim days begin at sunset the evening before.</p><p>The poems were written for this site. Stories are short retellings of tradition.</p>${embedded ? '' : '<p><a href="festivals/">All festivals, with dates and stories</a></p>'}<p>City data: city-timezones, from SimpleMaps. Astronomy: Astronomy Engine by Don Cross.</p></div>`;

/* ---------- render ---------- */
let shown = '';
function render() {
  const focus = document.activeElement?.id;
  $('view').innerHTML = state.view === 'today' ? todayView() : state.view === 'muhurat' ? muhuratView() : calendarView();
  if (state.view !== 'today') {
    const g = dayEvents(state.date, state.place);
    document.documentElement.style.cssText = paint(CONTENT[g[0].events[0].id].c);
  }
  header();
  $('top').firstChild.style.paddingBottom = state.view === 'today' ? '' : '38px';
  $('tabbar').innerHTML = [['today', 'Today'], ['muhurat', 'Muhurat'], ['calendar', 'Calendar']].map(([v, n]) => `<button id="tab-${v}" data-view="${v}"${state.view === v ? ' aria-current="page"' : ''}>${ICONS[v]}${n}</button>`).join('');
  for (const x of document.querySelectorAll('.fests [aria-pressed="true"], .faiths [aria-selected="true"]')) {
    const row = x.parentElement; // keep the chosen one in sight
    row.scrollLeft = x.offsetLeft - row.offsetLeft - (row.clientWidth - x.clientWidth) / 2;
  }
  if (focus) $(focus)?.focus({ preventScroll: true });
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue('--a').trim();
  shown = key(now());
}
function go(view) {
  state.view = view;
  if (view === 'calendar') state.month = null;
  history.replaceState(null, '', `#${view}`);
  render();
  scrollTo(0, 0);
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
  if (d.view) return go(d.view);
  if (d.go) {
    pick(fromKey(d.go));
    if (d.faith) {
      state.religion = d.faith;
      state.event = Math.max(0, dayEvents(state.date, state.place).find((g) => g.religion === d.faith).events.findIndex((x) => x.id === d.id));
    }
    return go('today');
  }
  if (b.id === 'place-btn') return openPlaces();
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
  if ((d.day || /-(day|today)$/.test(b.id)) && state.month) state.month = null;
  render();
});
document.addEventListener('keydown', (e) => { // arrow keys move along a row of tabs
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || e.target.role !== 'tab') return;
  const tabs = [...e.target.parentElement.children], step = e.key === 'ArrowRight' ? 1 : -1;
  const next = tabs[(tabs.indexOf(e.target) + step + tabs.length) % tabs.length];
  next.focus();
  next.click();
});
addEventListener('hashchange', () => { readHash(); render(); });

/* ---------- place sheet ---------- */
async function showCities() {
  const box = $('city-list');
  try {
    const all = await loadCities(), q = all.plain($('city-search').value.trim());
    const hits = q ? [...all.filter((x) => x.find.startsWith(q)), ...all.filter((x) => !x.find.startsWith(q) && x.find.includes(q))].slice(0, 40) : all.filter((x) => x.region.endsWith('India')).slice(0, 25);
    box.replaceChildren();
    if (!hits.length) { box.textContent = 'No city by that name. Try the nearest larger town.'; return; }
    const list = document.createElement('div');
    list.className = 'list';
    for (const x of hits) {
      const b = document.createElement('button');
      b.innerHTML = `<span><b>${esc(x.name)}</b><small>${esc(x.region)}</small></span>`;
      b.onclick = () => { const { find, ...place } = x; setPlace(place); $('places').close(); };
      list.append(b);
    }
    box.append(list);
  } catch { box.textContent = 'The list of cities could not be loaded. Check your connection and open this again.'; }
}
function openPlaces() {
  $('locate').innerHTML = `${ICONS.pin}Use my location`;
  $('locate-note').textContent = state.place.guessed ? `Showing ${state.place.name}, guessed from your time zone.` : `Showing ${state.place.name}.`;
  $('city-search').value = '';
  $('places').showModal();
  showCities();
}
$('city-search').addEventListener('input', showCities);
$('places-done').onclick = () => $('places').close();
$('places').addEventListener('click', (e) => { if (e.target === $('places')) $('places').close(); });
$('locate').onclick = async () => {
  $('locate-note').textContent = 'Finding you…';
  try { setPlace(await locate()); $('places').close(); }
  catch { $('locate-note').textContent = 'Your location is not available here. Search for your city below.'; }
};

/* ---------- start ---------- */
if ('serviceWorker' in navigator && !embedded) navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Offline copy unavailable', err));
readHash();
render();
if (!store.get('place')) locate().then(setPlace).catch(() => { /* keep the time zone guess */ });
setInterval(() => {
  const today = key(now());
  if (shown !== today) { if (key(state.date) === shown) pick(now()); render(); return; }
  if ($('now')) $('now').innerHTML = nowCard();
  if ($('status')) $('status').innerHTML = statusLine();
}, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && shown !== key(now())) { if (key(state.date) === shown) pick(now()); render(); } });

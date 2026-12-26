// The Home and Invitations tabs: invitations, guests, RSVPs, stops, updates, emergency alerts and photo links.
// The address says what is open: #/ (home), #/invitations, #/new, #/p/<id>, #/p/<id>/edit. A guest's link adds ?k=<their key>,
// and ?tab=updates opens one part of a party. The API is server/party.js.
import { $, esc, icon, store } from './util.js';
import { draw } from './art.js';
import { token, email, mine, setSession, signingIn, openAccount } from './account.js';

const POLL = 15000; // ms between checks for updates while a party is open
const PINNED = 12 * 3600000; // ms an emergency stays at the top
const THEMES = { confetti: 'Confetti', elegant: 'Elegant', garden: 'Garden', neon: 'Neon Night', sunset: 'Sunset', baby: 'Baby Shower' };
const TABS = ['invitation', 'guests', 'updates', 'photos'];
const COLORS = ['#ec4899', '#8b5cf6', '#f59e0b', '#06b6d4', '#10b981', '#f97316', '#3b82f6', '#f43f5e'];
const I = {
  share: icon('<path d="M12 15V3M7.500 7L12 2.500 16.500 7M5 12v8h14v-8"/>'), edit: icon('<path d="M4 20l1-5L16 4l4 4L9 19z"/>'),
  trash: icon('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'), back: icon('<path d="M15 5l-7 7 7 7"/>'), right: icon('<path d="M9 5l7 7-7 7"/>'),
  alert: icon('<path d="M12 3l10 18H2zM12 10v5M12 18h.01"/>'), plus: icon('<path d="M12 5v14M5 12h14"/>'), minus: icon('<path d="M5 12h14"/>'), close: icon('<path d="M6 6l12 12M18 6L6 18"/>'),
};

/* ---------- dates: a party's times show in the reader's own time zone ---------- */
const pad = (n) => String(n).padStart(2, '0');
const civil = (t) => ({ y: t.getFullYear(), m: t.getMonth() + 1, d: t.getDate() });
const clock = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
/** The value of a date and time field. */
const field = (t) => `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T${pad(t.getHours())}:${pad(t.getMinutes())}`;
const stamp = (iso) => new Date(iso).toISOString().replace(/[-:]|\.\d+/g, '');

const partyLink = (id, tab) => `${location.origin}/#/p/${id}${tab ? `?tab=${tab}` : ''}`;
const guestLink = (id, key) => `${location.origin}/#/p/${id}?k=${key}`;
const mapLink = (address) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

/* ---------- messages over the page ---------- */
let toastTimer;
function toast(text, bad = false) {
  let box = $('toast');
  if (!box) {
    box = document.createElement('div');
    box.id = 'toast';
    box.setAttribute('role', 'status');
    document.body.append(box);
  }
  box.className = bad ? 'bad' : '';
  box.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.textContent = ''; }, 6000);
}
/** Confetti and balloons with a short message. Just the message if the device asks for less motion. */
function celebrate(text) {
  toast(text);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div');
  box.className = 'cheer';
  box.setAttribute('aria-hidden', 'true');
  box.innerHTML = Array.from({ length: 60 }, (_, i) => `<i class="${i % 4 ? '' : 'balloon'}" style="left:${Math.random() * 100}%;background-color:${COLORS[i % COLORS.length]};animation-delay:${Math.random()}s;--drift:${Math.random() * 120 - 60}px;--spin:${i % 4 ? Math.random() * 900 : 10}deg"></i>`).join('');
  document.body.append(box);
  setTimeout(() => box.remove(), 4200);
}
/** Opens a sheet and gives back the data-answer of the button that closed it, or ''. */
function ask(html, { kind = '', stay = false } = {}) {
  return new Promise((resolve) => {
    const box = document.createElement('dialog');
    box.className = `ask ${kind}`;
    box.innerHTML = html;
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-answer]');
      if (b) box.close(b.dataset.answer);
      else if (e.target === box && !stay) box.close('');
    });
    box.addEventListener('close', () => { box.remove(); resolve(box.returnValue); });
    document.body.append(box);
    box.showModal();
  });
}
async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done); } catch { prompt('', text); }
}

export function createParty({ tr, date, day, festivals, guide, redraw, showing }) {
  const P = { page: 'home', id: null, tab: 'invitation', party: null, notes: [], photos: [], error: null, locked: null, hosting: null, guest: null, draft: null, rsvp: null, f: {} };
  const closed = new Set(); // emergencies put away without an answer
  let keys = {}; // guest keys, if the device keeps nothing
  const left = { party: '/', invites: '/invitations' };
  const linked = new Set(); // invitations already offered to the account
  let busy = false, polling = false, alerting = false;

  const dayOf = (iso) => date(civil(new Date(iso)), { weekday: 'short', day: 'numeric', month: 'short' });
  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
  const range = (a, b) => (sameDay(a, b) ? `${dayOf(a)}, ${clock(a)} – ${clock(b)}` : `${dayOf(a)}, ${clock(a)} – ${dayOf(b)}, ${clock(b)}`);
  function ago(iso) {
    const n = Math.floor((Date.now() - Date.parse(iso)) / 60000);
    return n < 1 ? tr('just now') : n < 60 ? tr('{n} min ago', { n }) : n < 1440 ? tr('{n} h ago', { n: Math.floor(n / 60) }) : dayOf(iso);
  }
  const starts = (p) => p.stops[0].start;
  const ends = (p) => p.stops.map((s) => s.end).sort().at(-1);
  const hostedBy = (p) => tr('Hosted by {name}', { name: esc(p.hostName) });

  /* ---------- the API ---------- */
  const keyOf = (id) => keys[id] || mine.get('inviteKeys')?.[id];
  function saveKey(id, key) {
    keys[id] = key;
    mine.set('inviteKeys', { ...mine.get('inviteKeys'), [id]: key });
    return mine.get('inviteKeys')?.[id] === key;
  }
  /** What the server says went wrong, in the reader's language. */
  function problem(text = '') {
    const known = [
      [/^please sign in/, tr('Please sign in with Google first.')], [/^only the organizer/, tr('Only the organizer can do this.')],
      [/invite-only|personal invite link/, tr('This party is invite-only. Open the personal link the host sent you.')], [/^party not found/, tr('This party does not exist, or it was deleted.')],
      [/^guest limit/, tr('The guest limit is reached.')], [/^email is/, tr('The email address is not valid.')], [/^url /, tr('The link is not valid.')], [/very busy/, tr('The party is very busy. Please try again.')],
      [/not set up yet/, tr('Google sign-in is not set up yet.')], [/sign-in was cancelled/, tr('Google sign-in was cancelled.')], [/^(sign-in|Google sign-in)/, tr('Sign-in did not work. Please try again.')],
    ].find(([sign]) => sign.test(text));
    return known ? known[1] : tr('That did not work. Check what you entered and try again.');
  }
  async function api(method, path, body) {
    const headers = { 'Content-Type': 'application/json' };
    const id = path.match(/^\/parties\/([\w-]+)/)?.[1];
    if (token()) headers.Authorization = `Bearer ${token()}`;
    if (id && keyOf(id)) headers['X-Invite-Key'] = keyOf(id);
    let res, data = null;
    try {
      res = await fetch(`/api${path}`, { method, headers, body: body && JSON.stringify(body) });
      if (res.status !== 204) data = await res.json();
    } catch { throw new Error(tr('Utsav Day could not be reached. Check your connection and try again.')); }
    if (res.ok) return data;
    if (res.status === 401) { setSession(null); P.hosting = P.guest = null; }
    throw Object.assign(new Error(problem(data.error)), { status: res.status, party: data.party });
  }
  /** One action at a time, with any problem shown to the person. */
  async function run(action) {
    if (busy) return;
    busy = true;
    document.body.classList.add('busy');
    try { await action(); } catch (err) {
      toast(err.message, true);
      if (err.status === 401) { redraw(); openAccount(tr, { reason: tr('Please sign in again to continue.') }); }
    } finally {
      busy = false;
      document.body.classList.remove('busy');
    }
  }

  /* ---------- loading ---------- */
  const invited = () => mine.get('parties') || []; // parties this device was invited to
  const forget = (id) => mine.set('parties', invited().filter((p) => p.id !== id));
  async function loadHome() {
    const who = token();
    if (!who) { P.hosting = P.guest = null; return; }
    try {
      const read = () => Promise.all([api('GET', '/me/parties'), api('GET', '/me/invites')]);
      let [hosting, guest] = await read();
      // Invitations opened here before signing in join the account when they are read with it.
      const fresh = invited().filter((p) => keyOf(p.id) && !linked.has(p.id) && ![...hosting, ...guest].some((x) => x.id === p.id));
      if (fresh.length) {
        for (const p of fresh) linked.add(p.id);
        await Promise.allSettled(fresh.map((p) => api('GET', `/parties/${p.id}`)));
        [hosting, guest] = await read();
      }
      if (token() !== who) return; // signed out in the meantime
      Object.assign(P, { hosting, guest });
    } catch (err) { toast(err.message, true); }
    if (['home', 'list'].includes(P.page)) redraw();
  }
  async function load() {
    const { id } = P;
    try {
      const party = await api('GET', `/parties/${id}`);
      const [notes, photos] = party.publicView ? [[], []] : await Promise.all([api('GET', `/parties/${id}/notifications`), api('GET', `/parties/${id}/photos`)]);
      if (P.id !== id) return;
      // A host who is signed out sees the party as a guest does, but was not invited to it.
      if (!party.isOrganizer && !P.party?.isOrganizer) mine.set('parties', [...invited().filter((p) => p.id !== id), { id, title: party.title, hostName: party.hostName, place: party.stops[0].name, start: starts(party), end: ends(party), theme: party.theme, joined: Boolean(party.me), status: party.me?.rsvp?.status }]);
      Object.assign(P, { party, notes, photos, error: null, locked: null });
      P.rsvp ||= party.me && answerOf(party);
    } catch (err) {
      if (P.id !== id) return;
      if (P.party && !err.status) return toast(err.message, true); // offline: keep what is on the page
      Object.assign(P, { party: null, error: err, locked: err.party || null });
      if (err.status === 404) forget(id);
    }
    redraw();
    alertGuest(P.notes);
  }
  const answerOf = ({ me, stops }) => ({
    status: me.rsvp?.status || 'yes', plusOnes: me.rsvp?.plusOnes || 0, email: me.rsvp?.email ?? (mine.get('myEmail') || email()), message: me.rsvp?.message || '',
    stops: me.rsvp?.attendingStops?.length ? me.rsvp.attendingStops : stops.map((s) => s.id),
  });
  async function poll() {
    const { id } = P;
    if (polling || document.hidden || !showing() || P.page !== 'party' || !P.party || P.party.publicView) return;
    polling = true;
    try {
      const since = P.notes[0]?.createdAt || '';
      // The organizer reads everything again, so the guests and the count of those who are safe stay right.
      const host = P.party.isOrganizer;
      const got = await api('GET', `/parties/${id}/notifications${since && !host ? `?since=${encodeURIComponent(since)}` : ''}`);
      const fresh = got.filter((n) => n.createdAt > since);
      const latest = host || fresh.some((n) => ['itinerary', 'update'].includes(n.type)) ? await api('GET', `/parties/${id}`) : P.party;
      const changed = fresh.length || (host && JSON.stringify([got, latest]) !== JSON.stringify([P.notes, P.party]));
      if (!changed || P.id !== id) return;
      const photos = fresh.some((n) => n.type === 'photos') ? await api('GET', `/parties/${id}/photos`) : P.photos;
      if (P.id !== id) return;
      Object.assign(P, { party: latest, photos, notes: host ? got : [...fresh, ...P.notes] });
      if (P.page === 'party') redraw();
      const news = fresh.find((n) => n.type === 'announcement' && n.priority !== 'emergency') || fresh.find((n) => n.type === 'itinerary');
      if (news && !host) toast(noteText(news));
      alertGuest(fresh);
    } catch (err) {
      if (err.status && P.id === id) load(); // the link was switched off, or the party deleted. Offline: try again next time
    } finally { polling = false; }
  }
  setInterval(poll, POLL);
  document.addEventListener('visibilitychange', poll);

  /* ---------- emergencies ---------- */
  const isSafe = (n) => (mine.get('acked') || []).includes(n.id);
  const pinned = (notes) => notes.find((n) => n.priority === 'emergency' && Date.now() - Date.parse(n.createdAt) < PINNED);
  function alertGuest(notes) {
    const note = P.party && !P.party.isOrganizer && pinned(notes);
    if (note && !isSafe(note) && !closed.has(note.id)) showAlert(note);
  }
  async function showAlert(note) {
    if (alerting) return;
    alerting = true;
    const { id } = P;
    navigator.vibrate?.([300, 100, 300]);
    const answer = await ask(`${I.alert}<h2>${tr('Emergency alert')}</h2><p class="big">${esc(note.message)}</p><p>${tr('From the organizer')}, ${ago(note.createdAt)}</p><button class="btn" data-answer="ok">${tr('I’m OK, got it')}</button><button class="btn quiet" data-answer="">${tr('Close')}</button>`, { kind: 'emergency', stay: true });
    alerting = false;
    if (!answer) { closed.add(note.id); return; }
    await run(async () => {
      await api('POST', `/parties/${id}/notifications/${note.id}/ack`);
      mine.set('acked', [...(mine.get('acked') || []), note.id].slice(-500));
      toast(tr('Thanks. The organizer knows you are OK.'));
      const notes = await api('GET', `/parties/${id}/notifications`);
      if (P.id === id) { P.notes = notes; redraw(); }
    });
  }

  /* ---------- sharing: these links never hold a guest's key, except the one the organizer sends that guest ---------- */
  async function share(title, text, url) {
    const all = `${text}\n${url}`;
    const answer = await ask(`<div class="sheet-head"><h2>${esc(title)}</h2><button class="done" data-answer="">${tr('Done')}</button></div><p class="note url">${esc(url)}</p>
      ${navigator.share ? `<button class="btn" data-answer="share">${tr('Share')}</button>` : ''}<button class="btn ${navigator.share ? 'quiet' : ''}" data-answer="link">${tr('Copy link')}</button><button class="btn quiet" data-answer="all">${tr('Copy message and link')}</button>`);
    if (answer === 'share') await navigator.share({ title, text: all }).catch((err) => { if (err.name !== 'AbortError') copy(all, tr('Copied')); });
    if (answer === 'link') await copy(url, tr('Copied'));
    if (answer === 'all') await copy(all, tr('Copied'));
  }
  // Text to send, so it is not escaped.
  const when = (p) => `${dayOf(starts(p))}, ${clock(starts(p))}`;
  const shareParty = (p) => share(p.title, `${tr('You’re invited: {title}', { title: p.title })}\n${when(p)}\n${tr('Hosted by {name}', { name: p.hostName })}`, partyLink(p.id));
  const shareInvite = (p, i) => share(tr('Invite for {name}', { name: i.name }), `${tr('Hi {name}!', { name: i.name })} ${tr('You’re invited: {title}', { title: p.title })}\n${when(p)}\n${tr('Hosted by {name}', { name: p.hostName })}\n${tr('This is your personal invite. Please don’t forward it.')}`, guestLink(p.id, i.key));

  /* ---------- pieces ---------- */
  const input = (name, label, { type = 'text', value = '', max = 200, ...rest } = {}) => `<label class="fld"><span>${label}</span><input id="f-${name.replaceAll('.', '-')}" data-f="${name}" type="${type}" value="${esc(value)}" maxlength="${max}"${Object.entries(rest).map(([k, x]) => (x === true ? ` ${k}` : x ? ` ${k}="${esc(x)}"` : '')).join('')}></label>`;
  const area = (name, label, value, max, hint = '') => `<label class="fld"><span>${label}</span><textarea id="f-${name.replaceAll('.', '-')}" data-f="${name}" rows="3" maxlength="${max}" placeholder="${esc(hint)}">${esc(value)}</textarea></label>`;
  const answers = () => `<div class="answers">${[['yes', tr('Yes')], ['maybe', tr('Maybe')], ['no', tr('No')]].map(([k, n]) => `<button class="btn ${k === 'yes' ? '' : 'quiet'}" value="${k}">${n}</button>`).join('')}</div>`;
  const thumb = (theme, iso) => `<span class="thumb inv d-${esc(theme)}"><small>${date(civil(new Date(iso)), { month: 'short' })}</small><b>${new Date(iso).getDate()}</b></span>`;
  const counts = ({ rsvpSummary: s }) => `<div class="counts">${[[tr('Invited'), s.invited], [tr('Coming'), s.yes], [tr('Maybe'), s.maybe], [tr('Headcount'), s.headcount]].map(([k, n]) => `<div class="tile"><b>${n}</b><span>${k}</span></div>`).join('')}</div>`;
  const page = (...cols) => `<div class="sheet"><div class="wrap ${cols.length > 1 ? 'cols' : 'one'}">${cols.map((c) => `<div class="col">${c}</div>`).join('')}</div></div>`;

  /** The coloured top of a page: a heading under the garland, with what goes beside or below it. */
  const festive = (title, more = '', sub = '') => `<div class="field festive"><div class="toran"></div><div class="wrap"><div><h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}</div>${more}</div></div>`;
  const nothing = (text, art) => `<div class="empty">${draw(art)}<p>${text}</p></div>`;

  /* ---------- home ---------- */
  /** Parties this person hosts and was invited to, soonest first. */
  function lists() {
    const hosting = P.hosting || [], ids = new Set(hosting.map((p) => p.id));
    const guest = [...(P.guest || []), ...invited().filter((p) => !P.guest?.some((x) => x.id === p.id))].filter((p) => !ids.has(p.id)).sort((a, b) => a.start.localeCompare(b.start));
    return { hosting, guest };
  }
  const isPast = (p) => (p.end || p.start) < new Date().toISOString();
  const forgetButton = (p) => `<button class="ico" data-p="forget" data-x="${esc(p.id)}" aria-label="${tr('Remove {name} from this list', { name: esc(p.title) })}">${I.close}</button>`;
  const partyRow = (p, mine, more = '', links = '') => `<div class="party"><a href="#/p/${esc(p.id)}">${thumb(p.theme, p.start)}<span><b>${esc(p.title)}</b><small>${dayOf(p.start)}, ${clock(p.start)}</small>${more}</span>${mine ? I.right : ''}</a>${mine ? '' : forgetButton(p)}${links}</div>`;
  const pasteForm = () => `<form class="card form paste" data-form="paste"><h2>${tr('Got an invite?')}</h2><p class="hint">${tr('Paste the link your host sent you.')}</p>${input('f.link', tr('Invite link'), { value: P.f.link, max: 500, required: true, autocomplete: 'off' })}<button class="btn">${tr('Open')}</button></form>`;
  /** Home lists what is still to come. The Invitations tab has everything. */
  function homeView() {
    const all = lists(), hosting = all.hosting.filter((p) => !isPast(p)), guest = all.guest.filter((p) => !isPast(p));
    const rows = (list, mine) => `<div class="list">${list.map((p) => partyRow(p, mine)).join('')}</div>`;
    const yours = [hosting.length && `<section><h2 class="head">${tr('You’re hosting')}</h2>${rows(hosting, true)}</section>`, guest.length && `<section><h2 class="head">${tr('You’re invited')}</h2>${rows(guest, false)}</section>`].filter(Boolean);
    return `<div class="field welcome"><div class="toran"></div><div class="wrap"><div><h1>${tr('Utsav Day, Send Invite and Celebrate..!')}</h1><button class="btn" data-p="new">${I.plus}${tr('Create an invitation')}</button></div>
        <div class="fan" aria-hidden="true">${[['garden', 'pookalam'], ['sunset', 'kite'], ['elegant', 'diya']].map(([theme, art]) => `<div class="inv d-${theme}">${draw(art)}${theme === 'elegant' ? `<p class="script">${tr('You’re invited to')}</p><i class="orn"></i>` : ''}</div>`).join('')}</div></div></div>
      <div class="sheet"><div class="wrap home">${yours.length ? `<div class="yours">${yours.join('')}</div>` : ''}${festivals()}
        <section><h2 class="head">${tr('Pick a design')}<small>${tr('Your guests see this card first.')}</small></h2><div class="designs">${Object.entries(THEMES).map(([id, name]) => `<button data-p="start" data-x="${id}" class="inv d-${id}">${themeName(name)}</button>`).join('')}</div>
          ${guide() ? `<p class="about"><a href="${guide()}">${tr('How party invitations work')}</a></p>` : ''}</section></div></div>`;
  }

  /* ---------- the Invitations tab: everything created and received, to come and past ---------- */
  function listView() {
    const { hosting, guest } = lists();
    const links = (p, names) => `<nav class="links" aria-label="${esc(p.title)}">${names.map(([tab, name]) => `<a href="#/p/${esc(p.id)}?tab=${tab}">${name}</a>`).join('')}</nav>`;
    // Each invitation wears its own design.
    const ticket = (p, lines, state, more, close = '') => `<article class="ticket inv d-${esc(p.theme)}${isPast(p) ? ' past' : ''}"><a href="#/p/${esc(p.id)}"><span class="date"><small>${date(civil(new Date(p.start)), { month: 'short' })}</small><b>${new Date(p.start).getDate()}</b></span><span><b>${esc(p.title)}</b>${[`${dayOf(p.start)}, ${clock(p.start)}`, ...lines].filter(Boolean).map((x) => `<small>${x}</small>`).join('')}</span></a>${close}${state}${more}</article>`;
    const created = (p) => ticket(p, [esc(p.place)], `<p class="tally">${[[tr('Coming'), p.rsvpSummary.yes], [tr('Maybe'), p.rsvpSummary.maybe], [tr('Invited'), p.rsvpSummary.invited]].map(([k, n]) => `<span><b>${n}</b> ${k}</span>`).join('')}</p>`,
      links(p, [['guests', tr('Guests')], ['updates', tr('Updates')], ['photos', tr('Photos')]]));
    const received = (p) => ticket(p, [p.place && esc(p.place), p.hostName && hostedBy(p)], `<p><b class="answer ${p.status || ''}">${p.status ? STATUS()[p.status] : tr('No answer yet')}</b></p>`,
      p.joined ? links(p, [['guests', tr('RSVP')], ['updates', tr('Updates')], ['photos', tr('Photos')]]) : '', forgetButton(p));
    const group = (title, list, row, none, art) => {
      const next = list.filter((p) => !isPast(p)), past = list.filter(isPast).reverse();
      return `<section><h2 class="head">${title}</h2>${next.length ? `<div class="tickets">${next.map(row).join('')}</div>` : ''}${past.length ? `<h3 class="head past">${tr('Past')}</h3><div class="tickets">${past.map(row).join('')}</div>` : ''}${list.length ? '' : nothing(none, art)}</section>`;
    };
    return `${festive(tr('Invitations'), `<button class="btn" data-p="new">${I.plus}${tr('Create an invitation')}</button>`)}<div class="sheet"><div class="wrap home">
      ${token() ? '' : `<div class="card form signin"><p>${tr('Sign in to see every invitation you created or received, on any device.')}</p><button class="btn" data-p="signin">${tr('Sign in')}</button></div>`}
      ${P.hosting && token() ? group(tr('Created by you'), hosting, created, tr('You have not created an invitation yet.'), 'pookalam') : ''}
      ${group(tr('Received'), guest, received, tr('No invitations received yet. Open the link a host sent you, and it stays here.'), 'diya')}${pasteForm()}</div></div>`;
  }

  /* ---------- create and edit ---------- */
  let writer = ''; // the account that is writing P.draft. Only that account gets it back
  const draftKey = () => `partyDraft:${writer}:${P.page === 'edit' ? P.id : 'new'}`;
  /** What was typed before going to Google to sign in, once. */
  function savedDraft() {
    writer = email();
    const saved = sessionStorage.getItem(draftKey());
    sessionStorage.removeItem(draftKey());
    return saved && JSON.parse(saved);
  }
  const keepDraft = () => { if (['new', 'edit'].includes(P.page) && P.draft) sessionStorage.setItem(draftKey(), JSON.stringify(P.draft)); };
  addEventListener('beforesignin', keepDraft);
  function newDraft() {
    // A coming day picked in the calendar is the first guess for the date, else a week from now.
    const picked = day(), now = new Date();
    let start = new Date(picked.y, picked.m - 1, picked.d, 19);
    if (start.toDateString() === now.toDateString() || start < now) start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7, 19);
    return { title: '', hostName: mine.get('myName') || '', description: '', dressCode: '', theme: 'confetti', stops: [{ name: '', address: '', notes: '', start: field(start), end: field(new Date(+start + 7200000)) }] };
  }
  const editDraft = (p) => ({ title: p.title, hostName: p.hostName, description: p.description, dressCode: p.dressCode, theme: p.theme, stops: p.stops.map((s) => ({ ...s, start: field(new Date(s.start)), end: field(new Date(s.end)) })) });
  const formView = () => festive(P.page === 'edit' ? tr('Edit invitation') : tr('New invitation'), '', P.page === 'edit' && P.party ? esc(P.party.title) : '') + formBody();
  function formBody() {
    if (P.page === 'edit') {
      if (!P.party) return waiting();
      if (!P.party.isOrganizer) return page(`<p class="card">${tr('Only the organizer can change this party.')}</p>`);
      P.draft ||= savedDraft() || editDraft(P.party);
    } else {
      if (!token()) return page(`<div class="card form"><h2>${tr('Create an invitation')}</h2><p>${tr('Sign in with Google to create your party. Guests never need an account.')}</p><button class="btn" data-p="signin">${tr('Sign in')}</button></div>`);
      P.draft ||= savedDraft() || newDraft();
      const design = sessionStorage.getItem('partyDesign'); // picked on Home, maybe before signing in
      if (design) P.draft.theme = design;
      sessionStorage.removeItem('partyDesign');
    }
    const d = P.draft;
    return `<form data-form="save">${page(`
      <section><h2 class="head">${tr('Pick a design')}<small>${tr('Your guests see this card first.')}</small></h2><div class="designs" role="group">${Object.entries(THEMES).map(([id, name]) => `<button type="button" id="design-${id}" data-p="design" data-x="${id}" aria-pressed="${d.theme === id}" class="inv d-${id}">${themeName(name)}</button>`).join('')}</div></section>
      <section class="card form"><h2>${tr('The details')}</h2>
        ${input('draft.title', tr('Event name'), { value: d.title, max: 120, required: true })}
        ${input('draft.hostName', tr('Host'), { value: d.hostName, max: 80, required: true })}
        ${area('draft.description', tr('Message to your guests (optional)'), d.description, 2000)}
        ${input('draft.dressCode', tr('Dress code (optional)'), { value: d.dressCode, max: 120 })}</section>`,
    `<section><h2 class="head">${tr('Where and when')}<small>${tr('Add every stop, such as dinner, the venue and the after-party.')}</small></h2>
      ${d.stops.map((s, i) => `<fieldset class="card form"><legend class="sr">${tr('Stop {n}', { n: i + 1 })}</legend><div class="stophead"><span class="num" style="background:${COLORS[i % COLORS.length]}">${i + 1}</span>${d.stops.length > 1 ? `<button type="button" class="ico" data-p="dropstop" data-x="${i}" aria-label="${tr('Remove stop {n}', { n: i + 1 })}">${I.trash}</button>` : ''}</div>
        ${input(`draft.stops.${i}.name`, tr('Place name'), { value: s.name, max: 120, required: true })}
        ${input(`draft.stops.${i}.address`, tr('Address (optional)'), { value: s.address, max: 300 })}
        ${input(`draft.stops.${i}.start`, tr('Starts'), { type: 'datetime-local', value: s.start, required: true })}
        ${input(`draft.stops.${i}.end`, tr('Ends'), { type: 'datetime-local', value: s.end, required: true })}
        ${input(`draft.stops.${i}.notes`, tr('Notes, such as parking (optional)'), { value: s.notes, max: 1000 })}</fieldset>`).join('')}
      ${d.stops.length < 20 ? `<button type="button" class="more" data-p="addstop">${tr('Add another stop')}</button>` : ''}</section>
      <button class="btn">${P.page === 'edit' ? tr('Save and tell guests') : tr('Create invitation')}</button>`)}</form>`;
  }
  const themeName = (name) => ({ Confetti: tr('Confetti'), Elegant: tr('Elegant'), Garden: tr('Garden'), 'Neon Night': tr('Neon Night'), Sunset: tr('Sunset'), 'Baby Shower': tr('Baby Shower') }[name]);

  /* ---------- one party ---------- */
  const waiting = () => {
    if (P.locked) return page(`<div class="card form center"><h2>${esc(P.locked.title)}</h2><p>${hostedBy(P.locked)}</p><p>${tr('This party is invite-only. Open the personal link the host sent you.')}</p>${token() ? '' : `<button class="btn quiet" data-p="signin">${tr('I’m the organizer')}</button>`}</div>`);
    if (P.error) return page(`<div class="card form center"><p>${P.error.status === 404 ? tr('This party does not exist, or it was deleted.') : esc(P.error.message)}</p><button class="btn" data-p="retry">${tr('Try again')}</button></div>`);
    return page(nothing(tr('Opening the party…'), 'diya'));
  };
  const card = (p) => `<section class="inv big d-${esc(p.theme)}"><p class="script">${tr('You’re invited to')}</p><h2>${esc(p.title)}</h2><i class="orn"></i><p class="day">${dayOf(starts(p))}</p><p>${clock(starts(p))} – ${sameDay(starts(p), ends(p)) ? '' : `${dayOf(ends(p))}, `}${clock(ends(p))}</p>
    <p class="place">${esc(p.stops[0].name)}${p.stops.length > 1 ? ` ${tr('and {n} more', { n: p.stops.length - 1 })}` : ''}</p>${p.stops[0].address ? `<p>${esc(p.stops[0].address)}</p>` : ''}<p>${hostedBy(p)}</p>${p.dressCode ? `<p class="dress">${tr('Dress code: {text}', { text: esc(p.dressCode) })}</p>` : ''}</section>`;
  const STATUS = () => ({ yes: tr('You’re going!'), maybe: tr('You might come'), no: tr('You can’t make it') });
  const withGoogle = () => (email() ? '' : `<button type="button" class="more" data-p="signin">${tr('Or continue with Google, to see your answer on any device')}</button>`);
  function reply(p) {
    if (p.publicView) {
      return `<form class="card form" data-form="join"><h2>${tr('Will you attend?')}</h2><p class="hint">${email() ? tr('Answering as {email}. Only the host sees who is coming.', { email: esc(email()) }) : tr('Add your name and answer. Only the host sees who is coming.')}</p>
        ${input('f.name', email() ? tr('Your name (optional)') : tr('Your name'), { value: P.f.name ?? mine.get('myName') ?? '', max: 80, required: !email(), autocomplete: 'name' })}${answers()}
        ${withGoogle()}</form>`;
    }
    if (p.isOrganizer) return `<div class="card form"><h2>${tr('Invite your guests')}</h2><p class="hint">${tr('Each guest gets a private link. They see head counts, never who else is invited.')}</p><button class="btn" data-p="tab" data-x="guests">${tr('Add guests')}</button></div>`;
    const { me } = p;
    return `<form class="card form" data-form="quick"><h2>${tr('Hi {name}!', { name: esc(me.name) })}</h2><p class="hint">${tr('This is your personal invite. Please don’t forward it.')}</p>${me.rsvp ? `<p class="mine"><b>${STATUS()[me.rsvp.status]}${me.rsvp.plusOnes ? ` +${me.rsvp.plusOnes}` : ''}</b><button type="button" class="more" data-p="tab" data-x="guests">${tr('Change')}</button></p>` : `<p><b>${tr('Will you attend?')}</b></p>${answers()}`}${withGoogle()}</form>`;
  }
  function stopItem(p, s, i) {
    const t = new Date().toISOString(), live = s.start <= t && t < s.end;
    const details = [p.description, s.notes, partyLink(p.id)].filter(Boolean).join('\n\n');
    const google = `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: 'TEMPLATE', text: `${p.title} – ${s.name}`, dates: `${stamp(s.start)}/${stamp(s.end)}`, details, location: s.address })}`;
    return `<li><span class="num" style="background:${COLORS[i % COLORS.length]}">${i + 1}</span><div><b>${esc(s.name)}</b>${live ? `<span class="badge">${tr('Now')}</span>` : ''}<small>${range(s.start, s.end)}</small>${s.address ? `<small>${esc(s.address)}</small>` : ''}${s.notes ? `<p>${esc(s.notes)}</p>` : ''}
      <div class="links">${s.address ? `<a href="${esc(mapLink(s.address))}" target="_blank" rel="noopener">${tr('Directions')}</a>` : ''}<a href="${esc(google)}" target="_blank" rel="noopener">${tr('Google Calendar')}</a><button data-p="sharestop" data-x="${i}">${tr('Share')}</button></div></div></li>`;
  }
  function invitationTab(p) {
    const key = p.calendarToken ? `?k=${encodeURIComponent(p.calendarToken)}` : '';
    return page(`${card(p)}${reply(p)}`, `
      ${p.description ? `<section class="card form"><h2>${tr('A note from {name}', { name: esc(p.hostName) })}</h2><p class="pre">${esc(p.description)}</p></section>` : ''}
      <section><h2 class="head">${tr('Where and when')}</h2><ol class="card stops">${p.stops.map((s, i) => stopItem(p, s, i)).join('')}</ol></section>
      <a class="btn quiet" href="/api/parties/${esc(p.id)}/calendar.ics${key}">${tr('Add all to my calendar')}</a>`);
  }
  function rsvpTab(p) {
    const r = P.rsvp ||= answerOf(p); // empty just after an answer
    return page(counts(p), `<form class="card form" data-form="rsvp"><h2>${tr('Your answer')}</h2><p class="hint">${tr('Answering as {name}. Only the host sees it.', { name: esc(p.me.name) })}</p>
      <div class="seg" role="group">${[['yes', tr('Going')], ['maybe', tr('Maybe')], ['no', tr('Can’t go')]].map(([k, n]) => `<button type="button" id="rsvp-${k}" data-p="status" data-x="${k}" aria-pressed="${r.status === k}">${n}</button>`).join('')}</div>
      ${r.status === 'yes' ? `<div class="count"><span>${tr('Bringing guests')}</span><button type="button" class="ico" id="less" data-p="plus" data-x="-1" aria-label="${tr('One fewer guest')}">${I.minus}</button><b aria-live="polite">${r.plusOnes}</b><button type="button" class="ico" id="more" data-p="plus" data-x="1" aria-label="${tr('One more guest')}">${I.plus}</button></div>` : ''}
      ${r.status !== 'no' && p.stops.length > 1 ? `<p>${tr('Which stops will you join?')}</p><div class="chips">${p.stops.map((s, i) => `<button type="button" id="stop-${i}" data-p="join-stop" data-x="${esc(s.id)}" aria-pressed="${r.stops.includes(s.id)}">${esc(s.name)}</button>`).join('')}</div>` : ''}
      ${input('rsvp.email', tr('Email (optional)'), { type: 'email', value: r.email, autocomplete: 'email' })}${area('rsvp.message', tr('Note to the host (optional)'), r.message, 500)}
      <button class="btn">${p.me.rsvp ? tr('Update answer') : tr('Send answer')}</button></form>`);
  }
  function guestRow(p, i) {
    const r = i.rsvp, name = esc(i.name);
    const stops = r && r.status !== 'no' && p.stops.length > 1 ? p.stops.filter((s) => r.attendingStops.includes(s.id)).map((s) => s.name).join(', ') : '';
    const state = i.revoked ? tr('Link switched off') : !r ? (i.openedAt ? tr('Opened, no answer yet') : tr('Not opened yet')) : `${{ yes: tr('Coming'), maybe: tr('Maybe'), no: tr('Can’t come') }[r.status]}${r.plusOnes ? ` +${r.plusOnes}` : ''}`;
    const lines = [i.contact, i.selfJoined && tr('Joined with the public link'), stops, r?.email !== i.contact && r?.email, r?.message && `“${r.message}”`].filter(Boolean);
    return `<div class="guest ${i.revoked ? 'off' : r?.status || ''}"><span class="num" aria-hidden="true" style="background:${COLORS[[...i.name].reduce((n, ch) => n + ch.codePointAt(0), 0) % COLORS.length]}">${esc([...i.name][0]?.toUpperCase() || '')}</span><span><b>${name}</b><small class="state">${state}</small>${lines.map((x) => `<small>${esc(x)}</small>`).join('')}</span>${i.revoked ? '' : `<span class="acts"><button class="ico" data-p="invite" data-x="${esc(i.id)}" aria-label="${tr('Send the link to {name}', { name })}">${I.share}</button><button class="ico" data-p="revoke" data-x="${esc(i.id)}" aria-label="${tr('Switch off the link of {name}', { name })}">${I.trash}</button></span>`}</div>`;
  }
  function guestsTab(p) {
    const list = [...p.invites].sort((a, b) => a.revoked - b.revoked);
    return page(`${counts(p)}<section><h2 class="head">${tr('Guests')}</h2>${list.length ? `<div class="list">${list.map((i) => guestRow(p, i)).join('')}</div>` : nothing(tr('No guests yet'), 'pookalam')}</section>`,
      `<form class="card form" data-form="guest"><h2>${tr('Add a guest')}</h2><p class="hint">${tr('Each guest gets a private link. They see head counts, never who else is invited.')}</p>${input('f.guest', tr('Name'), { value: P.f.guest, max: 80, required: true, autocomplete: 'off' })}${input('f.contact', tr('Email or phone (optional, only you see it)'), { value: P.f.contact, autocomplete: 'off' })}<button class="btn">${tr('Add and send invite')}</button></form>
      <div class="card form"><label class="switch"><span><b>${tr('Public link')}</b><small>${p.openLink ? tr('Anyone with the party link can see the invitation and answer.') : tr('Invite-only. Guests need the personal link you send them.')}</small></span><input type="checkbox" role="switch" id="public" data-p="public"${p.openLink ? ' checked' : ''}></label>${p.openLink ? `<button class="btn quiet" data-p="share">${tr('Share the public link')}</button>` : ''}</div>`);
  }
  // The server writes all but the announcements itself, in English. Those are a person's own words.
  function noteText(n) {
    if (n.type === 'itinerary') return tr('The plan has changed. Check the places and times.');
    if (n.type === 'update') return tr('Party details were updated.');
    const part = (re) => n.message.match(re) || [];
    if (n.type === 'created') {
      const [ok, name, title] = part(/^(.*?) created "(.*)"$/s);
      if (ok) return tr('{name} created “{title}”', { name, title });
    }
    if (n.type === 'photos') {
      const [ok, name, title] = part(/^(?:New photos shared|(.*?) shared photos): (.*)$/s);
      if (ok) return name ? tr('{name} shared photos: {title}', { name, title }) : tr('New photos shared: {title}', { title });
    }
    if (n.type === 'rsvp') {
      const [ok, name, what, more = ''] = part(/^(.*) (joined with the open link|is coming|might come|can't make it)( \(\+\d+\))?$/s);
      if (ok) return { j: tr('{name} joined with the public link', { name }), i: tr('{name} is coming', { name }), m: tr('{name} might come', { name }), c: tr('{name} can’t come', { name }) }[what[0]] + more;
    }
    return n.message;
  }
  const safe = (n) => `${tr('{n} marked safe', { n: n.ackCount || 0 })}${n.acks?.length ? `: ${n.acks.map((a) => esc(a.name)).join(', ')}` : ''}`;
  function updatesTab(p) {
    const list = P.notes.map((n) => `<div class="${n.priority === 'emergency' ? 'urgent' : ''}"><span><b>${esc(noteText(n))}</b><small>${ago(n.createdAt)}${n.priority === 'emergency' ? `, ${safe(n)}` : ''}</small></span><button class="ico" data-p="sharenote" data-x="${esc(n.id)}" aria-label="${tr('Share')}">${I.share}</button></div>`).join('');
    const send = p.isOrganizer ? `<form class="card form ${P.f.emergency ? 'danger' : ''}" data-form="send"><h2>${tr('Message all guests')}</h2>${area('f.message', tr('Message'), P.f.message || '', 500, P.f.emergency ? '' : tr('Running 15 minutes late!'))}<label class="switch"><span><b>${tr('Emergency alert')}</b><small>${tr('Fills the screen, and guests confirm they are OK.')}</small></span><input type="checkbox" role="switch" id="urgent" data-p="urgent"${P.f.emergency ? ' checked' : ''}></label><button class="btn">${P.f.emergency ? tr('Send emergency alert') : tr('Send message')}</button></form>`
      : `<p class="about">${tr('Keep this page open for live updates. Alerts only reach guests who have it open.')}</p>`;
    return page(list ? `<div class="list">${list}</div>` : nothing(tr('No updates yet'), 'diya'), send);
  }
  function photosTab(p) {
    const groups = [...p.stops.map((s) => [s.name, P.photos.filter((x) => x.stopId === s.id)]), [tr('Whole party'), P.photos.filter((x) => !p.stops.some((s) => s.id === x.stopId))]].filter(([, l]) => l.length);
    return page(groups.map(([name, l]) => `<section><h2 class="head">${esc(name)}</h2><div class="list">${l.map((x) => `<div><a href="${esc(x.url)}" target="_blank" rel="noopener"><b>${esc(x.title)}</b><small>${x.addedBy === 'You' ? tr('Shared by you') : x.addedBy === 'A guest' ? tr('Shared by a guest') : tr('Shared by {name}', { name: esc(x.addedBy) })}</small></a><span class="acts"><button class="ico" data-p="sharephoto" data-x="${esc(x.id)}" aria-label="${tr('Share')}">${I.share}</button>${p.isOrganizer ? `<button class="ico" data-p="dropphoto" data-x="${esc(x.id)}" aria-label="${tr('Remove')}">${I.trash}</button>` : ''}</span></div>`).join('')}</div></section>`).join('') || nothing(tr('No albums shared yet'), 'kite'),
      `<form class="card form" data-form="photo"><h2>${tr('Share a photo album')}</h2><p class="hint">${tr('Paste a shared album link from Google Photos, iCloud, Dropbox or Drive.')}</p>${input('f.album', tr('Album name'), { value: P.f.album, max: 120, required: true, autocomplete: 'off' })}${input('f.url', tr('Link'), { type: 'url', value: P.f.url, max: 2000, required: true, placeholder: 'https://' })}
      <label class="fld"><span>${tr('Taken at')}</span><select id="f-f-stop" data-f="f.stop"><option value="">${tr('Whole party')}</option>${p.stops.map((s) => `<option value="${esc(s.id)}"${P.f.stop === s.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label><button class="btn">${tr('Add album')}</button></form>`);
  }
  function partyView() {
    const p = P.party;
    if (!p) return festive(esc(P.locked?.title || tr('Invitation'))) + waiting();
    const urgent = pinned(P.notes);
    const banner = urgent ? `<div class="banner">${I.alert}<span><b>${esc(urgent.message)}</b><small>${ago(urgent.createdAt)}, ${safe(urgent)}</small></span>${p.isOrganizer || isSafe(urgent) ? '' : `<button class="pill" data-p="alert">${tr('I’m OK')}</button>`}</div>` : '';
    const names = { invitation: tr('Invitation'), guests: p.isOrganizer ? tr('Guests') : tr('RSVP'), updates: tr('Updates'), photos: tr('Photos') };
    const tabs = p.publicView ? '' : `<div class="faiths" role="tablist" aria-label="${esc(p.title)}">${TABS.map((t) => `<button role="tab" id="ptab-${t}" data-p="tab" data-x="${t}" aria-selected="${P.tab === t}">${names[t]}</button>`).join('')}</div>`;
    const body = p.publicView || P.tab === 'invitation' ? invitationTab(p) : P.tab === 'updates' ? updatesTab(p) : P.tab === 'photos' ? photosTab(p) : p.isOrganizer ? guestsTab(p) : rsvpTab(p);
    return `${festive(esc(p.title), banner + tabs, `${dayOf(starts(p))}, ${clock(starts(p))}`)}${body}`;
  }

  /* ---------- actions ---------- */
  const refresh = async () => { P.party = await api('GET', `/parties/${P.id}`); };
  const go = (route) => { location.hash = route; };
  /** Sends the guest's answer. It is kept at once, in case the party cannot be read again. */
  async function sendAnswer(id, body) {
    const { rsvp, rsvpSummary } = await api('POST', `/parties/${id}/rsvps`, body);
    if (P.id === id && P.party?.me) Object.assign(P.party, { rsvpSummary, me: { ...P.party.me, rsvp } });
    P.rsvp = null;
    await load();
  }
  async function answer(status, name) {
    const { id } = P;
    if (P.party.publicView) {
      saveKey(id, (await api('POST', `/parties/${id}/join`, { name })).key);
      if (name) mine.set('myName', name);
    }
    await sendAnswer(id, { status, email: email() });
    thank(status);
  }
  const thank = (status) => (status === 'no' ? toast(tr('Thanks for letting the host know.')) : celebrate(status === 'yes' ? tr('See you there!') : tr('Answer saved!')));

  const forms = {
    paste() {
      const m = P.f.link.match(/\/p\/([\w-]+)(?:\?(?:.*&)?k=([\w-]+))?/);
      if (!m) return toast(tr('That does not look like an invite link.'), true);
      P.f.link = '';
      go(`/p/${m[1]}${m[2] ? `?k=${m[2]}` : ''}`);
    },
    join: (value) => answer(value || 'yes', (P.f.name ?? mine.get('myName') ?? '').trim()),
    quick: (value) => answer(value || 'yes'),
    async rsvp() {
      const r = P.rsvp;
      await sendAnswer(P.id, { status: r.status, plusOnes: r.plusOnes, attendingStops: r.stops, email: r.email.trim(), message: r.message });
      mine.set('myEmail', r.email.trim());
      thank(r.status);
    },
    async save() {
      const d = P.draft, late = d.stops.findIndex((s) => s.end <= s.start);
      if (late >= 0) return toast(tr('Stop {n} must end after it starts.', { n: late + 1 }), true);
      const body = { ...d, stops: d.stops.map((s) => ({ ...s, start: new Date(s.start).toISOString(), end: new Date(s.end).toISOString() })) };
      const edit = P.page === 'edit';
      const party = await api(edit ? 'PUT' : 'POST', edit ? `/parties/${P.id}` : '/parties', body);
      if (!edit) mine.set('myName', d.hostName.trim());
      P.draft = null;
      P.party = null;
      P.hosting = null;
      P.tab = 'invitation';
      go(`/p/${party.id}`);
      celebrate(edit ? tr('Changes saved!') : tr('Party created!'));
    },
    async guest() {
      const invite = await api('POST', `/parties/${P.id}/invites`, { name: P.f.guest, contact: P.f.contact });
      P.f.guest = P.f.contact = '';
      await refresh();
      redraw();
      shareInvite(P.party, invite);
    },
    async send() {
      const message = (P.f.message || '').trim(), { emergency } = P.f;
      if (!message) return;
      if (emergency && await ask(`${I.alert}<h2>${tr('Send emergency alert?')}</h2><p class="big">${esc(message)}</p><p>${tr('Every guest with the party open sees it at once and is asked to confirm they are OK.')}</p><button class="btn red" data-answer="ok">${tr('Send emergency alert')}</button><button class="btn quiet" data-answer="">${tr('Cancel')}</button>`) !== 'ok') return;
      await api('POST', `/parties/${P.id}/notifications`, { message, priority: emergency ? 'emergency' : 'normal' });
      P.f.message = '';
      P.f.emergency = false;
      P.notes = await api('GET', `/parties/${P.id}/notifications`);
      redraw();
      if (emergency) toast(tr('Emergency alert sent')); else celebrate(tr('Message sent!'));
    },
    async photo() {
      await api('POST', `/parties/${P.id}/photos`, { title: P.f.album, url: P.f.url, stopId: P.f.stop || '' });
      P.f.album = P.f.url = '';
      P.photos = await api('GET', `/parties/${P.id}/photos`);
      redraw();
      celebrate(tr('Photos shared!'));
    },
  };
  const confirmed = async (title, text, yes) => await ask(`<h2>${title}</h2><p>${text}</p><button class="btn red" data-answer="ok">${yes}</button><button class="btn quiet" data-answer="">${tr('Cancel')}</button>`) === 'ok';
  // Buttons and switches: x is the button's data-x.
  const actions = {
    new() { if (token()) go('/new'); else openAccount(tr, { reason: tr('Sign in with Google to create your party. Guests never need an account.'), returnTo: '/new' }); },
    signin: () => openAccount(tr),
    start(x) { sessionStorage.setItem('partyDesign', x); actions.new(); },
    forget: (x) => run(async () => {
      if (P.guest?.some((p) => p.id === x)) { await api('DELETE', `/me/invites/${x}`); P.guest = P.guest.filter((p) => p.id !== x); }
      forget(x);
      redraw();
    }),
    retry() { P.error = null; redraw(); load(); },
    design(x) { P.draft.theme = x; redraw(); },
    addstop() {
      const { end } = P.draft.stops.at(-1);
      P.draft.stops.push({ name: '', address: '', notes: '', start: end, end: end && field(new Date(Date.parse(end) + 7200000)) });
      redraw();
      $(`f-draft-stops-${P.draft.stops.length - 1}-name`).focus();
    },
    dropstop(x) { P.draft.stops.splice(+x, 1); redraw(); },
    tab(x) { P.tab = x; redraw(); scrollTo(0, 0); poll(); },
    status(x) { P.rsvp.status = x; redraw(); },
    plus(x) { P.rsvp.plusOnes = Math.min(10, Math.max(0, P.rsvp.plusOnes + +x)); redraw(); },
    'join-stop'(x) { const { stops } = P.rsvp; P.rsvp.stops = stops.includes(x) ? stops.filter((s) => s !== x) : [...stops, x]; redraw(); },
    urgent(_, box) { P.f.emergency = box.checked; redraw(); },
    alert() { const n = pinned(P.notes); if (n) showAlert(n); },
    share: () => shareParty(P.party),
    sharestop(x) {
      const p = P.party, s = p.stops[+x];
      share(s.name, [`${p.title} – ${s.name}`, range(s.start, s.end), s.address, s.address && partyLink(p.id)].filter(Boolean).join('\n'), s.address ? mapLink(s.address) : partyLink(p.id));
    },
    sharenote(x) { const n = P.notes.find((i) => i.id === x); share(P.party.title, `${n.priority === 'emergency' ? `${tr('Emergency alert')}: ` : ''}${P.party.title}: ${noteText(n)}`, partyLink(P.id, 'updates')); },
    sharephoto(x) { const f = P.photos.find((i) => i.id === x); share(f.title, `${P.party.title}: ${f.title}`, f.url); },
    invite: (x) => shareInvite(P.party, P.party.invites.find((i) => i.id === x)),
    async revoke(x) {
      const { name } = P.party.invites.find((i) => i.id === x);
      if (!await confirmed(tr('Switch off the link of {name}?', { name: esc(name) }), tr('The link stops working at once, and the answer no longer counts.'), tr('Switch off'))) return;
      await run(async () => { await api('DELETE', `/parties/${P.id}/invites/${x}`); await refresh(); redraw(); });
    },
    async public(_, box) {
      const { title, hostName, description, dressCode, stops } = P.party;
      await run(async () => { P.party = await api('PUT', `/parties/${P.id}`, { title, hostName, description, dressCode, stops, openLink: box.checked }); });
      redraw();
    },
    dropphoto: (x) => run(async () => { await api('DELETE', `/parties/${P.id}/photos/${x}`); P.photos = P.photos.filter((i) => i.id !== x); redraw(); }),
    async delete() {
      if (!await confirmed(tr('Delete {name}?', { name: esc(P.party.title) }), tr('This removes the party, every invite link, all answers and photo links. It can’t be undone.'), tr('Delete party'))) return;
      await run(async () => { await api('DELETE', `/parties/${P.id}`); P.hosting = null; go('/invitations'); toast(tr('Party deleted')); });
    },
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-p]');
    if (b) actions[b.dataset.p](b.dataset.x, b);
  });
  document.addEventListener('change', (e) => { if (e.target.matches('input[data-p]')) actions[e.target.dataset.p](undefined, e.target); });
  document.addEventListener('submit', (e) => {
    const { form } = e.target.dataset;
    if (!form) return;
    e.preventDefault();
    run(async () => forms[form](e.submitter?.value));
  });
  // What is typed is kept in P, so the page can be drawn again at any time without losing it.
  document.addEventListener('input', (e) => {
    const path = e.target.dataset?.f?.split('.');
    if (!path) return;
    const name = path.pop(), at = path.reduce((o, k) => o[k], P), old = at[name];
    at[name] = e.target.value;
    if (name === 'start' && at.start && at.end <= at.start) { // the end moves along with the start
      const length = Date.parse(at.end) - Date.parse(old);
      at.end = field(new Date(Date.parse(at.start) + (length > 0 ? length : 7200000)));
      $(e.target.id.replace(/start$/, 'end')).value = at.end;
    }
  });

  return {
    home: () => P.page === 'home',
    /** Which of the two tabs the page belongs to, and where each was left. */
    tab: () => (['home', 'new'].includes(P.page) ? 'party' : 'invites'),
    last: (tab) => left[tab],
    editing: () => P.page === 'edit',
    keepDraft,
    /** What the top bar holds beside the language and the account: the way back, and what can be done with the open party. */
    bar() {
      const p = P.party, round = (href, label, art) => `<a class="pill round" href="${href}" aria-label="${label}">${art}</a>`;
      if (P.page === 'edit') return { left: round(`#/p/${esc(P.id)}`, tr('Invitation'), I.back), right: '' };
      if (P.page !== 'party') return { left: '<img class="logo" src="icon.svg" alt="">', right: '' };
      const host = p?.isOrganizer ? `${round(`#/p/${esc(p.id)}/edit`, tr('Edit'), I.edit)}<button class="pill round" data-p="delete" aria-label="${tr('Delete party')}">${I.trash}</button>` : '';
      return { left: round('#/invitations', tr('All parties'), I.back), right: p ? `${host}<button class="pill round" data-p="share" aria-label="${tr('Share')}">${I.share}</button>` : '' };
    },
    /** Opens an address such as /p/abc. Gives back another one if the browser should go there instead. */
    open(hash) {
      const [path, query] = hash.split(/\?(.*)/s), q = new URLSearchParams(query);
      if (path === '/signed-in') {
        if (q.get('token') && signingIn()) { setSession({ token: q.get('token'), email: q.get('email') || '' }); toast(tr('Signed in as {email}', { email: q.get('email') })); } else toast(q.get('error') ? problem(q.get('error')) : tr('Sign-in did not work. Please try again.'), true);
        Object.assign(P, { hosting: null, guest: null, party: null, id: null });
        const to = q.get('return') || '/';
        return /^\/(today|muhurat|calendar|\d{4}-\d\d-\d\d)$/.test(to) ? `#${to.slice(1)}` : `#${to.startsWith('/signed-in') ? '/' : to}`;
      }
      const [, id, edit] = path.match(/^\/p\/([\w-]+)(\/edit)?$/) || [];
      const kept = id && id === P.id && P.party;
      if (id !== P.id) Object.assign(P, { id, party: null, notes: [], photos: [], error: null, locked: null, rsvp: null, tab: 'invitation', f: {} });
      const next = id ? (edit ? 'edit' : 'party') : path === '/new' ? 'new' : path === '/invitations' ? 'list' : 'home';
      // A started invitation is still there after a look at the lists of parties.
      const around = ['new', 'home', 'list'];
      if (next !== P.page && !(P.draft?.title && around.includes(P.page) && around.includes(next))) P.draft = null;
      P.page = next;
      left[this.tab()] = path;
      const tab = q.get('tab') === 'rsvp' ? 'guests' : q.get('tab');
      if (TABS.includes(tab)) P.tab = tab;
      // The key is kept on the device and taken out of the address, so a copied address does not give it away.
      if (id && q.get('k')) { if (q.get('k') !== keyOf(id)) Object.assign(P, { party: null, rsvp: null }); if (saveKey(id, q.get('k'))) history.replaceState(null, '', `#${path}`); }
      if (id && !(kept && edit)) load();
      if (['home', 'list'].includes(next)) loadHome();
    },
    signedOut() {
      keys = {};
      // Back to the list, so that nothing of the last account stays on the page.
      Object.assign(left, { party: '/', invites: '/invitations' });
      Object.assign(P, { page: 'home', id: null, party: null, notes: [], photos: [], error: null, locked: null, rsvp: null, hosting: null, guest: null, draft: null, f: {} });
      linked.clear();
      if (showing()) location.replace('#/');
      loadHome();
    },
    draw() {
      const at = document.activeElement, { id, selectionStart: a, selectionEnd: b } = at;
      $('view').innerHTML = P.page === 'home' ? homeView() : P.page === 'list' ? listView() : P.page === 'party' ? partyView() : formView();
      if (P.page !== 'home') document.title = `${P.party && P.id ? P.party.title : P.page === 'list' ? tr('Invitations') : tr('Invitation')} | Utsav Day`;
      const again = id && !at.isConnected && $(id);
      if (again) {
        again.focus({ preventScroll: true });
        try { again.setSelectionRange(a, b); } catch { /* not a text field */ }
      }
    },
  };
}

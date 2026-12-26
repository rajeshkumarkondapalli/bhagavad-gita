import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../server/party.js';
import { ConflictError, FileStore, NeonStore, RedisRestStore } from '../server/store.js';
import { buildCalendar } from '../server/ics.js';

let server;
let base;
const env = { GOOGLE_CLIENT_ID: 'cid.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'shh' };
const tokenRequests = [];

// Fake Google token endpoint: the "code" is `ok:<email>` (or `unverified:` /
// `bad`), and it answers with an ID token carrying those claims.
const fakeJwt = (claims) => ['e30', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'sig'].join('.');
async function fakeGoogle(url, { body }) {
  assert.equal(url, 'https://oauth2.googleapis.com/token');
  const form = new URLSearchParams(body);
  tokenRequests.push(form);
  const [kind, email] = form.get('code').split(':');
  if (kind === 'bad') return { ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) };
  const claims = {
    iss: 'https://accounts.google.com',
    aud: kind === 'otherapp' ? 'someone-else' : env.GOOGLE_CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 3600,
    email,
    email_verified: kind !== 'unverified',
  };
  return { ok: true, status: 200, json: async () => ({ id_token: fakeJwt(claims) }) };
}

before(async () => {
  server = http.createServer(createApp({ store: new FileStore(null), env, fetchImpl: fakeGoogle }));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function api(method, path, { body, token, key } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (key) headers['X-Invite-Key'] = key;
  const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

// Invite-only unless a test opts in, so access rules are exercised.
const sampleParty = () => ({
  openLink: false,
  title: 'Birthday Bash',
  hostName: 'Sam',
  description: 'Dinner then dancing',
  stops: [
    { name: 'Club', address: '2 Night Rd', start: '2026-10-10T21:00:00Z', end: '2026-10-11T01:00:00Z' },
    { name: 'Dinner', address: '1 Food St', start: '2026-10-10T18:00:00Z', end: '2026-10-10T20:30:00Z' },
  ],
});

// Values the server put in the app redirect (#/signed-in?…).
const appRedirect = (location) => Object.fromEntries(new URLSearchParams(location.split('#/signed-in?')[1]));

// Runs the Google sign-in redirect flow; returns the redirect back to the app.
async function googleFlow(code, { returnTo = '/new' } = {}) {
  const start = await fetch(`${base}/api/auth/google?return=${encodeURIComponent(returnTo)}`, { redirect: 'manual' });
  assert.equal(start.status, 302);
  const google = new URL(start.headers.get('location'));
  const back = await fetch(
    `${base}/api/auth/callback/google?code=${encodeURIComponent(code)}&state=${google.searchParams.get('state')}`,
    { redirect: 'manual' },
  );
  assert.equal(back.status, 302);
  return { google, app: appRedirect(back.headers.get('location')) };
}

let emailCounter = 0;
async function signIn(email = `host${++emailCounter}@example.com`) {
  const { app } = await googleFlow(`ok:${email}`);
  assert.ok(app.token, JSON.stringify(app));
  return app.token;
}

// Returns { party, adminToken } where adminToken is the organizer's session token.
async function createParty() {
  const adminToken = await signIn();
  const { status, json } = await api('POST', '/api/parties', { body: sampleParty(), token: adminToken });
  assert.equal(status, 201);
  return { party: json, adminToken };
}

// Organizer adds a guest; returns their personal key and invite id.
async function invite(party, adminToken, name) {
  const res = await api('POST', `/api/parties/${party.id}/invites`, { body: { name, contact: `${name}@x.io` }, token: adminToken });
  assert.equal(res.status, 201);
  return res.json;
}

test('creates a party with stops sorted by start time; organizer gets the full view', async () => {
  const { party } = await createParty();
  assert.equal(party.isOrganizer, true);
  assert.deepEqual(party.invites, []);
  assert.ok(party.calendarToken);
  assert.deepEqual(party.stops.map((s) => s.name), ['Dinner', 'Club']);
  assert.equal(party.organizerEmail, undefined);
});

test('parties are invite-only: no key, wrong key or revoked key sees only the title', async () => {
  const { party, adminToken } = await createParty();
  const none = await api('GET', `/api/parties/${party.id}`);
  assert.equal(none.status, 403);
  assert.deepEqual(none.json.party, { id: party.id, title: 'Birthday Bash', hostName: 'Sam', joinable: false });
  assert.equal(none.json.stops, undefined);
  assert.equal((await api('GET', `/api/parties/${party.id}`, { key: 'x'.repeat(24) })).status, 403);
  for (const path of ['notifications', 'photos', 'calendar.ics']) {
    assert.equal((await api('GET', `/api/parties/${party.id}/${path}`)).status, 403, path);
  }

  const ana = await invite(party, adminToken, 'Ana');
  const ok = await api('GET', `/api/parties/${party.id}`, { key: ana.key });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json.me, { id: ana.id, name: 'Ana', rsvp: null });
  assert.equal(ok.json.calendarToken, ana.key);

  assert.equal((await api('DELETE', `/api/parties/${party.id}/invites/${ana.id}`, { token: adminToken })).status, 204);
  assert.equal((await api('GET', `/api/parties/${party.id}`, { key: ana.key })).status, 403);
});

test('guests see counts but never other guests', async () => {
  const { party, adminToken } = await createParty();
  const ana = await invite(party, adminToken, 'Ana');
  const bo = await invite(party, adminToken, 'Bo');
  const path = `/api/parties/${party.id}/rsvps`;
  await api('POST', path, { key: ana.key, body: { status: 'yes', plusOnes: 2, email: 'ana@x.io', message: 'veggie' } });
  await api('POST', path, { key: bo.key, body: { status: 'maybe' } });
  await api('POST', `/api/parties/${party.id}/photos`, { key: ana.key, body: { title: 'Dinner pics', url: 'https://p.io/a' } });

  const asBo = await api('GET', `/api/parties/${party.id}`, { key: bo.key });
  assert.deepEqual(asBo.json.rsvpSummary, { invited: 2, yes: 1, maybe: 1, no: 0, headcount: 3 });
  assert.equal(asBo.json.invites, undefined);
  assert.equal(asBo.json.guests, undefined);
  assert.doesNotMatch(JSON.stringify(asBo.json), /Ana|ana@x\.io|veggie/);

  const feed = await api('GET', `/api/parties/${party.id}/notifications`, { key: bo.key });
  assert.doesNotMatch(JSON.stringify(feed.json), /Ana|Bo /);
  assert.ok(feed.json.some((n) => n.message === 'New photos shared: Dinner pics'));
  assert.ok(!feed.json.some((n) => n.type === 'rsvp'));

  const photosForBo = await api('GET', `/api/parties/${party.id}/photos`, { key: bo.key });
  assert.equal(photosForBo.json[0].addedBy, 'A guest');
  const photosForAna = await api('GET', `/api/parties/${party.id}/photos`, { key: ana.key });
  assert.equal(photosForAna.json[0].addedBy, 'You');
  assert.equal(photosForAna.json[0].addedByInvite, undefined);

  // The organizer sees everything.
  const org = await api('GET', `/api/parties/${party.id}`, { token: adminToken });
  const anaRow = org.json.invites.find((i) => i.name === 'Ana');
  assert.equal(anaRow.rsvp.email, 'ana@x.io');
  assert.ok(anaRow.openedAt === null);
  assert.ok(org.json.invites.find((i) => i.name === 'Bo').openedAt);
  const orgFeed = await api('GET', `/api/parties/${party.id}/notifications`, { token: adminToken });
  assert.ok(orgFeed.json.some((n) => n.message === 'Ana is coming (+2)'));
  assert.ok(orgFeed.json.some((n) => n.message === 'Ana shared photos: Dinner pics'));
  assert.equal((await api('GET', `/api/parties/${party.id}/photos`, { token: adminToken })).json[0].addedBy, 'Ana');
});

test('RSVPs belong to the invite: guests can only change their own', async () => {
  const { party, adminToken } = await createParty();
  const ana = await invite(party, adminToken, 'Ana');
  const path = `/api/parties/${party.id}/rsvps`;
  await api('POST', path, { key: ana.key, body: { status: 'yes' } });
  const r = await api('POST', path, { key: ana.key, body: { status: 'no', name: 'Mallory' } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.rsvpSummary, { invited: 1, yes: 0, maybe: 0, no: 1, headcount: 0 });
  assert.equal((await api('POST', path, { body: { status: 'yes' } })).status, 403);
  assert.equal((await api('POST', path, { token: adminToken, body: { status: 'yes' } })).status, 400);
  assert.equal((await api('POST', path, { key: ana.key, body: { status: 'perhaps' } })).status, 400);
  const org = await api('GET', `/api/parties/${party.id}`, { token: adminToken });
  assert.equal(org.json.invites[0].name, 'Ana');
});

test('open link: joining gives a personal key only while switched on', async () => {
  const { party, adminToken } = await createParty();
  const join = `/api/parties/${party.id}/join`;
  assert.equal((await api('POST', join, { body: { name: 'Cy' } })).status, 403);

  const edit = { ...sampleParty(), stops: party.stops, openLink: true };
  assert.equal((await api('PUT', `/api/parties/${party.id}`, { body: edit, token: adminToken })).json.openLink, true);
  assert.equal((await api('GET', `/api/parties/${party.id}`)).json.publicView, true);
  const feed = await api('GET', `/api/parties/${party.id}/notifications`, { token: adminToken });
  assert.ok(!feed.json.some((n) => n.type === 'update' || n.type === 'itinerary'), 'toggling the open link is silent');
  const joined = await api('POST', join, { body: { name: 'Cy' } });
  assert.equal(joined.status, 201);
  const me = await api('GET', `/api/parties/${party.id}`, { key: joined.json.key });
  assert.equal(me.json.me.name, 'Cy');
  const org = await api('GET', `/api/parties/${party.id}`, { token: adminToken });
  assert.equal(org.json.invites[0].selfJoined, true);
});

test('only the organizer can edit or invite, and itinerary changes notify guests', async () => {
  const { party, adminToken } = await createParty();
  const ana = await invite(party, adminToken, 'Ana');
  const edit = { ...sampleParty(), stops: party.stops.map((s) => ({ ...s, name: `${s.name}!` })) };
  assert.equal((await api('PUT', `/api/parties/${party.id}`, { body: edit })).status, 401);
  assert.equal((await api('PUT', `/api/parties/${party.id}`, { body: edit, key: ana.key })).status, 401);
  assert.equal((await api('POST', `/api/parties/${party.id}/invites`, { body: { name: 'X' }, key: ana.key })).status, 401);
  const otherUser = await signIn();
  assert.equal((await api('PUT', `/api/parties/${party.id}`, { body: edit, token: otherUser })).status, 403);
  const ok = await api('PUT', `/api/parties/${party.id}`, { body: edit, token: adminToken });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json.stops.map((s) => s.id), party.stops.map((s) => s.id));
  const notes = await api('GET', `/api/parties/${party.id}/notifications`, { key: ana.key });
  assert.equal(notes.json[0].type, 'itinerary');
});

test('emergency broadcasts: guests acknowledge, only the organizer sees who', async () => {
  const { party, adminToken } = await createParty();
  const ana = await invite(party, adminToken, 'Ana');
  const path = `/api/parties/${party.id}/notifications`;
  assert.equal((await api('POST', path, { body: { message: 'hi' }, key: ana.key })).status, 401);

  const before = new Date().toISOString();
  await new Promise((r) => setTimeout(r, 5));
  const sent = await api('POST', path, {
    body: { message: 'Venue evacuated – meet at the car park', priority: 'emergency' },
    token: adminToken,
  });
  assert.equal(sent.status, 201);
  assert.equal(sent.json.priority, 'emergency');
  assert.equal((await api('POST', path, { body: { message: 'x', priority: 'loud' }, token: adminToken })).status, 400);

  const fresh = await api('GET', `${path}?since=${encodeURIComponent(before)}`, { key: ana.key });
  assert.deepEqual(fresh.json.map((n) => n.id), [sent.json.id]);

  const ack = await api('POST', `${path}/${sent.json.id}/ack`, { key: ana.key });
  assert.deepEqual(ack.json, { ackCount: 1 });
  await api('POST', `${path}/${sent.json.id}/ack`, { key: ana.key });

  const guestView = await api('GET', path, { key: ana.key });
  assert.equal(guestView.json[0].ackCount, 1);
  assert.equal(guestView.json[0].acks, undefined);
  const orgView = await api('GET', path, { token: adminToken });
  assert.equal(orgView.json[0].acks[0].name, 'Ana');

  const created = guestView.json.find((n) => n.type === 'created');
  assert.equal((await api('POST', `${path}/${created.id}/ack`, { key: ana.key })).status, 400);
});

test('photo links: http(s) only, tied to a stop, organizer can delete', async () => {
  const { party, adminToken } = await createParty();
  const { key } = await invite(party, adminToken, 'Ana');
  const path = `/api/parties/${party.id}/photos`;
  assert.equal((await api('POST', path, { key, body: { title: 'x', url: 'javascript:alert(1)' } })).status, 400);
  assert.equal((await api('POST', path, { key, body: { title: 'x', url: 'https://a.b', stopId: 'zzz' } })).status, 400);
  const added = await api('POST', path, {
    key,
    body: { title: 'Dinner pics', url: 'https://photos.app.goo.gl/abc', stopId: party.stops[0].id },
  });
  assert.equal(added.status, 201);
  assert.equal((await api('DELETE', `${path}/${added.json.id}`, { key })).status, 401);
  assert.equal((await api('DELETE', `${path}/${added.json.id}`, { token: adminToken })).status, 204);
  assert.deepEqual((await api('GET', path, { key })).json, []);
});

test('calendar export works with a guest key or the organizer calendar key', async () => {
  const { party, adminToken } = await createParty();
  const { key } = await invite(party, adminToken, 'Ana');
  const res = await api('GET', `/api/parties/${party.id}/calendar.ics?k=${key}`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/calendar/);
  assert.equal((res.text.match(/BEGIN:VEVENT/g) || []).length, 2);
  assert.match(res.text, /DTSTART:20261010T180000Z/);
  assert.match(res.text.replace(/\r\n /g, ''), new RegExp(`#/p/${party.id}\\?k=${key}`));
  const org = await api('GET', `/api/parties/${party.id}/calendar.ics?k=${party.calendarToken}`);
  assert.equal(org.status, 200);
  assert.doesNotMatch(org.text.replace(/\r\n /g, ''), /\?k=/);
});

test('ics escapes text and folds long lines', () => {
  const ics = buildCalendar({
    id: 'p1', title: 'A, B; C', description: 'x'.repeat(200),
    stops: [{ id: 's', name: 'Stop', address: '', notes: '', start: '2026-01-01T00:00:00Z', end: '2026-01-01T01:00:00Z' }],
  });
  assert.match(ics, /SUMMARY:A\\, B\\; C/);
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75);
});

test('ics folding keeps emoji whole', () => {
  for (let pad = 0; pad < 5; pad++) {
    const title = `${'a'.repeat(pad)}${'🎉'.repeat(40)}`;
    const ics = buildCalendar({ id: 'p', title, stops: [] });
    assert.equal(Buffer.from(ics).toString().replaceAll('\r\n ', '').includes(title), true);
  }
});

test('unknown party and route errors', async () => {
  assert.equal((await api('GET', '/api/parties/nope')).status, 404);
  assert.equal((await api('GET', '/api/nothing')).status, 404);
  assert.equal((await api('PATCH', '/api/parties')).status, 405);
});

test('RedisRestStore round-trips through the Upstash REST protocol', async () => {
  const kv = new Map();
  const fetchImpl = async (url, { headers, body }) => {
    assert.equal(headers.Authorization, 'Bearer t');
    const [cmd, key, value, ex, ttl] = JSON.parse(body);
    if (cmd === 'SET' && ex) assert.deepEqual([ex, ttl], ['EX', '60']);
    const result = cmd === 'SET' ? (kv.set(key, value), 'OK') : cmd === 'DEL' ? (kv.delete(key), 1) : kv.get(key) ?? null;
    return { ok: true, json: async () => ({ result }) };
  };
  const store = new RedisRestStore({ url: 'https://kv.example/', token: 't', fetchImpl });
  assert.equal(await store.getParty('a'), null);
  await store.putParty({ id: 'a', title: 'T' });
  assert.deepEqual(await store.getParty('a'), { id: 'a', title: 'T' });
  await store.set('otp:x', { n: 1 }, { ttlSeconds: 60 });
  await store.del('otp:x');
  assert.equal(await store.get('otp:x'), null);
});

test('creating a party requires signing in', async () => {
  const res = await api('POST', '/api/parties', { body: sampleParty() });
  assert.equal(res.status, 401);
});

test('Google sign-in: redirect, verified email, session lists my parties', async () => {
  const { google, app } = await googleFlow('ok:Organizer@Example.com', { returnTo: '/p/abc?k=x' });
  assert.equal(google.origin + google.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(google.searchParams.get('client_id'), env.GOOGLE_CLIENT_ID);
  assert.equal(google.searchParams.get('redirect_uri'), `${base}/api/auth/callback/google`);
  assert.equal(google.searchParams.get('scope'), 'openid email');
  assert.equal(tokenRequests.at(-1).get('client_secret'), 'shh');
  assert.equal(app.email, 'organizer@example.com');
  assert.equal(app.return, '/p/abc?k=x');

  const token = app.token;
  assert.deepEqual((await api('GET', '/api/me', { token })).json, { email: 'organizer@example.com' });
  const created = await api('POST', '/api/parties', { body: sampleParty(), token });
  const mine = await api('GET', '/api/me/parties', { token });
  assert.deepEqual(mine.json.map((p) => p.id), [created.json.id]);
  assert.equal((await api('POST', '/api/auth/logout', { token })).status, 204);
  assert.equal((await api('GET', '/api/me', { token })).status, 401);
});

test('Google sign-in refuses bad codes, other apps, unverified emails and replayed states', async () => {
  for (const code of ['bad', 'otherapp:a@x.io', 'unverified:a@x.io']) {
    const { app } = await googleFlow(code);
    assert.equal(app.token, undefined, code);
    assert.match(app.error, /failed/);
    assert.equal(app.return, '/new');
  }
  const start = await fetch(`${base}/api/auth/google`, { redirect: 'manual' });
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const cb = `${base}/api/auth/callback/google?code=ok:a@x.io&state=${state}`;
  assert.ok(appRedirect((await fetch(cb, { redirect: 'manual' })).headers.get('location')).token);
  const replay = appRedirect((await fetch(cb, { redirect: 'manual' })).headers.get('location'));
  assert.equal(replay.token, undefined);
  assert.match(replay.error, /expired/);
});

test('sign-in never redirects to another site', async () => {
  const { app } = await googleFlow('ok:a@x.io', { returnTo: '//evil.example/steal' });
  assert.equal(app.return, '/');
});

test('APP_URL pins the address Google redirects back to', async () => {
  const pinned = http.createServer(createApp({ store: new FileStore(null), env: { ...env, APP_URL: 'https://party.example/' } }));
  await new Promise((r) => pinned.listen(0, r));
  try {
    const res = await fetch(`http://127.0.0.1:${pinned.address().port}/api/auth/google`, { redirect: 'manual' });
    const google = new URL(res.headers.get('location'));
    assert.equal(google.searchParams.get('redirect_uri'), 'https://party.example/api/auth/callback/google');
  } finally {
    pinned.close();
  }
});

test('without Google credentials, sign-in explains what to set up', async () => {
  const bare = http.createServer(createApp({ store: new FileStore(null), env: {} }));
  await new Promise((r) => bare.listen(0, r));
  try {
    const res = await fetch(`http://127.0.0.1:${bare.address().port}/api/auth/google`, { redirect: 'manual' });
    assert.match(appRedirect(res.headers.get('location')).error, /not set up/);
  } finally {
    bare.close();
  }
});

test('stored codes and sessions expire', async () => {
  let t = 1_000;
  const store = new FileStore(null, { now: () => t });
  await store.set('otp:a', { x: 1 }, { ttlSeconds: 600 });
  assert.deepEqual(await store.get('otp:a'), { x: 1 });
  t += 601_000;
  assert.equal(await store.get('otp:a'), null);
});

test('only the organizer can delete a party, and it is gone for everyone', async () => {
  const { party, adminToken } = await createParty();
  const ana = await invite(party, adminToken, 'Ana');
  const path = `/api/parties/${party.id}`;
  assert.equal((await api('DELETE', path)).status, 401);
  assert.equal((await api('DELETE', path, { key: ana.key })).status, 401);
  assert.equal((await api('DELETE', path, { token: await signIn() })).status, 403);

  assert.equal((await api('DELETE', path, { token: adminToken })).status, 204);
  assert.equal((await api('GET', path, { key: ana.key })).status, 404);
  assert.equal((await api('GET', path, { token: adminToken })).status, 404);
  assert.deepEqual((await api('GET', '/api/me/parties', { token: adminToken })).json, []);
});

test('parties have an invitation design that edits keep unless changed', async () => {
  const { party, adminToken } = await createParty();
  assert.equal(party.theme, 'confetti');
  const path = `/api/parties/${party.id}`;
  const base = { ...sampleParty(), stops: party.stops };
  assert.equal((await api('PUT', path, { body: { ...base, theme: 'disco' }, token: adminToken })).status, 400);
  assert.equal((await api('PUT', path, { body: { ...base, theme: 'elegant' }, token: adminToken })).json.theme, 'elegant');
  assert.equal((await api('PUT', path, { body: base, token: adminToken })).json.theme, 'elegant');
});

test('public invitation URL: anyone sees the invitation and counts, then joins to RSVP', async () => {
  const token = await signIn();
  const { openLink, ...rest } = sampleParty();
  const created = await api('POST', '/api/parties', { body: rest, token });
  assert.equal(created.json.openLink, true, 'new parties are public by default');
  const id = created.json.id;
  const ana = await api('POST', `/api/parties/${id}/invites`, { body: { name: 'Ana', contact: 'ana@x.io' }, token });
  await api('POST', `/api/parties/${id}/rsvps`, { key: ana.json.key, body: { status: 'yes', message: 'veggie' } });

  const pub = await api('GET', `/api/parties/${id}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.json.publicView, true);
  assert.equal(pub.json.title, 'Birthday Bash');
  assert.equal(pub.json.stops.length, 2);
  assert.equal(pub.json.rsvpSummary.yes, 1);
  assert.equal(pub.json.me, undefined);
  assert.doesNotMatch(JSON.stringify(pub.json), /Ana|ana@x\.io|veggie|calendarToken/);
  // Updates and photos still need a personal key (join first).
  assert.equal((await api('GET', `/api/parties/${id}/notifications`)).status, 403);
  assert.equal((await api('GET', `/api/parties/${id}/calendar.ics`)).status, 200);

  const joined = await api('POST', `/api/parties/${id}/join`, { body: { name: 'Cy' } });
  assert.equal((await api('GET', `/api/parties/${id}`, { key: joined.json.key })).json.me.name, 'Cy');

  // Switching to invite-only hides it again.
  await api('PUT', `/api/parties/${id}`, { body: { ...rest, stops: created.json.stops, openLink: false }, token });
  assert.equal((await api('GET', `/api/parties/${id}`)).status, 403);
  assert.equal((await api('GET', `/api/parties/${id}/calendar.ics`)).status, 403);
});


test('parties saved before the public link existed now open publicly', async () => {
  const store = new FileStore(null);
  await store.putParty({
    id: 'legacy1', organizerEmail: 'o@x.io', openLink: false, title: 'Old Party', hostName: 'Sam',
    description: '', dressCode: '', stops: [{ id: 's1', name: 'Home', address: '', notes: '', start: '2026-10-10T18:00:00.000Z', end: '2026-10-10T20:00:00.000Z' }],
    invites: [], notifications: [], photoLinks: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  });
  const legacy = http.createServer(createApp({ store, env }));
  await new Promise((r) => legacy.listen(0, r));
  try {
    const port = legacy.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/api/parties/legacy1`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.publicView, true);
    assert.equal(json.openLink, true);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/parties/legacy1/calendar.ics`)).status, 200);
  } finally {
    legacy.close();
  }
});

test('guests can RSVP signed in with Google and are recognized on any device', async () => {
  const host = await signIn();
  const { openLink, ...rest } = sampleParty();
  const party = (await api('POST', '/api/parties', { body: rest, token: host })).json;
  const guest = await signIn('guest.google@example.com');

  // Signed in but not joined yet: still the public view.
  assert.equal((await api('GET', `/api/parties/${party.id}`, { token: guest })).json.publicView, true);

  const joined = await api('POST', `/api/parties/${party.id}/join`, { token: guest, body: {} });
  assert.equal(joined.status, 201);
  const again = await api('POST', `/api/parties/${party.id}/join`, { token: guest, body: { name: 'Other' } });
  assert.equal(again.json.key, joined.json.key, 'one invite per Google account');

  // Another device: no saved key, just the Google session.
  const me = await api('GET', `/api/parties/${party.id}`, { token: guest });
  assert.equal(me.json.me.name, 'guest.google');
  await api('POST', `/api/parties/${party.id}/rsvps`, { token: guest, body: { status: 'yes' } });
  assert.equal((await api('GET', `/api/parties/${party.id}`)).json.rsvpSummary.yes, 1);

  const org = await api('GET', `/api/parties/${party.id}`, { token: host });
  assert.equal(org.json.invites.length, 1);
  assert.equal(org.json.invites[0].contact, 'guest.google@example.com');
  // Without a name and not signed in, joining needs a name.
  assert.equal((await api('POST', `/api/parties/${party.id}/join`, { body: {} })).status, 400);
});

test('NeonStore creates its table, keeps key order and expires sign-ins', async (t) => {
  let table = null;
  const queries = [];
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    const { query, params } = JSON.parse(body);
    queries.push(query.split(/\s/)[0]);
    let rows = [];
    if (query.startsWith('ALTER')) { /* no earlier table */ } else if (query.startsWith('CREATE')) table = new Map();
    else if (!table) return Response.json({ message: 'no such table', code: '42P01' }, { status: 400 });
    else if (query.includes('DO NOTHING')) { if (!table.has(params[0])) { table.set(params[0], [...params, null]); rows = [['k']]; } }
    else if (query.startsWith('INSERT')) table.set(params[0], params);
    else if (query.startsWith('UPDATE')) { if (table.get(params[0])?.[1] === params[2]) { table.get(params[0])[1] = params[1]; rows = [['k']]; } }
    else if (query.startsWith('SELECT') && table.has(params[0])) rows = [[table.get(params[0])[1]]];
    else if (query.includes('WHERE key')) table.delete(params[0]);
    return Response.json({ fields: [{ name: 'value', dataTypeID: 25 }], rows, rowCount: rows.length, command: 'X', rowAsArray: true });
  });
  const store = new NeonStore('postgresql://user:secret@ep-test.neon.tech/db');
  assert.equal(await store.get('party:x'), null);
  assert.deepEqual(queries, ['SELECT', 'ALTER', 'CREATE', 'SELECT']);
  await store.putParty({ id: 'x', z: 1, a: '\u0000' });
  assert.equal(JSON.stringify(await store.getParty('x')), '{"id":"x","z":1,"a":"\\u0000"}');
  assert.equal(table.get('party:x')[2], null);
  await store.set('session:y', { email: 'a@b.c' }, { ttlSeconds: 60 });
  assert.equal(String(table.get('session:y')[2]), '60');
  assert.equal(queries.at(-1), 'DELETE');
  await checkSwaps(store);
  await store.del('party:x');
  assert.equal(await store.getParty('x'), null);
});

// Two requests that read the same party: the second save is refused, not written over the first.
async function checkSwaps(store) {
  await store.putParty({ id: 'swap', n: 0 });
  const [a, b] = [await store.getParty('swap'), await store.getParty('swap')];
  await store.putParty(Object.assign(a, { n: 1 }));
  await assert.rejects(store.putParty(Object.assign(b, { n: 2 })), ConflictError);
  await store.putParty(Object.assign(a, { n: 3 }));
  assert.equal((await store.getParty('swap')).n, 3);
  await store.del('party:swap');
  await assert.rejects(store.putParty(a), ConflictError, 'a deleted party does not come back');
  await store.update('organizer:swap', (ids) => [...(ids || []), 'one']);
  await store.update('organizer:swap', (ids) => [...(ids || []), 'two']);
  assert.deepEqual(await store.get('organizer:swap'), ['one', 'two']);
}

test('FileStore and RedisRestStore refuse to save over a change', async () => {
  await checkSwaps(new FileStore(null));
  const data = new Map();
  const run = ([name, ...a]) => {
    if (name === 'GET') return data.get(a[0]) ?? null;
    if (name === 'DEL') return Number(data.delete(a[0]));
    if (name === 'SET') return a[2] === 'NX' && data.has(a[0]) ? null : (data.set(a[0], a[1]), 'OK');
    assert.equal(name, 'EVAL');
    const [, , key, old, next] = a;
    return data.get(key) === old ? (data.set(key, next), 1) : 0;
  };
  await checkSwaps(new RedisRestStore({ url: 'https://redis.example', token: 't', fetchImpl: async (_, { body }) => Response.json({ result: run(JSON.parse(body)) }) }));
});

test('guests who join and answer at the same moment are all kept', async (t) => {
  // Every read and save takes a moment, as with a real database.
  class SlowStore extends FileStore {
    async read(key) { const text = await super.read(key); await new Promise((r) => { setTimeout(r, 2); }); return text; }
  }
  const slow = http.createServer(createApp({ store: new SlowStore(null), env, fetchImpl: fakeGoogle }));
  await new Promise((r) => slow.listen(0, r));
  const usual = base;
  t.after(() => { base = usual; slow.close(); });
  base = `http://127.0.0.1:${slow.address().port}`;
  const { app: { token } } = await googleFlow('ok:busy@example.com');
  const made = await Promise.all([1, 2, 3].map(() => api('POST', '/api/parties', { token, body: { ...sampleParty(), openLink: true } })));
  assert.equal((await api('GET', '/api/me/parties', { token })).json.length, 3);
  const path = `/api/parties/${made[0].json.id}`;
  const answers = await Promise.all(Array.from({ length: 6 }, async (_, i) => {
    const { json: { key } } = await api('POST', `${path}/join`, { body: { name: `Guest ${i}` } });
    assert.equal((await api('POST', `${path}/join`, { key, body: { name: `Guest ${i}` } })).json.key, key, 'joining again is the same guest');
    return api('POST', `${path}/rsvps`, { key, body: { status: 'yes' } });
  }));
  assert.deepEqual(answers.map((r) => r.status), Array(6).fill(200));
  const { invited, yes } = (await api('GET', path, { token })).json.rsvpSummary;
  assert.deepEqual([invited, yes], [6, 6]);
});

test('one account can never see, change or delete the parties of another', async () => {
  const { party, adminToken } = await createParty();
  const guest = await invite(party, adminToken, 'Meena');
  const photo = await api('POST', `/api/parties/${party.id}/photos`, { token: adminToken, body: { title: 'Pics', url: 'https://example.com/a' } });
  const other = await signIn();
  const at = `/api/parties/${party.id}`;
  assert.deepEqual((await api('GET', '/api/me/parties', { token: other })).json, []);
  assert.deepEqual((await api('GET', '/api/me/invites', { token: other })).json, []);
  for (const who of [{ token: other }, {}, { token: 'x'.repeat(43) }]) {
    for (const path of [at, `${at}/notifications`, `${at}/photos`, `${at}/calendar.ics`]) {
      const { status, text } = await api('GET', path, who);
      assert.equal(status, 403, path);
      for (const secret of [guest.key, 'Meena', party.calendarToken, 'Food St', 'example.com']) assert.ok(!text.includes(secret), `${path} shows ${secret}`);
    }
  }
  const fields = sampleParty();
  const writes = [
    ['PUT', at, { ...fields, title: 'Taken' }], ['DELETE', at], ['POST', `${at}/invites`, { name: 'Me' }], ['DELETE', `${at}/invites/${guest.id}`],
    ['POST', `${at}/notifications`, { message: 'Hi', priority: 'emergency' }], ['DELETE', `${at}/photos/${photo.json.id}`],
  ];
  // Another account, a guest of the party (signed in or not), and nobody.
  for (const [who, status] of [[{ token: other }, 403], [{ token: other, key: guest.key }, 403], [{ key: guest.key }, 401], [{}, 401]]) {
    for (const [method, path, body] of writes) assert.equal((await api(method, path, { ...who, body })).status, status, `${method} ${path}`);
  }
  const mine = (await api('GET', at, { token: adminToken })).json;
  assert.deepEqual([mine.title, mine.invites.length, mine.invites[0].revoked], ['Birthday Bash', 1, false]);
});

test('a party open to its link still shows other accounts no guests and gives them no rights', async () => {
  const host = await signIn(), other = await signIn();
  const party = (await api('POST', '/api/parties', { token: host, body: { ...sampleParty(), openLink: true, organizerEmail: 'someone@example.com' } })).json;
  await invite(party, host, 'Meena');
  const seen = await api('GET', `/api/parties/${party.id}`, { token: other });
  assert.equal(seen.json.publicView, true);
  assert.ok(!/Meena|invites|calendarToken/.test(seen.text));
  assert.equal((await api('DELETE', `/api/parties/${party.id}`, { token: other })).status, 403);
  assert.deepEqual((await api('GET', '/api/me/parties', { token: other })).json, []);
  assert.equal((await api('GET', '/api/me/parties', { token: host })).json.length, 1, 'the sender cannot name another host');
});

test('invitations a guest opened are listed in their account, and only there', async () => {
  const { party, adminToken } = await createParty();
  const { key, id: inviteId } = await invite(party, adminToken, 'Meena');
  const meena = await signIn('meena@example.com'), other = await signIn();
  const list = async (token) => (await api('GET', '/api/me/invites', { token })).json.map((p) => p.id);
  assert.equal((await api('GET', '/api/me/invites')).status, 401);
  assert.deepEqual(await list(meena), [], 'nothing before the link is opened');

  await api('GET', `/api/parties/${party.id}`, { token: meena, key });
  const [line] = (await api('GET', '/api/me/invites', { token: meena })).json;
  assert.deepEqual(line, { id: party.id, title: 'Birthday Bash', hostName: 'Sam', place: 'Dinner', start: '2026-10-10T18:00:00.000Z', end: '2026-10-11T01:00:00.000Z', theme: 'confetti', joined: true, status: null });
  assert.deepEqual((await api('GET', '/api/me/parties', { token: adminToken })).json[0].rsvpSummary, { invited: 1, yes: 0, maybe: 0, no: 0, headcount: 0 });
  // Another device: only the account, with a guest's view.
  const there = (await api('GET', `/api/parties/${party.id}`, { token: meena })).json;
  assert.equal(there.me.name, 'Meena');
  assert.equal(there.invites, undefined);
  // Someone the link was forwarded to does not take it over, and the host's own party is not an invitation.
  await api('GET', `/api/parties/${party.id}`, { token: other, key });
  assert.deepEqual(await list(other), []);
  assert.equal((await api('GET', `/api/parties/${party.id}`, { token: other })).status, 403);
  await api('GET', `/api/parties/${party.id}`, { token: adminToken, key });
  assert.deepEqual(await list(adminToken), []);

  await api('DELETE', `/api/me/invites/${party.id}`, { token: meena });
  assert.deepEqual(await list(meena), []);
  await api('GET', `/api/parties/${party.id}`, { token: meena });
  assert.deepEqual(await list(meena), [party.id], 'opening it again brings it back');
  await api('DELETE', `/api/parties/${party.id}/invites/${inviteId}`, { token: adminToken });
  assert.deepEqual(await list(meena), [], 'a link that is switched off is gone');
});

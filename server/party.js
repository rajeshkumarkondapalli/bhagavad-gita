// The Party Buddy API: parties, invites, RSVPs, updates, photo links and Google sign-in.
import crypto from 'node:crypto';
import { buildCalendar } from './ics.js';
import { ConflictError } from './store.js';
import * as v from './validation.js';

const MAX_BODY = 100 * 1024;
const MAX_TRIES = 10; // when guests change the same party at the same moment
const MAX_STOPS = 20;
const MAX_INVITES = 500;
const MAX_REMEMBERED = 200; // invitations listed in a guest's account
const RSVP_STATUSES = ['yes', 'maybe', 'no'];
const PRIORITIES = ['normal', 'emergency'];
// Invitation card designs (rendered by the app).
const THEMES = ['confetti', 'elegant', 'garden', 'neon', 'sunset', 'baby'];
const OAUTH_STATE_TTL_SECONDS = 10 * 60;
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const newId = (bytes = 6) => crypto.randomBytes(bytes).toString('base64url');

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

// Only app routes like /new or /p/abc?k=… may be returned to after sign-in.
const safeReturn = (value) => (typeof value === 'string' && /^\/[\w\-/?=&.]*$/.test(value) && !value.startsWith('//') ? value : '/');

// Payload of a JWT. Only used on ID tokens received directly from Google's
// token endpoint over TLS, which Google says need no signature check.
function jwtPayload(token) {
  const part = String(token).split('.')[1];
  if (!part) throw new Error('malformed id_token');
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function parseStops(input) {
  if (!Array.isArray(input) || input.length === 0) {
    throw new v.ValidationError('at least one destination is required');
  }
  if (input.length > MAX_STOPS) {
    throw new v.ValidationError(`at most ${MAX_STOPS} destinations are allowed`);
  }
  const stops = input.map((s, i) => {
    const label = `destination ${i + 1}`;
    if (!s || typeof s !== 'object') throw new v.ValidationError(`${label} is invalid`);
    const start = v.date(s.start, `${label} start`);
    const end = v.date(s.end, `${label} end`);
    if (end <= start) throw new v.ValidationError(`${label} must end after it starts`);
    return {
      id: typeof s.id === 'string' && /^[\w-]{1,32}$/.test(s.id) ? s.id : newId(4),
      name: v.str(s.name, `${label} name`, { required: true, max: 120 }),
      address: v.str(s.address, `${label} address`, { max: 300 }),
      start,
      end,
      notes: v.str(s.notes, `${label} notes`, { max: 1000 }),
    };
  });
  return stops.sort((a, b) => a.start.localeCompare(b.start));
}

function parsePartyFields(body) {
  return {
    title: v.str(body.title, 'title', { required: true, max: 120 }),
    description: v.str(body.description, 'description', { max: 2000 }),
    hostName: v.str(body.hostName, 'hostName', { required: true, max: 80 }),
    dressCode: v.str(body.dressCode, 'dressCode', { max: 120 }),
    stops: parseStops(body.stops),
    // Left out when not sent, so edits keep the current design.
    ...(body.theme === undefined ? {} : { theme: v.oneOf(body.theme, 'theme', THEMES) }),
  };
}

// Parties are public (the link is a generic invitation) unless the organizer
// made them invite-only. `inviteOnly` replaced an older `openLink` flag; older
// parties have neither set and are treated as public.
const isPublic = (party) => party.inviteOnly !== true;

// Invites that still grant access (revoked links stop working immediately).
const activeInvites = (party) => party.invites.filter((i) => !i.revokedAt);

function rsvpSummary(party) {
  const summary = { invited: 0, yes: 0, maybe: 0, no: 0, headcount: 0 };
  for (const invite of activeInvites(party)) {
    summary.invited++;
    const r = invite.rsvp;
    if (!r) continue;
    summary[r.status]++;
    if (r.status === 'yes') summary.headcount += 1 + r.plusOnes;
  }
  return summary;
}

// What every invited guest sees: the party and head counts, never who else
// is invited or how they answered.
function partyView(party) {
  return {
    id: party.id,
    title: party.title,
    description: party.description,
    hostName: party.hostName,
    dressCode: party.dressCode,
    theme: party.theme || 'confetti',
    stops: party.stops,
    openLink: isPublic(party),
    createdAt: party.createdAt,
    updatedAt: party.updatedAt,
    rsvpSummary: rsvpSummary(party),
  };
}

// One line in a list of parties.
const listView = (party) => ({
  id: party.id,
  title: party.title,
  hostName: party.hostName,
  place: party.stops[0].name,
  start: party.stops[0].start,
  end: party.stops.map((s) => s.end).sort().at(-1),
  theme: party.theme || 'confetti',
});

function guestView(party, invite) {
  return {
    ...partyView(party),
    me: { id: invite.id, name: invite.name, rsvp: invite.rsvp || null },
    calendarToken: invite.key,
  };
}

function organizerView(party) {
  return {
    ...partyView(party),
    isOrganizer: true,
    calendarToken: party.calendarKey,
    invites: party.invites.map((i) => ({
      id: i.id,
      name: i.name,
      contact: i.contact,
      key: i.key,
      selfJoined: Boolean(i.selfJoined),
      createdAt: i.createdAt,
      openedAt: i.openedAt || null,
      revoked: Boolean(i.revokedAt),
      rsvp: i.rsvp || null,
    })),
  };
}

// All someone without a valid personal link learns about the party.
function lockedView(party) {
  return { id: party.id, title: party.title, hostName: party.hostName, joinable: isPublic(party) };
}

// Guests never see organizer-only activity (RSVPs, joins) or who acknowledged
// an emergency; they get counts instead.
function notificationFor(note, viewer) {
  const { acks, organizerMessage, organizerOnly, ...rest } = note;
  if (viewer.role === 'organizer') {
    const out = { ...rest, message: organizerMessage || note.message };
    return acks ? { ...out, ackCount: acks.length, acks } : out;
  }
  if (organizerOnly) return null;
  return acks ? { ...rest, ackCount: acks.length } : rest;
}

function photoFor(photo, viewer, party) {
  const { addedByInvite, ...rest } = photo;
  if (viewer.role === 'organizer') return rest;
  if (!addedByInvite) return { ...rest, addedBy: party.hostName };
  return { ...rest, addedBy: viewer.invite.id === addedByInvite ? 'You' : 'A guest' };
}

function createApp({ store, env = process.env, fetchImpl = globalThis.fetch, now = () => new Date() }) {
  // organizerOnly notes are hidden from guests; organizerMessage replaces the
  // message for the organizer (e.g. with a guest's name in it).
  function notify(party, { type, message, priority = 'normal', organizerOnly = false, organizerMessage }) {
    const note = { id: newId(4), type, priority, message, createdAt: now().toISOString() };
    if (organizerOnly) note.organizerOnly = true;
    if (organizerMessage) note.organizerMessage = organizerMessage;
    if (priority === 'emergency') note.acks = [];
    party.notifications.push(note);
    if (party.notifications.length > 200) party.notifications.shift();
    return note;
  }

  async function commit(party) {
    party.updatedAt = now().toISOString();
    await store.putParty(party);
  }

  async function loadParty(id) {
    const party = await store.getParty(id);
    if (!party) throw httpError(404, 'party not found');
    party.invites = party.invites || [];
    if (!party.calendarKey) party.calendarKey = newId(18);
    return party;
  }

  // ---- sessions -------------------------------------------------------------

  // Resolves the signed-in email from "Authorization: Bearer <token>", or null.
  async function sessionEmail(req) {
    if (req.sessionEmail !== undefined) return req.sessionEmail;
    const match = /^Bearer\s+([\w-]{20,})$/.exec(req.headers.authorization || '');
    const session = match ? await store.get(`session:${sha256(match[1])}`) : null;
    req.sessionEmail = session ? session.email : null;
    return req.sessionEmail;
  }

  async function requireSignIn(req) {
    const email = await sessionEmail(req);
    if (!email) throw httpError(401, 'please sign in with Google first');
    return email;
  }

  async function isOrganizer(req, party) {
    const email = await sessionEmail(req);
    return Boolean(email && party.organizerEmail === email);
  }

  async function requireOrganizer(req, party) {
    await requireSignIn(req);
    if (!(await isOrganizer(req, party))) throw httpError(403, 'only the organizer can do this');
  }

  // ---- Google Sign-In helpers ---------------------------------------------

  // The site's public address. APP_URL pins it (PUBLIC_URL is the older name;
  // Vercel won't mark PUBLIC_* variables as sensitive, which confused setup).
  const appUrl = (req) => (env.APP_URL || env.PUBLIC_URL || baseUrl(req)).replace(/\/$/, '');

  // Must exactly match an "Authorized redirect URI" on the Google OAuth client.
  const googleRedirectUri = (req) => `${appUrl(req)}/api/auth/callback/google`;

  // Back to the site; values ride in the #fragment so they never reach
  // server logs or other sites.
  function redirectToApp(req, values) {
    const params = new URLSearchParams(Object.entries(values).filter(([, v]) => v));
    return [302, null, { Location: `${appUrl(req)}/#/signed-in?${params}` }];
  }

  async function googleEmailForCode(req, code) {
    if (!code) throw new Error('missing code');
    const res = await fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: googleRedirectUri(req),
        grant_type: 'authorization_code',
      }).toString(),
    });
    const json = await res.json();
    if (!res.ok || !json.id_token) throw new Error(`token exchange failed: ${json.error || res.status}`);
    const claims = jwtPayload(json.id_token);
    const issuerOk = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
    if (!issuerOk || claims.aud !== env.GOOGLE_CLIENT_ID) throw new Error('id_token is not for this app');
    if (claims.exp * 1000 < now().getTime()) throw new Error('id_token expired');
    if (!claims.email || claims.email_verified !== true) throw new Error('Google account email is not verified');
    return String(claims.email).toLowerCase();
  }

  // ---- personal invite links ------------------------------------------------

  // Who is asking: the signed-in organizer, a guest holding a personal link
  // (X-Invite-Key header, or ?k= for calendar downloads), or nobody.
  async function viewerOf(req, party) {
    if (await isOrganizer(req, party)) return { role: 'organizer' };
    const key = req.headers['x-invite-key'] || new URL(req.url, 'http://x').searchParams.get('k');
    let invite = key ? activeInvites(party).find((i) => safeEqual(i.key, key)) : null;
    // A guest who RSVP'd while signed in with Google is recognized on any device.
    if (!invite) {
      const email = await sessionEmail(req);
      if (email) invite = activeInvites(party).find((i) => i.accountEmail === email) || null;
    }
    return invite ? { role: 'guest', invite } : null;
  }

  async function requireViewer(req, party) {
    const viewer = await viewerOf(req, party);
    if (!viewer) {
      const err = httpError(403, 'this party is invite-only – ask the host for your personal invite link');
      err.body = { party: lockedView(party) };
      throw err;
    }
    return viewer;
  }

  async function requireGuest(req, party) {
    const viewer = await requireViewer(req, party);
    if (viewer.role !== 'guest') throw new v.ValidationError('open your personal invite link to do this');
    return viewer.invite;
  }

  function addInvite(party, { name, contact = '', selfJoined = false, accountEmail }) {
    if (party.invites.length >= MAX_INVITES) throw new v.ValidationError('guest limit reached');
    const invite = { id: newId(4), key: newId(18), name, contact, createdAt: now().toISOString() };
    if (selfJoined) invite.selfJoined = true;
    if (accountEmail) invite.accountEmail = accountEmail;
    party.invites.push(invite);
    return invite;
  }

  // Parties a signed-in guest opened, so their account lists them on any device.
  async function remember(email, party) {
    const key = `guest:${email}`;
    if (!((await store.get(key)) || []).includes(party.id)) {
      await store.update(key, (ids) => [...(ids || []).filter((id) => id !== party.id), party.id].slice(-MAX_REMEMBERED));
    }
  }

  function baseUrl(req) {
    const proto = req.headers['x-forwarded-proto'] || 'http';
    return `${proto}://${req.headers.host || 'localhost'}`;
  }

  // ---- route handlers ----------------------------------------------------

  const routes = [
    // Google Sign-In, step 1: send the browser to Google's consent page.
    // ?return=<app route> is where to land afterwards (e.g. /new, /p/abc).
    ['GET', /^\/api\/auth\/google$/, async (req, _p, _b, url) => {
      const clientId = env.GOOGLE_CLIENT_ID;
      if (!clientId || !env.GOOGLE_CLIENT_SECRET) {
        return redirectToApp(req, { error: 'Google sign-in is not set up yet', return: safeReturn(url.searchParams.get('return')) });
      }
      const returnTo = safeReturn(url.searchParams.get('return'));
      const state = newId(24);
      await store.set(`oauth:${state}`, { returnTo }, { ttlSeconds: OAUTH_STATE_TTL_SECONDS });
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: googleRedirectUri(req),
        response_type: 'code',
        scope: 'openid email',
        state,
        prompt: 'select_account',
      });
      return [302, null, { Location: `https://accounts.google.com/o/oauth2/v2/auth?${params}` }];
    }],

    // Step 2: Google sends the browser back with a one-time code. Exchange it
    // (server to server, with our client secret) for the user's verified email,
    // start a 30-day session, and hand the token to the app in the URL fragment.
    ['GET', /^\/api\/auth\/callback\/google$/, async (req, _p, _b, url) => {
      const state = url.searchParams.get('state') || '';
      const saved = /^[\w-]{20,}$/.test(state) ? await store.get(`oauth:${state}`) : null;
      if (saved) await store.del(`oauth:${state}`);
      if (!saved) return redirectToApp(req, { error: 'sign-in expired – please try again' });
      if (url.searchParams.get('error')) return redirectToApp(req, { error: 'Google sign-in was cancelled', return: saved.returnTo });
      let email;
      try {
        email = await googleEmailForCode(req, url.searchParams.get('code') || '');
      } catch (err) {
        console.error('google sign-in failed', err.message);
        return redirectToApp(req, { error: 'Google sign-in failed – please try again', return: saved.returnTo });
      }
      const token = newId(32);
      await store.set(`session:${sha256(token)}`, { email, createdAt: now().toISOString() }, { ttlSeconds: SESSION_TTL_SECONDS });
      return redirectToApp(req, { token, email, return: saved.returnTo });
    }],

    ['POST', /^\/api\/auth\/logout$/, async (req) => {
      const match = /^Bearer\s+([\w-]{20,})$/.exec(req.headers.authorization || '');
      if (match) await store.del(`session:${sha256(match[1])}`);
      return [204, null];
    }],

    ['GET', /^\/api\/me$/, async (req) => [200, { email: await requireSignIn(req) }]],

    // Parties the signed-in email organizes, soonest first.
    ['GET', /^\/api\/me\/parties$/, async (req) => {
      const email = await requireSignIn(req);
      const ids = (await store.get(`organizer:${email}`)) || [];
      const parties = (await Promise.all(ids.map((id) => store.getParty(id)))).filter(Boolean);
      return [200, parties
        .map((p) => ({ ...listView(p), rsvpSummary: rsvpSummary(p) }))
        .sort((a, b) => a.start.localeCompare(b.start))];
    }],

    // Invitations the signed-in email opened. A link that was switched off is left out.
    ['GET', /^\/api\/me\/invites$/, async (req) => {
      const email = await requireSignIn(req);
      const ids = (await store.get(`guest:${email}`)) || [];
      const parties = (await Promise.all(ids.map((id) => store.getParty(id)))).filter(Boolean);
      return [200, parties
        .filter((p) => p.organizerEmail !== email && (isPublic(p) || activeInvites(p).some((i) => i.accountEmail === email)))
        .map((p) => {
          const invite = activeInvites(p).find((i) => i.accountEmail === email);
          return { ...listView(p), joined: Boolean(invite), status: invite?.rsvp?.status || null };
        })
        .sort((a, b) => a.start.localeCompare(b.start))];
    }],

    // Takes an invitation off that list. The invitation itself stays.
    ['DELETE', /^\/api\/me\/invites\/([\w-]+)$/, async (req, [id]) => {
      const email = await requireSignIn(req);
      await store.update(`guest:${email}`, (ids) => (ids || []).filter((x) => x !== id));
      return [204, null];
    }],

    ['POST', /^\/api\/parties$/, async (req, _p, body) => {
      const email = await requireSignIn(req);
      const fields = parsePartyFields(body);
      const ts = now().toISOString();
      const party = {
        id: newId(6),
        organizerEmail: email,
        calendarKey: newId(18),
        theme: 'confetti',
        ...fields,
        // Public by default: the party link works as a generic invitation URL.
        inviteOnly: body.openLink === false,
        invites: [],
        notifications: [],
        photoLinks: [],
        createdAt: ts,
        updatedAt: ts,
      };
      notify(party, { type: 'created', message: `${party.hostName} created "${party.title}"` });
      await store.putParty(party);
      await store.update(`organizer:${email}`, (ids) => [...(ids || []), party.id]);
      return [201, organizerView(party)];
    }],

    ['GET', /^\/api\/parties\/([\w-]+)$/, async (req, [id]) => {
      const party = await loadParty(id);
      const viewer = await viewerOf(req, party);
      // Public invitation: anyone with the link sees the invitation and head
      // counts (never other guests) and can RSVP by joining with their name.
      const email = await sessionEmail(req);
      if (!viewer && isPublic(party)) {
        if (email) await remember(email, party);
        return [200, { ...partyView(party), publicView: true }];
      }
      if (!viewer) await requireViewer(req, party);
      if (viewer.role === 'organizer') return [200, organizerView(party)];
      const { invite } = viewer;
      // A personal link belongs to the first account that opens it, which then needs no link on other devices.
      const claims = email && !invite.accountEmail && !activeInvites(party).some((i) => i.accountEmail === email);
      if (claims) invite.accountEmail = email;
      if (claims || !invite.openedAt) {
        invite.openedAt ||= now().toISOString();
        await store.putParty(party);
      }
      if (email && invite.accountEmail === email) await remember(email, party);
      return [200, guestView(party, viewer.invite)];
    }],

    ['PUT', /^\/api\/parties\/([\w-]+)$/, async (req, [id], body) => {
      const party = await loadParty(id);
      await requireOrganizer(req, party);
      const fields = parsePartyFields(body);
      const itineraryChanged = JSON.stringify(party.stops) !== JSON.stringify(fields.stops);
      const detailsChanged = Object.keys(fields).some((k) => JSON.stringify(party[k]) !== JSON.stringify(fields[k]));
      Object.assign(party, fields);
      if (typeof body.openLink === 'boolean') party.inviteOnly = !body.openLink;
      // Guests only hear about changes they can see (not e.g. the open-link switch).
      if (detailsChanged) {
        notify(party, {
          type: itineraryChanged ? 'itinerary' : 'update',
          message: itineraryChanged
            ? 'The itinerary has changed – check the updated destinations and timings.'
            : 'Party details were updated.',
        });
      }
      await commit(party);
      return [200, organizerView(party)];
    }],

    // Only the organizer (signed in as the email that created the party) can
    // delete it. Every personal link stops working immediately.
    ['DELETE', /^\/api\/parties\/([\w-]+)$/, async (req, [id]) => {
      const party = await loadParty(id);
      await requireOrganizer(req, party);
      await store.del(`party:${party.id}`);
      await store.update(`organizer:${party.organizerEmail}`, (ids) => (ids || []).filter((pid) => pid !== party.id));
      return [204, null];
    }],

    // Organizer adds a guest and gets their personal link key.
    ['POST', /^\/api\/parties\/([\w-]+)\/invites$/, async (req, [id], body) => {
      const party = await loadParty(id);
      await requireOrganizer(req, party);
      const invite = addInvite(party, {
        name: v.str(body.name, 'name', { required: true, max: 80 }),
        contact: v.str(body.contact, 'contact', { max: 200 }),
      });
      await commit(party);
      return [201, organizerView(party).invites.find((i) => i.id === invite.id)];
    }],

    // Revoking a link locks that guest out and drops their RSVP from the counts.
    ['DELETE', /^\/api\/parties\/([\w-]+)\/invites\/([\w-]+)$/, async (req, [id, inviteId]) => {
      const party = await loadParty(id);
      await requireOrganizer(req, party);
      const invite = party.invites.find((i) => i.id === inviteId);
      if (!invite) throw httpError(404, 'guest not found');
      invite.revokedAt = invite.revokedAt || now().toISOString();
      await commit(party);
      return [204, null];
    }],

    // With the open link switched on, anyone with the party link can join and
    // gets their own personal key.
    ['POST', /^\/api\/parties\/([\w-]+)\/join$/, async (req, [id], body) => {
      const party = await loadParty(id);
      if (!isPublic(party)) throw httpError(403, 'this party is invite-only – ask the host for your personal invite link');
      // Signed in with Google: one invite per account (joining again returns it).
      const email = await sessionEmail(req);
      const existing = email && activeInvites(party).find((i) => i.accountEmail === email);
      if (existing) return [200, { key: existing.key }];
      // Trying again after the answer did not get through must not add the same guest twice.
      const key = req.headers['x-invite-key'];
      const joined = key && activeInvites(party).find((i) => safeEqual(i.key, key));
      if (joined) return [200, { key: joined.key }];
      const name = v.str(body.name, 'name', { required: !email, max: 80 }) || (email ? email.split('@')[0] : '');
      const invite = addInvite(party, { name, selfJoined: true, contact: email || '', accountEmail: email || undefined });
      notify(party, { type: 'rsvp', organizerOnly: true, message: `${name} joined with the open link` });
      await commit(party);
      return [201, { key: invite.key }];
    }],

    ['POST', /^\/api\/parties\/([\w-]+)\/rsvps$/, async (req, [id], body) => {
      const party = await loadParty(id);
      const invite = await requireGuest(req, party);
      const email = v.str(body.email, 'email', { max: 200 }).toLowerCase();
      if (email && !EMAIL_RE.test(email)) throw new v.ValidationError('email is invalid');
      const status = v.oneOf(body.status, 'status', RSVP_STATUSES);
      const plusOnes = status === 'yes' ? v.int(body.plusOnes, 'plusOnes', { max: 10 }) : 0;
      const stopIds = new Set(party.stops.map((s) => s.id));
      const attendingStops = Array.isArray(body.attendingStops)
        ? body.attendingStops.filter((s) => stopIds.has(s))
        : [...stopIds];
      const message = v.str(body.message, 'message', { max: 500 });
      invite.rsvp = { status, plusOnes, attendingStops, message, email, updatedAt: now().toISOString() };
      const verb = { yes: 'is coming', maybe: 'might come', no: "can't make it" }[status];
      notify(party, {
        type: 'rsvp',
        organizerOnly: true,
        message: `${invite.name} ${verb}${plusOnes ? ` (+${plusOnes})` : ''}`,
      });
      await commit(party);
      return [200, { rsvp: invite.rsvp, rsvpSummary: rsvpSummary(party) }];
    }],

    // Newest first. Clients poll with ?since=<ISO timestamp> to fetch only
    // what's new (serverless hosts can't hold push connections open).
    ['GET', /^\/api\/parties\/([\w-]+)\/notifications$/, async (req, [id], _b, url) => {
      const party = await loadParty(id);
      const viewer = await requireViewer(req, party);
      const since = url.searchParams.get('since');
      const notes = since ? party.notifications.filter((n) => n.createdAt > since) : party.notifications;
      return [200, [...notes].reverse().map((n) => notificationFor(n, viewer)).filter(Boolean)];
    }],

    // Organizer broadcast to every guest. priority "emergency" is shown as a
    // blocking alert in the app and asks guests to acknowledge.
    ['POST', /^\/api\/parties\/([\w-]+)\/notifications$/, async (req, [id], body) => {
      const party = await loadParty(id);
      await requireOrganizer(req, party);
      const message = v.str(body.message, 'message', { required: true, max: 500 });
      const priority = body.priority === undefined ? 'normal' : v.oneOf(body.priority, 'priority', PRIORITIES);
      const note = notify(party, { type: 'announcement', priority, message });
      await commit(party);
      return [201, notificationFor(note, { role: 'organizer' })];
    }],

    // A guest confirms they have seen an emergency broadcast.
    ['POST', /^\/api\/parties\/([\w-]+)\/notifications\/([\w-]+)\/ack$/, async (req, [id, noteId]) => {
      const party = await loadParty(id);
      const invite = await requireGuest(req, party);
      const note = party.notifications.find((n) => n.id === noteId);
      if (!note) throw httpError(404, 'notification not found');
      if (note.priority !== 'emergency') throw new v.ValidationError('only emergency broadcasts can be acknowledged');
      const existing = note.acks.find((a) => a.inviteId === invite.id);
      if (existing) existing.at = now().toISOString();
      else note.acks.push({ inviteId: invite.id, name: invite.name, at: now().toISOString() });
      await commit(party);
      return [200, { ackCount: note.acks.length }];
    }],

    ['GET', /^\/api\/parties\/([\w-]+)\/photos$/, async (req, [id]) => {
      const party = await loadParty(id);
      const viewer = await requireViewer(req, party);
      return [200, party.photoLinks.map((p) => photoFor(p, viewer, party))];
    }],

    ['POST', /^\/api\/parties\/([\w-]+)\/photos$/, async (req, [id], body) => {
      const party = await loadParty(id);
      const viewer = await requireViewer(req, party);
      const stopId = v.str(body.stopId, 'stopId', { max: 32 });
      if (stopId && !party.stops.some((s) => s.id === stopId)) {
        throw new v.ValidationError('stopId does not match a destination');
      }
      if (party.photoLinks.length >= 500) throw new v.ValidationError('photo link limit reached');
      const guest = viewer.role === 'guest' ? viewer.invite : null;
      const link = {
        id: newId(4),
        title: v.str(body.title, 'title', { required: true, max: 120 }),
        url: v.httpUrl(body.url, 'url'),
        stopId: stopId || null,
        addedBy: guest ? guest.name : party.hostName,
        addedByInvite: guest ? guest.id : null,
        createdAt: now().toISOString(),
      };
      party.photoLinks.push(link);
      notify(party, {
        type: 'photos',
        message: `New photos shared: ${link.title}`,
        organizerMessage: `${link.addedBy} shared photos: ${link.title}`,
      });
      await commit(party);
      return [201, photoFor(link, viewer, party)];
    }],

    ['DELETE', /^\/api\/parties\/([\w-]+)\/photos\/([\w-]+)$/, async (req, [id, photoId]) => {
      const party = await loadParty(id);
      await requireOrganizer(req, party);
      const idx = party.photoLinks.findIndex((p) => p.id === photoId);
      if (idx === -1) throw httpError(404, 'photo link not found');
      party.photoLinks.splice(idx, 1);
      await commit(party);
      return [204, null];
    }],

    // Opened straight from the app (no headers), so the key rides in ?k=: a
    // guest's own invite key, or the organizer's calendar key.
    ['GET', /^\/api\/parties\/([\w-]+)\/calendar\.ics$/, async (req, [id], _b, url) => {
      const party = await loadParty(id);
      const key = url.searchParams.get('k') || '';
      const publicOk = !key && isPublic(party);
      const invite = safeEqual(key, party.calendarKey) || publicOk
        ? null
        : (await requireViewer(req, party)).invite;
      const partyUrl = `${baseUrl(req)}/#/p/${party.id}${invite ? `?k=${invite.key}` : ''}`;
      const filename = party.title.replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '') || 'party';
      return [200, buildCalendar(party, { partyUrl }), {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}.ics"`,
      }];
    }],
  ];

  // ---- plumbing ----------------------------------------------------------

  function readBody(req) {
    // Vercel's Node runtime has already parsed the body for us.
    if (req.body !== undefined) {
      if (typeof req.body === 'string') {
        try { return Promise.resolve(JSON.parse(req.body || '{}')); } catch {
          return Promise.reject(new v.ValidationError('body must be valid JSON'));
        }
      }
      return Promise.resolve(req.body && typeof req.body === 'object' ? req.body : {});
    }
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(httpError(413, 'request body too large'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          resolve(parsed && typeof parsed === 'object' ? parsed : {});
        } catch {
          reject(new v.ValidationError('body must be valid JSON'));
        }
      });
      req.on('error', reject);
    });
  }

  function send(res, status, payload, headers = {}) {
    if (payload === null) {
      res.writeHead(status, headers);
      return res.end();
    }
    const isText = typeof payload === 'string';
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    });
    res.end(isText ? payload : JSON.stringify(payload));
  }

  // A party is read, changed and saved whole. If someone else saved it in between, nothing was written, so do it all again.
  async function withRetries(action) {
    for (let i = 1; ; i++) {
      try { return await action(); } catch (err) {
        if (!(err instanceof ConflictError)) throw err;
        if (i === MAX_TRIES) throw httpError(503, 'the party is very busy – please try again');
        await new Promise((r) => { setTimeout(r, Math.random() * 40 * i); });
      }
    }
  }

  return async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const { pathname } = url;
    try {
      let pathMatched = false;
      for (const [method, pattern, handler] of routes) {
        const m = pathname.match(pattern);
        if (!m) continue;
        pathMatched = true;
        if (method !== req.method) continue;
        const body = ['POST', 'PUT'].includes(req.method) ? await readBody(req) : {};
        const [status, payload, headers] = await withRetries(() => handler(req, m.slice(1), body, url));
        return send(res, status, payload, headers);
      }
      throw httpError(pathMatched ? 405 : 404, pathMatched ? 'method not allowed' : 'not found');
    } catch (err) {
      const status = err.status || err.statusCode || 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) send(res, status, { error: status === 500 ? 'internal error' : err.message, ...(err.body || {}) });
    }
  };
}

export { createApp };

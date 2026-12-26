// Google sign-in, shared by every tab. The server does the exchange with Google (server/party.js)
// and sends the browser back to #/signed-in with a session token, which stays on this device.
import { $, esc, icon, store } from './util.js';

const PERSON = icon('<circle cx="12" cy="8" r="4"/><path d="M4 21c.6-4.500 3.800-7 8-7s7.400 2.500 8 7"/>');
const GOOGLE = '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#4285F4" d="M45 24.500c0-1.600-.1-2.800-.4-4H24v7.300h12.100c-.3 2-1.600 5-4.600 7l7 5.500C42.600 36.500 45 31 45 24.500z"/><path fill="#34A853" d="M24 46c5.900 0 10.900-2 14.500-5.300l-7-5.500c-1.900 1.300-4.400 2.200-7.500 2.200-5.800 0-10.700-3.800-12.400-9.100l-7.200 5.600C8 41 15.400 46 24 46z"/><path fill="#FBBC05" d="M11.600 28.300A13.600 13.600 0 0 1 11.600 19.700l-7.200-5.600a22 22 0 0 0 0 19.800z"/><path fill="#EA4335" d="M24 10.600c4.100 0 6.900 1.800 8.500 3.300l6.200-6C34.900 4.300 29.900 2 24 2 15.400 2 8 7 4.400 14.100l7.200 5.600C13.300 14.400 18.200 10.600 24 10.600z"/></svg>';

let session = store.get('session'); // { token, email }
export const token = () => session?.token;
export const email = () => session?.email || '';

/** What the party pages keep on this device: invitations, their keys, answered alerts, and the name and email last typed.
    Each account has its own, so the next person to use the browser does not see them. */
const own = (k) => (session ? `${k}:${email()}` : k);
export const mine = { get: (k) => store.get(own(k)), set: (k, v) => store.set(own(k), v) };
/** What was opened before signing in moves to the account. */
function adopt() {
  if (!session) return;
  for (const k of ['parties', 'inviteKeys', 'acked', 'myName', 'myEmail']) {
    const before = store.get(k), has = mine.get(k);
    if (!before) continue;
    if (k === 'parties') mine.set(k, [...(has || []).filter((p) => !before.some((b) => b.id === p.id)), ...before]);
    else if (k === 'acked') mine.set(k, [...(has || []), ...before]);
    else if (k === 'inviteKeys') mine.set(k, { ...has, ...before });
    else mine.set(k, has || before);
    store.set(k, null);
  }
}
adopt();
export function setSession(value) {
  session = value;
  store.set('session', value);
  adopt();
}
export const accountIcon = () => (session ? `<b>${esc(email()[0]?.toUpperCase() || '?')}</b>` : PERSON);

/** Whether a sign-in began on this device in the last few minutes. Anyone can send a link to #/signed-in, so others are ignored. */
export const signingIn = () => Date.now() - (store.get('signInAt') || 0) < 11 * 60000; // the server allows 10 minutes

/** The page to come back to. A party's address never carries the guest's key. */
const here = () => (location.hash.startsWith('#/') ? location.hash.slice(1).replace(/\?.*/, '') : `/${location.hash.slice(1)}`);
export function signIn(back = here()) {
  dispatchEvent(new Event('beforesignin')); // a half-written invitation is put aside
  store.set('signInAt', Date.now());
  location.assign(`/api/auth/google?return=${encodeURIComponent(back)}`);
}
export async function signOut() {
  const old = token();
  setSession(null);
  if (old) await fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${old}` } }).catch(() => { /* it expires by itself */ });
}

let back; // where the sign-in started, if not the page being shown
export function openAccount(tr, { reason = '', returnTo } = {}) {
  back = returnTo;
  $('account-title').textContent = tr('Account');
  $('account-done').textContent = tr('Done');
  $('account-body').innerHTML = session
    ? `<p class="who"><small>${tr('Signed in as')}</small><b>${esc(email())}</b></p><button class="btn" id="sign-out">${tr('Sign out')}</button>`
    : `<p>${reason || tr('Sign in to create and manage parties. The calendar works without an account.')}</p><button class="btn google" id="sign-in">${GOOGLE}${tr('Continue with Google')}</button>`;
  if (!$('account').open) $('account').showModal();
}
/** Wires up the sheet. `changed` runs after signing out, here or in another tab. */
export function startAccount(changed) {
  const box = $('account');
  box.addEventListener('click', async (e) => {
    const id = e.target === box ? 'account-done' : e.target.closest('button')?.id;
    if (id === 'sign-in') return signIn(back);
    if (id === 'sign-out') { await signOut(); box.close(); changed(); }
    if (id === 'account-done') box.close();
  });
  addEventListener('storage', (e) => {
    if (e.key !== 'session' && e.key !== null) return;
    const old = email();
    session = store.get('session');
    if (!old || old === email()) return;
    dispatchEvent(new Event('beforesignin')); // a half-written invitation waits for its own account
    box.close();
    changed();
  });
}

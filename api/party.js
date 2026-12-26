// Party Buddy and Google sign-in. vercel.json sends /api/auth, /api/me and /api/parties here,
// and req.url keeps the address that was asked for.
import { createApp } from '../server/party.js';
import { storeFromEnv } from '../server/store.js';

let app;

export default function handler(req, res) {
  try {
    app ??= createApp({ store: storeFromEnv() });
  } catch (err) {
    console.error('Party Buddy cannot start:', err.message);
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ error: 'Party Buddy is not set up yet' }));
  }
  return app(req, res);
}

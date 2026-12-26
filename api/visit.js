// Records one page visit in Neon. Write only: nothing here reads the visits back.
// The place is the approximate one Vercel works out from the network address. The address itself is not kept.
import { neon } from '@neondatabase/serverless';

const TABLE = `CREATE TABLE IF NOT EXISTS utsavday_visits (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  visited_at timestamptz NOT NULL DEFAULT now(),
  url text NOT NULL,
  city text,
  region text,
  country text,
  latitude double precision,
  longitude double precision
)`;
const INSERT = 'INSERT INTO utsavday_visits (url, city, region, country, latitude, longitude) VALUES ($1, $2, $3, $4, $5, $6)';
const MAX_URL = 2000;

const reply = (status) => new Response(null, { status });

function decode(text) {
  try { return decodeURIComponent(text); } catch { return text; }
}

// The page address, or null unless it is on the site that received the request.
function pageUrl(text, host) {
  if (text.length > MAX_URL || !URL.canParse(text)) return null;
  const url = new URL(text);
  if (url.hash.startsWith('#/')) url.hash = ''; // party addresses can hold a guest's key or a sign-in
  return /^https?:$/.test(url.protocol) && url.host === host ? url.href : null;
}

async function save(sql, values) {
  try {
    await sql.query(INSERT, values);
  } catch (err) {
    if (err.code !== '42P01') throw err; // 42P01: the table is not there yet
    // Two first visits at once can both try to create it. The loser's error does not matter if the insert then works.
    await sql.query(TABLE).catch((e) => console.warn('Could not create utsavday_visits', e.message));
    await sql.query(INSERT, values);
  }
}

export async function POST(request) {
  if (process.env.VERCEL_ENV === 'preview') return reply(204);
  const { headers } = request;
  const host = headers.get('host');
  const origin = headers.get('origin');
  if (!URL.canParse(origin) || new URL(origin).host !== host) return reply(403);
  const url = pageUrl(await request.text(), host);
  if (!url) return reply(400);
  if (!process.env.DATABASE_URL) {
    console.error('Visit not saved: DATABASE_URL is not set. Connect the Neon database to this Vercel project, then redeploy.');
    return reply(503);
  }
  const geo = (name) => headers.get(`x-vercel-ip-${name}`) || null;
  const city = geo('city');
  try {
    await save(neon(process.env.DATABASE_URL), [url, city && decode(city), geo('country-region'), geo('country'), geo('latitude'), geo('longitude')]);
  } catch (err) {
    console.error('Visit not saved', err);
    return reply(500);
  }
  return reply(204);
}

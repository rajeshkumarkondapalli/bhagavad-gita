// Where parties and sign-in sessions are kept: a small JSON key/value store with optional expiry.
// Keys: party:<id>, organizer:<email> (their party ids), session:<hash> and oauth:<state>.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { neon } from '@neondatabase/serverless';

class BaseStore {
  getParty(id) { return this.get(`party:${id}`); }
  async putParty(party) {
    await this.set(`party:${party.id}`, party);
    return party;
  }
}

/** For development and tests: in memory, and written to a JSON file if a path is given. */
export class FileStore extends BaseStore {
  constructor(filePath, { now = () => Date.now() } = {}) {
    super();
    this.filePath = filePath;
    this.now = now;
    this.keys = filePath && fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : {};
  }

  flush() {
    if (!this.filePath) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(`${this.filePath}.tmp`, JSON.stringify(this.keys, null, 2));
    fs.renameSync(`${this.filePath}.tmp`, this.filePath);
  }

  async get(key) {
    const entry = this.keys[key];
    if (!entry || (entry.expiresAt && entry.expiresAt <= this.now())) return null;
    return structuredClone(entry.value);
  }

  async set(key, value, { ttlSeconds } = {}) {
    this.keys[key] = { value: structuredClone(value), expiresAt: ttlSeconds ? this.now() + ttlSeconds * 1000 : null };
    this.flush();
  }

  async del(key) {
    delete this.keys[key];
    this.flush();
  }
}

// The value is text, not jsonb: jsonb reorders keys, and the API compares stops as JSON to spot itinerary changes.
const TABLE = `CREATE TABLE IF NOT EXISTS howdie_party_store (
  key text PRIMARY KEY,
  value text NOT NULL,
  expires_at timestamptz
)`;

/** The Neon database that already holds the visit history. It makes its table on first use. */
export class NeonStore extends BaseStore {
  constructor(url) {
    super();
    this.sql = neon(url);
  }

  async run(query, values) {
    try {
      return await this.sql.query(query, values);
    } catch (err) {
      if (err.code !== '42P01') throw err; // 42P01: the table is not there yet
      // Two first requests at once can both try to create it. The loser's error does not matter if the query then works.
      await this.sql.query(TABLE).catch((e) => console.warn('Could not create howdie_party_store', e.message));
      return this.sql.query(query, values);
    }
  }

  async get(key) {
    const [row] = await this.run('SELECT value FROM howdie_party_store WHERE key = $1 AND (expires_at IS NULL OR expires_at > now())', [key]);
    return row ? JSON.parse(row.value) : null;
  }

  async set(key, value, { ttlSeconds } = {}) {
    await this.run(`INSERT INTO howdie_party_store (key, value, expires_at) VALUES ($1, $2, now() + $3::int * interval '1 second')
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`, [key, JSON.stringify(value), ttlSeconds ?? null]);
    // Sign-ins are the only things that expire, so this is a good time to clear out old ones.
    if (ttlSeconds) await this.run('DELETE FROM howdie_party_store WHERE expires_at < now()', []);
  }

  async del(key) {
    await this.run('DELETE FROM howdie_party_store WHERE key = $1', [key]);
  }
}

/** Upstash Redis, which the separate party-buddy site uses. With its variables set, both sites share the same parties. */
export class RedisRestStore extends BaseStore {
  constructor({ url, token, fetchImpl = globalThis.fetch }) {
    super();
    Object.assign(this, { url: url.replace(/\/$/, ''), token, fetch: fetchImpl });
  }

  async command(args) {
    const { fetch } = this;
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    const json = await res.json();
    if (!res.ok || json.error) throw new Error(`redis: ${json.error || res.status}`);
    return json.result;
  }

  async get(key) {
    const raw = await this.command(['GET', key]);
    return raw ? JSON.parse(raw) : null;
  }

  async set(key, value, { ttlSeconds } = {}) {
    await this.command(['SET', key, JSON.stringify(value), ...(ttlSeconds ? ['EX', String(ttlSeconds)] : [])]);
  }

  async del(key) {
    await this.command(['DEL', key]);
  }
}

export function storeFromEnv(env = process.env) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return new RedisRestStore({ url, token });
  if (env.DATABASE_URL) return new NeonStore(env.DATABASE_URL);
  if (env.VERCEL) throw new Error('DATABASE_URL is not set. Connect the Neon database to this Vercel project, then redeploy.');
  return new FileStore(fileURLToPath(new URL('../.data/party.json', import.meta.url)));
}

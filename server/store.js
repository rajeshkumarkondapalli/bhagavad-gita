// Where parties and sign-in sessions are kept: a small JSON key/value store with optional expiry.
// Keys: party:<id>, organizer:<email> (their party ids), session:<hash> and oauth:<state>.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { neon } from '@neondatabase/serverless';

/** Someone else saved the same thing in between. Read it again and repeat the change. */
export class ConflictError extends Error {}

const SAVED = Symbol('saved'); // the stored text a party was read from

/** Stores give read(key), the stored text or null, and swap(key, old, next), which saves only if the text is still `old`. */
class BaseStore {
  async get(key) {
    const text = await this.read(key);
    return text === null ? null : JSON.parse(text);
  }

  async getParty(id) {
    const text = await this.read(`party:${id}`);
    return text === null ? null : Object.defineProperty(JSON.parse(text), SAVED, { value: text, writable: true });
  }

  /** Saves a party. One that was read before is only saved if nobody changed or deleted it since. */
  async putParty(party) {
    const key = `party:${party.id}`;
    if (party[SAVED] === undefined) await this.set(key, party);
    else {
      const text = JSON.stringify(party);
      if (!await this.swap(key, party[SAVED], text)) throw new ConflictError(`${key} was changed by another request`);
      party[SAVED] = text;
    }
    return party;
  }

  /** Changes a value that two requests may change at once. `change` gets the current value, or null. */
  async update(key, change) {
    for (let i = 0; i < 10; i++) {
      const text = await this.read(key);
      if (await this.swap(key, text, JSON.stringify(change(text === null ? null : JSON.parse(text))))) return;
    }
    throw new ConflictError(`${key} is being changed by too many requests`);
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

  async read(key) {
    const entry = this.keys[key];
    if (!entry || (entry.expiresAt && entry.expiresAt <= this.now())) return null;
    return JSON.stringify(entry.value);
  }

  async swap(key, old, next) {
    const entry = this.keys[key];
    if ((entry ? JSON.stringify(entry.value) : null) !== old) return false;
    this.keys[key] = { value: JSON.parse(next), expiresAt: null };
    this.flush();
    return true;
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
const TABLE = `CREATE TABLE IF NOT EXISTS utsavday_party_store (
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
      await this.sql.query(TABLE).catch((e) => console.warn('Could not create utsavday_party_store', e.message));
      return this.sql.query(query, values);
    }
  }

  async read(key) {
    const [row] = await this.run('SELECT value FROM utsavday_party_store WHERE key = $1 AND (expires_at IS NULL OR expires_at > now())', [key]);
    return row ? row.value : null;
  }

  async swap(key, old, next) {
    const rows = old === null
      ? await this.run('INSERT INTO utsavday_party_store (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING RETURNING key', [key, next])
      : await this.run('UPDATE utsavday_party_store SET value = $2 WHERE key = $1 AND value = $3 RETURNING key', [key, next, old]);
    return rows.length > 0;
  }

  async set(key, value, { ttlSeconds } = {}) {
    await this.run(`INSERT INTO utsavday_party_store (key, value, expires_at) VALUES ($1, $2, now() + $3::int * interval '1 second')
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`, [key, JSON.stringify(value), ttlSeconds ?? null]);
    // Sign-ins are the only things that expire, so this is a good time to clear out old ones.
    if (ttlSeconds) await this.run('DELETE FROM utsavday_party_store WHERE expires_at < now()', []);
  }

  async del(key) {
    await this.run('DELETE FROM utsavday_party_store WHERE key = $1', [key]);
  }
}

const SWAP = "if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('SET', KEYS[1], ARGV[2]) return 1 end return 0";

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

  read(key) { return this.command(['GET', key]); }

  async swap(key, old, next) {
    const done = old === null
      ? await this.command(['SET', key, next, 'NX'])
      : await this.command(['EVAL', SWAP, '1', key, old, next]);
    return Boolean(done);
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

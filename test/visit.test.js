import test from 'node:test';
import assert from 'node:assert/strict';
import { POST } from '../api/visit.js';

const place = { 'x-vercel-ip-city': 'S%C3%A3o%20Paulo', 'x-vercel-ip-country': 'BR', 'x-vercel-ip-country-region': 'SP', 'x-vercel-ip-latitude': '-23.5', 'x-vercel-ip-longitude': '-46.6' };
const visit = (url, headers = {}) => POST(new Request('https://www.utsavday.com/api/visit', { method: 'POST', body: url, headers: { host: 'www.utsavday.com', origin: 'https://www.utsavday.com', ...headers } }));

// Stands in for Neon's HTTP endpoint and notes each query.
function database(t, { table = true, down = false, stuck = false } = {}) {
  const queries = [];
  process.env.DATABASE_URL = 'postgresql://user:secret@ep-test.neon.tech/db';
  t.after(() => { delete process.env.DATABASE_URL; delete process.env.VERCEL_ENV; });
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    const { query, params } = JSON.parse(body);
    queries.push({ query, params });
    if (down) return Response.json({ message: 'unavailable', code: '57P03' }, { status: 400 });
    if (stuck && query.startsWith('ALTER')) return Response.json({ message: 'lock timeout', code: '55P03' }, { status: 400 });
    if (query.startsWith('CREATE')) table = true;
    else if (!table && !query.startsWith('ALTER')) return Response.json({ message: 'no such table', code: '42P01' }, { status: 400 });
    return Response.json({ fields: [], rows: [], rowCount: 1, command: 'INSERT', rowAsArray: false });
  });
  return queries;
}

test('a visit is saved with its address and place', async (t) => {
  const queries = database(t);
  assert.equal((await visit('https://www.utsavday.com/te/festivals/diwali/?a=1#x', place)).status, 204);
  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].params, ['https://www.utsavday.com/te/festivals/diwali/?a=1#x', 'São Paulo', 'SP', 'BR', '-23.5', '-46.6']);
});

test('the first visit creates the table, and an unknown place is left empty', async (t) => {
  const queries = database(t, { table: false });
  assert.equal((await visit('https://www.utsavday.com/')).status, 204);
  assert.deepEqual(queries.map((q) => q.query.split(' ')[0]), ['INSERT', 'ALTER', 'CREATE', 'INSERT']);
  assert.deepEqual(queries[3].params, ['https://www.utsavday.com/', null, null, null, null, null]);
});

test('visits under the earlier table name are kept, never hidden by a new empty table', async (t) => {
  const queries = database(t, { table: false, stuck: true });
  assert.equal((await visit('https://www.utsavday.com/')).status, 500);
  assert.deepEqual(queries.map((q) => q.query.split(' ')[0]), ['INSERT', 'ALTER']);
});

test('a party address is saved without the guest key or sign-in it may hold', async (t) => {
  const queries = database(t);
  await visit('https://www.utsavday.com/#/p/abc?k=secret');
  assert.equal(queries[0].params[0], 'https://www.utsavday.com/');
});

test('requests from elsewhere and previews are not saved', async (t) => {
  const queries = database(t);
  assert.equal((await visit('https://www.utsavday.com/', { origin: 'https://other.example' })).status, 403);
  assert.equal((await visit('https://other.example/')).status, 400);
  assert.equal((await visit('nonsense')).status, 400);
  assert.equal((await visit(`https://www.utsavday.com/${'a'.repeat(2000)}`)).status, 400);
  process.env.VERCEL_ENV = 'preview';
  assert.equal((await visit('https://www.utsavday.com/')).status, 204);
  assert.equal(queries.length, 0);
});

test('a database problem is reported in the status', async (t) => {
  database(t, { down: true });
  assert.equal((await visit('https://www.utsavday.com/')).status, 500);
  delete process.env.DATABASE_URL;
  assert.equal((await visit('https://www.utsavday.com/')).status, 503);
});

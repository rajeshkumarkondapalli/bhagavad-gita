// Runs the site on this computer: the pages, and the Party Buddy API with its data in .data/party.json.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import party from '../api/party.js';

const root = new URL('../', import.meta.url);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.xml': 'application/xml', '.txt': 'text/plain' };
const port = process.env.PORT || 8080;

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname === '/api/visit') return res.writeHead(204).end(); // visits are only recorded on Vercel
  if (pathname.startsWith('/api/')) return party(req, res);
  try {
    const path = decodeURIComponent(pathname).slice(1);
    if (/(^|[\\/])\./.test(path)) throw new Error('hidden file');
    const file = new URL(path === '' || path.endsWith('/') ? `${path}index.html` : path, root);
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file.pathname)] || 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));

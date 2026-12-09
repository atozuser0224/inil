#!/usr/bin/env node
/**
 * INIL Static Dev Server (Zero Dependencies)
 * Usage: node serve.mjs
 */
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5182);
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Cache-Control': 'no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    ...headers
  });
  res.end(body ?? '');
}

async function resolveTarget(urlPath) {
  let decoded = '/';
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return { error: 400 };
  }
  if (decoded.includes('\0')) return { error: 400 };

  const relative = decoded.replace(/^\/+/, '');
  const abs = path.resolve(ROOT, relative);
  if (abs !== ROOT && !abs.startsWith(ROOT + path.sep)) return { error: 403 };

  let target = abs;
  try {
    let info = await stat(target);
    if (info.isDirectory()) {
      target = path.join(target, 'index.html');
      info = await stat(target);
    }
    if (!info.isFile()) return { error: 404 };
    return { file: target, size: info.size, mtime: info.mtime };
  } catch {
    return { error: 404 };
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
    return;
  }

  let pathname = '/';
  try {
    pathname = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname;
  } catch {
    send(res, 400, 'Bad Request');
    return;
  }

  const target = await resolveTarget(pathname);
  if (target.error) {
    send(res, target.error, `${target.error} ${pathname}`, { 'Content-Type': 'text/html; charset=utf-8' });
    return;
  }

  const ext = path.extname(target.file).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const swHeaders = ext === '.js' && path.basename(target.file) === 'sw.js'
    ? { 'Service-Worker-Allowed': '/' }
    : {};

  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': target.size,
    'Cache-Control': 'no-store, max-age=0',
    'Last-Modified': target.mtime.toUTCString(),
    'X-Content-Type-Options': 'nosniff',
    ...swHeaders
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  createReadStream(target.file).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`INIL running at http://${HOST}:${PORT}/`);
});

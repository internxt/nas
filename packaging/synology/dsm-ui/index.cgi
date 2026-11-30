#!/var/packages/InternxtSync/target/app/bin/node
'use strict';

// DSM runs this as a CGI for /webman/3rdparty/InternxtSync/index.cgi/<path> and
// it forwards to the app, which only listens on localhost. The static UI is
// served to anyone, /api/ only to DSM administrators. authenticate.cgi needs
// the session's SynoToken besides the cookie, which the page gets from
// /webman/login.cgi and sends as X-SYNO-TOKEN.

const { execFileSync } = require('node:child_process');
const http = require('node:http');

const APP_PORT = 38765;
const AUTHENTICATE_CGI = '/usr/syno/synoman/webman/modules/authenticate.cgi';
// DSM's nginx swaps the body of these for its own error page, so they go out as 422 and the JSON survives.
const STATUSES_DSM_REPLACES = new Set([403, 404, 500, 502, 503]);

function respond(status, headers, body) {
  const head = Object.entries({ 'Cache-Control': 'no-store', ...headers })
    .map(([name, value]) => `${name}: ${value}\r\n`)
    .join('');
  process.stdout.write(`Status: ${STATUSES_DSM_REPLACES.has(status) ? 422 : status}\r\n${head}\r\n`);
  process.stdout.end(body);
}

function respondPage(status, message) {
  const html = `<!doctype html><meta charset="utf-8"><title>Internxt Sync</title><p style="font-family:sans-serif;margin:2rem">${message}</p>`;
  respond(status, { 'Content-Type': 'text/html; charset=utf-8' }, html);
}

function dsmUser() {
  try {
    return execFileSync(AUTHENTICATE_CGI, { env: process.env, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

function isAdmin(user) {
  try {
    return execFileSync('id', ['-Gn', user], { encoding: 'utf8' }).split(/\s+/).includes('administrators');
  } catch {
    return false;
  }
}

function respondApiError(status, code, message) {
  respond(status, { 'Content-Type': 'application/json' }, JSON.stringify({ error: { code, message } }));
}

// DSM doesn't close stdin after the body, so read exactly CONTENT_LENGTH bytes instead of waiting for EOF.
function readBody() {
  const length = Number(process.env.CONTENT_LENGTH || 0);
  if (!length) return Promise.resolve(Buffer.alloc(0));
  return new Promise((resolve, reject) => {
    const chunks = [];
    let received = 0;
    process.stdin.on('data', (chunk) => {
      chunks.push(chunk);
      received += chunk.length;
      if (received >= length) {
        process.stdin.pause();
        resolve(Buffer.concat(chunks).subarray(0, length));
      }
    });
    process.stdin.on('error', reject);
  });
}

async function main() {
  const pathInfo = process.env.PATH_INFO;
  // Without the trailing slash the page's relative URLs (api/state...) would resolve outside index.cgi.
  if (!pathInfo) return respond(302, { Location: 'index.cgi/' }, '');

  if (pathInfo.startsWith('/api/')) {
    const user = dsmUser();
    if (!user) return respondApiError(401, 'dsm-session-required', 'Inicia sesión en DSM para usar Internxt Sync.');
    if (!isAdmin(user)) {
      return respondApiError(403, 'dsm-admin-required', 'Solo los administradores del NAS pueden usar Internxt Sync.');
    }
  }

  const method = process.env.REQUEST_METHOD || 'GET';
  const body = method === 'GET' || method === 'HEAD' ? Buffer.alloc(0) : await readBody();
  const query = process.env.QUERY_STRING ? `?${process.env.QUERY_STRING}` : '';
  const headers = { 'Content-Length': body.length };
  if (process.env.CONTENT_TYPE) headers['Content-Type'] = process.env.CONTENT_TYPE;

  const request = http.request(
    { host: '127.0.0.1', port: APP_PORT, method, path: pathInfo + query, headers },
    (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const forwarded = {};
        if (response.headers['content-type']) forwarded['Content-Type'] = response.headers['content-type'];
        respond(response.statusCode, forwarded, Buffer.concat(chunks));
      });
    },
  );
  request.on('error', () => {
    const message = 'Internxt Sync no está en marcha. Inícialo desde el Centro de paquetes.';
    if (pathInfo.startsWith('/api/')) return respondApiError(502, 'app-not-running', message);
    respondPage(502, message);
  });
  request.end(body);
}

main();

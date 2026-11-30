import { DAILY_TICKS, VERSION, dailySpec, fromBase64, hawaiiDay, replay } from '../sim.mjs';

const encoder = new TextEncoder();
const TOKEN_LIMIT = 1600;
const BODY_LIMIT = 10 * 1024;
const EARLIEST = 89_000;
const EXPIRES = 5 * 60_000;
const guestFormat = /^[a-f0-9]{32}$/;
const nameFormat = /^[\p{L}\p{N} _.-]{1,18}$/u;
const alphabet = /^[A-Za-z0-9_-]+$/;

const rankQuery = `
  WITH personal_best AS (
    SELECT name, distance, racer, submitted_at, attempt,
           ROW_NUMBER() OVER (
             PARTITION BY racer ORDER BY distance DESC, submitted_at, attempt
           ) AS personal_position
    FROM scores WHERE day = ? AND version = ?
  )
  SELECT name, distance, racer, submitted_at, attempt,
         RANK() OVER (ORDER BY distance DESC) AS rank
  FROM personal_best WHERE personal_position = 1
`;

class PublicError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function fail(status, message) { throw new PublicError(status, message); }

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function unbase64url(s) { return fromBase64(s.replaceAll('-', '+').replaceAll('_', '/')); }

async function signingKey(env) {
  if (typeof env.SCORE_SECRET !== 'string' || env.SCORE_SECRET.length < 32) fail(503, 'Ranking is unavailable');
  return crypto.subtle.importKey('raw', encoder.encode(env.SCORE_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function fingerprint(key, text) {
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text))));
}

async function readBody(request) {
  const type = request.headers.get('content-type') ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(type)) fail(415, 'Expected JSON');
  if (Number(request.headers.get('content-length')) > BODY_LIMIT || !request.body) fail(413, 'Request body too large');
  const reader = request.body.getReader();
  let length = 0, text = '';
  const decoder = new TextDecoder();
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > BODY_LIMIT) {
        await reader.cancel();
        fail(413, 'Request body too large');
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally { reader.releaseLock(); }
  try {
    const parsed = JSON.parse(text + decoder.decode());
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch { /* Return the same error for an invalid document or type. */ }
  fail(400, 'Invalid request');
}

function cors(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map(value => value.trim());
  return { origin, allowed: Boolean(origin && allowed.includes(origin)) };
}

function respond(data, status, access, extras = {}) {
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'vary': 'Origin',
    ...extras,
  };
  if (access.allowed) headers['access-control-allow-origin'] = access.origin;
  return new Response(data === null ? null : JSON.stringify(data), { status, headers });
}

async function issue(request, env, body, now) {
  const { guest, name, version } = body;
  if (version !== VERSION) fail(409, 'Reload for the current race rules');
  if (typeof guest !== 'string' || !guestFormat.test(guest) || typeof name !== 'string' || !nameFormat.test(name)
    || !name.trim() || name !== name.trim()) fail(400, 'Enter a valid racer name');
  const key = await signingKey(env);
  const address = request.headers.get('CF-Connecting-IP') ?? 'local';
  const source = await fingerprint(key, 'source:' + address);
  const minute = Math.floor(now / 60000);
  const quota = await env.DB.prepare(`
    INSERT INTO attempt_limits (source, minute, hits) VALUES (?, ?, 1)
    ON CONFLICT (source, minute) DO UPDATE SET hits = hits + 1 WHERE hits < 24
    RETURNING hits
  `).bind(source, minute).first();
  if (!quota) fail(429, 'Too many attempts. Try again in a minute');

  const spec = dailySpec(hawaiiDay(now));
  const racer = await fingerprint(key, 'racer:' + guest);
  const attempt = { id: crypto.randomUUID(), started: now, day: spec.day, version: VERSION, racer, name };
  const payload = base64url(encoder.encode(JSON.stringify(attempt)));
  const signature = await fingerprint(key, payload);
  return { spec, token: payload + '.' + signature };
}

async function verifyAttempt(env, token, guest, now) {
  if (typeof token !== 'string' || token.length > TOKEN_LIMIT) fail(400, 'Invalid attempt');
  const parts = token.split('.');
  if (parts.length !== 2 || !parts.every(part => alphabet.test(part)) || parts[1].length !== 43) fail(400, 'Invalid attempt');
  const [payload, signature] = parts;
  const key = await signingKey(env);
  if (!await crypto.subtle.verify('HMAC', key, unbase64url(signature), encoder.encode(payload))) fail(400, 'Invalid attempt');
  const attempt = JSON.parse(new TextDecoder().decode(unbase64url(payload)));
  const racer = await fingerprint(key, 'racer:' + guest);
  if (attempt.racer !== racer) fail(403, 'Attempt belongs to another racer');
  if (attempt.version !== VERSION) fail(409, 'Reload for the current race rules');
  if (now - attempt.started < EARLIEST) fail(409, 'Run finished too soon');
  if (now - attempt.started > EXPIRES) fail(410, 'This run has expired');
  return attempt;
}

async function submit(env, body, now) {
  const { guest, token, inputs } = body;
  if (typeof guest !== 'string' || !guestFormat.test(guest)) fail(400, 'Invalid racer');
  if (typeof inputs !== 'string' || inputs.length !== DAILY_TICKS / 3 * 4 || !/^[A-Za-z0-9+/]+$/.test(inputs)) {
    fail(400, 'Expected a complete 90-second replay');
  }
  const attempt = await verifyAttempt(env, token, guest, now);
  const known = await env.DB.prepare('SELECT attempt FROM scores WHERE attempt = ?').bind(attempt.id).first();
  if (!known) {
    const bytes = fromBase64(inputs);
    if (bytes.length !== DAILY_TICKS || bytes.some(input => input > 63)) fail(400, 'Invalid replay controls');
    const run = replay(dailySpec(attempt.day), bytes);
    const distance = Math.floor(run.distance / 100) * 100;
    if (!run.over || distance === 0) fail(400, 'Complete a valid race before submitting');
    await env.DB.prepare(`
      INSERT INTO scores (attempt, day, version, racer, name, distance, submitted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (attempt) DO NOTHING
    `).bind(attempt.id, attempt.day, VERSION, attempt.racer, attempt.name, distance, now).run();
  }
  const row = await env.DB.prepare('SELECT distance, rank FROM (' + rankQuery + ') WHERE racer = ?')
    .bind(attempt.day, VERSION, attempt.racer).first();
  return { rank: row.rank, best: row.distance, day: attempt.day };
}

async function leaderboard(env, now) {
  const spec = dailySpec(hawaiiDay(now));
  const { results } = await env.DB.prepare(rankQuery + ' ORDER BY distance DESC, submitted_at, attempt LIMIT 25')
    .bind(spec.day, VERSION).all();
  return { spec, entries: results.map(({ rank, name, distance }) => ({ rank, name, distance })) };
}

export default {
  async fetch(request, env) {
    const access = cors(request, env);
    const url = new URL(request.url);
    if (!['/api/leaderboard', '/api/attempt', '/api/score'].includes(url.pathname)) {
      return respond({ error: 'Route not found' }, 404, access);
    }
    if (access.origin && !access.allowed) return respond({ error: 'Origin is not allowed' }, 403, access);
    if (request.method === 'OPTIONS') {
      return respond(null, 204, access, {
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'Content-Type',
        'access-control-max-age': '600',
      });
    }
    const now = Date.now();
    try {
      if (url.pathname === '/api/leaderboard' && request.method === 'GET') {
        return respond(await leaderboard(env, now), 200, access);
      }
      if (request.method !== 'POST' || url.pathname === '/api/leaderboard') fail(405, 'Method not allowed');
      const body = await readBody(request);
      const result = url.pathname === '/api/attempt' ? await issue(request, env, body, now) : await submit(env, body, now);
      return respond(result, 200, access);
    } catch (error) {
      if (error instanceof PublicError) return respond({ error: error.message }, error.status, access);
      console.error('Leaderboard request failed', error?.name);
      return respond({ error: 'Ranking is temporarily unavailable' }, 503, access);
    }
  },
  async scheduled(event, env, ctx) {
    const now = event.scheduledTime;
    ctx.waitUntil(env.DB.batch([
      env.DB.prepare('DELETE FROM attempt_limits WHERE minute < ?').bind(Math.floor(now / 60000) - 1440),
      env.DB.prepare('DELETE FROM scores WHERE day < ?').bind(hawaiiDay(now - 30 * 86400000)),
    ]));
  },
};

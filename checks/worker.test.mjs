import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import worker from '../server/worker.mjs';
import { CONTROLS, DAILY_TICKS, VERSION, replay, toBase64 } from '../sim.mjs';

function makeD1() {
  const database = new DatabaseSync(':memory:');
  database.exec(readFileSync(new URL('../server/migrations/0001_leaderboard.sql', import.meta.url), 'utf8'));
  return {
    prepare(sql) {
      const stmt = database.prepare(sql);
      return {
        bind(...parameters) {
          return {
            first: async () => stmt.get(...parameters),
            all: async () => ({ results: stmt.all(...parameters) }),
            run: async () => stmt.run(...parameters),
          };
        },
      };
    },
    close: () => database.close(),
  };
}

test('ranked API validates and persists replays, shares ties, and counts one result per guest', async t => {
  const start = Date.parse('2026-11-30T16:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const DB = makeD1();
  t.after(() => DB.close());
  const origin = 'https://racing.example';
  const env = { DB, ALLOWED_ORIGINS: origin, SCORE_SECRET: '0123456789abcdef'.repeat(4) };
  async function request(path, body, from = origin) {
    const response = await worker.fetch(new Request('https://api.example/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Origin: from, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    }), env);
    return { status: response.status, cors: response.headers.get('access-control-allow-origin'), data: await response.json() };
  }
  const guest = 'a'.repeat(32);
  const opponent = 'b'.repeat(32);
  assert.equal((await request('leaderboard', null, 'https://elsewhere.example')).status, 403);
  assert.equal((await request('attempt', { guest, name: '<bad>', version: VERSION })).status, 400);
  const attempt = (await request('attempt', { guest, name: 'Driver 1', version: VERSION })).data;
  const second = (await request('attempt', { guest: opponent, name: 'Driver 2', version: VERSION })).data;
  const followup = (await request('attempt', { guest, name: 'New Name', version: VERSION })).data;
  const actions = new Uint8Array(DAILY_TICKS).fill(CONTROLS.gas);
  const score = { guest, token: attempt.token, inputs: toBase64(actions) };
  assert.equal((await request('score', score)).status, 409);
  t.mock.timers.setTime(start + 93000);
  assert.equal((await request('score', { ...score, guest: opponent })).status, 403);
  assert.equal((await request('score', { ...score, inputs: toBase64(new Uint8Array(DAILY_TICKS).fill(255)) })).status, 400);
  const saved = await request('score', score);
  assert.equal(saved.status, 200);
  assert.equal(saved.cors, origin);
  assert.equal(saved.data.rank, 1);
  const expected = Math.floor(replay(attempt.spec, actions).distance / 100) * 100;
  assert.equal(saved.data.best, expected);
  assert.deepEqual(await request('score', score), saved);
  assert.equal((await request('score', { ...score, guest: opponent, token: second.token })).data.rank, 1);
  actions.fill(CONTROLS.brake);
  actions.fill(CONTROLS.gas, 0, 500);
  assert.equal((await request('score', { ...score, token: followup.token, inputs: toBase64(actions) })).data.best, expected);
  const { entries } = (await request('leaderboard')).data;
  assert.deepEqual(entries.toSorted((a, b) => a.name.localeCompare(b.name)), [
    { rank: 1, name: 'Driver 1', distance: expected }, { rank: 1, name: 'Driver 2', distance: expected },
  ]);
  t.mock.timers.setTime(start + 310000);
  assert.equal((await request('score', score)).status, 410);
});

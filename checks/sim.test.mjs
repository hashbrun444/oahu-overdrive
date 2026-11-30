import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHECKPOINT, CHUNK, CONTROLS, DAILY_TICKS, HZ, MAPS, MAX_SPEED, chunkAt, createRun, dailySpec,
  fromBase64, hawaiiDay, movingX, replay, roadAt, step, toBase64,
} from '../sim.mjs';

test('daily seed switches at midnight Hawaiʻi time and rotates all three courses', () => {
  assert.equal(hawaiiDay(Date.parse('2026-11-30T09:59:59Z')), '2026-11-29');
  assert.equal(hawaiiDay(Date.parse('2026-11-30T10:00:00Z')), '2026-11-30');
  const challenges = ['2026-11-28', '2026-11-29', '2026-11-30'].map(dailySpec);
  assert.equal(new Set(challenges.map(({ map }) => map)).size, 3);
  assert.deepEqual(challenges[2], dailySpec('2026-11-30'));
});

test('generated road seams and obstacle clearance hold across all courses and distant chunks', () => {
  for (const { id } of MAPS) {
    for (const seed of [0, 42, 0xffffffff]) {
      for (let index = 0; index < 300; index++) {
        const at = index * CHUNK;
        const [x0, y0] = roadAt(seed, id, at - 1);
        const [x1, y1] = roadAt(seed, id, at + 1);
        assert.ok(Math.abs(x0 - x1) < 2 && Math.abs(y0 - y1) < 2);
        const waves = Map.groupBy(chunkAt(seed, id, index).filter(o => o.kind !== 'pad'), o => o.z);
        for (const wave of waves.values()) {
          for (const tick of [0, 60, 120, 180]) {
            assert.ok([-355, 0, 355].some(x => wave.every(object => Math.abs(x - movingX(object, tick)) > 155)));
          }
        }
      }
      assert.equal(roadAt(seed, id, CHUNK * 50000).every(Number.isFinite), true);
    }
  }
});

test('the opening pad activates boost, held boost drains meter and barriers slow the car', () => {
  const spec = { map: 'kalani', seed: 42 };
  const run = createRun(spec, 'endless');
  while (run.distance < 3600) step(run, CONTROLS.gas);
  assert.equal(run.pads, 1);
  assert.ok(run.boostTicks > 0);
  assert.ok(run.speed > 68 && run.speed <= MAX_SPEED);
  const before = run.charge;
  run.boostTicks = 0;
  step(run, CONTROLS.gas | CONTROLS.boost);
  assert.equal(run.charge, before - 30);

  const collision = createRun(spec, 'endless');
  collision.x = -355;
  while (collision.distance < 6500 && collision.hits === 0) step(collision, CONTROLS.gas);
  assert.equal(collision.hits, 1);
  assert.ok(collision.speed < 50);
});

test('endless gates extend the timer and daily input replay ends on the same fixed tick', () => {
  const spec = dailySpec('2026-11-30');
  const run = createRun(spec, 'endless');
  run.distance = CHECKPOINT - 50;
  run.speed = 68;
  run.time = 10 * HZ;
  step(run, CONTROLS.gas);
  assert.equal(run.gate, 2 * CHECKPOINT);
  assert.equal(run.time, 21 * HZ - 1);
  const inputs = Uint8Array.from({ length: DAILY_TICKS }, (_, i) =>
    CONTROLS.gas | ((i % 180 < 15) ? CONTROLS.left | CONTROLS.drift : 0) | ((i % 180 > 160) ? CONTROLS.right : 0));
  const a = replay(spec, inputs);
  const b = replay(spec, fromBase64(toBase64(inputs)));
  assert.deepEqual(a, b);
  assert.ok(a.over && a.distance > 150000);
  assert.equal(a.tick, DAILY_TICKS);
});

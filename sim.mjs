export const VERSION = 1;
export const HZ = 60;
export const DAILY_TICKS = 90 * HZ;
export const CHUNK = 15000;
export const ROAD_EDGE = 590;
export const CHECKPOINT = 42000;
export const MAX_SPEED = 105;
export const CONTROLS = { gas: 1, brake: 2, left: 4, right: 8, drift: 16, boost: 32 };

export const MAPS = [
  { id: 'kalani', name: 'Kalani Coast', location: 'EAST HONOLULU, OʻAHU', detail: 'Coastal sweepers', color: '#e4fc69' },
  { id: 'lava', name: 'Lava Run', location: 'VOLCANIC BADLANDS', detail: 'Basalt cuts', color: '#ff8c61' },
  { id: 'neon', name: 'Neon Harbor', location: 'AFTER DARK', detail: 'Dockside slalom', color: '#8ce7ff' },
];

const opening = [[0, 0], [1500, 310], [1700, 750], [-900, 800], [-1900, 220], [900, -40], [2300, 280]];
const lanes = [-355, 0, 355];
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function hash(seed, salt) {
  let n = (seed ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
  n = Math.imul(n ^ (n >>> 16), 0x21f0aaad);
  n = Math.imul(n ^ (n >>> 15), 0x735a2d97);
  return (n ^ (n >>> 15)) >>> 0;
}

export function dailySpec(day) {
  const index = Math.floor(Date.parse(day + 'T00:00:00Z') / 86400000);
  const map = MAPS[((index % MAPS.length) + MAPS.length) % MAPS.length].id;
  return { day, map, seed: hash(0x4f616875, index), version: VERSION };
}

export function hawaiiDay(now = Date.now()) {
  return new Date(now - 10 * 3600000).toISOString().slice(0, 10);
}

function anchor(seed, map, index) {
  if (index < 0) return [0, 0];
  if (map === 'kalani' && index < opening.length) return opening[index];
  const r = hash(seed, index * 13 + 700);
  const widths = { kalani: 5800, lava: 6800, neon: 3900 };
  const heights = { kalani: 1080, lava: 1500, neon: 340 };
  return [(r % widths[map]) - Math.floor(widths[map] / 2), (r >>> 16) % heights[map]];
}

const average = (a, b) => (a + b) * 0.5;

export function roadAt(seed, map, distance) {
  const i = Math.floor(distance / CHUNK);
  const t = (distance - i * CHUNK) / CHUNK;
  const a = anchor(seed, map, i - 1);
  const b = anchor(seed, map, i);
  const c = anchor(seed, map, i + 1);
  const d = anchor(seed, map, i + 2);
  const t2 = t * t;
  const t3 = t2 * t;
  const interpolate = (j) => {
    const start = average(a[j], c[j]) - a[j];
    const end = average(b[j], d[j]) - b[j];
    return (2 * t3 - 3 * t2 + 1) * b[j] + (t3 - 2 * t2 + t) * start
      + (-2 * t3 + 3 * t2) * c[j] + (t3 - t2) * end;
  };
  return [interpolate(0), interpolate(1)];
}

export function chunkAt(seed, map, index) {
  if (index < 0) return [];
  const r = hash(seed, index * 11 + 101);
  const near = index * CHUNK;
  const first = index === 0 ? 0 : r % 3;
  const second = (r >>> 5) % 3;
  const pad = index === 0 ? 1 : (first + 1 + ((r >>> 9) % 2)) % 3;
  const objects = [
    { id: index * 8, kind: 'pad', z: near + 3550, x: lanes[pad], swing: 0 },
    { id: index * 8 + 1, kind: 'barrier', z: near + 6600, x: lanes[first], swing: 0 },
  ];
  if (index > 0) {
    const moving = index > 1 && (map === 'neon' || r % 4 === 0);
    const swing = moving ? 165 : 0;
    objects.push({ id: index * 8 + 2, kind: moving ? 'traffic' : 'barrier', z: near + 11800, x: lanes[second], swing });
    if (!moving && index > 3 && (map === 'lava' || r % 3 === 0)) {
      objects.push({ id: index * 8 + 3, kind: 'barrier', z: near + 11800, x: lanes[(second + 1) % 3], swing: 0 });
    }
  }
  return objects;
}

export function movingX(object, tick) {
  const phase = (tick + object.id * 23) % 240;
  const wave = 120 - Math.abs(phase - 120) * 2;
  return object.x + Math.trunc(object.swing * wave / 120);
}

export function createRun(spec, mode) {
  return {
    ...spec, mode, tick: 0, distance: 0, x: 0, vx: 0, speed: 24, charge: 20, boostTicks: 0,
    time: mode === 'daily' ? DAILY_TICKS : HZ * 28, gate: CHECKPOINT, hits: 0, pads: 0,
    lastObjects: new Set(), objects: [], objectChunk: -2, over: false, event: '', drifting: false,
  };
}

export function step(run, input) {
  if (run.over) return;
  const { gas, brake, left, right, drift, boost } = CONTROLS;
  const direction = Number(Boolean(input & right)) - Number(Boolean(input & left));
  run.event = '';
  run.tick++;
  run.time--;
  run.drifting = Boolean(input & drift) && Boolean(direction) && run.speed > 27;
  if (run.drifting) run.charge = Math.min(100, run.charge + (run.tick % 2 === 0 ? 1 : 0));
  if (input & boost && run.charge >= 30 && run.boostTicks === 0) {
    run.charge -= 30;
    run.boostTicks = 85;
    run.event = 'boost';
  }
  const activeBoost = run.boostTicks > 0;
  if (activeBoost) run.boostTicks--;
  const limit = activeBoost ? MAX_SPEED : 68;
  if (input & brake) run.speed -= 3;
  else if (activeBoost) run.speed = Math.min(run.speed + 3, limit);
  else if (run.speed > limit) run.speed -= 2;
  else if (input & gas) run.speed = Math.min(run.speed + ((run.tick % 3 === 0) ? 2 : 1), limit);
  else if (run.tick % 3 === 0) run.speed--;
  if (run.drifting && run.tick % 4 === 0 && !activeBoost) run.speed--;
  run.speed = clamp(run.speed, 0, MAX_SPEED);
  const target = direction * (run.drifting ? 23 : 18);
  if (run.speed > 0) {
    run.vx += Math.trunc((target - run.vx) / (run.drifting ? 5 : 4));
    if (direction === 0 && Math.abs(run.vx) <= 4) run.vx = 0;
    if (run.drifting && run.tick % 2 === 0) run.vx += direction;
    run.x += run.vx;
  }
  if (Math.abs(run.x) > ROAD_EDGE - 65) {
    run.x = clamp(run.x, 65 - ROAD_EDGE, ROAD_EDGE - 65);
    run.vx = 0;
    if (run.speed > 30) {
      run.speed = Math.max(18, run.speed - 15);
      run.event = 'scrape';
    }
  }
  run.distance += run.speed;
  const index = Math.floor(run.distance / CHUNK);
  if (index !== run.objectChunk) {
    run.objectChunk = index;
    run.objects = chunkAt(run.seed, run.map, index);
    run.lastObjects.clear();
  }
  for (const object of run.objects) {
    const isPad = object.kind === 'pad';
    if (Math.abs(run.distance - object.z) > (isPad ? 220 : 245) || run.lastObjects.has(object.id)) continue;
    if (Math.abs(run.x - movingX(object, run.tick)) > (isPad ? 135 : 155)) continue;
    run.lastObjects.add(object.id);
    if (isPad) {
      run.pads++;
      run.boostTicks = Math.max(run.boostTicks, 72);
      run.charge = Math.min(100, run.charge + 21);
      run.event = 'boost';
    } else {
      run.hits++;
      run.charge = Math.max(0, run.charge - 10);
      run.speed = Math.floor(run.speed * 0.45);
      run.boostTicks = 0;
      run.event = 'hit';
    }
  }
  if (run.distance >= run.gate) {
    run.gate += CHECKPOINT;
    if (run.mode === 'endless') {
      run.time = Math.min(34 * HZ, run.time + 11 * HZ);
      if (!run.event) run.event = 'checkpoint';
    }
  }
  if (run.time <= 0) run.over = true;
}

export function replay(spec, inputs, onFrame, mode = 'daily') {
  const run = createRun(spec, mode);
  for (const input of inputs) {
    if (run.over) break;
    step(run, input);
    onFrame?.(run);
  }
  return run;
}

export function toBase64(inputs) {
  return btoa(String.fromCharCode(...inputs));
}

export function fromBase64(encoded) {
  const binary = atob(encoded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

import '@fontsource/barlow-condensed/latin-800-italic.css';
import '@fontsource/barlow-condensed/latin-800.css';
import '@fontsource/barlow-condensed/latin-900-italic.css';
import '@fontsource-variable/space-grotesk';
import './style.css';
import {
  CONTROLS, DAILY_TICKS, HZ, MAPS, VERSION, createRun, dailySpec, fromBase64, hash,
  hawaiiDay, replay, step, toBase64,
} from './sim.mjs';
import { makeRenderer } from './render.mjs';

const $ = id => document.getElementById(id);
const metres = new Intl.NumberFormat('en-US');
const stage = $('stage');
const app = { mode: 'endless', map: 'kalani', phase: 'lobby', run: null, attempt: null, submission: null, retrying: false, epoch: 0 };
const keys = new Set();
const touch = new Map();
const keyCodes = {
  KeyW: 'gas', ArrowUp: 'gas', KeyS: 'brake', ArrowDown: 'brake',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  Space: 'drift', ShiftLeft: 'boost', ShiftRight: 'boost',
};
const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
const maps = Object.fromEntries(MAPS.map(map => [map.id, map]));
const apiBase = (import.meta.env.VITE_LEADERBOARD_API ?? '').trim().replace(/\/+$/, '');
const hasApi = Boolean(apiBase) || import.meta.env.DEV;

function load(key, fallback = '') {
  try { return localStorage.getItem('oahu-' + key) ?? fallback; }
  catch { return fallback; }
}

function save(key, value) {
  try { localStorage.setItem('oahu-' + key, value); }
  catch { /* Racing still works with storage disabled. */ }
}

function racerKey() {
  const saved = load('guest');
  if (/^[a-f0-9]{32}$/.test(saved)) return saved;
  const guest = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  save('guest', guest);
  return guest;
}

const guest = racerKey();
$('racer-name').value = load('name', 'Racer ' + guest.slice(-4).toUpperCase());

let engine, audio, audioOn = false, renderNeeded = true, feedbackUntil = 0, lastLeaderboardRequest = 0;

try { engine = makeRenderer($('game'), stage); }
catch {
  $('stage-overlay').hidden = false;
  $('webgl-error').hidden = false;
  $('start').disabled = true;
}
new ResizeObserver(() => { renderNeeded = true; }).observe(stage);
$('game').addEventListener('webglcontextlost', event => {
  event.preventDefault();
  returnToLobby();
  $('stage-overlay').hidden = false;
  $('webgl-error').hidden = false;
  $('start').disabled = true;
});
$('game').addEventListener('webglcontextrestored', () => {
  $('webgl-error').hidden = true;
  $('stage-overlay').hidden = true;
  $('start').disabled = false;
  renderNeeded = true;
});

function initializeAudio() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;
  if (!audio) {
    const ctx = new Audio();
    const motor = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    motor.type = 'triangle';
    filter.type = 'lowpass';
    filter.frequency.value = 150;
    gain.gain.value = 0;
    motor.connect(filter).connect(gain).connect(ctx.destination);
    motor.start();
    audio = { ctx, motor, filter, gain };
  }
  void audio.ctx.resume().catch(() => {});
}

function soundFrame() {
  if (!audio) return;
  const { ctx, motor, filter, gain } = audio;
  const speed = app.run?.speed ?? 0;
  const boost = app.run?.boostTicks ?? 0;
  motor.frequency.setTargetAtTime(30 + speed * 1.07, ctx.currentTime, 0.06);
  filter.frequency.setTargetAtTime(105 + speed * 4 + (boost ? 250 : 0), ctx.currentTime, 0.08);
  gain.gain.setTargetAtTime(audioOn && app.phase === 'running' ? 0.045 + speed / 2800 : 0, ctx.currentTime, 0.07);
}

function chirp(frequency, finish, seconds = 0.14) {
  if (!audioOn || !audio) return;
  const { ctx } = audio;
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = 'triangle';
  oscillator.frequency.setValueAtTime(frequency, ctx.currentTime);
  oscillator.frequency.exponentialRampToValueAtTime(finish, ctx.currentTime + seconds);
  gain.gain.setValueAtTime(0.075, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + seconds);
  oscillator.connect(gain).connect(ctx.destination);
  oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
  oscillator.start();
  oscillator.stop(ctx.currentTime + seconds);
}

$('sound').addEventListener('click', () => {
  audioOn = !audioOn;
  if (audioOn) initializeAudio();
  $('sound').setAttribute('aria-pressed', String(audioOn));
  $('sound-label').textContent = audioOn ? 'Sound on' : 'Sound off';
  soundFrame();
});

function makeTrack(map, selectable) {
  const root = document.createElement(selectable ? 'button' : 'div');
  if (selectable) {
    root.type = 'button';
    root.dataset.map = map.id;
    root.addEventListener('click', () => {
      if (app.phase !== 'lobby') return;
      app.map = map.id;
      updateLobby();
    });
  }
  root.className = 'track';
  const thumb = document.createElement('span');
  thumb.className = 'track-thumb ' + map.id;
  thumb.setAttribute('aria-hidden', 'true');
  const body = document.createElement('span');
  const title = document.createElement('strong');
  title.className = 'track-name';
  title.textContent = map.name;
  const subtitle = document.createElement('span');
  subtitle.className = 'track-detail';
  subtitle.textContent = map.detail;
  body.append(title, subtitle);
  const indicator = document.createElement('span');
  indicator.className = 'track-indicator';
  indicator.setAttribute('aria-hidden', 'true');
  indicator.textContent = selectable ? '›' : '◈';
  root.append(thumb, body, indicator);
  return root;
}

const modeButtons = [...document.querySelectorAll('[data-mode]')];
for (const map of MAPS) $('map-buttons').append(makeTrack(map, true));

function previewSpec() {
  return app.mode === 'daily' ? dailySpec(hawaiiDay()) : { map: app.map, seed: 0x6377616c, version: VERSION };
}

function showCourse(spec) {
  const map = maps[spec.map];
  $('course-location').textContent = map.location;
  $('preview-course').textContent = map.name;
  engine?.setCourse(spec);
  renderNeeded = true;
}

function updateLobby() {
  const daily = app.mode === 'daily';
  const spec = previewSpec();
  $('tracks').hidden = daily;
  $('daily-card').hidden = !daily;
  if (daily) {
    $('daily-day').textContent = spec.day + ' HST';
    $('daily-map').replaceChildren(makeTrack(maps[spec.map], false));
    $('daily-note').textContent = hasApi
      ? '90 seconds. Every racer gets the same road.'
      : '90 seconds. Daily practice is available offline.';
  }
  for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === app.mode));
  for (const button of $('map-buttons').children) {
    const selected = button.dataset.map === app.map;
    button.setAttribute('aria-pressed', String(selected));
    button.querySelector('.track-indicator').textContent = selected ? '◆' : '›';
  }
  $('start').firstElementChild.textContent = daily ? (hasApi ? 'Start daily race' : 'Start practice') : 'Start race';
  showCourse(spec);
}

for (const button of modeButtons) button.addEventListener('click', () => {
  if (app.phase !== 'lobby') return;
  app.mode = button.dataset.mode;
  updateLobby();
});

function clearControls() {
  keys.clear();
  for (const button of touch.values()) button.classList.remove('pressed');
  touch.clear();
}

function showOverlay(active) {
  for (const id of ['countdown', 'pause-panel', 'result']) $(id).hidden = id !== active;
  $('stage-overlay').hidden = !active;
}

function returnToLobby() {
  app.epoch++;
  app.phase = 'lobby';
  app.run = null;
  app.attempt = null;
  app.submission = null;
  app.ghost = null;
  clearControls();
  $('start').disabled = !engine;
  $('hud').hidden = true;
  $('preview-info').hidden = false;
  $('view-mode').textContent = 'COURSE PREVIEW';
  stage.classList.remove('is-boosting');
  document.body.classList.remove('in-race');
  showOverlay(null);
  updateLobby();
  soundFrame();
}

async function api(path, body, timeout = 6000) {
  if (!hasApi) throw new Error('Leaderboard offline');
  const response = await fetch(apiBase + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'Leaderboard unavailable');
  return data;
}

function ghostKey(spec) { return 'ghost-' + spec.version + '-' + spec.day; }

function getGhost(spec) {
  const encoded = load(ghostKey(spec));
  if (!encoded) return null;
  try {
    const inputs = fromBase64(encoded);
    const frames = [];
    if (inputs.length !== DAILY_TICKS) return null;
    replay(spec, inputs, run => frames.push({ distance: run.distance, x: run.x }));
    return frames;
  } catch { return null; }
}

let countdownEnds = 0, accumulator = 0, lastFrame = 0;
const frameStep = 1000 / HZ;

async function begin() {
  if (!engine || app.phase === 'loading') return;
  const epoch = ++app.epoch;
  const daily = app.mode === 'daily';
  app.phase = 'loading';
  app.attempt = null;
  app.submission = null;
  app.retrying = false;
  $('start').disabled = true;
  let spec = previewSpec();
  if (audioOn) initializeAudio();
  if (daily && hasApi) {
    $('start').firstElementChild.textContent = 'Connecting…';
    try {
      const name = $('racer-name').value.normalize('NFKC').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 18) || 'Racer';
      const attempt = await api('attempt', { guest, name, version: VERSION });
      if (epoch !== app.epoch) return;
      app.attempt = attempt;
      spec = attempt.spec;
      save('name', name);
    } catch {
      if (epoch !== app.epoch) return;
      $('daily-note').textContent = 'Leaderboard unavailable. This run is practice.';
    }
  }
  if (!daily) spec.seed = hash(crypto.getRandomValues(new Uint32Array(1))[0], Date.now());
  app.run = createRun(spec, app.mode);
  app.inputs = daily ? new Uint8Array(DAILY_TICKS) : null;
  app.ghost = daily ? getGhost(spec) : null;
  app.phase = 'countdown';
  showCourse(spec);
  clearControls();
  $('hud').hidden = false;
  $('touch').hidden = true;
  $('preview-info').hidden = true;
  $('view-mode').textContent = daily ? (app.attempt ? 'DAILY RANKED' : 'DAILY PRACTICE') : 'ENDLESS';
  $('feedback').textContent = '';
  feedbackUntil = 0;
  $('pace-label').textContent = daily ? 'GHOST PACE' : 'NEXT GATE';
  document.body.classList.add('in-race');
  stage.tabIndex = -1;
  stage.focus({ preventScroll: true });
  if (matchMedia('(max-width: 780px)').matches) window.scrollTo({ top: 0 });
  countdownEnds = performance.now() + 3000;
  $('countdown').textContent = '3';
  showOverlay('countdown');
  chirp(370, 370);
  updateHud();
}

function formatDistance(cm) {
  return metres.format(Math.floor(cm / 100)) + ' m';
}

function updateHud() {
  const run = app.run;
  const seconds = Math.ceil(run.time / HZ);
  $('distance').textContent = formatDistance(run.distance);
  $('time').textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  $('time').parentElement.classList.toggle('low', seconds <= 7);
  $('speed').textContent = String(Math.round(run.speed * 2.16));
  $('boost').value = run.charge;
  stage.classList.toggle('is-boosting', motion && run.boostTicks > 0);
  const ghost = app.ghost?.[run.tick - 1];
  if (run.mode === 'daily') {
    const delta = ghost ? Math.trunc((run.distance - ghost.distance) / 100) : 0;
    $('pace').textContent = ghost ? (delta > 0 ? '+' : '') + delta + ' m' : '—';
  } else $('pace').textContent = formatDistance(run.gate - run.distance);
  if (run.event && run.event !== 'scrape') {
    const message = { boost: 'BOOST!', hit: 'COLLISION', checkpoint: '+11 SECONDS' }[run.event];
    $('feedback').textContent = message;
    $('feedback').classList.toggle('bad', run.event === 'hit');
    feedbackUntil = run.tick + (run.event === 'hit' ? 32 : 47);
    if (run.event === 'boost') chirp(190, 780, 0.30);
    if (run.event === 'hit') chirp(122, 46, 0.22);
    if (run.event === 'checkpoint') chirp(450, 920, 0.23);
  } else if (run.tick >= feedbackUntil) $('feedback').textContent = '';
}

function currentInput() {
  let input = 0;
  for (const code of keys) input |= CONTROLS[keyCodes[code]];
  for (const button of touch.values()) input |= CONTROLS[button.dataset.drive];
  return input;
}

async function postScore() {
  if (!app.submission || app.retrying) return;
  const count = app.epoch;
  const submission = app.submission;
  app.retrying = true;
  $('retry-submit').hidden = true;
  $('result-detail').textContent = 'Verifying your run…';
  try {
    const result = await api('score', submission, 8500);
    if (count !== app.epoch) return;
    app.submission = null;
    const boardDay = result.day === hawaiiDay() ? 'today' : 'on ' + result.day;
    $('result-detail').textContent = 'Rank #' + result.rank + ' ' + boardDay + ' · ' + formatDistance(result.best) + ' ranked best';
  } catch (error) {
    if (count !== app.epoch) return;
    $('result-detail').textContent = 'Score submission: ' + error.message + '. Your personal best is saved on this device.';
    $('retry-submit').hidden = false;
  } finally {
    if (count === app.epoch) app.retrying = false;
  }
}

function finish() {
  app.phase = 'finished';
  clearControls();
  $('touch').hidden = true;
  $('result-distance').textContent = formatDistance(app.run.distance);
  $('result-board').hidden = app.run.mode !== 'daily';
  $('retry-submit').hidden = true;
  const daily = app.run.mode === 'daily';
  const encoded = daily ? toBase64(app.inputs) : '';
  const key = daily ? 'best-' + VERSION + '-' + app.run.day : 'best-endless-' + app.run.map;
  const previous = Number(load(key, '0')) || 0;
  const best = Math.max(previous, app.run.distance);
  if (app.run.distance >= previous) {
    save(key, String(best));
    if (daily) save(ghostKey(app.run), encoded);
  }
  $('result-kicker').textContent = app.run.distance > previous ? 'NEW PERSONAL BEST' : 'RUN COMPLETE';
  $('result-detail').textContent = daily && !app.attempt
    ? 'Practice run · ' + formatDistance(best) + ' personal best'
    : 'Personal best · ' + formatDistance(best);
  showOverlay('result');
  $('retry').focus({ preventScroll: true });
  soundFrame();
  chirp(400, 720, 0.4);
  if (daily && app.attempt) {
    app.submission = { guest, token: app.attempt.token, inputs: encoded };
    void postScore();
  }
}

function frame(now) {
  const elapsed = lastFrame ? Math.min(130, now - lastFrame) : 0;
  lastFrame = now;
  if (app.phase === 'countdown') {
    const seconds = Math.max(0, Math.ceil((countdownEnds - now) / 1000));
    if (seconds === 0) {
      app.phase = 'running';
      accumulator = 0;
      $('touch').hidden = false;
      showOverlay(null);
      chirp(560, 880, 0.16);
    } else if (String(seconds) !== $('countdown').textContent) {
      $('countdown').textContent = String(seconds);
      chirp(370, 370);
    }
  }
  if (app.phase === 'running') {
    accumulator += elapsed;
    while (accumulator >= frameStep && !app.run.over) {
      const input = currentInput();
      if (app.inputs) app.inputs[app.run.tick] = input;
      step(app.run, input);
      updateHud();
      accumulator -= frameStep;
    }
    renderNeeded = true;
    if (app.run.over) finish();
    soundFrame();
  }
  if (renderNeeded && engine) {
    engine.draw(app.run, app.ghost?.[app.run.tick - 1], motion);
    renderNeeded = false;
  }
  requestAnimationFrame(frame);
}

function togglePause() {
  if (app.phase === 'running') {
    app.phase = 'paused';
    clearControls();
    showOverlay('pause-panel');
    $('resume').focus({ preventScroll: true });
    soundFrame();
  } else if (app.phase === 'paused') {
    app.phase = 'running';
    stage.focus({ preventScroll: true });
    showOverlay(null);
    accumulator = 0;
  }
}

function openTemplate(title, content) {
  if (app.phase === 'running') togglePause();
  lastLeaderboardRequest++;
  $('modal-title').textContent = title;
  $('modal-content').replaceChildren($(content).content.cloneNode(true));
  if (!$('modal').open) $('modal').showModal();
}

function line(message) {
  const p = document.createElement('p');
  p.textContent = message;
  return p;
}

async function openLeaderboard() {
  if (app.phase === 'running') togglePause();
  const request = ++lastLeaderboardRequest;
  const content = $('modal-content');
  $('modal-title').textContent = 'Daily leaderboard';
  content.replaceChildren(line('Loading today’s standings…'));
  if (!$('modal').open) $('modal').showModal();
  $('nav-board').classList.add('active');
  $('nav-race').classList.remove('active');
  try {
    const result = await api('leaderboard');
    if (request !== lastLeaderboardRequest || !$('modal').open) return;
    const map = maps[result.spec.map];
    content.replaceChildren(line(map.name + ' · ' + result.spec.day + ' HST'));
    if (!result.entries.length) {
      content.append(line('No ranked runs yet. Set the first score to beat.'));
      return;
    }
    const table = document.createElement('table');
    const headings = table.createTHead().insertRow();
    for (const title of ['Rank', 'Driver', 'Distance']) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = title;
      headings.append(th);
    }
    const body = table.createTBody();
    for (const entry of result.entries) {
      const row = body.insertRow();
      for (const cell of [entry.rank, entry.name, formatDistance(entry.distance)]) row.insertCell().textContent = String(cell);
    }
    content.append(table);
    const foot = line('Daily standings reset at midnight Hawaiʻi time.');
    foot.className = 'board-foot';
    content.append(foot);
  } catch {
    if (request !== lastLeaderboardRequest || !$('modal').open) return;
    content.replaceChildren(line('The online leaderboard is offline. You can still race today’s course in practice.'));
  }
}

$('modal').addEventListener('close', () => {
  lastLeaderboardRequest++;
  $('nav-board').classList.remove('active');
  $('nav-race').classList.add('active');
});
$('start').addEventListener('click', () => { void begin(); });
$('retry').addEventListener('click', () => { void begin(); });
$('retry-submit').addEventListener('click', () => { void postScore(); });
$('pause').addEventListener('click', togglePause);
$('resume').addEventListener('click', togglePause);
$('quit').addEventListener('click', returnToLobby);
$('result-menu').addEventListener('click', returnToLobby);
$('home').addEventListener('click', returnToLobby);
$('nav-race').addEventListener('click', returnToLobby);
$('nav-board').addEventListener('click', () => { void openLeaderboard(); });
$('result-board').addEventListener('click', () => { void openLeaderboard(); });
$('credits').addEventListener('click', () => openTemplate('Map credits', 'credits-content'));
$('help').addEventListener('click', () => openTemplate('How to play', 'help-content'));

window.addEventListener('keydown', event => {
  if ($('modal').open || /^(INPUT|TEXTAREA)$/.test(event.target?.tagName)) return;
  if (event.code === 'Escape' && ['running', 'paused'].includes(app.phase)) {
    event.preventDefault();
    togglePause();
    return;
  }
  if (event.code === 'KeyR' && app.phase !== 'lobby' && !event.repeat) {
    event.preventDefault();
    void begin();
    return;
  }
  if (!keyCodes[event.code] || !['running', 'countdown'].includes(app.phase)) return;
  event.preventDefault();
  keys.add(event.code);
}, { passive: false });
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', clearControls);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && app.phase === 'running') togglePause();
});

for (const button of document.querySelectorAll('[data-drive]')) {
  button.addEventListener('pointerdown', event => {
    if (app.phase !== 'running') return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    touch.set(event.pointerId, button);
    button.classList.add('pressed');
  });
  function release(event) {
    touch.delete(event.pointerId);
    if (![...touch.values()].includes(button)) button.classList.remove('pressed');
  }
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(event, release);
}

updateLobby();
requestAnimationFrame(frame);

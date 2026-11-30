import * as T from 'three';
import {
  CHECKPOINT, CHUNK, ROAD_EDGE, chunkAt, hash, movingX, roadAt,
} from './sim.mjs';

const palettes = {
  kalani: { haze: '#eaa47e', sky: '#fce0ba', road: '#424653', edge: '#b77d64', ground: '#77794f', flank: '#525c42', water: '#387f87', wave: '#91bbb2', plant: '#536a46', leaf: '#243e35', rock: '#646251', paint: '#f3e3b6', sun: '#fff1b9' },
  lava: { haze: '#cc735f', sky: '#f5ba89', road: '#423c46', edge: '#ad594a', ground: '#633e43', flank: '#493546', water: '#602e44', wave: '#bc6859', plant: '#613c48', leaf: '#593a3c', rock: '#634151', paint: '#ffbc8a', sun: '#ffd278' },
  neon: { haze: '#5f5087', sky: '#9675a1', road: '#303442', edge: '#7077aa', ground: '#3a4257', flank: '#29334c', water: '#313654', wave: '#577899', plant: '#4c5071', leaf: '#64708c', rock: '#554f72', paint: '#a1ebfc', sun: '#f4a5ca' },
};

const box = new T.BoxGeometry(1, 1, 1);
const rock = new T.DodecahedronGeometry(1, 0);
const trunk = new T.CylinderGeometry(0.65, 1, 1, 6);
const leaf = new T.SphereGeometry(1, 6, 3);
const tire = new T.CylinderGeometry(1, 1, 1, 12);
const trackRing = new T.RingGeometry(0.73, 1, 40);
const field = new T.CircleGeometry(1, 36);
const tmp = new T.Object3D();
const matrixColor = new T.Color();
const material = (color, options = {}) => new T.MeshStandardMaterial({
  color, roughness: 0.85, flatShading: true, ...options,
});
const unlit = (color, options = {}) => new T.MeshBasicMaterial({ color, ...options });
const mix = (start, end, t) => start + (end - start) * t;

function mesh(parent, geometry, mat, position, size, rotation = [0, 0, 0]) {
  const m = new T.Mesh(geometry, mat);
  m.position.set(...position);
  m.scale.set(...size);
  m.rotation.set(...rotation);
  parent.add(m);
  return m;
}

function batch(parent, geometry, mat, placements) {
  if (!placements.length) return;
  const m = new T.InstancedMesh(geometry, mat, placements.length);
  placements.forEach(([x, y, z, sx, sy, sz, ry = 0, rz = 0, tint], i) => {
    tmp.position.set(x, y, z);
    tmp.rotation.set(0, ry, rz);
    tmp.scale.set(sx, sy, sz);
    tmp.updateMatrix();
    m.setMatrixAt(i, tmp.matrix);
    if (tint) m.setColorAt(i, matrixColor.set(tint));
  });
  parent.add(m);
}

function buildCar(color, player = false) {
  const g = new T.Group();
  const body = material(color, { roughness: 0.48, metalness: 0.18 });
  const black = material('#181d25');
  const rubber = material('#11151c');
  const glass = material('#303f4d', { metalness: 0.3, roughness: 0.22 });
  const white = material('#f9edcc');
  const red = unlit('#ff4949');
  const darkRed = material('#7f272e');
  mesh(g, box, body, [0, 0.48, 0.02], [2.22, 0.55, 4.02]);
  mesh(g, box, body, [0, 0.72, -1.18], [2.16, 0.20, 1.61], [-0.08, 0, 0]);
  mesh(g, box, body, [0, 0.72, 1.26], [2.15, 0.28, 1.48]);
  const cabin = new T.BufferGeometry();
  const points = new Float32Array([
    -.93,.75,-1.03, .93,.75,-1.03, .69,1.26,-.47, -.69,1.26,-.47,
    -.94,.75,1.02, .94,.75,1.02, .72,1.26,.55, -.72,1.26,.55,
  ]);
  cabin.setAttribute('position', new T.BufferAttribute(points, 3));
  cabin.setIndex([0,3,2,0,2,1, 4,5,6,4,6,7, 0,4,7,0,7,3, 1,2,6,1,6,5, 3,7,6,3,6,2]);
  cabin.computeVertexNormals();
  mesh(g, cabin, glass, [0, 0, 0], [1, 1, 1]);
  mesh(g, box, body, [0, 1.27, 0.05], [1.48, 0.1, 1.17]);
  mesh(g, box, black, [0, 0.47, 2.044], [2.13, 0.35, 0.12]);
  mesh(g, box, black, [0, 0.33, -2.02], [2.14, 0.22, 0.16]);
  mesh(g, box, body, [0, 0.28, 2.10], [2.18, 0.105, 0.20]);
  if (player) {
    mesh(g, box, black, [0, 1.08, 1.80], [2.29, 0.095, 0.35], [-0.10, 0, 0]);
    mesh(g, box, black, [0, 0.94, 1.79], [1.49, 0.28, 0.10]);
    mesh(g, box, white, [0, 0.47, 2.11], [0.42, 0.13, 0.021]);
    mesh(g, box, black, [0, 0.47, 2.125], [0.26, 0.025, 0.016]);
  }
  const brakeLights = [];
  for (const side of [-1, 1]) {
    mesh(g, box, white, [side * 0.77, 0.62, -2.031], [0.49, 0.14, 0.065]);
    mesh(g, box, red, [side * 0.73, 0.52, 2.114], [0.52, 0.09, 0.027]);
    brakeLights.push(mesh(g, box, darkRed, [side * 0.73, 0.638, 2.04], [0.54, 0.082, 0.09]));
    for (const z of [-1.25, 1.29]) {
      mesh(g, tire, rubber, [side * 1.04, 0.35, z], [0.37, 0.29, 0.37], [0, 0, Math.PI / 2]);
      mesh(g, tire, black, [side * 1.195, 0.35, z], [0.22, 0.025, 0.22], [0, 0, Math.PI / 2]);
    }
  }
  g.userData.brakeLights = brakeLights;
  g.userData.brake = unlit('#ff7a54');
  g.userData.dim = darkRed;
  return g;
}

function makeBarrier() {
  const group = new T.Group();
  const orange = material('#e9784e');
  const cream = material('#f5dfb5');
  mesh(group, box, material('#36323c'), [0, 0.13, 0], [2.02, 0.27, 0.99]);
  mesh(group, box, orange, [0, 0.50, 0], [1.9, 0.54, 0.66]);
  for (const x of [-0.59, 0, 0.59]) mesh(group, box, cream, [x, 0.52, 0.343], [0.19, 0.43, 0.025], [0, 0, -0.39]);
  mesh(group, box, unlit('#f6232b'), [0, 0.81, 0], [0.25, 0.13, 0.22]);
  return group;
}

function makePad() {
  const group = new T.Group();
  const green = unlit('#d4ff65');
  mesh(group, box, material('#384c31'), [0, 0.015, 0], [2.45, 0.035, 4.5]);
  for (const x of [-1.2, 1.2]) mesh(group, box, green, [x, 0.06, 0], [0.07, 0.04, 4.44]);
  for (const z of [-1.35, 0, 1.35]) {
    for (const side of [-1, 1]) mesh(group, box, green, [side * 0.36, 0.065, z], [0.13, 0.04, 1.12], [0, side * 0.82, 0]);
  }
  return group;
}

export function makeRenderer(canvas, stage) {
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
  renderer.setClearAlpha(0);
  renderer.outputColorSpace = T.SRGBColorSpace;
  const scene = new T.Scene();
  const ambient = new T.HemisphereLight('#ffeee4', '#686477', 2.12);
  const sun = new T.DirectionalLight('#ffdbb3', 2.05);
  sun.position.set(24, 14, -32);
  scene.add(ambient, sun);
  const camera = new T.PerspectiveCamera(58, 1, 0.15, 1100);
  const player = buildCar('#d2f449', true);
  const shadowMat = unlit('#0e1621', { transparent: true, opacity: 0.39, depthWrite: false });
  const shadow = mesh(scene, new T.CircleGeometry(1, 24), shadowMat, [0, 0, 0], [1.65, 2.65, 1], [-Math.PI / 2, 0, 0]);
  scene.add(player);
  const ghost = buildCar('#a3e9ff');
  ghost.traverse(item => {
    if (!item.isMesh) return;
    item.material = item.material.clone();
    item.material.transparent = true;
    item.material.opacity = 0.32;
    item.material.depthWrite = false;
  });
  ghost.visible = false;
  scene.add(ghost);
  const ring = new T.Group();
  const gateMat = unlit('#e6fc75');
  for (const side of [-1, 1]) {
    mesh(ring, box, gateMat, [side * 5.89, 2.4, 0], [0.16, 4.8, 0.17]);
    mesh(ring, box, gateMat, [side * 4.5, 4.8, 0], [2.8, 0.16, 0.17]);
    mesh(ring, box, material('#262d34'), [side * 5.89, 0.4, 0], [0.46, 0.8, 0.46]);
  }
  scene.add(ring);

  const world = new T.Group();
  const backdrop = new T.Group();
  scene.add(world, backdrop);
  const chunks = new Map();
  let course, p, mats, width = 0, height = 0, cameraX, cameraY, heading = 0;

  function remove(group) {
    group.traverse(object => {
      if (object.userData.dispose) object.geometry.dispose();
      if (object.isInstancedMesh) object.dispose();
    });
    group.removeFromParent();
  }

  function removeChunk({ group, objects }) {
    for (const { model } of objects) {
      model.traverse(object => {
        if (!object.isMesh) return;
        object.material.dispose();
        if (object.geometry !== box && object.geometry !== tire) object.geometry.dispose();
      });
      model.userData.brake?.dispose();
    }
    remove(group);
  }

  function setCourse(spec) {
    if (course?.map === spec.map && course?.seed === spec.seed) return;
    for (const chunk of chunks.values()) removeChunk(chunk);
    chunks.clear();
    for (const object of [...backdrop.children]) remove(object);
    for (const old of Object.values(mats ?? {})) old.dispose();
    course = spec;
    p = palettes[spec.map];
    cameraX = undefined;
    stage.dataset.theme = spec.map;
    scene.fog = new T.FogExp2(p.haze, spec.map === 'neon' ? 0.0037 : 0.00285);
    ambient.color.set(spec.map === 'neon' ? '#b3bae5' : '#ffebdc');
    ambient.intensity = spec.map === 'neon' ? 1.45 : 2.02;
    sun.color.set(p.sun);
    sun.intensity = spec.map === 'neon' ? 1.05 : 2.08;
    mats = {
      road: material(p.road), edge: material(p.edge), terrain: material('#ffffff', { vertexColors: true }),
      paint: unlit(p.paint), dark: material('#474e50'), plant: material(p.plant),
      leaf: material(p.leaf), props: material('#ffffff'), trim: material(p.rock),
      led: unlit(spec.map === 'neon' ? '#9bdbff' : spec.map === 'lava' ? '#fd745a' : '#ebdba8'),
      water: unlit(p.water), wave: unlit(p.wave, { transparent: true, opacity: 0.37, depthWrite: false }),
      track: material('#b88369'), field: material('#688454'), sand: material('#bca681'),
    };
    mesh(backdrop, box, mats.water, [22, -2.7, -290], [1800, 0.8, 1800]);
    const mountains = [];
    const far = [];
    for (let i = 0; i < 15; i++) {
      const r = hash(spec.seed, i + 892);
      const x = -280 + i * 34;
      const h = 17 + (r % 24) + Math.max(0, 38 - Math.abs(i - 4) * 8);
      if (i < 9 || spec.map !== 'kalani') {
        mountains.push([x, -4, -450 - (r % 47), 38 + (r % 20), h, 39, i * 0.31, 0.22, p.flank]);
        far.push([x - 38, 5, -590 + (r % 50), 53, h + 30, 30, i * 0.55, 0, p.ground]);
      }
    }
    batch(backdrop, rock, mats.props, far);
    batch(backdrop, rock, mats.props, mountains);
  }

  const point = z => roadAt(course.seed, course.map, z).map(v => v / 100);
  const coastEdge = z => z > 51000 ? 24 : 24 + Math.max(0, 1 - z / 51000) * 51;

  function roadStrip(parent, index, left, right, vertical, mat, tint) {
    const positions = [], indices = [], colors = [];
    const c = tint && new T.Color(tint);
    for (let i = 0; i <= 50; i++) {
      const d = index * CHUNK + i * CHUNK / 50;
      const [x, y] = point(d);
      const edgeLeft = typeof left === 'function' ? left(d) : left;
      const edgeRight = typeof right === 'function' ? right(d) : right;
      const sample = edge => y + vertical - Math.max(0, Math.abs(edge) - 9) * 0.012;
      positions.push(x + edgeLeft, sample(edgeLeft), -i * 3);
      positions.push(x + edgeRight, sample(edgeRight), -i * 3);
      if (c) {
        const brightness = 0.91 + (hash(course.seed, index * 100 + i) % 18) / 100;
        colors.push(c.r * brightness, c.g * brightness, c.b * brightness, c.r * brightness, c.g * brightness, c.b * brightness);
      }
      const v = i * 2;
      if (i < 50) indices.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    if (c) g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    const surface = mesh(parent, g, mat, [0, 0, 0], [1, 1, 1]);
    surface.userData.dispose = true;
  }

  function addScenery(group, index) {
    const posts = [], markings = [], edge = [], trunks = [], leaves = [], rocks = [], props = [], glow = [], waves = [];
    const base = index * CHUNK;
    const coast = course.map === 'kalani';
    const neon = course.map === 'neon';
    const special = coast && index === 0;
    for (let i = 0; i < 50; i++) {
      const d = i * 300;
      const [x, y] = point(base + d + 150);
      const [previous] = point(base + d);
      const [next] = point(base + d + 300);
      const turn = -Math.atan2(next - previous, 3);
      const z = -d / 100 - 1.5;
      if (i % 3 < 2) markings.push([x, y + 0.023, z, 0.12, 0.03, 3.02, turn]);
      for (const side of [-1, 1]) {
        edge.push([x + side * 5.46, y + 0.022, z, 0.145, 0.031, 3.03, turn]);
        if (i % 3 === 0) posts.push([x + side * 6.55, y + 0.43, z, 0.15, 0.93, 0.18]);
        if (i % 3 < 2 && side === 1) posts.push([x + 6.49, y + 0.67, z, 0.13, 0.16, 3.02, turn]);
      }
      if (i % 4 !== 0) continue;
      const r = hash(course.seed, index * 197 + i + 289);
      const side = i % 8 === 0 ? 1 : -1;
      const lateral = (9 + (r % 9)) * side;
      const wide = 1 + ((r >>> 11) % 6) * 0.11;
      if (coast) {
        if (!special || side > 0 || i > 20) {
          const h = 3.8 + (r % 34) * 0.075;
          trunks.push([x + lateral, y + h * 0.43, z, 0.24, h, 0.24, 0, side * 0.15]);
          const palmX = x + lateral - side * h * 0.075;
          for (let k = 0; k < 6; k++) {
            const a = k * Math.PI / 3 + i;
            leaves.push([palmX + Math.sin(a) * 0.80, y + h * 0.92, z + Math.cos(a) * 0.80, 0.41, 0.24, 1.45, a]);
          }
        }
        waves.push([x + coastEdge(base + d) + 15 + (r % 49), -2.285, z, 4 + r % 29, 0.009, 0.17]);
        if (side < 0 && i % 12 === 4 && !special) {
          const house = ['#cf9d7a', '#dbbca5', '#c48771'][r % 3];
          props.push([x - 24, y + 1.5, z, 7.1, 3.1, 6.6, 0, 0, house]);
          rocks.push([x - 24, y + 3.0, z, 4.4, 2.1, 4.4, 0.8, 0, '#855f55']);
        }
        if (side > 0 && base + d < 48000) {
          rocks.push([x + lateral + 12, y + .13, z - 4, 4.9, .65, 6.1, 0, 0, '#7e9455']);
          if (i % 3 === 0) rocks.push([x + lateral + 18, y + .2, z + 1, 5.8, .8, 4.7, 0.4, 0, '#949755']);
        }
      } else if (neon) {
        const container = ['#5b7b8b', '#b07176', '#74689a', '#ae8f6d'][r % 4];
        props.push([x + side * 13.3, y + 1.35, z, 3.1, 2.8, 10.6, 0, 0, container]);
        if (r % 3 === 0) props.push([x + side * 13.3, y + 4.11, z, 3.1, 2.72, 10.6, 0, 0, '#6b718f']);
        if (i % 8 === 4) {
          posts.push([x + side * 7.8, y + 2.35, z, 0.14, 4.75, 0.14]);
          glow.push([x + side * 7.3, y + 4.66, z, 1.25, 0.14, 0.25]);
        }
      } else {
        for (let j = 0; j < 3; j++) {
          rocks.push([x + lateral + side * j * 5, y + wide * 0.4, z - j * 3, 2.1 * wide, (1.5 + j * 1.15) * wide, 2.4 * wide, i + j, 0.2, p.rock]);
        }
        if (i % 8 === 4) glow.push([x + lateral, y - 0.08, z, 0.19, 0.07, 4]);
      }
    }
    if (special) {
      mesh(group, trackRing, mats.track, [-20, 0.18, -43], [9, 15, 1], [-Math.PI / 2, 0, -0.12]);
      mesh(group, field, mats.field, [-20, 0.176, -43], [7.5, 12, 1], [-Math.PI / 2, 0, -0.12]);
      props.push([-11, 0.27, -40, 1.0, 0.42, 6, 0.12, 0, '#cfc2a1']);
      for (let i = 0; i < 5; i++) {
        const x = -28 - i * 4;
        const z = -62 - i * 10;
        const [, y] = point(-z * 100);
        props.push([x, y + 1.0 + i * 0.43, z, 14, 2.4, 5.6, 0.16, 0, '#d2bb96']);
        props.push([x, y + 2.36 + i * 0.43, z, 14.6, 0.32, 6.2, 0.16, 0, '#8b7768']);
      }
    }
    batch(group, box, mats.paint, markings);
    batch(group, box, mats.paint, edge);
    batch(group, box, mats.dark, posts);
    batch(group, trunk, mats.plant, trunks);
    batch(group, leaf, mats.leaf, leaves);
    batch(group, rock, mats.props, rocks);
    batch(group, box, mats.props, props);
    batch(group, box, mats.led, glow);
    batch(group, box, mats.wave, waves);
  }

  function addChunk(index) {
    const group = new T.Group();
    const shoulder = ROAD_EDGE / 100;
    roadStrip(group, index, -shoulder, shoulder, 0, mats.road);
    roadStrip(group, index, -7.15, -shoulder, -0.035, mats.edge);
    roadStrip(group, index, shoulder, 7.15, -0.035, mats.edge);
    roadStrip(group, index, -150, -7.15, -0.14, mats.terrain, p.ground);
    const coastal = course.map === 'kalani';
    roadStrip(group, index, 7.15, coastal ? coastEdge : course.map === 'lava' ? 125 : 27, -0.22, mats.terrain, p.flank);
    if (coastal) roadStrip(group, index, coastEdge, z => coastEdge(z) + 4, -0.23, mats.sand);
    addScenery(group, index);
    const objects = chunkAt(course.seed, course.map, index).map(object => {
      const [x, y] = point(object.z);
      const [look] = point(object.z + 110);
      const model = object.kind === 'pad' ? makePad() : object.kind === 'traffic' ? buildCar('#72acc6') : makeBarrier();
      model.position.set(x + object.x / 100, y + 0.03, (index * CHUNK - object.z) / 100);
      model.rotation.y = -Math.atan2(look - x, 1.1);
      group.add(model);
      return { ...object, center: x, model };
    });
    world.add(group);
    chunks.set(index, { group, objects });
  }

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === width && h === height) return;
    width = w;
    height = h;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, w < 760 ? 1.4 : 1.65));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = w / h < 1.16 ? 66 : 58;
    camera.updateProjectionMatrix();
  }

  function draw(run, ghostFrame, motion = true) {
    if (!course) return;
    resize();
    const distance = run?.distance ?? 0;
    const tick = run?.tick ?? 0;
    const resetCamera = tick === 0 || cameraX === undefined;
    const lateral = (run?.x ?? 0) / 100;
    const vx = motion ? (run?.vx ?? 0) : 0;
    const boost = run?.boostTicks > 0;
    const current = Math.floor(distance / CHUNK);
    for (const [index, { group, objects }] of chunks) {
      if (index < current - 1 || index > current + 5) {
        removeChunk({ group, objects });
        chunks.delete(index);
      }
    }
    for (let i = current - 1; i <= current + 5; i++) {
      if (!chunks.has(i)) addChunk(i);
      const { group, objects } = chunks.get(i);
      group.position.z = (distance - i * CHUNK) / 100;
      for (const object of objects) {
        if (object.swing) object.model.position.x = object.center + movingX(object, tick) / 100;
        object.model.visible = !(object.kind === 'pad' && run?.lastObjects.has(object.id));
      }
    }
    const [roadX, roadY] = point(distance);
    const [nearX, nearY] = point(distance + 300);
    const [nextX, nextY] = point(distance + 3700);
    const [backX] = point(distance - 930);
    const turn = -Math.atan2(nearX - roadX, 3.0);
    player.position.set(roadX + lateral, roadY + 0.085, 0);
    heading = resetCamera ? turn : mix(heading, turn - vx * (run?.drifting ? 0.025 : 0.012), 0.17);
    player.rotation.set(Math.atan2(nearY - roadY, 3), heading, -vx * 0.0035);
    for (const light of player.userData.brakeLights) {
      light.material = run?.event === 'hit' || run?.event === 'scrape' ? player.userData.brake : player.userData.dim;
    }
    shadow.position.set(roadX + lateral, roadY + 0.04, 0.14);
    backdrop.position.x = roadX * 0.17;
    ring.visible = run?.mode === 'endless';
    if (ring.visible) {
      const nextGate = run.gate ?? CHECKPOINT;
      const [gx, gy] = point(nextGate);
      const [lx] = point(nextGate + 120);
      ring.position.set(gx, gy - 0.04, (distance - nextGate) / 100);
      ring.rotation.y = -Math.atan2(lx - gx, 1.20);
    }
    ghost.visible = Boolean(ghostFrame) && Math.abs(ghostFrame.distance - distance) < 14000;
    if (ghost.visible) {
      const [gx, gy] = point(ghostFrame.distance);
      ghost.position.set(gx + ghostFrame.x / 100, gy + 0.11, (distance - ghostFrame.distance) / 100);
    }
    const shake = motion && (run?.event === 'hit' || run?.event === 'scrape') ? ((tick % 2) * 2 - 1) * 0.14 : 0;
    const wantedX = backX + lateral * 0.70;
    const wantedY = roadY + 4.15;
    cameraX = resetCamera ? wantedX : mix(cameraX, wantedX, 0.14);
    cameraY = resetCamera ? wantedY : mix(cameraY, wantedY, 0.15);
    camera.position.set(cameraX + shake, cameraY, 9.4 + (boost && motion ? 0.44 : 0));
    camera.lookAt(mix(roadX, nextX, 0.57) + lateral * 0.42, mix(roadY, nextY, 0.72) + 1.05, -30);
    renderer.render(scene, camera);
  }

  return { setCourse, draw };
}

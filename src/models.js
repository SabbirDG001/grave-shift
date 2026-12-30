// Loads the Blender models (tools/build_models.py) and builds the hospital, zombies and pistol from them.
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import { mergeGeometries } from '../vendor/utils/BufferGeometryUtils.js';
import { COLS, ROWS, WALL, WINDOW, DOOR, LAMP } from './sim.js';

const rand = (a, b) => a + Math.random() * (b - a);
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
let models;

export async function loadModels(url) {
  models = (await new GLTFLoader().loadAsync(url)).scene;
  models.traverse((o) => { if (o.isMesh && o.material.name !== 'glow') lit(o.material); });
}
const model = (name) => models.getObjectByName(name);

// ---------- light ----------

// Lamps and windows light a plan of the building, worked out once at start: red holds steady lamps,
// green flickering ones, blue the moon, alpha the shade around furniture. Every material reads it.
const lightPlan = { value: null }, flicker = { value: 1 };
function lit(material) {
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { lightPlan, flicker });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPlace;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 place = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          place = instanceMatrix * place;
        #endif
        vPlace = (modelMatrix * place).xyz;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPlace;\nuniform sampler2D lightPlan;\nuniform float flicker;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        vec3 up = inverseTransformDirection(normal, viewMatrix);
        vec4 plan = texture2D(lightPlan, (vPlace.xz + up.xz * 0.22) / vec2(${COLS}.0, ${ROWS}.0) + 0.5);
        plan.rgb *= plan.rgb;
        vec3 glow = vec3(1.0, 0.9, 0.66) * (plan.r + plan.g * flicker) * (0.8 + 0.5 * up.y) + vec3(0.3, 0.5, 0.75) * plan.b + vec3(0.035, 0.045, 0.05);
        if (up.y > 0.9 && vPlace.y < 0.1) glow *= plan.a;
        reflectedLight.indirectDiffuse += glow * diffuseColor.rgb;`);
  };
  return material;
}

function planLight(cells, lamps, windows, props) {
  const RES = 4, w = COLS * RES, h = ROWS * RES, data = new Uint8Array(w * h * 4);
  const solid = (x, z) => { const k = cells[Math.floor(z + ROWS / 2) * COLS + Math.floor(x + COLS / 2)]; return k === WALL || k === WINDOW; };
  const sees = (x0, z0, x1, z1) => {
    const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.2);
    for (let i = 1; i < n; i++) if (solid(x0 + ((x1 - x0) * i) / n, z0 + ((z1 - z0) * i) / n)) return false;
    return true;
  };
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const x = (i + 0.5) / RES - COLS / 2, z = (j + 0.5) / RES - ROWS / 2, sum = [0, 0, 0];
    if (solid(x, z)) continue;
    for (const l of lamps) {
      const d2 = (x - l.x) ** 2 + (z - l.z) ** 2;
      if (!l.on || d2 > 100) continue;
      for (const s of [-0.5, 0, 0.5]) if (sees(x, z, l.x + s, l.z)) sum[l.flickers ? 1 : 0] += (0.36 * 4.8 / (d2 + 4.8)) * (1 - d2 / 100);
    }
    for (const o of windows) {
      const dx = x - o.x, dz = z - o.z, ahead = dx * o.nx + dz * o.nz, d2 = dx * dx + dz * dz;
      if (ahead > 0 && d2 < 49 && sees(x, z, o.x + o.nx * 0.1, o.z + o.nz * 0.1)) sum[2] += (0.8 * ahead / Math.sqrt(d2) / (1 + d2 * 0.25)) * (1 - d2 / 49);
    }
    let shade = 1;
    for (const p of props) shade *= THREE.MathUtils.smoothstep(Math.hypot(Math.max(Math.abs(x - p.x) - p.hx, 0), Math.max(Math.abs(z - p.z) - p.hz, 0)), -0.25, 0.45);
    const at = (j * w + i) * 4;
    for (let c = 0; c < 3; c++) data[at + c] = Math.sqrt(Math.min(sum[c], 1)) * 255;
    data[at + 3] = 255 * (0.3 + 0.7 * shade);
  }
  const t = new THREE.DataTexture(data, w, h);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  lightPlan.value = t;
}

// ---------- the hospital ----------

// In the order of `Prop.kind` in sim/lib.blood.
const PROPS = ['bed', 'gurney', 'wheelchair', 'drip', 'cabinet', 'files', 'desk', 'chair', 'bench', 'bath', 'sink', 'table', 'tv', 'shelf', 'lockers', 'column'];
const ASKEW = { gurney: 0.12, wheelchair: 0.5, drip: 3, chair: 0.35, tv: 0.2, bed: 0.04 };

export function buildWorld(scene, { cells, props }) {
  const dark = 0x070b0c;
  scene.background = new THREE.Color(dark);
  scene.fog = new THREE.FogExp2(dark, 0.045);

  // Everything fixed is merged by material and area, so it draws in a few calls and what is behind you is skipped.
  const batches = new Map(), o = new THREE.Object3D();
  const put = (name, x, z, turn = 0, material = model(name).material, y = 0) => {
    const area = `${material.uuid} ${Math.floor((x + COLS / 2) / 11)} ${Math.floor((z + ROWS / 2) / 12)}`;
    if (!batches.has(area)) batches.set(area, { material, geos: [] });
    o.position.set(x, y, z);
    o.rotation.y = turn;
    o.updateMatrix();
    batches.get(area).geos.push(model(name).geometry.clone().applyMatrix4(o.matrix));
  };
  const cell = (c, r) => cells[r * COLS + c] ?? WALL, solid = (k) => k === WALL || k === WINDOW;
  const glass = new THREE.MeshBasicMaterial({ color: 0x31485c }), bright = new THREE.MeshBasicMaterial({ color: 0xfff1cf });
  const shaky = bright.clone(), dead = lit(new THREE.MeshStandardMaterial({ color: 0x55574f }));
  const lamps = [], windows = [];

  for (let x = 2; x < COLS; x += 4) for (let z = 0; z < ROWS; z += 4) {
    put('floor', x - 2 - COLS / 2, z - ROWS / 2);
    put('ceiling', x - 2 - COLS / 2, z - ROWS / 2, 0, undefined, 3);
  }
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const kind = cell(c, r), x = c + 0.5 - COLS / 2, z = r + 0.5 - ROWS / 2;
    if (solid(kind)) continue;
    // A wall panel on each side that faces a wall. The panels follow a 4 m pattern.
    for (const [dx, dz, turn, panel] of [[0, -1, 0, c % 4], [0, 1, Math.PI, 3 - (c % 4)], [-1, 0, Math.PI / 2, 3 - (r % 4)], [1, 0, -Math.PI / 2, r % 4]]) {
      const next = cell(c + dx, r + dz), wx = x + dx / 2, wz = z + dz / 2;
      if (next === WALL) put(`wall${panel}`, wx, wz, turn);
      if (next !== WINDOW) continue;
      put('windowwall', wx, wz, turn);
      put('window', wx, wz, turn);
      put('pane', wx, wz, turn, glass);
      windows.push({ x: wx, z: wz, nx: -dx, nz: -dz });
      if (kind === 0 && (c + r) % 3 === 0) put('radiator', wx, wz, turn);
    }
    if (kind === LAMP) {
      const i = lamps.length, l = { x, z, on: i % 4 !== 2, flickers: i % 5 === 3 };
      lamps.push(l);
      put('lamp', x, z);
      put('tubes', x, z, 0, !l.on ? dead : l.flickers ? shaky : bright);
    }
    // Doorways are two squares wide; start from the first.
    if (kind === DOOR && cell(c - 1, r) !== DOOR && cell(c, r - 1) !== DOOR) {
      const along = cell(c + 1, r) === DOOR, turn = along ? 0 : Math.PI / 2, dx = x + (along ? 0.5 : 0), dz = z + (along ? 0 : 0.5);
      put('doorframe', dx, dz, turn);
      put('lintel', dx, dz, turn);
      // One leaf left, swung back against the wall.
      put('door', dx + (along ? -0.95 : 0.55), dz + (along ? 0.55 : 0.95), turn + Math.PI + 0.06);
    }
    if (kind === 0 && Math.random() < 0.05) put(Math.random() < 0.6 ? 'papers' : 'rubble', x, z, rand(0, 6));
  }
  for (const p of props) {
    const name = PROPS[p.kind];
    put(name, p.x, p.z, p.turn * Math.PI / 2 + rand(-1, 1) * (ASKEW[name] ?? 0));
  }
  for (const { material, geos } of batches.values()) scene.add(new THREE.Mesh(mergeGeometries(geos), material));
  planLight(cells, lamps, windows, props);

  return {
    /** Failing tubes: mostly on, with short bursts of stutter. */
    flicker(time) {
      const v = Math.sin(time * 0.9) + Math.sin(time * 2.3) > 0.7 ? (Math.sin(time * 47) * Math.sin(time * 31) > 0 ? 0.15 : 0.9) : 1;
      flicker.value = v;
      shaky.color.copy(bright.color).multiplyScalar(v);
    },
  };
}

// ---------- zombies ----------

const KINDS = ['walker', 'runner', 'brute'], LEAN = [0.12, 0.42, 0.2];
const eyes = new THREE.MeshBasicMaterial({ color: 0xffc94d });
const shadowGeo = new THREE.CircleGeometry(0.5, 20).rotateX(-Math.PI / 2);
const shadowMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3,
  vertexShader: 'varying vec2 p; void main() { p = position.xz * 2.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'varying vec2 p; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, 0.7 * smoothstep(1.0, 0.1, length(p))); }',
});

/** A zombie facing +Z with its feet at the origin. `poseZombie` moves its joints. */
export function makeZombie(kind) {
  const name = KINDS[kind], root = new THREE.Group(), body = model(name).clone(), at = (part) => body.getObjectByName(`${name}_${part}`);
  root.add(body);
  at('eyes').material = eyes;
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.position.y = 0.012;
  shadow.scale.setScalar(1.5);
  root.add(shadow);
  const pair = (a, b) => [0, 1].map((i) => ({ joint: at(a + i), knee: at(b + i) }));
  return { root, body, torso: at('torso'), head: at('head'), jaw: at('jaw'), arms: pair('arm', 'fore'), legs: pair('leg', 'shin'), lean: LEAN[kind], quirk: rand(-0.15, 0.15) };
}

/** `lunge` is 1 right after a bite and `flinch` 1 right after a bullet; both fade to 0. */
export function poseZombie(m, { stride, time, lunge, flinch, fall }) {
  const s = Math.sin(stride * 2.6), c = Math.cos(stride * 2.6);
  m.body.rotation.set(-fall * 1.5, 0, s * 0.05 * (1 - fall));
  m.body.position.y = Math.abs(c) * 0.04 * (1 - fall) + fall * 0.16;
  m.torso.rotation.set(m.lean + lunge * 0.45 - flinch * 0.55, s * 0.12, m.quirk);
  m.head.rotation.set(-m.lean * 0.8 - flinch * 0.4, 0, m.quirk * 2 + Math.sin(time * 1.7 + m.quirk * 40) * 0.12);
  m.jaw.rotation.x = 0.12 + Math.sin(time * 3 + m.quirk * 60) * 0.12 + lunge * 0.4;
  m.arms.forEach((a, i) => {
    const k = i ? 1 : -1;
    a.joint.rotation.set((-1.35 - i * 0.2 + s * k * 0.16 - lunge * 0.5) * (1 - fall * 0.6), 0, k * (0.08 + fall * 0.9));
    a.knee.rotation.x = -0.3 + c * k * 0.12;
  });
  m.legs.forEach((l, i) => {
    const w = (i ? s : -s) * (1 - fall);
    l.joint.rotation.x = w * 0.6;
    l.knee.rotation.x = Math.max(0, i ? -c : c) * 0.7 * (1 - fall);
  });
}

// ---------- pistol ----------

export function makeGun() {
  const root = model('gun'), flash = new THREE.Group();
  const fire = new THREE.MeshBasicMaterial({ color: 0xffd98a, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  for (const [length, x, z] of [[0.2, -Math.PI / 2, 0], [0.16, 0, 1.2], [0.12, 0, -1.9]]) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.035, length, 5), fire);
    cone.rotation.set(x, 0, z);
    flash.add(cone);
  }
  flash.position.set(0, 0.03, -0.3);
  flash.visible = false;
  root.add(flash);
  return { root, slide: model('gun_slide'), mag: model('gun_mag'), flash };
}

// ---------- gore ----------

export function makeGore(scene, count = 220, stains = 40) {
  const drops = new THREE.InstancedMesh(box(0.05, 0.05, 0.05), lit(new THREE.MeshStandardMaterial({ color: 0x8e1713 })), count);
  const pools = new THREE.InstancedMesh(new THREE.CircleGeometry(0.5, 9).rotateX(-Math.PI / 2), lit(new THREE.MeshStandardMaterial({ color: 0x4a0f0d, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2 })), stains);
  drops.frustumCulled = pools.frustumCulled = false;
  const o = new THREE.Object3D(), bits = Array.from({ length: count }, () => ({ life: 0, p: new THREE.Vector3(), v: new THREE.Vector3() }));
  let next = 0, nextPool = 0;
  const hide = (m, i) => { o.scale.setScalar(0); o.updateMatrix(); m.setMatrixAt(i, o.matrix); };
  const clear = () => {
    bits.forEach((b, i) => { b.life = 0; hide(drops, i); });
    for (let i = 0; i < stains; i++) hide(pools, i);
    drops.instanceMatrix.needsUpdate = pools.instanceMatrix.needsUpdate = true;
  };
  clear();
  scene.add(drops, pools);
  return {
    clear,
    burst(p, dir, n) {
      for (let i = 0; i < n; i++) {
        const b = bits[next = (next + 1) % count];
        b.life = rand(0.6, 1.2);
        b.p.copy(p);
        b.v.set(dir.x * 2 + rand(-2, 2), rand(0.5, 3.6), dir.z * 2 + rand(-2, 2));
      }
    },
    stain(x, z, s) {
      o.position.set(x, 0.015 + nextPool * 0.0004, z);
      o.rotation.set(0, rand(0, 6), 0);
      o.scale.set(s * rand(0.8, 1.3), 1, s * rand(0.8, 1.3));
      o.updateMatrix();
      pools.setMatrixAt(nextPool, o.matrix);
      pools.instanceMatrix.needsUpdate = true;
      nextPool = (nextPool + 1) % stains;
    },
    step(dt) {
      bits.forEach((b, i) => {
        if (b.life <= 0) return;
        b.life -= dt;
        b.v.y -= 11 * dt;
        b.p.addScaledVector(b.v, dt);
        if (b.p.y < 0.03) { b.p.y = 0.03; b.v.set(0, 0, 0); }
        o.position.copy(b.p);
        o.rotation.set(b.p.x * 9, b.p.y * 9, 0);
        o.scale.setScalar(b.life > 0 ? Math.min(1, b.life * 3) : 0);
        o.updateMatrix();
        drops.setMatrixAt(i, o.matrix);
      });
      drops.instanceMatrix.needsUpdate = true;
    },
  };
}

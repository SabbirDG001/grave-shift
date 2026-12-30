// Every model in the game, built from Three.js primitives.
import * as THREE from 'three';
import { ARENA, WALKER, RUNNER, BRUTE } from './sim.js';

const mat = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.95, flatShading: true, ...extra });
const rand = (a, b) => a + Math.random() * (b - a);

function part(parent, geo, material, x = 0, y = 0, z = 0, shadow = true) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = shadow;
  parent.add(m);
  return m;
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);

const white = mat(0xffffff, { vertexColors: true });

/** Merges meshes into one, with their colours baked into the vertices, to save draw calls. */
function merge(meshes, toLocal, shadow) {
  const pos = [], nor = [], col = [], v = new THREE.Vector3(), m = new THREE.Matrix4(), n = new THREE.Matrix3();
  for (const mesh of meshes) {
    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry, p = g.attributes.position, q = g.attributes.normal, c = mesh.material.color;
    m.multiplyMatrices(toLocal, mesh.matrixWorld);
    n.getNormalMatrix(m);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m); pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(q, i).applyMatrix3(n).normalize(); nor.push(v.x, v.y, v.z);
      col.push(c.r, c.g, c.b);
    }
  }
  const geo = new THREE.BufferGeometry();
  for (const [k, a] of [['position', pos], ['normal', nor], ['color', col]]) geo.setAttribute(k, new THREE.Float32BufferAttribute(a, 3));
  const out = new THREE.Mesh(geo, white);
  out.castShadow = out.receiveShadow = shadow;
  return out;
}

/** Merges the plain meshes that share a joint, so a jointed model draws once per joint. */
function bakeJoints(root, keep = []) {
  root.updateMatrixWorld(true);
  const groups = [];
  root.traverse((o) => o.isGroup && groups.push(o));
  for (const g of groups) {
    const parts = g.children.filter((c) => c.isMesh && c.material.isMeshStandardMaterial && !keep.includes(c));
    if (!parts.length) continue;
    const one = merge(parts, g.matrixWorld.clone().invert(), true);
    g.remove(...parts);
    g.add(one);
  }
}

// ---------- zombies ----------

const G = {
  hips: box(0.42, 0.2, 0.26), chest: new THREE.CylinderGeometry(0.3, 0.21, 0.6, 7),
  neck: new THREE.CylinderGeometry(0.08, 0.1, 0.14, 6), skull: new THREE.IcosahedronGeometry(0.22, 1),
  jaw: box(0.22, 0.09, 0.2), teeth: box(0.17, 0.035, 0.02), eye: new THREE.SphereGeometry(0.036, 6, 5),
  hair: new THREE.SphereGeometry(0.23, 7, 4, 0, Math.PI * 2, 0, 1.25), upper: new THREE.CylinderGeometry(0.075, 0.06, 0.34, 6),
  lower: new THREE.CylinderGeometry(0.058, 0.045, 0.32, 6), hand: box(0.09, 0.13, 0.05), sleeve: new THREE.CylinderGeometry(0.095, 0.1, 0.22, 6),
  thigh: new THREE.CylinderGeometry(0.1, 0.08, 0.42, 6), shin: new THREE.CylinderGeometry(0.08, 0.06, 0.4, 6), foot: box(0.13, 0.09, 0.27),
  rib: box(0.24, 0.03, 0.02), wound: box(0.27, 0.25, 0.03), tie: box(0.07, 0.34, 0.02),
};
const eyes = new THREE.MeshBasicMaterial({ color: 0xffc94d });
const flesh = mat(0x6d1f1c), bone = mat(0xd8d2b4), boots = mat(0x1d1a18);
const LOOKS = {
  [WALKER]: { skin: mat(0x8ba06f), top: mat(0x3e5568), legs: mat(0x3b332b), hair: mat(0x2a2320), tie: mat(0x7a2b2b), lean: 0.12, bulk: 1 },
  [RUNNER]: { skin: mat(0xb5b38a), top: mat(0x9a4a2c), legs: mat(0x29323b), hair: null, lean: 0.42, bulk: 0.86 },
  [BRUTE]: { skin: mat(0x6f8577), top: mat(0x4b3d55), legs: mat(0x262a24), hair: null, lean: 0.2, bulk: 1.35 },
};

/** A zombie facing +Z with its feet at the origin. `pose` moves its joints. */
export function makeZombie(kind) {
  const look = LOOKS[kind], root = new THREE.Group(), body = new THREE.Group();
  root.add(body);
  const torso = new THREE.Group();
  torso.position.y = 0.86;
  body.add(torso);
  part(torso, G.hips, look.legs);
  const chest = part(torso, G.chest, look.top, 0, 0.36);
  chest.scale.set(look.bulk, 1, look.bulk * 0.72);
  const front = 0.18 * look.bulk;
  part(torso, G.wound, flesh, 0.03, 0.26, front - 0.02).rotation.x = 0.1;
  for (let i = 0; i < 3; i++) part(torso, G.rib, bone, 0.03, 0.18 + i * 0.08, front + 0.005, false);
  if (look.tie) part(torso, G.tie, look.tie, -0.07, 0.42, front + 0.045, false).rotation.z = 0.14;
  part(torso, G.neck, look.skin, 0, 0.67);

  const head = new THREE.Group();
  head.position.y = 0.79;
  torso.add(head);
  part(head, G.skull, look.skin).scale.set(0.92, 1.05, 1);
  if (look.hair) part(head, G.hair, look.hair, 0, 0.03, -0.03);
  const jaw = part(head, G.jaw, look.skin, 0, -0.17, 0.06);
  jaw.rotation.x = 0.3;
  part(head, G.teeth, bone, 0, -0.105, 0.19, false);
  part(head, G.eye, eyes, -0.08, 0.02, 0.195, false);
  part(head, G.eye, eyes, 0.08, 0.03, 0.195, false);

  const limb = (parent, x, y, up, low, upMat, lowMat, len, end, endMat, endZ) => {
    const joint = new THREE.Group(), knee = new THREE.Group();
    joint.position.set(x, y, 0);
    parent.add(joint);
    part(joint, up, upMat, 0, -len / 2);
    knee.position.y = -len;
    joint.add(knee);
    part(knee, low, lowMat, 0, -len / 2 + 0.01);
    part(knee, end, endMat, 0, -len - 0.01, endZ);
    return { joint, knee };
  };
  const arms = [-1, 1].map((s) => {
    const a = limb(torso, s * 0.33 * look.bulk, 0.58, G.upper, G.lower, look.skin, look.skin, 0.32, G.hand, look.skin, 0);
    part(a.joint, G.sleeve, look.top, 0, -0.08);
    if (look.bulk > 1) a.joint.scale.set(1.6, 1.15, 1.6);
    return a;
  });
  const legs = [-1, 1].map((s) => limb(body, s * 0.13, 0.84, G.thigh, G.shin, look.legs, look.legs, 0.4, G.foot, boots, 0.06));
  bakeJoints(root, [jaw]);
  return { root, body, torso, head, jaw, arms, legs, lean: look.lean, quirk: rand(-0.15, 0.15) };
}

/** `lunge` is 1 right after a bite and `flinch` 1 right after a bullet; both fade to 0. */
export function poseZombie(m, { stride, time, lunge, flinch, fall }) {
  const s = Math.sin(stride * 2.6), c = Math.cos(stride * 2.6);
  m.body.rotation.set(-fall * 1.5, 0, s * 0.05 * (1 - fall));
  m.body.position.y = Math.abs(c) * 0.04 * (1 - fall) + fall * 0.16;
  m.torso.rotation.set(m.lean + lunge * 0.45 - flinch * 0.55, s * 0.12, m.quirk);
  m.head.rotation.set(-m.lean * 0.8 - flinch * 0.4, 0, m.quirk * 2 + Math.sin(time * 1.7 + m.quirk * 40) * 0.12);
  m.jaw.rotation.x = 0.3 + Math.sin(time * 3 + m.quirk * 60) * 0.12 + lunge * 0.4;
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
  const g = new THREE.Group(), steel = mat(0x4a5358, { metalness: 0.55, roughness: 0.42 }), dark = mat(0x22272a, { roughness: 0.7 });
  const grip = mat(0x5b3a25), skin = mat(0xb98a6a), cuff = mat(0x2f4a3f);
  const slide = part(g, box(0.052, 0.058, 0.3), steel, 0, 0.03, -0.05, false);
  for (let i = 0; i < 4; i++) part(slide, box(0.055, 0.04, 0.007), dark, 0, 0, 0.085 + i * 0.016, false);
  part(slide, box(0.01, 0.016, 0.014), dark, 0, 0.036, -0.135, false);
  part(slide, box(0.036, 0.016, 0.014), dark, 0, 0.036, 0.135, false);
  part(g, box(0.046, 0.034, 0.25), dark, 0, -0.012, -0.04, false);
  const barrel = part(g, new THREE.CylinderGeometry(0.014, 0.014, 0.05, 8), dark, 0, 0.03, -0.21, false);
  barrel.rotation.x = Math.PI / 2;
  part(g, box(0.044, 0.15, 0.066), grip, 0, -0.09, 0.07, false).rotation.x = 0.25;
  const guard = part(g, new THREE.TorusGeometry(0.026, 0.005, 5, 10), dark, 0, -0.045, 0.005, false);
  guard.rotation.y = Math.PI / 2;
  const mag = part(g, box(0.034, 0.13, 0.05), steel, 0, -0.1, 0.073, false);
  mag.rotation.x = 0.25;
  part(g, box(0.075, 0.1, 0.085), skin, 0.006, -0.095, 0.085, false).rotation.x = 0.25;
  for (let i = 0; i < 3; i++) part(g, box(0.07, 0.024, 0.03), skin, -0.006, -0.066 - i * 0.027, 0.032 + i * 0.006, false);
  const arm = part(g, new THREE.CylinderGeometry(0.062, 0.046, 0.42, 7), cuff, 0.012, -0.19, 0.29, false);
  arm.rotation.x = Math.PI - 1.15;

  const flash = new THREE.Group(), fire = new THREE.MeshBasicMaterial({ color: 0xffd98a, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  for (let i = 0; i < 3; i++) part(flash, new THREE.ConeGeometry(0.035, 0.2 - i * 0.04, 5), fire, 0, 0, 0, false).rotation.set(-Math.PI / 2, 0, 0);
  flash.children[1].rotation.set(0, 0, 1.2);
  flash.children[2].rotation.set(0, 0, -1.9);
  flash.position.set(0, 0.03, -0.3);
  flash.visible = false;
  g.add(flash);
  return { root: g, slide, mag, flash };
}

// ---------- the cemetery ----------

function instanced(scene, geo, material, places, shadow = true) {
  const m = new THREE.InstancedMesh(geo, material, places.length), o = new THREE.Object3D(), c = new THREE.Color();
  places.forEach((p, i) => {
    o.position.set(p.x, p.y ?? 0, p.z);
    o.rotation.set(p.rx ?? 0, p.ry ?? 0, p.rz ?? 0);
    o.scale.set(p.sx ?? p.s ?? 1, p.sy ?? p.s ?? 1, p.sz ?? p.s ?? 1);
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
    if (p.color) m.setColorAt(i, c.set(p.color).multiplyScalar(p.shade ?? 1));
  });
  m.castShadow = m.receiveShadow = shadow;
  m.frustumCulled = false;
  scene.add(m);
  return m;
}

function makeTree(h, r) {
  const g = new THREE.Group(), bark = mat(0x3a332d);
  const grow = (parent, len, rad, depth) => {
    const seg = new THREE.Group();
    parent.add(seg);
    part(seg, new THREE.CylinderGeometry(rad * 0.62, rad, len, 6), bark, 0, len / 2);
    if (depth > 0) {
      const n = depth > 1 ? 3 : 2, off = Math.random() * 6;
      for (let i = 0; i < n; i++) {
        const b = grow(seg, len * rand(0.55, 0.72), rad * 0.55, depth - 1);
        b.position.y = len * rand(0.78, 0.98);
        b.rotation.set(rand(0.45, 0.85), off + (i * Math.PI * 2) / n, 0, 'YXZ');
      }
    }
    return seg;
  };
  grow(g, h * 0.45, r * 0.72, 3);
  return g;
}

function makeGrave(h) {
  const g = new THREE.Group(), stone = mat(new THREE.Color(0x7f8a86).multiplyScalar(rand(0.8, 1.15))), kind = Math.random();
  if (kind < 0.65) {
    part(g, box(0.74, h - 0.37, 0.18), stone, 0, (h - 0.37) / 2);
    const top = part(g, new THREE.CylinderGeometry(0.37, 0.37, 0.18, 12, 1, false, 0, Math.PI), stone, 0, h - 0.37);
    top.rotation.set(Math.PI / 2, 0, Math.PI / 2, 'ZXY');
    part(g, box(0.4, 0.035, 0.02), mat(0x4b5552), 0, h * 0.62, 0.09, false);
    part(g, box(0.28, 0.035, 0.02), mat(0x4b5552), 0, h * 0.5, 0.09, false);
  } else {
    part(g, box(0.18, h * 1.15, 0.16), stone, 0, h * 0.57);
    part(g, box(0.7, 0.18, 0.16), stone, 0, h * 0.8);
  }
  part(g, box(0.92, 0.14, 0.4), stone, 0, 0.05);
  const mound = part(g, new THREE.SphereGeometry(0.5, 8, 5), mat(0x3b3126), 0, -0.06, 1.05);
  mound.scale.set(0.8, 0.36, 1.6);
  g.rotation.set(rand(-0.08, 0.06), rand(-0.5, 0.5), rand(-0.09, 0.09));
  return g;
}

export function buildWorld(scene, obstacles) {
  const night = 0x1b3138;
  scene.background = new THREE.Color(night);
  scene.fog = new THREE.FogExp2(night, 0.027);
  scene.add(new THREE.HemisphereLight(0x9fc4cf, 0x28301f, 1.5));
  const moon = new THREE.DirectionalLight(0xdce8e0, 2.6);
  moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  Object.assign(moon.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 5, far: 90 });
  moon.shadow.bias = -0.0006;
  moon.shadow.normalBias = 0.04;
  scene.add(moon, moon.target);

  // Ground, tinted per vertex and rough outside the fence.
  const ground = new THREE.PlaneGeometry(170, 170, 110, 110).rotateX(-Math.PI / 2);
  const pos = ground.attributes.position, colors = [], a = new THREE.Color(0x3d4c2c), b = new THREE.Color(0x574b34), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), n = Math.sin(x * 0.35) * Math.cos(z * 0.3) + Math.sin(x * 0.12 + z * 0.2);
    const out = Math.max(Math.abs(x), Math.abs(z)) - ARENA - 3;
    if (out > 0) pos.setY(i, Math.min(out * 0.14, 5) * (1 + 0.35 * Math.sin(x * 0.4 + z * 0.3)));
    c.lerpColors(a, b, THREE.MathUtils.clamp(0.35 + n * 0.3, 0, 1)).multiplyScalar(rand(0.86, 1.1));
    colors.push(c.r, c.g, c.b);
  }
  ground.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  ground.computeVertexNormals();
  part(scene, ground, mat(0xffffff, { vertexColors: true })).castShadow = false;

  const blade = new THREE.ConeGeometry(0.035, 0.42, 3).translate(0, 0.2, 0);
  instanced(scene, blade, mat(0xffffff), Array.from({ length: 6500 }, () => ({
    x: rand(-ARENA, ARENA), z: rand(-ARENA, ARENA), ry: rand(0, 6), rx: rand(-0.35, 0.35), rz: rand(-0.35, 0.35),
    sy: rand(0.5, 1.4), color: Math.random() < 0.8 ? 0x61753f : 0x8d8450, shade: rand(0.6, 1.05),
  })), false).receiveShadow = true;

  const fixed = new THREE.Group(), distant = new THREE.Group();
  for (const o of obstacles) {
    let m;
    if (o.kind === 0) { m = makeTree(o.h, o.r); m.rotation.y = rand(0, 6); }
    else if (o.kind === 1) m = makeGrave(o.h);
    else {
      m = new THREE.Group();
      const r = part(m, new THREE.DodecahedronGeometry(o.r, 0), mat(0x5d6a68), 0, o.h * 0.25);
      r.scale.set(1, 0.72, 1);
      r.rotation.y = rand(0, 6);
    }
    m.position.set(o.x, 0, o.z);
    fixed.add(m);
  }

  // Iron fence.
  const iron = mat(0x1c2324, { roughness: 0.6 }), bars = [], tips = [], rails = [], posts = [], L = ARENA + 0.3;
  for (let i = -L; i <= L; i += 0.75) for (const [x, z] of [[i, -L], [i, L], [-L, i], [L, i]]) {
    bars.push({ x, z, y: 1 });
    tips.push({ x, z, y: 2.1 });
  }
  for (const s of [-L, L]) for (const y of [0.4, 1.75]) rails.push({ x: 0, z: s, y, sx: 2 * L }, { x: s, z: 0, y, sx: 2 * L, ry: Math.PI / 2 });
  for (let i = -L; i <= L + 0.1; i += (2 * L) / 8) for (const [x, z] of [[i, -L], [i, L], [-L, i], [L, i]]) posts.push({ x, z, y: 1.15 });
  instanced(scene, box(0.05, 2, 0.05), iron, bars);
  instanced(scene, new THREE.ConeGeometry(0.06, 0.2, 4), iron, tips);
  instanced(scene, box(1, 0.06, 0.05), iron, rails);
  instanced(scene, box(0.5, 2.5, 0.5), mat(0x646e6b), posts);

  // Dead woods beyond the fence.
  for (let i = 0; i < 26; i++) {
    const t = makeTree(rand(8, 12), 0.7), ang = (i / 26) * Math.PI * 2 + rand(-0.1, 0.1), d = rand(54, 62);
    t.position.set(Math.cos(ang) * d, 1.5, Math.sin(ang) * d);
    distant.add(t);
  }
  for (const [group, shadow] of [[fixed, true], [distant, false]]) {
    group.updateMatrixWorld(true);
    const meshes = [];
    group.traverse((o) => o.isMesh && meshes.push(o));
    scene.add(merge(meshes, new THREE.Matrix4(), shadow));
  }

  const sky = new THREE.Group();
  const stars = [];
  for (let i = 0; i < 500; i++) {
    const t = rand(0, Math.PI * 2), y = rand(0.12, 1), r = Math.sqrt(1 - y * y);
    stars.push(Math.cos(t) * r * 150, y * 150, Math.sin(t) * r * 150);
  }
  const starGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(stars, 3));
  sky.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xbfd2cf, size: 1.6, sizeAttenuation: false, fog: false })));
  const disc = part(sky, new THREE.IcosahedronGeometry(9, 3), new THREE.MeshBasicMaterial({ color: 0xefeeda, fog: false }), 0, 0, 0, false);
  const MOON = new THREE.Vector3(-0.55, 0.5, -0.72).normalize();
  disc.position.copy(MOON).multiplyScalar(140);
  for (const [x, y, r] of [[0.3, 0.3, 2], [-0.35, 0, 2.6], [0.12, -0.45, 1.5]]) {
    const crater = part(sky, new THREE.CircleGeometry(r, 9), new THREE.MeshBasicMaterial({ color: 0xd6d8c2, fog: false }), 0, 0, 0, false);
    crater.position.copy(MOON).multiplyScalar(130).add(new THREE.Vector3(x * 13, y * 13, 0));
    crater.lookAt(0, 0, 0);
  }
  scene.add(sky);

  return {
    sky,
    follow(x, z) {
      // Snap to the shadow map's texel grid, or shadows shimmer as the player walks.
      const k = 52 / 2048, sx = Math.round(x / k) * k, sz = Math.round(z / k) * k;
      moon.target.position.set(sx, 0, sz);
      moon.position.set(sx + MOON.x * 45, MOON.y * 45, sz + MOON.z * 45);
    },
  };
}

// ---------- gore ----------

export function makeGore(scene, count = 220, stains = 40) {
  const drops = new THREE.InstancedMesh(box(0.05, 0.05, 0.05), mat(0x8e1713), count);
  const pools = new THREE.InstancedMesh(new THREE.CircleGeometry(0.5, 9).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x4a0f0d, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2 }), stains);
  drops.frustumCulled = pools.frustumCulled = false;
  pools.receiveShadow = true;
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

import * as THREE from 'three';
import { loadSim, COLS, ROWS, WALL, WINDOW, MAG, EYE, RISE_TIME, DEATH_TIME, RELOAD_TIME, FREE, RISING, HUNTING, DYING } from './sim.js';
import { loadModels, buildWorld, makeZombie, poseZombie, makeGun, makeGore } from './models.js';
import * as audio from './audio.js';
import { recordMouse, recordFrame, clearReport, buildReport } from './report.js';

const $ = (id) => document.getElementById(id);
const touch = matchMedia('(pointer: coarse)').matches;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
document.body.classList.toggle('touch', touch);

const canvas = $('view');
let sim, renderer;
try {
  [sim] = await Promise.all([loadSim('game.wasm'), loadModels('assets/hospital.glb')]);
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (err) {
  $('lead').textContent = 'The game could not start. It needs a browser with WebGL and WebAssembly.';
  $('play').hidden = true;
  throw err;
}
const { game, zombies } = sim;

renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, 1, 0.03, 60);
camera.rotation.order = 'YXZ';
scene.add(camera);
const world = buildWorld(scene, sim);
const gore = makeGore(scene);
const gun = makeGun();
gun.root.scale.setScalar(0.8);
camera.add(gun.root);
const torch = new THREE.SpotLight(0xfff0d2, 9, 26, 0.42, 0.8, 1);
// Well behind the hand, or the hand burns out.
torch.position.set(0.15, 0.1, 2);
torch.target.position.set(0, -0.6, -8);
camera.add(torch, torch.target);
const muzzle = new THREE.PointLight(0xffc36b, 0, 16, 1.6);
muzzle.position.set(0.1, 0, -0.8);
camera.add(muzzle);
const tracer = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 1).translate(0, 0, 0.5), new THREE.MeshBasicMaterial({ color: 0xffe2a0, transparent: true, fog: false }));
tracer.visible = false;
scene.add(tracer);

// Quality steps down by itself when the game cannot hold about 45 frames per second.
const QUALITY = [1, 0.8, 0.65, 0.5];
let quality = 0, slow = 0, counted = 0;
function setQuality(q) {
  quality = q;
  slow = counted = 0;
  renderer.setPixelRatio(Math.min(devicePixelRatio, touch ? 1.5 : 2) * QUALITY[q]);
}
function tuneQuality(ms) {
  if (ms > 250) return; // a pause or a tab switch, not a slow frame
  counted++;
  if (ms > 22) slow++;
  if (counted < 90) return;
  if (slow > 45 && quality < QUALITY.length - 1) setQuality(quality + 1);
  else slow = counted = 0;
}
setQuality(0);

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  // Keep a usable horizontal view on tall phone screens.
  camera.fov = camera.aspect < 1 ? 84 : 72;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---------- state the simulation does not need ----------

let mode = 'menu'; // menu, playing, paused, over
// The mouse moves `aim`; the camera's `yaw` and `pitch` glide to it.
const aim = { yaw: 0, pitch: 0 };
let yaw = 0, pitch = 0, time = 0, bob = 0, recoil = 0, flash = 0, hurt = 0, mark = 0, groanIn = 3, overAt = 0;
let seen = { hp: 100, wave: 0, reload: 0 };
const slots = zombies.map(() => ({ models: {}, model: null, state: FREE, bite: 0, lunge: 0, flinch: 0 }));
const dir = new THREE.Vector3(), tmp = new THREE.Vector3(), end = new THREE.Vector3();
const readBest = () => { try { return +localStorage.getItem('grave-shift-best') || 0; } catch { return 0; } };
const saveBest = (n) => { try { localStorage.setItem('grave-shift-best', n); } catch { /* private window */ } };

// ---------- input ----------

const keys = new Set(), stick = { x: 0, y: 0 };
// `tapped` keeps a press that starts and ends between two frames.
let firing = false, tapped = false, everLocked = false, rawMouse = 'not used';

function look(dx, dy, k) {
  aim.yaw -= dx * k * sensitivity;
  aim.pitch = THREE.MathUtils.clamp(aim.pitch - dy * k * 0.8 * sensitivity, -1.4, 1.4);
}

let sensitivity = 1;
try { sensitivity = +localStorage.getItem('grave-shift-speed') || 1; } catch { /* private window */ }
$('speed').value = sensitivity;
$('speed').addEventListener('input', () => {
  sensitivity = +$('speed').value;
  try { localStorage.setItem('grave-shift-speed', sensitivity); } catch { /* private window */ }
});
for (const kind of ['sound', 'music']) {
  try { $(kind).value = localStorage.getItem(`grave-shift-${kind}`) ?? 1; } catch { /* private window */ }
  audio.volume(kind, +$(kind).value);
  $(kind).addEventListener('input', () => {
    audio.volume(kind, +$(kind).value);
    try { localStorage.setItem(`grave-shift-${kind}`, $(kind).value); } catch { /* private window */ }
  });
  // Let the player hear what they set, also before the first game.
  $(kind).addEventListener('change', () => { audio.unlock(); if (kind === 'sound') audio.shot(); });
}

// Some browsers report large false movements while the pointer is locked, alone or several in a
// row, nearly always vertical. Two guards, per axis:
// 1. A reading far bigger than the recent motion is dropped, unless it keeps up for `hold` ms.
// 2. The view may only turn so fast, so whatever still gets through stays small.
const AXES = {
  x: { slack: 250, hold: 80, rate: 1400 * Math.PI / 180, usual: 0, since: 0, pending: 0 },
  y: { slack: 90, hold: 200, rate: 400 * Math.PI / 180, usual: 0, since: 0, pending: 0 },
};
let lockedAt = -Infinity;
function believable(axis, d, now) {
  const size = Math.abs(d);
  if (size <= axis.slack + axis.usual * 4) axis.since = 0;
  else {
    axis.since ||= now;
    if (now - axis.since < axis.hold) return false;
  }
  axis.usual += (size - axis.usual) * 0.3;
  return true;
}
function mouseLook(e) {
  const now = performance.now();
  // Check both axes every time, so each keeps its own history.
  const okX = believable(AXES.x, e.movementX, now), okY = believable(AXES.y, e.movementY, now);
  const skip = !okX || !okY || now - lockedAt < 80;
  recordMouse(e.movementX, e.movementY, skip);
  if (skip) return;
  AXES.x.pending += e.movementX * 0.0018 * sensitivity;
  AXES.y.pending += e.movementY * 0.0018 * 0.8 * sensitivity;
}
/** Applies this frame's mouse movement. `ms` is the real frame time. */
function applyMouse(ms) {
  const t = Math.min(ms, 34) / 1000, cap = (a) => THREE.MathUtils.clamp(a.pending, -a.rate * t, a.rate * t);
  aim.yaw -= cap(AXES.x);
  aim.pitch = THREE.MathUtils.clamp(aim.pitch - cap(AXES.y), -1.4, 1.4);
  AXES.x.pending = AXES.y.pending = 0;
}
function calmMouse() { for (const a of Object.values(AXES)) a.usual = a.since = a.pending = 0; }

function moveStick(x, y) {
  stick.x = x;
  stick.y = y;
  $('stick').firstElementChild.style.transform = `translate(${x * 38}px, ${y * 38}px)`;
}
function releaseInput() {
  keys.clear();
  calmMouse();
  firing = tapped = false;
  moveStick(0, 0);
}

addEventListener('keydown', (e) => {
  if (e.code === 'F2') { e.preventDefault(); if (!e.repeat) openReport(); return; }
  if (e.repeat || $('report').open) return;
  if (e.code === 'KeyM') { call(audio.toggleMute() ? 'Sound off' : 'Sound on'); return; }
  if (mode !== 'playing') return;
  if (e.code === 'Escape') { pause(); return; }
  keys.add(e.code);
  if (e.code === 'KeyR') sim.reload();
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', (e) => keys.delete(e.code));
const leave = () => { pause(); audio.hush(); };
addEventListener('blur', leave);
addEventListener('focus', audio.wake);
document.addEventListener('visibilitychange', () => (document.hidden ? leave() : audio.wake()));
addEventListener('contextmenu', (e) => e.preventDefault());

if (!touch) {
  addEventListener('mousedown', (e) => { if (mode === 'playing' && e.button === 0) firing = tapped = true; });
  addEventListener('mouseup', () => { firing = false; });
  addEventListener('mousemove', (e) => { if (mode === 'playing') mouseLook(e); });
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement) {
      everLocked = true;
      lockedAt = performance.now();
      calmMouse();
    } else pause();
  });
} else {
  const drag = (el, move, done) => {
    let id = null, x = 0, y = 0;
    el.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      id = e.pointerId; x = e.clientX; y = e.clientY;
      el.setPointerCapture(id);
      move(0, 0, x, y, true);
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      move(e.clientX - x, e.clientY - y, x = e.clientX, y = e.clientY, false);
    });
    const stop = (e) => { if (e.pointerId === id) { id = null; done?.(); } };
    el.addEventListener('pointerup', stop);
    el.addEventListener('pointercancel', stop);
  };
  // The left half of the screen is the stick, wherever the thumb lands. The rest aims.
  const active = new Map();
  canvas.addEventListener('pointerdown', (e) => {
    if (mode !== 'playing') return;
    active.set(e.pointerId, { x: e.clientX, y: e.clientY, move: e.clientX < innerWidth * 0.45 });
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = active.get(e.pointerId);
    if (!p) return;
    if (p.move) {
      const dx = (e.clientX - p.x) / 55, dy = (e.clientY - p.y) / 55, l = Math.max(1, Math.hypot(dx, dy));
      moveStick(dx / l, dy / l);
    } else {
      look(e.clientX - p.x, e.clientY - p.y, 0.0055);
      p.x = e.clientX; p.y = e.clientY;
    }
  });
  const lift = (e) => {
    if (active.get(e.pointerId)?.move) moveStick(0, 0);
    active.delete(e.pointerId);
  };
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);
  drag($('tfire'), (dx, dy, x, y, first) => { if (first) firing = tapped = true; look(dx, dy, 0.0055); }, () => { firing = false; });
  $('treload').addEventListener('pointerdown', () => sim.reload());
  $('tpause').addEventListener('click', () => pause());
}

// ---------- menu ----------

function showMenu(title, lead, button) {
  $('title').textContent = title;
  $('lead').textContent = lead;
  $('play').textContent = button;
  $('menu').hidden = false;
}

function pause() {
  if (mode !== 'playing') return;
  mode = 'paused';
  releaseInput();
  if (document.pointerLockElement) document.exitPointerLock();
  showMenu('Paused', `Wave ${Math.max(game.wave, 1)}, ${game.score} points so far.`, 'Resume');
}

function openReport() {
  if ($('report').open) return;
  pause();
  $('reporttext').value = buildReport(renderer.getContext(), {
    Controls: touch ? 'touch' : 'mouse and keyboard', 'Raw mouse input': rawMouse, 'Aim speed': sensitivity,
    'Reduced motion': calm ? 'on' : 'off', 'Drawing quality': `${QUALITY[quality] * 100}%`,
    Game: `${mode}, wave ${game.wave}, ${game.alive} zombies, ${renderer.info.render.calls} draw calls`,
  });
  $('copy').textContent = 'Copy report';
  $('report').showModal();
}
$('openreport').addEventListener('click', openReport);
$('closereport').addEventListener('click', () => $('report').close());
$('copy').addEventListener('click', async () => {
  const box = $('reporttext');
  try {
    await navigator.clipboard.writeText(box.value);
    $('copy').textContent = 'Copied';
  } catch {
    box.select();
    $('copy').textContent = document.execCommand('copy') ? 'Copied' : 'Press Ctrl+C to copy';
  }
});

function reset() {
  clearReport();
  sim.start();
  gore.clear();
  aim.yaw = aim.pitch = yaw = pitch = recoil = hurt = flash = mark = 0;
  seen = { hp: 100, wave: 0, reload: 0 };
}

async function play() {
  audio.unlock();
  if (!touch && canvas.requestPointerLock) {
    try {
      // Raw input skips the system's mouse acceleration. Not every system offers it.
      try {
        await canvas.requestPointerLock({ unadjustedMovement: true });
        rawMouse = 'on';
      } catch (err) {
        if (err.name !== 'NotSupportedError') throw err;
        await canvas.requestPointerLock();
        rawMouse = 'not available';
      }
    } catch {
      // Browsers refuse to lock again right after Esc. Stay on the menu and let the player retry.
      if (everLocked) { $('lead').textContent = 'Your browser needs a second. Press the button again.'; return; }
    }
  }
  if (mode !== 'paused') reset();
  mode = 'playing';
  $('menu').hidden = true;
  $('hud').hidden = false;
  $('play').blur();
}
$('play').addEventListener('click', play);

function gameOver() {
  mode = 'over';
  overAt = time;
  releaseInput();
  audio.over();
  const best = readBest(), top = game.score > best;
  if (top) saveBest(game.score);
  const line = `${game.score} points. ${game.kills} put back to rest. You reached wave ${game.wave}.`;
  $('hud').hidden = true;
  setTimeout(() => {
    if (document.pointerLockElement) document.exitPointerLock();
    showMenu('Shift over', `${line} ${top ? 'New best score.' : `Best score: ${best}.`}`, 'Clock in again');
  }, 1300);
}

let callTimer;
function call(text) {
  $('call').textContent = text;
  $('call').classList.add('on');
  clearTimeout(callTimer);
  callTimer = setTimeout(() => $('call').classList.remove('on'), 1900);
}

// ---------- per frame ----------

/** Where a zombie is heard: left to right, and how loud. */
function heard(z) {
  const dx = z.x - game.x, dz = z.z - game.z, d = Math.hypot(dx, dz) || 1;
  return [(dx * Math.cos(yaw) - dz * Math.sin(yaw)) / d * 0.8, Math.max(0.15, 1 - d / 30)];
}

function shoot() {
  camera.getWorldDirection(dir);
  const hit = sim.fire(dir);
  if (hit === -2) return;
  audio.shot();
  flash = 1;
  recoil = 1;
  gun.flash.rotation.z = Math.random() * 6;
  end.set(game.x, EYE, game.z).addScaledVector(dir, game.shotDist);
  gun.flash.getWorldPosition(tracer.position);
  tracer.lookAt(end);
  tracer.scale.z = tracer.position.distanceTo(end);
  if (hit >= 0) {
    const head = game.shotHead === 1, z = zombies[hit];
    audio.hit(head);
    slots[hit].flinch = 1;
    mark = 1;
    gore.burst(end, dir, head ? 26 : 12);
    if (z.state === DYING) {
      audio.die(...heard(z));
      gore.stain(z.x - z.fx * 0.9, z.z - z.fz * 0.9, z.scale * (head ? 1.5 : 1.1));
    }
  }
}

function drawZombies(dt) {
  zombies.forEach((z, i) => {
    const s = slots[i], state = z.state;
    if (state === FREE) {
      if (s.model) { s.model.root.visible = false; s.model = null; }
      s.state = FREE;
      return;
    }
    // A slot can be freed and refilled between two frames, so also check the kind.
    if (!s.model || (state === RISING && s.state !== RISING)) {
      if (s.model) s.model.root.visible = false;
      s.model = s.models[z.kind] ??= makeZombie(z.kind);
      scene.add(s.model.root);
      s.model.root.visible = true;
      s.lunge = s.flinch = s.bite = 0;
    }
    if (z.bite > s.bite) s.lunge = 1;
    s.bite = z.bite;
    s.state = state;
    s.lunge = Math.max(0, s.lunge - dt * 2.6);
    s.flinch = Math.max(0, s.flinch - dt * 5);
    const rise = state === RISING ? 1 - z.timer / RISE_TIME : 0;
    const dead = state === DYING ? z.timer / DEATH_TIME : 0;
    const fall = Math.max(rise, Math.min(1, dead * 3.6)), sink = Math.max(0, (dead - 0.75) / 0.25);
    const { root } = s.model;
    root.scale.setScalar(z.scale);
    root.position.set(z.x, -sink * 0.5, z.z);
    root.rotation.y = Math.atan2(z.fx, z.fz);
    poseZombie(s.model, { stride: z.stride, time: time + i, lunge: s.lunge, flinch: s.flinch, fall: fall * fall });
  });
}

function drawGun(dt, speed) {
  recoil = Math.max(0, recoil - dt * 7);
  flash = Math.max(0, flash - dt * 16);
  const r = game.reload > 0 ? 1 - game.reload / RELOAD_TIME : 0, dip = Math.sin(r * Math.PI);
  const sway = calm ? 0 : speed;
  const narrow = Math.min(1, camera.aspect / 1.2);
  gun.root.position.set(0.2 * narrow + Math.cos(bob) * 0.008 * sway, -0.17 - Math.abs(Math.sin(bob)) * 0.01 * sway - dip * 0.09, (camera.aspect < 1 ? -0.62 : -0.46) + recoil * 0.05);
  gun.root.rotation.set(recoil * 0.2 + dip * 0.5, 0.06, dip * 0.45);
  gun.slide.position.z = -0.05 + recoil * 0.045;
  gun.mag.position.y = -0.1 - (r > 0 && r < 0.7 ? Math.min(r * 3, 1) * 0.3 : 0);
  gun.flash.visible = flash > 0.35;
  muzzle.intensity = flash * 26;
  tracer.visible = flash > 0.35;
  tracer.material.opacity = flash * 0.7;
}

const radar = $('radar').getContext('2d');
// The floor plan, four pixels to the metre.
const plan = Object.assign(document.createElement('canvas'), { width: COLS * 4, height: ROWS * 4 });
const planPen = plan.getContext('2d');
planPen.fillStyle = '#9fb4ae';
sim.cells.forEach((k, i) => { if (k === WALL || k === WINDOW) planPen.fillRect((i % COLS) * 4, Math.floor(i / COLS) * 4, 4, 4); });
function drawRadar() {
  const R = 116, k = R / 18;
  radar.setTransform(1, 0, 0, 1, 120, 120);
  radar.clearRect(-120, -120, 240, 240);
  radar.fillStyle = '#0b161b88';
  radar.beginPath(); radar.arc(0, 0, R, 0, 7); radar.fill();
  radar.save();
  radar.clip();
  radar.globalAlpha = 0.45;
  radar.rotate(yaw);
  radar.scale(k, k);
  radar.drawImage(plan, -COLS / 2 - game.x, -ROWS / 2 - game.z, COLS, ROWS);
  radar.restore();
  radar.fillStyle = '#e6e4cf';
  radar.beginPath(); radar.moveTo(0, -11); radar.lineTo(8, 9); radar.lineTo(-8, 9); radar.fill();
  radar.fillStyle = '#e0503f';
  const c = Math.cos(yaw), s = Math.sin(yaw);
  for (const z of zombies) {
    if (z.state !== HUNTING && z.state !== RISING) continue;
    const dx = z.x - game.x, dz = z.z - game.z;
    let x = (dx * c - dz * s) * k, y = (dx * s + dz * c) * k;
    const d = Math.hypot(x, y), m = R - 8;
    if (d > m) { x *= m / d; y *= m / d; }
    radar.beginPath(); radar.arc(x, y, 5 * z.scale, 0, 7); radar.fill();
  }
}

const shown = {};
function text(id, v) { if (shown[id] !== v) $(id).textContent = shown[id] = v; }
function drawHud() {
  text('score', String(game.score));
  text('wave', game.wave ? `Wave ${game.wave}, ${game.alive + game.toSpawn} left` : 'Get ready');
  text('ammo', String(game.ammo));
  text('mag', game.reload > 0 ? 'reloading' : `of ${MAG}`);
  $('bar').firstElementChild.style.transform = `scaleX(${game.hp / 100})`;
  $('bar').classList.toggle('low', game.hp <= 35);
  $('cross').firstElementChild.style.opacity = mark;
  drawRadar();
}

function events(dt) {
  if (game.hp < seen.hp) { hurt = 1; audio.hurt(); }
  if (game.wave > seen.wave) { call(`Wave ${game.wave}`); audio.wave(); }
  if (game.reload > 0 && seen.reload <= 0) audio.reload();
  seen = { hp: game.hp, wave: game.wave, reload: game.reload };
  groanIn -= dt;
  if (groanIn <= 0) {
    groanIn = 1.2 + Math.random() * 2.5;
    const near = zombies.filter((z) => z.state === HUNTING).sort((a, b) => Math.hypot(a.x - game.x, a.z - game.z) - Math.hypot(b.x - game.x, b.z - game.z))[0];
    if (near) audio.groan(...heard(near));
  }
  if (game.over) gameOver();
}

const down = (...codes) => codes.some((c) => keys.has(c)) ? 1 : 0;
function frame(dt) {
  time += dt;
  let speed = 0;
  if (mode === 'playing') {
    const glide = 1 - Math.exp(-dt * 40);
    yaw += (aim.yaw - yaw) * glide;
    pitch += (aim.pitch - pitch) * glide;
    const side = THREE.MathUtils.clamp(down('KeyD', 'ArrowRight') - down('KeyA', 'ArrowLeft') + stick.x, -1, 1);
    const ahead = THREE.MathUtils.clamp(down('KeyW', 'ArrowUp') - down('KeyS', 'ArrowDown') - stick.y, -1, 1);
    const c = Math.cos(yaw), s = Math.sin(yaw), run = down('ShiftLeft', 'ShiftRight') === 1;
    speed = Math.min(1, Math.hypot(side, ahead)) * (run ? 1.5 : 1);
    sim.step(dt, side * c - ahead * s, -side * s - ahead * c, run);
    const stride = Math.floor(bob / Math.PI);
    bob += speed * dt * 9;
    if (Math.floor(bob / Math.PI) > stride) audio.step();
    camera.position.set(game.x, EYE, game.z);
    // The kick is only visual and settles before the next shot, so aim never climbs.
    camera.rotation.set(pitch + (calm ? 0 : recoil * 0.012), yaw, 0);
    camera.updateMatrixWorld();
    if (firing || tapped) shoot();
    tapped = false;
    events(dt);
  } else if (mode === 'over') {
    sim.step(dt, 0, 0, false);
    const t = Math.min(1, (time - overAt) / 0.9);
    camera.position.y = EYE - t * t * 1.35;
    camera.rotation.z = calm ? 0 : t * t * 0.9;
  } else if (mode === 'menu') {
    camera.position.set(0, EYE, 5);
    camera.rotation.set(0.06, 0.55 + (calm ? 0 : Math.sin(time * 0.12) * 0.25), 0);
  }
  gun.root.visible = mode === 'playing' || mode === 'paused';
  if (mode !== 'paused') {
    hurt = Math.max(0, hurt - dt * 1.6);
    mark = Math.max(0, mark - dt * 5);
    drawZombies(dt);
    drawGun(dt, speed);
    gore.step(dt);
    $('hurt').style.opacity = Math.max(hurt * 0.9, mode === 'over' ? 0.8 : 0, mode === 'playing' && game.hp <= 35 ? 0.35 : 0);
    if (mode === 'playing') drawHud();
  }
  if (!calm) world.flicker(time);
  renderer.render(scene, camera);
}

let last = performance.now();
renderer.setAnimationLoop((now) => {
  const ms = Math.max(now - last, 0);
  last = now;
  if (mode === 'playing') {
    applyMouse(ms);
    tuneQuality(ms);
  }
  frame(Math.min(ms / 1000, 0.05));
  if (mode === 'playing') {
    const moving = keys.size > 0 || stick.x !== 0 || stick.y !== 0;
    recordFrame(ms, camera.rotation.x, camera.rotation.y, [moving && 'move', recoil > 0 && 'shot', hurt > 0 && 'hurt'].filter(Boolean).join('+'));
  }
});
const best = readBest();
if (best) $('lead').textContent += ` Best score: ${best}.`;
$('play').textContent = 'Start shift';
$('play').disabled = false;

// Handy from the console: `(await import('./src/main.js')).debug`.
export const debug = { sim, aim: (y, p) => { aim.yaw = yaw = y; aim.pitch = pitch = p; }, get mode() { return mode; }, get view() { return camera.rotation; }, get calls() { return renderer.info.render.calls; } };

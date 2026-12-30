// Plays the recordings in assets/sound. Until one has loaded, or if it cannot, a synthesised sound stands in.
let ctx, out, noise, muted = false;
// Two volumes, set from the menu, before or after the first click creates the sound system.
const levels = { sound: 1, music: 1 }, buses = {};

// How many takes there are of each sound, and how loud it plays.
const SOUNDS = {
  shot: [3, 0.9], reload: [1, 0.8], hit: [2, 0.8], head: [1, 0.9], groan: [4, 0.8], snarl: [2, 0.9], die: [2, 0.8],
  step: [3, 0.35], hurt: [2, 0.8], wave: [1, 0.8], over: [1, 1], ambience: [1, 0.35], music: [1, 0.3],
};
const takes = {};
async function load(name) {
  await Promise.all(Array.from({ length: SOUNDS[name][0] }, async (_, i) => {
    try {
      const res = await fetch(`assets/sound/${name}${i + 1}.mp3`);
      if (res.ok) (takes[name] ??= []).push(await ctx.decodeAudioData(await res.arrayBuffer()));
    } catch { /* the synthesised sound stands in */ }
  }));
}
/** Plays a random take, slightly re-pitched so repeats do not sound alike. False if none has loaded. */
function sample(name, pan = 0, vol = 1, loop = false) {
  const list = takes[name];
  if (!list) return false;
  const s = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner();
  s.buffer = list[Math.floor(Math.random() * list.length)];
  s.loop = loop;
  if (!loop) s.playbackRate.value = 0.94 + Math.random() * 0.12;
  g.gain.value = SOUNDS[name][1] * vol;
  p.pan.value = pan;
  s.connect(g).connect(p).connect(name === 'music' ? buses.music : buses.sound);
  s.start();
  return true;
}

export function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    out = ctx.createGain();
    out.gain.value = muted ? 0 : 0.5;
    out.connect(ctx.destination);
    for (const kind of Object.keys(levels)) {
      buses[kind] = ctx.createGain();
      buses[kind].gain.value = levels[kind];
      buses[kind].connect(out);
    }
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    for (const name of Object.keys(SOUNDS)) {
      const ready = load(name);
      if (name === 'ambience' || name === 'music') ready.then(() => sample(name, 0, 1, true));
    }
  }
  ctx.resume();
}

/** Silence while the player is in another tab or window, then carry on from the same spot. */
export const hush = () => ctx?.suspend();
export const wake = () => ctx?.resume();

export function volume(kind, level) {
  levels[kind] = level;
  if (ctx) buses[kind].gain.value = level;
}

export function toggleMute() {
  muted = !muted;
  if (out) out.gain.value = muted ? 0 : 0.5;
  return muted;
}

function envelope(vol, len, at = 0, pan = 0) {
  const t = ctx.currentTime + at, g = ctx.createGain(), p = ctx.createStereoPanner();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + len);
  p.pan.value = pan;
  g.connect(p).connect(buses.sound);
  return { g, t };
}
function hiss(vol, len, freq, type = 'lowpass', at = 0) {
  if (!ctx) return;
  const { g, t } = envelope(vol, len, at), s = ctx.createBufferSource(), f = ctx.createBiquadFilter();
  s.buffer = noise;
  f.type = type;
  f.frequency.setValueAtTime(freq, t);
  f.frequency.exponentialRampToValueAtTime(Math.max(freq * 0.15, 60), t + len);
  s.connect(f).connect(g);
  s.start(t, Math.random() * 0.5);
  s.stop(t + len);
}
function tone(vol, len, from, to, type = 'sine', at = 0, pan = 0) {
  if (!ctx) return;
  const { g, t } = envelope(vol, len, at, pan), o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + len);
  o.connect(g);
  o.start(t);
  o.stop(t + len);
}

export const shot = () => { if (sample('shot')) return; hiss(1, 0.28, 5200); tone(0.8, 0.14, 170, 45); };
export const hit = (head) => { if (sample(head ? 'head' : 'hit')) return; hiss(0.5, 0.1, 900); if (head) tone(0.35, 0.16, 1100, 520, 'triangle'); };
export const hurt = () => { sample('snarl'); if (sample('hurt')) return; tone(0.7, 0.25, 130, 55, 'sawtooth'); hiss(0.4, 0.15, 700); };
// The recording starts late, so the first click is always synthesised.
export const reload = () => { hiss(0.3, 0.05, 3000, 'highpass', 0.1); if (sample('reload')) return; hiss(0.35, 0.06, 2400, 'highpass', 0.75); hiss(0.4, 0.05, 3400, 'highpass', 1.05); };
export const wave = () => { if (sample('wave')) return; tone(0.5, 2.2, 110, 104, 'triangle'); tone(0.3, 2.2, 165, 155, 'triangle'); };
export const over = () => { if (!sample('over')) tone(0.6, 1.8, 160, 38, 'sawtooth'); };
export const step = () => sample('step');
export const die = (pan, vol) => sample('die', pan, vol);
export const groan = (pan, vol) => {
  if (sample('groan', pan, vol)) return;
  const f = 65 + Math.random() * 45;
  tone(0.22 * vol, 0.9, f, f * 0.65, 'sawtooth', 0, pan);
  tone(0.16 * vol, 0.8, f * 1.51, f * 0.9, 'square', 0.05, pan);
};

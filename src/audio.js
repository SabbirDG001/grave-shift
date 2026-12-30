// Every sound is synthesised, so there are no audio files to load.
let ctx, out, noise, muted = false;

export function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    out = ctx.createGain();
    out.gain.value = muted ? 0 : 0.5;
    out.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  ctx.resume();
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
  g.connect(p).connect(out);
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

export const shot = () => { hiss(1, 0.28, 5200); tone(0.8, 0.14, 170, 45); };
export const hit = (head) => { hiss(0.5, 0.1, 900); if (head) tone(0.35, 0.16, 1100, 520, 'triangle'); };
export const hurt = () => { tone(0.7, 0.25, 130, 55, 'sawtooth'); hiss(0.4, 0.15, 700); };
export const reload = () => { hiss(0.3, 0.05, 3000, 'highpass', 0.1); hiss(0.35, 0.06, 2400, 'highpass', 0.75); hiss(0.4, 0.05, 3400, 'highpass', 1.05); };
export const wave = () => { tone(0.5, 2.2, 110, 104, 'triangle'); tone(0.3, 2.2, 165, 155, 'triangle'); };
export const over = () => tone(0.6, 1.8, 160, 38, 'sawtooth');
export const groan = (pan, vol) => {
  const f = 65 + Math.random() * 45;
  tone(0.22 * vol, 0.9, f, f * 0.65, 'sawtooth', 0, pan);
  tone(0.16 * vol, 0.8, f * 1.51, f * 0.9, 'square', 0.05, pan);
};

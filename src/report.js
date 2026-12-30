// Problem report: keeps the last few seconds of input and frames in memory and turns them into
// text the player can copy. Nothing is sent anywhere.
const KEEP = 6000, BUCKET = 50;
const mouse = [], frames = [];
const trim = (list, now) => { while (list.length && now - list[0].t > KEEP) list.shift(); };

export function recordMouse(dx, dy, skipped) {
  const t = performance.now();
  mouse.push({ t, dx, dy, skipped });
  trim(mouse, t);
}
/** `ms` is the real time since the last frame; `pitch` and `yaw` are in radians. */
export function recordFrame(ms, pitch, yaw, note) {
  const t = performance.now();
  frames.push({ t, ms, pitch, yaw, note });
  trim(frames, t);
}
export function clearReport() { mouse.length = frames.length = 0; }

const deg = (r) => (r * 180 / Math.PI).toFixed(1);
function gpu(gl) {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
}

export function buildReport(gl, info) {
  const out = ['Grave Shift problem report', `Browser: ${navigator.userAgent}`, `Graphics: ${gpu(gl)}`,
    `Window: ${innerWidth}x${innerHeight}, pixel ratio ${devicePixelRatio}, drawing ${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`];
  for (const [k, v] of Object.entries(info)) out.push(`${k}: ${v}`);
  if (!frames.length) return out.concat('No play recorded yet.').join('\n');

  const ms = frames.map((f) => f.ms).sort((a, b) => a - b), mean = ms.reduce((a, b) => a + b, 0) / ms.length;
  out.push(`Frames: ${ms.length}, average ${(1000 / mean).toFixed(0)} per second, typical ${ms[ms.length >> 1].toFixed(1)} ms, worst ${ms.at(-1).toFixed(1)} ms, over 33 ms: ${ms.filter((x) => x > 33).length}`);
  out.push(`Mouse readings: ${mouse.length}, skipped as false: ${mouse.filter((m) => m.skipped).length}`);
  const end = Math.max(frames.at(-1).t, mouse.at(-1)?.t ?? 0), ago = (t) => ((t - end) / 1000).toFixed(2);
  const size = (m) => Math.hypot(m.dx, m.dy);
  const big = [...mouse].sort((a, b) => size(b) - size(a)).slice(0, 8).sort((a, b) => a.t - b.t);
  out.push(`Biggest readings: ${big.map((m) => `${ago(m.t)}s ${m.dx},${m.dy}${m.skipped ? ' skipped' : ''}`).join(' | ') || 'none'}`);

  out.push('', 'seconds frames worst_ms readings mouse_x mouse_y skipped pitch yaw notes');
  const rows = new Map();
  const row = (t) => {
    const k = Math.floor((t - end) / BUCKET);
    if (!rows.has(k)) rows.set(k, { n: 0, worst: 0, m: 0, x: 0, y: 0, skip: 0, last: null, notes: new Set() });
    return rows.get(k);
  };
  for (const f of frames) {
    const r = row(f.t);
    r.n++; r.worst = Math.max(r.worst, f.ms); r.last = f;
    if (f.note) r.notes.add(f.note);
  }
  for (const m of mouse) {
    const r = row(m.t);
    r.m++;
    if (m.skipped) r.skip++;
    else { r.x += m.dx; r.y += m.dy; }
  }
  for (const [k, r] of [...rows].sort((a, b) => a[0] - b[0])) {
    out.push([(k * BUCKET / 1000).toFixed(2), r.n, r.worst.toFixed(0), r.m, Math.round(r.x), Math.round(r.y), r.skip,
      r.last ? deg(r.last.pitch) : '-', r.last ? deg(r.last.yaw) : '-', [...r.notes].join(',')].join(' ').trim());
  }
  return out.join('\n');
}

// Bridge to the Blood simulation. Field order mirrors the structs in sim/lib.blood.
const GAME_F = ['x', 'z', 'hp', 'cooldown', 'reload', 'waveTimer', 'spawnTimer', 'shotDist'];
const GAME_U = ['shotHead', 'ammo', 'score', 'kills', 'wave', 'toSpawn', 'alive', 'over', 'rng'];
const ZOMBIE_F = ['x', 'z', 'fx', 'fz', 'hp', 'speed', 'scale', 'timer', 'bite', 'stride'];
const ZOMBIE_U = ['state', 'kind'];
const PROP_F = ['x', 'z', 'hx', 'hz', 'h'];
const PROP_U = ['kind', 'turn'];
const CELL_U = ['kind', 'dist', 'queue'];

export const COLS = 44, ROWS = 34;
export const WALL = 1, WINDOW = 2, DOOR = 3, LAMP = 5;
export const MAG = 12, RISE_TIME = 1.1, DEATH_TIME = 1.6, RELOAD_TIME = 1.2, EYE = 1.7;
export const FREE = 0, RISING = 1, HUNTING = 2, DYING = 3;
export const WALKER = 0, RUNNER = 1, BRUTE = 2;

export async function loadSim(url, { zombies = 40, props = 110 } = {}) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load the game (${res.status})`);
  const { instance } = await WebAssembly.instantiate(await res.arrayBuffer());
  const e = instance.exports;
  e.__wasm_call_ctors?.();

  let f32, u32;
  const refresh = () => {
    if (f32?.buffer !== e.memory.buffer) {
      f32 = new Float32Array(e.memory.buffer);
      u32 = new Uint32Array(e.memory.buffer);
    }
  };
  const alloc = (words) => {
    const p = e.blood_alloc(words * 4, 16) >>> 0;
    if (!p) throw new Error('Out of memory');
    new Uint8Array(e.memory.buffer, p, words * 4).fill(0);
    return p;
  };
  // An object whose getters read live WebAssembly memory.
  const record = (ptr, floats, ints) => {
    const o = {};
    floats.forEach((k, i) => Object.defineProperty(o, k, { get: () => (refresh(), f32[ptr / 4 + i]) }));
    ints.forEach((k, i) => Object.defineProperty(o, k, { get: () => (refresh(), u32[ptr / 4 + floats.length + i]) }));
    return o;
  };
  const list = (n, floats, ints) => {
    const words = floats.length + ints.length, ptr = alloc(n * words);
    return { ptr, n, items: Array.from({ length: n }, (_, i) => record(ptr + i * words * 4, floats, ints)) };
  };

  const g = alloc(GAME_F.length + GAME_U.length);
  const zs = list(zombies, ZOMBIE_F, ZOMBIE_U);
  const furniture = list(props, PROP_F, PROP_U);
  const cells = list(COLS * ROWS, [], CELL_U);
  const seed = () => (Math.random() * 0xffffffff) >>> 0;
  e.sim_layout(cells.ptr, cells.n, furniture.ptr, furniture.n);

  return {
    game: record(g, GAME_F, GAME_U),
    zombies: zs.items,
    props: furniture.items.filter((p) => p.hx > 0),
    /** What stands on each square metre, row by row. */
    cells: cells.items.map((c) => c.kind),
    start: (s = seed()) => e.sim_start(g, zs.ptr, zs.n, s),
    step: (dt, mx, mz, sprint) => e.sim_step(g, zs.ptr, zs.n, furniture.ptr, furniture.n, cells.ptr, cells.n, dt, mx, mz, sprint ? 1 : 0),
    fire: (d) => e.sim_fire(g, zs.ptr, zs.n, furniture.ptr, furniture.n, cells.ptr, cells.n, EYE, d.x, d.y, d.z),
    reload: () => e.sim_reload(g),
  };
}

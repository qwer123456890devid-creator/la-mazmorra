/* La Mazmorra — configuración, clases, dificultad y generador de los 800 pisos (con alas) */
'use strict';

const TOTAL_FLOORS = 800;
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const angNorm = a => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };

/* ---------- Duración de un piso ----------
   Cada piso es una cadena de ALAS. Cada ala es una mini-mazmorra con sus sellos, sus enemigos,
   su guardián y su compuerta. TODO piso tiene 40 alas: ~5 horas de juego real (7,5 min por ala).
   El parámetro wings de generateFloor solo existe para pruebas internas y la demo (G.auto). */
const WINGS_LONG = 40;
const MAP_W = 25, BAND_H = 15;
/* Por partida solo juegan 3 héroes (3 jugadores) de las 4 clases; la clase excluida no aparece en los sellos. */
const DEFAULT_PARTY = [0, 1, 2]

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/* ---------- Las cuatro clases ---------- */
const HEROES = [
  { id: 'guerrero',  name: 'Guerrero',         blood: 'O',  maxHp: 34, resName: 'Furia',   resMax: 5, color: '#e0a05c', regen: 2.2,
    primary: 'Espadazo', secondary: 'Rompeguardia (2)', utility: 'Grito de guerra (1)', key: '1' },
  { id: 'mago',      name: 'Mago',             blood: 'A',  maxHp: 20, resName: 'Maná',    resMax: 5, color: '#6fb9ff', regen: 2.2,
    primary: 'Proyectil arcano', secondary: 'Bola de fuego (2)', utility: 'Sutura arcana (2)', key: '2' },
  { id: 'macumbero', name: 'Macumbero',        blood: 'B',  maxHp: 24, resName: 'Almas',   resMax: 9, color: '#c08bff', regen: 0,
    primary: 'Daga ritual', secondary: 'Muñeco de paja (2)', utility: 'Mal de ojo (1)', extra: 'Espíritu guardián (R, 2)', key: '3' },
  { id: 'guardia',   name: 'Guardia Imperial', blood: 'AB', maxHp: 30, resName: 'Órdenes', resMax: 5, color: '#f0cc6a', regen: 2.2,
    primary: 'Arcabuz', secondary: 'Descarga (2)', utility: 'Marcar objetivo (1)', key: '4' }
];

/* ---------- Dificultad ----------
   Solo existe EXTREMA (la más fácil de todas; no hay Normal ni Difícil).
   «Extra Extrema» es la misma Extrema pero con enemigos de 10.000 de Vida y que matan de un golpe. */
const DIFFICULTIES = {
  extrema: { key: 'extrema', name: 'Extrema', label: 'Extrema (la más fácil)', dmgMul: 1.7, spdMul: 1.25, cdMul: 0.72, regenMul: 1.7, heal: 6, aggroAdd: 2, extraShots: 1, latchMul: 1.45,
    enemyHp: 2, oneShot: false,
    desc: 'La más fácil. Daño ×1,7, más velocidad, recursos lentos, curación 6 y guardianes con disparo extra.' },
  extra: { key: 'extra', name: 'Extra Extrema', label: 'Extra Extrema', dmgMul: 1.7, spdMul: 1.25, cdMul: 0.72, regenMul: 1.7, heal: 6, aggroAdd: 2, extraShots: 1, latchMul: 1.45,
    enemyHp: 10000, oneShot: true,
    desc: 'Sin salvación: enemigos con 10.000 de Vida y cualquier golpe o sanguijuela te mata de un solo toque.' }
};
const DIFF_ORDER = ['extrema', 'extra'];
function diffCfg() {
  const k = (typeof G !== 'undefined' && G && G.difficulty) || 'extrema';
  return DIFFICULTIES[k] || DIFFICULTIES.extrema;
}

/* ---------- Puzzles: cada tipo solo lo resuelve una clase ---------- */
const PUZZLE_DEFS = {
  grieta: { name: 'Grieta en el muro', hero: 0, verb: 'Rompeguardia',  color: '#f08a52', hint: 'Solo el Guerrero puede romper esta grieta. Pulsa E con el Guerrero (1).' },
  runa:   { name: 'Sello rúnico',      hero: 1, verb: 'Leer runa',     color: '#7fc8ff', hint: 'Solo el Mago puede leer esta runa. Pulsa E con el Mago (2).' },
  altar:  { name: 'Altar de huesos',   hero: 2, verb: 'Leer los huesos', color: '#c79bff', hint: 'Solo el Macumbero puede leer este altar. Pulsa E con el Macumbero (3).' },
  puerta: { name: 'Puerta imperial',   hero: 3, verb: 'Sello de autoridad', color: '#f0cc6a', hint: 'Solo el Guardia Imperial puede abrir esta puerta. Pulsa E con el Guardia (4).' }
};
const PUZZLE_TYPES = ['grieta', 'runa', 'altar', 'puerta'];
const PUZZLE_GLYPHS = ['✦', '■', '▲', '●', '◆', '✚'];

/* ---------- Enemigos: todos caen en 2 golpes ---------- */
const ENEMY_HITS = 2;
const ENEMIES = {
  rata:        { key: 'rata',        name: 'Rata de foso',          speed: 2.35, radius: 0.34, dmg: 4, attackCd: 1.1, range: 1.0,  aggro: 8.0, scale: 0.55, aspect: 1.15, hasSoul: true,  melee: true },
  sanguijuela: { key: 'sanguijuela', name: 'Sanguijuela del Peaje', speed: 1.8,  radius: 0.28, dmg: 0, drain: 0.25, latchRange: 1.2, aggro: 9.0, scale: 0.55, aspect: 0.9, hasSoul: true },
  centinela:   { key: 'centinela',   name: 'Centinela de hojalata', speed: 1.25, radius: 0.36, dmg: 6, attackCd: 1.5, range: 1.25, aggro: 7.5, scale: 0.95, aspect: 0.8, hasSoul: false, melee: true },
  espectro:    { key: 'espectro',    name: 'Espectro de tinta',     speed: 1.5,  radius: 0.32, dmg: 4, attackCd: 1.9, range: 6.0, keep: 3.8, aggro: 9.0, scale: 0.9, aspect: 0.85, hasSoul: true, proj: 'tinta', projSpeed: 4.2 }
};

/* ---------- Guardianes ---------- */
const GUARDIANS = {
  brujo:         { key: 'brujo',         name: 'El Brujo Malvado',           speed: 1.5, radius: 0.42, dmg: 5, attackCd: 2.0, range: 12, aggro: 11, scale: 1.2, hasSoul: true,  proj: 'fuego', projSpeed: 5.4, teleport: true },
  bibliotecario: { key: 'bibliotecario', name: 'El Bibliotecario Sin Ojos',  speed: 1.35, radius: 0.4, dmg: 5, attackCd: 1.9, range: 12, aggro: 11, scale: 1.15, hasSoul: true,  proj: 'runa',  projSpeed: 5.2, teleport: false },
  madre:         { key: 'madre',         name: 'La Madre de Huesos',         speed: 1.3, radius: 0.42, dmg: 5, attackCd: 1.8, range: 12, aggro: 11, scale: 1.2, hasSoul: true,  proj: 'hueso', projSpeed: 5.0, teleport: false },
  prefecto:      { key: 'prefecto',      name: 'El Prefecto Caído',          speed: 1.6, radius: 0.42, dmg: 6, attackCd: 1.6, range: 1.45, aggro: 10, scale: 1.2, hasSoul: false, melee: true, teleport: false },
  usurpador:     { key: 'usurpador',     name: 'El Usurpador',               speed: 1.7, radius: 0.44, dmg: 6, attackCd: 1.6, range: 13, aggro: 12, scale: 1.3, hasSoul: true,  proj: 'fuego', projSpeed: 5.8, teleport: true },
  alcaide:       { key: 'alcaide',       name: 'El Alcaide de Hierro',        speed: 1.2, radius: 0.44, dmg: 7, attackCd: 1.8, range: 1.5, aggro: 10, scale: 1.25, hasSoul: false, melee: true, teleport: false }
};
const GUARDIAN_CYCLE = ['brujo', 'bibliotecario', 'madre', 'prefecto', 'usurpador', 'alcaide'];
function guardianFor(n) { return GUARDIANS[n === 800 ? 'usurpador' : GUARDIAN_CYCLE[(n - 1) % GUARDIAN_CYCLE.length]]; }
/* Guardián de cada ala: el ala 1 lleva el guardián propio del piso; las siguientes rotan por el ciclo. */
function wingGuardianType(n, k) {
  if (n === 800) return 'usurpador';
  if (k === 0) return guardianFor(n).key;
  return GUARDIAN_CYCLE[(n - 1 + k) % GUARDIAN_CYCLE.length];
}

/* ---------- Nombres de los 800 pisos ---------- */
const CLASSIC_FLOORS = { 1: 'Los Sótanos del Peaje', 2: 'El Archivo Ahogado', 3: 'El Osario', 4: 'La Comisaría Caída', 5: 'El Corazón de la Mazmorra' };
const FLOOR_A = ['Galería', 'Osario', 'Archivo', 'Comisaría', 'Foso', 'Cripta', 'Claustro', 'Pozo', 'Relicario', 'Torre', 'Sótano', 'Viaducto', 'Cenizal', 'Bodega', 'Tránsito', 'Campanario'];
const FLOOR_B = ['de ceniza', 'de huesos', 'ahogada', 'caída', 'de tinta', 'de hierro', 'de sal', 'de vidrio', 'de brasas', 'sin luz', 'de peaje', 'de luto', 'de hielo', 'de tiza', 'de humo', 'de plomo'];
function floorName(n) {
  if (CLASSIC_FLOORS[n]) return CLASSIC_FLOORS[n];
  return `${FLOOR_A[(n * 7) % 16]} ${FLOOR_B[(n * 11) % 16]} ${['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'][Math.floor((n - 6) / 16) % 10]}`;
}
function floorTheme(n) { return (n - 1) % 5; }

/* ---------- Generador procedural determinista (semilla = n.º de piso) ---------- */
function wingEnemyPlan(n, k, rng) {
  if (n === 1 && k === 0) return ['rata', 'rata', 'sanguijuela', 'sanguijuela', 'centinela', 'espectro'];
  const count = 7 + Math.floor(rng() * 3);
  const list = ['sanguijuela'];
  if (rng() < 0.45) list.push('sanguijuela');
  const deep = Math.min(1, n / 400);
  while (list.length < count) {
    const r = rng();
    if (r < 0.34 - 0.12 * deep) list.push('rata');
    else if (r < 0.56) list.push('sanguijuela');
    else if (r < 0.78 - 0.06 * deep) list.push('centinela');
    else list.push('espectro');
  }
  return shuffle(list, rng);
}

function generateFloor(n, wings, party) {
  n = clamp(Math.floor(n), 1, TOTAL_FLOORS);
  wings = clamp(Math.floor(wings || WINGS_LONG), 1, WINGS_LONG);
  /* party = índices de clase (0 Guerrero, 1 Mago, 2 Macumbero, 3 Guardia). Sin party, las 4 clases (pruebas). */
  party = Array.isArray(party) && party.length ? party.filter(c => c >= 0 && c < 4) : [0, 1, 2, 3];
  if (!party.length) party = [0, 1, 2, 3];
  const rng = mulberry32(((n * 2654435761) ^ 0x9e3779b9) >>> 0);
  const MW = MAP_W, MH = wings * BAND_H + 1;
  const grid = new Uint8Array(MW * MH).fill(1);
  const carve = (x, y) => { if (x > 0 && y > 0 && x < MW - 1 && y < MH - 1) grid[y * MW + x] = 0; };
  const cheb = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

  const fl = {
    n, name: floorName(n), theme: floorTheme(n), wingsTotal: wings, MW, MH, grid,
    wings: [], gates: [], puzzles: [], enemies: [], guardians: [],
    spawn: null, exit: null, guardian: null, sequence: [], sequenceLen: 0,
    depthMul: 1 + Math.min(0.4, n / 2000), dmgMul: 1 + Math.min(0.6, n / 1400), generatedAt: 0
  };

  let prevLast = null;
  for (let k = 0; k < wings; k++) {
    const top = k * BAND_H + 1, bot = (k + 1) * BAND_H - 1;

    /* 1) Salas del ala dentro de su banda */
    const wantRooms = 5 + (rng() < 0.5 ? 1 : 0);
    const rooms = [];
    let tries = 0;
    while (rooms.length < wantRooms && tries++ < 3000) {
      const w = 3 + Math.floor(rng() * 3), h = 3 + Math.floor(rng() * 3);
      const x = 1 + Math.floor(rng() * (MW - w - 2));
      const y = top + Math.floor(rng() * (bot - h - top + 2));
      if (rooms.some(r => x < r.x + r.w + 1 && x + w + 1 > r.x && y < r.y + r.h + 1 && y + h + 1 > r.y)) continue;
      rooms.push({ x, y, w, h, cx: x + (w >> 1), cy: y + (h >> 1) });
    }
    if (!rooms.length) rooms.push({ x: 9, y: top + 4, w: 5, h: 5, cx: 11, cy: top + 6 });
    rooms.sort((a, b) => a.cy - b.cy || a.cx - b.cx);
    for (const r of rooms) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) carve(x, y);
    const corridor = (a, b) => {
      if (rng() < 0.5) {
        for (let x = Math.min(a.cx, b.cx); x <= Math.max(a.cx, b.cx); x++) carve(x, a.cy);
        for (let y = Math.min(a.cy, b.cy); y <= Math.max(a.cy, b.cy); y++) carve(b.cx, y);
      } else {
        for (let y = Math.min(a.cy, b.cy); y <= Math.max(a.cy, b.cy); y++) carve(a.cx, y);
        for (let x = Math.min(a.cx, b.cx); x <= Math.max(a.cx, b.cx); x++) carve(x, b.cy);
      }
    };
    for (let i = 1; i < rooms.length; i++) corridor(rooms[i - 1], rooms[i]);
    const spawnK = { x: rooms[0].cx, y: rooms[0].cy };
    const lastK = { x: rooms[rooms.length - 1].cx, y: rooms[rooms.length - 1].cy };

    /* 2) Compuerta de entrada al ala k (k >= 1) + pasillo de entrada + pasillo de salida del ala anterior */
    let gate = null;
    if (k > 0) {
      const brow = k * BAND_H;
      const gx = 2 + Math.floor(rng() * (MW - 4));
      for (let yy = brow; yy <= spawnK.y; yy++) carve(gx, yy);
      for (let xx = Math.min(gx, spawnK.x); xx <= Math.max(gx, spawnK.x); xx++) carve(xx, spawnK.y);
      for (let yy = prevLast.y; yy <= brow - 1; yy++) carve(gx, yy);
      for (let xx = Math.min(gx, prevLast.x); xx <= Math.max(gx, prevLast.x); xx++) carve(xx, prevLast.y);
      const wallV = 1 + Math.floor(rng() * 4);
      grid[brow * MW + gx] = wallV; // cerrada hasta que se selle el ala anterior
      gate = { x: gx, y: brow, wing: k, idx: brow * MW + gx, wall: wallV, open: false };
      fl.wings[k - 1].gateOut = gate;
      fl.gates.push(gate);
    }

    /* 3) Celdas de suelo del ala */
    const cellsBand = [];
    for (let y = top; y <= bot; y++) for (let x = 1; x < MW - 1; x++) if (grid[y * MW + x] === 0) cellsBand.push({ x, y });

    /* 4) Sellos (3–4 por ala), con su glifo y su orden en la secuencia del ala */
    const N = 3 + (rng() < 0.5 ? 1 : 0);
    const cand = shuffle(cellsBand.filter(c => cheb(c, spawnK) >= 3 && cheb(c, lastK) >= 1), rng);
    const puzzleCells = [];
    for (const c of cand) { if (puzzleCells.length >= N) break; if (puzzleCells.every(p => Math.hypot(p.x - c.x, p.y - c.y) >= 2.0)) puzzleCells.push(c); }
    for (const c of cand) { if (puzzleCells.length >= N) break; if (!puzzleCells.some(p => p.x === c.x && p.y === c.y)) puzzleCells.push(c); }
    const M = Math.min(N, puzzleCells.length, party.length);
    const types = shuffle(PUZZLE_TYPES.filter(t => party.includes(PUZZLE_DEFS[t].hero)), rng).slice(0, M);
    const glyphs = shuffle(PUZZLE_GLYPHS, rng).slice(0, M);
    const orders = shuffle([...Array(M).keys()], rng);
    const wingPuzzles = [];
    for (let i = 0; i < M; i++) {
      const c = puzzleCells[i];
      const p = { id: fl.puzzles.length, wing: k, x: c.x, y: c.y, type: types[i], glyph: glyphs[i], order: orders[i], solved: false };
      fl.puzzles.push(p); wingPuzzles.push(p);
    }
    const sequence = new Array(M).fill('?');
    for (const p of wingPuzzles) sequence[p.order] = p.glyph;

    /* 5) Escalera (solo en el último ala) y guardián del ala */
    const exitCell = k === wings - 1 ? { x: lastK.x, y: lastK.y } : null;
    const gType = k === wings - 1 ? guardianFor(n).key : wingGuardianType(n, k);
    const roomCells = [];
    const lr = rooms[rooms.length - 1];
    for (let y = lr.y; y < lr.y + lr.h; y++) for (let x = lr.x; x < lr.x + lr.w; x++) {
      if (grid[y * MW + x] !== 0) continue;
      if (exitCell && x === exitCell.x && y === exitCell.y) continue;
      if (wingPuzzles.some(p => p.x === x && p.y === y)) continue;
      roomCells.push({ x, y });
    }
    const gCell = roomCells.length ? roomCells[Math.floor(rng() * roomCells.length)]
      : (exitCell ? { x: exitCell.x, y: exitCell.y - 1 } : { x: lastK.x, y: lastK.y });
    const gObj = { type: gType, x: gCell.x, y: gCell.y, wing: k };
    fl.guardians.push(gObj);

    /* 6) Enemigos del ala (todos caen en 2 golpes) */
    const plan = wingEnemyPlan(n, k, rng);
    const eCand = shuffle(cellsBand.filter(c =>
      cheb(c, spawnK) >= 4 && cheb(c, lastK) >= 2 &&
      !(c.x === gCell.x && c.y === gCell.y) && !(exitCell && c.x === exitCell.x && c.y === exitCell.y) &&
      wingPuzzles.every(p => Math.hypot(p.x - c.x, p.y - c.y) >= 0.8)), rng);
    const eCells = [];
    for (const c of eCand) { if (eCells.length >= plan.length) break; if (eCells.every(e => Math.hypot(e.x - c.x, e.y - c.y) >= 1.0)) eCells.push(c); }
    for (const c of eCand) { if (eCells.length >= plan.length) break; if (!eCells.some(e => e.x === c.x && e.y === c.y)) eCells.push(c); }
    for (let i = 0; i < Math.min(plan.length, eCells.length); i++) fl.enemies.push({ type: plan[i], x: eCells[i].x, y: eCells[i].y, wing: k });

    fl.wings.push({
      idx: k, top, bot, spawn: spawnK, gate, gateOut: null, exit: exitCell,
      puzzles: wingPuzzles, sequence, sequenceLen: M, guardian: gObj, guardianType: gType
    });
    if (k === wings - 1) fl.exit = { x: exitCell.x, y: exitCell.y, room: lr };
    prevLast = lastK;
  }

  fl.spawn = fl.wings[0].spawn;
  fl.guardian = fl.wings[fl.wings.length - 1].guardian;
  fl.sequence = fl.wings[0].sequence;
  fl.sequenceLen = fl.wings[0].sequenceLen;
  return fl;
}

/* Celdas alcanzables desde (sx, sy) (las compuertas cerradas son muro). */
function reachableFrom(fl, sx, sy) {
  const seen = new Uint8Array(fl.MW * fl.MH);
  const qx = [sx], qy = [sy]; seen[sy * fl.MW + sx] = 1;
  let head = 0;
  while (head < qx.length) {
    const x = qx[head], y = qy[head]; head++;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= fl.MW || ny >= fl.MH) continue;
      const i = ny * fl.MW + nx;
      if (seen[i] || fl.grid[i] !== 0) continue;
      seen[i] = 1; qx.push(nx); qy.push(ny);
    }
  }
  return seen;
}

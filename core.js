/* La Mazmorra — estado, HUD, audio, interacción y sangre */
'use strict';

const G = {
  mode: 'menu', floorN: 1, fl: null, player: { x: 1, y: 1, a: 0 },
  heroes: [], active: 0, enemies: [], guardian: null, projectiles: [], fx: [], tracers: [],
  spirit: null, time: 0, floorTime: 0, kills: 0, nextPuzzleIdx: 0, exitOpen: false,
  damageFlash: 0, drainPulse: 0, exitHintCd: 0, lastLatchToast: -99, almaFloatT: 0, almaFloatText: '',
  keys: {}, kick: [0, 0, 0, 0], auto: false, noLock: false, usingLock: false, hintText: '',
  cardEls: [], testMode: false, autoField: null, autoFieldT: 0, autoGoalKey: '', autoWait: 0, demoSealed: 0,
  /* dificultad, 3 héroes por partida (3 jugadores), bots idiotas/coop y alas */
  difficulty: 'extrema', party: DEFAULT_PARTY.slice(), bots: 0, coop: false,
  wingIdx: 0, wingsSealed: 0, wingRT: [], net: null
};

const $ = id => document.getElementById(id);
const fmtTime = s => { s = Math.max(0, Math.floor(s)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

/* ---------- Audio sintetizado (sin archivos externos) ---------- */
let AC = null;
function tone(freq, dur, type, vol, slide) {
  try {
    if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === 'suspended') AC.resume();
    const o = AC.createOscillator(), g = AC.createGain(), now = AC.currentTime;
    o.type = type || 'square'; o.frequency.setValueAtTime(freq, now);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), now + dur);
    g.gain.setValueAtTime(vol || 0.045, now); g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    o.connect(g); g.connect(AC.destination); o.start(now); o.stop(now + dur + 0.02);
  } catch (e) { /* sin audio */ }
}
function sfx(name) {
  if (typeof netOnSfx === 'function') netOnSfx(name);
  switch (name) {
    case 'swing': tone(300, 0.12, 'sawtooth', 0.035, 110); break;
    case 'arcano': tone(620, 0.16, 'sine', 0.05, 280); break;
    case 'daga': tone(460, 0.1, 'triangle', 0.045, 220); break;
    case 'arcabuz': tone(170, 0.16, 'square', 0.08, 45); tone(900, 0.05, 'triangle', 0.05, 300); break;
    case 'descarga': tone(130, 0.24, 'sawtooth', 0.08, 40); tone(700, 0.08, 'square', 0.05, 200); break;
    case 'fuego': tone(150, 0.32, 'sawtooth', 0.07, 55); break;
    case 'paja': tone(380, 0.2, 'triangle', 0.055, 180); break;
    case 'hit': tone(150, 0.08, 'square', 0.055, 85); break;
    case 'kill': tone(95, 0.24, 'sawtooth', 0.075, 38); break;
    case 'hurt': tone(210, 0.2, 'sawtooth', 0.08, 65); break;
    case 'fall': tone(260, 0.5, 'sawtooth', 0.09, 45); break;
    case 'heal': tone(520, 0.3, 'sine', 0.06, 880); tone(780, 0.35, 'sine', 0.04, 1170); break;
    case 'solve': tone(660, 0.16, 'triangle', 0.07, 990); tone(990, 0.22, 'sine', 0.05, 1320); break;
    case 'error': tone(190, 0.22, 'square', 0.06, 110); break;
    case 'deny': tone(140, 0.09, 'square', 0.04, 110); break;
    case 'latch': tone(100, 0.45, 'sawtooth', 0.09, 50); tone(420, 0.2, 'triangle', 0.05, 160); break;
    case 'open': tone(330, 0.25, 'sine', 0.07, 660); tone(660, 0.5, 'sine', 0.06, 990); break;
    case 'mark': tone(740, 0.1, 'square', 0.045, 980); break;
    case 'invoke': tone(240, 0.5, 'sine', 0.07, 720); tone(480, 0.4, 'triangle', 0.04, 960); break;
    case 'teleport': tone(520, 0.35, 'sine', 0.06, 140); break;
    case 'enemyshot': tone(220, 0.18, 'triangle', 0.04, 120); break;
    case 'boss': tone(75, 0.7, 'sawtooth', 0.08, 42); tone(150, 0.4, 'square', 0.04, 90); break;
    case 'click': tone(600, 0.05, 'triangle', 0.035); break;
    case 'win': tone(440, 0.25, 'sine', 0.07, 660); setTimeout(() => tone(660, 0.3, 'sine', 0.07, 880), 180); setTimeout(() => tone(880, 0.6, 'sine', 0.07, 1320), 380); break;
    default: break;
  }
}

/* ---------- Avisos y HUD ---------- */
let toastTimer = null;
function toast(msg, ms) {
  const el = $('toast'); if (!el) return;
  try { el.textContent = msg; el.classList.add('show'); } catch (e) { /* sin HUD */ }
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2200);
  if (typeof netOnToast === 'function') netOnToast(msg, ms || 2200);
}
function show(id) { const el = $(id); if (el) el.classList.add('on'); }
function hide(id) { const el = $(id); if (el) el.classList.remove('on'); }
function hideAllOverlays() { ['startScreen', 'pauseScreen', 'floorScreen', 'defeatScreen', 'victoryScreen'].forEach(hide); }

/* Tarjetas de héroe: solo los 3 héroes de la partida (clases elegidas en G.party). */
function buildHeroCards() {
  const wrap = $('heroCards'); if (!wrap) return; wrap.innerHTML = '';
  const party = (Array.isArray(G.party) && G.party.length === 3) ? G.party : DEFAULT_PARTY;
  G.cardEls = party.map((cls, i) => {
    const d = HEROES[cls];
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'hero-card'; el.style.setProperty('--accent', d.color);
    el.title = `Cambiar a ${d.name} (tecla ${i + 1})`;
    el.innerHTML = `<div class="hc-top"><span class="hc-key">${i + 1}</span><span class="hc-name">${d.name}</span><span class="hc-blood" title="Grupo sanguíneo">${d.blood}</span></div>
      <div class="hc-hp"><div class="hc-hp-fill"></div></div>
      <div class="hc-bottom"><span class="hc-hpnum"></span><span class="hc-res"></span></div>
      <div class="hc-state"></div>`;
    el.addEventListener('click', () => {
      if (G.mode !== 'play' || G.auto) return;
      const h = G.heroes[i];
      if (h && h.bot) { toast(`${h.name} lo lleva un bot aliado idiota: no puedes manejarlo.`, 2000); sfx('deny'); return; }
      switchHero(i);
    });
    wrap.appendChild(el);
    return { el, hpFill: el.querySelector('.hc-hp-fill'), hpNum: el.querySelector('.hc-hpnum'), res: el.querySelector('.hc-res'), state: el.querySelector('.hc-state') };
  });
}

function updateHudStatic() {
  if (!G.fl) return;
  const d = diffCfg();
  $('floorLabel').textContent = `PISO ${G.floorN} / ${TOTAL_FLOORS} · ${G.fl.name}`;
  $('floorLabel').title = G.fl.wingsTotal > 1 ? `${G.fl.wingsTotal} alas en este piso` : '';
  $('guardianChip').textContent = `Guardián: ${G.guardian ? G.guardian.name : ''}`;
  document.body.classList.toggle('deep', G.floorN >= 400);
  const wc = $('wingChip');
  if (wc) {
    wc.textContent = G.fl.wingsTotal > 1 ? `ALA ${G.wingIdx + 1}/${G.fl.wingsTotal}` : '';
    wc.style.display = G.fl.wingsTotal > 1 ? '' : 'none';
  }
  const dl = $('diffChip');
  if (dl) { dl.textContent = d.oneShot ? 'EXTRA EXTREMA · 1 GOLPE' : d.name.toUpperCase(); dl.className = 'diff-chip d-' + d.key; }
  const lb = $('leechBanner');
  if (lb) lb.textContent = d.oneShot
    ? 'SANGUIJUELA ADHERIDA · EN EXTRA EXTREMA TE MATA AL INSTANTE'
    : 'SANGUIJUELA ADHERIDA · DRENA 25 % DE TU VIDA MÁXIMA POR SEGUNDO';
  if (typeof netHudChip === 'function') netHudChip();
}

function updateObjective() {
  if (!G.fl) return;
  const w = currentWing(); if (!w) return;
  const seq = $('sequence'); seq.innerHTML = '';
  w.sequence.forEach((g, i) => {
    const s = document.createElement('span');
    s.className = 'seq-glyph' + (i < G.nextPuzzleIdx ? ' done' : i === G.nextPuzzleIdx ? ' next' : '');
    s.textContent = i < G.nextPuzzleIdx ? g + '✓' : g;
    s.title = i < G.nextPuzzleIdx ? 'Sello resuelto' : i === G.nextPuzzleIdx ? 'Siguiente en la secuencia' : 'Pendiente';
    seq.appendChild(s);
  });
  $('guardianChip').textContent = `Guardián: ${G.guardian.name} ${G.guardian.alive ? '●●' : '✓'}`;
  $('guardianChip').classList.toggle('dead', !G.guardian.alive);
  updateHudStatic();
}

function updateHud() {
  if (!G.fl || !G.cardEls.length) return;
  const st = $('statsLabel');
  st.textContent = `Bajas ${G.kills} · ${fmtTime(G.floorTime)}${G.auto ? ' · AUTO' : ''}`;
  const demoBar = $('demoBar');
  if (demoBar) {
    const inDemo = !!G.auto && !G.testMode;
    demoBar.classList.toggle('on', inDemo);
    document.body.classList.toggle('demo-on', inDemo);
    if (G.auto) {
      const dt = $('demoText');
      const modo = diffCfg().oneShot ? ' · EXTRA EXTREMA (1 golpe)' : '';
      if (dt) dt.textContent = `el bot genio juega el piso ${G.floorN} / ${TOTAL_FLOORS}${modo} (demo del piso 1)${G.demoSealed ? ` · ${G.demoSealed} sellado${G.demoSealed > 1 ? 's' : ''}` : ''}`;
    }
  }
  let leech = false;
  for (const e of G.enemies) if (e.alive && e.latched) { leech = true; break; }
  $('leechBanner').classList.toggle('on', leech);
  for (let i = 0; i < G.heroes.length; i++) {
    const h = G.heroes[i], c = G.cardEls[i]; if (!c) continue;
    c.el.classList.toggle('active', i === G.active && h.alive);
    c.el.classList.toggle('fallen', !h.alive);
    c.el.classList.toggle('bot', !!h.bot);
    c.hpFill.style.width = `${clamp(h.hp / h.maxHp * 100, 0, 100)}%`;
    c.hpNum.textContent = `${Math.ceil(Math.max(0, h.hp))}/${h.maxHp}`;
    c.res.textContent = `${h.resName} ${'●'.repeat(h.res)}${'○'.repeat(Math.max(0, h.resMax - h.res))}`;
    c.res.classList.toggle('full', h.res >= h.resMax);
    const online = !!(G.net && G.net.active);
    let ctrl = '';
    if (h.bot) ctrl = 'BOT IDIOTA';
    else if (online) ctrl = i === G.net.slot ? ('TÚ' + (G.net.names && G.net.names[i] ? ' · ' + G.net.names[i] : '')) : ((G.net.names && G.net.names[i]) || '');
    else ctrl = G.coop && i === 1 ? 'J2' : '';
    c.state.textContent = !h.alive ? 'DERRIBADO' : (ctrl ? ctrl + (i === G.active ? ' · ACTIVO' : '') : (i === G.active ? 'ACTIVO' : ''));
  }
  const hint = $('hint');
  if (hint.textContent !== G.hintText) hint.textContent = G.hintText;
}

/* ---------- Héroes y movimiento ---------- */
function makeHeroes(almas, party) {
  party = (Array.isArray(party) && party.length === 3) ? party : DEFAULT_PARTY;
  return party.map((cls, i) => {
    const d = HEROES[cls];
    return {
      ...d, idx: i, cls, key: String(i + 1), hp: d.maxHp, maxHp: d.maxHp,
      res: cls === 2 ? almas : 2, resMax: d.resMax, alive: true,
      c1: 0, c2: 0, cF: 0, cR: 0, regenT: d.regen || 0, bot: false,
      bThink: 1 + Math.random() * 1.5
    };
  });
}
function heroSlot(cls) { return G.heroes.findIndex(h => h.cls === cls); }
function almasCount() { const m = G.heroes.find(h => h.cls === 2); return m ? m.res : 0; }

/* Asigna bots (idiotas) a los últimos héroes del grupo; el Jugador 2 (coop) lleva el 2.º héroe. */
function assignControllers() {
  if (typeof netAssignControllers === 'function' && netAssignControllers()) return;
  const n = G.heroes.length;
  for (const h of G.heroes) h.bot = false;
  if (!n) return;
  let left = clamp(G.bots | 0, 0, 2);
  const coop = !!G.coop;
  for (let i = n - 1; i >= 1 && left > 0; i--) {
    if (coop && i === 1) continue;
    G.heroes[i].bot = true; left--;
  }
  if (coop && G.heroes[1]) G.heroes[1].bot = false;
}

function wallAt(fl, x, y) {
  const mx = Math.floor(x), my = Math.floor(y);
  if (mx < 0 || my < 0 || mx >= fl.MW || my >= fl.MH) return true;
  return fl.grid[my * fl.MW + mx] > 0;
}
function canStand(fl, x, y, r) {
  return !wallAt(fl, x - r, y - r) && !wallAt(fl, x + r, y - r) && !wallAt(fl, x - r, y + r) && !wallAt(fl, x + r, y + r);
}
function moveEntity(ent, dx, dy, r) {
  const fl = G.fl;
  if (canStand(fl, ent.x + dx, ent.y, r)) ent.x += dx;
  if (canStand(fl, ent.x, ent.y + dy, r)) ent.y += dy;
}

function switchHero(i) {
  if (G.mode !== 'play') return;
  if (G.net && G.net.active) { toast('En partida online cada jugador lleva su propio héroe (el tuyo va marcado como «TÚ»).', 2000); sfx('deny'); return; }
  const h = G.heroes[i]; if (!h) return;
  if (h.bot) { toast(`${h.name} lo lleva un bot aliado idiota.`, 1400); sfx('deny'); return; }
  if (!h.alive) { toast(`${h.name} está Derribado.${h.cls !== 1 ? ' El Mago puede levantarlo con Sutura arcana (F).' : ' Cámbiale a otro héroe y reanímalo con E.'}`, 1900); sfx('deny'); return; }
  if (i === G.active) return;
  G.active = i; sfx('click'); updateHud();
}

/* ---------- Partículas ---------- */
function addFx(x, y, vx, vy, color, life, size, z, vz) {
  if (G.fx.length > 320) return;
  G.fx.push({ x, y, vx, vy, color, life, maxLife: life, size: size || 0.055, z: z || 0.4, vz: vz || 0 });
}
function burst(x, y, color, n, power) {
  power = power || 2;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, s = (0.3 + Math.random() * 0.7) * power;
    addFx(x, y, Math.cos(a) * s, Math.sin(a) * s, color, 0.35 + Math.random() * 0.35, 0.045 + Math.random() * 0.05, 0.25 + Math.random() * 0.35, 0.4 + Math.random() * 1.2);
  }
}
function updateFx(dt) {
  for (let i = G.fx.length - 1; i >= 0; i--) {
    const f = G.fx[i];
    f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt; f.vz -= 1.9 * dt; f.life -= dt;
    if (f.life <= 0 || f.z < -0.05) G.fx.splice(i, 1);
  }
}

/* ---------- Daño, caída y drenaje de sangre ---------- */
/* Siguiente héroe en pie después de `from` (orden circular), o -1 si no queda ninguno. */
function nextLivingSlot(from) {
  for (let k = 1; k <= G.heroes.length; k++) { const i = (from + k) % G.heroes.length; if (G.heroes[i].alive) return i; }
  return -1;
}
/* En online el daño va rotando entre los héroes en pie para que todos reciban su parte. */
function netAdvanceFront(h) {
  if (!G.net) return;
  const n = nextLivingSlot(h.idx);
  if (n >= 0) G.net.frontSlot = n;
}
function heroFalls(h, cause) {
  if (!h.alive) return;
  h.hp = 0; h.alive = false; sfx('fall');
  const alive = G.heroes.filter(x => x.alive);
  toast(cause === 'sanguijuela' ? `¡${h.name} se desangra por la sanguijuela y cae Derribado!` : `${h.name} cae Derribado.`, 2200);
  if (G.net && G.net.active) {
    if (G.net.frontSlot === h.idx) { const n = nextLivingSlot(h.idx); if (n >= 0) G.net.frontSlot = n; }
    if (!alive.length) defeat();
    return;
  }
  if (!alive.length) { defeat(); return; }
  if (G.active === h.idx) {
    let n = h.idx; do { n = (n + 1) % G.heroes.length; } while (!G.heroes[n].alive);
    G.active = n;
  }
}

/* Daño a un héroe. En Extrema resta el daño; en Extra Extrema (oneShot) cualquier golpe lo derriba. */
function hurtActive(dmg) {
  if (G.mode !== 'play') return;
  const online = !!(G.net && G.net.active);
  let h;
  if (online) {
    let hi = G.net.frontSlot | 0;
    if (hi < 0 || hi >= G.heroes.length || !G.heroes[hi] || !G.heroes[hi].alive) hi = G.heroes.findIndex(x => x.alive);
    if (hi < 0) return;
    h = G.heroes[hi];
  } else {
    h = G.heroes[G.active];
    if (!h || !h.alive) { h = G.heroes.find(x => x.alive); if (!h) return; G.active = h.idx; }
  }
  if (diffCfg().oneShot) h.hp = 0; else h.hp -= dmg;
  G.damageFlash = Math.min(1, G.damageFlash + 0.5); sfx('hurt');
  if (h.hp <= 0) heroFalls(h, 'danio');
  if (online) netAdvanceFront(h);
}

/* Cada sanguijuela adherida quita 25 % de la Vida máxima del héroe objetivo por segundo.
   En Extra Extrema (oneShot) la sanguijuela adherida lo mata al instante. */
function updateDrain(dt) {
  let any = false;
  const d = diffCfg();
  for (const e of G.enemies) {
    if (!e.alive || !e.latched) continue;
    any = true;
    let h;
    if (G.net && G.net.active) {
      let hi = G.net.frontSlot | 0;
      if (hi < 0 || hi >= G.heroes.length || !G.heroes[hi] || !G.heroes[hi].alive) hi = G.heroes.findIndex(x => x.alive);
      if (hi < 0) break;
      G.net.frontSlot = hi; h = G.heroes[hi];
    } else {
      h = G.heroes[G.active];
      if (!h || !h.alive) h = G.heroes.find(x => x.alive);
      if (!h) break;
    }
    if (d.oneShot) { h.hp = 0; heroFalls(h, 'sanguijuela'); break; }
    h.hp -= (e.def.drain || 0.25) * h.maxHp * dt;
    if (h.hp <= 0) heroFalls(h, 'sanguijuela');
  }
  if (any) G.drainPulse = 1; else G.drainPulse = Math.max(0, G.drainPulse - dt * 2.5);
}

/* ---------- Alas: una cadena de mini-mazmorras por piso (40 alas = ~5 horas) ---------- */
function currentWing() { return G.fl && G.fl.wings ? G.fl.wings[G.wingIdx] : null; }
function wingIndexAtY(y) {
  if (!G.fl || !G.fl.wings) return 0;
  return clamp(Math.floor((y - 1) / BAND_H), 0, G.fl.wings.length - 1);
}
function spawnWing(k) {
  const fl = G.fl, rt = G.wingRT[k];
  if (!rt.spawned) {
    rt.spawned = true;
    const dcfg = diffCfg(), ehp = dcfg.enemyHp || ENEMY_HITS;
    const es = [];
    fl.enemies.forEach((sp, i) => {
      if (sp.wing !== k) return;
      const d = ENEMIES[sp.type];
      es.push({ type: sp.type, def: d, name: d.name, x: sp.x + 0.5, y: sp.y + 0.5, hp: ehp, alive: true, awake: false, latched: false,
        hitFlash: 0, deathT: 0, cd: 0.5 + ((i * 0.37) % 1.0), bob: i * 1.7, stun: 0, markedUntil: 0, isGuardian: false, radius: d.radius, hasSoul: d.hasSoul, tpCd: 0, announced: false, wing: k });
    });
    const gd = GUARDIANS[fl.wings[k].guardianType], gs = fl.guardians[k];
    rt.guardian = { type: gd.key, def: gd, name: gd.name, x: gs.x + 0.5, y: gs.y + 0.5, hp: ehp, alive: true, awake: false, latched: false,
      hitFlash: 0, deathT: 0, cd: 1.2, bob: 3.3, stun: 0, markedUntil: 0, isGuardian: true, radius: gd.radius, hasSoul: gd.hasSoul, tpCd: 0, announced: false, wing: k };
    es.push(rt.guardian);
    rt.enemies = es;
  }
  G.enemies = rt.enemies; G.guardian = rt.guardian;
  const w = fl.wings[k]; let idx = 0;
  while (idx < w.puzzles.length && w.puzzles.some(p => p.order === idx && p.solved)) idx++;
  G.nextPuzzleIdx = idx;
  G.exitOpen = !!w.sealed && k === fl.wings.length - 1;
  G.wingsSealed = fl.wings.filter(x => x.sealed).length;
}
/* Al cruzar de banda (o al abrirse una compuerta) se activa el ala correspondiente a la altura del escuadrón. */
function syncWing() {
  if (!G.fl || G.mode !== 'play' || !G.fl.wings) return;
  const k = wingIndexAtY(G.player.y);
  if (k === G.wingIdx) return;
  G.wingIdx = k; G.spirit = null; G.autoField = null; G.autoGoalKey = ''; G.autoFieldT = 0;
  spawnWing(k);
  if (!G.fl.wings[k].sealed) toast(`Ala ${k + 1} de ${G.fl.wings.length} — ${G.guardian.name}`, 2200);
  updateObjective(); updateHint();
}

/* ---------- Puzzles (por ala) ---------- */
function nextOrderedPuzzle() {
  const w = currentWing(); if (!w) return null;
  return w.puzzles.find(p => p.order === G.nextPuzzleIdx && !p.solved) || null;
}
function resetPuzzleProgress() {
  const w = currentWing(); if (!w) return;
  w.puzzles.forEach(p => { p.solved = false; });
  G.nextPuzzleIdx = 0; updateObjective();
}
function updateExitOpen(silent) {
  const fl = G.fl, w = currentWing(); if (!fl || !w) return;
  const done = G.nextPuzzleIdx >= w.puzzles.length && !!G.guardian && !G.guardian.alive;
  if (done && !w.sealed) {
    w.sealed = true;
    const gate = w.gateOut;
    if (gate) { fl.grid[gate.idx] = 0; gate.open = true; }
    sfx('open'); burst((gate ? gate.x : fl.exit.x) + 0.5, (gate ? gate.y : fl.exit.y) + 0.5, '#ffd77a', 30, 2.6);
    if (!silent) toast(gate ? `«Ala ${w.idx + 1} de ${fl.wings.length} sellada.» La compuerta cede.` : '«La escalera se abre. El sello del piso cede.»', 2600);
  }
  G.wingsSealed = fl.wings.filter(x => x.sealed).length;
  G.exitOpen = !!w.sealed && w.idx === fl.wings.length - 1;
}
function nearestPuzzle(maxDist, cone) {
  maxDist = maxDist || 2.7; cone = cone || 1.45;
  const w = currentWing(); if (!w) return null;
  let best = null, bd = 1e9;
  for (const p of w.puzzles) {
    if (p.solved) continue;
    const dx = p.x + 0.5 - G.player.x, dy = p.y + 0.5 - G.player.y, d = Math.hypot(dx, dy);
    if (d > maxDist) continue;
    const da = Math.abs(angNorm(Math.atan2(dy, dx) - G.player.a));
    if (da > cone && d > 0.9) continue;
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

/* Reanimar al Mago: si está Derribado, otro héroe puede levantarlo con E. */
function reviveMago() {
  const mi = heroSlot(1); if (mi < 0) return false;
  const m = G.heroes[mi]; if (!m || m.alive) return false;
  m.alive = true; m.hp = Math.min(m.maxHp, 8); sfx('heal');
  burst(G.player.x, G.player.y, '#9af0b0', 18, 2.2);
  toast(`Reanimación: ${m.name} vuelve en pie con ${m.hp} de Vida.`, 2000);
  return true;
}
/* heroIdx opcional: los bots también intentan resolver sus estaciones. */
function interact(heroIdx) {
  if (typeof netClientAction === 'function' && netClientAction('interact', heroIdx)) return false;
  if (G.mode !== 'play') return false;
  const hi = (typeof heroIdx === 'number') ? heroIdx : G.active;
  const h = G.heroes[hi]; if (!h || !h.alive) return false;
  const w = currentWing(); if (!w) return false;
  /* Prioridad absoluta: si el Mago está Derribado, cualquier otro héroe lo reanima con E. */
  const mi = heroSlot(1);
  if (mi >= 0 && !G.heroes[mi].alive && hi !== mi) return reviveMago();
  const p = nearestPuzzle();
  if (!p) { if (hi === G.active) { toast('No hay nada que resolver aquí. Busca los glifos de la secuencia.', 1400); sfx('deny'); } return false; }
  const def = PUZZLE_DEFS[p.type];
  if (def.hero !== h.cls) { if (hi === G.active) { sfx('deny'); toast(def.hint, 2400); } return false; }
  if (p.order !== G.nextPuzzleIdx) {
    resetPuzzleProgress(); sfx('error'); G.damageFlash = Math.max(G.damageFlash, 0.35);
    toast(`«La secuencia se rompe.» Empieza de nuevo: ${w.sequence.join(' → ')}`, 2800);
    return false;
  }
  p.solved = true; G.nextPuzzleIdx++; G.hintText = '';
  sfx('solve'); burst(p.x + 0.5, p.y + 0.5, def.color, 26, 2.4);
  const total = w.puzzles.length;
  const phrase = p.type === 'altar' ? '«Anima, sanguis et terra…» — ' : '';
  if (G.nextPuzzleIdx >= total) toast(`${phrase}${def.verb}: sello ${p.glyph} ✓. ¡Secuencia del ala completa!`, 2600);
  else toast(`${phrase}${def.verb}: sello ${p.glyph} ✓ (${G.nextPuzzleIdx}/${total}). Siguiente: ${w.sequence[G.nextPuzzleIdx]}`, 2400);
  updateExitOpen(); updateObjective();
  return true;
}
function updateHint() {
  let t = '';
  const leeching = G.enemies.some(e => e.alive && e.latched);
  const p = nearestPuzzle(2.9, 1.2);
  if (!G.heroes.length) return;
  const h = G.heroes[G.active];
  const mi = heroSlot(1);
  const magoDown = mi >= 0 && !G.heroes[mi].alive;
  if (magoDown && !h.bot && G.active !== mi) {
    t = '[E] Reanimar al Mago — está Derribado y nadie más puede curar.';
  } else if (p) {
    const def = PUZZLE_DEFS[p.type];
    const slot = heroSlot(def.hero), sh = slot >= 0 ? G.heroes[slot] : null;
    if (sh && sh.bot) t = `${def.name} ${p.glyph}: la lleva ${sh.name} (bot idiota) — acércate y ten paciencia.`;
    else if (def.hero === h.cls) t = `[E] ${def.verb} — ${def.name} ${p.glyph}${p.order !== G.nextPuzzleIdx ? ' (¡no es el siguiente glifo!)' : ''}`;
    else t = `${def.name} ${p.glyph}: pulsa ${slot + 1} y luego E — ${def.hint}`;
  } else if (leeching) {
    t = diffCfg().oneShot ? '¡Sanguijuela adherida! En Extra Extrema te mata al instante: no dejes que se pegue.' : '¡Sanguijuela adherida! Drena 25 % de tu Vida máxima por segundo: cámbiale al Guerrero y córtala de 2 golpes.';
  } else {
    const d = HEROES[h.cls];
    const extra = d.id === 'macumbero' ? ' · R Espíritu guardián (2)' : '';
    t = `${d.name}: clic izq. ${d.primary} · clic der. ${d.secondary} · F ${d.utility}${extra} · E interactuar`;
  }
  if (t !== G.hintText) G.hintText = t;
}

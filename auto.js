/* La Mazmorra — movimiento del jugador, bots aliados (idiotas) y bot de la demo (genio) */
'use strict';

function applyPlayerMove(dx, dy) {
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 0.1));
  for (let s = 0; s < steps; s++) moveEntity(G.player, dx / steps, dy / steps, 0.26);
}

function updatePlayer(dt) {
  const pl = G.player;
  if (G.auto) autoPlay(dt);
  else {
    const k = G.keys;
    let turn = 0; if (k.ArrowLeft) turn -= 1; if (k.ArrowRight) turn += 1;
    pl.a = angNorm(pl.a + turn * 2.6 * dt);
    const fwd = ((k.KeyW || k.ArrowUp) ? 1 : 0) - ((k.KeyS || k.ArrowDown) ? 1 : 0);
    const str = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0);
    const online = !!(G.net && G.net.active);
    const ownAlive = !online || !!(G.heroes[G.net.slot] && G.heroes[G.net.slot].alive);
    if ((fwd || str) && ownAlive) {
      const sp = 2.75 * dt, ax = Math.cos(pl.a), ay = Math.sin(pl.a);
      applyPlayerMove((ax * fwd - ay * str) * sp, (ay * fwd + ax * str) * sp);
    }
    /* En online, el anfitrión simula también el empuje de sus amigos sobre el escuadrón. */
    if (online && typeof netApplyRemoteInputs === 'function') netApplyRemoteInputs(dt);
    botsThink(dt);
  }
  for (let i = 0; i < G.kick.length; i++) if (G.kick[i] > 0) G.kick[i] = Math.max(0, G.kick[i] - dt * 4.5);
}

/* ---------- Bots aliados ----------
   - En la DEMO («Ver cómo juega», G.auto) el bot es un GENIO: apunta bien, marca, usa habilidades,
     resuelve los sellos y encadena alas (ver autoPlay).
   - Cuando juegas TÚ (bots aliados), son IDIOTAS: reaccionan tarde, apuntan fatal, se distraen,
     casi no usan habilidades y tardan mucho en resolver su sello (pero no bloquean la partida). */
function botsThink(dt) {
  if (!G.fl || G.mode !== 'play') return;
  const pl = G.player;
  const mi = heroSlot(1);
  for (const h of G.heroes) {
    if (!h.bot || !h.alive) continue;
    h.bThink = (h.bThink || 0) - dt;
    if (h.bThink > 0) continue;
    h.bThink = 1.1 + Math.random() * 1.9;
    const i = h.idx;
    /* Si el Mago está Derribado, a veces el bot se acuerda de reanimarlo. */
    if (mi >= 0 && !G.heroes[mi].alive && h.cls !== 1 && Math.random() < 0.35) {
      withHero(i, null, () => interact(i)); continue;
    }
    /* Sello del ala: si es de su clase y está cerca, lo intenta... si se acuerda (45 %). */
    const w = currentWing();
    const op = w ? nextOrderedPuzzle() : null;
    if (op && PUZZLE_DEFS[op.type].hero === h.cls && Math.hypot(op.x + 0.5 - pl.x, op.y + 0.5 - pl.y) < 2.3 && Math.random() < 0.45) {
      const ang = Math.atan2(op.y + 0.5 - pl.y, op.x + 0.5 - pl.x);
      withHero(i, ang, () => interact(i));
      continue;
    }
    /* Se distrae y no hace nada (30 %). */
    if (Math.random() < 0.3) continue;
    const reach = (h.cls === 0 || h.cls === 2) ? 2.6 : 11;
    let target = null, bd = 1e9;
    for (const e of G.enemies) {
      if (!e.alive) continue;
      const d = Math.hypot(e.x - pl.x, e.y - pl.y);
      if (d > reach || d >= bd) continue;
      if (e.latched || hasLOS(G.fl, pl.x, pl.y, e.x, e.y)) { bd = d; target = e; }
    }
    if (target) {
      const want = Math.atan2(target.y - pl.y, target.x - pl.x);
      const ang = angNorm(want + (Math.random() - 0.5) * 2.6); /* pésima puntería: ±1,3 rad (hasta con la espada falla) */
      withHero(i, ang, () => {
        if (h.cls === 0) { /* Guerrero */
          if (Math.random() < 0.12 && h.res >= 2 && h.c2 <= 0 && bd < 2.2) secondary(i); else primary(i);
        } else if (h.cls === 1) { /* Mago */
          if (Math.random() < 0.15 && h.res >= 2 && h.cF <= 0 && G.heroes.some(x => !x.alive || x.hp < x.maxHp * 0.5)) utility(i);
          else primary(i);
        } else if (h.cls === 2) { /* Macumbero */
          if (Math.random() < 0.08 && h.res >= 1 && h.cF <= 0) utility(i);
          else if (Math.random() < 0.08 && h.res >= 2 && h.c2 <= 0) secondary(i);
          else primary(i);
          if (!G.spirit && h.res >= 2 && h.cR <= 0 && Math.random() < 0.04) invoke(i);
        } else { /* Guardia Imperial */
          if (Math.random() < 0.1 && h.res >= 2 && h.c2 <= 0) secondary(i); else primary(i);
          if (Math.random() < 0.06 && h.res >= 1 && h.cF <= 0) utility(i);
        }
      });
    } else if (h.cls === 1 && mi >= 0 && h.res >= 2 && h.cF <= 0 && Math.random() < 0.15 && G.heroes.some(x => !x.alive || x.hp < x.maxHp * 0.45)) {
      /* El Mago bot a veces se acuerda de curar / levantar. */
      withHero(i, null, () => utility(i));
    }
  }
}

/* ---------- Bot de la demo / pruebas: GENIO ---------- */
function computeField(goalX, goalY) {
  const fl = G.fl, MW = fl.MW, MH = fl.MH;
  const dist = new Int16Array(MW * MH).fill(-1);
  const qx = [goalX], qy = [goalY]; dist[goalY * MW + goalX] = 0;
  let head = 0;
  while (head < qx.length) {
    const x = qx[head], y = qy[head]; head++;
    const cd = dist[y * MW + x];
    for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + ox, ny = y + oy;
      if (nx < 0 || ny < 0 || nx >= MW || ny >= MH) continue;
      const i = ny * MW + nx;
      if (dist[i] !== -1 || fl.grid[i] !== 0) continue;
      dist[i] = cd + 1; qx.push(nx); qy.push(ny);
    }
  }
  return dist;
}

function autoGoal() {
  const w = currentWing();
  const p = nextOrderedPuzzle();
  if (p) return { key: 'p' + p.id, x: p.x, y: p.y, puzzle: p, kind: 'puzzle' };
  if (G.guardian && G.guardian.alive) return { key: 'g' + w.idx, x: Math.floor(G.guardian.x), y: Math.floor(G.guardian.y), kind: 'guardian' };
  if (w.sealed && w.idx < G.fl.wings.length - 1) {
    const nw = G.fl.wings[w.idx + 1];
    return { key: 'w' + nw.idx, x: nw.spawn.x, y: nw.spawn.y, kind: 'wing' };
  }
  return { key: 'e', x: G.fl.exit.x, y: G.fl.exit.y, kind: 'exit' };
}

function autoPlay(dt) {
  const pl = G.player, fl = G.fl;
  let leech = null, bdLeech = 1e9;
  for (const e of G.enemies) {
    if (!e.alive || !e.latched) continue;
    const d = Math.hypot(e.x - pl.x, e.y - pl.y);
    if (d < bdLeech) { bdLeech = d; leech = e; }
  }
  let target = null, bd = 12.5;
  for (const e of G.enemies) {
    if (!e.alive) continue;
    const d = Math.hypot(e.x - pl.x, e.y - pl.y);
    if (d < bd && hasLOS(fl, pl.x, pl.y, e.x, e.y)) { bd = d; target = e; }
  }
  if (leech) { target = leech; bd = bdLeech; }
  /* En Extra Extrema (10.000 de Vida y derribo de un solo golpe) el bot de la demo no pierde el tiempo
     peleando contra enemigos que no puede tumbar: prioriza sellos, esquiva y muestra hasta dónde se puede llegar. */
  if (G.auto && diffCfg().oneShot) { target = null; leech = null; }

  const h = G.heroes[G.active];
  if (!h || !h.alive) {
    const any = G.heroes.findIndex(x => x.alive);
    if (any >= 0) { switchHero(any); return; }
  }
  if (target) {
    const wantAim = Math.atan2(target.y - pl.y, target.x - pl.x);
    const da = angNorm(wantAim - pl.a);
    pl.a = angNorm(pl.a + clamp(da, -6 * dt, 6 * dt));
    if (leech) {
      const melee = G.heroes.findIndex(x => x.alive && (x.cls === 0 || x.cls === 2));
      const pick = melee >= 0 ? melee : G.active;
      if (G.active !== pick && !G.heroes[pick].bot) switchHero(pick);
      if (Math.abs(da) < 0.9) primary();
      return;
    }
    if (h.cls === 0 || h.cls === 2) {
      if (bd > 1.6) applyAutoMove(wantAim, 2.6 * dt);
      if (Math.abs(da) < 0.55) primary();
    } else {
      if (bd < 2.8) applyAutoMove(wantAim + Math.PI, 2.4 * dt);
      if (Math.abs(da) < 0.32) {
        primary();
        if (h.res >= 2 && h.c2 <= 0 && Math.random() < 0.07) secondary();
      }
    }
    if (h.cls === 3 && h.res >= 1 && h.cF <= 0 && Math.random() < 0.08) utility();
    if (h.cls === 1 && h.res >= 2 && h.cF <= 0 && !leech && G.heroes.some(x => !x.alive || x.hp < x.maxHp * 0.5) && Math.random() < 0.1) utility();
    if (h.cls === 2 && h.res >= 2 && h.cR <= 0 && !G.spirit && Math.random() < 0.05) invoke();
    return;
  }

  const goal = autoGoal();
  if (goal.kind === 'puzzle') {
    const def = PUZZLE_DEFS[goal.puzzle.type];
    const slot = heroSlot(def.hero);
    if (slot < 0) return; /* el generador nunca pone sellos de clases fuera del grupo */
    const hh = G.heroes[slot];
    if (!hh.alive) {
      const mi = heroSlot(1);
      if (mi >= 0 && G.heroes[mi].alive) {
        if (G.active !== mi) switchHero(mi);
        if (G.heroes[mi].res >= 2 && G.heroes[mi].cF <= 0) utility();
      } else {
        const rev = G.heroes.findIndex(x => x.alive && x.cls !== 1);
        if (rev >= 0 && G.active !== rev) switchHero(rev); else interact();
      }
      return;
    }
    if (G.active !== slot && !hh.bot) {
      const d = Math.hypot(goal.x + 0.5 - pl.x, goal.y + 0.5 - pl.y);
      if (d < 4.5) switchHero(slot);
    }
  }
  if (goal.key !== G.autoGoalKey || G.autoFieldT <= 0 || !G.autoField) {
    G.autoField = computeField(goal.x, goal.y); G.autoGoalKey = goal.key; G.autoFieldT = 0.45;
  }
  G.autoFieldT -= dt;
  const cx = Math.floor(pl.x), cy = Math.floor(pl.y);
  let tx = goal.x + 0.5, ty = goal.y + 0.5;
  if (!(cx === goal.x && cy === goal.y)) {
    let bestD = G.autoField[cy * fl.MW + cx]; if (bestD < 0) bestD = 1e9;
    let bx = null, by = null;
    for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + ox, ny = cy + oy;
      if (nx < 0 || ny < 0 || nx >= fl.MW || ny >= fl.MH) continue;
      const dd = G.autoField[ny * fl.MW + nx];
      if (dd >= 0 && dd < bestD) { bestD = dd; bx = nx; by = ny; }
    }
    if (bx !== null) { tx = bx + 0.5; ty = by + 0.5; }
  }
  const want = Math.atan2(ty - pl.y, tx - pl.x);
  pl.a = angNorm(pl.a + clamp(angNorm(want - pl.a), -7 * dt, 7 * dt));
  applyAutoMove(pl.a, 2.7 * dt);
  if (goal.kind === 'puzzle') {
    const p = goal.puzzle, def = PUZZLE_DEFS[p.type];
    const slot = heroSlot(def.hero);
    const d = Math.hypot(p.x + 0.5 - pl.x, p.y + 0.5 - pl.y);
    if (d < 2.0 && G.active === slot) {
      const face = Math.atan2(p.y + 0.5 - pl.y, p.x + 0.5 - pl.x);
      pl.a = angNorm(pl.a + clamp(angNorm(face - pl.a), -8 * dt, 8 * dt));
      interact();
    }
  }
}

function applyAutoMove(angle, dist) {
  applyPlayerMove(Math.cos(angle) * dist, Math.sin(angle) * dist);
}

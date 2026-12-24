/* La Mazmorra — combate en vivo: habilidades, proyectiles y enemigos */
'use strict';

/* Ejecuta una acción con la puntería dada (los bots apuntan por su héroe sin cambiar el activo del jugador). */
function withHero(i, angle, fn) {
  const pa = G.player.a;
  if (typeof angle === 'number') G.player.a = angle;
  try { fn(); } finally { G.player.a = pa; }
}

/* ---------- Puntería ---------- */
function pickMeleeTarget(maxDist, coneRad) {
  let best = null, bd = 1e9;
  for (const e of G.enemies) {
    if (!e.alive) continue;
    const dx = e.x - G.player.x, dy = e.y - G.player.y, d = Math.hypot(dx, dy);
    if (d > maxDist) continue;
    const ok = e.latched || d < 0.75 || Math.abs(angNorm(Math.atan2(dy, dx) - G.player.a)) <= coneRad;
    if (ok && d < bd) { bd = d; best = e; }
  }
  return best;
}
function pickRangedTarget(maxDist, coneRad) {
  let best = null, bestScore = 1e9;
  for (const e of G.enemies) {
    if (!e.alive) continue;
    const dx = e.x - G.player.x, dy = e.y - G.player.y, d = Math.hypot(dx, dy);
    if (d > maxDist) continue;
    if (e.latched && d < 3.0) { if (d < bestScore) { bestScore = d; best = e; } continue; }
    const da = Math.abs(angNorm(Math.atan2(dy, dx) - G.player.a));
    if (da > coneRad) continue;
    if (!hasLOS(G.fl, G.player.x, G.player.y, e.x, e.y)) continue;
    const score = da * 7 + d * 0.12;
    if (score < bestScore) { bestScore = score; best = e; }
  }
  return best;
}
function nearestVisible(maxDist) {
  let best = null, bd = maxDist;
  for (const e of G.enemies) {
    if (!e.alive) continue;
    const d = Math.hypot(e.x - G.player.x, e.y - G.player.y);
    if (d < bd && (e.latched || hasLOS(G.fl, G.player.x, G.player.y, e.x, e.y))) { bd = d; best = e; }
  }
  return best;
}

/* ---------- Proyectiles ---------- */
function spawnProjectile(o) {
  G.projectiles.push(Object.assign({ x: 0, y: 0, vx: 0, vy: 0, kind: 'arcano', friendly: true, ttl: 2.0, radius: 0.32, hits: 1, dmg: 4 }, o));
}
/* Los proyectiles enemigos llevan dueño (el guardián que los lanzó) para que al morir se desvanezcan. */
function ownerAlive(pr) { return !pr.owner || pr.owner.alive; }
function explode(x, y, radius, kind) {
  burst(x, y, PROJ_COLORS[kind] || '#ff9a4a', 30, 3.4);
  sfx('fuego');
  for (const e of G.enemies.slice()) {
    if (e.alive && Math.hypot(e.x - x, e.y - y) <= radius + (e.radius || 0.3) * 0.4) hitEnemy(e, 1, 'bola');
  }
}
function updateProjectiles(dt) {
  for (let i = G.projectiles.length - 1; i >= 0; i--) {
    const pr = G.projectiles[i]; let dead = false;
    if (!pr.friendly && !ownerAlive(pr)) { G.projectiles.splice(i, 1); continue; }
    if (pr.friendly && pr.homing) {
      let tgt = pr.target && pr.target.alive ? pr.target : null;
      if (!tgt) {
        let bd = 1e9;
        for (const e of G.enemies) { if (!e.alive) continue; const d = Math.hypot(e.x - pr.x, e.y - pr.y); if (d < bd && d < 13) { bd = d; tgt = e; } }
        pr.target = tgt;
      }
      if (tgt) {
        const dx = tgt.x - pr.x, dy = tgt.y - pr.y, d = Math.hypot(dx, dy) || 1, sp = Math.hypot(pr.vx, pr.vy) || 10;
        const k = Math.min(1, dt * 7.5);
        pr.vx += ((dx / d) * sp - pr.vx) * k; pr.vy += ((dy / d) * sp - pr.vy) * k;
      }
    }
    const speed = Math.hypot(pr.vx, pr.vy) || 1;
    const steps = Math.max(1, Math.ceil(speed * dt / 0.16));
    for (let s = 0; s < steps && !dead; s++) {
      pr.x += pr.vx * dt / steps; pr.y += pr.vy * dt / steps;
      if (wallAt(G.fl, pr.x, pr.y)) {
        if (pr.kind === 'fuego' && pr.friendly) explode(pr.x, pr.y, pr.explode || 2.3, 'fuego');
        else burst(pr.x, pr.y, PROJ_COLORS[pr.kind] || '#ffffff', 4, 1.2);
        dead = true; break;
      }
      if (pr.friendly) {
        for (const e of G.enemies) {
          if (!e.alive) continue;
          const rr = pr.radius + (e.radius || 0.33);
          if (Math.hypot(e.x - pr.x, e.y - pr.y) <= rr) {
            if (pr.kind === 'fuego') explode(pr.x, pr.y, pr.explode || 2.3, 'fuego');
            else { hitEnemy(e, pr.hits, pr.kind === 'paja' ? 'paja' : pr.kind === 'espiritu' ? 'espiritu' : pr.kind); burst(pr.x, pr.y, PROJ_COLORS[pr.kind] || '#ffffff', 6, 1.6); }
            dead = true; break;
          }
        }
      } else if (Math.hypot(G.player.x - pr.x, G.player.y - pr.y) <= 0.38) {
        hurtActive(pr.dmg || 4); burst(pr.x, pr.y, PROJ_COLORS[pr.kind] || '#ffffff', 8, 1.8); dead = true; break;
      }
    }
    pr.ttl -= dt;
    if (dead || pr.ttl <= 0) {
      if (!dead && pr.kind === 'fuego' && pr.friendly) explode(pr.x, pr.y, pr.explode || 2.3, 'fuego');
      G.projectiles.splice(i, 1);
    }
  }
}

/* ---------- Golpes: TODOS los enemigos caen en 2 golpes ---------- */
function hitEnemy(e, hits, src) {
  if (!e || !e.alive) return false;
  let n = hits;
  const wasMarked = e.markedUntil > G.time;
  if (wasMarked) { n += 1; e.markedUntil = 0; burst(e.x, e.y, '#ffd76a', 12, 2.2); }
  e.hp -= n; e.hitFlash = 0.22; sfx('hit');
  burst(e.x, e.y, e.type === 'espectro' ? '#4b6b8a' : e.type === 'centinela' ? '#c9c9c9' : '#b3261e', 7, 1.9);
  if (e.hp <= 0) { killEnemy(e, src, wasMarked); return true; }
  return true;
}
function killEnemy(e, src, wasMarked) {
  if (!e.alive) return;
  e.alive = false; e.hp = 0; e.latched = false; e.deathT = 0.6; G.kills++;
  sfx('kill'); burst(e.x, e.y, e.type === 'centinela' || e.type === 'alcaide' || e.type === 'prefecto' ? '#c9c9c9' : '#a11a14', 18, 2.8);
  const hM = G.heroes.find(x => x.cls === 2); let gained = 0;
  if (hM) {
    if (e.hasSoul) { hM.res = Math.min(hM.resMax, hM.res + 1); gained++; }
    if (src === 'paja' && wasMarked) { hM.res = Math.min(hM.resMax, hM.res + 1); gained++; }
  }
  if (e.isGuardian) {
    burst(e.x, e.y, '#ffcf6a', 36, 3.6);
    toast(`«${e.name} cae.»${gained ? ` +${gained} Alma${gained > 1 ? 's' : ''}.` : ''}`, 2400);
    updateExitOpen();
  } else if (gained > 0) { G.almaFloatT = 0.9; G.almaFloatText = `+${gained} Alma${gained > 1 ? 's' : ''}`; }
}

/* ---------- Ataque básico (gratis): clic izquierdo / Espacio ---------- */
function primary(heroIdx) {
  if (typeof netClientAction === 'function' && netClientAction('primary', heroIdx)) return;
  if (G.mode !== 'play') return;
  const hi = (typeof heroIdx === 'number') ? heroIdx : G.active;
  const h = G.heroes[hi]; if (!h || !h.alive || h.c1 > 0) return;
  const pl = G.player, ax = Math.cos(pl.a), ay = Math.sin(pl.a);
  if (h.id === 'guerrero') {
    h.c1 = 0.36; G.kick[0] = 1; sfx('swing');
    const t = pickMeleeTarget(2.0, 1.05);
    if (t) { hitEnemy(t, 1, 'espada'); h.res = Math.min(h.resMax, h.res + 1); burst(pl.x + ax * 1.1, pl.y + ay * 1.1, '#ffe0b0', 6, 1.9); }
  } else if (h.id === 'mago') {
    h.c1 = 0.3; G.kick[1] = 1; sfx('arcano');
    spawnProjectile({ x: pl.x + ax * 0.35, y: pl.y + ay * 0.35, vx: ax * 11, vy: ay * 11, kind: 'arcano', friendly: true, ttl: 1.6, radius: 0.34, hits: 1 });
  } else if (h.id === 'macumbero') {
    h.c1 = 0.34; G.kick[2] = 1; sfx('daga');
    const t = pickMeleeTarget(1.85, 1.1);
    if (t) hitEnemy(t, 1, 'daga');
  } else {
    h.c1 = 0.5; G.kick[3] = 1; sfx('arcabuz');
    const t = pickRangedTarget(30, 0.2);
    if (t) { hitEnemy(t, 1, 'arcabuz'); burst(t.x, t.y, '#ffd98a', 8, 2.0); }
    else burst(pl.x + ax * 1.2, pl.y + ay * 1.2, '#ffd98a', 4, 1.2);
  }
}

/* ---------- Habilidad secundaria: clic derecho / G ---------- */
function secondary(heroIdx) {
  if (typeof netClientAction === 'function' && netClientAction('secondary', heroIdx)) return;
  if (G.mode !== 'play') return;
  const hi = (typeof heroIdx === 'number') ? heroIdx : G.active;
  const h = G.heroes[hi]; if (!h || !h.alive) return;
  const pl = G.player, ax = Math.cos(pl.a), ay = Math.sin(pl.a);
  if (h.id === 'guerrero') {
    if (h.c2 > 0) return;
    const t = pickMeleeTarget(2.5, 1.15);
    if (!t) { if (hi === G.active) toast('Rompeguardia: acércate a un enemigo (o pulsa E junto a una grieta).', 1500); return; }
    if (h.res < 2) { if (hi === G.active) toast('Rompeguardia cuesta 2 de Furia. Golpea con el Espadazo para ganar Furia.', 1600); return; }
    h.res -= 2; h.c2 = 0.55; G.kick[0] = 1; sfx('swing');
    hitEnemy(t, 1, 'rompe'); burst(t.x, t.y, '#ff9a4a', 14, 2.6);
  } else if (h.id === 'mago') {
    if (h.c2 > 0) return;
    if (h.res < 2) { if (hi === G.active) { toast('La Bola de fuego cuesta 2 de Maná. El Maná se recupera solo.', 1600); sfx('deny'); } return; }
    h.res -= 2; h.c2 = 0.65; G.kick[1] = 1; sfx('fuego');
    spawnProjectile({ x: pl.x + ax * 0.4, y: pl.y + ay * 0.4, vx: ax * 9.2, vy: ay * 9.2, kind: 'fuego', friendly: true, ttl: 2.2, radius: 0.4, hits: 1, explode: 2.3 });
  } else if (h.id === 'macumbero') {
    if (h.c2 > 0) return;
    if (h.res < 2) { if (hi === G.active) { toast(`Sin Almas suficientes (cuesta 2; tienes ${h.res}). El Macumbero gana Almas con cada enemigo que cae.`, 1900); sfx('deny'); } return; }
    h.res -= 2; h.c2 = 0.65; G.kick[2] = 1; sfx('paja');
    const t = pickRangedTarget(13, 0.5) || nearestVisible(11);
    spawnProjectile({ x: pl.x + ax * 0.35, y: pl.y + ay * 0.35, vx: ax * 12, vy: ay * 12, kind: 'paja', friendly: true, ttl: 1.8, radius: 0.42, hits: 1, homing: true, target: t });
  } else {
    if (h.c2 > 0) return;
    const t = pickRangedTarget(30, 0.24);
    if (!t) { if (hi === G.active) toast('Descarga: apunta a un enemigo.', 1400); return; }
    if (h.res < 2) { if (hi === G.active) { toast('La Descarga cuesta 2 de Órdenes.', 1500); sfx('deny'); } return; }
    h.res -= 2; h.c2 = 0.6; G.kick[3] = 1; sfx('descarga');
    hitEnemy(t, 1, 'descarga'); burst(t.x, t.y, '#ffe3a0', 18, 2.8);
  }
}

/* ---------- Habilidad de clase: F ---------- */
function utility(heroIdx) {
  if (typeof netClientAction === 'function' && netClientAction('utility', heroIdx)) return;
  if (G.mode !== 'play') return;
  const hi = (typeof heroIdx === 'number') ? heroIdx : G.active;
  const h = G.heroes[hi]; if (!h || !h.alive) return;
  const pl = G.player, quiet = hi !== G.active;
  const say = (m, ms) => { if (!quiet) toast(m, ms); };
  const deny = m => { if (!quiet) { toast(m, 1500); sfx('deny'); } };
  if (h.id === 'guerrero') {
    if (h.cF > 0) return;
    const near = G.enemies.filter(e => e.alive && Math.hypot(e.x - pl.x, e.y - pl.y) < 4.2);
    if (!near.length) { say('Grito de guerra: no hay enemigos cerca.', 1400); return; }
    if (h.res < 1) { deny('El Grito de guerra cuesta 1 de Furia.'); return; }
    h.res -= 1; h.cF = 3; sfx('boss');
    near.forEach(e => { e.stun = Math.max(e.stun || 0, 1.5); });
    burst(pl.x, pl.y, '#ffd0a0', 22, 3.0);
    say('«¡Otra vez! ¡Y otra!» — el Grito de guerra detiene a los enemigos cercanos.', 2000);
  } else if (h.id === 'mago') {
    if (h.cF > 0) return;
    if (h.res < 2) { deny('La Sutura arcana cuesta 2 de Maná.'); return; }
    const heal = diffCfg().heal;
    const fallen = G.heroes.find(x => !x.alive);
    let target = fallen || null;
    if (!target) { for (const x of G.heroes) if (x.alive && x.hp < x.maxHp && (!target || x.hp / x.maxHp < target.hp / target.maxHp)) target = x; }
    if (!target) { say('Sutura arcana: nadie está herido.', 1400); return; }
    h.res -= 2; h.cF = 1.0; sfx('heal');
    if (!target.alive) { target.alive = true; target.hp = Math.min(target.maxHp, heal); if (!quiet) toast(`Sutura arcana: ${target.name} se levanta con ${target.hp} de Vida.`, 2000); }
    else { const before = target.hp; target.hp = Math.min(target.maxHp, target.hp + heal); if (!quiet) toast(`Sutura arcana: ${target.name} recupera ${Math.round(target.hp - before)} de Vida.`, 1800); }
    burst(target === G.heroes[G.active] ? pl.x + Math.cos(pl.a) * 0.6 : pl.x, pl.y, '#9af0b0', 18, 2.0);
  } else if (h.id === 'macumbero') {
    if (h.cF > 0) return;
    const t = pickRangedTarget(15, 0.45);
    if (!t) { say('Mal de ojo: apunta a un enemigo.', 1400); return; }
    if (h.res < 1) { deny('Sin Almas para Mal de ojo.'); return; }
    h.res -= 1; h.cF = 0.5; sfx('mark');
    t.markedUntil = G.time + 6.5;
    burst(t.x, t.y, '#c79bff', 12, 2.2);
    say(`Mal de ojo — Fascinum: ${t.name} queda marcado. El próximo golpe cuenta doble.`, 2000);
  } else {
    if (h.cF > 0) return;
    const t = pickRangedTarget(26, 0.28);
    if (!t) { say('Marcar objetivo: apunta a un enemigo.', 1400); return; }
    if (h.res < 1) { deny('Sin Órdenes para Marcar objetivo.'); return; }
    h.res -= 1; h.cF = 0.5; sfx('mark');
    t.markedUntil = G.time + 5.5;
    burst(t.x, t.y, '#ffd76a', 12, 2.2);
    say(`Marcar objetivo: ${t.name}. El próximo golpe de cualquier héroe cuenta doble.`, 2000);
  }
}

/* ---------- Invocación: R (solo Macumbero) ---------- */
function invoke(heroIdx) {
  if (typeof netClientAction === 'function' && netClientAction('invoke', heroIdx)) return;
  if (G.mode !== 'play') return;
  const hi = (typeof heroIdx === 'number') ? heroIdx : G.active;
  const mi = heroSlot(2);
  if (mi < 0) { toast('En esta partida no hay Macumbero: queda fuera del grupo de 3.', 1800); sfx('deny'); return; }
  if (hi !== mi) { toast(`Solo el Macumbero invoca espíritus. Cámbiale a él (tecla ${mi + 1}).`, 1600); sfx('deny'); return; }
  const h = G.heroes[mi]; if (!h.alive) { toast('El Macumbero está Derribado.', 1400); return; }
  if (G.spirit) { if (hi === G.active) toast(`El Espíritu guardián aún dura ${Math.ceil(G.spirit.dur - G.spirit.t)} s.`, 1400); return; }
  if (h.res < 2) { if (hi === G.active) { toast('El Macumbero necesita 2 Almas para Espíritu guardián.', 1500); sfx('deny'); } return; }
  h.res -= 2; h.cR = 1.0; sfx('invoke');
  G.spirit = { x: G.player.x, y: G.player.y, t: 0, dur: 16, cd: 0.5, angle: 0 };
  burst(G.player.x + Math.cos(G.player.a), G.player.y + Math.sin(G.player.a), '#9fe8ff', 22, 2.2);
  if (hi === G.active) toast('«Anima, sanguis et terra» — Espíritu guardián (16 s).', 2200);
}

/* ---------- Actualización de héroes y espíritu ---------- */
function updateHeroes(dt) {
  const d = diffCfg();
  for (const h of G.heroes) {
    h.c1 = Math.max(0, h.c1 - dt); h.c2 = Math.max(0, h.c2 - dt); h.cF = Math.max(0, h.cF - dt); h.cR = Math.max(0, h.cR - dt);
    if (h.alive && h.regen > 0) {
      h.regenT -= dt;
      if (h.regenT <= 0) { h.regenT = h.regen * d.regenMul; if (h.res < h.resMax) h.res++; }
    }
  }
}
function updateSpirit(dt) {
  if (!G.spirit) return;
  const s = G.spirit; s.t += dt; s.angle += dt * 2.2; s.cd -= dt;
  s.x = G.player.x + Math.cos(s.angle) * 0.9; s.y = G.player.y + Math.sin(s.angle) * 0.9;
  if (s.t >= s.dur) { G.spirit = null; toast('El espíritu guardián vuelve a la tierra.', 1400); return; }
  if (s.cd <= 0) {
    let best = null, bd = 1e9;
    for (const e of G.enemies) {
      if (!e.alive) continue;
      const d = Math.hypot(e.x - G.player.x, e.y - G.player.y);
      if (d < 12 && d < bd && (e.latched || hasLOS(G.fl, G.player.x, G.player.y, e.x, e.y))) { bd = d; best = e; }
    }
    if (best) {
      s.cd = 1.35;
      const ang = Math.atan2(best.y - s.y, best.x - s.x);
      spawnProjectile({ x: s.x, y: s.y, vx: Math.cos(ang) * 10, vy: Math.sin(ang) * 10, kind: 'espiritu', friendly: true, ttl: 1.7, radius: 0.36, hits: 1, homing: true, target: best });
      sfx('arcano'); burst(s.x, s.y, '#9fe8ff', 5, 1.2);
    }
  }
}

/* ---------- Enemigos ---------- */
function announceGuardian(e) {
  if (e.announced) return;
  e.announced = true; sfx('boss');
  const w = currentWing();
  const wingTxt = w && G.fl.wings.length > 1 ? `Ala ${w.idx + 1}/${G.fl.wings.length} — ` : '';
  const tip = diffCfg().oneShot ? 'Extra Extrema: 10.000 de Vida y te mata de un golpe; sella sin dejarte tocar.' : 'Cae en 2 golpes: márcalo (F) para que el siguiente golpe cuente doble.';
  toast(`${wingTxt}«${e.name}» despierta. ${tip}`, 3000);
}
function findTeleportSpot(e) {
  const fl = G.fl, w = currentWing();
  const top = w ? w.top : 1, bot = w ? w.bot : fl.MH - 2;
  for (let i = 0; i < 40; i++) {
    const x = 1 + Math.floor(Math.random() * (fl.MW - 2)), y = top + Math.floor(Math.random() * (bot - top + 1));
    if (fl.grid[y * fl.MW + x] !== 0 || !canStand(fl, x + 0.5, y + 0.5, 0.4)) continue;
    const d = Math.hypot(x + 0.5 - G.player.x, y + 0.5 - G.player.y);
    if (d > 3.5 && d < 10) return { x: x + 0.5, y: y + 0.5 };
  }
  return null;
}
function updateLeech(e, dx, dy, dist, dt) {
  if (e.latched) {
    e.x = G.player.x + Math.cos(G.player.a) * 0.85;
    e.y = G.player.y + Math.sin(G.player.a) * 0.85;
    return;
  }
  const sp = e.def.speed * G.fl.depthMul * diffCfg().spdMul;
  const st = Math.max(1, Math.ceil(sp * dt / 0.14));
  for (let s = 0; s < st; s++) moveEntity(e, dx / (dist || 1) * sp * dt / st, dy / (dist || 1) * sp * dt / st, e.def.radius);
  if (dist < e.def.latchRange * (diffCfg().latchMul || 1)) {
    e.latched = true;
    sfx('latch');
    if (G.time - G.lastLatchToast > 2) { G.lastLatchToast = G.time; toast('¡Sanguijuela adherida! Drena 25 % de tu Vida máxima por segundo. Cámbiale a Guerrero (1), mírala y córtala de 2 golpes.', 3200); }
    burst(G.player.x, G.player.y, '#7fae5c', 10, 1.6);
  }
}
function updateEnemies(dt) {
  const pl = G.player, fl = G.fl, df = diffCfg();
  for (const e of G.enemies) {
    if (e.hitFlash > 0) e.hitFlash -= dt;
    if (!e.alive) { if (e.deathT > 0) e.deathT -= dt; continue; }
    e.bob += dt;
    if (e.tpCd > 0) e.tpCd -= dt;
    if (e.markedUntil > 0 && e.markedUntil <= G.time) e.markedUntil = 0;
    if (e.stun > 0) { e.stun -= dt; continue; }
    const d = e.def;
    const dx = pl.x - e.x, dy = pl.y - e.y, dist = Math.hypot(dx, dy) || 0.0001;
    if (!e.awake) {
      if (dist < d.aggro + (df.aggroAdd || 0) && hasLOS(fl, e.x, e.y, pl.x, pl.y)) { e.awake = true; if (e.isGuardian) announceGuardian(e); }
      else continue;
    }
    if (e.cd > 0) e.cd -= dt;
    if (e.type === 'sanguijuela') { updateLeech(e, dx, dy, dist, dt); continue; }
    if (d.teleport && e.tpCd <= 0 && dist < 2.0) {
      const dest = findTeleportSpot(e);
      if (dest) { burst(e.x, e.y, '#8a5cd0', 16, 2.4); e.x = dest.x; e.y = dest.y; e.tpCd = 4.5 * df.cdMul; burst(e.x, e.y, '#8a5cd0', 16, 2.4); sfx('teleport'); toast(`«${e.name} se desvanece entre humo.»`, 1400); continue; }
    }
    const ux = dx / dist, uy = dy / dist, sp = d.speed * fl.depthMul * df.spdMul;
    let mvx = 0, mvy = 0;
    if (d.melee || !d.proj) {
      if (dist > d.range * 0.82) { mvx = ux * sp; mvy = uy * sp; }
    } else {
      const keep = d.keep || 4.6;
      if (dist > keep + 0.6) { mvx = ux * sp; mvy = uy * sp; }
      else if (dist < keep - 1.2) { mvx = -ux * sp * 0.8; mvy = -uy * sp * 0.8; }
      else { const side = (Math.floor(e.bob / 2.2) % 2) ? 1 : -1; mvx = -uy * sp * 0.5 * side; mvy = ux * sp * 0.5 * side; }
    }
    for (const o of G.enemies) {
      if (o === e || !o.alive || o.latched) continue;
      const ox = e.x - o.x, oy = e.y - o.y, od = Math.hypot(ox, oy);
      if (od > 0.001 && od < 0.72) { mvx += ox / od * 0.9; mvy += oy / od * 0.9; }
    }
    if (mvx || mvy) {
      const st = Math.max(1, Math.ceil(Math.hypot(mvx, mvy) * dt / 0.13));
      for (let s = 0; s < st; s++) moveEntity(e, mvx * dt / st, mvy * dt / st, d.radius || 0.3);
    }
    if (e.cd <= 0) {
      const dmg = Math.round((d.dmg || 4) * fl.dmgMul * df.dmgMul);
      if (d.melee) {
        if (dist <= d.range + 0.15 && hasLOS(fl, e.x, e.y, pl.x, pl.y)) { e.cd = d.attackCd * df.cdMul; hurtActive(dmg); burst(pl.x + Math.cos(pl.a) * 0.4, pl.y + Math.sin(pl.a) * 0.4, '#ff7a5a', 8, 2.0); }
      } else if (d.proj) {
        if (dist < d.range && hasLOS(fl, e.x, e.y, pl.x, pl.y)) {
          e.cd = d.attackCd * df.cdMul;
          const ang = Math.atan2(pl.y - e.y, pl.x - e.x), speed = d.projSpeed || 4.5;
          if (e.isGuardian) {
            const n = (e.type === 'usurpador' ? 3 : e.type === 'madre' ? 2 : 1) + (df.extraShots || 0);
            for (let k = 0; k < n; k++) {
              const off = (k - (n - 1) / 2) * 0.2;
              spawnProjectile({ x: e.x + Math.cos(ang + off) * 0.5, y: e.y + Math.sin(ang + off) * 0.5, vx: Math.cos(ang + off) * speed, vy: Math.sin(ang + off) * speed, kind: d.proj, friendly: false, dmg, ttl: 4.2, radius: 0.3, owner: e });
            }
          } else {
            spawnProjectile({ x: e.x + Math.cos(ang) * 0.4, y: e.y + Math.sin(ang) * 0.4, vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed, kind: d.proj, friendly: false, dmg, ttl: 4.2, radius: 0.3, owner: e });
          }
          sfx('enemyshot');
        }
      }
    }
  }
}

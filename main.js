/* La Mazmorra — partida, pisos (40 alas), 3 héroes por partida, entrada y bucle principal */
'use strict';

function loadFloor(n, opts) {
  opts = opts || {};
  n = clamp(Math.floor(n), 1, TOTAL_FLOORS);
  const prevAlmas = G.heroes.length ? almasCount() : 2;
  const almas = opts.keepAlmas ? prevAlmas : 2;
  /* Partida normal: SIEMPRE 40 alas (~5 h). Solo la demo interna (G.auto) usa 1 ala para encadenar rápido. */
  const wings = clamp(opts.wings || (G.auto ? 1 : WINGS_LONG), 1, WINGS_LONG);
  const party = (Array.isArray(G.party) && G.party.length === 3) ? G.party.slice() : DEFAULT_PARTY.slice();
  G.party = party;
  const fl = generateFloor(n, wings, party);
  G.floorN = n; G.fl = fl;
  G.player = { x: fl.spawn.x + 0.5, y: fl.spawn.y + 0.5, a: 0 };
  const lp = fl.wings[0].puzzles[0];
  if (lp) G.player.a = Math.atan2(lp.y + 0.5 - G.player.y, lp.x + 0.5 - G.player.x);
  const rebuild = !G.heroes.length || G.heroes.length !== party.length || G.heroes.some((h, i) => h.cls !== party[i]);
  if (rebuild) G.heroes = makeHeroes(almas, party);
  else {
    for (const h of G.heroes) {
      h.hp = h.maxHp; h.alive = true; h.c1 = 0; h.c2 = 0; h.cF = 0; h.cR = 0;
      h.res = h.cls === 2 ? almas : 2; h.regenT = h.regen || 0; h.bThink = 1 + Math.random() * 1.5;
    }
  }
  buildHeroCards();
  if (G.auto) for (const h of G.heroes) h.bot = false; else assignControllers();
  G.active = 0; G.kick = [0, 0, 0, 0]; G.kills = 0; G.time = 0; G.floorTime = 0;
  if (G.heroes[0].bot) { const nb = G.heroes.findIndex(h => !h.bot); if (nb >= 0) G.active = nb; }
  G.wingRT = fl.wings.map(() => ({ spawned: false, enemies: null, guardian: null }));
  G.enemies = []; G.guardian = null; G.wingIdx = 0; G.wingsSealed = 0; G.nextPuzzleIdx = 0;
  G.projectiles = []; G.fx = []; G.tracers = []; G.spirit = null;
  G.exitOpen = false; G.damageFlash = 0; G.drainPulse = 0;
  G.exitHintCd = 1.2; G.lastLatchToast = -99; G.almaFloatT = 0; G.hintText = '';
  G.autoField = null; G.autoGoalKey = ''; G.autoFieldT = 0; G.autoWait = 0;
  G.usingLock = false;
  spawnWing(0);
  hideAllOverlays(); G.mode = 'play';
  updateHudStatic(); updateObjective(); updateHint(); updateHud();
  const d = diffCfg();
  toast(`Piso ${n} / ${TOTAL_FLOORS} — ${fl.name} · ${d.name}${fl.wingsTotal > 1 ? ` · ${fl.wingsTotal} alas` : ''} · ${G.heroes.map(h => h.name).join(', ')}`, 2800);
  if (typeof netOnFloorLoaded === 'function') netOnFloorLoaded();
}

function releaseLock() {
  if (document.pointerLockElement === view) { try { document.exitPointerLock(); } catch (e) { /* nada */ } }
  G.usingLock = false;
}
function requestLock() {
  if (G.noLock || G.auto || G.testMode) return;
  try { const p = view.requestPointerLock && view.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* sin bloqueo de ratón */ }
}

/* Siempre se empieza por el piso 1. */
function startRun(n) {
  n = clamp(parseInt(n, 10) || 1, 1, TOTAL_FLOORS);
  if (G.net && G.net.active) {
    if (G.net.mode === 'client') { toast('Solo el anfitrión puede reiniciar la partida.', 1800); return; }
    G.auto = false; G.autoWait = 0; G.heroes = []; G.kills = 0; G.demoSealed = 0;
    loadFloor(n, { keepAlmas: false, wings: WINGS_LONG });
    requestLock(); sfx('click');
    return;
  }
  G.auto = false; G.autoWait = 0;
  G.heroes = []; G.kills = 0; G.demoSealed = 0;
  loadFloor(n, { keepAlmas: false, wings: WINGS_LONG });
  requestLock(); sfx('click');
}
/* «Ver cómo juega»: demo acelerada (1 ala por piso) con el bot GENIO encadenando pisos desde el 1.
   Respeta la dificultad elegida: en Extra Extrema juega con las reglas reales (10.000 de Vida, derribo de un solo golpe). */
function startDemo(n) {
  n = clamp(parseInt(n, 10) || 1, 1, TOTAL_FLOORS);
  if (G.net && G.net.active && typeof netLeave === 'function') netLeave();
  const extra = !!diffCfg().oneShot;
  G.auto = true; G.noLock = true; G.autoWait = 0; G.demoSealed = 0;
  G.heroes = []; G.kills = 0;
  loadFloor(n, { keepAlmas: false, wings: 1 });
  toast(extra
    ? `Demo en EXTRA EXTREMA (reglas reales): 10.000 de Vida y te matan de un solo golpe. El bot genio no tiene trampas: cae al primer toque. Pulsa «Tomar el control» para jugar tú (sigues en Extra Extrema).`
    : `Demo automática (bot genio): empieza en el piso ${n}. Pulsa WASD, haz clic o pulsa «Tomar el control» para jugar tú el piso completo.`, extra ? 5200 : 3800);
}
/* Pasar de espectador a jugador: si estabas en la demo de 1 ala, se carga el piso completo de 40 alas. */
function takeControl() {
  if (!G.auto) return;
  G.auto = false; G.noLock = false; G.autoWait = 0; G.demoSealed = 0;
  hideAllOverlays();
  const full = WINGS_LONG;
  if (G.mode === 'floorDone') loadFloor(Math.min(TOTAL_FLOORS, G.floorN + 1), { keepAlmas: true, wings: full });
  else if (G.mode === 'defeat') loadFloor(G.floorN, { keepAlmas: true, wings: full });
  else if (G.mode === 'victory') { G.heroes = []; loadFloor(1, { keepAlmas: false, wings: full }); }
  else if (G.mode === 'play') {
    if (G.fl && G.fl.wingsTotal < full) loadFloor(G.floorN, { keepAlmas: true, wings: full });
    else { for (const h of G.heroes) h.bot = false; assignControllers(); }
  }
  if (G.mode === 'play') requestLock();
  updateObjective(); updateHud();
  toast(diffCfg().oneShot
    ? `Tomas el control en EXTRA EXTREMA: piso ${G.floorN} completo (${WINGS_LONG} alas). Aviso: 10.000 de Vida y cualquier golpe te mata de un solo toque.`
    : `Tomas el control: piso ${G.floorN} completo (${WINGS_LONG} alas). WASD moverse · ratón mirar · 1–3 héroe · E interactuar · F habilidad.`, 4200);
}
function nextFloor() {
  if (G.floorN >= TOTAL_FLOORS) return;
  if (G.net && G.net.active && G.net.mode === 'client') { toast('El anfitrión decide cuándo bajar de piso.', 1800); return; }
  loadFloor(G.floorN + 1, { keepAlmas: true, wings: G.auto ? (G.fl ? G.fl.wingsTotal : 1) : WINGS_LONG });
  requestLock();
}
function retryFloor() {
  if (G.net && G.net.active && G.net.mode === 'client') { toast('Solo el anfitrión puede reintentar el piso.', 1800); return; }
  loadFloor(G.floorN, { keepAlmas: true, wings: G.auto ? (G.fl ? G.fl.wingsTotal : 1) : WINGS_LONG });
  requestLock();
}
function floorStatsText() {
  const h = G.heroes;
  const wingsTxt = G.fl.wingsTotal > 1 ? ` · Alas ${G.wingsSealed}/${G.fl.wingsTotal}` : '';
  const almas = h.some(x => x.cls === 2) ? ` · Almas ${almasCount()}/9` : '';
  return `Tiempo ${fmtTime(G.floorTime)} · Bajas ${G.kills}${almas} · Héroes en pie ${h.filter(x => x.alive).length}/${h.length}${wingsTxt}${G.auto ? ' · BOT GENIO' : ''}`;
}
function floorComplete() {
  if (G.mode !== 'play') return;
  releaseLock();
  const stats = floorStatsText();
  if (G.floorN >= TOTAL_FLOORS) {
    G.mode = 'victory'; sfx('win');
    if (G.auto) { G.autoWait = 3.5; hideAllOverlays(); toast('¡El bot ha sellado los 800 pisos! Vuelve a empezar desde el piso 1…', 3400); return; }
    $('victoryStats').textContent = `${stats} · Has sellado los 800 pisos.`;
    $('btnVictoryAgain').textContent = 'Volver a empezar desde el piso 1';
    show('victoryScreen'); return;
  }
  G.mode = 'floorDone';
  if (G.auto) {
    G.demoSealed++; G.autoWait = 1.3; hideAllOverlays(); sfx('open');
    toast(`Piso ${G.floorN} sellado ✓ — el bot genio baja al piso ${G.floorN + 1}…`, 1400);
    return;
  }
  $('floorTitle').textContent = `PISO ${G.floorN} SELLADO`;
  $('floorStats').textContent = `${G.fl.name} · ${stats}`;
  $('btnNextFloor').textContent = `Bajar al piso ${G.floorN + 1} → ${floorName(G.floorN + 1)}`;
  show('floorScreen'); sfx('open');
}
function defeat() {
  if (G.mode !== 'play') return;
  G.mode = 'defeat'; releaseLock(); sfx('fall');
  if (G.auto) {
    const extra = !!diffCfg().oneShot;
    G.autoWait = extra ? 3.2 : 2.2; hideAllOverlays();
    toast(extra
      ? 'En EXTRA EXTREMA el bot genio cae al primer golpe (así es esta dificultad, no es un fallo). Reintentando el piso… Pulsa «Tomar el control» para jugar tú.'
      : 'El bot genio ha caído en este piso. Reintentando el piso…', extra ? 3200 : 2000);
    return;
  }
  $('btnRetry').textContent = 'Reintentar este piso';
  $('defeatStats').textContent = `Piso ${G.floorN} · ${G.fl.name} · ${floorStatsText()}`;
  show('defeatScreen');
}
function pauseGame() {
  if (G.mode !== 'play') return;
  if (G.net && G.net.active && G.net.mode === 'client') {
    G.net.localPaused = true; G.mode = 'paused'; releaseLock(); show('pauseScreen'); return;
  }
  G.mode = 'paused'; releaseLock(); show('pauseScreen');
  if (G.net && G.net.active && G.net.mode === 'host' && typeof netOnHostPause === 'function') netOnHostPause(true);
}
function resumeGame() {
  if (G.mode !== 'paused') return;
  hide('pauseScreen'); G.mode = 'play'; requestLock();
  if (G.net && G.net.active) {
    if (G.net.mode === 'client') G.net.localPaused = false;
    else if (typeof netOnHostPause === 'function') netOnHostPause(false);
  }
}
function toMenu() {
  if (G.net && G.net.active && typeof netLeave === 'function') netLeave();
  releaseLock(); hideAllOverlays(); G.mode = 'menu'; show('startScreen'); sfx('click');
}

/* ---------- Dificultad, grupo de 3 héroes, bots idiotas y cooperativo ---------- */
function saveOpts() {
  try { localStorage.setItem('mazmorra-opts', JSON.stringify({ difficulty: G.difficulty, party: G.party, bots: G.bots, coop: G.coop })); } catch (e) { /* file:// sin almacenamiento */ }
}
function setDifficulty(key) {
  if (!DIFFICULTIES[key]) return;
  if (G.net && G.net.active) { toast('En una sala online, la dificultad la fija el anfitrión al crearla.', 2000); syncMenuControls(); return; }
  G.difficulty = key; saveOpts(); syncMenuControls();
  const d = DIFFICULTIES[key];
  toast(`Dificultad ${d.label}: ${d.desc}`, 3000);
  if (G.mode !== 'menu') { updateHudStatic(); updateHud(); }
  sfx('click');
}
/* Elige los 3 héroes de la partida (queda fuera la clase ex). */
function setPartyFromExcluded(ex) {
  ex = parseInt(ex, 10);
  if (!(ex >= 0 && ex < 4)) return;
  if (G.net && G.net.active) { toast('En una sala online, los 3 héroes los fija el anfitrión al crear la sala.', 2000); syncMenuControls(); return; }
  const party = [0, 1, 2, 3].filter(c => c !== ex);
  G.party = party; saveOpts(); syncMenuControls();
  if (G.mode === 'play' || G.mode === 'paused') {
    loadFloor(G.floorN, { keepAlmas: true, wings: G.auto ? G.fl.wingsTotal : WINGS_LONG });
    toast(`Grupo de 3: ${G.heroes.map(h => h.name).join(', ')}. Queda fuera ${HEROES[ex].name}. Piso reiniciado.`, 2800);
  } else {
    buildHeroCards();
    toast(`Grupo de 3: ${party.map(c => HEROES[c].name).join(', ')}. Queda fuera ${HEROES[ex].name}.`, 2400);
  }
  sfx('click');
}
/* Aplica bots/coop en caliente sobre la partida actual. */
function applyPartyOpts() {
  if (!G.heroes.length || G.auto) return;
  assignControllers();
  if (G.heroes[G.active].bot) { const nb = G.heroes.findIndex(h => !h.bot && h.alive); G.active = nb >= 0 ? nb : 0; }
  updateHud();
}
function setBots(n) {
  if (G.net && G.net.active) { toast('En una sala online, los huecos sin amigo son bots idiotas automáticamente.', 2000); syncMenuControls(); return; }
  G.bots = clamp(parseInt(n, 10) || 0, 0, 2); saveOpts(); syncMenuControls();
  if (G.mode === 'play' || G.mode === 'paused') {
    applyPartyOpts();
    const bots = G.heroes.filter(h => h.bot);
    toast(G.bots && bots.length ? `Bot${bots.length > 1 ? 's' : ''} aliado${bots.length > 1 ? 's' : ''} (idiota${bots.length > 1 ? 's' : ''}): ${bots.map(h => h.name).join(', ')}.` : 'Sin bots: manejas a los 3 héroes.', 2400);
  }
}
function setCoop(on) {
  if (G.net && G.net.active) { toast('En online cada amigo juega desde su propio navegador; el cooperativo local es para la misma pantalla.', 2200); syncMenuControls(); return; }
  G.coop = !!on; saveOpts(); syncMenuControls();
  if (G.mode === 'play' || G.mode === 'paused') {
    applyPartyOpts();
    const h2 = G.heroes[1];
    toast(G.coop ? `Jugador 2 lleva a ${h2 ? h2.name : 'el 2.º héroe'} (teclas , . / ;).` : 'Modo de un jugador.', 2600);
  }
}
function syncMenuControls() {
  document.querySelectorAll('.diff-btn').forEach(b => b.classList.toggle('active', b.dataset.diff === G.difficulty));
  const excluded = [0, 1, 2, 3].find(c => !G.party.includes(c));
  document.querySelectorAll('.party-btn').forEach(b => b.classList.toggle('active', parseInt(b.dataset.exclude, 10) === excluded));
  for (const id of ['selBots', 'selBotsPause']) { const el = $(id); if (el) el.value = String(G.bots); }
  for (const id of ['chkCoop', 'chkCoopPause']) { const el = $(id); if (el) el.checked = !!G.coop; }
  const cfg = diffCfg();
  const dd = $('diffDesc');
  if (dd) {
    dd.textContent = cfg.oneShot
      ? '⚠ AVISO · EXTRA EXTREMA: cualquier golpe te mata de un solo toque; la sanguijuela adherida te mata al instante. Los enemigos y guardianes tienen 10.000 de Vida (no caen en 2 golpes).'
      : cfg.desc;
    dd.classList.toggle('warn', !!cfg.oneShot);
  }
  const pw = $('pauseWarn'); if (pw) pw.style.display = cfg.oneShot ? '' : 'none';
}

function checkExitTriggers(dt) {
  const fl = G.fl, w = currentWing(); if (!w) return;
  const ex = fl.exit.x + 0.5, ey = fl.exit.y + 0.5;
  const d = Math.hypot(G.player.x - ex, G.player.y - ey);
  if (G.exitOpen && w.idx === fl.wings.length - 1) { if (d < 0.72) floorComplete(); return; }
  if (G.exitHintCd > 0) G.exitHintCd -= dt;
  if (w.idx === fl.wings.length - 1 && d < 1.75 && G.exitHintCd <= 0) {
    const missing = w.puzzles.length - G.nextPuzzleIdx, parts = [];
    if (missing > 0) parts.push(`${missing} símbolo${missing > 1 ? 's' : ''} de la secuencia`);
    if (G.guardian && G.guardian.alive) parts.push(`${G.guardian.name} sigue en pie`);
    if (!parts.length) parts.push('la compuerta');
    toast(`«La escalera sigue sellada: ${parts.join(' y ')}.»`, 2500);
    G.exitHintCd = 2.6;
  }
}

function tick(dt) {
  dt = Math.min(dt, 0.05);
  /* Online: la sala se mantiene viva también en el lobby; el amigo no simula el mundo, lo recibe del anfitrión. */
  if (G.net && G.net.active && typeof netTick === 'function') netTick(dt);
  if (G.net && G.net.active && G.net.mode === 'client') {
    if (typeof netClientTick === 'function') netClientTick(dt);
    if (G.net && G.net.active && G.mode !== 'menu' && G.fl) updateHud();
    return;
  }
  if (G.auto && G.autoWait > 0 && G.mode !== 'play' && G.mode !== 'paused' && G.mode !== 'menu') {
    G.autoWait -= dt;
    if (G.autoWait <= 0) {
      if (G.mode === 'floorDone') nextFloor();
      else if (G.mode === 'defeat') retryFloor();
      else if (G.mode === 'victory') startRun(1);
    }
  }
  if (G.mode === 'play') {
    G.time += dt; G.floorTime += dt;
    updatePlayer(dt);
    if (G.mode === 'play') syncWing();
    if (G.mode === 'play') updateHeroes(dt);
    if (G.mode === 'play') updateProjectiles(dt);
    if (G.mode === 'play') updateEnemies(dt);
    if (G.mode === 'play') updateDrain(dt);
    if (G.mode === 'play') {
      updateSpirit(dt); updateFx(dt); checkExitTriggers(dt); updateHint();
    }
  }
  if (G.damageFlash > 0) G.damageFlash = Math.max(0, G.damageFlash - dt * 1.4);
  if (G.almaFloatT > 0) G.almaFloatT = Math.max(0, G.almaFloatT - dt);
  if (G.mode !== 'menu' && G.fl) updateHud();
  if (G.net && G.net.active && G.net.mode === 'host' && typeof netHostAfterTick === 'function') netHostAfterTick();
}

/* ---------- Entrada ---------- */
function initInput() {
  window.addEventListener('keydown', e => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    G.keys[e.code] = true;
    if (e.repeat) return;
    if (e.code === 'KeyP') {
      if (G.auto) { if (G.mode === 'play') takeControl(); return; }
      if (G.mode === 'play') pauseGame(); else if (G.mode === 'paused') resumeGame();
      return;
    }
    if (e.code === 'Escape' && G.mode === 'play' && !G.usingLock) { pauseGame(); return; }
    if (G.auto) {
      /* En demo: pulsar una tecla de movimiento toma el control al instante */
      if (G.mode === 'play' && !G.testMode && ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) takeControl();
      return;
    }
    if (G.mode !== 'play') return;
    /* Jugador 2 (cooperativo local): 2.º héroe del grupo (por defecto el Mago). , ataque · . secundaria · / habilidad · ; interactuar */
    if (G.coop && !(G.net && G.net.active)) {
      if (e.code === 'Comma') { withHero(1, null, () => primary(1)); return; }
      if (e.code === 'Period') { withHero(1, null, () => secondary(1)); return; }
      if (e.code === 'Slash') { withHero(1, null, () => utility(1)); return; }
      if (e.code === 'Semicolon') { withHero(1, null, () => interact(1)); return; }
    }
    if (e.code === 'Digit1') switchHero(0);
    else if (e.code === 'Digit2') { if (G.coop && !(G.net && G.net.active)) { toast(`El ${G.heroes[1] ? G.heroes[1].name : '2.º héroe'} lo lleva el Jugador 2 (teclas , . / ;).`, 2000); } else switchHero(1); }
    else if (e.code === 'Digit3') switchHero(2);
    else if (e.code === 'KeyE') interact();
    else if (e.code === 'KeyF') utility();
    else if (e.code === 'KeyR') invoke();
    else if (e.code === 'Space') primary();
    else if (e.code === 'KeyG') secondary();
  });
  window.addEventListener('keyup', e => { G.keys[e.code] = false; });
  /* Mirar con el ratón: con puntero capturado, o manteniendo pulsado y arrastrando si el navegador no lo captura */
  let dragLook = false, lastMouseX = 0;
  view.addEventListener('contextmenu', e => e.preventDefault());
  view.addEventListener('mousedown', e => {
    e.preventDefault();
    if (G.mode !== 'play') return;
    if (G.auto) { takeControl(); return; }
    if (!G.usingLock && !G.noLock) requestLock();
    dragLook = true; lastMouseX = e.clientX;
    if (e.button === 0) primary();
    else if (e.button === 2) secondary();
  });
  window.addEventListener('mouseup', () => { dragLook = false; });
  window.addEventListener('blur', () => { dragLook = false; });
  document.addEventListener('mousemove', e => {
    if (G.mode !== 'play' || G.auto) return;
    if (document.pointerLockElement === view) {
      G.player.a = angNorm(G.player.a + (e.movementX || 0) * 0.0023);
    } else if (dragLook) {
      const dx = (typeof e.movementX === 'number' && e.movementX !== 0) ? e.movementX : (e.clientX - lastMouseX);
      lastMouseX = e.clientX;
      G.player.a = angNorm(G.player.a + dx * 0.0045);
    }
  });
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement === view) G.usingLock = true;
    else {
      const was = G.usingLock; G.usingLock = false;
      if (was && G.mode === 'play' && !G.auto) pauseGame();
    }
  });
  document.addEventListener('pointerlockerror', () => { G.usingLock = false; });

  /* Botones: siempre se empieza por el piso 1 */
  $('btnPlay').addEventListener('click', () => startRun(1));
  $('btnWatch').addEventListener('click', () => startDemo(1));
  $('btnTakeControl').addEventListener('click', takeControl);
  const helpBtn = $('btnHelpToggle'), helpBox = $('helpBox');
  if (helpBtn && helpBox) helpBtn.addEventListener('click', () => {
    const on = helpBox.classList.toggle('on');
    helpBtn.textContent = on ? 'Ocultar controles' : 'Ver controles';
  });
  document.querySelectorAll('.diff-btn').forEach(b => b.addEventListener('click', () => setDifficulty(b.dataset.diff)));
  document.querySelectorAll('.party-btn').forEach(b => b.addEventListener('click', () => setPartyFromExcluded(b.dataset.exclude)));
  for (const id of ['selBots', 'selBotsPause']) { const el = $(id); if (el) el.addEventListener('change', () => setBots(el.value)); }
  for (const id of ['chkCoop', 'chkCoopPause']) { const el = $(id); if (el) el.addEventListener('change', () => setCoop(el.checked)); }
  $('btnPauseResume').addEventListener('click', resumeGame);
  $('btnPauseDemo').addEventListener('click', () => {
    if (G.net && G.net.active) { toast('La demo no está disponible dentro de una sala online.', 1800); return; }
    startDemo(1);
  });
  $('btnPauseRestart').addEventListener('click', () => {
    if (G.net && G.net.active) {
      if (G.net.mode === 'client') { toast('Solo el anfitrión puede reiniciar el piso.', 1800); return; }
      retryFloor(); return;
    }
    loadFloor(G.floorN, { keepAlmas: true, wings: WINGS_LONG }); requestLock();
  });
  $('btnPauseMenu').addEventListener('click', toMenu);
  $('btnNextFloor').addEventListener('click', nextFloor);
  $('btnFloorMenu').addEventListener('click', toMenu);
  $('btnRetry').addEventListener('click', retryFloor);
  $('btnDefeatMenu').addEventListener('click', toMenu);
  $('btnVictoryAgain').addEventListener('click', () => startRun(1));
  $('btnVictoryMenu').addEventListener('click', toMenu);
}

/* ---------- Bucle principal ---------- */
let lastFrame = 0;
function frame(t) {
  const dt = lastFrame ? Math.min(0.05, (t - lastFrame) / 1000) : 0.016;
  lastFrame = t;
  tick(dt);
  if (G.mode !== 'menu' && G.fl) renderScene(t / 1000);
  requestAnimationFrame(frame);
}

/* Pose de captura/prueba: ?pose=brujo | leech | puzzle */
function applyPose(pose) {
  if (!pose || !G.fl) return;
  const fl = G.fl;
  if (pose === 'brujo') {
    const g = G.guardian; let best = null, bd = 1e9;
    const w = currentWing(), top = w ? w.top : 1, bot = w ? w.bot : fl.MH - 2;
    for (let y = top; y <= bot; y++) for (let x = 1; x < fl.MW - 1; x++) {
      if (fl.grid[y * fl.MW + x] !== 0) continue;
      const px = x + 0.5, py = y + 0.5, d = Math.hypot(px - g.x, py - g.y);
      if (d > 2.6 && d < 4.6 && d < bd && hasLOS(fl, px, py, g.x, g.y) && canStand(fl, px, py, 0.3)) { bd = d; best = { x: px, y: py }; }
    }
    if (best) { G.player.x = best.x; G.player.y = best.y; G.player.a = Math.atan2(g.y - G.player.y, g.x - G.player.x); g.awake = true; g.announced = true; }
  } else if (pose === 'leech') {
    const l = G.enemies.find(e => e.type === 'sanguijuela');
    if (l) { l.awake = true; l.latched = true; const gs = heroSlot(0); G.active = gs >= 0 ? gs : 0; }
  } else if (pose === 'puzzle') {
    const p = nextOrderedPuzzle();
    if (p) {
      G.player.x = p.x + 0.5; G.player.y = p.y + 0.5;
      const dx = Math.cos(G.player.a + Math.PI), dy = Math.sin(G.player.a + Math.PI);
      G.player.x += dx * 2.3; G.player.y += dy * 2.3;
      if (!canStand(fl, G.player.x, G.player.y, 0.26)) { G.player.x = p.x + 0.5; G.player.y = p.y + 0.5; }
      G.player.a = Math.atan2(p.y + 0.5 - G.player.y, p.x + 0.5 - G.player.x);
      const slot = heroSlot(PUZZLE_DEFS[p.type].hero);
      G.active = slot >= 0 ? slot : 0;
    }
  }
  updateObjective(); updateHint(); updateHud();
}

function init() {
  initTextures();
  initInput();
  const params = new URLSearchParams(location.search);
  /* Preferencias guardadas (dificultad por defecto: Extrema; 3 héroes por partida) */
  try {
    const raw = localStorage.getItem('mazmorra-opts'); if (raw) Object.assign(G, JSON.parse(raw));
  } catch (e) { /* sin almacenamiento */ }
  if (!DIFFICULTIES[G.difficulty]) G.difficulty = 'extrema';
  let party = Array.isArray(G.party) ? G.party.filter((c, i, a) => c >= 0 && c < 4 && a.indexOf(c) === i) : [];
  if (party.length !== 3) party = DEFAULT_PARTY.slice();
  G.party = party.sort((a, b) => a - b);
  G.bots = clamp(G.bots | 0, 0, 2); G.coop = !!G.coop;
  if (params.get('test') === '1') {
    G.testMode = true; G.noLock = true; G.auto = false;
    if (typeof runTests === 'function') runTests();
    return;
  }
  if (params.get('dif') && DIFFICULTIES[params.get('dif')]) G.difficulty = params.get('dif');
  if (params.get('party')) {
    const pp = params.get('party').split(',').map(x => parseInt(x, 10)).filter((c, i, a) => c >= 0 && c < 4 && a.indexOf(c) === i);
    if (pp.length === 3) G.party = pp.sort((a, b) => a - b);
  }
  if (params.get('bots')) G.bots = clamp(parseInt(params.get('bots'), 10) || 0, 0, 2);
  if (params.get('coop') === '1') G.coop = true;
  buildHeroCards();
  syncMenuControls();
  if (typeof initNet === 'function') initNet();
  const isAuto = params.get('auto') === '1' || params.get('demo') === '1' || params.get('ver') === '1';
  const isStart = isAuto || params.get('autostart') === '1' || params.get('play') === '1';
  if (isStart) {
    G.noLock = true; // arranque por URL: sin capturar el ratón
    /* Siempre se empieza por el piso 1; ?piso=N queda solo como atajo interno de pruebas/capturas. */
    const floorParam = clamp(parseInt(params.get('piso') || '1', 10) || 1, 1, TOTAL_FLOORS);
    if (isAuto) startDemo(floorParam);
    else { G.auto = false; G.heroes = []; loadFloor(floorParam, { keepAlmas: false, wings: WINGS_LONG }); G.usingLock = false; }
    applyPose(params.get('pose'));
  } else {
    show('startScreen');
  }
  requestAnimationFrame(frame);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

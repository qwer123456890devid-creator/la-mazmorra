/* La Mazmorra — pruebas automáticas (?test=1) */
'use strict';

function runTests() {
  const out = []; let pass = 0, fail = 0;
  const ok = (cond, name, detail) => { if (cond) { pass++; out.push('PASS ' + name); } else { fail++; out.push('FAIL ' + name + (detail ? ' — ' + detail : '')); } };
  G.difficulty = 'extrema'; G.party = DEFAULT_PARTY.slice(); G.bots = 0; G.coop = false; G.auto = false; G.testMode = true; G.noLock = true;
  const load = (n, keep, wings) => { G.auto = false; G.coop = false; G.bots = 0; G.testMode = true; G.noLock = true; G.heroes = []; loadFloor(n, { keepAlmas: !!keep, wings: wings || 1 }); };
  const tickFor = (sec, stop) => { let s = 0; for (; s < Math.round(sec * 60); s++) { tick(1 / 60); if (stop && stop()) break; } return s / 60; };

  /* 0. Reglas de partida: 800 pisos, siempre desde el piso 1, 3 héroes por partida, sin modos rápidos ni Normal/Difícil */
  ok(TOTAL_FLOORS === 800, 'Hay 800 pisos (TOTAL_FLOORS = 800)');
  ok(!$('floorInput') && !$('btnFloorGo'), 'No hay atajo de piso en la interfaz: siempre se empieza por el piso 1');
  ok(!document.querySelector('.mode-btn'), 'No existe el modo «1 ala rápido»: todos los pisos son de 40 alas');
  const diffBtns = [...document.querySelectorAll('.diff-btn')].map(b => b.dataset.diff);
  ok(diffBtns.length === 4 && diffBtns.every(k => k === 'extrema' || k === 'extra') && !DIFFICULTIES.normal && !DIFFICULTIES.dificil, 'Solo existen Extrema y Extra Extrema (sin Normal ni Difícil)', diffBtns.join(','));
  ok(JSON.stringify(DIFF_ORDER) === JSON.stringify(['extrema', 'extra']), 'Orden de dificultades: Extrema (la más fácil) y Extra Extrema');
  ok(document.querySelectorAll('.party-btn').length === 4, 'La interfaz deja elegir los 3 héroes de la partida (4 clases, una queda fuera)');
  const botOpts = id => [...$(id).options].map(o => o.value).join(',');
  ok(botOpts('selBots') === '0,1,2' && botOpts('selBotsPause') === '0,1,2', 'Bots aliados: solo 0, 1 o 2 en inicio y pausa');

  /* 1. Los 800 pisos (generación con las 4 clases): generación, conectividad, puzzles y enemigos */
  const floors = []; let crashed = null; const g0 = performance.now();
  for (let n = 1; n <= 800; n++) {
    try { floors[n] = generateFloor(n, 1); } catch (e) { crashed = `piso ${n}: ${e.message}`; break; }
  }
  const genMs = performance.now() - g0;
  ok(!crashed, 'Generar los 800 pisos sin errores', crashed);
  ok(genMs < 6000, `Generar 800 pisos rápido (${genMs.toFixed(0)} ms)`);

  let badReach = 0, badPuzzle = 0, badEnemy = 0, noLeech = 0, badOrder = 0, badCells = 0;
  for (let n = 1; n <= 800 && floors[n]; n++) {
    const fl = floors[n], seen = reachableFrom(fl, fl.spawn.x, fl.spawn.y);
    const at = (x, y) => !!seen[y * fl.MW + x];
    if (!at(fl.exit.x, fl.exit.y) || !at(fl.guardian.x, fl.guardian.y) || !fl.puzzles.every(p => at(p.x, p.y)) || !fl.enemies.every(e => at(e.x, e.y))) badReach++;
    const types = new Set(fl.puzzles.map(p => p.type));
    const orders = fl.puzzles.map(p => p.order).sort((a, b) => a - b).join(',');
    const seqOk = fl.sequence.every((g, i) => fl.puzzles.some(p => p.order === i && p.glyph === g)) && new Set(fl.puzzles.map(p => p.glyph)).size === fl.puzzles.length;
    if (fl.puzzles.length < 3 || fl.puzzles.length > 4 || types.size !== fl.puzzles.length || !seqOk) badPuzzle++;
    if (orders !== fl.puzzles.map((_, i) => i).join(',')) badOrder++;
    if (fl.enemies.length < 5 || !fl.enemies.every(e => ENEMIES[e.type]) || !GUARDIANS[fl.guardian.type]) badEnemy++;
    if (!fl.enemies.some(e => e.type === 'sanguijuela')) noLeech++;
    const allObj = [...fl.puzzles, ...fl.enemies, fl.guardian, fl.spawn, fl.exit];
    if (allObj.some(c => c.x < 0 || c.y < 0 || c.x >= fl.MW || c.y >= fl.MH || fl.grid[c.y * fl.MW + c.x] !== 0)) badCells++;
  }
  ok(badReach === 0, '800/800: jefe, escalera, puzzles y enemigos alcanzables desde el inicio', `${badReach} pisos con algo inalcanzable`);
  ok(badPuzzle === 0, '800/800: 3–4 sellos, tipos distintos, glifos y secuencia válidos', `${badPuzzle} pisos mal`);
  ok(badOrder === 0, '800/800: el orden de la secuencia es una permutación completa', `${badOrder} pisos mal`);
  ok(badEnemy === 0, '800/800: enemigos y guardián válidos (mínimo 5 enemigos por ala)', `${badEnemy} pisos mal`);
  ok(noLeech === 0, '800/800: todas las alas tienen al menos una sanguijuela', `${noLeech} pisos sin sanguijuela`);
  ok(badCells === 0, '800/800: todos los objetos están sobre celdas de suelo', `${badCells} pisos con objetos en pared`);

  let detOk = true;
  for (const n of [1, 57, 400, 800]) if (JSON.stringify(generateFloor(n, 1)) !== JSON.stringify(floors[n])) detOk = false;
  ok(detOk, 'Generación determinista (mismo piso = misma mazmorra)');
  ok(generateFloor(10, 1).grid.join('') !== generateFloor(11, 1).grid.join(''), 'Pisos distintos generan mazmorras distintas');
  ok(floors[1].guardian.type === 'brujo', 'Piso 1: el guardián es El Brujo Malvado');
  ok(floors[1].enemies.filter(e => e.type === 'sanguijuela').length === 2 && floors[1].enemies.length === 6, 'Piso 1: 2 sanguijuelas, 2 ratas, 1 centinela, 1 espectro');
  ok(floors[800].guardian.type === 'usurpador', 'Piso 800: guardián El Usurpador');

  /* 2. Todos los pisos tienen 40 alas (~5 horas): estructura y conectividad con compuertas abiertas */
  const gl0 = performance.now(); let badLong = 0, longInfo = '';
  for (const n of [1, 57, 400, 800]) {
    const fl = generateFloor(n, WINGS_LONG);
    if (fl.wings.length !== 40 || fl.gates.length !== 39) { badLong++; continue; }
    const open = new Uint8Array(fl.grid);
    for (const g of fl.gates) open[g.idx] = 0;
    const saved = fl.grid; fl.grid = open;
    const seen = reachableFrom(fl, fl.spawn.x, fl.spawn.y);
    const at = (x, y) => !!seen[y * fl.MW + x];
    if (!fl.wings.every(w => w.puzzles.every(p => at(p.x, p.y)) && at(w.guardian.x, w.guardian.y) && w.puzzles.length >= 3 && w.puzzles.length <= 4)) badLong++;
    if (!at(fl.exit.x, fl.exit.y) || fl.guardian.type !== floors[n].guardian.type || fl.wings[0].guardianType !== floors[n].guardian.type) badLong++;
    fl.grid = saved;
    if (n === 1) longInfo = `${fl.wings.length} alas, ${fl.puzzles.length} sellos, ${fl.enemies.length} enemigos + 40 guardianes, rejilla ${fl.MW}×${fl.MH}`;
  }
  const glMs = performance.now() - gl0;
  ok(badLong === 0, 'Pisos de 40 alas: 40 mini-mazmorras, 39 compuertas, todo alcanzable al abrirlas', `${badLong} fallos`);
  ok(glMs < 4000, `Generar 4 pisos de 40 alas rápido (${glMs.toFixed(0)} ms) — ${longInfo}`);
  ok(WINGS_LONG * 7.5 === 300, `Modo 5 horas: ${WINGS_LONG} alas × 7,5 min = ${WINGS_LONG * 7.5 / 60} h por piso`);
  ok(generateFloor(7).wings.length === WINGS_LONG && generateFloor(7).wingsTotal === WINGS_LONG, 'generateFloor sin wings genera igualmente 40 alas (no hay versión corta)');
  G.auto = false; G.heroes = []; loadFloor(7, { keepAlmas: false });
  ok(G.fl.wingsTotal === WINGS_LONG && G.fl.wings.length === WINGS_LONG && G.heroes.length === 3, 'Partida normal: el piso se carga con 40 alas y 3 héroes');

  /* 3. Todos los enemigos caen en 2 golpes (Extrema) */
  load(1);
  ok(G.enemies.length === 7 && G.enemies.every(e => e.hp === ENEMY_HITS && e.alive), 'Piso 1: 7 enemigos (6 + guardián), todos con 2 golpes');
  const rata = G.enemies.find(e => e.type === 'rata' && !e.isGuardian);
  const alma0 = G.heroes[2].res;
  hitEnemy(rata, 1, 'test'); const vivo1 = rata.alive, hp1 = rata.hp;
  hitEnemy(rata, 1, 'test');
  ok(vivo1 && hp1 === 1 && !rata.alive, 'Un enemigo normal aguanta 1 golpe y cae al 2.º');
  ok(G.heroes[2].res === Math.min(9, alma0 + 1), 'Alma +1 por enemigo con alma que cae');
  load(1);
  const cent = G.enemies.find(e => e.type === 'centinela');
  hitEnemy(cent, 1, 'test'); hitEnemy(cent, 1, 'test');
  ok(!cent.alive && G.heroes[2].res === 2, 'El Centinela de hojalata cae en 2 golpes y no da Almas (no tiene alma)');
  load(1);
  const esp = G.enemies.find(e => e.type === 'espectro');
  esp.markedUntil = G.time + 5; hitEnemy(esp, 1, 'test');
  ok(!esp.alive, 'Marcado: el siguiente golpe cuenta doble y mata de 1 golpe');
  load(1);
  const rata2 = G.enemies.find(e => e.type === 'rata' && !e.isGuardian);
  rata2.markedUntil = G.time + 5; hitEnemy(rata2, 1, 'paja');
  ok(!rata2.alive && G.heroes[2].res === 4, 'Muñeco de paja sobre marcado: mata y recupera 1 Alma extra', `Almas ${G.heroes[2].res}`);
  for (const n of [2, 3, 5, 50, 400, 800]) { load(n); if (!G.enemies.every(e => e.hp === ENEMY_HITS)) { ok(false, `Piso ${n}: todos los enemigos empiezan con 2 golpes`); break; } if (n === 800) ok(true, 'Pisos 2, 3, 5, 50, 400 y 800: todos los enemigos empiezan con 2 golpes'); }

  /* 4. Sanguijuela: 25 % de la Vida máxima por segundo (Extrema) */
  load(1); G.active = 0;
  const g0h = G.heroes[0], gHp = g0h.hp;
  let lee = G.enemies.filter(e => e.type === 'sanguijuela');
  lee[0].latched = true;
  updateDrain(0.5); updateDrain(0.5);
  const loss1 = gHp - g0h.hp;
  ok(Math.abs(loss1 - 0.25 * g0h.maxHp) < 1e-6, `Sanguijuela: 1 s drena 25 % de la Vida máxima (${loss1.toFixed(2)} de ${g0h.maxHp})`);
  load(1); G.active = 0;
  const g1h = G.heroes[0], g1Hp = g1h.hp;
  lee = G.enemies.filter(e => e.type === 'sanguijuela'); lee[0].latched = true; lee[1].latched = true;
  updateDrain(1.0);
  ok(Math.abs((g1Hp - g1h.hp) - 0.5 * g1h.maxHp) < 1e-6, 'Dos sanguijuelas adheridas drenan 50 % de la Vida máxima por segundo');
  load(1); G.active = 0;
  const g2h = G.heroes[0]; g2h.hp = 5;
  const lee2 = G.enemies.find(e => e.type === 'sanguijuela'); lee2.latched = true;
  updateDrain(1.0);
  ok(!g2h.alive && G.active !== 0 && G.mode === 'play', 'Si la sanguijuela deja al héroe activo a 0, cae Derribado y salta a otro héroe');
  load(1);
  const lee3 = G.enemies.find(e => e.type === 'sanguijuela');
  G.player.x = 3.5; G.player.y = 3.5; lee3.x = 4.3; lee3.y = 3.5; lee3.awake = true;
  updateLeech(lee3, 3.5 - 4.3, 0, 0.8, 0.016);
  ok(lee3.latched === true, 'La sanguijuela se adhiere al acercarse y queda marcada como ADHERIDA');

  /* 5. Dificultad Extrema y Extra Extrema */
  G.difficulty = 'extrema'; load(1);
  const rataE = G.enemies.find(e => e.type === 'rata' && !e.isGuardian);
  const plE = G.player;
  let dirFound = null;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    let okDir = true;
    for (let d = 0.5; d <= 1.0; d += 0.1) if (wallAt(G.fl, plE.x + dx * d, plE.y + dy * d)) { okDir = false; break; }
    if (okDir) { dirFound = [dx, dy]; break; }
  }
  if (dirFound) {
    rataE.x = plE.x + dirFound[0] * 0.8; rataE.y = plE.y + dirFound[1] * 0.8; rataE.awake = true; rataE.cd = 0; G.heroes[0].hp = 34;
    const savedAct = G.active; G.active = 0;
    updateEnemies(0.016);
    const loss = 34 - G.heroes[0].hp;
    ok(Math.abs(loss - Math.round(4 * G.fl.dmgMul * 1.7)) < 0.01, `Extrema: la Rata de foso pega ${Math.round(4 * G.fl.dmgMul * 1.7)} (×1,7)`, `perdió ${loss}`);
    G.active = savedAct;
  } else ok(false, 'Extrema: find open cell for rata test');
  load(1); G.heroes[0].hp = 5; G.heroes[1].res = 5; G.active = 1; utility();
  ok(Math.abs(G.heroes[0].hp - 11) < 0.01, `Extrema: Sutura arcana cura 6 (${G.heroes[0].hp})`);
  load(1);
  const gE = G.guardian, plG = G.player; let shotCells = null;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    let good = true;
    for (let d = 0.6; d <= 3.6; d += 0.25) if (wallAt(G.fl, plG.x + dx * d, plG.y + dy * d)) { good = false; break; }
    if (good) { shotCells = [dx, dy]; break; }
  }
  if (shotCells) {
    gE.x = plG.x + shotCells[0] * 3.4; gE.y = plG.y + shotCells[1] * 3.4; gE.awake = true; gE.cd = 0; gE.tpCd = 99;
    updateEnemies(0.016);
    const shots = G.projectiles.filter(p => !p.friendly).length;
    ok(shots === 2, `Extrema: El Brujo Malvado dispara ${shots} proyectiles (1 + 1 extra)`, `disparó ${shots}`);
  } else ok(true, 'Extrema: (sin pasillo recto para el disparo extra; se omite)');
  load(1); G.heroes[1].res = 0; G.heroes[1].regenT = 0.1; updateHeroes(0.11);
  ok(G.heroes[1].res === 1 && Math.abs(G.heroes[1].regenT - 2.2 * 1.7) < 1e-6, 'Extrema: el Maná del Mago tarda ×1,7 en regenerar');

  /* Extra Extrema: 10.000 de Vida y matan de un golpe */
  G.difficulty = 'extra'; load(1);
  ok(G.enemies.every(e => e.hp === 10000 && e.alive), 'Extra Extrema: todos los enemigos (y el guardián) tienen 10.000 de Vida');
  const rataX = G.enemies.find(e => e.type === 'rata' && !e.isGuardian);
  hitEnemy(rataX, 1, 'test'); hitEnemy(rataX, 1, 'test');
  ok(rataX.alive && rataX.hp === 9998, 'Extra Extrema: dos golpes apenas le quitan 2 de 10.000', `hp ${rataX.hp}`);
  G.active = 0; G.heroes[0].hp = 34; hurtActive(4);
  ok(!G.heroes[0].alive && G.active !== 0, 'Extra Extrema: cualquier golpe derriba de un solo toque al Guerrero de 34 de Vida');
  load(1); G.active = 0;
  const leeX = G.enemies.find(e => e.type === 'sanguijuela'); leeX.latched = true;
  updateDrain(0.016);
  ok(!G.heroes[0].alive, 'Extra Extrema: la sanguijuela adherida mata al instante');
  load(1); G.active = 0; G.heroes[0].hp = 34; hurtActive(9999);
  ok(!G.heroes[0].alive, 'Extra Extrema: también mata el daño enorme');
  G.difficulty = 'extrema';

  /* 6. Puzzles de un ala: clase correcta, secuencia, salida y paso de piso */
  load(1); G.active = 0;
  const fl1 = G.fl, w0 = fl1.wings[0], N = w0.puzzles.length;
  const stand = p => { G.player.x = p.x + 0.5; G.player.y = p.y + 0.5; G.player.a = 0; };
  const p0 = w0.puzzles.find(p => p.order === 0);
  stand(p0);
  const right0 = heroSlot(PUZZLE_DEFS[p0.type].hero), wrong0 = (right0 + 1) % G.heroes.length;
  G.active = wrong0; interact();
  ok(!p0.solved && G.nextPuzzleIdx === 0, 'Puzzle: la clase equivocada no puede resolverlo');
  G.active = right0; interact();
  ok(p0.solved && G.nextPuzzleIdx === 1, 'Puzzle: la clase correcta resuelve el primer glifo');
  const p2 = w0.puzzles.find(p => p.order === 2);
  if (p2) {
    stand(p2); G.active = heroSlot(PUZZLE_DEFS[p2.type].hero); interact();
    ok(!p2.solved && G.nextPuzzleIdx === 0 && w0.puzzles.every(p => !p.solved), 'Puzzle: resolver fuera de orden rompe la secuencia y reinicia los sellos');
  } else ok(false, 'Puzzle: el ala 0 del piso 1 debería tener un tercer glifo');
  for (let k = 0; k < N; k++) { const p = w0.puzzles.find(x => x.order === k); stand(p); G.active = heroSlot(PUZZLE_DEFS[p.type].hero); interact(); }
  ok(G.nextPuzzleIdx === N && !G.exitOpen && G.guardian.alive, 'Puzzle: secuencia completa con el guardián vivo aún no abre la escalera');
  hitEnemy(G.guardian, 1, 'test'); const gAlive1 = G.guardian.alive;
  hitEnemy(G.guardian, 1, 'test');
  ok(gAlive1 && !G.guardian.alive && G.exitOpen, 'Guardián: cae en 2 golpes y entonces se abre la escalera');
  const almasBefore = G.heroes[2].res;
  G.player.x = fl1.exit.x + 0.5; G.player.y = fl1.exit.y + 0.5;
  tick(0.016);
  ok(G.mode === 'floorDone', 'Escalera abierta: pisarla sella el piso', `modo ${G.mode}`);
  nextFloor();
  ok(G.floorN === 2 && G.mode === 'play' && G.heroes[2].res === almasBefore && G.heroes.every(h => h.alive && h.hp === h.maxHp), 'Bajar de piso: héroes de pie, Almas conservadas, siguiente piso completo de 40 alas');
  ok(G.fl.wingsTotal === WINGS_LONG, 'El piso 2 también tiene 40 alas');

  /* 7. Pisos de varias alas: sellar un ala abre la compuerta y se entra en la siguiente */
  load(1, false, 3);
  ok(G.fl.wings.length === 3 && G.wingIdx === 0 && G.fl.gates.length === 2, 'Piso de 3 alas: 3 alas, 2 compuertas, empieza en el ala 1');
  {
    const wA = G.fl.wings[0], gate = wA.gateOut;
    ok(!!gate && G.fl.grid[gate.idx] > 0, 'Compuerta del ala 1 cerrada al empezar');
    for (let k = 0; k < wA.puzzles.length; k++) { const p = wA.puzzles.find(x => x.order === k); G.player.x = p.x + 0.5; G.player.y = p.y + 0.5; G.player.a = 0; G.active = heroSlot(PUZZLE_DEFS[p.type].hero); interact(); }
    ok(wA.puzzles.every(p => p.solved), 'Ala 1: todos sus sellos resueltos');
    ok(G.fl.grid[gate.idx] > 0, 'Ala 1: con el guardián vivo la compuerta sigue cerrada');
    hitEnemy(G.guardian, 1, 'test'); hitEnemy(G.guardian, 1, 'test');
    ok(G.fl.grid[gate.idx] === 0 && wA.sealed && G.wingsSealed === 1 && !G.exitOpen, 'Ala 1 sellada: la compuerta se abre y la escalera sigue esperando al ala 3');
    const nw = G.fl.wings[1];
    G.player.x = nw.spawn.x + 0.5; G.player.y = nw.spawn.y + 0.5;
    tick(0.016);
    ok(G.wingIdx === 1 && G.guardian === G.wingRT[1].guardian && G.guardian.alive && G.nextPuzzleIdx === 0 && G.enemies.some(e => e.wing === 1), 'Al entrar en el ala 2 se activan su guardián, sus enemigos y su secuencia');
    ok(G.fl.wings[1].guardianType === GUARDIAN_CYCLE[1], 'Guardián del ala 2: rota por el ciclo (Bibliotecario Sin Ojos)');
  }

  /* 8. Bot genio completo en piso de 3 alas en Extrema (recorre compuertas y sella el piso) */
  G.difficulty = 'extrema';
  G.testMode = true; G.auto = true; G.noLock = true; G.heroes = [];
  loadFloor(1, { keepAlmas: false, wings: 3 }); G.auto = true;
  let steps3 = 0, retries3 = 0;
  for (; steps3 < 60 * 480 && G.mode !== 'floorDone' && G.mode !== 'victory'; steps3++) { tick(1 / 60); if (G.mode === 'defeat') retries3++; }
  ok(G.mode === 'floorDone' && G.wingsSealed === 3, 'Bot genio: completa un piso de 3 alas en Extrema (puzzles + 3 guardianes + 2 compuertas + escalera)', `modo ${G.mode}, alas ${G.wingsSealed}/3, ${(steps3 / 60).toFixed(1)} s, bajas ${G.kills}, caídas ${retries3}`);
  G.auto = false; G.heroes = []; hideAllOverlays();

  /* 9. Render sin errores */
  G.difficulty = 'extrema'; load(1);
  try {
    renderScene(0.5);
    const img = ctx.getImageData(0, 0, VW, VH).data; const seen = new Set(); let nonBlack = 0;
    for (let i = 0; i < img.length; i += 4 * 211) { const key = (img[i] >> 4) + ',' + (img[i + 1] >> 4) + ',' + (img[i + 2] >> 4); seen.add(key); if (img[i] + img[i + 1] + img[i + 2] > 24) nonBlack++; }
    ok(seen.size > 12 && nonBlack > 30, `Render 3D dibuja la escena (${seen.size} colores, ${nonBlack} muestras con luz)`);
    ok(img[3] === 255, 'Lienzo opaco');
  } catch (e) { ok(false, 'Render 3D sin excepciones', e.message); }

  /* 10. Bots aliados idiotas: lentos, mala puntería y se distraen; el bot de la demo es un genio */
  G.testMode = true; G.auto = false; G.noLock = true; G.heroes = []; G.bots = 2; G.coop = false;
  loadFloor(1, { keepAlmas: false, wings: 1 });
  ok(G.heroes.length === 3 && G.heroes[1].bot && G.heroes[2].bot && !G.heroes[0].bot, 'Bots aliados (2): Mago y Macumbero juegan solos como bots; el Guerrero es del jugador');
  {
    const realRnd = Math.random;
    /* Coloca la rata en una celda de suelo contigua y a la vista del escuadrón. */
    const placeRata = e => {
      const px = Math.floor(G.player.x), py = Math.floor(G.player.y);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        const nx = px + dx, ny = py + dy;
        if (nx < 0 || ny < 0 || nx >= G.fl.MW || ny >= G.fl.MH || G.fl.grid[ny * G.fl.MW + nx] !== 0) continue;
        let clear = true;
        for (let t = 0.2; t <= 1.05; t += 0.15) if (wallAt(G.fl, G.player.x + dx * t, G.player.y + dy * t)) { clear = false; break; }
        if (!clear) continue;
        e.x = nx + 0.5; e.y = ny + 0.5; return true;
      }
      return false;
    };
    Math.random = () => 0.999; /* mala suerte total: los bots fallan y se distraen */
    const tgt = G.enemies.find(e => e.type === 'rata' && !e.isGuardian);
    const op = nextOrderedPuzzle();
    G.player.x = op.x + 0.5; G.player.y = op.y + 0.5;
    const placed1 = placeRata(tgt);
    tgt.awake = false; tgt.cd = 99; tgt.hp = 2; tgt.latched = false;
    tickFor(7);
    ok(placed1 && tgt.alive && !op.solved, 'Bots aliados idiotas: 7 s con el sello y la rata encima y no resuelven ni aciertan un golpe', `rata viva=${tgt.alive}, sello=${op.solved}`);
    /* Con suerte (error de puntería 0) sí aciertan: no están rotos, solo son idiotas. */
    Math.random = () => 0.5;
    G.player.x = op.x + 0.5; G.player.y = op.y + 0.5;
    const placed2 = placeRata(tgt);
    tgt.awake = false; tgt.cd = 99; tgt.hp = 2; tgt.latched = false;
    let kt = 0; for (; kt < 60 * 12 && tgt.alive; kt++) tick(1 / 60);
    Math.random = realRnd;
    ok(placed2 && !tgt.alive, `Bot aliado idiota: solo acierta cuando tiene suerte (rata de 2 golpes cae en ${(kt / 60).toFixed(1)} s)`, `viva=${tgt.alive}`);
  }
  {
    /* Si el Mago cae, otro héroe puede reanimarlo con E (si no, un puzzle de runa sería un punto muerto) */
    G.auto = false; load(1); G.active = 0; G.heroes[1].alive = false; G.heroes[1].hp = 0;
    const okRev = interact();
    ok(okRev && G.heroes[1].alive && G.heroes[1].hp === 8, 'Reanimar: si el Mago está Derribado, el Guerrero lo levanta con E (8 de Vida)', `rev=${okRev}, vivo=${G.heroes[1].alive}`);
  }

  /* 11. 3 héroes por partida: se elige qué clase queda fuera y sus sellos no aparecen */
  {
    G.party = DEFAULT_PARTY.slice(); G.auto = false; G.heroes = []; loadFloor(1, { keepAlmas: false, wings: 1 });
    ok(G.heroes.length === 3 && G.cardEls.length === 3 && G.heroes.map(h => h.name).join(',') === 'Guerrero,Mago,Macumbero', 'Partida por defecto: exactamente 3 héroes distintos (Guerrero, Mago, Macumbero) y 3 tarjetas', G.heroes.map(h => h.name).join(','));
    ok(G.heroes.every(h => h.key === String(h.idx + 1)), 'Teclas 1, 2 y 3 para los 3 héroes de la partida');
    ok(new Set(G.heroes.map(h => h.cls)).size === 3, 'Los 3 héroes de la partida son de clases distintas');
    ok(generateFloor(1, 1, [0, 1, 2]).wings[0].puzzles.every(p => PUZZLE_DEFS[p.type].hero !== 3), 'Sin Guardia en el grupo: no hay sellos de puerta imperial');
    const floorSeals = generateFloor(31, 1, [0, 1, 2]);
    ok(floorSeals.wings[0].puzzles.length === 3 && new Set(floorSeals.wings[0].puzzles.map(p => p.type)).size === 3 && floorSeals.wings[0].puzzles.every(p => PUZZLE_DEFS[p.type].hero < 3), 'Con 3 héroes cada ala tiene 3 sellos, uno de cada clase del grupo');
  }
  {
    /* Grupo sin Mago: Guerrero, Macumbero, Guardia (0,2,3) */
    G.party = [0, 2, 3]; G.heroes = []; loadFloor(3, { keepAlmas: false, wings: 1 });
    ok(G.heroes.map(h => h.name).join(',') === 'Guerrero,Macumbero,Guardia Imperial' && G.heroes[1].cls === 2 && G.heroes[1].resName === 'Almas', 'Grupo sin Mago: Guerrero, Macumbero (Almas en el 2.º puesto) y Guardia Imperial');
    ok(heroSlot(1) === -1 && G.fl.wings[0].puzzles.every(p => p.type !== 'runa') && generateFloor(3, 1, [0, 2, 3]).puzzles.every(p => p.type !== 'runa'), 'Sin Mago en el grupo: no hay sellos de runa en el piso');
    const almaSlot = G.heroes[1].res, rataM = G.enemies.find(e => e.type === 'rata' && !e.isGuardian);
    hitEnemy(rataM, 1, 'test'); hitEnemy(rataM, 1, 'test');
    ok(G.heroes[1].res === Math.min(9, almaSlot + 1), 'Sin Mago: el Macumbero (en el 2.º puesto) sigue ganando Almas al caer enemigos con alma');
    const pAltar = G.fl.wings[0].puzzles.find(p => p.type === 'altar');
    if (pAltar) { G.player.x = pAltar.x + 0.5; G.player.y = pAltar.y + 0.5; G.active = 1; G.nextPuzzleIdx = pAltar.order; ok(interact(), 'Sin Mago: el Macumbero en el 2.º puesto puede leer altares con E'); }
    else ok(true, 'Sin Mago: (el ala 0 no trae altar; se omite la lectura)');
  }
  {
    /* Grupo sin Macumbero: Guerrero, Mago, Guardia (0,1,3) */
    G.party = [0, 1, 3]; G.heroes = []; loadFloor(4, { keepAlmas: false, wings: 1 });
    ok(G.heroes.map(h => h.name).join(',') === 'Guerrero,Mago,Guardia Imperial' && !G.heroes.some(h => h.cls === 2), 'Grupo sin Macumbero: Guerrero, Mago y Guardia Imperial');
    ok(generateFloor(4, 1, [0, 1, 3]).puzzles.every(p => p.type !== 'altar'), 'Sin Macumbero en el grupo: no hay altares de huesos');
    const r4 = G.enemies.find(e => e.type === 'rata' && !e.isGuardian); let noCrash = true;
    try { hitEnemy(r4, 1, 'test'); hitEnemy(r4, 1, 'test'); } catch (e) { noCrash = false; }
    ok(noCrash && !r4.alive, 'Sin Macumbero: matar enemigos con alma no da errores (no hay a quién dar Almas)');
  }
  {
    /* Grupo sin Guerrero: Mago, Macumbero, Guardia (1,2,3) */
    G.party = [1, 2, 3]; G.heroes = []; loadFloor(5, { keepAlmas: false, wings: 1 });
    ok(G.heroes.map(h => h.name).join(',') === 'Mago,Macumbero,Guardia Imperial', 'Grupo sin Guerrero: Mago, Macumbero y Guardia Imperial');
    ok(generateFloor(5, 1, [1, 2, 3]).puzzles.every(p => p.type !== 'grieta'), 'Sin Guerrero en el grupo: no hay grietas en el muro');
  }
  {
    /* Determinismo con grupo y selector */
    ok(JSON.stringify(generateFloor(9, 1, [0, 2, 3])) === JSON.stringify(generateFloor(9, 1, [0, 2, 3])), 'Generación determinista con el mismo grupo de 3');
    const savedMode = G.mode; G.mode = 'menu'; G.party = DEFAULT_PARTY.slice();
    setPartyFromExcluded(1);
    ok(JSON.stringify(G.party) === '[0,2,3]' && G.cardEls.length === 3, 'Selector de grupo: «sin Mago» deja 3 héroes y 3 tarjetas');
    setPartyFromExcluded(3);
    ok(JSON.stringify(G.party) === '[0,1,2]', 'Selector de grupo: «sin Guardia» vuelve al grupo por defecto');
    G.mode = savedMode;
  }

  /* 12. Cooperativo local (2.º jugador en la misma pantalla) con 3 héroes */
  G.difficulty = 'extrema'; G.auto = false; G.coop = true; G.bots = 2; G.heroes = [];
  loadFloor(1, { keepAlmas: false, wings: 1 });
  ok(G.coop && !G.heroes[0].bot && !G.heroes[1].bot && G.heroes[2].bot, 'Cooperativo: Jugador 2 lleva al 2.º héroe (Mago); el Macumbero es bot aliado; el Guerrero es del Jugador 1');
  {
    G.projectiles = [];
    withHero(1, G.player.a, () => primary(1));
    ok(G.projectiles.some(p => p.kind === 'arcano' && p.friendly), 'Cooperativo: el ataque del Jugador 2 (Mago) dispara un proyectil arcano');
    G.heroes[0].hp = 5; G.heroes[1].res = 5;
    withHero(1, null, () => utility(1));
    ok(Math.abs(G.heroes[0].hp - 11) < 0.01, `Cooperativo: la Sutura arcana del Jugador 2 cura 6 al Guerrero (${G.heroes[0].hp})`);
  }
  G.coop = false; G.bots = 0;

  /* 13. Partida automática: piso 1 completo en Extrema con el bot genio y 3 héroes */
  G.difficulty = 'extrema'; G.auto = true; G.noLock = true; G.heroes = [];
  loadFloor(1, { keepAlmas: false, wings: 1 }); G.auto = true; G.noLock = true;
  let botSteps = 0, retries1 = 0;
  for (; botSteps < 60 * 240 && G.mode !== 'floorDone' && G.mode !== 'victory'; botSteps++) { tick(1 / 60); if (G.mode === 'defeat') retries1++; }
  const botInfo = `modo ${G.mode}, ${(botSteps / 60).toFixed(1)} s, bajas ${G.kills}, almas ${almasCount()}, en pie ${G.heroes.filter(h => h.alive).length}/3, caídas ${retries1}, piso ${G.floorN}`;
  ok(G.mode === 'floorDone' && G.floorN === 1, 'Bot genio: completa el piso 1 entero en Extrema (puzzles + guardián + escalera)', botInfo);
  out.push('INFO bot piso 1 (extrema): ' + botInfo);
  G.auto = false; G.noLock = true; G.heroes = []; hideAllOverlays();

  G.difficulty = 'extra'; G.testMode = true; G.auto = false; startDemo(1);
  ok(G.auto && G.difficulty === 'extra' && G.floorN === 1 && G.fl.wingsTotal === 1 && G.enemies.every(e => e.hp === 10000), 'Demo en Extra Extrema: respeta la dificultad elegida (no fuerza Extrema), empieza en el piso 1 con enemigos de 10.000 de Vida y 1 ala de demo');
  ok(/EXTRA EXTREMA/.test($('demoText').textContent) && /1 golpe/.test($('demoText').textContent), 'Demo en Extra Extrema: la barra de demo indica EXTRA EXTREMA (1 golpe)', $('demoText').textContent);
  {
    let demoDeaths = 0, prevMode = G.mode;
    for (let i = 0; i < 60 * 20; i++) { tick(1 / 60); if (prevMode === 'play' && G.mode === 'defeat') demoDeaths++; prevMode = G.mode; }
    ok(demoDeaths >= 1 && G.difficulty === 'extra' && G.auto, 'Demo en Extra Extrema: el bot genio juega con las reglas reales y cae al primer golpe (sigue en Extra Extrema)', `caídas ${demoDeaths}, modo ${G.mode}`);
    takeControl();
    ok(!G.auto && G.difficulty === 'extra' && G.mode === 'play' && G.floorN === 1 && G.fl.wingsTotal === WINGS_LONG && G.heroes.every(h => !h.bot), 'Demo en Extra Extrema: «Tomar el control» te deja jugar en Extra Extrema el piso 1 completo de 40 alas', `dif ${G.difficulty}, alas ${G.fl.wingsTotal}, modo ${G.mode}`);
  }
  G.auto = false; G.difficulty = 'extrema'; G.heroes = []; G.noLock = true; hideAllOverlays();

  /* 14. Modo «Ver cómo juega»: el bot genio encadena pisos y «Tomar el control» carga el piso completo */
  G.difficulty = 'extrema'; G.testMode = true; G.auto = true; G.noLock = true; G.demoSealed = 0; G.heroes = [];
  loadFloor(1, { keepAlmas: false, wings: 1 }); G.auto = true;
  let demoSteps = 0, demoRetries = 0;
  for (; demoSteps < 60 * 420 && G.floorN < 3; demoSteps++) { tick(1 / 60); if (G.mode === 'defeat') demoRetries++; }
  const demoInfo = `piso ${G.floorN}, sellados ${G.demoSealed}, modo ${G.mode}, ${(demoSteps / 60).toFixed(1)} s, caídas ${demoRetries}, hp ${G.heroes.map(h => (h.alive ? Math.ceil(h.hp) : 'X')).join('/')}, secuencia ${G.nextPuzzleIdx}/${currentWing() ? currentWing().puzzles.length : 0}`;
  ok(G.demoSealed >= 2 && G.floorN === G.demoSealed + 1 && G.mode === 'play', 'Demo: el bot genio encadena pisos seguidos (1 → 2 → 3) sin tocar nada', demoInfo);
  const floorBeforeTake = G.floorN;
  takeControl();
  ok(!G.auto && G.mode === 'play' && G.floorN === floorBeforeTake && G.noLock === false && G.heroes.every(h => !h.bot) && G.fl.wingsTotal === WINGS_LONG, 'Demo: «Tomar el control» pasa a juego manual en el piso actual, ahora completo con 40 alas', `alas ${G.fl.wingsTotal}, modo ${G.mode}`);
  G.noLock = true;

  /* 15. Bot genio en pisos sueltos en Extrema (para que la demo no se atasque) */
  G.difficulty = 'extrema';
  for (const n of [2, 3, 17, 123, 400, 800]) {
    G.auto = true; G.noLock = true; G.demoSealed = 0; G.heroes = [];
    loadFloor(n, { keepAlmas: false, wings: 1 }); G.auto = true; G.noLock = true;
    let steps = 0, retries = 0;
    for (; steps < 60 * 300 && G.mode !== 'floorDone' && G.mode !== 'victory'; steps++) {
      tick(1 / 60);
      if (G.mode === 'defeat') retries++;
    }
    const info = `modo ${G.mode}, ${(steps / 60).toFixed(1)} s, bajas ${G.kills}, almas ${almasCount()}, en pie ${G.heroes.filter(h => h.alive).length}/3, caídas ${retries}`;
    ok(G.mode === 'floorDone' || G.mode === 'victory', `Bot genio: completa el piso ${n} en Extrema`, info);
    out.push(`INFO bot piso ${n} (extrema): ${info}`);
  }
  G.auto = false; G.noLock = true; G.heroes = []; G.demoSealed = 0; G.bots = 0; G.coop = false; G.difficulty = 'extrema'; G.party = DEFAULT_PARTY.slice(); hideAllOverlays();

  /* 16. Aviso de Extra Extrema (mata de un solo golpe) y selector de dificultad */
  {
    const start = $('startScreen'); start.classList.add('on');
    const exBtn = document.querySelector('#startScreen .diff-btn[data-diff="extra"]');
    exBtn.click();
    ok(G.difficulty === 'extra', 'Poner Extra Extrema desde el botón del título');
    const dd = $('diffDesc'), pw = $('pauseWarn');
    ok(dd.classList.contains('warn') && /AVISO/.test(dd.textContent) && /un solo toque/i.test(dd.textContent), 'Extra Extrema muestra un AVISO visible: cualquier golpe te mata de un solo toque', dd.textContent);
    ok(pw && pw.style.display !== 'none' && /AVISO/.test(pw.textContent) && /un solo toque/i.test(pw.textContent), 'El aviso de Extra Extrema también aparece en la pantalla de pausa');
    ok($('lobbyWarn') && /AVISO/.test($('lobbyWarn').textContent) && /un solo toque/i.test($('lobbyWarn').textContent), 'El lobby online tiene aviso de Extra Extrema');
    const ldb = [...document.querySelectorAll('.lobby-diff-btn')].map(b => b.dataset.lobbyDiff);
    ok(ldb.join(',') === 'extrema,extra', 'El anfitrión puede elegir Extrema o Extra Extrema en el lobby online', ldb.join(','));
    updateHudStatic();
    ok($('diffChip').textContent === 'EXTRA EXTREMA · 1 GOLPE', 'El HUD avisa en Extra Extrema: «EXTRA EXTREMA · 1 GOLPE»', $('diffChip').textContent);
    document.querySelector('#startScreen .diff-btn[data-diff="extrema"]').click();
    updateHudStatic();
    ok(G.difficulty === 'extrema' && !dd.classList.contains('warn') && pw.style.display === 'none', 'Volver a Extrema quita el aviso de un solo golpe');
    ok($('diffChip').textContent === 'EXTREMA', 'El HUD vuelve a mostrar solo EXTREMA');
    hideAllOverlays(); G.difficulty = 'extrema';
  }

  /* 17. Transporte online: código de sala, paquetes MQTT 3.1.1 y codec de enemigos */
  {
    const code = netGenRoomCode();
    ok(code.length === 5 && [...code].every(c => NET_CODE_ALPHABET.includes(c)), 'Código de sala online: 5 caracteres sin caracteres ambiguos', code);
    ok(netNormalizeCode('ab-12c!') === 'AB12C', 'Normalizar código de sala: mayúsculas, sin signos, 5 caracteres');
    ok(netTopicOf('ab12c') === 'lamazmorra/v1/AB12C', 'Tema MQTT único por sala');
    const cp = mqttConnectPacket('lmzTest', 30);
    ok(cp[0] === 0x10 && String.fromCharCode(cp[4], cp[5], cp[6], cp[7]) === 'MQTT' && cp[8] === 4 && cp[9] === 2, 'Paquete MQTT CONNECT 3.1.1 con protocolo MQTT y sesión limpia');
    const sp = mqttSubscribePacket(7, 'lamazmorra/v1/ABCDE');
    const sf = mqttParseFrames(sp).frames;
    ok(sf.length === 1 && sf[0].type === 8 && sp[0] === 0x82 && sp[2] === 0 && sp[3] === 7 && sp[4] === 0 && sp[5] === 19 && sp[sp.length - 1] === 0 && sp.length === 26, 'Paquete MQTT SUBSCRIBE completo (id, longitud del tema, tema y QoS)');
    const pub = mqttPublishPacket('lamazmorra/v1/ABCDE', '{"t":"hola"}');
    const pf = mqttParseFrames(pub).frames;
    const dec = (pf.length === 1 && pf[0].type === 3) ? mqttDecodePublish(pf[0].body) : null;
    ok(dec && dec.topic === 'lamazmorra/v1/ABCDE' && dec.payload === '{"t":"hola"}', 'Paquete MQTT PUBLISH: tema y JSON se decodifican intactos');
    const two = new Uint8Array(pub.length + sp.length); two.set(pub); two.set(sp, pub.length);
    const tf = mqttParseFrames(two);
    ok(tf.frames.length === 2 && tf.frames[0].type === 3 && tf.frames[1].type === 8 && tf.rest.length === 0, 'mqttParseFrames separa varios paquetes MQTT llegados juntos');
    const e0 = netEncodeEnemy({ type: 'brujo', x: 3.25, y: 4.5, hp: 10000, alive: true, latched: false, isGuardian: true, announced: true, awake: true, deathT: 0, bob: 1.2, hitFlash: 0.3, stun: 0, markedUntil: 12.5, tpCd: 4 });
    const d0 = netDecodeEnemy(e0);
    ok(d0.type === 'brujo' && d0.isGuardian && d0.alive && d0.hp === 10000 && Math.abs(d0.x - 3.25) < 0.011 && Math.abs(d0.y - 4.5) < 0.011, 'Instantánea online: enemigo/guardián codificado y reconstruido conserva tipo, Vida y posición');
  }

  if (typeof document.title === 'string') document.title = fail === 0 ? 'TESTS PASSED' : 'TESTS FAILED';
  const el = $('testOut');
  if (el) { el.style.display = 'block'; el.textContent = out.join('\n') + `\n\n${fail === 0 ? 'TESTS PASSED' : 'TESTS FAILED'} (${pass} ok, ${fail} fallos)`; }
  document.body.classList.add('testing');
}

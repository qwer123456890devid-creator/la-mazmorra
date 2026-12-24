/* La Mazmorra — motor 3D en primera persona (raycaster 2.5D tipo Doom) */
'use strict';

const VW = 960, VH = 600, HORIZON = VH / 2, FOVP = 0.92, RAY_STEP = 2;
const view = document.getElementById('view');
const ctx = view.getContext('2d');
const zBuf = new Float32Array(VW);

const THEMES = [
  { ceil: '#0a0806', floorA: '#3b3126', floorB: '#15110c', fog: '#0a0806', base: [94, 84, 68], mortar: [25, 22, 18], accent: [74, 92, 58] },
  { ceil: '#06090c', floorA: '#26323a', floorB: '#0d1418', fog: '#06090c', base: [70, 84, 94], mortar: [18, 24, 29], accent: [92, 134, 148] },
  { ceil: '#0b0a07', floorA: '#3e3a2c', floorB: '#14120d', fog: '#0b0a07', base: [112, 102, 82], mortar: [30, 27, 21], accent: [196, 182, 148] },
  { ceil: '#0c0705', floorA: '#3f2c22', floorB: '#160e0a', fog: '#0c0705', base: [102, 68, 52], mortar: [29, 18, 14], accent: [170, 106, 58] },
  { ceil: '#0a050c', floorA: '#35243a', floorB: '#120b15', fog: '#0a050c', base: [78, 46, 78], mortar: [23, 13, 25], accent: [176, 62, 104] }
];

const WALL_TEX = [];

function initTextures() {
  for (let th = 0; th < THEMES.length; th++) {
    const T = THEMES[th], arr = [];
    for (let v = 0; v < 4; v++) {
      const c = document.createElement('canvas'); c.width = 64; c.height = 64;
      const g = c.getContext('2d'); const rng = mulberry32(th * 977 + v * 131 + 7);
      g.fillStyle = `rgb(${T.mortar.join(',')})`; g.fillRect(0, 0, 64, 64);
      for (let row = 0; row < 8; row++) {
        const off = (row % 2) * 8;
        for (let col = -1; col < 4; col++) {
          const x = col * 16 + off + 1, y = row * 8 + 1, w = 14, h = 6;
          const k = 0.78 + rng() * 0.42;
          g.fillStyle = `rgb(${clamp(T.base[0] * k | 0, 0, 255)},${clamp(T.base[1] * k | 0, 0, 255)},${clamp(T.base[2] * k | 0, 0, 255)})`;
          g.fillRect(x, y, w, h);
          g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(x, y, w, 1);
          g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x, y + h - 1, w, 1);
          if (rng() < 0.28) { // desconchón / musgo / óxido
            g.fillStyle = `rgba(${T.accent.join(',')},${0.25 + rng() * 0.35})`;
            g.fillRect(x + 2 + rng() * 8, y + rng() * 4, 2 + rng() * 4, 1 + rng() * 2);
          }
        }
      }
      for (let i = 0; i < 5; i++) { // grietas
        let x = rng() * 64, y = rng() * 64; g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y);
        for (let s = 0; s < 4; s++) { x += (rng() - 0.5) * 10; y += 3 + rng() * 5; g.lineTo(x, y); } g.stroke();
      }
      if (th === 2 && v % 2 === 0) { // huesos incrustados en el Osario
        g.strokeStyle = 'rgba(214,201,168,.55)'; g.lineWidth = 1.5; g.beginPath();
        g.moveTo(10 + rng() * 20, 50); g.lineTo(22 + rng() * 20, 54); g.stroke();
      }
      if (th === 4) { g.fillStyle = 'rgba(200,50,80,.25)'; g.beginPath(); g.arc(32, 32, 5, 0, TAU); g.fill(); }
      arr.push(c);
    }
    WALL_TEX.push(arr);
  }
}

/* ---------- Raycast DDA ---------- */
function castRay(fl, px, py, rx, ry) {
  const g = fl.grid, MW = fl.MW, MH = fl.MH;
  let mapX = Math.floor(px), mapY = Math.floor(py);
  const dX = rx === 0 ? 1e30 : Math.abs(1 / rx), dY = ry === 0 ? 1e30 : Math.abs(1 / ry);
  let stepX, stepY, sideX, sideY;
  if (rx < 0) { stepX = -1; sideX = (px - mapX) * dX; } else { stepX = 1; sideX = (mapX + 1 - px) * dX; }
  if (ry < 0) { stepY = -1; sideY = (py - mapY) * dY; } else { stepY = 1; sideY = (mapY + 1 - py) * dY; }
  let side = 0, cell = 1, guard = 0, perp = 0;
  while (guard++ < 400) {
    if (sideX < sideY) { sideX += dX; mapX += stepX; side = 0; }
    else { sideY += dY; mapY += stepY; side = 1; }
    if (mapX < 0 || mapY < 0 || mapX >= MW || mapY >= MH) { cell = 1; perp = side === 0 ? sideX - dX : sideY - dY; break; }
    cell = g[mapY * MW + mapX];
    if (cell > 0) { perp = side === 0 ? sideX - dX : sideY - dY; break; }
  }
  perp = Math.max(0.02, perp);
  let wallX = side === 0 ? py + perp * ry : px + perp * rx;
  wallX -= Math.floor(wallX);
  return { perp, side, wallX, cell, mapX, mapY };
}
function hasLOS(fl, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, dist = Math.hypot(dx, dy);
  if (dist < 0.05) return true;
  const hit = castRay(fl, x1, y1, dx / dist, dy / dist);
  return hit.perp > dist - 0.12;
}
function projectSprite(sx, sy, px, py, dirX, dirY, planeX, planeY) {
  const dx = sx - px, dy = sy - py;
  const inv = 1 / (planeX * dirY - dirX * planeY);
  return { tx: inv * (dirY * dx - dirX * dy), ty: inv * (-planeY * dx + planeX * dy) };
}

/* ---------- Texto con contorno ---------- */
function drawText(text, x, y, size, color, weight) {
  ctx.font = `${weight || 'bold'} ${Math.max(8, size)}px Georgia, "Times New Roman", serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = Math.max(2, size * 0.16); ctx.strokeStyle = 'rgba(0,0,0,.85)';
  ctx.strokeText(text, x, y); ctx.fillStyle = color; ctx.fillText(text, x, y);
  ctx.textBaseline = 'alphabetic';
}

/* ---------- Guardianes y enemigos ---------- */
function drawWarlock(cx, baseY, w, h, t, e, pal, variant) {
  const bob = Math.sin(t * 2.2 + (e ? e.bob : 0)) * h * 0.012;
  ctx.save(); ctx.translate(cx, baseY - bob);
  const pulse = 0.72 + Math.sin(t * 7) * 0.28;
  // aura
  const aura = ctx.createRadialGradient(0, -h * 0.45, h * 0.02, 0, -h * 0.45, h * 0.72);
  aura.addColorStop(0, pal.glow + '55'); aura.addColorStop(0.55, pal.glow + '18'); aura.addColorStop(1, pal.glow + '00');
  ctx.fillStyle = aura; ctx.beginPath(); ctx.arc(0, -h * 0.45, h * 0.72, 0, TAU); ctx.fill();
  // capa / túnica
  ctx.fillStyle = pal.robe;
  ctx.beginPath(); ctx.moveTo(-w * 0.46, 0); ctx.quadraticCurveTo(-w * 0.38, -h * 0.32, -w * 0.24, -h * 0.62);
  ctx.quadraticCurveTo(0, -h * 0.74, w * 0.24, -h * 0.62);
  ctx.quadraticCurveTo(w * 0.38, -h * 0.32, w * 0.46, 0); ctx.closePath(); ctx.fill();
  // pliegues
  ctx.strokeStyle = pal.trim; ctx.lineWidth = Math.max(1.5, w * 0.025); ctx.globalAlpha *= 0.8;
  for (const k of [-0.22, 0, 0.22]) { ctx.beginPath(); ctx.moveTo(k * w, -h * 0.05); ctx.quadraticCurveTo(k * w * 0.8, -h * 0.35, k * w * 0.55, -h * 0.6); ctx.stroke(); }
  ctx.globalAlpha /= 0.8;
  // runas del pecho
  ctx.fillStyle = pal.glow; ctx.font = `bold ${Math.max(9, h * 0.085)}px Georgia`; ctx.textAlign = 'center';
  ctx.fillText('✦', -w * 0.1, -h * 0.3); ctx.fillText('☽', w * 0.1, -h * 0.18);
  // rostro
  ctx.fillStyle = pal.skin; ctx.beginPath(); ctx.ellipse(0, -h * 0.68, w * 0.13, h * 0.085, 0, 0, TAU); ctx.fill();
  // ojos
  ctx.fillStyle = '#ff3b22'; ctx.shadowColor = '#ff3b22'; ctx.shadowBlur = Math.max(4, h * 0.04);
  ctx.beginPath(); ctx.arc(-w * 0.055, -h * 0.69, Math.max(1.5, h * 0.014), 0, TAU); ctx.arc(w * 0.055, -h * 0.69, Math.max(1.5, h * 0.014), 0, TAU); ctx.fill();
  ctx.shadowBlur = 0;
  if (variant === 'madre' || variant === 'bibliotecario') { // corona de huesos / aureola de páginas
    ctx.strokeStyle = pal.trim; ctx.lineWidth = Math.max(2, w * 0.03);
    if (variant === 'madre') {
      ctx.beginPath(); for (let i = -3; i <= 3; i++) { ctx.moveTo(i * w * 0.06, -h * 0.76); ctx.lineTo(i * w * 0.07, -h * 0.86 - (i % 2 ? 0 : h * 0.03)); } ctx.stroke();
    } else {
      ctx.beginPath(); ctx.ellipse(0, -h * 0.86, w * 0.26, h * 0.045, 0, 0, TAU); ctx.stroke();
      ctx.fillStyle = '#e8e2d2'; for (let i = -2; i <= 2; i++) { ctx.fillRect(i * w * 0.09 - w * 0.025, -h * 0.9, w * 0.05, h * 0.06); }
    }
  }
  if (pal.hat) { // sombrero puntiagudo de brujo
    ctx.fillStyle = pal.robe2 || '#241438';
    ctx.beginPath(); ctx.moveTo(-w * 0.34, -h * 0.74); ctx.quadraticCurveTo(-w * 0.12, -h * 0.82, -w * 0.06, -h * 1.03);
    ctx.quadraticCurveTo(w * 0.06, -h * 0.94, w * 0.2, -h * 0.92); ctx.lineTo(w * 0.36, -h * 0.74); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = pal.trim; ctx.lineWidth = Math.max(1.5, w * 0.022); ctx.stroke();
    ctx.fillStyle = pal.trim; ctx.beginPath(); ctx.ellipse(0, -h * 0.74, w * 0.4, h * 0.035, 0, 0, TAU); ctx.fill();
  } else {
    ctx.fillStyle = pal.robe2 || '#16121c'; // capucha
    ctx.beginPath(); ctx.moveTo(-w * 0.26, -h * 0.6); ctx.quadraticCurveTo(-w * 0.26, -h * 0.86, 0, -h * 0.88);
    ctx.quadraticCurveTo(w * 0.26, -h * 0.86, w * 0.26, -h * 0.6); ctx.quadraticCurveTo(0, -h * 0.53, -w * 0.26, -h * 0.6); ctx.fill();
  }
  // bastón con orbe
  const sx = w * 0.42, topY = -h * 1.0;
  ctx.strokeStyle = '#6a4a2f'; ctx.lineWidth = Math.max(2.5, w * 0.045); ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(sx, 0); ctx.quadraticCurveTo(sx + w * 0.04, -h * 0.5, sx - w * 0.02, topY); ctx.stroke();
  const orbX = sx - w * 0.02, orbY = topY - h * 0.03, orbR = h * 0.085 * (0.9 + pulse * 0.2);
  const og = ctx.createRadialGradient(orbX, orbY, 1, orbX, orbY, orbR * 2.4);
  og.addColorStop(0, '#fff3d0'); og.addColorStop(0.35, pal.glow); og.addColorStop(1, pal.glow + '00');
  ctx.fillStyle = og; ctx.beginPath(); ctx.arc(orbX, orbY, orbR * 2.4, 0, TAU); ctx.fill();
  ctx.fillStyle = '#fff6dc'; ctx.beginPath(); ctx.arc(orbX, orbY, orbR * 0.5, 0, TAU); ctx.fill();
  if (e && e.hitFlash > 0) { ctx.fillStyle = `rgba(255,240,220,${clamp(e.hitFlash * 4, 0, 0.75)})`; ctx.beginPath(); ctx.ellipse(0, -h * 0.45, w * 0.5, h * 0.55, 0, 0, TAU); ctx.fill(); }
  ctx.restore();
}

function drawKnight(cx, baseY, w, h, t, e, pal) {
  ctx.save(); ctx.translate(cx, baseY);
  ctx.fillStyle = pal.cape; // capa
  ctx.beginPath(); ctx.moveTo(-w * 0.5, 0); ctx.quadraticCurveTo(-w * 0.42, -h * 0.4, -w * 0.2, -h * 0.66); ctx.lineTo(w * 0.2, -h * 0.66); ctx.quadraticCurveTo(w * 0.42, -h * 0.4, w * 0.5, 0); ctx.closePath(); ctx.fill();
  const iron = ctx.createLinearGradient(-w * 0.4, 0, w * 0.4, 0);
  iron.addColorStop(0, pal.dark); iron.addColorStop(0.45, pal.light); iron.addColorStop(1, pal.dark);
  ctx.fillStyle = iron;
  // piernas
  ctx.fillRect(-w * 0.26, -h * 0.3, w * 0.2, h * 0.3); ctx.fillRect(w * 0.06, -h * 0.3, w * 0.2, h * 0.3);
  // torso
  ctx.beginPath(); ctx.moveTo(-w * 0.34, -h * 0.28); ctx.quadraticCurveTo(-w * 0.42, -h * 0.55, -w * 0.3, -h * 0.68);
  ctx.lineTo(w * 0.3, -h * 0.68); ctx.quadraticCurveTo(w * 0.42, -h * 0.55, w * 0.34, -h * 0.28); ctx.closePath(); ctx.fill();
  // hombreras
  ctx.beginPath(); ctx.arc(-w * 0.36, -h * 0.62, w * 0.13, 0, TAU); ctx.arc(w * 0.36, -h * 0.62, w * 0.13, 0, TAU); ctx.fill();
  // yelmo de cubo
  ctx.fillStyle = pal.light; ctx.fillRect(-w * 0.2, -h * 0.92, w * 0.4, h * 0.24);
  ctx.fillStyle = pal.dark; ctx.fillRect(-w * 0.22, -h * 0.92, w * 0.44, h * 0.025);
  ctx.fillStyle = pal.visor; ctx.fillRect(-w * 0.15, -h * 0.85, w * 0.3, h * 0.035);
  ctx.fillStyle = 'rgba(0,0,0,.5)'; for (let i = -1; i <= 1; i++) ctx.fillRect(i * w * 0.08 - w * 0.008, -h * 0.82, w * 0.016, h * 0.06);
  // emblema
  ctx.fillStyle = pal.emblem; ctx.font = `bold ${Math.max(9, h * 0.1)}px Georgia`; ctx.textAlign = 'center'; ctx.fillText(pal.sigil || '✦', 0, -h * 0.45);
  // arma
  ctx.strokeStyle = '#3a3632'; ctx.lineWidth = Math.max(2.5, w * 0.04); ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(w * 0.42, 0); ctx.lineTo(w * 0.48, -h * 1.02); ctx.stroke();
  ctx.fillStyle = pal.light; ctx.beginPath(); ctx.moveTo(w * 0.48, -h * 1.02); ctx.lineTo(w * 0.64, -h * 0.9); ctx.lineTo(w * 0.5, -h * 0.86); ctx.closePath(); ctx.fill();
  if (e && e.hitFlash > 0) { ctx.fillStyle = `rgba(255,240,220,${clamp(e.hitFlash * 4, 0, 0.7)})`; ctx.fillRect(-w * 0.5, -h, w, h); }
  ctx.restore();
}

function drawRata(cx, baseY, w, h, t, e) {
  const legs = Math.sin(t * 14 + (e ? e.bob : 0));
  ctx.save(); ctx.translate(cx, baseY);
  // cola
  ctx.strokeStyle = '#a1707a'; ctx.lineWidth = Math.max(2, h * 0.045); ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(w * 0.28, -h * 0.3); ctx.quadraticCurveTo(w * 0.62, -h * 0.36 + legs * h * 0.06, w * 0.56, -h * 0.62); ctx.stroke();
  // patas
  ctx.strokeStyle = '#2a211c'; ctx.lineWidth = Math.max(2, h * 0.07);
  for (let i = 0; i < 3; i++) { const x = -w * 0.22 + i * w * 0.2; ctx.beginPath(); ctx.moveTo(x, -h * 0.2); ctx.lineTo(x + legs * h * 0.04, 0); ctx.stroke(); }
  // cuerpo
  const bg = ctx.createRadialGradient(-w * 0.1, -h * 0.5, 2, 0, -h * 0.4, w * 0.55);
  bg.addColorStop(0, '#655346'); bg.addColorStop(0.6, '#3d3029'); bg.addColorStop(1, '#221a16');
  ctx.fillStyle = bg; ctx.beginPath(); ctx.ellipse(0, -h * 0.42, w * 0.44, h * 0.32, -0.08, 0, TAU); ctx.fill();
  // cabeza
  ctx.fillStyle = '#463830'; ctx.beginPath(); ctx.ellipse(-w * 0.3, -h * 0.6, w * 0.22, h * 0.19, 0.15, 0, TAU); ctx.fill();
  // orejas
  ctx.fillStyle = '#59463c'; ctx.beginPath(); ctx.arc(-w * 0.2, -h * 0.82, w * 0.09, 0, TAU); ctx.arc(-w * 0.42, -h * 0.8, w * 0.09, 0, TAU); ctx.fill();
  // ojos
  ctx.fillStyle = '#ff4a3a'; ctx.shadowColor = '#ff4a3a'; ctx.shadowBlur = Math.max(3, h * 0.05);
  ctx.beginPath(); ctx.arc(-w * 0.37, -h * 0.63, Math.max(1.6, h * 0.028), 0, TAU); ctx.arc(-w * 0.22, -h * 0.64, Math.max(1.6, h * 0.028), 0, TAU); ctx.fill(); ctx.shadowBlur = 0;
  // dientes
  ctx.fillStyle = '#efe6d0'; ctx.beginPath(); ctx.moveTo(-w * 0.44, -h * 0.5); ctx.lineTo(-w * 0.4, -h * 0.42); ctx.lineTo(-w * 0.36, -h * 0.5); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-w * 0.2, -h * 0.5); ctx.lineTo(-w * 0.24, -h * 0.42); ctx.lineTo(-w * 0.28, -h * 0.5); ctx.closePath(); ctx.fill();
  if (e && e.hitFlash > 0) { ctx.fillStyle = `rgba(255,235,215,${clamp(e.hitFlash * 4, 0, 0.75)})`; ctx.beginPath(); ctx.ellipse(0, -h * 0.45, w * 0.5, h * 0.45, 0, 0, TAU); ctx.fill(); }
  ctx.restore();
}

function drawSanguijuela(cx, baseY, w, h, t, e) {
  const wob = Math.sin(t * 5 + (e ? e.bob : 0));
  ctx.save(); ctx.translate(cx, baseY);
  const glow = ctx.createRadialGradient(0, -h * 0.45, 2, 0, -h * 0.45, w * 0.8);
  glow.addColorStop(0, e && e.latched ? 'rgba(220,50,40,.5)' : 'rgba(120,170,80,.24)'); glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow; ctx.fillRect(-w, -h * 1.1, w * 2, h * 1.2);
  for (let i = 0; i < 5; i++) {
    const f = i / 4;
    const y = -h * (0.1 + f * 0.62), rx = w * (0.46 - f * 0.14), ry = h * 0.13;
    const ox = wob * w * 0.06 * f;
    ctx.fillStyle = i % 2 ? '#3d5c32' : '#2c4527';
    ctx.beginPath(); ctx.ellipse(ox, y, rx, ry, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(12,20,10,.7)'; ctx.lineWidth = Math.max(1, h * 0.012); ctx.stroke();
    ctx.fillStyle = 'rgba(190,230,140,.35)'; ctx.beginPath(); ctx.ellipse(ox - rx * 0.32, y - ry * 0.3, rx * 0.34, ry * 0.3, -0.3, 0, TAU); ctx.fill();
    if (i < 4) { ctx.fillStyle = '#1d2f1a'; ctx.beginPath(); ctx.arc(ox + rx * 0.2, y + ry * 0.1, Math.max(1, h * 0.018), 0, TAU); ctx.fill(); }
  }
  // boca redonda con dientes
  const my = -h * 0.84 + wob * h * 0.015, mr = w * 0.27;
  ctx.fillStyle = '#4d0d0d'; ctx.beginPath(); ctx.ellipse(0, my, mr, mr * 0.85, 0, 0, TAU); ctx.fill();
  ctx.strokeStyle = '#d24a35'; ctx.lineWidth = Math.max(2, h * 0.035); ctx.stroke();
  ctx.fillStyle = '#f2e4c8';
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * TAU + 0.2;
    ctx.beginPath(); ctx.moveTo(Math.cos(a) * mr * 0.86, my + Math.sin(a) * mr * 0.72);
    ctx.lineTo(Math.cos(a + 0.16) * mr * 0.5, my + Math.sin(a + 0.16) * mr * 0.42);
    ctx.lineTo(Math.cos(a + 0.32) * mr * 0.86, my + Math.sin(a + 0.32) * mr * 0.72); ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = '#240606'; ctx.beginPath(); ctx.ellipse(0, my, mr * 0.34, mr * 0.28, 0, 0, TAU); ctx.fill();
  if (e && e.latched) drawText('DRENA 25%/s', 0, -h * 1.02, Math.max(12, h * 0.09), '#ff7b66', 'bold');
  if (e && e.hitFlash > 0) { ctx.fillStyle = `rgba(255,235,215,${clamp(e.hitFlash * 4, 0, 0.7)})`; ctx.beginPath(); ctx.ellipse(0, -h * 0.5, w * 0.5, h * 0.5, 0, 0, TAU); ctx.fill(); }
  ctx.restore();
}

function drawEspectro(cx, baseY, w, h, t, e) {
  const bob = Math.sin(t * 2 + (e ? e.bob : 0)) * h * 0.04;
  ctx.save(); ctx.translate(cx, baseY - bob); ctx.globalAlpha *= 0.9;
  const ag = ctx.createRadialGradient(0, -h * 0.5, 2, 0, -h * 0.5, w * 0.8);
  ag.addColorStop(0, 'rgba(60,120,150,.35)'); ag.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = ag; ctx.fillRect(-w, -h * 1.3, w * 2, h * 1.4);
  ctx.fillStyle = '#121a24';
  ctx.beginPath(); ctx.moveTo(0, -h * 0.98);
  ctx.bezierCurveTo(w * 0.5, -h * 0.9, w * 0.48, -h * 0.42, w * 0.36, -h * 0.16);
  for (let i = 0; i < 5; i++) { const x = w * 0.32 - i * w * 0.16; ctx.quadraticCurveTo(x - w * 0.02, -h * 0.04 + (i % 2 ? h * 0.06 : 0), x - w * 0.08, -h * 0.12); }
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(110,170,205,.35)'; ctx.lineWidth = Math.max(1.5, w * 0.03); ctx.stroke();
  // capucha
  ctx.fillStyle = '#060b11'; ctx.beginPath(); ctx.ellipse(0, -h * 0.62, w * 0.27, h * 0.2, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#a6ecff'; ctx.shadowColor = '#6fd0ff'; ctx.shadowBlur = Math.max(5, h * 0.07);
  ctx.beginPath(); ctx.ellipse(-w * 0.1, -h * 0.63, w * 0.065, h * 0.035, 0, 0, TAU); ctx.ellipse(w * 0.11, -h * 0.63, w * 0.065, h * 0.035, 0, 0, TAU); ctx.fill(); ctx.shadowBlur = 0;
  // tinta que gotea
  ctx.strokeStyle = 'rgba(30,50,70,.8)'; ctx.lineWidth = Math.max(2, w * 0.02);
  for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(i * w * 0.16, -h * 0.25); ctx.lineTo(i * w * 0.16, -h * (0.04 + (i + 1) * 0.03)); ctx.stroke(); }
  if (e && e.hitFlash > 0) { ctx.fillStyle = `rgba(220,240,255,${clamp(e.hitFlash * 4, 0, 0.65)})`; ctx.beginPath(); ctx.ellipse(0, -h * 0.45, w * 0.5, h * 0.55, 0, 0, TAU); ctx.fill(); }
  ctx.restore();
}

const GUARDIAN_PALETTES = {
  brujo: { robe: '#1f1233', robe2: '#2a1845', trim: '#9a66d4', glow: '#ff6a2a', skin: '#cfc4b8', hat: true, sigil: '✦' },
  usurpador: { robe: '#2a0b12', robe2: '#3d1018', trim: '#e0743c', glow: '#ff3b22', skin: '#d8cfc4', hat: true, sigil: '☠' },
  bibliotecario: { robe: '#12202e', robe2: '#182c3e', trim: '#63a6d8', glow: '#7fd4ff', skin: '#cfc4b8', hat: false, sigil: '✧' },
  madre: { robe: '#29231a', robe2: '#38301f', trim: '#d6c9a8', glow: '#b8ff7a', skin: '#ddd2b8', hat: false, sigil: '☠' },
  alcaide: { cape: '#3a1712', dark: '#3f3a35', light: '#8a8378', visor: '#ff7a3a', emblem: '#ffb066', sigil: '▣' },
  prefecto: { cape: '#2b2a36', dark: '#33343f', light: '#7c8290', visor: '#8fe6ff', emblem: '#f0cc6a', sigil: '✚' }
};

function drawEnemySprite(e, cx, baseY, h, t) {
  const w = h * (ENEMIES[e.type] ? ENEMIES[e.type].aspect : 0.86);
  if (e.isGuardian) {
    const pal = GUARDIAN_PALETTES[e.type] || GUARDIAN_PALETTES.brujo;
    if (e.type === 'alcaide' || e.type === 'prefecto') drawKnight(cx, baseY, w, h, t, e, pal);
    else drawWarlock(cx, baseY, w, h, t, e, pal, e.type);
  } else if (e.type === 'rata') drawRata(cx, baseY, w, h, t, e);
  else if (e.type === 'sanguijuela') drawSanguijuela(cx, baseY, w, h, t, e);
  else if (e.type === 'centinela') drawKnight(cx, baseY, w, h, t, e, GUARDIAN_PALETTES.prefecto);
  else drawEspectro(cx, baseY, w, h, t, e);
  // 2 golpes: pips encima
  const py = baseY - h - Math.max(12, h * 0.08), pr = Math.max(3.5, h * 0.028), gap = pr * 3;
  for (let i = 0; i < ENEMY_HITS; i++) {
    ctx.beginPath(); ctx.arc(cx + (i - 0.5) * gap, py, pr, 0, TAU);
    ctx.fillStyle = i < e.hp ? '#ff5a3c' : 'rgba(20,14,12,.85)'; ctx.fill();
    ctx.lineWidth = Math.max(1.5, pr * 0.35); ctx.strokeStyle = 'rgba(255,220,190,.8)'; ctx.stroke();
  }
  if (e.markedUntil > G.time) {
    ctx.strokeStyle = '#ffd76a'; ctx.lineWidth = Math.max(2, pr * 0.5); ctx.shadowColor = '#ffcf4a'; ctx.shadowBlur = 10;
    ctx.beginPath(); ctx.arc(cx, py, pr * 3.1, 0, TAU); ctx.stroke(); ctx.shadowBlur = 0;
  }
  const name = e.isGuardian ? e.name : ENEMIES[e.type].name;
  if (e.isGuardian || e.latched) drawText(name + (e.latched ? ' — ADHERIDA' : ''), cx, py - pr * 3.2, Math.max(11, Math.min(22, h * 0.075)), e.isGuardian ? '#ffb28a' : '#e9d9b8');
}

/* ---------- Estaciones de puzzle ---------- */
function drawPuzzleStation(p, cx, baseY, h, t) {
  const def = PUZZLE_DEFS[p.type], solved = p.solved;
  const col = solved ? '#8ee6a5' : def.color;
  const pulse = 0.7 + Math.sin(t * 4 + p.id) * 0.3;
  const w = h * 0.72;
  ctx.save(); ctx.translate(cx, baseY);
  const g = ctx.createRadialGradient(0, -h * 0.45, 2, 0, -h * 0.45, h * 0.75);
  g.addColorStop(0, col + (solved ? '33' : '3a')); g.addColorStop(1, col + '00');
  ctx.fillStyle = g; ctx.fillRect(-w * 1.2, -h * 1.25, w * 2.4, h * 1.35);
  if (p.type === 'grieta') {
    ctx.fillStyle = '#4b4339'; ctx.beginPath(); ctx.moveTo(-w * 0.34, 0); ctx.lineTo(-w * 0.28, -h * 0.72); ctx.lineTo(-w * 0.08, -h * 0.9); ctx.lineTo(w * 0.14, -h * 0.82); ctx.lineTo(w * 0.34, -h * 0.66); ctx.lineTo(w * 0.38, 0); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#211a14'; ctx.lineWidth = Math.max(2, w * 0.03); ctx.stroke();
    if (!solved) {
      ctx.strokeStyle = '#ff9a4a'; ctx.lineWidth = Math.max(2.5, w * 0.05); ctx.shadowColor = '#ff7a2a'; ctx.shadowBlur = 12 + pulse * 10;
      ctx.beginPath(); ctx.moveTo(-w * 0.05, -h * 0.82); ctx.lineTo(w * 0.08, -h * 0.62); ctx.lineTo(-w * 0.08, -h * 0.46); ctx.lineTo(w * 0.06, -h * 0.28); ctx.lineTo(-w * 0.02, -h * 0.08); ctx.stroke(); ctx.shadowBlur = 0;
    } else { ctx.fillStyle = '#2c2620'; ctx.beginPath(); ctx.moveTo(-w * 0.2, -h * 0.8); ctx.lineTo(0, -h * 0.1); ctx.lineTo(w * 0.2, -h * 0.74); ctx.closePath(); ctx.fill(); }
  } else if (p.type === 'runa') {
    ctx.fillStyle = '#4c5d6c'; ctx.beginPath(); ctx.moveTo(-w * 0.28, 0); ctx.lineTo(-w * 0.2, -h * 0.8); ctx.lineTo(0, -h * 0.92); ctx.lineTo(w * 0.2, -h * 0.8); ctx.lineTo(w * 0.28, 0); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#1c252e'; ctx.lineWidth = Math.max(2, w * 0.03); ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(2, w * 0.04); ctx.shadowColor = col; ctx.shadowBlur = solved ? 4 : 10 + pulse * 8;
    ctx.beginPath(); ctx.arc(0, -h * 0.46, w * 0.13, 0, TAU); ctx.moveTo(-w * 0.13, -h * 0.46); ctx.lineTo(w * 0.13, -h * 0.46); ctx.moveTo(0, -h * 0.59); ctx.lineTo(0, -h * 0.33); ctx.stroke(); ctx.shadowBlur = 0;
  } else if (p.type === 'altar') {
    ctx.fillStyle = '#5a5042'; ctx.fillRect(-w * 0.42, -h * 0.36, w * 0.84, h * 0.36);
    ctx.fillStyle = '#766a58'; ctx.fillRect(-w * 0.48, -h * 0.42, w * 0.96, h * 0.08);
    ctx.strokeStyle = '#241f18'; ctx.lineWidth = Math.max(1.5, w * 0.025); ctx.strokeRect(-w * 0.42, -h * 0.36, w * 0.84, h * 0.36);
    // calavera
    ctx.fillStyle = '#d9cfb6'; ctx.beginPath(); ctx.arc(0, -h * 0.55, w * 0.19, 0, TAU); ctx.fill(); ctx.fillRect(-w * 0.11, -h * 0.52, w * 0.22, h * 0.12);
    ctx.fillStyle = '#1a1511'; ctx.beginPath(); ctx.arc(-w * 0.075, -h * 0.56, w * 0.045, 0, TAU); ctx.arc(w * 0.075, -h * 0.56, w * 0.045, 0, TAU); ctx.fill();
    ctx.fillStyle = solved ? '#8ee6a5' : col; ctx.shadowColor = col; ctx.shadowBlur = solved ? 0 : 12 + pulse * 8;
    ctx.beginPath(); ctx.moveTo(0, -h * 0.78); ctx.quadraticCurveTo(w * 0.12, -h * 0.92, 0, -h * 0.98); ctx.quadraticCurveTo(-w * 0.12, -h * 0.92, 0, -h * 0.78); ctx.fill(); ctx.shadowBlur = 0;
  } else {
    ctx.fillStyle = '#4a4032'; ctx.fillRect(-w * 0.46, -h * 0.82, w * 0.18, h * 0.82); ctx.fillRect(w * 0.28, -h * 0.82, w * 0.18, h * 0.82);
    ctx.beginPath(); ctx.moveTo(-w * 0.5, -h * 0.82); ctx.quadraticCurveTo(0, -h * 1.12, w * 0.5, -h * 0.82); ctx.lineTo(w * 0.42, -h * 0.74); ctx.quadraticCurveTo(0, -h * 1.0, -w * 0.42, -h * 0.74); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#2a2116'; ctx.fillRect(-w * 0.28, -h * 0.76, w * 0.56, h * 0.76);
    ctx.strokeStyle = '#75654c'; ctx.lineWidth = Math.max(2, w * 0.025);
    for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(i * w * 0.16, -h * 0.76); ctx.lineTo(i * w * 0.16, -h * 0.02); ctx.stroke(); }
    ctx.fillStyle = col; ctx.shadowColor = col; ctx.shadowBlur = solved ? 0 : 10 + pulse * 8;
    ctx.beginPath(); ctx.arc(0, -h * 0.42, w * 0.14, 0, TAU); ctx.fill(); ctx.shadowBlur = 0;
    ctx.fillStyle = '#241a0c'; ctx.font = `bold ${Math.max(9, w * 0.18)}px Georgia`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('▣', 0, -h * 0.42); ctx.textBaseline = 'alphabetic';
  }
  // glifo grande y legible
  const gy = -h * 1.16, gr = Math.max(15, h * 0.145);
  ctx.beginPath(); ctx.arc(0, gy, gr, 0, TAU); ctx.fillStyle = 'rgba(10,8,7,.88)'; ctx.fill();
  ctx.lineWidth = Math.max(2.5, gr * 0.14); ctx.strokeStyle = col; ctx.shadowColor = col; ctx.shadowBlur = solved ? 0 : 8 + pulse * 8; ctx.stroke(); ctx.shadowBlur = 0;
  ctx.fillStyle = solved ? '#b8f5c8' : '#fff3da'; ctx.font = `bold ${Math.round(gr * 1.25)}px Georgia`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(solved ? '✓' : p.glyph, 0, gy + gr * 0.06); ctx.textBaseline = 'alphabetic';
  drawText((solved ? '' : def.name.toUpperCase()), 0, gy - gr - Math.max(10, h * 0.07), Math.max(11, Math.min(20, h * 0.065)), solved ? '#9ad8aa' : col);
  ctx.restore();
}

/* ---------- Escalera (salida) ---------- */
function drawExitSprite(cx, baseY, h, open, t) {
  const w = h * 0.95;
  ctx.save(); ctx.translate(cx, baseY);
  const pulse = 0.7 + Math.sin(t * 3.2) * 0.3;
  const g = ctx.createRadialGradient(0, -h * 0.45, 2, 0, -h * 0.45, h * 1.0);
  g.addColorStop(0, open ? `rgba(255,214,120,${0.55 * pulse})` : 'rgba(160,40,30,.35)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.fillRect(-w * 1.3, -h * 1.4, w * 2.6, h * 1.5);
  // marco de piedra
  ctx.fillStyle = '#4c4438'; ctx.fillRect(-w * 0.5, -h, w, h);
  ctx.fillStyle = '#5f5647'; ctx.fillRect(-w * 0.56, -h * 1.04, w * 1.12, h * 0.1);
  // hueco con escalera
  ctx.fillStyle = '#070605'; ctx.beginPath(); ctx.moveTo(-w * 0.32, 0); ctx.lineTo(-w * 0.24, -h * 0.72); ctx.quadraticCurveTo(0, -h * 0.95, w * 0.24, -h * 0.72); ctx.lineTo(w * 0.32, 0); ctx.closePath(); ctx.fill();
  for (let i = 0; i < 5; i++) {
    const f = i / 5, sw = w * (0.5 - f * 0.22), sy = -h * 0.04 - f * h * 0.6;
    ctx.fillStyle = open ? `rgba(${110 + f * 120},${84 + f * 90},${44 + f * 40},${0.9 - f * 0.35})` : `rgba(${48 + f * 20},${40 + f * 14},${34},.95)`;
    ctx.fillRect(-sw / 2, sy, sw, h * 0.055);
  }
  if (!open) {
    ctx.strokeStyle = '#8a8278'; ctx.lineWidth = Math.max(3, w * 0.05);
    ctx.beginPath(); ctx.moveTo(-w * 0.3, -h * 0.36); ctx.lineTo(w * 0.3, -h * 0.36); ctx.moveTo(-w * 0.3, -h * 0.58); ctx.lineTo(w * 0.3, -h * 0.58); ctx.stroke();
    ctx.fillStyle = '#b8a06a'; ctx.beginPath(); ctx.arc(0, -h * 0.47, w * 0.1, 0, TAU); ctx.fill(); ctx.fillStyle = '#3a2c14'; ctx.font = `bold ${Math.max(10, w * 0.14)}px Georgia`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('▣', 0, -h * 0.46); ctx.textBaseline = 'alphabetic';
  }
  drawText(open ? 'ESCALERA ABIERTA' : 'ESCALERA SELLADA', 0, -h * 1.16, Math.max(12, Math.min(22, h * 0.09)), open ? '#ffe2a0' : '#c98b7d');
  ctx.restore();
}

/* ---------- Proyectiles, partículas, espíritu ---------- */
const PROJ_COLORS = { arcano: '#6fc4ff', fuego: '#ff8a2a', paja: '#e8d090', espiritu: '#9fe8ff', tinta: '#6a4a9a', runa: '#7fd4ff', hueso: '#efe6cf', oscuro: '#b05cff' };
function drawProjectileSprite(pr, cx, baseY, size, t) {
  const col = PROJ_COLORS[pr.kind] || '#ffaa55';
  const r = clamp(size * (pr.kind === 'fuego' ? 0.3 : 0.17), 5, 110);
  const cy = baseY - size * 0.55;
  const sp = Math.hypot(pr.vx, pr.vy) || 1;
  ctx.strokeStyle = col; ctx.globalAlpha *= 0.5; ctx.lineWidth = Math.max(2, r * 0.7); ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx - pr.vx / sp * r * 2.4, cy + pr.vy / sp * r * 0.6); ctx.stroke(); ctx.globalAlpha /= 0.5;
  const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, r * 1.9);
  g.addColorStop(0, '#fff8e8'); g.addColorStop(0.3, col); g.addColorStop(1, col + '00');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r * 1.9, 0, TAU); ctx.fill();
  if (pr.kind === 'paja') { ctx.fillStyle = '#d8b878'; ctx.beginPath(); ctx.arc(cx, cy, r * 0.72, 0, TAU); ctx.fill(); ctx.fillStyle = '#3a2412'; ctx.beginPath(); ctx.arc(cx - r * 0.25, cy - r * 0.1, r * 0.12, 0, TAU); ctx.arc(cx + r * 0.25, cy - r * 0.1, r * 0.12, 0, TAU); ctx.fill(); }
}
function drawFxParticle(f, cx, baseY, size) {
  const a = clamp(f.life / f.maxLife, 0, 1);
  ctx.globalAlpha *= a; ctx.fillStyle = f.color;
  ctx.beginPath(); ctx.arc(cx, baseY - size * (0.15 + f.z), Math.max(1.5, size * f.size), 0, TAU); ctx.fill();
  ctx.globalAlpha /= a;
}
function drawSpiritSprite(cx, baseY, h, t) {
  const pulse = 0.8 + Math.sin(t * 5) * 0.2;
  const g = ctx.createRadialGradient(cx, baseY - h * 0.3, 2, cx, baseY - h * 0.3, h * 0.55);
  g.addColorStop(0, `rgba(170,235,255,${0.6 * pulse})`); g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.fillRect(cx - h * 0.6, baseY - h * 0.9, h * 1.2, h * 1.2);
  ctx.fillStyle = '#dff6ff'; ctx.beginPath(); ctx.arc(cx, baseY - h * 0.32, h * 0.17, 0, TAU); ctx.fill();
  ctx.fillRect(cx - h * 0.1, baseY - h * 0.24, h * 0.2, h * 0.12);
  ctx.fillStyle = '#122a3a'; ctx.beginPath(); ctx.arc(cx - h * 0.065, baseY - h * 0.34, h * 0.04, 0, TAU); ctx.arc(cx + h * 0.065, baseY - h * 0.34, h * 0.04, 0, TAU); ctx.fill();
  drawText('ESPÍRITU GUARDIÁN', cx, baseY - h * 0.7, Math.max(11, h * 0.09), '#aee8ff');
}

/* ---------- Vista del arma del héroe activo ---------- */
function drawViewModel(t) {
  const hero = G.heroes[G.active]; if (!hero) return;
  const kick = G.kick[G.active] || 0;
  ctx.save();
  ctx.translate(VW * 0.5 + 190 - kick * 26, VH + 16 + kick * 34);
  ctx.rotate(-0.06 + kick * 0.11);
  const id = hero.id;
  if (id === 'guerrero') {
    ctx.strokeStyle = '#d9dde2'; ctx.lineWidth = 22; ctx.lineCap = 'butt';
    ctx.beginPath(); ctx.moveTo(40, 20); ctx.lineTo(-120, -VH * 0.56); ctx.stroke();
    ctx.strokeStyle = '#f6f9fc'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(34, 12); ctx.lineTo(-128, -VH * 0.55); ctx.stroke();
    ctx.strokeStyle = '#b58a3c'; ctx.lineWidth = 14; ctx.beginPath(); ctx.moveTo(-40, -VH * 0.30); ctx.lineTo(46, -VH * 0.245); ctx.stroke();
    ctx.fillStyle = '#4a3524'; ctx.beginPath(); ctx.ellipse(68, 22, 40, 46, 0.3, 0, TAU); ctx.fill();
    ctx.fillStyle = '#c9964e'; ctx.beginPath(); ctx.arc(82, 6, 9, 0, TAU); ctx.fill();
  } else if (id === 'mago') {
    ctx.fillStyle = '#1d3f66'; ctx.beginPath(); ctx.ellipse(30, 6, 88, 70, -0.3, 0, TAU); ctx.fill();
    const ox = -56, oy = -78, p = 0.8 + Math.sin(t * 5) * 0.2;
    const og = ctx.createRadialGradient(ox, oy, 2, ox, oy, 92);
    og.addColorStop(0, '#e8f7ff'); og.addColorStop(0.3, '#69c2ff'); og.addColorStop(0.7, 'rgba(50,120,230,.35)'); og.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = og; ctx.beginPath(); ctx.arc(ox, oy, 92 * p, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(160,225,255,.85)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(ox, oy, 42, 14, t * 0.8, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(ox, oy, 14, 42, -t * 0.6, 0, TAU); ctx.stroke();
  } else if (id === 'macumbero') {
    ctx.fillStyle = '#2a1a3d'; ctx.beginPath(); ctx.ellipse(40, 10, 84, 68, -0.3, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#b9aa94'; ctx.lineWidth = 18; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(24, -8); ctx.quadraticCurveTo(-24, -80, -92, -VH * 0.42); ctx.stroke();
    ctx.strokeStyle = '#f0e6d2'; ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(18, -14); ctx.quadraticCurveTo(-28, -82, -96, -VH * 0.42); ctx.stroke();
    ctx.fillStyle = '#7a2a3a'; ctx.beginPath(); ctx.ellipse(12, -8, 22, 12, -0.7, 0, TAU); ctx.fill();
    const p = 0.7 + Math.sin(t * 6) * 0.3;
    ctx.fillStyle = `rgba(190,120,255,${0.5 + p * 0.3})`; ctx.shadowColor = '#b06cff'; ctx.shadowBlur = 22;
    ctx.beginPath(); ctx.arc(-138, -VH * 0.5, 9, 0, TAU); ctx.fill(); ctx.shadowBlur = 0;
  } else {
    ctx.fillStyle = '#4a3220'; ctx.beginPath(); ctx.moveTo(50, 30); ctx.lineTo(160, 30); ctx.lineTo(46, -70); ctx.lineTo(-24, -38); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#2d2f33'; ctx.lineWidth = 20; ctx.lineCap = 'butt'; ctx.beginPath(); ctx.moveTo(-10, -46); ctx.lineTo(-150, -VH * 0.46); ctx.stroke();
    ctx.strokeStyle = '#9aa1a8'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(-14, -54); ctx.lineTo(-148, -VH * 0.46 - 6); ctx.stroke();
    ctx.fillStyle = '#f0cc6a'; ctx.beginPath(); ctx.arc(30, -18, 13, 0, TAU); ctx.fill(); ctx.fillStyle = '#3a2a10'; ctx.font = 'bold 15px Georgia'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('▣', 30, -17); ctx.textBaseline = 'alphabetic';
    if (kick > 0.15) { const mg = ctx.createRadialGradient(-152, -VH * 0.46, 2, -152, -VH * 0.46, 70); mg.addColorStop(0, 'rgba(255,235,170,.95)'); mg.addColorStop(0.45, 'rgba(255,150,60,.6)'); mg.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(-152, -VH * 0.46, 70, 0, TAU); ctx.fill(); }
  }
  ctx.restore();
}

/* ---------- Render principal ---------- */
function renderScene(t) {
  const fl = G.fl, pl = G.player;
  const px = pl.x, py = pl.y, a = pl.a;
  const dirX = Math.cos(a), dirY = Math.sin(a), planeX = -dirY * FOVP, planeY = dirX * FOVP;
  const T = THEMES[fl.theme];
  const flick = 0.93 + Math.sin(t * 9.1) * 0.035 + Math.sin(t * 23.7) * 0.02;
  const fogDist = 21;
  // techo y suelo
  let grd = ctx.createLinearGradient(0, 0, 0, HORIZON);
  grd.addColorStop(0, '#040303'); grd.addColorStop(0.75, T.ceil); grd.addColorStop(1, T.floorB);
  ctx.fillStyle = grd; ctx.fillRect(0, 0, VW, HORIZON);
  grd = ctx.createLinearGradient(0, HORIZON, 0, VH);
  grd.addColorStop(0, T.floorA); grd.addColorStop(0.45, '#1c1711'); grd.addColorStop(1, '#040303');
  ctx.fillStyle = grd; ctx.fillRect(0, HORIZON, VW, VH - HORIZON);
  ctx.strokeStyle = 'rgba(255,225,170,.055)'; ctx.lineWidth = 1;
  for (let i = 1; i <= 7; i++) { const y = HORIZON + (VH / 2) / Math.pow(i, 1.35); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(VW, y); ctx.stroke(); }

  // paredes
  const texSet = WALL_TEX[fl.theme];
  for (let col = 0; col < VW; col += RAY_STEP) {
    const camX = 2 * col / VW - 1;
    const rx = dirX + planeX * camX, ry = dirY + planeY * camX;
    const hit = castRay(fl, px, py, rx, ry);
    const dist = Math.max(0.08, hit.perp);
    for (let k = 0; k < RAY_STEP && col + k < VW; k++) zBuf[col + k] = dist;
    const lineH = Math.min(VH * 3.2, VH / dist), top = HORIZON - lineH / 2;
    const tex = texSet[clamp((hit.cell - 1) | 0, 0, 3)];
    const texX = clamp(Math.floor(hit.wallX * 64), 0, 63);
    ctx.drawImage(tex, texX, 0, 1, 64, col, top, RAY_STEP, lineH);
    const cone = 0.6 + 0.4 * (1 - Math.abs(camX));
    let light = (1 - dist / fogDist) * cone * (hit.side ? 0.72 : 1) * flick;
    light = clamp(light, 0, 1);
    ctx.fillStyle = `rgba(4,3,2,${(1 - light).toFixed(3)})`; ctx.fillRect(col, top, RAY_STEP, lineH);
    if (light > 0.18) { ctx.fillStyle = `rgba(255,206,140,${(light * 0.07).toFixed(3)})`; ctx.fillRect(col, top, RAY_STEP, lineH); }
  }

  // sprites
  const sprites = [];
  const add = (kind, x, y, ref) => { const dx = x - px, dy = y - py; sprites.push({ kind, x, y, ref, d2: dx * dx + dy * dy }); };
  for (const e of G.enemies) if (e.alive || e.deathT > 0) add('enemy', e.x, e.y, e);
  const cw = typeof currentWing === 'function' ? currentWing() : null;
  const wingNow = cw ? cw.idx : 0, lastWing = !cw || wingNow === fl.wings.length - 1;
  for (const p of G.fl.puzzles) if (p.wing === wingNow) add('puzzle', p.x + 0.5, p.y + 0.5, p);
  if (lastWing) add('exit', fl.exit.x + 0.5, fl.exit.y + 0.5, null);
  for (const pr of G.projectiles) add('projectile', pr.x, pr.y, pr);
  for (const f of G.fx) add('fx', f.x, f.y, f);
  if (G.spirit) add('spirit', G.spirit.x, G.spirit.y, G.spirit);
  sprites.sort((u, v) => v.d2 - u.d2);

  for (const s of sprites) {
    if (s.d2 > 26 * 26) continue;
    const p = projectSprite(s.x, s.y, px, py, dirX, dirY, planeX, planeY);
    if (p.ty <= 0.14) continue;
    const sx = (VW / 2) * (1 + p.tx / p.ty);
    if (sx < -140 || sx > VW + 140) continue;
    const col = clamp(Math.floor(sx), 0, VW - 1);
    if (p.ty > 0.4 && zBuf[col] < p.ty - 0.3) continue;
    const size = VH / p.ty;
    const gy = HORIZON + size * 0.5;
    const vis = clamp(1.2 - p.ty / 24, 0.22, 1);
    ctx.save(); ctx.globalAlpha = vis;
    if (s.kind === 'enemy') {
      const e = s.ref;
      if (e.alive || e.deathT > 0) {
        const latched = !!e.latched;
        const sz = latched ? VH / 0.95 : size;
        const gyL = latched ? HORIZON + (VH / 0.95) * 0.5 : gy;
        let h = sz * (e.scale || 0.8);
        if (e.isGuardian) h *= 1.08;
        if (!e.alive) { const k = clamp(e.deathT / 0.6, 0, 1); ctx.globalAlpha = vis * k; ctx.translate(sx, gyL); ctx.scale(0.7 + k * 0.3, k); ctx.translate(-sx, -gyL); }
        drawEnemySprite(e, sx, gyL, h, t);
      }
    } else if (s.kind === 'puzzle') {
      drawPuzzleStation(s.ref, sx, gy, Math.min(size * 0.86, VH * 0.9), t);
    } else if (s.kind === 'exit') {
      if (p.ty < 12) drawExitSprite(sx, gy, Math.min(size * 1.12, VH * 1.15), G.exitOpen, t);
    } else if (s.kind === 'projectile') {
      drawProjectileSprite(s.ref, sx, gy, size, t);
    } else if (s.kind === 'fx') {
      drawFxParticle(s.ref, sx, gy, size);
    } else if (s.kind === 'spirit') {
      drawSpiritSprite(sx, gy, Math.min(size * 0.55, VH * 0.6), t);
    }
    ctx.restore();
  }

  drawViewModel(t);

  // viñeta
  const vg = ctx.createRadialGradient(VW / 2, VH / 2, VH * 0.32, VW / 2, VH / 2, VW * 0.72);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.72)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, VW, VH);

  // drenaje de sanguijuela
  if (G.drainPulse > 0.01) {
    const aPulse = clamp(G.drainPulse, 0, 1);
    const dg = ctx.createRadialGradient(VW / 2, VH / 2, VH * 0.2, VW / 2, VH / 2, VW * 0.7);
    dg.addColorStop(0, 'rgba(120,0,0,0)'); dg.addColorStop(1, `rgba(190,20,10,${0.55 * aPulse})`);
    ctx.fillStyle = dg; ctx.fillRect(0, 0, VW, VH);
    drawText('SANGUIJUELA ADHERIDA · DRENA 25 % DE VIDA POR SEGUNDO', VW / 2, 94, 20, '#ff8a70');
  }
  if (G.damageFlash > 0.01) {
    ctx.fillStyle = `rgba(170,20,10,${clamp(G.damageFlash * 0.42, 0, 0.5)})`; ctx.fillRect(0, 0, VW, VH);
  }
  // mira
  ctx.strokeStyle = 'rgba(255,240,210,.75)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(VW / 2, VH / 2, 8, 0, TAU); ctx.stroke();
  ctx.fillStyle = 'rgba(255,240,210,.9)'; ctx.beginPath(); ctx.arc(VW / 2, VH / 2, 1.8, 0, TAU); ctx.fill();
}

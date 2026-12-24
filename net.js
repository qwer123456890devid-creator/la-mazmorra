/* La Mazmorra — multijugador online con amigos por Internet.
   Salas por código de 5 letras, sin servidor propio y sin instalar nada:
   el transporte es MQTT sobre WebSocket contra el broker público gratuito EMQX (wss://broker.emqx.io:8084/mqtt).
   - El ANFITRIÓN (host) simula la partida (la misma lógica que el modo local) y envía instantáneas compactas ~10 veces/s.
   - Cada AMIGO (cliente) envía su mirada/movimiento y sus acciones; recibe las instantáneas y pinta la misma mazmorra.
   - Los huecos sin jugador humano los llevan bots idiotas.
   - La web se puede alojar gratis (GitHub Pages, Netlify Drop, Cloudflare Pages) o abrir desde archivo; solo hace falta Internet. */

'use strict';

const NET_BROKER_URL = 'wss://broker.hivemq.com:8884/mqtt';
const NET_BROKER_LABEL = 'HiveMQ público (gratuito)';
const NET_TOPIC_PREFIX = 'lamazmorra/v1/';
const NET_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const NET_ETYPES = ['rata', 'sanguijuela', 'centinela', 'espectro', 'brujo', 'bibliotecario', 'madre', 'prefecto', 'usurpador', 'alcaide'];
const NET_PTYPES = ['arcano', 'fuego', 'paja', 'espiritu', 'tinta', 'runa', 'hueso', 'oscuro'];
const NET_SNAP_MS = 100;      /* 10 instantáneas por segundo */
const NET_INPUT_MS = 50;      /* 20 entradas por segundo */
const NET_DROP_SEC = 10;      /* sin noticias de un amigo: su héroe pasa a bot */

let netMq = null;

function netNow() { return performance.now() / 1000; }
function netR2(v) { return Math.round((+v || 0) * 100) / 100; }
function netR1(v) { return Math.round((+v || 0) * 10) / 10; }
function netEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function netRandId() { return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 4); }
function netCleanName(v, fallback) {
  let s = String(v == null ? '' : v).replace(/[<>"'`\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 14);
  return s || fallback || 'Amigo';
}
function netActive() { return !!(G.net && G.net.active); }

function netGenRoomCode() {
  let s = '';
  let rnd = null;
  try { if (window.crypto && crypto.getRandomValues) { rnd = new Uint8Array(5); crypto.getRandomValues(rnd); } } catch (e) { rnd = null; }
  for (let i = 0; i < 5; i++) { const r = rnd ? rnd[i] : Math.floor(Math.random() * 256); s += NET_CODE_ALPHABET[r % NET_CODE_ALPHABET.length]; }
  return s;
}
function netNormalizeCode(v) { return String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5); }
function netTopicOf(room) { return NET_TOPIC_PREFIX + String(room || '').toUpperCase(); }

/* =====================================================================
   MQTT 3.1.1 mínimo sobre WebSocket (QoS 0, sin dependencias)
   ===================================================================== */
const NET_ENC = new TextEncoder();
const NET_DEC = new TextDecoder();

function mqttVarLen(n) {
  const out = [];
  n = Math.max(0, n | 0);
  do { let b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 128; out.push(b); } while (n > 0);
  return out;
}
function mqttStrBytes(s) {
  const b = NET_ENC.encode(String(s));
  return [((b.length >> 8) & 255), (b.length & 255), b];
}
function mqttConnectPacket(clientId, keepAlive) {
  keepAlive = keepAlive || 30;
  const body = [0, 4, 77, 81, 84, 84, 4, 2, (keepAlive >> 8) & 255, keepAlive & 255]; /* MQTT 3.1.1, clean session */
  const parts = mqttStrBytes(clientId);
  body.push(parts[0], parts[1]);
  const idb = parts[2];
  const rem = body.length + idb.length;
  const out = new Uint8Array(1 + mqttVarLen(rem).length + rem);
  let o = 0; out[o++] = 0x10; for (const v of mqttVarLen(rem)) out[o++] = v;
  out.set(body, o); o += body.length; out.set(idb, o);
  return out;
}
function mqttSubscribePacket(packetId, topic) {
  const tb = mqttStrBytes(topic);
  const rem = 2 + 2 + tb[0] * 256 + tb[1] + 1; /* id de paquete + longitud del tema + tema + QoS pedido */
  const vh = mqttVarLen(rem);
  const out = new Uint8Array(1 + vh.length + rem);
  let o = 0; out[o++] = 0x82; for (const v of vh) out[o++] = v;
  out[o++] = (packetId >> 8) & 255; out[o++] = packetId & 255;
  out[o++] = tb[0]; out[o++] = tb[1]; out.set(tb[2], o); o += tb[2]; out[o++] = 0;
  return out;
}
function mqttPublishPacket(topic, payload) {
  const tb = NET_ENC.encode(String(topic));
  const pb = typeof payload === 'string' ? NET_ENC.encode(payload) : (payload || new Uint8Array(0));
  const rem = 2 + tb.length + pb.length;
  const vh = mqttVarLen(rem);
  const out = new Uint8Array(1 + vh.length + rem);
  let o = 0; out[o++] = 0x30; for (const v of vh) out[o++] = v;
  out[o++] = (tb.length >> 8) & 255; out[o++] = tb.length & 255; out.set(tb, o); o += tb.length;
  out.set(pb, o);
  return out;
}
function mqttDecodeVarLen(buf, pos) {
  let mult = 1, val = 0, i = pos;
  while (i < buf.length) {
    const b = buf[i++]; val += (b & 127) * mult;
    if (!(b & 128)) return [val, i];
    mult *= 128; if (mult > 2097152) return null;
  }
  return null;
}
/* Separa los paquetes completos de un buffer acumulado. Devuelve {frames:[{type,flags,body}], rest}. */
function mqttParseFrames(buf) {
  const frames = []; let pos = 0;
  while (pos < buf.length) {
    const b0 = buf[pos], type = b0 >> 4, flags = b0 & 15;
    const l = mqttDecodeVarLen(buf, pos + 1); if (!l) break;
    const len = l[0], start = l[1];
    if (buf.length < start + len) break;
    frames.push({ type, flags, body: buf.subarray(start, start + len) });
    pos = start + len;
  }
  return { frames, rest: buf.subarray(pos) };
}
function mqttDecodePublish(body) {
  if (!body || body.length < 2) return null;
  const tl = (body[0] << 8) | body[1];
  if (body.length < 2 + tl) return null;
  return { topic: NET_DEC.decode(body.subarray(2, 2 + tl)), payload: NET_DEC.decode(body.subarray(2 + tl)) };
}

/* Cliente MQTT mínimo con reconexión automática. */
function MqttLite(url, clientId, handlers) {
  handlers = handlers || {};
  let ws = null, closedByUs = false, connected = false, buf = new Uint8Array(0), pingT = null, retryT = null, tries = 0, pid = 1;
  let subTopic = null, subAck = false, subT = null, subTries = 0, subAcks = 0;
  function rawSend(bytes) { try { if (ws && ws.readyState === 1) ws.send(bytes); } catch (e) { /* nada */ } }
  function stopSubRetry() { if (subT) { clearInterval(subT); subT = null; } }
  function clearTimers() { if (pingT) { clearInterval(pingT); pingT = null; } if (retryT) { clearTimeout(retryT); retryT = null; } stopSubRetry(); subAck = false; }
  function sendSubscribe() { if (subTopic && connected) { subTries++; rawSend(mqttSubscribePacket(pid++, subTopic)); } }
  function scheduleRetry() {
    if (closedByUs) return;
    if (tries >= 5) { if (handlers.onFail) handlers.onFail(); return; }
    tries++;
    retryT = setTimeout(() => { retryT = null; connect(); }, 900 + tries * 700);
  }
  function connect() {
    if (closedByUs) return;
    buf = new Uint8Array(0);
    try { ws = new WebSocket(url, 'mqtt'); } catch (e) { scheduleRetry(); return; }
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => { rawSend(mqttConnectPacket('lmz' + clientId, 30)); };
    ws.onmessage = ev => {
      let chunk; try { chunk = new Uint8Array(ev.data); } catch (e) { return; }
      const merged = new Uint8Array(buf.length + chunk.length); merged.set(buf); merged.set(chunk, buf.length); buf = merged;
      const parsed = mqttParseFrames(buf); buf = parsed.rest.slice();
      for (const f of parsed.frames) {
        if (f.type === 2) { /* CONNACK */
          if (f.body.length < 2 || f.body[1] !== 0) { try { ws.close(); } catch (e) { /* nada */ } scheduleRetry(); return; }
          connected = true; tries = 0;
          if (pingT) clearInterval(pingT);
          pingT = setInterval(() => rawSend(new Uint8Array([0xC0, 0])), 14000);
          if (handlers.onOpen) handlers.onOpen();
        } else if (f.type === 9) { /* SUBACK: si el alta de la suscripción no se confirma, se repite */
          if (f.body.length >= 3 && f.body[2] !== 0x80) {
            subAck = true; subAcks++; stopSubRetry();
          } else { subAck = false; }
        } else if (f.type === 3) { /* PUBLISH QoS 0 */
          const p = mqttDecodePublish(f.body);
          if (p && handlers.onMessage) handlers.onMessage(p.topic, p.payload);
        }
      }
    };
    ws.onerror = () => { /* onclose hará el reintento */ };
    ws.onclose = () => {
      connected = false; clearTimers();
      if (closedByUs) return;
      if (handlers.onClose) handlers.onClose();
      scheduleRetry();
    };
  }
  return {
    connect,
    subscribe(topic) {
      subTopic = topic; subAck = false; subTries = 0; stopSubRetry();
      sendSubscribe();
      /* Si el SUBACK no llega, se repite la suscripción hasta que el broker la confirme. */
      subT = setInterval(() => { if (connected && !subAck) sendSubscribe(); }, 900);
    },
    publish(topic, payload) { rawSend(mqttPublishPacket(topic, String(payload))); },
    isOpen() { return !!connected; },
    wsState() { return ws ? ws.readyState : -1; },
    subAcked() { return !!subAck; },
    subAckCount() { return subAcks; },
    subTries() { return subTries; },
    close() { closedByUs = true; clearTimers(); subTopic = null; try { if (ws) ws.close(); } catch (e) { /* nada */ } }
  };
}

/* =====================================================================
   Estado de la sala y transporte
   ===================================================================== */
function netNewState(o) {
  return Object.assign({
    active: true, mode: 'host', room: '', id: '', hostId: '', name: '', slot: -1,
    started: false, playing: false, party: DEFAULT_PARTY.slice(), difficulty: G.difficulty || 'extrema',
    owner: [null, null, null], names: ['', '', ''], slotNames: ['', '', ''], players: [],
    inputs: {}, lastSeen: {}, frontSlot: 0, runSeq: 0, snapT: 0, lobbyT: 0, evq: [],
    lastSnapAt: 0, lastRun: -1, lastWing: -1, corrX: 0, corrY: 0, inT: 0, helloT: 0,
    localPaused: false, hostPaused: false, lastLobbyAt: 0, joinStart: 0, warnAt: 0, hostLost: false, lastHeroHp: [null, null, null],
    tx: 0, rx: 0, txHello: 0, rxHello: 0, txLobby: 0, rxLobby: 0, txSnap: 0, rxSnap: 0, txAct: 0, rxAct: 0
  }, o || {});
}
function netLobbyPlayers() {
  const net = G.net, out = [];
  for (let i = 0; i < 3; i++) if (net.owner[i]) out.push({ id: net.owner[i], name: net.names[i] || ('Jugador ' + (i + 1)), slot: i, host: net.owner[i] === net.hostId });
  return out;
}
function netLobbyMsg() {
  const net = G.net;
  return { t: 'lobby', from: net.id, code: net.room, hostId: net.hostId || net.id, started: !!net.started,
    party: (net.party || G.party).slice(), difficulty: net.difficulty || 'extrema', players: netLobbyPlayers() };
}
function netPublish(msg, targetId) {
  const net = G.net; if (!net || !net.active || !netMq) return false;
  msg.from = net.id; if (targetId) msg.to = targetId;
  try {
    netMq.publish(netTopicOf(net.room), JSON.stringify(msg));
    net.tx++;
    if (msg.t === 'hello') net.txHello++;
    else if (msg.t === 'lobby') net.txLobby++;
    else if (msg.t === 'snap') net.txSnap++;
    else if (msg.t === 'act') net.txAct++;
    return true;
  } catch (e) { return false; }
}
function netConnect(onOpen) {
  const net = G.net;
  if (netMq) { try { netMq.close(); } catch (e) { /* nada */ } netMq = null; }
  const mq = new MqttLite(NET_BROKER_URL, 'lmz' + net.id, {
    onOpen() {
      if (G.net !== net || !net.active) { try { mq.close(); } catch (e) { /* nada */ } return; }
      mq.subscribe(netTopicOf(net.room));
      if (onOpen) onOpen();
    },
    onMessage(topic, payload) {
      if (G.net !== net || !net.active) return;
      let msg = null; try { msg = JSON.parse(payload); } catch (e) { return; }
      if (msg && typeof msg === 'object') netOnMessage(msg);
    },
    onClose() { if (G.net === net && net.active) netSetStatus('Reconectando con el servidor gratuito de salas…'); },
    onFail() {
      if (G.net !== net || !net.active) return;
      netSetStatus('No se pudo conectar al servidor gratuito de salas. Comprueba tu conexión a Internet y vuelve a intentarlo.', true);
      netLeave(true);
    }
  });
  netMq = mq;
  mq.connect();
  return mq;
}

/* =====================================================================
   Interfaz: panel online del título, lobby y chip del HUD
   ===================================================================== */
function initNet() {
  const nameEl = $('txtPlayerName');
  try { const saved = localStorage.getItem('mazmorra-name'); if (saved && nameEl) nameEl.value = saved; } catch (e) { /* nada */ }
  try {
    const params = new URLSearchParams(location.search);
    const sala = netNormalizeCode(params.get('sala') || '');
    if (sala && $('txtRoomCode')) $('txtRoomCode').value = sala;
  } catch (e) { /* nada */ }
  const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
  on('btnCreateRoom', 'click', netCreateRoom);
  on('btnJoinRoom', 'click', netJoinRoom);
  on('txtRoomCode', 'keydown', e => { if (e.key === 'Enter') { e.preventDefault(); netJoinRoom(); } });
  on('txtRoomCode', 'input', () => { const el = $('txtRoomCode'); if (el) el.value = netNormalizeCode(el.value); });
  on('btnLobbyLeave', 'click', () => { netLeave(true); sfx('click'); });
  on('btnLobbyStart', 'click', netHostStart);
  document.querySelectorAll('.lobby-diff-btn').forEach(b => b.addEventListener('click', () => netHostSetLobbyDifficulty(b.dataset.lobbyDiff)));
  on('btnCopyCode', 'click', () => {
    const code = G.net ? G.net.room : '';
    if (!code) return;
    const done = () => { toast('Código ' + code + ' copiado. Pásaselo a tus amigos.', 2200); };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(done, () => { toast('Copia el código: ' + code, 2600); });
      else { toast('Copia el código: ' + code, 2600); }
    } catch (e) { toast('Copia el código: ' + code, 2600); }
  });
  window.addEventListener('beforeunload', () => {
    if (G.net && G.net.active && netMq) { try { netPublish({ t: 'bye' }); } catch (e) { /* nada */ } }
  });
  netUpdateStartUI();
}
function netUpdateStartUI() {
  const st = $('netStatus');
  if (st && !G.net) {
    st.classList.remove('err', 'ok');
    st.textContent = 'Crea una sala y comparte su código de 5 letras: tus amigos entran desde esta misma página, escriben el código y pulsan «Unirse por código». El anfitrión elige arriba la dificultad y los 3 héroes. Siempre se empieza por el piso 1 (40 alas).';
  }
}
function netSetStatus(txt, err) {
  const st = $('netStatus'); if (!st) return;
  st.textContent = txt || '';
  st.classList.toggle('err', !!err);
  st.classList.toggle('ok', !err && !!txt);
}
function netSetLobbyStatus(txt) { const el = $('lobbyStatus'); if (el) el.textContent = txt || ''; }
function netPlayerName(fallback) {
  const el = $('txtPlayerName');
  const name = netCleanName(el ? el.value : '', fallback || 'Amigo');
  try { localStorage.setItem('mazmorra-name', name); } catch (e) { /* nada */ }
  return name;
}
function netShowLobby(status) {
  hideAllOverlays(); show('lobbyScreen');
  netSetLobbyStatus(status || '');
  netUpdateLobbyUI();
}
function netUpdateLobbyUI() {
  const net = G.net; if (!net || !net.active) { hide('lobbyScreen'); return; }
  if (!$('lobbyScreen')) return;
  const showIt = net.mode === 'host' ? !net.started : !net.playing;
  $('lobbyScreen').classList.toggle('on', showIt);
  $('lobbyCode').textContent = net.room || '-----';
  $('lobbyRole').textContent = net.mode === 'host' ? 'Eres el anfitrión' : (net.slot >= 0 ? 'Te has unido como jugador ' + (net.slot + 1) : 'Conectando…');
  $('lobbyDiff').textContent = (DIFFICULTIES[net.difficulty] || DIFFICULTIES.extrema).label;
  const party = (net.party && net.party.length === 3) ? net.party : G.party;
  const list = $('lobbyPlayers');
  if (list) {
    list.innerHTML = '';
    for (let i = 0; i < 3; i++) {
      const id = net.owner[i], nm = net.names[i], hero = HEROES[party[i]];
      const li = document.createElement('li');
      li.className = 'lobby-slot ' + (id ? 'filled' : 'empty') + (id === net.id ? ' me' : '');
      const cls = hero ? hero.name + ' (' + hero.blood + ')' : 'Héroe';
      let nameTxt;
      if (id) nameTxt = (nm || 'Jugador') + (id === net.hostId ? ' · anfitrión' : '') + (id === net.id ? ' · tú' : '');
      else nameTxt = 'libre — lo lleva un bot idiota si se empieza así';
      li.innerHTML = `<span class="ls-num">${i + 1}</span><span class="ls-hero">${netEsc(cls)}</span><span class="ls-name">${netEsc(nameTxt)}</span>`;
      list.appendChild(li);
    }
  }
  const isHost = net.mode === 'host';
  const warn = $('lobbyWarn');
  if (warn) warn.style.display = (net.difficulty === 'extra') ? '' : 'none';
  document.querySelectorAll('.lobby-diff-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.lobbyDiff === (net.difficulty || 'extrema'));
    b.disabled = !(isHost && !net.started);
  });
  const startBtn = $('btnLobbyStart');
  if (startBtn) { startBtn.style.display = isHost && !net.started ? '' : 'none'; startBtn.disabled = !isHost || !!net.started; }
  const note = $('lobbyNote');
  if (note) note.textContent = isHost
    ? (net.started ? 'Partida en curso: los amigos que entren ahora ocuparán el hueco de un bot.' : 'Pulsa Empezar cuando estén tus amigos. Los huecos libres los cubren bots idiotas. Siempre se empieza por el piso 1 (40 alas).')
    : (net.started ? 'La partida ya ha empezado; si hay hueco, entras directamente.' : 'Esperando a que el anfitrión pulse Empezar…');
}
function netHudChip() {
  const el = $('onlineChip'); if (!el) return;
  const net = G.net;
  if (!net || !net.active) { el.style.display = 'none'; el.textContent = ''; return; }
  el.style.display = '';
  const h = net.slot >= 0 ? G.heroes[net.slot] : null;
  let txt = 'SALA ' + net.room;
  if (h) txt += ' · ' + (net.names[net.slot] || 'Tú') + ' (' + h.name + ')';
  else txt += ' · conectando…';
  if (net.hostPaused) txt += ' · PAUSA';
  el.textContent = txt;
}

/* =====================================================================
   Crear sala / unirse / salir
   ===================================================================== */
function netCreateRoom() {
  if (G.net && G.net.active) return;
  const name = netPlayerName('Anfitrión');
  const room = netGenRoomCode();
  const id = netRandId();
  G.net = netNewState({ mode: 'host', room, id, hostId: id, name, started: false, slot: 0,
    party: G.party.slice(), difficulty: G.difficulty });
  G.net.owner[0] = id; G.net.names[0] = name; G.net.slotNames[0] = name;
  document.body.classList.add('online');
  netShowLobby('Creando sala en el servidor gratuito…');
  netConnect(() => {
    if (!G.net || !G.net.active) return;
    netSetLobbyStatus('');
    netPublish(netLobbyMsg());
  });
  sfx('click');
}
function netJoinRoom() {
  if (G.net && G.net.active) return;
  const room = netNormalizeCode($('txtRoomCode') ? $('txtRoomCode').value : '');
  if ($('txtRoomCode')) $('txtRoomCode').value = room;
  if (room.length !== 5) { netSetStatus('El código de sala tiene 5 letras o números (sin O ni I).', true); sfx('deny'); return; }
  const name = netPlayerName('Amigo');
  const id = netRandId();
  G.net = netNewState({ mode: 'client', room, id, name, slot: -1, joinStart: netNow() });
  document.body.classList.add('online');
  netShowLobby('Conectando con la sala ' + room + '…');
  netConnect(() => { if (G.net && G.net.active) { netSendHello(); G.net.helloT = netNow(); } });
  sfx('click');
}
function netSendHello() {
  const net = G.net; if (!net || !net.active || net.mode !== 'client') return;
  netPublish({ t: 'hello', name: net.name });
}
function netLeave(showStart) {
  const net = G.net;
  if (netMq) {
    const mq = netMq; netMq = null;
    if (net && net.active) { try { mq.publish(netTopicOf(net.room), JSON.stringify({ t: 'bye', from: net.id })); } catch (e) { /* nada */ } }
    setTimeout(() => { try { mq.close(); } catch (e) { /* nada */ } }, 220);
  }
  G.net = null;
  document.body.classList.remove('online');
  hide('lobbyScreen');
  const chip = $('onlineChip'); if (chip) { chip.style.display = 'none'; chip.textContent = ''; }
  if (typeof syncMenuControls === 'function') syncMenuControls();
  netUpdateStartUI();
  if (showStart) { releaseLock(); hideAllOverlays(); G.mode = 'menu'; show('startScreen'); }
}

/* =====================================================================
   Anfitrión: lobby, mensajes y simulación autoritativa
   ===================================================================== */
function netHostHandleHello(msg) {
  const net = G.net; if (!net || net.mode !== 'host') return;
  const id = String(msg.from || ''); if (!id || id === net.id) return;
  const name = netCleanName(msg.name, 'Amigo');
  const now = netNow();
  net.lastSeen[id] = now;
  let slot = net.owner.indexOf(id);
  if (slot < 0) {
    for (let i = 1; i < 3; i++) if (!net.owner[i]) { slot = i; break; }
    if (slot < 0) { netPublish({ t: 'reject', reason: 'La sala ya está llena (3/3).' }, id); return; }
    net.owner[slot] = id; net.names[slot] = name; net.inputs[id] = { f: 0, s: 0, a: 0, at: now };
    net.slotNames[slot] = name;
    if (net.started) {
      if (G.heroes[slot]) { G.heroes[slot].bot = false; G.heroes[slot].bThink = 1.2; }
      netAssignControllers();
      toast(`${name} entra en la partida con ${G.heroes[slot] ? G.heroes[slot].name : 'su héroe'}.`, 2400);
    }
    netPublish(netLobbyMsg());
    if (net.started) netHostSendSnap(id);
  } else {
    netPublish(netLobbyMsg(), id);
    if (net.started) netHostSendSnap(id);
  }
  netUpdateLobbyUI();
  updateHud();
}
function netHostDropOwner(oid) {
  const net = G.net; if (!net || net.mode !== 'host') return;
  const slot = net.owner.indexOf(oid); if (slot <= 0) return;
  const nm = net.names[slot];
  net.owner[slot] = null; net.names[slot] = ''; net.slotNames[slot] = '';
  delete net.inputs[oid]; delete net.lastSeen[oid];
  if (G.heroes[slot]) { G.heroes[slot].bot = true; G.heroes[slot].bThink = 1 + Math.random() * 1.5; }
  netAssignControllers();
  if (net.started) toast(`${nm || 'Un jugador'} se ha ido: su héroe pasa a un bot idiota.`, 2400);
  netPublish(netLobbyMsg());
  netUpdateLobbyUI();
}
/* El anfitrión puede cambiar la dificultad de la sala mientras no haya empezado. */
function netHostSetLobbyDifficulty(key) {
  const net = G.net; if (!net || !net.active || !DIFFICULTIES[key]) return;
  if (net.mode !== 'host') { toast('Solo el anfitrión puede cambiar la dificultad de la sala.', 2000); return; }
  if (net.started) { toast('La partida ya ha empezado: la dificultad ya no se puede cambiar.', 2000); return; }
  if (net.difficulty === key) return;
  net.difficulty = key; G.difficulty = key;
  if (typeof saveOpts === 'function') saveOpts();
  if (typeof syncMenuControls === 'function') syncMenuControls();
  netUpdateLobbyUI();
  netPublish(netLobbyMsg());
  if (key === 'extra') toast('Aviso: en Extra Extrema te matan de un solo golpe.', 3000);
  sfx('click');
}
function netHostStart() {
  const net = G.net; if (!net || !net.active || net.mode !== 'host' || net.started) return;
  net.started = true; net.party = G.party.slice(); net.difficulty = G.difficulty;
  net.owner[0] = net.id; net.names[0] = net.names[0] || net.name || 'Anfitrión'; net.hostId = net.id;
  for (let i = 0; i < 3; i++) net.slotNames[i] = net.names[i] || '';
  hide('lobbyScreen');
  netPublish(netLobbyMsg());
  G.auto = false; G.autoWait = 0; G.heroes = []; G.kills = 0; G.demoSealed = 0;
  loadFloor(1, { keepAlmas: false, wings: WINGS_LONG });
  requestLock();
  const humans = net.owner.filter(Boolean).length, bots = 3 - humans;
  toast(`Sala ${net.room}: empieza el piso 1 (${WINGS_LONG} alas) · ${humans} jugador${humans > 1 ? 'es' : ''}${bots ? ` + ${bots} bot${bots > 1 ? 's' : ''} idiota${bots > 1 ? 's' : ''}` : ''}.`, 3000);
  updateHud();
}
/* Mensaje recibido por MQTT (del anfitrión o de un amigo). */
function netOnMessage(msg) {
  const net = G.net; if (!net || !net.active || !msg || typeof msg !== 'object') return;
  const from = String(msg.from || ''); if (!from || from === net.id) return;
  if (msg.to && msg.to !== net.id) return;
  net.rx++;
  if (msg.t === 'hello') net.rxHello++;
  else if (msg.t === 'lobby') net.rxLobby++;
  else if (msg.t === 'snap') net.rxSnap++;
  else if (msg.t === 'act') net.rxAct++;
  const now = netNow();
  if (net.mode === 'host') {
    if (msg.t === 'hello') netHostHandleHello(msg);
    else if (msg.t === 'in') {
      const slot = net.owner.indexOf(from); if (slot <= 0) return;
      net.lastSeen[from] = now;
      net.inputs[from] = { f: clamp(+msg.f || 0, -1, 1), s: clamp(+msg.s || 0, -1, 1), a: +msg.a || 0, at: now };
    } else if (msg.t === 'act') {
      const slot = net.owner.indexOf(from); if (slot <= 0) return;
      net.lastSeen[from] = now;
      netHostRunAction(slot, String(msg.k || ''), +msg.a || 0);
    } else if (msg.t === 'bye') {
      netHostDropOwner(from);
    }
  } else if (net.mode === 'client') {
    if (msg.t === 'reject' && msg.to === net.id) {
      const reason = String(msg.reason || 'No se pudo entrar en la sala.');
      netSetStatus(reason, true);
      netLeave(true);
      const st = $('netStatus'); if (st) { st.textContent = reason; st.classList.add('err'); }
      sfx('deny');
      return;
    }
    if (msg.t === 'lobby' || msg.t === 'start') {
      if (net.hostId && from !== net.hostId) return;
      netClientHandleLobby(msg);
    } else if (msg.t === 'snap') {
      if (from !== net.hostId) return;
      if (msg.s) netClientApplySnap(msg.s);
    } else if (msg.t === 'pause') {
      if (from !== net.hostId) return;
      if (net.hostPaused !== !!msg.on) { net.hostPaused = !!msg.on; toast(net.hostPaused ? 'El anfitrión ha pausado la partida.' : 'La partida continúa.', 1500); }
    } else if (msg.t === 'bye') {
      if (from === net.hostId) {
        netLeave(true);
        const st = $('netStatus'); if (st) { st.textContent = 'El anfitrión ha cerrado la sala.'; st.classList.add('err'); }
      }
    }
  }
}
/* Un amigo pulsa una habilidad: el anfitrión la ejecuta con SU héroe y SU puntería. */
function netHostRunAction(slot, kind, angle) {
  const net = G.net; if (!net || net.mode !== 'host' || !net.started || G.mode !== 'play') return;
  const h = G.heroes[slot]; if (!h || !h.alive) return;
  const pa = G.player.a, pact = G.active;
  G.player.a = angNorm(+angle || 0); G.active = slot;
  try {
    if (kind === 'primary') primary(slot);
    else if (kind === 'secondary') secondary(slot);
    else if (kind === 'utility') utility(slot);
    else if (kind === 'invoke') invoke(slot);
    else if (kind === 'interact') interact(slot);
  } finally { G.player.a = pa; G.active = pact; }
  updateHud();
}
/* Movimiento de los amigos: cada uno empuja al escuadrón según su mirada y sus teclas. */
function netApplyRemoteInputs(dt) {
  const net = G.net; if (!net || net.mode !== 'host' || !net.started) return;
  const now = netNow();
  for (let i = 1; i < G.heroes.length; i++) {
    const oid = net.owner[i], inp = oid && net.inputs[oid];
    if (!inp || now - inp.at > 0.6) continue;
    const h = G.heroes[i]; if (!h || !h.alive || (!inp.f && !inp.s)) continue;
    const sp = 2.75 * dt, ax = Math.cos(inp.a), ay = Math.sin(inp.a);
    applyPlayerMove((ax * inp.f - ay * inp.s) * sp, (ay * inp.f + ax * inp.s) * sp);
  }
}
/* Llamado desde assignControllers(): en online los bots son solo los huecos sin jugador. */
function netAssignControllers() {
  const net = G.net; if (!net || !net.active) return false;
  if (net.mode === 'host') {
    for (let i = 0; i < G.heroes.length; i++) G.heroes[i].bot = !net.owner[i];
  } else {
    for (const h of G.heroes) h.bot = false;
  }
  return true;
}
/* Llamado al final de loadFloor(): nueva partida/piso/retry en el anfitrión. */
function netOnFloorLoaded() {
  const net = G.net; if (!net || !net.active || net.mode !== 'host' || !net.started) return;
  net.runSeq++;
  net.frontSlot = 0; net.inputs = {}; net.corrX = 0; net.corrY = 0;
  const now = netNow();
  for (const oid in net.lastSeen) net.lastSeen[oid] = now;
  net.snapT = now;
  netHostSendSnap();
}
function netHostSendSnap(targetId) {
  const net = G.net; if (!net || net.mode !== 'host' || !net.started || !G.fl) return;
  const s = netEncodeSnap();
  netPublish({ t: 'snap', s }, targetId || null);
  net.evq = [];
}
/* Tick periódico de red (tanto en el menú/lobby como en partida). */
function netTick(dt) {
  const net = G.net; if (!net || !net.active) return;
  const now = netNow();
  if (net.mode === 'host') {
    if (!net.started) {
      for (let i = 1; i < 3; i++) { const oid = net.owner[i]; if (oid && now - (net.lastSeen[oid] || now) > NET_DROP_SEC) netHostDropOwner(oid); }
      if (now - net.lobbyT > 1.2) { net.lobbyT = now; netPublish(netLobbyMsg()); }
    }
  } else if (net.mode === 'client') {
    if (!net.playing) {
      /* Mientras no tengamos héroe asignado, repetimos «hello» hasta que el anfitrión nos meta en la sala.
         (Recibir un lobby antiguo sin nosotros no debe cortar el reintento.) */
      if (net.slot < 0) {
        if (now - (net.helloT || 0) > 1.1) { netSendHello(); net.helloT = now; }
        if (net.joinStart && now - net.joinStart > 12) {
          netSetLobbyStatus(`No encuentro la sala ${net.room}. Revisa el código y que el anfitrión siga conectado.`);
        }
      } else if (now - (net.helloT || 0) > 1.6) { netSendHello(); net.helloT = now; }
    }
  }
}
/* Al final de cada tick del anfitrión: timeouts y envío de instantáneas. */
function netHostAfterTick() {
  const net = G.net; if (!net || !net.active || net.mode !== 'host' || !net.started) return;
  const now = netNow();
  for (let i = 1; i < 3; i++) { const oid = net.owner[i]; if (oid && now - (net.lastSeen[oid] || now) > NET_DROP_SEC) netHostDropOwner(oid); }
  const every = G.mode === 'play' ? NET_SNAP_MS / 1000 : 0.5;
  if (now - net.snapT >= every) { net.snapT = now; netHostSendSnap(); }
}
function netOnHostPause(on) {
  const net = G.net; if (!net || !net.active || net.mode !== 'host' || !net.started) return;
  netPublish({ t: 'pause', on: !!on });
}
function netOnToast(msg, ms) {
  const net = G.net; if (!net || !net.active || net.mode !== 'host' || !net.started) return;
  net.evq.push({ k: 't', m: String(msg == null ? '' : msg).slice(0, 190), d: ms || 2200 });
  if (net.evq.length > 40) net.evq.splice(0, net.evq.length - 40);
}
function netOnSfx(name) {
  const net = G.net; if (!net || !net.active || net.mode !== 'host' || !net.started) return;
  net.evq.push({ k: 's', n: String(name || '') });
  if (net.evq.length > 40) net.evq.splice(0, net.evq.length - 40);
}

/* =====================================================================
   Instantáneas compactas (anfitrión -> amigos)
   ===================================================================== */
function netEncodeEnemy(e) {
  const ti = NET_ETYPES.indexOf(e.type);
  let fl = 0;
  if (e.alive) fl |= 1; if (e.latched) fl |= 2; if (e.isGuardian) fl |= 4; if (e.announced) fl |= 8; if (e.awake) fl |= 32;
  return [ti < 0 ? 0 : ti, netR2(e.x), netR2(e.y), Math.round(e.hp), fl, netR2(e.deathT), netR2(e.bob), netR2(e.hitFlash), netR2(e.stun), netR1(e.markedUntil), netR2(e.tpCd)];
}
function netDecodeEnemy(a) {
  const type = NET_ETYPES[a[0]] || 'rata';
  const def = GUARDIANS[type] || ENEMIES[type] || ENEMIES.rata;
  const fl = a[4] | 0;
  return { type, def, name: def.name, x: +a[1] || 0, y: +a[2] || 0, hp: +a[3] || 0, alive: !!(fl & 1), latched: !!(fl & 2), isGuardian: !!(fl & 4),
    announced: !!(fl & 8), awake: !!(fl & 32), deathT: +a[5] || 0, bob: +a[6] || 0, hitFlash: +a[7] || 0, stun: +a[8] || 0,
    markedUntil: +a[9] || 0, tpCd: +a[10] || 0, cd: 0, radius: def.radius || 0.33, hasSoul: !!def.hasSoul, wing: (G.net && G.net.mode === 'client') ? G.wingIdx : 0 };
}
function netEncodeSnap() {
  const net = G.net;
  return {
    v: 1, r: net.runSeq, fn: G.floorN, m: G.mode, pt: (net.party || G.party).slice(), df: net.difficulty || G.difficulty,
    w: G.wingIdx, ws: G.wingsSealed, np: G.nextPuzzleIdx, eo: G.exitOpen ? 1 : 0,
    px: netR2(G.player.x), py: netR2(G.player.y), t: netR2(G.time), ft: netR1(G.floorTime), k: G.kills | 0,
    hs: G.heroes.map(h => [netR1(h.hp), h.res | 0, h.alive ? 1 : 0, h.bot ? 1 : 0]),
    en: G.enemies.map(netEncodeEnemy),
    pr: G.projectiles.map(pr => [Math.max(0, NET_PTYPES.indexOf(pr.kind)), netR2(pr.x), netR2(pr.y), netR2(pr.vx), netR2(pr.vy), netR2(pr.ttl), pr.friendly ? 1 : 0]),
    sp: G.spirit ? [netR2(G.spirit.x), netR2(G.spirit.y), netR2(G.spirit.t), G.spirit.dur || 16] : 0,
    ev: net.evq.slice(0, 30)
  };
}

/* =====================================================================
   Amigo (cliente): lobby y aplicación de instantáneas
   ===================================================================== */
function netClientHandleLobby(msg) {
  const net = G.net; if (!net || net.mode !== 'client') return;
  net.hostId = msg.from; net.lastLobbyAt = netNow();
  net.party = (Array.isArray(msg.party) && msg.party.length === 3) ? msg.party.slice().sort((a, b) => a - b) : DEFAULT_PARTY.slice();
  net.difficulty = DIFFICULTIES[msg.difficulty] ? msg.difficulty : 'extrema';
  const owner = [null, null, null], names = ['', '', ''];
  const players = Array.isArray(msg.players) ? msg.players : [];
  for (const p of players) {
    const s = p.slot | 0;
    if (s >= 0 && s < 3) { owner[s] = String(p.id || ''); names[s] = netCleanName(p.name, 'Jugador ' + (s + 1)); }
  }
  net.owner = owner; net.names = names; net.players = players; net.started = !!msg.started;
  const me = players.find(p => p.id === net.id);
  if (me) { net.slot = me.slot | 0; net.welcomed = true; net.joinStart = 0; }
  net.slotNames = names.map((n, i) => i === net.slot ? ('Tú' + (n ? ' · ' + n : '')) : n);
  if (G.party.join(',') !== net.party.join(',')) G.party = net.party.slice();
  if (DIFFICULTIES[net.difficulty]) G.difficulty = net.difficulty;
  if (!net.playing) {
    netUpdateLobbyUI();
    if (net.started && net.slot >= 0) netSetLobbyStatus('Conectado. Entrando en la mazmorra…');
  } else if (typeof updateHudStatic === 'function') updateHudStatic();
}
function netClientLoadFloor(n) {
  const net = G.net; if (!net || net.mode !== 'client') return;
  G.auto = false; G.heroes = [];
  loadFloor(clamp(Math.floor(n) || 1, 1, TOTAL_FLOORS), { keepAlmas: true, wings: WINGS_LONG });
  updateObjective(); updateHudStatic(); updateHud();
}
function netClientApplySnap(s) {
  const net = G.net; if (!net || net.mode !== 'client' || !s || typeof s !== 'object') return;
  if (net.slot < 0) { netSendHello(); return; }
  const now = netNow();
  net.lastSnapAt = now; net.lastLobbyAt = net.lastLobbyAt || now; net.hostLost = false;
  if (Array.isArray(s.pt) && s.pt.length === 3) {
    const pt = s.pt.slice().sort((a, b) => a - b);
    if (G.party.join(',') !== pt.join(',')) G.party = pt;
    if (DIFFICULTIES[s.df]) { G.difficulty = s.df; net.difficulty = s.df; }
  }
  const fn = clamp(s.fn | 0, 1, TOTAL_FLOORS);
  const needLoad = !net.playing || !G.fl || s.r !== net.lastRun || fn !== G.floorN;
  let justLoaded = false;
  if (needLoad) {
    const firstTime = !net.playing;
    net.playing = true; net.started = true;
    hide('lobbyScreen');
    netClientLoadFloor(fn);
    net.lastRun = s.r; net.lastWing = s.w | 0;
    G.player.x = +s.px || 0; G.player.y = +s.py || 0;
    net.corrX = 0; net.corrY = 0;
    justLoaded = true;
    if (firstTime) toast('Online: mueve el escuadrón con WASD, mira con el ratón (haz clic en la vista) o ← →, y pulsa E/F/R para tu héroe.', 3600);
  } else if (G.player) {
    const dx = (+s.px || 0) - G.player.x, dy = (+s.py || 0) - G.player.y, d = Math.hypot(dx, dy);
    if (d > 1.4) { G.player.x = +s.px || 0; G.player.y = +s.py || 0; net.corrX = 0; net.corrY = 0; }
    else { net.corrX = dx; net.corrY = dy; }
  }
  const fl = G.fl;
  /* Tablero: alas selladas, compuertas abiertas, sellos resueltos y escalera */
  const ws = clamp(s.ws | 0, 0, fl.wings.length), wNow = clamp(s.w | 0, 0, fl.wings.length - 1), np = s.np | 0;
  for (const w of fl.wings) {
    const sealed = w.idx < ws; w.sealed = sealed;
    if (w.gateOut) { if (sealed) { fl.grid[w.gateOut.idx] = 0; w.gateOut.open = true; } }
    for (const p of w.puzzles) p.solved = sealed || (w.idx === wNow && p.order < np);
  }
  G.wingIdx = wNow; G.nextPuzzleIdx = np; G.wingsSealed = ws; G.exitOpen = !!s.eo;
  /* Tiempo, bajas, héroes */
  G.time = +s.t || 0; G.floorTime = +s.ft || 0; G.kills = s.k | 0;
  let ownHurt = false;
  if (Array.isArray(s.hs)) {
    s.hs.forEach((a, i) => {
      const h = G.heroes[i]; if (!h) return;
      const hp = Math.max(0, Math.min(h.maxHp, +a[0] || 0));
      if (i === net.slot && net.lastHeroHp[i] != null && hp < net.lastHeroHp[i] - 0.05) ownHurt = true;
      net.lastHeroHp[i] = hp;
      h.hp = hp; h.res = Math.max(0, a[1] | 0); h.alive = !!a[2]; h.bot = !!a[3];
    });
  }
  G.active = net.slot;
  if (ownHurt) { G.damageFlash = Math.min(1, G.damageFlash + 0.5); }
  /* Enemigos, guardián, proyectiles y espíritu */
  const enemies = Array.isArray(s.en) ? s.en.map(netDecodeEnemy) : [];
  G.enemies = enemies;
  G.guardian = enemies.find(e => e.isGuardian) || null;
  G.projectiles = Array.isArray(s.pr) ? s.pr.map(a => ({ kind: NET_PTYPES[a[0]] || 'arcano', x: +a[1] || 0, y: +a[2] || 0, vx: +a[3] || 0, vy: +a[4] || 0, ttl: +a[5] || 0, friendly: !!a[6] })) : [];
  G.spirit = s.sp ? { x: +s.sp[0] || 0, y: +s.sp[1] || 0, t: +s.sp[2] || 0, dur: +s.sp[3] || 16, angle: 0, cd: 0 } : null;
  let leech = false; for (const e of enemies) if (e.alive && e.latched) { leech = true; break; }
  if (leech) G.drainPulse = 1;
  /* Avisos y sonidos que ocurrieron en la partida del anfitrión */
  if (Array.isArray(s.ev)) for (const ev of s.ev) {
    if (ev.k === 's') sfx(ev.n); else if (ev.k === 't' && ev.m) toast(ev.m, ev.d || 2200);
  }
  /* Modo de juego y paneles */
  const hostPaused = s.m === 'paused';
  if (hostPaused !== net.hostPaused) { net.hostPaused = hostPaused; toast(hostPaused ? 'El anfitrión ha pausado la partida.' : 'La partida continúa.', 1500); }
  const mode = hostPaused ? 'play' : s.m;
  if (!net.localPaused) {
    if (mode === 'play') {
      if (G.mode !== 'play') { hideAllOverlays(); G.mode = 'play'; }
    } else if (mode === 'floorDone') {
      if (G.mode !== 'floorDone') { releaseLock(); G.mode = 'floorDone'; sfx('open'); }
      $('floorTitle').textContent = `PISO ${G.floorN} SELLADO`;
      $('floorStats').textContent = `${G.fl.name} · ${floorStatsText()}`;
      $('btnNextFloor').textContent = 'Esperando al anfitrión…';
      show('floorScreen');
    } else if (mode === 'defeat') {
      if (G.mode !== 'defeat') { releaseLock(); G.mode = 'defeat'; }
      $('defeatStats').textContent = `Piso ${G.floorN} · ${G.fl.name} · ${floorStatsText()}`;
      $('btnRetry').textContent = 'Esperando al anfitrión…';
      show('defeatScreen');
    } else if (mode === 'victory') {
      if (G.mode !== 'victory') { releaseLock(); G.mode = 'victory'; sfx('win'); }
      $('victoryStats').textContent = `${floorStatsText()} · Has sellado los 800 pisos.`;
      $('btnVictoryAgain').textContent = 'Esperando al anfitrión…';
      show('victoryScreen');
    }
  }
  updateObjective();
  updateHint();
  updateHud();
}

/* Entrada local del amigo: se envía al anfitrión; si no, se ejecuta en local. */
function netClientAction(kind, heroIdx) {
  const net = G.net; if (!net || !net.active || net.mode !== 'client') return false;
  if (net.localPaused || G.mode !== 'play') return true;
  const slot = net.slot; if (slot < 0) return true;
  if (typeof heroIdx === 'number' && heroIdx !== slot) return true;
  if (net.hostPaused) return true;
  const h = G.heroes[slot]; if (!h || !h.alive) { sfx('deny'); return true; }
  netPublish({ t: 'act', k: kind, a: Math.round(G.player.a * 1000) / 1000 });
  return true;
}

/* Tick del amigo: predice su movimiento, gira su cámara y manda entradas al anfitrión. */
function netClientTick(dt) {
  const net = G.net; if (!net || net.mode !== 'client') return;
  const now = netNow();
  if (net.playing && now - net.lastSnapAt > 3.5) {
    if (now - (net.helloT || 0) > 2.5) { netSendHello(); net.helloT = now; }
    if (now - net.lastSnapAt > 6 && now - net.warnAt > 9) { net.warnAt = now; toast('Sin señal del anfitrión… intentando reconectar.', 2200); }
    if (now - net.lastSnapAt > 16 && !net.hostLost) {
      net.hostLost = true; netLeave(true);
      const st = $('netStatus'); if (st) { st.textContent = 'Se ha perdido la conexión con el anfitrión de la sala.'; st.classList.add('err'); }
      return;
    }
  }
  const playing = !!G.fl && net.playing;
  const active = playing && G.mode === 'play' && !net.localPaused && !net.hostPaused;
  const pl = G.player;
  if (active) {
    const k = G.keys; let turn = 0; if (k.ArrowLeft) turn -= 1; if (k.ArrowRight) turn += 1;
    if (turn) pl.a = angNorm(pl.a + turn * 2.6 * dt);
  }
  if (playing && (net.corrX || net.corrY)) {
    const kk = Math.min(1, dt * 10), sx = net.corrX * kk, sy = net.corrY * kk;
    pl.x += sx; pl.y += sy; net.corrX -= sx; net.corrY -= sy;
  }
  let f = 0, s = 0;
  if (active) {
    const own = G.heroes[net.slot];
    if (own && own.alive) {
      const k = G.keys;
      f = ((k.KeyW || k.ArrowUp) ? 1 : 0) - ((k.KeyS || k.ArrowDown) ? 1 : 0);
      s = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0);
      if (f || s) {
        const sp = 2.75 * dt, ax = Math.cos(pl.a), ay = Math.sin(pl.a);
        applyPlayerMove((ax * f - ay * s) * sp, (ay * f + ax * s) * sp);
      }
    }
  }
  if (net.playing) {
    const every = (f || s) ? NET_INPUT_MS / 1000 : 0.25;
    if (now - net.inT >= every) {
      net.inT = now;
      netPublish({ t: 'in', f, s, a: Math.round(pl.a * 1000) / 1000 });
    }
  }
  /* Pequeños efectos locales */
  for (const e of G.enemies) if (!e.alive && e.deathT > 0) e.deathT = Math.max(0, e.deathT - dt);
  for (let i = 0; i < G.kick.length; i++) if (G.kick[i] > 0) G.kick[i] = Math.max(0, G.kick[i] - dt * 4.5);
  if (G.damageFlash > 0) G.damageFlash = Math.max(0, G.damageFlash - dt * 1.4);
  if (G.almaFloatT > 0) G.almaFloatT = Math.max(0, G.almaFloatT - dt);
  if (G.drainPulse > 0 && !G.enemies.some(e => e.alive && e.latched)) G.drainPulse = Math.max(0, G.drainPulse - dt * 2.5);
  updateHint();
}

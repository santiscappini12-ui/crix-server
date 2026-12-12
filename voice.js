'use strict';
// ═══════════════════════════════════════════════════════════════════════════
// Chat de voz de las partidas (servidor).
//
//  · Lo activa o desactiva el CREADOR del juego (`voiceChat` en el mapa, solo lo cambia el dueño o un admin).
//  · El audio viaja cifrado de punta a punta (ver crix-voice-core.js). Este módulo NUNCA tiene la clave de la partida:
//    solo (a) lleva el registro de quién está en la voz de cada sala, (b) retransmite sobres cifrados a esos miembros y
//    (c) reparte las claves públicas efímeras y los sobres de clave entre ellos.
//  · Cada paquete que retransmite lleva un sello HMAC del servidor (quién lo mandó y cuándo). Así, si alguien denuncia,
//    se puede comprobar que el clip es real y de quien dice, sin que nadie pueda inventar ni cambiar audio.
//  · Denuncia: el clip (≤ 30 s de UNA persona) llega cifrado y con sus claves selladas para Crix. Se guarda cifrado,
//    solo se descifra un momento cuando un admin lo abre, y se borra al resolverse la denuncia.
// ═══════════════════════════════════════════════════════════════════════════
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const core = require('./crix-voice-core');

const MAX_MEMBERS = 16;                 // personas en la voz de una misma sala (el audio crece con el cuadrado de este número)
const FRAME_B64_MAX = 4000;             // un paquete de 100 ms pesa ~1,6 KB en base64
const FRAMES_PER_SEC = 40;              // tope por persona (el cliente manda ~10 por segundo; si el teléfono se traba y suelta una ráfaga, no se descarta nada)
const BYTES_PER_SEC = 120000;
const CLIP_FRAMES_MAX = 400;            // 30 s a 100 ms = 300
const CLIP_RECENT_MS = 10 * 60 * 1000;  // solo se puede denunciar lo de los últimos 10 minutos
const CLIP_KEEP_MS = 30 * 24 * 3600 * 1000;      // un clip sin revisar se borra a los 30 días
const CLIP_KEEP_RESOLVED_MS = 7 * 24 * 3600 * 1000;   // y a los 7 días de resolverse la denuncia
const MEMBER_MEMORY_MS = 15 * 60 * 1000;

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const isB64 = (s, min, max) => typeof s === 'string' && s.length >= min && s.length <= max && B64.test(s);
const isPub = p => !!p && typeof p === 'object' && typeof p.x === 'string' && typeof p.y === 'string' && p.x.length <= 64 && p.y.length <= 64 && /^[A-Za-z0-9_-]+$/.test(p.x) && /^[A-Za-z0-9_-]+$/.test(p.y);

module.exports = function createVoice(deps) {
  const { io, getDB, saveDB, log, rooms, roomKey, gameChannel, connSockets, isBlockedPair, persist, dataDir } = deps;
  const sessions = new Map();           // roomKey → { gen, members: Map(sid → miembro), recent: Map(uid → ms) }
  const VOICE_DIR = path.join(dataDir, 'voice-reports');
  const voiceChannel = (mapId, instanceId) => 'voice:' + gameChannel(mapId, instanceId);

  // ── claves del servidor: secreto de los sellos y clave de moderación de Crix ──
  let secret = null, modPub = null, modPriv = null, ready = false;
  async function init() {
    const DB = getDB();
    if (process.env.CRIX_VOICE_SECRET) secret = Buffer.from(String(process.env.CRIX_VOICE_SECRET));
    else { if (!DB.voiceSecret) { DB.voiceSecret = crypto.randomBytes(32).toString('hex'); saveDB(); } secret = Buffer.from(DB.voiceSecret, 'hex'); }
    try {
      if (process.env.CRIX_VOICE_MOD_PUBLIC_KEY) {
        modPub = JSON.parse(process.env.CRIX_VOICE_MOD_PUBLIC_KEY);
        modPriv = process.env.CRIX_VOICE_MOD_PRIVATE_KEY ? JSON.parse(process.env.CRIX_VOICE_MOD_PRIVATE_KEY) : null;
      } else {
        if (!DB.voiceMod) {
          const pair = await crypto.webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
          DB.voiceMod = { pub: await crypto.webcrypto.subtle.exportKey('jwk', pair.publicKey), priv: await crypto.webcrypto.subtle.exportKey('jwk', pair.privateKey) };
          saveDB();
          console.warn('[VOZ] Se generó una clave de moderación y quedó en la base de datos. Para que el servidor NO pueda abrir clips, definí CRIX_VOICE_MOD_PUBLIC_KEY (y guardá la privada fuera del servidor): ver tools/gen-voice-mod-key.js');
        }
        modPub = DB.voiceMod.pub; modPriv = DB.voiceMod.priv;
      }
      if (!isPub(modPub)) throw new Error('clave pública inválida');
      modPub = { kty: 'EC', crv: 'P-256', x: modPub.x, y: modPub.y, ext: true, key_ops: [] };
      ready = true;
    } catch (e) { ready = false; console.error('[VOZ] El chat de voz queda apagado: no hay clave de moderación válida (' + e.message + ')'); }
  }
  const initDone = init();

  const sealFrame = (mapId, instanceId, uid, t, f) =>
    crypto.createHmac('sha256', secret).update(JSON.stringify([core.VERSION, mapId, instanceId, uid, t, f.g, f.e, f.q, f.n, f.c])).digest('base64').slice(0, 22);

  // El creador (y solo él) activa la voz. Los juegos marcados «Para niños» no pueden tenerla.
  const kidsMap = map => !!(map && map.classification && Array.isArray(map.classification.descriptors) && map.classification.descriptors.includes('kids'));
  const mapAllows = map => !!(map && map.voiceChat === true && !kidsMap(map));
  const available = map => ready && mapAllows(map);

  const publicMember = (sid, m) => ({ sid, uid: m.uid, name: m.name, pub: m.pub, ready: m.ready });
  const emitTo = (sid, ev, payload) => io.to(sid).emit(ev, payload);
  const toAll = (mapId, instanceId, ev, payload, exceptSid) => {
    const s = sessions.get(roomKey(mapId, instanceId)); if (!s) return;
    for (const sid of s.members.keys()) if (sid !== exceptSid) emitTo(sid, ev, payload);
  };

  // ── eventos de socket (se registran con G(...) en server.js; llevan ack opcional) ──
  const ackOf = cb => (typeof cb === 'function' ? cb : () => {});
  const here = socket => {
    const meta = connSockets[socket.id]; if (!meta?.mapId) return null;
    const room = rooms[roomKey(meta.mapId, meta.instanceId)]; if (!room?.players[socket.id]) return null;
    return { meta, room, key: roomKey(meta.mapId, meta.instanceId) };
  };
  const rate = (socket, key, perSec) => {
    const rl = socket.data.rl || (socket.data.rl = {}), now = Date.now(), b = rl[key] || (rl[key] = { t: now, n: 0 });
    if (now - b.t >= 1000) { b.t = now; b.n = 0; }
    return ++b.n <= perSec;
  };

  function join(socket, data, cb) {
    const ack = ackOf(cb), user = socket.data.user, h = here(socket);
    if (!user || !h) return ack({ ok: false, err: 'Iniciá sesión y entrá a una partida para usar la voz' });
    if (user.banned) return ack({ ok: false, err: 'Tu cuenta no puede usar la voz' });
    const map = getDB().maps[h.meta.mapId];
    if (!available(map)) return ack({ ok: false, code: 'VOICE_OFF', err: 'El creador de este juego no activó el chat de voz' });
    if (!isPub(data?.pub)) return ack({ ok: false, err: 'Clave inválida' });
    if (!rate(socket, 'voicejoin', 4)) return ack({ ok: false, err: 'Demasiados intentos' });
    let s = sessions.get(h.key);
    if (s?.members.has(socket.id)) return ack({ ok: false, err: 'Ya estás en la voz' });
    if (s && [...s.members.values()].some(m => m.uid === user.id)) return ack({ ok: false, err: 'Ya estás en la voz desde otra pestaña o dispositivo' });
    if (s && s.members.size >= MAX_MEMBERS) return ack({ ok: false, code: 'VOICE_FULL', err: 'La voz de esta partida está llena (' + MAX_MEMBERS + ' personas)' });
    let seed = false;
    if (!s) { s = { gen: crypto.randomBytes(16).toString('base64'), members: new Map(), recent: new Map() }; sessions.set(h.key, s); seed = true; }
    const me = { uid: user.id, name: String(user.username || '').slice(0, 30), pub: { kty: 'EC', crv: 'P-256', x: data.pub.x, y: data.pub.y, ext: true, key_ops: [] }, ready: seed, joinedAt: Date.now() };
    const others = [...s.members].map(([sid, m]) => publicMember(sid, m));
    s.members.set(socket.id, me); s.recent.set(user.id, Date.now());
    socket.join(voiceChannel(h.meta.mapId, h.meta.instanceId));
    toAll(h.meta.mapId, h.meta.instanceId, 'voice_member', { action: 'join', ...publicMember(socket.id, me) }, socket.id);
    ack({ ok: true, gen: s.gen, seed, sid: socket.id, members: others, max: MAX_MEMBERS });
  }

  function drop(socket, mapId, instanceId, why) {
    const key = roomKey(mapId, instanceId), s = sessions.get(key); if (!s || !s.members.has(socket.id)) return;
    const m = s.members.get(socket.id); s.members.delete(socket.id); s.recent.set(m.uid, Date.now());
    try { socket.leave(voiceChannel(mapId, instanceId)); } catch (_) {}
    toAll(mapId, instanceId, 'voice_member', { action: 'leave', sid: socket.id, uid: m.uid, why: why || 'leave' });
    if (!s.members.size) { s.closedAt = Date.now(); sessions.delete(key); keepRecent(key, s.recent); }
  }
  const recentRooms = new Map();        // roomKey → recent (para poder denunciar justo después de que todos salieron)
  function keepRecent(key, recent) { recentRooms.set(key, { recent, at: Date.now() }); }

  function leave(socket) { const h = here(socket); if (h) drop(socket, h.meta.mapId, h.meta.instanceId); }

  function setReady(socket) {
    const h = here(socket), s = h && sessions.get(h.key), m = s?.members.get(socket.id); if (!m || m.ready) return;
    m.ready = true; toAll(h.meta.mapId, h.meta.instanceId, 'voice_member', { action: 'ready', sid: socket.id }, socket.id);
  }

  // Quien entra pide la clave a alguien que ya la tenga (el servidor elige al miembro «listo» más antiguo).
  function keyReq(socket, data, cb) {
    const ack = ackOf(cb), h = here(socket), s = h && sessions.get(h.key), me = s?.members.get(socket.id);
    if (!me) return ack({ ok: false });
    if (!rate(socket, 'voicekeyreq', 3)) return ack({ ok: false, err: 'rate' });
    const cands = [...s.members].filter(([sid, m]) => sid !== socket.id && m.ready && !isBlockedPair(m.uid, me.uid)).sort((a, b) => a[1].joinedAt - b[1].joinedAt);
    const want = typeof data?.to === 'string' ? cands.find(([sid]) => sid === data.to) : null;
    const pick = want || cands[0]; if (!pick) return ack({ ok: true, asked: null });
    emitTo(pick[0], 'voice_key_req', { from: socket.id, pub: me.pub, gen: s.gen });
    ack({ ok: true, asked: pick[0] });
  }
  function keyGive(socket, data) {
    const h = here(socket), s = h && sessions.get(h.key); if (!s || !s.members.has(socket.id)) return;
    const to = String(data?.to || ''), w = data?.wrapped;
    if (!s.members.has(to) || !w || !isB64(w.salt, 16, 40) || !isB64(w.iv, 8, 40) || !isB64(w.ct, 32, 200)) return;
    emitTo(to, 'voice_key_give', { from: socket.id, gen: s.gen, wrapped: { salt: w.salt, iv: w.iv, ct: w.ct } });
  }

  function frame(socket, f) {
    const h = here(socket), s = h && sessions.get(h.key), me = s?.members.get(socket.id); if (!me || !f || typeof f !== 'object') return;
    if (f.g !== s.gen || !Number.isInteger(f.q) || f.q < 0 || f.q > 1e9 || !Number.isInteger(f.e) || f.k !== 'u8' || !isB64(f.n, 16, 16) || !isB64(f.c, 16, FRAME_B64_MAX)) return;
    const now = Date.now();
    if (Math.abs(f.e - core.epochOf(now)) > 2) return;                     // ventana de clave absurda: reloj roto o intento de abuso
    if (!rate(socket, 'voiceframe', FRAMES_PER_SEC)) return;
    const bw = socket.data.voiceBw || (socket.data.voiceBw = { t: now, n: 0 });
    if (now - bw.t >= 1000) { bw.t = now; bw.n = 0; }
    if ((bw.n += f.c.length) > BYTES_PER_SEC) return;
    const out = { from: socket.id, uid: me.uid, name: me.name, t: now, g: f.g, e: f.e, q: f.q, k: 'u8', n: f.n, c: f.c };
    out.tag = sealFrame(h.meta.mapId, h.meta.instanceId, me.uid, now, out);
    // Antes iba con .volatile: Socket.IO descarta un paquete volatile cada vez que la conexión del oyente está ocupada escribiendo otra cosa
    // (y en una partida con mucho tráfico eso pasa todo el rato) → cortes. Ahora va normal (ordenado, sin pérdidas) y solo se salta el
    // paquete si el oyente ya tiene mucho atrasado en su cola (así no acumula retraso).
    for (const [sid, m] of s.members) {
      if (sid === socket.id || isBlockedPair(m.uid, me.uid)) continue;
      const target = io.sockets && io.sockets.sockets && io.sockets.sockets.get(sid);
      if (target) { const wb = target.conn && target.conn.writeBuffer; if (wb && wb.length > 40) continue; target.emit('voice_frame', out); }
      else io.to(sid).emit('voice_frame', out);   // el oyente está en otra instancia del cluster
    }
  }

  // El creador apagó la voz (o borró el juego): se cierra en todas las salas de ese mapa.
  function closeMap(mapId, why) {
    for (const [key, s] of [...sessions]) {
      let rk; try { rk = JSON.parse(key); } catch (_) { continue; }
      if (rk[0] !== mapId) continue;
      for (const sid of s.members.keys()) emitTo(sid, 'voice_closed', { why: why || 'off' });
      for (const sid of s.members.keys()) { try { io.in(sid).socketsLeave(voiceChannel(rk[0], rk[1])); } catch (_) {} }
      sessions.delete(key);
    }
  }
  function onMapUpdated(mapId, map) {
    const on = available(map);
    if (!on) closeMap(mapId, 'off');
    for (const room of Object.values(rooms)) if (room.mapId === mapId) io.to(gameChannel(room.mapId, room.instanceId)).emit('voice_available', { on });   // el botón aparece o desaparece en vivo
  }

  // ── denuncias de voz ──
  const memberRecently = (mapId, instanceId, uid) => {
    const key = roomKey(mapId, instanceId), s = sessions.get(key), r = s ? s.recent : recentRooms.get(key)?.recent;
    if (!r) return null;                              // sala desconocida en esta instancia (otra del cluster): no se puede afirmar nada
    if (s?.members && [...s.members.values()].some(m => m.uid === uid)) return true;
    const at = r.get(uid); return !!at && Date.now() - at < MEMBER_MEMORY_MS;
  };

  // Valida el clip que manda quien denuncia. Devuelve { ok, rec } o { ok:false, err }.
  function checkClip(reporterId, mapId, instanceId, uid, clip) {
    const bad = err => ({ ok: false, err });
    if (!ready) return bad('La moderación de voz no está disponible');
    if (!clip || typeof clip !== 'object' || !Array.isArray(clip.frames) || !Array.isArray(clip.seals)) return bad('Falta el clip de voz');
    if (!clip.frames.length || clip.frames.length > CLIP_FRAMES_MAX) return bad('El clip de voz es inválido');
    if (!isB64(clip.gen, 20, 30)) return bad('El clip de voz es inválido');
    if (memberRecently(mapId, instanceId, reporterId) === false) return bad('Solo podés denunciar la voz de una partida en la que estuviste');
    const now = Date.now(), epochs = new Set(); let tMin = Infinity, tMax = -Infinity;
    const frames = [];
    for (const f of clip.frames) {
      if (!f || typeof f !== 'object' || f.g !== clip.gen || f.k !== 'u8' || !Number.isInteger(f.e) || !Number.isInteger(f.q) || !Number.isFinite(f.t)
        || !isB64(f.n, 16, 16) || !isB64(f.c, 16, FRAME_B64_MAX) || !/^[A-Za-z0-9+/]{22}$/.test(String(f.tag))) return bad('El clip de voz es inválido');
      if (now - f.t > CLIP_RECENT_MS || f.t > now + 5000) return bad('Ese audio es demasiado viejo para denunciarlo');
      const want = sealFrame(mapId, instanceId, uid, f.t, f);
      if (!crypto.timingSafeEqual(Buffer.from(want), Buffer.from(f.tag))) return bad('El clip de voz no se pudo verificar');   // inventado, alterado o de otra persona
      epochs.add(f.e); tMin = Math.min(tMin, f.t); tMax = Math.max(tMax, f.t);
      frames.push({ t: f.t, e: f.e, q: f.q, g: f.g, k: 'u8', n: f.n, c: f.c, tag: f.tag });
    }
    if (tMax - tMin > core.CLIP_MAX_MS + 3000) return bad('El clip de voz es demasiado largo (máximo 30 segundos)');
    if (clip.seals.length < epochs.size || clip.seals.length > 4) return bad('El clip de voz es inválido');
    const seals = [], have = new Set();
    for (const s of clip.seals) {
      if (!s || !Number.isInteger(s.e) || !isPub(s.epk) || !isB64(s.salt, 16, 40) || !isB64(s.iv, 16, 40) || !isB64(s.ct, 40, 200)) return bad('El clip de voz es inválido');
      have.add(s.e); seals.push({ e: s.e, epk: { kty: 'EC', crv: 'P-256', x: s.epk.x, y: s.epk.y }, salt: s.salt, iv: s.iv, ct: s.ct });
    }
    for (const e of epochs) if (!have.has(e)) return bad('El clip de voz es inválido');
    return { ok: true, rec: { v: 1, mapId, instanceId, gen: clip.gen, uid, frames, seals, spanMs: tMax - tMin, from: tMin, to: tMax } };
  }
  const clipFile = rid => path.join(VOICE_DIR, String(rid).replace(/[^A-Za-z0-9_-]/g, '') + '.json');
  async function saveClip(rid, rec) {
    fs.mkdirSync(VOICE_DIR, { recursive: true });
    const file = clipFile(rid);
    fs.writeFileSync(file, JSON.stringify({ ...rec, reportId: rid, saved: new Date().toISOString() }), { mode: 0o600 });
    if (persist && persist.putFile) await persist.putFile('voicereports/' + path.basename(file), file);
    return file;
  }
  async function readClip(rid) {
    const file = clipFile(rid);
    if (!fs.existsSync(file) && persist && persist.ensureLocal) { try { await persist.ensureLocal('voicereports/' + path.basename(file), file); } catch (_) {} }
    if (!fs.existsSync(file)) return null;
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
  }
  function deleteClip(rid) {
    try { fs.rmSync(clipFile(rid), { force: true }); } catch (_) {}
    if (persist && persist.delKey) persist.delKey('voicereports/' + path.basename(clipFile(rid)));
  }
  const canOpenOnServer = () => !!modPriv;
  // Descifra el clip un momento, en memoria, para quien lo revisa. Nada de lo descifrado se guarda.
  async function openClipOnServer(rec) {
    if (!modPriv) throw new Error('El servidor no tiene la clave privada de moderación');
    const out = await core.openClip(modPriv, rec);
    return { rate: core.RATE, bad: out.bad, frames: out.frames.map(f => ({ t: f.t, q: f.q, d: core.b64(f.pcm) })) };
  }
  // Limpieza: clips sin revisar a los 30 días, resueltos a los 7.
  function sweep() {
    try {
      const reports = getDB().reports || {};
      for (const f of fs.existsSync(VOICE_DIR) ? fs.readdirSync(VOICE_DIR) : []) {
        const rid = f.replace(/\.json$/, ''), r = reports[rid], p = path.join(VOICE_DIR, f), age = Date.now() - fs.statSync(p).mtimeMs;
        const resolvedAt = r && r.status !== 'open' && r.reviewedAt ? Date.parse(r.reviewedAt) : 0;
        if (!r || age > CLIP_KEEP_MS || (resolvedAt && Date.now() - resolvedAt > CLIP_KEEP_RESOLVED_MS)) deleteClip(rid);
      }
      for (const [k, v] of recentRooms) if (Date.now() - v.at > MEMBER_MEMORY_MS) recentRooms.delete(k);
    } catch (e) { console.warn('[VOZ] limpieza:', e.message); }
  }
  setInterval(sweep, 3600 * 1000).unref?.();

  return {
    ready: () => initDone.then(() => ready),
    isReady: () => ready, modPublicKey: () => modPub, available, mapAllows, kidsMap,
    handlers: { voice_join: join, voice_leave: leave, voice_ready: setReady, voice_key_req: keyReq, voice_key_give: keyGive, voice_frame: frame },
    drop, closeMap, onMapUpdated, checkClip, saveClip, readClip, deleteClip, canOpenOnServer, openClipOnServer, sweep,
    // para pruebas
    _sessions: sessions, _sealFrame: sealFrame,
  };
};

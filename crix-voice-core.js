'use strict';
// ═══════════════════════════════════════════════════════════════════════════
// Chat de voz de Crix — núcleo de cifrado (el MISMO archivo corre en el navegador y en Node).
//
// Modelo:
//  · Cada sesión de voz de una partida tiene una clave aleatoria RK (32 bytes) que genera quien entra primero y que
//    se reparte entre los miembros cifrada con ECDH P-256 (ver wrapKeyFor / unwrapKeyFrom). El servidor NUNCA ve RK:
//    solo retransmite sobres cifrados.
//  · De RK se derivan claves por ventana de tiempo (EK = HKDF(RK, ventana de EPOCH_MS)). Cada paquete de audio se cifra
//    con AES-256-GCM usando la clave de su ventana; los datos asociados (AAD) atan el paquete a la partida, a quien
//    habla, al número de paquete y a la ventana.
//  · Denuncia: quien denuncia NO entrega RK, solo las claves de las ventanas del clip (≤ 30 s) selladas con la clave
//    pública de moderación de Crix (ECDH efímero + HKDF + AES-GCM). Solo Crix puede abrir ese clip, y nada más de la partida.
// ═══════════════════════════════════════════════════════════════════════════
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(globalThis.crypto || require('crypto').webcrypto);
  else root.CrixVoiceCore = factory(root.crypto);
})(typeof self !== 'undefined' ? self : this, function (webcrypto) {
  const subtle = webcrypto.subtle;
  const enc = new TextEncoder();
  const VERSION = 'crix-voice-v1';
  const EPOCH_MS = 60000;            // ventana de cada clave derivada
  const RATE = 12000;                // Hz del audio que viaja (mono, µ-law de 8 bits)
  const FRAME_SAMPLES = 1200;        // 100 ms por paquete
  const CLIP_MAX_MS = 30000;         // lo máximo que se puede denunciar de una persona

  // ── bytes ⇄ base64 (sirve igual en navegador y en Node) ──
  const b64 = u8 => {
    let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return (typeof btoa === 'function' ? btoa(s) : Buffer.from(s, 'binary').toString('base64'));
  };
  const unb64 = s => {
    const bin = typeof atob === 'function' ? atob(s) : Buffer.from(s, 'base64').toString('binary');
    const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u;
  };
  const rnd = n => webcrypto.getRandomValues(new Uint8Array(n));
  const epochOf = ms => Math.floor(ms / EPOCH_MS);

  // ── µ-law (G.711): Int16 ⇄ byte ──
  function mulawEnc(s) {
    let sign = (s >> 8) & 0x80; if (sign) s = -s; if (s > 32635) s = 32635; s += 0x84;
    let exp = 7; for (let m = 0x4000; (s & m) === 0 && exp > 0; m >>= 1) exp--;
    return (~(sign | (exp << 4) | ((s >> (exp + 3)) & 0x0F))) & 0xFF;
  }
  function mulawDec(u) {
    u = ~u & 0xFF; const exp = (u >> 4) & 7, v = (((u & 0x0F) << 3) + 0x84) << exp;
    return (u & 0x80) ? 0x84 - v : v - 0x84;
  }

  // ── claves ──
  const newRoomKey = () => rnd(32);
  async function epochKey(rk, gen, epoch) {
    const base = await subtle.importKey('raw', rk, 'HKDF', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: unb64(gen), info: enc.encode(VERSION + '|epoch|' + epoch) },
      base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  }
  const rawKey = k => subtle.exportKey('raw', k).then(b => new Uint8Array(b));
  const importEpochKey = raw => subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  // Código corto para comparar en voz alta entre miembros: si dos personas ven códigos distintos, alguien (o el servidor) metió otra clave.
  async function fingerprint(rk, gen) {
    const d = new Uint8Array(await subtle.digest('SHA-256', enc.encode(VERSION + '|fp|' + gen + '|' + b64(rk))));
    const hex = [...d.slice(0, 3)].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
    return hex.slice(0, 3) + '-' + hex.slice(3);
  }

  // ── intercambio de la clave de la sesión (ECDH P-256 efímero, uno por miembro) ──
  async function newMemberKeys() {
    const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const pub = await subtle.exportKey('jwk', pair.publicKey);
    return { priv: pair.privateKey, pub: { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y, ext: true, key_ops: [] } };
  }
  const importPub = jwk => subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ext: true, key_ops: [] }, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  async function pairKey(priv, peerPub, salt, info) {
    const bits = await subtle.deriveBits({ name: 'ECDH', public: await importPub(peerPub) }, priv, 256);
    const base = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(info) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  const wrapAad = (ctx, from, to) => enc.encode(JSON.stringify([VERSION, 'wrap', ctx.mapId, ctx.instanceId, ctx.gen, from, to]));
  // Entrega RK a otro miembro. ctx = {mapId, instanceId, gen}; from/to = ids de socket de cada uno.
  async function wrapKeyFor(myPriv, theirPub, rk, ctx, from, to) {
    const salt = rnd(16), iv = rnd(12);
    const key = await pairKey(myPriv, theirPub, salt, VERSION + '|wrap');
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: wrapAad(ctx, from, to) }, key, rk);
    return { salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(ct)) };
  }
  async function unwrapKeyFrom(myPriv, theirPub, wrapped, ctx, from, to) {
    const key = await pairKey(myPriv, theirPub, unb64(wrapped.salt), VERSION + '|wrap');
    const pt = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(wrapped.iv), additionalData: wrapAad(ctx, from, to) }, key, unb64(wrapped.ct));
    return new Uint8Array(pt);
  }

  // ── paquetes de audio ──
  const frameAad = (ctx, uid, f) => enc.encode(JSON.stringify([VERSION, 'frame', ctx.mapId, ctx.instanceId, f.g, f.e, uid, f.q, f.k || 'u8']));
  // pcm: Uint8Array de bytes µ-law (FRAME_SAMPLES). Devuelve el sobre que se manda al servidor.
  async function sealFrame(ek, ctx, uid, gen, epoch, seq, pcm) {
    const iv = rnd(12), f = { g: gen, e: epoch, q: seq, k: 'u8' };
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: frameAad(ctx, uid, f) }, ek, pcm);
    return { ...f, n: b64(iv), c: b64(new Uint8Array(ct)) };
  }
  async function openFrame(ek, ctx, uid, f) {
    const pt = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.n), additionalData: frameAad(ctx, uid, f) }, ek, unb64(f.c));
    return new Uint8Array(pt);
  }

  // ── sellado para Crix (moderación) ──
  const sealAad = (ctx, uid, e) => enc.encode(JSON.stringify([VERSION, 'mod', ctx.mapId, ctx.instanceId, ctx.gen, uid, e]));
  // Sella la clave de una ventana (raw 32 bytes) con la clave pública de Crix.
  async function sealForCrix(modPub, ekRaw, ctx, uid, epoch) {
    const eph = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const ephPub = await subtle.exportKey('jwk', eph.publicKey), salt = rnd(16), iv = rnd(12);
    const key = await pairKey(eph.privateKey, modPub, salt, VERSION + '|mod');
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: sealAad(ctx, uid, epoch) }, key, ekRaw);
    return { e: epoch, epk: { kty: 'EC', crv: 'P-256', x: ephPub.x, y: ephPub.y }, salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(ct)) };
  }
  async function openSealForCrix(modPrivJwk, seal, ctx, uid) {
    const priv = await subtle.importKey('jwk', modPrivJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
    const key = await pairKey(priv, seal.epk, unb64(seal.salt), VERSION + '|mod');
    const raw = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(seal.iv), additionalData: sealAad(ctx, uid, seal.e) }, key, unb64(seal.ct));
    return new Uint8Array(raw);
  }
  // Abre un clip denunciado completo: devuelve [{t, q, pcm(Uint8Array µ-law)}] ordenado por tiempo; los paquetes que no abren se cuentan en `bad`.
  async function openClip(modPrivJwk, clip) {
    const ctx = { mapId: clip.mapId, instanceId: clip.instanceId, gen: clip.gen };
    const keys = new Map();
    for (const s of clip.seals) { try { keys.set(s.e, await importEpochKey(await openSealForCrix(modPrivJwk, s, ctx, clip.uid))); } catch (_) { /* sello inválido */ } }
    const out = []; let bad = 0;
    for (const f of clip.frames) {
      const k = keys.get(f.e); if (!k) { bad++; continue; }
      try { out.push({ t: f.t, q: f.q, pcm: await openFrame(k, ctx, clip.uid, f) }); } catch (_) { bad++; }
    }
    out.sort((a, b) => a.t - b.t || a.q - b.q);
    return { frames: out, bad };
  }

  return { VERSION, EPOCH_MS, RATE, FRAME_SAMPLES, CLIP_MAX_MS, b64, unb64, rnd, epochOf, mulawEnc, mulawDec,
    newRoomKey, epochKey, rawKey, importEpochKey, fingerprint, newMemberKeys, wrapKeyFor, unwrapKeyFrom,
    sealFrame, openFrame, sealForCrix, openSealForCrix, openClip };
});

'use strict';
// ══════════════════════════════════════════════════════════════════
// Sincronización de la base entre varias instancias del servidor.
//
// Problema que resuelve: cada instancia carga la base en memoria al arrancar y sube su copia
// COMPLETA al bucket. Con dos o más instancias (escalado, o el solape de un deploy) un juego
// subido en una no aparecía en las otras y, peor, la siguiente subida de otra instancia lo pisaba.
//
// Cómo funciona: cada registro (mapa, usuario, sesión, video, publicación) recibe una marca `_u`
// (última modificación, la pone el servidor) y los borrados dejan una "lápida" en DB.tomb.
// persist.js baja la base remota cada pocos segundos y antes de cada subida, y `merge()` combina
// las dos copias registro por registro (gana el más reciente; las lápidas evitan que un
// borrado "resucite"). Después avisa por Socket.IO a los clientes de ESTA instancia.
// ══════════════════════════════════════════════════════════════════
const crypto = require('crypto');

const KEYED = ['users', 'maps', 'sessions', 'apiKeys', 'accessories', 'datastores', 'wallets', 'shop', 'reports', 'cont', 'resetCodes', 'spaces'];   // datastores: un registro por juego (DataStore de los scripts)   // objeto { id: registro }
const LISTS = ['videos', 'posts'];             // arreglo de registros con `id`
const COLS = [...KEYED, ...LISTS];
const TOMB_KEEP_MS = 365 * 24 * 3600 * 1000;
const TOMB_WINS = ['maps', 'videos', 'posts'];   // el borrado gana incluso a ediciones posteriores (vistas, likes…) de otra instancia

module.exports = function createDbSync({ getDB, onRemoteChange }) {
  const cache = new Map();   // 'col:id' → { sig, u }
  const known = {};          // col → Set de ids vistos en la última pasada
  for (const c of COLS) known[c] = new Set();

  // `plays` (reproducciones) no cuenta como edición del juego: tiene su propia fusión (solo crece, se toma el máximo). Si contara, cada partida
  // jugada en una instancia con una copia VIEJA del juego le ponía un `_u` más nuevo que la edición real hecha en otra y la copia vieja ganaba.
  const sigOf = (rec, col) => { const { _u, ...rest } = rec; if (col === 'maps') delete rest.plays; return crypto.createHash('sha1').update(JSON.stringify(rest)).digest('hex'); };
  const isRec = r => r && typeof r === 'object' && !Array.isArray(r);
  const tombs = () => { const DB = getDB(); if (!DB.tomb || typeof DB.tomb !== 'object') DB.tomb = {}; for (const c of COLS) if (!DB.tomb[c] || typeof DB.tomb[c] !== 'object') DB.tomb[c] = {}; return DB.tomb; };
  function entries(DB, col) {
    if (KEYED.includes(col)) return Object.entries(DB[col] || {}).filter(([, r]) => isRec(r));
    return (Array.isArray(DB[col]) ? DB[col] : []).filter(r => isRec(r) && r.id != null).map(r => [String(r.id), r]);
  }
  function put(DB, col, id, rec) {
    if (KEYED.includes(col)) { DB[col] = DB[col] || {}; DB[col][id] = rec; return; }
    DB[col] = Array.isArray(DB[col]) ? DB[col] : [];
    const i = DB[col].findIndex(r => r && String(r.id) === id);
    if (i >= 0) DB[col][i] = rec; else DB[col].unshift(rec);
  }
  function drop(DB, col, id) {
    if (KEYED.includes(col)) { if (DB[col]) delete DB[col][id]; return; }
    DB[col] = (Array.isArray(DB[col]) ? DB[col] : []).filter(r => !(r && String(r.id) === id));
  }
  // Une dos listas de objetos con `id` (comentarios/respuestas) sin duplicar y por orden de fecha.
  function unionById(a, b) {
    const out = [], seen = new Set();
    for (const x of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
      const k = x && typeof x === 'object' && x.id != null ? String(x.id) : JSON.stringify(x);
      if (seen.has(k)) continue; seen.add(k); out.push(x);
    }
    const ts = x => Number(new Date(x && (x.created ?? x.t ?? x.time) || 0)) || 0;
    return out.sort((x, y) => ts(x) - ts(y));
  }
  function mergeAdditive(l, r) {
    const out = {};
    if (Array.isArray(l.comments) || Array.isArray(r.comments)) out.comments = unionById(l.comments, r.comments);
    if (Array.isArray(l.replies) || Array.isArray(r.replies)) out.replies = unionById(l.replies, r.replies);
    if (Array.isArray(l.viewedBy) || Array.isArray(r.viewedBy)) {
      // Vistas por usuario: se unen los usuarios y el total = vistas antiguas (sin usuario) + usuarios distintos.
      const lv = Array.isArray(l.viewedBy) ? l.viewedBy : [], rv = Array.isArray(r.viewedBy) ? r.viewedBy : [];
      out.viewedBy = [...new Set([...lv, ...rv])];
      const base = Math.max((Number(l.views) || 0) - lv.length, (Number(r.views) || 0) - rv.length, 0);
      out.views = base + out.viewedBy.length;
    } else if (l.views !== undefined || r.views !== undefined) out.views = Math.max(Number(l.views) || 0, Number(r.views) || 0);
    // Moderación de la imagen de un post: gana la decisión más nueva, aunque la otra copia tenga un like posterior.
    const m = (Number(r.modLevel?.at) || 0) > (Number(l.modLevel?.at) || 0) ? r : l;
    if (m.modLevel && m.media) { out.modLevel = m.modLevel; out.media = m.media; }
    return out;
  }
  function additiveDiffers(l, add) {
    return Object.keys(add).some(k => {
      if (k === 'modLevel') return (l.modLevel?.at || 0) !== add.modLevel.at;
      if (k === 'media') return !!l.media?.adult !== !!add.media.adult || !!l.media?.sensitive !== !!add.media.sensitive;
      return k === 'views' ? (Number(l.views) || 0) !== add.views : (Array.isArray(l[k]) ? l[k].length : 0) !== add[k].length;
    });
  }
  const remember = (col, id, rec) => { cache.set(col + ':' + id, { sig: sigOf(rec, col), u: Number(rec._u) || 0 }); known[col].add(id); };
  let needsPush = false;   // la copia local era más nueva que la remota: hay que volver a subirla aunque no haya cambiado

  // Primera lectura (al arrancar): no se estampa nada, solo se memoriza el estado actual.
  function init() {
    const DB = getDB(); tombs();
    for (const c of COLS) for (const [id, rec] of entries(DB, c)) remember(c, id, rec);
  }

  // Se llama antes de cada guardado y antes de cada fusión: estampa lo que cambió y deja lápidas.
  function reconcile() {
    const DB = getDB(), T = tombs(), now = Date.now();
    for (const col of COLS) {
      const seen = new Set();
      for (const [id, rec] of entries(DB, col)) {
        seen.add(id);
        const key = col + ':' + id, sig = sigOf(rec, col), c = cache.get(key);
        if (!c) { rec._u = now; cache.set(key, { sig, u: now }); delete T[col][id]; }          // registro nuevo
        else if (c.sig !== sig) { rec._u = now; cache.set(key, { sig, u: now }); }              // cambió
        else rec._u = c.u;                                                                       // `_u` lo decide solo el servidor
      }
      for (const id of known[col]) if (!seen.has(id)) { T[col][id] = now; cache.delete(col + ':' + id); }   // se borró
      known[col] = seen;
      for (const [id, ts] of Object.entries(T[col])) if (now - ts > TOMB_KEEP_MS) delete T[col][id];
    }
  }

  // DataStore: se fusiona clave por clave (gana la escritura o el borrado más nuevo), no el juego entero.
  function mergeStores(l, r, remoteNewer) {
    let changed = false, ahead = false;
    const ids = new Set();
    for (const rec of [l, r]) {
      for (const [name, st] of Object.entries(rec.stores || {})) for (const key of Object.keys(st)) ids.add(JSON.stringify([name, key]));
      for (const id of Object.keys(rec.at || {})) ids.add(id);
    }
    const has = (rec, n, k) => !!rec.stores?.[n] && Object.prototype.hasOwnProperty.call(rec.stores[n], k);
    for (const id of ids) {
      const [n, k] = JSON.parse(id), lt = l.at?.[id] || 0, rt = r.at?.[id] || 0, hl = has(l, n, k), hr = has(r, n, k);
      const same = hl === hr && (!hl || JSON.stringify(l.stores[n][k]) === JSON.stringify(r.stores[n][k]));
      const take = rt > lt || (rt === lt && hr && (!hl || remoteNewer));   // sin hora (datos viejos): se unen las claves
      if (!take) { if (!same) ahead = true; continue; }
      if (rt > lt) { (l.at || (l.at = {}))[id] = rt; changed = true; }
      if (same) continue;
      if (hr) { l.stores = l.stores || {}; (l.stores[n] || (l.stores[n] = {}))[k] = r.stores[n][k]; }
      else delete l.stores[n][k];
      changed = true;
    }
    if (ahead) needsPush = true;
    return changed;
  }

  // Combina la base remota en la local. Devuelve true si la local cambió.
  function merge(remote) {
    if (!isRec(remote)) return false;
    const DB = getDB(), T = tombs(); reconcile();
    const events = [];
    let changed = false;

    // 1) Lápidas: se unen (gana la más reciente).
    const RT = isRec(remote.tomb) ? remote.tomb : {};
    for (const col of COLS) for (const [id, ts] of Object.entries(isRec(RT[col]) ? RT[col] : {}))
      if (Number(ts) > (Number(T[col][id]) || 0)) T[col][id] = Number(ts);

    // 2) Registros, uno por uno.
    for (const col of COLS) {
      const local = new Map(entries(DB, col));
      for (const [id, r] of entries(remote, col)) {
        const l = local.get(id), t = Number(T[col][id]) || 0, ru = Number(r._u) || 0;
        if (t && (t >= ru || TOMB_WINS.includes(col))) {   // borrado: gana a cualquier edición de otra instancia (vistas, likes, comentarios…); recrear exige un id nuevo
          if (l && (Number(l._u) || 0) <= t) { drop(DB, col, id); cache.delete(col + ':' + id); known[col].delete(id); events.push([col, 'deleted', id, l]); changed = true; }
          continue;
        }
        if (!l) { put(DB, col, id, r); remember(col, id, r); delete T[col][id]; events.push([col, 'new', id, r]); changed = true; continue; }
        const lu = Number(l._u) || 0;
        if (col === 'datastores') { if (mergeStores(l, r, ru > lu)) changed = true; continue; }
        const plays = col === 'maps' ? Math.max(Number(l.plays) || 0, Number(r.plays) || 0) : 0;   // las reproducciones solo crecen
        // Comentarios, respuestas y vistas nunca se pierden: si dos instancias los cambiaron a la vez, se unen por id
        // (antes ganaba el registro entero más reciente y el comentario de la otra instancia desaparecía).
        const additive = (col === 'videos' || col === 'posts' || col === 'maps') ? mergeAdditive(l, r) : null;
        // Juegos: manda la REVISIÓN de contenido (`rev`, la sube el servidor en cada guardado), no el sello de tiempo `_u`. Lo social
        // (likes) sigue al sello más nuevo; reproducciones y comentarios se unen. Así una instancia con copia vieja no pisa una edición nueva.
        if (col === 'maps') {
          const rr = Number(r.rev) || 0, lr = Number(l.rev) || 0;
          if (rr !== lr) {
            if (rr > lr) {
              if (lu > ru) { r.likedBy = l.likedBy; r.likes = l.likes; r.dislikedBy = l.dislikedBy; r.dislikes = l.dislikes; }
              r.plays = plays; if (additive) Object.assign(r, additive);
              put(DB, col, id, r); remember(col, id, r); events.push([col, 'updated', id, r]); changed = true;
            } else {
              if (ru > lu) { l.likedBy = r.likedBy; l.likes = r.likes; l.dislikedBy = r.dislikedBy; l.dislikes = r.dislikes; }
              l.plays = plays; if (additive) Object.assign(l, additive);
              needsPush = true; changed = true;
            }
            continue;
          }
        }
        if (ru > lu) {
          if (col === 'maps') r.plays = plays;
          if (additive) Object.assign(r, additive);
          put(DB, col, id, r); remember(col, id, r); events.push([col, 'updated', id, r]); changed = true;
        } else if (col === 'maps' && plays > (Number(l.plays) || 0)) {
          if (additive && additiveDiffers(l, additive)) { Object.assign(l, additive); events.push([col, 'updated', id, l]); changed = true; }   // comentarios de otra instancia: se unen (reconcile los estampa)
          else { l.plays = plays; cache.set('maps:' + id, { sig: sigOf(l, 'maps'), u: lu }); changed = true; }   // sin cambiar `_u`
        } else if (additive && additiveDiffers(l, additive)) {
          Object.assign(l, additive); changed = true;   // `reconcile()` estampa el cambio y se propaga a las demás instancias
          events.push([col, 'updated', id, l]);
        }
      }
      // Registros locales que una lápida remota borró (la remota ya no los tiene).
      for (const [id, ts] of Object.entries(T[col])) {
        const l = KEYED.includes(col) ? DB[col]?.[id] : (DB[col] || []).find(x => x && String(x.id) === id);
        if (l && (Number(l._u) || 0) <= Number(ts)) {
          drop(DB, col, id); cache.delete(col + ':' + id); known[col].delete(id); events.push([col, 'deleted', id, l]); changed = true;
        }
      }
    }
    // Las publicaciones más nuevas van primero.
    if (events.some(e => e[0] === 'posts' && e[1] === 'new') && Array.isArray(DB.posts)) {
      const ts = p => Number(new Date(p.created ?? p.t ?? p.ts ?? p.time ?? 0)) || 0;
      DB.posts.sort((a, b) => ts(b) - ts(a));
    }

    // 3) Mensajes del chat: unión por id de mensaje.
    for (const [cid, msgs] of Object.entries(isRec(remote.convs) ? remote.convs : {})) {
      if (!Array.isArray(msgs)) continue;
      const mine = DB.convs[cid] = Array.isArray(DB.convs[cid]) ? DB.convs[cid] : [];
      const ids = new Set(mine.map(m => m && m.id)); let added = 0;
      for (const m of msgs) if (m && m.id && !ids.has(m.id)) { mine.push(m); ids.add(m.id); added++; }
      if (added) { mine.sort((a, b) => (a.t || 0) - (b.t || 0)); changed = true; events.push(['convs', 'updated', cid]); }
    }
    // 4) Suscripciones push: unión por endpoint.
    DB.push = DB.push || {};
    for (const [uid, subs] of Object.entries(isRec(remote.push) ? remote.push : {})) {
      if (!Array.isArray(subs)) continue;
      const mine = DB.push[uid] = Array.isArray(DB.push[uid]) ? DB.push[uid] : [];
      for (const s of subs) if (s && s.endpoint && !mine.some(x => x.endpoint === s.endpoint)) { mine.push(s); changed = true; }
    }
    // 5) Datos sueltos: se adoptan solo si faltan acá.
    for (const k of ['pushKeys', 'pushSubject', 'appData', 'appScores']) {
      if (remote[k] === undefined) continue;
      if ((k === 'appData' || k === 'appScores') && isRec(remote[k])) {   // jugador por jugador, no el juego entero
        for (const [mid, data] of Object.entries(remote[k])) {
          if (!DB.maps?.[mid] || !isRec(data)) continue;
          const all = DB[k] || (DB[k] = {}), mine = all[mid] || (all[mid] = {});
          if (k === 'appData') {
            for (const [uid, rec] of Object.entries(data)) if (!mine[uid] || (rec?.updated || 0) > (mine[uid].updated || 0)) { mine[uid] = rec; changed = true; }
            continue;
          }
          for (const [board, b] of Object.entries(data)) {   // ranking: queda el mejor puntaje de cada uno
            const m = mine[board] || (mine[board] = { mode: b.mode, entries: {} });
            for (const [uid, e] of Object.entries(b.entries || {})) {
              const cur = m.entries[uid];
              if (!cur || (m.mode === 'min' ? e.score < cur.score : e.score > cur.score)) { m.entries[uid] = e; changed = true; }
            }
          }
        }
        continue;
      }
      if (DB[k] === undefined) { DB[k] = remote[k]; changed = true; }
      else if (isRec(DB[k]) && isRec(remote[k]) && (k === 'appData' || k === 'appScores'))
        for (const [mid, v] of Object.entries(remote[k])) if (DB[k][mid] === undefined && DB.maps?.[mid]) { DB[k][mid] = v; changed = true; }
    }

    DB._v = Math.max(Number(DB._v) || 0, Number(remote._v) || 0);
    if (events.length && onRemoteChange) { try { onRemoteChange(events); } catch (e) { console.warn('[SYNC]', e.message); } }
    return changed;
  }

  // Deja la lápida en el acto (sin esperar al próximo guardado): así ninguna fusión ni re-subida puede resucitar el registro.
  function tombstone(col, id) {
    const T = tombs(); id = String(id);
    T[col][id] = Date.now(); cache.delete(col + ':' + id); known[col].delete(id);
  }
  const isDeleted = (col, id) => !!tombs()[col]?.[String(id)];

  const takeNeedsPush = () => { const v = needsPush; needsPush = false; return v; };
  return { init, reconcile, merge, tombstone, isDeleted, takeNeedsPush };
};

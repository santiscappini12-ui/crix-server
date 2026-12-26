'use strict';
// ══════════════════════════════════════════════════════════════════
// Persistencia externa de Crix.
//
// Render (plan gratis) borra el disco local en cada deploy/reinicio. Este módulo
// guarda una copia de la base de datos y de los medios (videos, texturas) en un
// bucket compatible con S3 (Supabase Storage, Cloudflare R2, Backblaze B2, etc.)
// y la restaura al arrancar. El disco local sigue siendo la fuente que usa el
// servidor; el bucket es el respaldo duradero.
//
// Variables de entorno:
//   CRIX_S3_BUCKET, CRIX_S3_ACCESS_KEY_ID, CRIX_S3_SECRET_ACCESS_KEY  (obligatorias)
//   CRIX_S3_ENDPOINT   Supabase: https://<project-ref>.storage.supabase.co/storage/v1/s3
//   CRIX_S3_REGION     Supabase: la región del proyecto, p. ej. us-east-1 (por defecto "us-east-1")
//   CRIX_S3_PREFIX     carpeta dentro del bucket (opcional)
//   CRIX_PERSIST_DIR   alternativa para pruebas: usa una carpeta local como "bucket"
//
// Segundo destino opcional (Storj, vía su gateway S3). Con los dos configurados, Supabase es el principal y Storj recibe lo que
// no entra (cuota llena, error, archivo demasiado grande); las lecturas buscan en ambos. La base (db/) se escribe en los dos.
//   CRIX_STORJ_BUCKET, CRIX_STORJ_ACCESS_KEY_ID, CRIX_STORJ_SECRET_ACCESS_KEY  (obligatorias)
//   CRIX_STORJ_ENDPOINT  por defecto https://gateway.storjshare.io
//   CRIX_STORJ_REGION    por defecto us-1
//   CRIX_STORJ_PREFIX    carpeta dentro del bucket (opcional)
//   CRIX_S3_QUOTA_MB     cuota del principal antes de desbordar a Storj (por defecto 900; 0 = sin tope, solo desborda por error)
//   CRIX_STORJ_QUOTA_MB  tamaño total de Storj, solo para la barra del panel de Admin (por defecto 25000 = prueba de 25 GB; 0 = sin tope)
//   CRIX_S3_LABEL        nombre del principal en el panel de Admin (por defecto "Supabase")
// Sin ninguna de ellas, todo funciona como antes (solo disco local).
// ══════════════════════════════════════════════════════════════════
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const { pipeline } = require('stream/promises');
const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip);

const env = process.env;
const DATA_FILE = path.resolve(env.CRIX_DATA_FILE || path.join(__dirname, 'crix_data.json'));
const DATA_BASE = path.join(path.dirname(DATA_FILE), path.basename(DATA_FILE, path.extname(DATA_FILE)));
const VIDEO_DIR = DATA_BASE + '_videos';
const TEX_DIR = DATA_BASE + '_textures';
const SOUND_DIR = DATA_BASE + '_sounds';
const RIG_DIR = DATA_BASE + '_rigs';   // modelos .glb con huesos (personajes) de cada juego
const FILES_DIR = DATA_BASE + '_files';   // adjuntos de los foros
const APP_DIR = DATA_BASE + '_apps';   // archivos de las apps «tipo repositorio» (index.html, css/, js/, img/…)
const ACC_DIR = DATA_BASE + '_accessories';   // modelos .glb importados en accesorios de avatar

const DB_KEY = 'db/crix_data.json.gz';
const BACKUP_PREFIX = 'db/backup-';
const BACKUPS_TO_KEEP = 7;
const DB_MIN_INTERVAL = Math.max(300, Number(env.CRIX_DB_UPLOAD_MS) || 800);   // ms mínimos entre subidas de la base (antes 3000)

const sleep = ms => new Promise(r => setTimeout(r, ms));
// Un bucket inexistente también responde 404, pero NO es "objeto no encontrado": si se confundiera, el servidor arrancaría con
// la base vacía creyendo que todavía no hay copia remota. Por eso NoSuchBucket se trata como error real.
const isNotFound = e => !!e && e.name !== 'NoSuchBucket' && e.Code !== 'NoSuchBucket' && (e.name === 'NoSuchKey' || e.name === 'NotFound' || e.Code === 'NoSuchKey' || e.code === 'ENOENT' || e.$metadata?.httpStatusCode === 404);
// Rechazo del almacenamiento: 403 (en Supabase casi siempre = clave/endpoint/región incorrectos o sin permiso sobre el bucket) o 429
// (demasiadas solicitudes). Las respuestas HEAD no traen cuerpo, así que el SDK las reporta como "UnknownError" con http 403/429: se
// tratan igual. Reintentar enseguida no arregla ninguno de los dos casos.
const isCapError = e => !!e && (e.$metadata?.httpStatusCode === 403 || e.$metadata?.httpStatusCode === 429 || /cap exceeded|Caps & Alerts|SlowDown|TooManyRequests|AccessDenied|SignatureDoesNotMatch|InvalidAccessKeyId/i.test(`${e.message || ''} ${e.name || ''} ${e.Code || ''}`));
let capUntil = 0;   // mientras dure, no se consulta el bucket (salvo subir cambios)
const CAP_PAUSE_MS = Math.max(60000, Number(env.CRIX_CAP_PAUSE_MS) || 30 * 60000);
function noteCap(e) {
  if (!isCapError(e)) return false;
  if (Date.now() > capUntil) console.warn(`[PERSIST] El bucket rechazó la consulta (http ${e.$metadata?.httpStatusCode ?? '?'}): límite de solicitudes o credenciales/permisos incorrectos. Revisá en Supabase: Storage → S3 Connection (endpoint, región y claves) y que el bucket exista. Se pausan las consultas ${CAP_PAUSE_MS / 60000} min.`);
  capUntil = Date.now() + CAP_PAUSE_MS;
  return true;
}
async function retry(fn, tries = 4, base = 800) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) { last = e; if (isCapError(e)) break; if (i < tries - 1) await sleep(base * 2 ** i); }
  }
  throw last;
}
async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const item = items[i++]; await fn(item); }
  }));
}

function s3Cfg(P, label) {   // lee CRIX_S3_* (principal) o CRIX_STORJ_* (segundo destino)
  const storj = P === 'CRIX_STORJ';
  return {
    label, bucket: env[P + '_BUCKET'], prefix: env[P + '_PREFIX'] || '',
    region: env[P + '_REGION'] || (storj ? 'us-1' : 'us-east-1'),
    endpoint: env[P + '_ENDPOINT'] || (storj ? 'https://gateway.storjshare.io' : undefined),
    forcePathStyle: env[P + '_FORCE_PATH_STYLE'] !== '0',
    accessKeyId: env[P + '_ACCESS_KEY_ID'], secretAccessKey: env[P + '_SECRET_ACCESS_KEY'],
  };
}

// ── Drivers: get → Buffer|null · getToFile → bool · put · del · list → [{key,size}] ──
function s3Driver(cfg = s3Cfg('CRIX_S3', 'S3')) {
  const S3 = require('@aws-sdk/client-s3');
  const bucket = cfg.bucket;
  const prefix = (cfg.prefix || '').replace(/^\/+|\/+$/g, '');
  const K = key => prefix ? `${prefix}/${key}` : key;
  const unK = key => prefix ? key.slice(prefix.length + 1) : key;
  const client = new S3.S3Client({
    region: cfg.region,   // Supabase firma con la región del proyecto; 'auto' solo sirve en R2
    endpoint: cfg.endpoint || undefined,
    forcePathStyle: cfg.forcePathStyle,   // Supabase Storage requiere path-style
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    // Evita checksums extra que algunos servicios compatibles con S3 no aceptan.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  return {
    name: `${cfg.label} (${bucket}${prefix ? '/' + prefix : ''})`,
    async get(key) {
      try { const r = await client.send(new S3.GetObjectCommand({ Bucket: bucket, Key: K(key) })); return Buffer.from(await r.Body.transformToByteArray()); }
      catch (e) { if (isNotFound(e)) return null; throw e; }
    },
    async getToFile(key, dest) {
      let r;
      try { r = await client.send(new S3.GetObjectCommand({ Bucket: bucket, Key: K(key) })); }
      catch (e) { if (isNotFound(e)) return false; throw e; }
      await pipeline(r.Body, fs.createWriteStream(dest));
      return true;
    },
    async put(key, body, contentType) {
      const r = await client.send(new S3.PutObjectCommand({ Bucket: bucket, Key: K(key), Body: body, ContentLength: body.length, ContentType: contentType || 'application/octet-stream' }));
      return r.ETag || null;
    },
    // Metadatos del objeto ({etag, mtime, size}; null si no existe): sirve para saber si otra instancia lo cambió.
    async head(key) {
      const meta = o => ({ etag: o.ETag || null, mtime: o.LastModified ? +new Date(o.LastModified) : 0, size: o.ContentLength ?? o.Size ?? 0 });
      try { return meta(await client.send(new S3.HeadObjectCommand({ Bucket: bucket, Key: K(key) }))); }
      catch (e) {
        if (isNotFound(e)) return null;
        if (isCapError(e)) throw e;   // el listado también fallaría (y gastaría otra transacción)
        // Algunos proveedores/proxies responden a HEAD con un error sin cuerpo (el SDK lo llama "UnknownError"): se consulta el
        // mismo dato por listado, que sí funciona. Sin esto la base remota nunca se comparaba ni se fusionaba entre instancias.
        const r = await client.send(new S3.ListObjectsV2Command({ Bucket: bucket, Prefix: K(key), MaxKeys: 5 }));
        const hit = (r.Contents || []).find(o => o.Key === K(key));
        return hit ? meta(hit) : null;
      }
    },
    async etag(key) { const h = await this.head(key); return h ? h.etag : null; },
    // Sube desde el disco como stream (sin cargar el archivo entero en memoria: sirve para videos/audios enormes).
    async putStream(key, file, contentType) {
      const size = (await fsp.stat(file)).size;
      await client.send(new S3.PutObjectCommand({ Bucket: bucket, Key: K(key), Body: fs.createReadStream(file), ContentLength: size, ContentType: contentType || 'application/octet-stream' }));
    },
    async del(key) { await client.send(new S3.DeleteObjectCommand({ Bucket: bucket, Key: K(key) })); },
    async list(pfx) {
      const out = []; let token;
      do {
        const r = await client.send(new S3.ListObjectsV2Command({ Bucket: bucket, Prefix: K(pfx), ContinuationToken: token }));
        for (const o of r.Contents || []) out.push({ key: unK(o.Key), size: o.Size, mtime: o.LastModified ? +new Date(o.LastModified) : 0 });
        token = r.IsTruncated ? r.NextContinuationToken : undefined;
      } while (token);
      return out;
    },
  };
}

function dirDriver(root) {   // pruebas locales: una carpeta hace de bucket
  const P = key => {
    const p = path.resolve(root, key);
    if (p !== root && !p.startsWith(root + path.sep)) throw new Error('Clave inválida');
    return p;
  };
  const walk = dir => fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]) : [];
  return {
    name: `carpeta ${root}`,
    async get(key) { try { return await fsp.readFile(P(key)); } catch (e) { if (isNotFound(e)) return null; throw e; } },
    async getToFile(key, dest) { try { await fsp.copyFile(P(key), dest); return true; } catch (e) { if (isNotFound(e)) return false; throw e; } },
    async put(key, body) { await fsp.mkdir(path.dirname(P(key)), { recursive: true }); await fsp.writeFile(P(key), body); return require('crypto').createHash('md5').update(body).digest('hex'); },
    async head(key) { try { const b = await fsp.readFile(P(key)); return { etag: require('crypto').createHash('md5').update(b).digest('hex'), mtime: (await fsp.stat(P(key))).mtimeMs, size: b.length }; } catch (e) { if (isNotFound(e)) return null; throw e; } },
    async etag(key) { const h = await this.head(key); return h ? h.etag : null; },
    async putStream(key, file) { await fsp.mkdir(path.dirname(P(key)), { recursive: true }); await fsp.copyFile(file, P(key)); },
    async del(key) { await fsp.rm(P(key), { force: true }); },
    async list(pfx) {
      return walk(root).map(f => path.relative(root, f).split(path.sep).join('/')).filter(k => k.startsWith(pfx)).map(k => { const st = fs.statSync(path.join(root, k)); return { key: k, size: st.size, mtime: st.mtimeMs }; });
    },
  };
}

// ── Varios destinos: el primero es el principal (con cuota), los demás reciben el desborde ──
// · Archivos (videos, texturas, sonidos…): viven en UN destino. Se elige el principal mientras haya cuota; si está lleno, si falla o si
//   el archivo supera su límite por archivo (413), se guarda en el siguiente. Al leer se busca en todos.
// · La base (db/ y sus respaldos) es chica y crítica: se escribe en todos y al leer gana la copia más nueva.
const MIRROR_PREFIXES = ['db/'];
const isMirrored = key => MIRROR_PREFIXES.some(p => key.startsWith(p));
const isSizeErr = e => !!e && (e.$metadata?.httpStatusCode === 413 || /EntityTooLarge|too large|exceeded the maximum/i.test(`${e.name || ''} ${e.Code || ''} ${e.message || ''}`));
const normTag = t => String(t || '').replace(/"/g, '');
const BACKEND_PAUSE_MS = Math.max(10000, Number(env.CRIX_BACKEND_PAUSE_MS) || 5 * 60000);   // un destino que rechazó (403/429) no recibe escrituras durante este tiempo
const INDEX_REFRESH_MS = Math.max(60000, Number(env.CRIX_QUOTA_REFRESH_MS) || 10 * 60000);

function multiDriver(backends, quotaBytes) {
  const n = backends.length;
  const used = backends.map(() => 0);          // bytes guardados en cada destino (se corrige al releer el listado)
  const badUntil = backends.map(() => 0);
  const where = new Map();                     // clave → { i, size } (solo archivos, no la base)
  const warnAt = backends.map(() => 0);
  let indexP = null, timer = null;
  const warn = (i, msg) => { if (Date.now() - warnAt[i] > 60000) { warnAt[i] = Date.now(); console.warn(`[PERSIST] ${backends[i].id}: ${msg}`); } };
  const markBad = (i, e) => { if (isCapError(e)) { badUntil[i] = Date.now() + BACKEND_PAUSE_MS; warn(i, `rechazó la operación (http ${e.$metadata?.httpStatusCode ?? '?'}); se usan los otros destinos ${BACKEND_PAUSE_MS / 60000} min`); } };
  const mb = b => (b / 1048576).toFixed(1) + ' MB';
  const tag = (i, e) => { if (e && typeof e === 'object' && !e._tagged) { try { e.message = `${backends[i].id}: ${e.message}`; e._tagged = true; } catch {} } return e; };   // el error dice de qué destino viene

  // Lee los listados completos: calcula el espacio usado y dónde vive cada archivo. Nunca lanza.
  async function loadIndex() {
    const next = new Map(), sums = backends.map(() => 0), failed = backends.map(() => false);
    await Promise.all(backends.map(async (b, i) => {
      try {
        for (const o of await retry(() => b.drv.list(''), 2, 800)) {
          sums[i] += o.size || 0;
          if (isMirrored(o.key)) continue;
          const cur = next.get(o.key);   // si una copia quedó duplicada (borrado fallido) gana la más nueva
          if (!cur || (o.mtime || 0) > cur.mtime) next.set(o.key, { i, size: o.size || 0, mtime: o.mtime || 0 });
        }
      } catch (e) { failed[i] = true; markBad(i, e); warn(i, `no se pudo leer el listado (${e.message})`); }
    }));
    for (const [k, v] of where) if (failed[v.i] && !next.has(k)) next.set(k, v);   // lo que ya se sabía de un destino caído se conserva
    where.clear(); for (const [k, v] of next) where.set(k, { i: v.i, size: v.size });
    sums.forEach((s, i) => { if (!failed[i]) used[i] = s; });
    console.log(`[PERSIST] Uso: ${backends.map((b, i) => `${b.id} ${mb(used[i])}${i === 0 && quotaBytes ? ' / ' + mb(quotaBytes) : ''}${failed[i] ? ' (sin datos)' : ''}`).join(' · ')}`);
  }
  function idx() {
    if (!indexP) { indexP = loadIndex(); timer = setInterval(() => { indexP = loadIndex(); }, INDEX_REFRESH_MS); timer.unref(); }
    return indexP;
  }
  function account(key, i, size) {
    const prev = where.get(key);
    if (prev) used[prev.i] = Math.max(0, used[prev.i] - prev.size);
    used[i] += size; where.set(key, { i, size });
    if (prev && prev.i !== i) backends[prev.i].drv.del(key).catch(e => warn(prev.i, `copia vieja de ${key} sin borrar (${e.message})`));   // que no queden dos copias
  }
  // Orden en que se prueban los destinos para guardar un archivo de `size` bytes.
  function order(key, size) {
    const now = Date.now(), prev = where.get(key);
    const live = backends.map((_, i) => i).filter(i => now >= badUntil[i]);
    const fits = i => i > 0 || !quotaBytes || used[i] - (prev && prev.i === i ? prev.size : 0) + size <= quotaBytes;
    let o = live.filter(fits);
    if (!o.length) o = live.length ? live : backends.map((_, i) => i);
    if (prev && o.includes(prev.i)) o = [prev.i, ...o.filter(i => i !== prev.i)];   // al reemplazar un archivo se queda donde estaba
    return o;
  }
  async function writeFile(key, size, doPut) {
    await idx();
    let last;
    const o = order(key, size);
    for (let k = 0; k < o.length; k++) {
      const i = o[k];
      try { const r = await doPut(backends[i].drv); account(key, i, size); return r; }
      catch (e) {
        last = e; markBad(i, e);
        if (k < o.length - 1) console.warn(`[PERSIST] ${backends[i].id}: no se pudo guardar ${key} (${e.message}); se prueba en ${backends[o[k + 1]].id}`);
      }
    }
    throw last;
  }
  async function writeMirrored(key, doPut) {
    const now = Date.now();
    let targets = backends.map((_, i) => i).filter(i => now >= badUntil[i]);
    if (!targets.length) targets = backends.map((_, i) => i);
    const res = await Promise.allSettled(targets.map(i => doPut(backends[i].drv)));
    res.forEach((r, k) => { if (r.status === 'rejected') { markBad(targets[k], r.reason); warn(targets[k], `no se pudo guardar ${key} (${r.reason?.message})`); } });
    const ok = res.find(r => r.status === 'fulfilled');
    if (!ok) throw res[0].reason;
    return ok.value;
  }
  // Copia más nueva de una clave de la base entre todos los destinos.
  async function newest(key) {
    const rs = await Promise.all(backends.map(async (b, i) => { try { return { i, h: await b.drv.head(key) }; } catch (e) { return { i, err: tag(i, e) }; } }));
    const have = rs.filter(r => r.h);
    if (!have.length) { const bad = rs.find(r => r.err); if (bad) throw bad.err; return null; }   // si un destino no respondió no se puede afirmar que no exista
    have.sort((a, b) => (normTag(a.h.etag) === normTag(b.h.etag) ? 0 : (b.h.mtime || 0) - (a.h.mtime || 0)) || a.i - b.i);
    return { best: have[0], all: have };
  }
  const readOrder = key => { const p = where.get(key); return p ? [p.i, ...backends.map((_, i) => i).filter(i => i !== p.i)] : backends.map((_, i) => i); };
  async function readAny(key, fn) {   // prueba en cada destino hasta encontrarlo; un error solo cuenta si nadie lo tiene
    idx().catch(() => {});
    let err;
    for (const i of readOrder(key)) {
      try { const r = await fn(backends[i].drv); if (r) return r; } catch (e) { err = err || tag(i, e); }
    }
    if (err) throw err;
    return null;
  }

  return {
    name: backends.map(b => b.drv.name).join(' + '),
    async get(key) {
      if (!isMirrored(key)) return readAny(key, d => d.get(key));
      const r = await newest(key); if (!r) return null;
      for (const c of r.all) { try { const buf = await backends[c.i].drv.get(key); if (buf) return buf; } catch (e) { if (c === r.all[r.all.length - 1]) throw e; } }
      return null;
    },
    getToFile: (key, dest) => readAny(key, d => d.getToFile(key, dest)).then(Boolean),
    async put(key, body, contentType) {
      const doPut = d => d.put(key, body, contentType);
      return isMirrored(key) ? writeMirrored(key, doPut) : writeFile(key, body.length, doPut);
    },
    async putStream(key, file, contentType) {
      const doPut = d => d.putStream ? d.putStream(key, file, contentType) : fsp.readFile(file).then(b => d.put(key, b, contentType));
      if (isMirrored(key)) return writeMirrored(key, doPut);
      return writeFile(key, (await fsp.stat(file)).size, doPut);
    },
    async head(key) { const r = await newest(key); return r ? r.best.h : null; },
    async etag(key) { const r = await newest(key); return r ? r.best.h.etag : null; },
    async del(key) {
      const res = await Promise.allSettled(backends.map(b => b.drv.del(key)));
      const p = where.get(key); if (p) { used[p.i] = Math.max(0, used[p.i] - p.size); where.delete(key); }
      const bad = res.findIndex(r => r.status === 'rejected'); if (bad >= 0) throw tag(bad, res[bad].reason);
    },
    async list(pfx) {
      idx().catch(() => {});
      const res = await Promise.allSettled(backends.map(b => b.drv.list(pfx)));
      const out = new Map();
      for (const r of res) if (r.status === 'fulfilled') for (const o of r.value) { const c = out.get(o.key); if (!c || (o.mtime || 0) > (c.mtime || 0)) out.set(o.key, o); }
      const bad = res.findIndex(r => r.status === 'rejected');
      if (bad >= 0 && !out.size) throw tag(bad, res[bad].reason);   // con listado parcial solo se acepta si encontró algo
      return [...out.values()];
    },
  };
}

let driver = null;
const quotaOf = (name, def) => { const v = env[name]; const n = v === undefined || v === '' ? def : Number(v); return n > 0 ? n * 1048576 : 0; };
const backendList = [];   // destinos conectados: { id, drv, quota } (el panel de Admin muestra su uso)
{
  if (env.CRIX_S3_BUCKET) {
    if (env.CRIX_S3_ACCESS_KEY_ID && env.CRIX_S3_SECRET_ACCESS_KEY) { const id = env.CRIX_S3_LABEL || 'Supabase'; backendList.push({ id, drv: s3Driver(s3Cfg('CRIX_S3', id)), quota: quotaOf('CRIX_S3_QUOTA_MB', 900) }); }
    else console.warn('[PERSIST] Falta CRIX_S3_ACCESS_KEY_ID o CRIX_S3_SECRET_ACCESS_KEY: el almacenamiento externo queda desactivado');
  }
  if (env.CRIX_STORJ_BUCKET) {
    if (env.CRIX_STORJ_ACCESS_KEY_ID && env.CRIX_STORJ_SECRET_ACCESS_KEY) backendList.push({ id: 'Storj', drv: s3Driver(s3Cfg('CRIX_STORJ', 'Storj')), quota: quotaOf('CRIX_STORJ_QUOTA_MB', 25000) });
    else console.warn('[PERSIST] Falta CRIX_STORJ_ACCESS_KEY_ID o CRIX_STORJ_SECRET_ACCESS_KEY: Storj queda desactivado');
  }
  if (!backendList.length && env.CRIX_PERSIST_DIR) {   // pruebas: carpetas locales (CRIX_PERSIST_DIR_2 hace de segundo destino)
    backendList.push({ id: 'Carpeta 1', drv: dirDriver(path.resolve(env.CRIX_PERSIST_DIR)), quota: quotaOf('CRIX_S3_QUOTA_MB', 900) });
    if (env.CRIX_PERSIST_DIR_2) backendList.push({ id: 'Carpeta 2', drv: dirDriver(path.resolve(env.CRIX_PERSIST_DIR_2)), quota: quotaOf('CRIX_STORJ_QUOTA_MB', 25000) });
  }
  if (backendList.length === 1) driver = backendList[0].drv;
  else if (backendList.length > 1) driver = multiDriver(backendList, backendList[0].quota);
}

// Diagnóstico: prueba CADA destino por separado y explica en español qué variable está mal (se muestra en la pantalla de arranque).
async function diagnose() {
  const lines = [];
  const prefixOf = id => (id === 'Storj' ? 'CRIX_STORJ' : 'CRIX_S3');
  for (const b of backendList) {
    const P = prefixOf(b.id), v = n => env[`${P}_${n}`];
    const problems = [];
    for (const n of ['BUCKET', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY', 'ENDPOINT', 'REGION']) {
      const x = v(n);
      if (x === undefined || x === '') continue;
      if (x !== x.trim()) problems.push(`${P}_${n} tiene un espacio o salto de línea al principio o al final`);
      if (/^["'“”‘’]|["'“”‘’]$/.test(x.trim())) problems.push(`${P}_${n} tiene comillas`);
      if (/[^\x21-\x7e]/.test(x.trim())) problems.push(`${P}_${n} tiene un carácter raro (acento, guion largo o similar)`);
    }
    const ep = v('ENDPOINT') || (P === 'CRIX_STORJ' ? 'https://gateway.storjshare.io' : '(por defecto de AWS)');
    if (P === 'CRIX_STORJ' && /storj\.io\/?$/.test(ep) && !/storjshare/.test(ep)) problems.push(`${P}_ENDPOINT es la página web de Storj; tiene que ser https://gateway.storjshare.io`);
    if (/\/$/.test(ep)) problems.push(`${P}_ENDPOINT termina en "/": sacala`);
    if (P === 'CRIX_STORJ' && v('BUCKET') && /[A-Z_ ]|^.{0,2}$/.test(v('BUCKET'))) problems.push(`${P}_BUCKET ("${v('BUCKET')}") no es un nombre válido: minúsculas, números y guiones, de 3 a 63 caracteres`);
    let status;
    try { await b.drv.head('db/crix_data.json.gz'); status = 'OK: conecta bien'; }
    catch (e) {
      const m = `${e.name || ''} ${e.Code || ''} ${e.message || ''}`;
      if (/SignatureDoesNotMatch|signature we calculated/i.test(m)) status = `ERROR: el Secret Key no corresponde a ese Access Key (o el endpoint/región es otro). Revisá ${P}_SECRET_ACCESS_KEY, ${P}_ACCESS_KEY_ID y ${P}_ENDPOINT`;
      else if (/InvalidAccessKeyId|access key.*(not|does)/i.test(m)) status = `ERROR: ese Access Key ID no existe en ese servicio. Revisá ${P}_ACCESS_KEY_ID y ${P}_ENDPOINT`;
      else if (/InvalidBucketName|bucket is not valid/i.test(m)) status = `ERROR: el nombre del bucket no es válido. Revisá ${P}_BUCKET`;
      else if (/NoSuchBucket/i.test(m)) status = `ERROR: el bucket "${v('BUCKET')}" no existe en ese servicio. Revisá ${P}_BUCKET`;
      else if (/AccessDenied|403/i.test(m)) status = `ERROR: acceso denegado: la credencial no tiene permiso sobre el bucket "${v('BUCKET')}" (creala con permisos completos y "All buckets")`;
      else status = `ERROR: ${String(e.message || e).slice(0, 200)}`;
    }
    lines.push(`${b.id}: ${status}\n  bucket="${v('BUCKET')}" endpoint=${ep} región=${v('REGION') || '(por defecto)'} accessKey=${(v('ACCESS_KEY_ID') || '').trim().slice(0, 4)}… (${(v('ACCESS_KEY_ID') || '').length} caracteres) secret=${(v('SECRET_ACCESS_KEY') || '').length} caracteres`);
    for (const pr of problems) lines.push(`  ⚠ ${pr}`);
  }
  return lines.join('\n');
}

// Uso de cada destino conectado, para la barra del panel de Admin (se cachea 30 s: listar el bucket cuesta una consulta por cada 1000 objetos).
let usageCache = null, usageAt = 0, usageP = null;
function usage() {
  if (!backendList.length) return Promise.resolve([]);
  if (usageCache && Date.now() - usageAt < 30000) return Promise.resolve(usageCache);
  if (usageP) return usageP;
  usageP = Promise.all(backendList.map(async b => {
    try { const objs = await b.drv.list(''); return { id: b.id, ok: true, usedBytes: objs.reduce((n, o) => n + (o.size || 0), 0), files: objs.length, quotaBytes: b.quota || null }; }
    catch (e) { return { id: b.id, ok: false, err: String(e.message || e).slice(0, 160), usedBytes: 0, files: 0, quotaBytes: b.quota || null }; }
  })).then(r => { usageCache = r; usageAt = Date.now(); return r; }).finally(() => { usageP = null; });
  return usageP;
}

let restored = false;
const inflight = new Set();          // subidas/borrados de archivos en curso
const retryQueue = new Map();        // key → ruta local, subidas que fallaron
const downloads = new Map();         // ruta local → promesa de descarga
function track(p) { inflight.add(p); p.finally(() => inflight.delete(p)); return p; }

// ── Medios ──
function putFile(key, localPath) {
  if (!driver) return Promise.resolve(true);
  return track((async () => {
    try { await retry(async () => driver.putStream ? driver.putStream(key, localPath) : driver.put(key, await fsp.readFile(localPath)), 3, 1000); retryQueue.delete(key); return true; }
    catch (e) {
      // 413 / EntityTooLarge: el archivo supera el límite por archivo de Supabase; reintentar cada minuto no lo arregla.
      if (e.$metadata?.httpStatusCode === 413 || /EntityTooLarge|too large|exceeded the maximum/i.test(`${e.name || ''} ${e.Code || ''} ${e.message || ''}`)) {
        console.error(`[PERSIST] ${key} supera el límite de tamaño por archivo del bucket (Supabase: Storage → Settings → Global file size limit). Queda solo en el disco local; no se reintenta.`);
        retryQueue.delete(key); return false;
      }
      console.error(`[PERSIST] No se pudo subir ${key}: ${e.message} (se reintentará)`); retryQueue.set(key, localPath); return false;
    }
  })());
}
function delKey(key) {
  if (!driver) return Promise.resolve();
  retryQueue.delete(key);
  return track((async () => { try { await retry(() => driver.del(key), 3, 800); } catch (e) { console.warn(`[PERSIST] No se pudo borrar ${key}: ${e.message}`); } })());
}
function delPrefix(prefix) {
  if (!driver) return Promise.resolve();
  return track((async () => {
    try { for (const o of await retry(() => driver.list(prefix), 3, 800)) { retryQueue.delete(o.key); await retry(() => driver.del(o.key), 3, 800); } }
    catch (e) { console.warn(`[PERSIST] No se pudo borrar ${prefix}*: ${e.message}`); }
  })());
}
async function fetchSound(mapId, sid) {   // igual que fetchTexture, para audios
  if (!driver) return null;
  try {
    const found = await retry(() => driver.list(`sounds/${mapId}/${sid}.`), 3, 800);
    if (!found.length) return null;
    const dest = path.resolve(SOUND_DIR, found[0].key.slice('sounds/'.length));
    if (!dest.startsWith(SOUND_DIR + path.sep)) return null;
    return (await ensureLocal(found[0].key, dest)) ? dest : null;
  } catch (e) { console.warn(`[PERSIST] No se pudo buscar el sonido ${sid}: ${e.message}`); return null; }
}
async function fetchRig(mapId, rid) {   // baja del bucket un modelo con huesos si no está en el disco
  if (!driver) return null;
  try {
    const dest = path.resolve(RIG_DIR, mapId, rid + '.glb');
    if (!dest.startsWith(RIG_DIR + path.sep)) return null;
    return (await ensureLocal(`rigs/${mapId}/${rid}.glb`, dest)) ? dest : null;
  } catch (e) { console.warn(`[PERSIST] No se pudo buscar el modelo ${rid}: ${e.message}`); return null; }
}
async function fetchAccModel(id) {   // baja del bucket el modelo de un accesorio si no está en el disco
  if (!driver) return null;
  try {
    const dest = path.resolve(ACC_DIR, id + '.glb');
    if (!dest.startsWith(ACC_DIR + path.sep)) return null;
    return (await ensureLocal('accessories/' + id + '.glb', dest)) ? dest : null;
  } catch (e) { console.warn(`[PERSIST] No se pudo buscar el accesorio ${id}: ${e.message}`); return null; }
}
async function fetchTexture(mapId, tid) {   // baja una textura del bucket si no está en el disco (la extensión se descubre listando)
  if (!driver) return null;
  try {
    const found = await retry(() => driver.list(`textures/${mapId}/${tid}.`), 3, 800);
    if (!found.length) return null;
    const dest = path.resolve(TEX_DIR, found[0].key.slice('textures/'.length));
    if (!dest.startsWith(TEX_DIR + path.sep)) return null;
    return (await ensureLocal(found[0].key, dest)) ? dest : null;
  } catch (e) { console.warn(`[PERSIST] No se pudo buscar la textura ${tid}: ${e.message}`); return null; }
}
function ensureLocal(key, localPath) {   // descarga bajo demanda si el archivo no está en el disco
  if (fs.existsSync(localPath)) return Promise.resolve(true);
  if (!driver) return Promise.resolve(false);
  if (downloads.has(localPath)) return downloads.get(localPath);
  const tmp = `${localPath}.${process.pid}.part`;
  const p = (async () => {
    try {
      await fsp.mkdir(path.dirname(localPath), { recursive: true });
      const ok = await retry(() => driver.getToFile(key, tmp), 3, 800);
      if (!ok) { await fsp.rm(tmp, { force: true }); return false; }
      await fsp.rename(tmp, localPath);
      return true;
    } catch (e) {
      console.warn(`[PERSIST] No se pudo descargar ${key}: ${e.message}`);
      await fsp.rm(tmp, { force: true }).catch(() => {});
      return false;
    } finally { downloads.delete(localPath); }
  })();
  downloads.set(localPath, p);
  return p;
}

// ── Base de datos ──
// La versión va al principio del archivo: se lee sin convertir toda la base en objetos (al arrancar duplicaba la memoria).
const dbVersion = json => { const m = /^\{"_v":(\d+)[,}]/.exec(json); return m ? Number(m[1]) : Number(JSON.parse(json)._v) || 0; };
let pendingDb = null, dbUploading = false, dbTimer = null, lastDbUpload = 0, dbFailures = 0;
// ── Varias instancias: la base remota se baja y se fusiona (ver db-sync.js) ──
let syncApi = null, lastEtag = null, pulling = null, syncWarnAt = 0, pullFailed = false;
function setSync(api) { syncApi = api; }
// Baja la base remota si otra instancia la cambió y la fusiona con la local. true = la local cambió.
function pullRemote() {
  if (!driver || !restored || !syncApi) return Promise.resolve(false);
  if (Date.now() < capUntil) return Promise.resolve(false);
  if (pulling) return pulling;
  pulling = (async () => {
    let stage = 'etag';
    try {
      const tag = await driver.etag(DB_KEY);
      if (!tag || tag === lastEtag) { pullFailed = false; return false; }
      stage = 'get';
      const gz = await driver.get(DB_KEY);
      if (!gz) { pullFailed = false; return false; }
      stage = 'merge';
      const remote = JSON.parse((await gunzip(gz)).toString('utf8'));
      lastEtag = tag;   // si mientras tanto alguien subió otra versión, el próximo sondeo la ve igual
      const changed = !!syncApi.merge(remote);
      pullFailed = false;
      return changed;
    } catch (e) { e.stage = stage; throw e; }
  })().catch(e => {
    pullFailed = true;
    if (noteCap(e)) return false;
    if (Date.now() - syncWarnAt > 60000) { syncWarnAt = Date.now(); console.warn(`[PERSIST] No se pudo sincronizar con el bucket (${e.stage}): ${e.name || ''} ${e.message} http=${e.$metadata?.httpStatusCode ?? '?'} code=${e.Code || e.code || '-'}`); }
    return false;
  }).finally(() => { pulling = null; });
  return pulling;
}
// Antes de responder una lectura (catálogo, videos, foros, usuarios): si pasaron más de `maxAge` ms desde la
// última consulta, mira si otra instancia subió algo nuevo. Nunca bloquea más de `cap` ms.
let lastFreshPull = 0;
// Se impone un piso al intervalo para no saturar el límite de solicitudes del proyecto. Con una sola instancia
// no hace falta sincronizar nunca (CRIX_SYNC_MS=0 apaga todo el sondeo).
const FRESH_MIN_MS = Math.max(5000, Number(env.CRIX_FRESH_MS) || 120000);
const MISS_MIN_MS = 10000;   // cuando falta un juego/video concreto (maxAge 0)
const SYNC_OFF = env.CRIX_SYNC_MS === '0';
function pullFresh(maxAge = 2000, cap = 2500) {
  if (!driver || !restored || !syncApi || SYNC_OFF) return Promise.resolve(false);
  maxAge = maxAge === 0 ? MISS_MIN_MS : Math.max(maxAge, FRESH_MIN_MS);
  if (!pulling && Date.now() - lastFreshPull < maxAge) return Promise.resolve(false);
  if (!pulling) lastFreshPull = Date.now();
  return Promise.race([pullRemote(), sleep(cap).then(() => false)]);
}
function startSync() {
  if (!driver || !syncApi) return;
  if (SYNC_OFF) { console.log('[PERSIST] Sincronización entre instancias desactivada (CRIX_SYNC_MS=0)'); return; }
  // Por defecto cada 5 min (Supabase no cobra por solicitud, pero cada sondeo es una llamada HEAD al bucket).
  const every = Math.max(30000, Number(env.CRIX_SYNC_MS) || 300000);
  setInterval(() => { pullRemote(); }, every).unref();
  console.log(`[PERSIST] Sincronización entre instancias activa (cada ${every / 1000} s)`);
}
function saveDb(json) {
  if (!driver || !restored) return;
  pendingDb = json; kickDb();
}
function kickDb() {
  if (dbUploading || dbTimer || pendingDb === null) return;
  const wait = Math.max(0, DB_MIN_INTERVAL - (Date.now() - lastDbUpload)) + (dbFailures ? Math.min(60000, 2000 * 2 ** dbFailures) : 0);
  dbTimer = setTimeout(uploadDb, wait);
}
async function uploadDb() {
  dbTimer = null;
  if (pendingDb === null || dbUploading) return;
  let json = pendingDb; pendingDb = null; dbUploading = true;
  try {
    // Antes de subir, traer lo que otras instancias hayan guardado: así no se pisa su trabajo.
    // Si hubo cambios, la fusión ya generó una base nueva en `pendingDb` (vía saveDb).
    if (syncApi && env.CRIX_SYNC_MS !== '0') {   // con una sola instancia no hay nada ajeno que traer ni fusionar
      if (await pullRemote() && pendingDb !== null) { json = pendingDb; pendingDb = null; }
      // Si no se pudo mirar la base remota, subir la local la podría pisar con una más chica (así se perdían juegos): se reintenta luego.
      if (pullFailed) throw new Error('no se pudo comprobar la base remota antes de subir; no se sube para no pisarla');
    }
    const gz = await gzip(Buffer.from(json, 'utf8'));
    lastEtag = await driver.put(DB_KEY, gz, 'application/gzip') || lastEtag;
    lastDbUpload = Date.now(); dbFailures = 0;
    await dailyBackup(gz).catch(e => console.warn('[PERSIST] Respaldo diario falló:', e.message));
  } catch (e) {
    noteCap(e);
    dbFailures++; if (pendingDb === null) pendingDb = json;
    console.error(`[PERSIST] No se pudo subir la base (intento ${dbFailures}): ${e.message}`);
  } finally { dbUploading = false; kickDb(); }
}
let lastBackupDay = '';
async function dailyBackup(gz) {   // un respaldo por día (el primero del día), se conservan los últimos 7
  const day = new Date().toISOString().slice(0, 10);
  if (day === lastBackupDay || Date.now() < capUntil) return;   // sin esto se listaba el bucket en cada subida de la base
  const today = `${BACKUP_PREFIX}${day}.json.gz`;
  const existing = (await driver.list(BACKUP_PREFIX)).map(o => o.key).sort();
  if (!existing.includes(today)) { await driver.put(today, gz, 'application/gzip'); existing.push(today); existing.sort(); }
  for (const key of existing.slice(0, Math.max(0, existing.length - BACKUPS_TO_KEEP))) await driver.del(key);
  lastBackupDay = day;
}

// ── Espera a que todo lo pendiente llegue al bucket (se usa al apagar) ──
async function flush(timeoutMs = 25000) {
  if (!driver) return true;
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (dbTimer) { clearTimeout(dbTimer); dbTimer = null; }
    if (pendingDb !== null && !dbUploading) await uploadDb();
    if (pendingDb === null && !dbUploading && inflight.size === 0) return true;
    await sleep(100);
  }
  console.error('[PERSIST] Tiempo agotado: puede haber cambios sin subir');
  return false;
}

// ── Estado vivo de las salas (lo que pasó DENTRO de una partida) ──
// La base de datos guarda los juegos, pero las partidas en curso viven en memoria: al reiniciarse el servidor (deploy, falta de RAM,
// caída) todo lo hecho en la sala —piezas creadas o movidas por scripts/físicas, piezas destruidas, monedas recogidas, uniones,
// estado de la app, chat— se perdía. server.js ahora guarda una instantánea cada pocos segundos (y al recibir SIGTERM); acá se
// escribe en disco y en el bucket (un archivo por instancia: no se pisan entre sí) y se lee al arrancar.
const ROOMS_PREFIX = 'rooms/';
const ROOMS_NODE = /^[0-9a-f]{8}$/.test(String(env.CRIX_NODE_ID || '')) ? String(env.CRIX_NODE_ID) : 'main';
const ROOMS_KEY = `${ROOMS_PREFIX}${ROOMS_NODE}.json.gz`;
const ROOMS_FILE = DATA_BASE + '_rooms.json.gz';
let roomSnapsLoaded = {}, roomSnapsPromise = null, pendingRoomSnap = null, roomBusy = null, roomWarnAt = 0;
async function parseRoomSnap(buf) {
  try { const s = JSON.parse((await gunzip(buf)).toString('utf8')); return s && typeof s.rooms === 'object' && s.rooms ? s : null; }
  catch { return null; }
}
// Nunca lanza: si no se puede leer, el servidor arranca igual (solo que sin recuperar las partidas en curso).
function loadRoomSnapshots() {
  if (roomSnapsPromise) return roomSnapsPromise;
  roomSnapsPromise = (async () => {
    const found = [];
    try { if (fs.existsSync(ROOMS_FILE)) found.push(await parseRoomSnap(await fsp.readFile(ROOMS_FILE))); } catch {}
    if (driver && Date.now() >= capUntil) {
      try { for (const o of await retry(() => driver.list(ROOMS_PREFIX), 2, 500)) found.push(await parseRoomSnap(await driver.get(o.key))); }
      catch (e) { noteCap(e); console.warn('[PERSIST] No se pudo leer el estado guardado de las salas:', e.message); }
    }
    const out = {};
    for (const s of found) {
      if (!s) continue;
      for (const [key, snap] of Object.entries(s.rooms)) {
        if (!snap || typeof snap !== 'object') continue;
        const at = Number(snap.at) || Number(s.savedAt) || 0;
        if (!out[key] || at > out[key].at) out[key] = { ...snap, at };   // si dos copias tienen la misma sala, gana la más nueva
      }
    }
    roomSnapsLoaded = out;
    const n = Object.keys(out).length;
    if (n) console.log(`[PERSIST] Estado de ${n} sala(s) en curso recuperado; se restaura cuando vuelvan los jugadores`);
    return out;
  })();
  return roomSnapsPromise;
}
// `json` ya viene serializado (server.js lo necesita para comparar cambios). Las subidas se funden: solo la más reciente cuenta.
function saveRoomSnapshots(json) {
  pendingRoomSnap = json;
  if (roomBusy) return roomBusy;
  roomBusy = track((async () => {
    try {
      while (pendingRoomSnap !== null) {
        const cur = pendingRoomSnap; pendingRoomSnap = null;
        try {
          const gz = await gzip(Buffer.from(cur, 'utf8'));
          await fsp.mkdir(path.dirname(ROOMS_FILE), { recursive: true });
          const tmp = `${ROOMS_FILE}.${process.pid}.tmp`;
          await fsp.writeFile(tmp, gz); await fsp.rename(tmp, ROOMS_FILE);
          if (driver && Date.now() >= capUntil) await driver.put(ROOMS_KEY, gz, 'application/gzip');
        } catch (e) {
          noteCap(e);
          if (Date.now() - roomWarnAt > 60000) { roomWarnAt = Date.now(); console.warn('[PERSIST] No se pudo guardar el estado de las salas:', e.message); }
        }
      }
    } finally { roomBusy = null; }
  })());
  return roomBusy;
}

// ── Arranque: restaurar la base; texturas y videos se bajan bajo demanda ──
function walkLocal(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? walkLocal(path.join(dir, d.name)).map(f => path.join(d.name, f)) : [d.name]);
}
async function restore() {
  if (restored) return;
  if (!driver) { restored = true; console.log('[PERSIST] Sin almacenamiento externo: los datos viven solo en el disco local'); await loadRoomSnapshots(); return; }
  console.log(`[PERSIST] Restaurando desde ${driver.name}…`);

  // Si algo falla acá se lanza el error: es preferible no arrancar antes que arrancar vacío y pisar la copia remota.
  const gz = await retry(() => driver.get(DB_KEY), 5, 1000);
  try { lastEtag = await driver.etag(DB_KEY); } catch { lastEtag = null; }
  if (gz) {
    const json = (await gunzip(gz)).toString('utf8');
    const remoteV = dbVersion(json);
    let localV = -1;
    if (fs.existsSync(DATA_FILE)) { try { localV = dbVersion(fs.readFileSync(DATA_FILE, 'utf8')); } catch { localV = -1; } }
    if (remoteV >= localV) {
      fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
      fs.writeFileSync(`${DATA_FILE}.restore.tmp`, json, 'utf8');
      fs.renameSync(`${DATA_FILE}.restore.tmp`, DATA_FILE);
      console.log(`[PERSIST] Base restaurada (versión ${remoteV})`);
    } else {
      // Se conserva la local, pero lo que tenga la remota hay que FUSIONARLO: si se dejara `lastEtag` como está, la remota
      // pasaría por "ya vista", nunca se fusionaría y la próxima subida la pisaría con una base más chica (se perdían juegos).
      lastEtag = null;
      console.log(`[PERSIST] La base local (v${localV}) es más nueva que la remota (v${remoteV}); se conserva la local y se fusiona la remota`);
    }
  } else console.log('[PERSIST] Todavía no hay base remota');

  const remoteTex = await retry(() => driver.list('textures/'), 5, 1000);
  console.log(`[PERSIST] Texturas en el bucket: ${remoteTex.length} (se bajan bajo demanda)`);
  restored = true;
  await loadRoomSnapshots();

  // Migración / reparación: sube lo que exista en disco y falte en el bucket (en segundo plano).
  (async () => {
    const remoteVid = await retry(() => driver.list('videos/'), 3, 1000);
    const remoteSnd = await retry(() => driver.list('sounds/'), 3, 1000);
    const remoteAcc = await retry(() => driver.list('accessories/'), 3, 1000);
    const remoteRig = await retry(() => driver.list('rigs/'), 3, 1000);
    const remoteApp = await retry(() => driver.list('apps/'), 3, 1000);
    const remoteFiles = await retry(() => driver.list('files/'), 3, 1000);
    const have = new Set([...remoteTex, ...remoteVid, ...remoteSnd, ...remoteAcc, ...remoteRig, ...remoteApp, ...remoteFiles].map(o => o.key));
    const local = [
      ...walkLocal(VIDEO_DIR).map(f => ({ key: 'videos/' + f.split(path.sep).join('/'), file: path.join(VIDEO_DIR, f) })),
      ...walkLocal(TEX_DIR).map(f => ({ key: 'textures/' + f.split(path.sep).join('/'), file: path.join(TEX_DIR, f) })),
      ...walkLocal(SOUND_DIR).map(f => ({ key: 'sounds/' + f.split(path.sep).join('/'), file: path.join(SOUND_DIR, f) })),
      ...walkLocal(RIG_DIR).map(f => ({ key: 'rigs/' + f.split(path.sep).join('/'), file: path.join(RIG_DIR, f) })),
      ...walkLocal(FILES_DIR).map(f => ({ key: 'files/' + f, file: path.join(FILES_DIR, f) })),
      ...walkLocal(APP_DIR).map(f => ({ key: 'apps/' + f.split(path.sep).join('/'), file: path.join(APP_DIR, f) })),
      ...walkLocal(ACC_DIR).map(f => ({ key: 'accessories/' + f.split(path.sep).join('/'), file: path.join(ACC_DIR, f) })),
    ].filter(x => !have.has(x.key) && !x.file.endsWith('.part'));
    if (local.length) console.log(`[PERSIST] Subiendo ${local.length} archivo(s) locales que faltaban en el bucket`);
    await pool(local, 3, x => putFile(x.key, x.file));
  })().catch(e => console.warn('[PERSIST] Sincronización inicial falló:', e.message));

  setInterval(() => { for (const [key, file] of [...retryQueue]) if (fs.existsSync(file)) putFile(key, file); else retryQueue.delete(key); }, 60000).unref();
}

module.exports = {
  DATA_FILE, VIDEO_DIR, TEX_DIR, SOUND_DIR, ACC_DIR, RIG_DIR, APP_DIR, FILES_DIR,
  get enabled() { return !!driver; },
  get restored() { return restored; },
  loadRoomSnapshots, saveRoomSnapshots, takeLoadedRoomSnapshots: () => roomSnapsLoaded,
  restore, usage, diagnose, saveDb, setSync, startSync, pullRemote, pullFresh, putFile, delKey, delPrefix, ensureLocal, fetchTexture, fetchSound, fetchRig, fetchAccModel, flush,
};

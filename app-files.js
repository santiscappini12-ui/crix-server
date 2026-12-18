'use strict';
// ══════════════════════════════════════════════════════════════════
// Archivos de las apps de Crix (apps «tipo repositorio»): una app ya no es un solo HTML, sino un árbol de archivos
// (index.html, css/, js/, img/, sonidos, JSON, WASM, fuentes…) servido por el servidor de Crix.
//
// Este módulo es PURO (sin express ni base de datos): validación de rutas, tipos MIME y lectura/escritura de ZIP
// (para importar/exportar una app entera, igual que «Download ZIP» de GitHub).
// ══════════════════════════════════════════════════════════════════
const zlib = require('zlib');

const MAX_PATH = 240, MAX_SEG = 100, MAX_DEPTH = 12;

// Normaliza una ruta relativa («css/../a.js» no existe: se rechaza). Devuelve null si no es válida.
function cleanPath(p) {
  if (typeof p !== 'string') return null;
  let s = p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  if (!s || s.length > MAX_PATH) return null;
  const segs = s.split('/');
  if (segs.length > MAX_DEPTH) return null;
  for (const seg of segs) {
    if (!seg || seg === '.' || seg === '..' || seg.length > MAX_SEG) return null;
    if (/[\u0000-\u001f\u007f<>:"|?*]/.test(seg)) return null;
    if (/[. ]$/.test(seg)) return null;   // Windows: no admite punto/espacio al final
  }
  return segs.join('/');
}

const MIME = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', xhtml: 'application/xhtml+xml; charset=utf-8',
  css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', cjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8', map: 'application/json; charset=utf-8', webmanifest: 'application/manifest+json; charset=utf-8',
  txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8', csv: 'text/csv; charset=utf-8', tsv: 'text/tab-separated-values; charset=utf-8',
  xml: 'application/xml; charset=utf-8', svg: 'image/svg+xml', yaml: 'text/plain; charset=utf-8', yml: 'text/plain; charset=utf-8', toml: 'text/plain; charset=utf-8',
  ts: 'text/plain; charset=utf-8', tsx: 'text/plain; charset=utf-8', jsx: 'text/javascript; charset=utf-8', glsl: 'text/plain; charset=utf-8', vert: 'text/plain; charset=utf-8', frag: 'text/plain; charset=utf-8',
  ini: 'text/plain; charset=utf-8', cfg: 'text/plain; charset=utf-8', log: 'text/plain; charset=utf-8', obj: 'text/plain; charset=utf-8', mtl: 'text/plain; charset=utf-8', gltf: 'model/gltf+json',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
  mp3: 'audio/mpeg', ogg: 'audio/ogg', oga: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', opus: 'audio/ogg', mid: 'audio/midi', midi: 'audio/midi',
  mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', eot: 'application/vnd.ms-fontobject',
  wasm: 'application/wasm', glb: 'model/gltf-binary', bin: 'application/octet-stream', pdf: 'application/pdf', zip: 'application/zip',
};
const TEXT_EXT = new Set(['html', 'htm', 'xhtml', 'css', 'js', 'mjs', 'cjs', 'json', 'map', 'webmanifest', 'txt', 'md', 'csv', 'tsv', 'xml', 'svg', 'yaml', 'yml', 'toml', 'ts', 'tsx', 'jsx', 'glsl', 'vert', 'frag', 'ini', 'cfg', 'log', 'obj', 'mtl', 'gltf']);
const extOf = p => { const m = /\.([A-Za-z0-9]+)$/.exec(String(p)); return m ? m[1].toLowerCase() : ''; };
const mimeOf = p => MIME[extOf(p)] || 'application/octet-stream';
const isTextPath = p => { const e = extOf(p); return TEXT_EXT.has(e) || /(^|\/)(\.gitignore|\.env\.example|LICENSE|README|Makefile)$/i.test(String(p)); };
const isHtmlPath = p => /^(html?|xhtml)$/.test(extOf(p));

// ── CRC-32 (zlib.crc32 existe desde Node 22.2; si no, tabla) ──
let CRC_TABLE = null;
function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
  if (!CRC_TABLE) { CRC_TABLE = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_TABLE[n] = c >>> 0; } }
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

// ── ZIP: lectura ──
// opts: { maxFiles, maxFile, maxTotal }. Devuelve [{ path, data }] con rutas ya normalizadas. Tira Error con mensaje para el usuario.
function readZip(buf, opts = {}) {
  const maxFiles = opts.maxFiles || 1000, maxFile = opts.maxFile || 25 * 1048576, maxTotal = opts.maxTotal || 100 * 1048576;
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('El archivo no es un ZIP válido');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('El archivo no es un ZIP válido');
  const total = buf.readUInt16LE(eocd + 10);
  let cdOff = buf.readUInt32LE(eocd + 16);
  if (total === 0xFFFF || cdOff === 0xFFFFFFFF) throw new Error('ZIP64 no está soportado');
  if (total > maxFiles * 3) throw new Error('El ZIP tiene demasiadas entradas');
  const raw = [];
  for (let n = 0; n < total; n++) {
    if (cdOff + 46 > buf.length || buf.readUInt32LE(cdOff) !== 0x02014b50) throw new Error('ZIP dañado');
    const flags = buf.readUInt16LE(cdOff + 8), method = buf.readUInt16LE(cdOff + 10);
    const csize = buf.readUInt32LE(cdOff + 20), usize = buf.readUInt32LE(cdOff + 24);
    const nl = buf.readUInt16LE(cdOff + 28), el = buf.readUInt16LE(cdOff + 30), cl = buf.readUInt16LE(cdOff + 32);
    const lho = buf.readUInt32LE(cdOff + 42);
    const utf8 = (flags & 0x800) !== 0;
    const name = buf.toString(utf8 ? 'utf8' : 'latin1', cdOff + 46, cdOff + 46 + nl);
    cdOff += 46 + nl + el + cl;
    if (name.endsWith('/')) continue;   // carpeta
    if (flags & 1) throw new Error('El ZIP está cifrado con contraseña');
    raw.push({ name, method, csize, usize, lho });
  }
  // Se descartan basura de macOS/Windows y, si todo viene dentro de UNA carpeta (como los ZIP de GitHub: repo-main/…), se saca.
  let list = raw.filter(e => !/(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db)(\/|$)/.test(e.name));
  if (list.length) {
    const first = list[0].name.split('/')[0];
    if (list.every(e => e.name.includes('/') && e.name.split('/')[0] === first)) list = list.map(e => ({ ...e, name: e.name.slice(first.length + 1) }));
  }
  if (list.length > maxFiles) throw new Error('El ZIP tiene más de ' + maxFiles + ' archivos');
  const out = []; let sum = 0;
  for (const e of list) {
    const p = cleanPath(e.name);
    if (!p) throw new Error('Nombre de archivo no permitido en el ZIP: ' + e.name.slice(0, 80));
    if (e.usize > maxFile) throw new Error('«' + p + '» supera el máximo por archivo (' + Math.round(maxFile / 1048576) + ' MB)');
    if (e.lho + 30 > buf.length || buf.readUInt32LE(e.lho) !== 0x04034b50) throw new Error('ZIP dañado');
    const start = e.lho + 30 + buf.readUInt16LE(e.lho + 26) + buf.readUInt16LE(e.lho + 28);
    const comp = buf.subarray(start, start + e.csize);
    let data;
    if (e.method === 0) data = Buffer.from(comp);
    else if (e.method === 8) { try { data = zlib.inflateRawSync(comp, { maxOutputLength: maxFile }); } catch (err) { throw new Error('No se pudo descomprimir «' + p + '»'); } }
    else throw new Error('Método de compresión no soportado en «' + p + '»');
    sum += data.length;
    if (sum > maxTotal) throw new Error('El contenido del ZIP supera ' + Math.round(maxTotal / 1048576) + ' MB');
    out.push({ path: p, data });
  }
  return out;
}

// ── ZIP: escritura ──
function writeZip(entries) {
  const locals = [], central = []; let offset = 0;
  const d = new Date(), dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const { path: p, data } of entries) {
    const name = Buffer.from(p, 'utf8'), crc = crc32(data);
    const already = /^(png|jpe?g|gif|webp|avif|mp3|mp4|webm|ogg|m4a|aac|woff2?|zip|glb)$/.test(extOf(p));
    let method = 0, body = data;
    if (!already && data.length > 64) { const z = zlib.deflateRawSync(data, { level: 6 }); if (z.length < data.length) { method = 8; body = z; } }
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(dosTime, 10); lh.writeUInt16LE(dosDate, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    locals.push(lh, name, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(dosTime, 12); ch.writeUInt16LE(dosDate, 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// Inserta una etiqueta <script> al principio del <head> (o del documento) de un HTML.
function injectIntoHtml(html, tag) {
  html = String(html || '');
  for (const re of [/<head[^>]*>/i, /<html[^>]*>/i, /<!doctype[^>]*>/i]) {
    const m = re.exec(html); if (m) return html.slice(0, m.index + m[0].length) + tag + html.slice(m.index + m[0].length);
  }
  return tag + html;
}

module.exports = { cleanPath, mimeOf, extOf, isTextPath, isHtmlPath, readZip, writeZip, injectIntoHtml, crc32 };

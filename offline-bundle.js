'use strict';
// Junta un juego HTML (varios archivos + librerías de CDN) en un solo HTML que se puede abrir sin internet.
const path = require('path');
const CDN = /^https:\/\/(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|unpkg\.com|code\.jquery\.com)\//;
const MIME = { png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp', svg:'image/svg+xml', mp3:'audio/mpeg', ogg:'audio/ogg', wav:'audio/wav', glb:'model/gltf-binary', mp4:'video/mp4' };
module.exports = async function bundle(entry, names, read) {   // read(ruta) → Promise<Buffer>
  let total = 0;
  const local = (base, ref) => path.posix.join(path.posix.dirname(base), ref.split(/[?#]/)[0]).replace(/^\//, '');
  const text = async (base, ref) => {
    let buf = null;
    if (CDN.test(ref)) { const r = await fetch(ref, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error('No se pudo bajar ' + ref); buf = Buffer.from(await r.arrayBuffer()); }
    else if (names.includes(local(base, ref))) buf = await read(local(base, ref));
    if (buf && (total += buf.length) > 30 * 1048576) throw new Error('El juego es demasiado grande para usarlo sin conexión');
    return buf && buf.toString('utf8');
  };
  const swap = async (s, re, make) => { for (const m of [...s.matchAll(re)]) { const out = await make(m); if (out != null) s = s.replace(m[0], () => out); } return s; };
  let html = (await read(entry)).toString('utf8');
  html = await swap(html, /<script\b([^>]*?)\ssrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi, async m => {
    const code = await text(entry, m[2]); return code == null ? null : `<script${m[1]}${m[3]}>${code.replace(/<\/script/gi, '<\\/script')}</script>`; });
  html = await swap(html, /<link\b[^>]*rel=["']stylesheet["'][^>]*>/gi, async m => {
    const href = /href=["']([^"']+)["']/i.exec(m[0]), css = href && await text(entry, href[1]); return css == null ? null : `<style>${css}</style>`; });
  for (const name of names) {   // imágenes, sonidos y modelos: van dentro como data:
    const type = MIME[name.split('.').pop().toLowerCase()]; if (!type) continue;
    const rel = path.posix.relative(path.posix.dirname(entry), name), refs = [`"${rel}"`, `'${rel}'`, `"./${rel}"`, `'./${rel}'`, `(${rel})`];
    if (!refs.some(r => html.includes(r))) continue;
    const buf = await read(name); if ((total += buf.length) > 30 * 1048576) throw new Error('El juego es demasiado grande para usarlo sin conexión');
    const url = `data:${type};base64,${buf.toString('base64')}`;
    for (const r of refs) html = html.split(r).join(r[0] + url + r[r.length - 1]);
  }
  return html;
};

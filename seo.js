'use strict';
// SEO de Crix: robots.txt, sitemaps, contenido legible por buscadores, datos estructurados y página pública de código.
// Reglas (todas decididas en el servidor):
//   · Solo se indexa contenido público, visible y no +18. Lo demás recibe "noindex".
//   · Cuentas: solo si no están baneadas, no pidieron ocultarse (hideFromSearch) y tienen algo que mostrar (bio o juegos públicos).
//   · Código: solo si el creador lo habilitó (allowViewCode para HTML y scripts del cliente, allowViewServerCode para scripts de servidor).
module.exports = function createSeo({ getDB, mapIsPublic, htmlEsc, readSession, canEditMap, appCodeParts }) {
  const SITEMAP_MAX = 50000;          // límite del protocolo por archivo
  const CODE_MAX = 300000;            // caracteres de código que muestra la página pública
  const CLIENT_TYPES = ['LocalScript', 'ModuleScript'];

  const originOf = req => (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  const jsonLd = obj => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;
  const isAdultClass = item => Number(item?.classification?.age ?? 0) >= 18;

  // ¿Se puede indexar este juego / video / cuenta?
  const mapIndexable = m => mapIsPublic(m) && !isAdultClass(m);
  const videoIndexable = v => !!v && (v.privacy || 'public') === 'public' && v.ready !== false && !v.modHidden && !isAdultClass(v);
  const publicMapsOf = userId => Object.entries(getDB().maps).filter(([, m]) => m.authorId === userId && mapIndexable(m));
  const userIndexable = u => !!u && !!u.username && !u.banned && u.hideFromSearch !== true && (!!clip(u.bio, 200) || publicMapsOf(u.id).length > 0);
  const findUser = name => Object.values(getDB().users).find(u => String(u.username || '').toLowerCase() === String(name).toLowerCase());

  // ── Datos de una página compartible ───────────────────────────────────────────────────────────
  //   exists: el recurso existe en la base (si no, 404)   index: se puede indexar   json: datos estructurados
  function describe(kind, key, origin) {
    const fallback = { exists: false, index: false, title: 'Crix — Plataforma de Juegos', desc: 'Juega, crea y comparte juegos y videos en Crix.', body: '', json: null, image: origin + '/icons/icon-512.png', canonicalPath: null };
    const DB = getDB();
    try {
      if (kind === 'juego') {
        const m = DB.maps[key];
        if (!m) return fallback;
        const id = encodeURIComponent(key);
        if (!mapIndexable(m)) return { ...fallback, exists: true };
        const name = m.name || 'Juego', desc = clip(m.desc || `Juega a ${name} en Crix`, 200);
        const author = m.authorName || '';
        const canCode = m.allowViewCode === true;
        const body = `<h1>${htmlEsc(name)}</h1><p>${htmlEsc(desc)}</p>`
          + (m.genre ? `<p>Género: ${htmlEsc(m.genre)}</p>` : '')
          + (author ? `<p>Creado por <a href="/u/${encodeURIComponent(author)}">${htmlEsc(author)}</a></p>` : '')
          + (canCode ? `<p><a href="${origin}/juego/${id}/codigo">Ver el código de ${htmlEsc(name)}</a></p><p>Código en página web: ${origin}/juego/${id}/codigo</p><p>Código en texto plano: ${origin}/juego/${id}/codigo.txt</p>` : '')
          + `<p><a href="/">Más juegos en Crix</a></p>`;
        return { exists: true, index: true, title: `${name} — Crix`, desc, body, canonicalPath: `/juego/${id}`, image: `${origin}/juego/${id}/icon.png`,
          json: { '@context': 'https://schema.org', '@type': m.kind === 'app' ? 'WebApplication' : 'VideoGame', name, description: desc, url: `${origin}/juego/${id}`,
            applicationCategory: m.kind === 'app' ? 'Application' : 'Game', operatingSystem: 'Web', inLanguage: 'es', ...(m.genre ? { genre: m.genre } : {}), ...(author ? { author: { '@type': 'Person', name: author } } : {}) } };
      }
      if (kind === 'video') {
        const v = (DB.videos || []).find(item => item.id === key);
        if (!v) return fallback;
        if (!videoIndexable(v)) return { ...fallback, exists: true };
        const title = v.title || 'Video', desc = clip(v.desc || v.description || `Mira este video de ${v.authorName || 'Crix'} en Crix`, 200);
        const body = `<h1>${htmlEsc(title)}</h1><p>${htmlEsc(desc)}</p>` + (v.authorName ? `<p>Por <a href="/u/${encodeURIComponent(v.authorName)}">${htmlEsc(v.authorName)}</a></p>` : '');
        return { exists: true, index: true, title: `${title} — Crix`, desc, body, canonicalPath: `/video/${encodeURIComponent(key)}`, image: fallback.image, json: null };
      }
      if (kind === 'u') {
        const u = findUser(key);
        if (!u) return fallback;
        if (!userIndexable(u)) return { ...fallback, exists: true };
        const games = publicMapsOf(u.id).slice(0, 50);
        const desc = clip(u.bio || `Perfil de ${u.username} en Crix`, 200);
        const body = `<h1>${htmlEsc(u.username)}</h1><p>${htmlEsc(desc)}</p>`
          + (games.length ? `<h2>Juegos de ${htmlEsc(u.username)}</h2><ul>${games.map(([id, m]) => `<li><a href="/juego/${encodeURIComponent(id)}">${htmlEsc(m.name || 'Juego')}</a></li>`).join('')}</ul>` : '');
        const url = `${origin}/u/${encodeURIComponent(u.username)}`;
        return { exists: true, index: true, title: `${u.username} en Crix`, desc, body, canonicalPath: `/u/${encodeURIComponent(u.username)}`, image: fallback.image,
          json: { '@context': 'https://schema.org', '@type': 'ProfilePage', url, mainEntity: { '@type': 'Person', name: u.username, url, ...(clip(u.bio, 200) ? { description: clip(u.bio, 200) } : {}) } } };
      }
    } catch (_) {}
    return fallback;
  }

  // Mete las etiquetas SEO y el contenido en el index.html. El bloque de contenido se quita solo al arrancar la app:
  // quien no ejecuta JavaScript (buscadores, vistas previas) lo lee; la gente ve la app como siempre.
  function decorate(html, info, { origin, url, kind, key }) {
    const canonical = info.canonicalPath ? origin + info.canonicalPath : url;
    const tags = [
      `<meta name="robots" content="${info.index ? 'index,follow,max-image-preview:large' : 'noindex,nofollow'}">`,
      `<meta property="og:site_name" content="Crix">`, `<meta property="og:type" content="website">`,
      `<meta property="og:title" content="${htmlEsc(info.title)}">`, `<meta property="og:description" content="${htmlEsc(info.desc)}">`,
      `<meta property="og:url" content="${htmlEsc(canonical)}">`, `<meta property="og:image" content="${htmlEsc(info.image)}">`,
      `<meta name="twitter:card" content="summary">`, `<meta name="description" content="${htmlEsc(info.desc)}">`,
      `<link rel="canonical" href="${htmlEsc(canonical)}">`,
      info.json ? jsonLd(info.json) : '',
      `<script>window.__CRIX_ROUTE__=${JSON.stringify({ kind, key }).replace(/</g, '\\u003c')};</script>`,
    ].filter(Boolean).join('\n');
    let out = html.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${htmlEsc(info.title)}</title>`).replace('</head>', () => tags + '\n</head>');
    if (info.body) {
      const block = `<article id="crix-seo">${info.body}</article><script>(function(){var e=document.getElementById('crix-seo');if(e)e.remove();})();</script>`;
      const at = out.lastIndexOf('</body>');   // el último: antes hay un "</body>" dentro de una plantilla de texto
      if (at > -1) out = out.slice(0, at) + block + '\n' + out.slice(at);
    }
    return out;
  }

  // ── robots.txt y sitemaps ─────────────────────────────────────────────────────────────────────
  function robots(req, res) {
    const o = originOf(req);
    res.type('text/plain').set('Cache-Control', 'public, max-age=3600').send(
      ['User-agent: *', 'Allow: /juego/', 'Allow: /video/', 'Allow: /u/', 'Disallow: /api/', 'Disallow: /probar-api', 'Disallow: /socket.io/', '', `Sitemap: ${o}/sitemap.xml`, ''].join('\n'));
  }
  const xml = (res, body) => res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(`<?xml version="1.0" encoding="UTF-8"?>\n${body}`);
  const urlset = urls => `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.slice(0, SITEMAP_MAX).map(u => `<url><loc>${htmlEsc(u)}</loc></url>`).join('')}</urlset>`;
  function sitemapIndex(req, res) {
    const o = originOf(req);
    xml(res, `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['juegos', 'videos', 'usuarios'].map(n => `<sitemap><loc>${o}/sitemap-${n}.xml</loc></sitemap>`).join('')}</sitemapindex>`);
  }
  function sitemapGames(req, res) {
    const o = originOf(req);
    xml(res, urlset(Object.entries(getDB().maps).filter(([, m]) => mapIndexable(m)).map(([id]) => `${o}/juego/${encodeURIComponent(id)}`)));
  }
  function sitemapVideos(req, res) {
    const o = originOf(req);
    xml(res, urlset((getDB().videos || []).filter(videoIndexable).map(v => `${o}/video/${encodeURIComponent(v.id)}`)));
  }
  function sitemapUsers(req, res) {
    const o = originOf(req);
    xml(res, urlset(Object.values(getDB().users).filter(userIndexable).map(u => `${o}/u/${encodeURIComponent(u.username)}`)));
  }

  // ── Página pública de código: /juego/:id/codigo ───────────────────────────────────────────────
  // La ven todos solo si el creador lo habilitó; el creador, su equipo y los admins siempre ven la suya (con noindex).
  function codeParts(req) {
    const key = String(req.params.id || '').slice(0, 200), m = getDB().maps[key], viewer = readSession(req);
    const own = !!(m && viewer && canEditMap(m, viewer));
    if (!m || !mapIndexable(m) && !own || (m.allowViewCode !== true && !own)) return null;
    const showClient = m.allowViewCode === true || own, showServer = m.allowViewServerCode === true || own;
    const parts = [];
    if (typeof m.htmlContent === 'string' && m.htmlContent) parts.push({ name: 'HTML del juego', code: m.htmlContent });
    if (m.appFiles && appCodeParts) { try { for (const f of appCodeParts(m)) parts.push({ name: 'Archivo ' + f.name, code: f.code }); } catch (_) {} }   // app con archivos (tipo repositorio)
    for (const sc of Array.isArray(m.scripts) ? m.scripts : []) {
      if (!sc || typeof sc.code !== 'string' || !sc.code) continue;
      const server = sc.type === 'Script';
      if (server ? showServer : (CLIENT_TYPES.includes(sc.type) && showClient)) parts.push({ name: `${sc.name || sc.type} (${server ? 'servidor' : 'cliente'})`, code: sc.code });
    }
    return { key, m, parts, indexable: mapIndexable(m) && m.allowViewCode === true };
  }
  const notFound = res => res.status(404).set('X-Robots-Tag', 'noindex').type('text').send('No encontrado');

  function codePage(req, res) {
    const c = codeParts(req);
    if (!c) return notFound(res);
    const { key, m, parts, indexable } = c;
    const name = m.name || 'Juego', id = encodeURIComponent(key), o = originOf(req);
    const kq = typeof req.query?.k === 'string' && req.query.k ? `?k=${encodeURIComponent(req.query.k.slice(0, 200))}` : '';
    const desc = `Código de ${name}, publicado por su creador en Crix.`;
    let left = CODE_MAX;
    const sections = parts.map(p => { const t = p.code.slice(0, Math.max(0, left)); left -= t.length; return `<section><h2>${htmlEsc(p.name)}</h2><pre><code>${htmlEsc(t)}${t.length < p.code.length ? '\n… (recortado)' : ''}</code></pre></section>`; }).join('');
    res.set({ 'Cache-Control': 'no-cache', ...(indexable ? {} : { 'X-Robots-Tag': 'noindex' }) }).type('html').send(`<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Código de ${htmlEsc(name)} — Crix</title><meta name="description" content="${htmlEsc(desc)}">
<meta name="robots" content="${indexable ? 'index,follow' : 'noindex,nofollow'}"><link rel="canonical" href="${htmlEsc(`${o}/juego/${id}/codigo`)}">
<style>body{font:15px/1.5 system-ui,sans-serif;margin:0;padding:24px;background:#0b1224;color:#e8ecff}main{max-width:960px;margin:auto}a{color:#6ea8ff}pre{background:#05091a;border:1px solid #1e2a4d;border-radius:8px;padding:14px;overflow:auto;font-size:13px}</style></head>
<body><main><p><a href="${o}/juego/${id}">← Volver a ${htmlEsc(name)}</a></p><h1>Código de ${htmlEsc(name)}</h1>
<p>Texto plano: <a href="${o}/juego/${id}/codigo.txt${kq}">${o}/juego/${id}/codigo.txt</a></p>
${sections || '<p>Este juego no tiene código para mostrar.</p>'}</main></body></html>`);
  }

  // Mismo código en texto plano (más fácil de leer para IA y herramientas). Mismas reglas de permiso que la página.
  function codeText(req, res) {
    const c = codeParts(req);
    if (!c) return notFound(res);
    let left = CODE_MAX;
    const out = [`Código de ${c.m.name || 'Juego'} (Crix)`, ''].concat(c.parts.map(p => { const t = p.code.slice(0, Math.max(0, left)); left -= t.length; return `===== ${p.name} =====\n${t}${t.length < p.code.length ? '\n… (recortado)' : ''}\n`; }));
    res.set({ 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex' }).type('text/plain; charset=utf-8').send(out.join('\n'));
  }

  return { describe, decorate, robots, sitemapIndex, sitemapGames, sitemapVideos, sitemapUsers, codePage, codeText, originOf };
};

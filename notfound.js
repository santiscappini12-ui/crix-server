// Página con la imagen del muñeco atado (crix-notfound.png) y el texto explicativo DEBAJO.
// La usan el bloqueo por país (geoblock.js) y el 404 de cualquier dirección que no exista (server.js).
// Los textos van en español e inglés (y los de geoblock también en chino y japonés, como antes).
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const IMG = '/crix-notfound.png';

// opts: { title, lines: [texto principal, …], reasons: [texto pequeño, …], code: 'HTTP 404', home: true }
function html(opts = {}) {
  const lines = (opts.lines || []).map(t => `<p>${esc(t)}</p>`).join('');
  const reasons = (opts.reasons || []).map(t => `<p class="r">${t}</p>`).join('');   // ya escapados por quien llama (pueden llevar <br>)
  const home = opts.home === false ? '' : `<a class="b" href="/">Ir al inicio · Go home</a>`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(opts.title || 'Crix')}</title>` +
    `<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#07112a;color:#e4ecfa;font:16px/1.5 system-ui,-apple-system,sans-serif;display:grid;place-items:center;padding:16px}` +
    `.card{width:100%;max-width:520px;color:#e4ecfa;text-align:center}` +
    `.card img{display:block;width:100%;height:auto;max-height:62vh;object-fit:contain}` +
    `.t{padding:4px 22px 24px}.code{font-size:12px;letter-spacing:.14em;color:#8ba0c6;margin:0 0 4px}h1{font-size:26px;margin:0 0 10px;color:#fff}` +
    `p{margin:6px 0;color:#c9d6f0}.r{margin-top:14px;font-size:14px;color:#8ba0c6}` +
    `.b{display:inline-block;margin-top:18px;padding:10px 22px;background:#2f6bff;color:#fff;text-decoration:none;font-weight:700}</style></head>` +
    `<body><main class="card"><img src="${IMG}" alt="" width="800" height="1000"><div class="t">` +
    (opts.code ? `<p class="code">${esc(opts.code)}</p>` : '') + `<h1>${esc(opts.heading || 'Crix')}</h1>` + lines + reasons + home +
    `</div></main></body></html>`;
}

module.exports = { html, esc, IMG };

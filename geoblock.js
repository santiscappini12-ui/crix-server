// Bloqueo por país. Crix no está disponible en los países de COUNTRY_REASONS (cada uno con su razón).
//   CRIX_BLOCKED_COUNTRIES  si se define, REEMPLAZA la lista: códigos ISO-3166 separados por comas ("" = no bloquea a nadie).
//                           Los países que no estén en COUNTRY_REASONS se bloquean con un mensaje genérico.
// El país se detecta con classification.detectCountry: primero las cabeceras del CDN/hosting (cf-ipcountry, etc.) y,
// si no hay, geolocalización por IP (con caché de 24 h). Si no se puede saber el país, se deja pasar (fail-open).
const classification = require('./classification');

// Razones (cada país puede tener más de una)
const REASONS = {
  fh: {
    en: 'Freedom House’s “Freedom in the World 2026” rates this country “Not Free”. Crix does not operate where freedom of expression is not guaranteed.',
    es: 'Freedom House («Freedom in the World 2026») clasifica a este país como «No libre». Crix no opera donde no está garantizada la libertad de expresión.',
  },
  porn: {
    en: 'Pornography is banned or blocked nationwide, which conflicts with the 18+ content that Crix allows.',
    es: 'La pornografía está prohibida o bloqueada en todo el país, lo que choca con el contenido +18 que Crix permite.',
  },
  jp175: {
    en: 'Japanese law (Penal Code, art. 175) requires genitals to be censored in explicit content, and Crix does not censor it.',
    es: 'La ley japonesa (Código Penal, art. 175) exige censurar los genitales en el contenido explícito, y Crix no lo censura.',
  },
};
// fh   = Freedom House, Freedom in the World 2026: «Not Free»
// porn = prohibición/bloqueo nacional de pornografía (Iran: ley islámica; Arabia Saudita: sharía; Iraq: Código Penal art. 403 y bloqueo desde 2022;
//        Indonesia: Ley 44/2008; Bangladesh: Ley de Pornografía 2012; Uganda: ley de 2014 y bloqueo de sitios en 2018; Nauru: ilegal y bloqueada)
const COUNTRY_REASONS = {
  JP: ['jp175'],
  CN: ['fh'], RU: ['fh'], BY: ['fh'], AZ: ['fh'], TJ: ['fh'], MM: ['fh'], SD: ['fh'], CF: ['fh'], SY: ['fh'],
  GA: ['fh'], NI: ['fh'], VE: ['fh'], ML: ['fh'], BF: ['fh'], TR: ['fh'],
  IR: ['fh', 'porn'],
  SA: ['porn'], IQ: ['porn'], ID: ['porn'], BD: ['porn'], UG: ['porn'], NR: ['porn'],
};

const GENERIC = ['generic'];
REASONS.generic = { en: 'Crix is not available in this country.', es: 'Crix no está disponible en este país.' };

const envList = process.env.CRIX_BLOCKED_COUNTRIES;
const BLOCKED = new Set(envList === undefined ? Object.keys(COUNTRY_REASONS)
  : String(envList).split(',').map(x => x.trim().toUpperCase()).filter(Boolean));
const EXEMPT = new Set(['/healthz']);   // el health check del hosting siempre responde

const reasonsOf = code => (COUNTRY_REASONS[code] || GENERIC).map(k => ({ code: k, en: REASONS[k].en, es: REASONS[k].es }));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function blockedCountry(req, fetchJson) {
  if (!BLOCKED.size) return null;
  try {
    const g = await classification.detectCountry(req, fetchJson, true);
    return g.country && BLOCKED.has(g.country) ? g.country : null;
  } catch { return null; }
}

function middleware(fetchJson) {
  return async (req, res, next) => {
    if (!BLOCKED.size || EXEMPT.has(req.path)) return next();
    const c = await blockedCountry(req, fetchJson);
    if (!c) return next();
    const rs = reasonsOf(c);
    res.set({ 'Cache-Control': 'no-store', 'X-Crix-Geo': 'blocked' });
    const acc = req.get('accept') || '';
    if (req.path.startsWith('/api') || (/json/.test(acc) && !/html/.test(acc))) {
      return res.status(451).json({ ok: false, code: 'REGION_BLOCKED', country: c, err: rs.map(r => r.es).join(' '), error: rs.map(r => r.en).join(' '), reasons: rs });
    }
    res.status(451).type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Crix</title>` +
      `<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1115;color:#e8eaf0;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:24px}main{max-width:560px}h1{font-size:28px;margin:0 0 12px}p{margin:4px 0;color:#aab}.r{margin-top:18px;font-size:14px;color:#8a90a0}</style></head>` +
      `<body><main><h1>Crix</h1><p>Crix 在您所在的地区不可用。</p><p>Crix はお住まいの地域ではご利用いただけません。</p><p>Crix is not available in your region.</p><p>Crix no está disponible en tu región.</p>` +
      rs.map(r => `<p class="r">${esc(r.en)}<br>${esc(r.es)}</p>`).join('') + `</main></body></html>`);
  };
}

// Para Socket.IO: io.use(geoblock.socket(fetchJson))
function socket(fetchJson) {
  return async (sock, next) => {
    if (!BLOCKED.size) return next();
    const c = await blockedCountry(sock.request, fetchJson);
    if (!c) return next();
    const err = new Error('REGION_BLOCKED'); err.data = { code: 'REGION_BLOCKED', country: c, reasons: reasonsOf(c) };
    next(err);
  };
}

module.exports = { middleware, socket, BLOCKED, COUNTRY_REASONS, blockedCountry };

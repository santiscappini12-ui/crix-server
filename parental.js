'use strict';
// Control parental satírico: los nombres son en broma, los bloqueos son de verdad (los aplica el servidor).
// Se guarda en user.parental = { pin, on:{...}, order, tz }. El PIN nunca sale del servidor.
const crypto = require('crypto');
const KEYS = ['social', 'titere', 'max5', 'edu', 'dormir', 'talento', 'amigos', 'llamadas', 'videos', 'foros', 'gris', 'cartel', 'traumas', 'herencia', 'burbuja', 'todo'];
const ALL_MSG = 'Guaaa, lo sentimos, tus padres eligieron esto, estás aislado de todo aspecto de tu vida';
const EDU = /educ|aprend|matem|ciencia|historia|geograf|idioma|ingl[eé]s|abecedario|learn|math|science/i;
const hash = (pin, salt = crypto.randomBytes(16).toString('hex')) => salt + ':' + crypto.scryptSync(pin, salt, 32).toString('hex');
const okPin = (pin, stored) => hash(pin, stored.split(':')[0]) === stored;
const on = (u, k) => !!(u && u.parental && u.parental.on[k]);
const asleep = u => { if (!on(u, 'dormir')) return false; const h = new Date(Date.now() - u.parental.tz * 60000).getUTCHours(); return h >= 20 || h < 7; };

// ¿Puede esta cuenta abrir este juego, app o video?
function allows(u, rec) {
  if (!u || !u.parental) return true;
  if (asleep(u) || on(u, 'todo')) return false;
  const age = rec && rec.classification ? Number(rec.classification.age) : NaN;
  if (on(u, 'max5') && !(age <= 5)) return false;
  if (on(u, 'edu') && !EDU.test([rec.name, rec.title, rec.desc, rec.description].join(' '))) return false;
  return true;
}
function denial(u, rec) {
  if (on(u, 'todo')) return ALL_MSG;
  if (asleep(u)) return '🛏️ Son más de las 8. A la cama, bebé de catorce años.';
  if (on(u, 'edu') && !EDU.test([rec.name, rec.title, rec.desc, rec.description].join(' '))) return '📚 Eso parece divertido. Denegado. Andá a jugar con las tablas de multiplicar.';
  return '🍼 Esto es para mayores de 5. Vos solo tenés… ah, 14. Igual no.';
}
const SOCIAL_MSG = '🫧 Vida social bloqueada. Tus amigos te verán a los 18, si se acuerdan de vos.';
const TALENT_MSG = '🎨 Publicar está prohibido, no vaya a ser que te salga un talento.';

function setup(app, { getDB, requireAuth, saveDB }) {
  const fails = new Map();   // userId → { n, until }
  const view = u => ({ ok:true, active:!!u.parental, on:u.parental?.on || {}, order:on(u, 'titere') ? u.parental.order : '' });
  app.get('/api/parental', requireAuth, (req, res) => res.json(view(req.user)));
  app.post('/api/parental', requireAuth, (req, res) => {
    const u = req.user, b = req.body || {}, pin = String(b.pin || '');
    if (!/^\d{4,8}$/.test(pin)) return res.status(400).json({ ok:false, err:'El PIN son de 4 a 8 números.' });
    const f = fails.get(u.id) || { n:0, until:0 };
    if (Date.now() < f.until) return res.status(429).json({ ok:false, err:'Demasiados intentos, pequeño hacker. Esperá 5 minutos.' });
    if (u.parental && !okPin(pin, u.parental.pin)) {
      if (++f.n >= 5) { f.n = 0; f.until = Date.now() + 5 * 60000; }
      fails.set(u.id, f);
      return res.status(403).json({ ok:false, err:'PIN incorrecto. Le vamos a contar a tu mamá.' });
    }
    fails.delete(u.id);
    const sel = Object.fromEntries(KEYS.map(k => [k, b.on?.[k] === true]));
    if (b.off === true || !KEYS.some(k => sel[k])) delete u.parental;
    else u.parental = { pin:u.parental?.pin || hash(pin), on:sel, order:String(b.order || '').slice(0, 140), tz:Math.max(-840, Math.min(840, Number(b.tz) || 0)) };
    saveDB();
    res.json(view(u));
  });

  app.use('/api', (req, res, next) => {
    if (req.method === 'OPTIONS') return next();
    const u = requireUser(req);
    if (!u || !u.parental) return next();
    const p = req.path.toLowerCase().replace(/\/+$/, '');
    const no = err => res.status(403).json({ ok:false, code:'PARENTAL', err });
    if (req.method !== 'GET' && on(u, 'todo') && !/^\/(parental|logout)$/.test(p)) return no(ALL_MSG);
    if (on(u, 'videos') && /^\/videos\/[^/]+\/(data|stream|offline-pack)$/.test(p)) return no('📺 Videos no. Te vas a quedar bizco.');
    if (req.method === 'GET') return next();
    if (on(u, 'amigos') && /^\/friend-(request|accept)$/.test(p)) return no('🕵️ Nada de amigos nuevos sin partida de nacimiento.');
    if (on(u, 'foros') && (/^\/(posts|uploads)(\/|$)/.test(p) || /\/comments?$/.test(p))) return no('🤐 Los niños no opinan.');
    if (on(u, 'social') && (/^\/(convs|spaces|conv-peers|posts|uploads|friend-request|friend-accept)(\/|$)/.test(p) || /\/comments?$/.test(p))) return no(SOCIAL_MSG);
    if (on(u, 'talento') && /^\/(maps|videos|posts|uploads|accessories)(\/[^/]+\/(file|chunk|finish))?$/.test(p)) return no(TALENT_MSG);
    const m = req.path.match(/^\/maps\/([^/]+)\/(play|app-ticket)\/?$/i);
    const map = m && getDB().maps[m[1]];
    if (map && !allows(u, map)) return no(denial(u, map));
    next();
  });
  let requireUser = () => null;
  return { useSession(fn) { requireUser = fn; } };
}

// Lo mismo para lo que viaja por socket (partidas, chat, voz y llamadas).
function guard(socket, getDB) {
  socket.use(([ev, data, cb], next) => {
    const u = socket.data.user, deny = err => { if (typeof cb === 'function') cb({ ok:false, err }); };
    if (!u || !u.parental) return next();
    if (on(u, 'todo') && !/^(user_online|ping_req|app_visibility|leave_game|join_game)$/.test(ev)) return deny(ALL_MSG);
    if (on(u, 'social') && /^(game_chat|team_chat|call_invite|call_accept|voice_)/.test(ev)) return deny(SOCIAL_MSG);
    if (on(u, 'llamadas') && /^(call_invite|call_accept|voice_)/.test(ev)) return deny('📵 Solo atendés si es mami.');
    const map = ev === 'join_game' && getDB().maps[String(data?.mapId || '')];
    if (map && !allows(u, map)) return socket.emit('join_error', { code:'PARENTAL', message:denial(u, map) });
    next();
  });
}
module.exports = { setup, allows, guard };

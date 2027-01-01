'use strict';
// Recuperación de contraseña por mail verificado.
// - Respuesta idéntica exista o no la cuenta (no revela usuarios ni mails).
// - Código de 10 caracteres (50 bits), un solo uso, 15 min; en la base solo queda su hash.
// - Al cambiar la contraseña se cierran todas las sesiones.
const crypto = require('crypto');
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TTL = 15 * 60 * 1000, COOLDOWN = 60 * 1000, DAY = 24 * 3600 * 1000, MAX_PER_DAY = 5, MAX_TRIES = 10;
const GENERIC = 'Si la cuenta existe y tiene un mail verificado, te mandamos un código.';
const BAD_CODE = 'Código incorrecto o vencido.';

module.exports = function passwordReset(app, d) {
  const byName = name => Object.values(d.getDB().users).find(u => u.username.toLowerCase() === name.toLowerCase());
  // Google no usa contraseña; la de Crix (admin) se maneja con CRIX_ADMIN_PASSWORD.
  const eligible = u => !!(u && !u.googleSub && u.username.toLowerCase() !== 'crix' && u.mail && u.mail.verified && u.mail.address);
  const codes = () => d.getDB().resetCodes || (d.getDB().resetCodes = {});

  async function sendCode(username) {
    const user = byName(username);
    if (!eligible(user)) return;
    const now = Date.now(), prev = codes()[user.id];
    const sent = ((prev && prev.sent) || []).filter(t => now - t < DAY);
    if (sent.length >= MAX_PER_DAY || (sent.length && now - sent[sent.length - 1] < COOLDOWN)) return;
    const code = Array.from({ length: 10 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
    codes()[user.id] = { hash: d.tokenHash(code), expiresAt: now + TTL, tries: 0, sent: [...sent, now] };
    d.saveDB();
    await d.sendMail({ to: user.mail.address, subject: 'Recuperá tu contraseña de Crix',
      text: `Hola ${user.username},\n\nTu código es: ${code.slice(0, 5)}-${code.slice(5)}\n\nVence en 15 minutos y sirve una sola vez. Si no lo pediste, ignorá este mensaje.` });
  }

  app.post('/api/password/forgot', (req, res) => {
    if (d.limited(req, res)) return;
    const username = req.body && req.body.username;
    if (typeof username !== 'string' || !username || username.length > 24) return res.status(400).json({ ok:false, err:'Escribí tu usuario.' });
    if (!d.mailConfigured()) return res.status(503).json({ ok:false, err:'El envío de mails no está disponible ahora.' });
    const full = d.limitMsg();   // igual para cualquier usuario: no revela si la cuenta existe
    if (full) return res.status(429).json({ ok:false, err:full });
    res.json({ ok:true, msg:GENERIC });   // se responde ANTES de buscar/enviar: el tiempo tampoco delata nada
    sendCode(username).catch(e => console.error('[RESET] no se pudo mandar el mail:', e.message));
  });

  app.post('/api/password/reset', (req, res) => {
    if (d.limited(req, res)) return;
    try {
      const { username, code, pw } = req.body || {};
      if (typeof username !== 'string' || typeof code !== 'string' || typeof pw !== 'string' || username.length > 24 || code.length > 20)
        return res.status(400).json({ ok:false, err:'Datos inválidos.' });
      if (pw.length < 8 || pw.length > 128) return res.status(400).json({ ok:false, err:'La contraseña debe tener entre 8 y 128 caracteres.' });
      const user = byName(username), rec = eligible(user) ? codes()[user.id] : null;
      if (!rec || !rec.hash || rec.expiresAt <= Date.now() || rec.tries >= MAX_TRIES) return res.status(400).json({ ok:false, err:BAD_CODE });
      if (rec.hash !== d.tokenHash(code.toUpperCase().replace(/[\s-]/g, ''))) { rec.tries++; d.saveDB(); return res.status(400).json({ ok:false, err:BAD_CODE }); }

      const DB = d.getDB();
      user.pw = d.hashPassword(pw);
      if (req.body.v === 2 && /^crx2\./.test(pw)) user.pwV = 2; else delete user.pwV;
      delete rec.hash;   // un solo uso (se conserva el historial para el tope diario)
      for (const [k, s] of Object.entries(DB.sessions)) if (s.userId === user.id) delete DB.sessions[k];
      for (const [k, t] of Object.entries(DB.appealTokens || {})) if (t.userId === user.id) delete DB.appealTokens[k];
      if (DB.mailCodes) delete DB.mailCodes[user.id];
      // Bóveda vieja cerrada con la contraseña anterior: ya no se puede abrir, se generan claves nuevas al entrar.
      if (user.e2eeVault && !user.e2eeAuto) { delete user.e2eeVault; delete user.e2eePublicKey; user.e2eeResetAt = Date.now(); }
      d.saveDB();
      d.onReset(user);
      res.json({ ok:true });
      d.sendMail({ to: user.mail.address, subject: 'Tu contraseña de Crix cambió',
        text: `Hola ${user.username},\n\nTu contraseña se cambió y cerramos todas las sesiones. Si no fuiste vos, escribinos a crix.support@gmail.com.` }).catch(() => {});
    } catch (e) { console.error('[RESET]', e.message); res.status(500).json({ ok:false, err:'No se pudo cambiar la contraseña.' }); }
  });
};

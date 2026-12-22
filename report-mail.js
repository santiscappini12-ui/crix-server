'use strict';
// Envío de denuncias por mail a crix.support@gmail.com (con la captura o el video adjunto).
// Usa la API HTTP de Resend (https://resend.com) porque Render gratis bloquea SMTP y así no hace falta ninguna dependencia.
// Si está CRIX_BREVO_KEY se usa Brevo (https://brevo.com, gratis 300 por día) en lugar de Gmail o Resend.
// Variables de entorno:
//   CRIX_BREVO_KEY   clave de API de Brevo. Remitente: CRIX_MAIL_FROM (por defecto crix.support@gmail.com), verificado en Brevo.
//   CRIX_RESEND_KEY  clave de API de Resend (sin ella las denuncias se guardan igual, pero no se manda el mail)
//   CRIX_MAIL_FROM   remitente, p. ej. "Crix <soporte@tudominio.com>". IMPORTANTE: para mandarle mails a los usuarios (códigos de
//                    verificación y respuestas a denuncias/apelaciones) hace falta un dominio verificado en Resend. El remitente por
//                    defecto onboarding@resend.dev solo puede escribirle a la cuenta dueña de la clave de Resend.
//   CRIX_REPORT_TO   destino (por defecto crix.support@gmail.com)

const TO = () => String(process.env.CRIX_REPORT_TO || 'crix.support@gmail.com').trim();
const FROM = () => String(process.env.CRIX_MAIL_FROM || 'Crix <onboarding@resend.dev>').trim();

// Sin dominio propio: CRIX_GMAIL_URL + CRIX_GMAIL_SECRET mandan desde tu Gmail con un Apps Script (ver gmail-script.gs).
const gmail = () => !!(process.env.CRIX_GMAIL_URL && process.env.CRIX_GMAIL_SECRET);
const brevo = () => !!process.env.CRIX_BREVO_KEY;
function configured() { return brevo() || gmail() || !!process.env.CRIX_RESEND_KEY; }

// Al llegar al tope de Brevo se recuerda por una hora, para avisarle a la gente cuándo volver a probar.
let limit = { until: 0, msg: '' };
const limitMsg = () => (Date.now() < limit.until ? limit.msg : '');

async function sendBrevo({ to, subject, text, attachments, replyTo }) {
  const from = String(process.env.CRIX_MAIL_FROM || 'Crix <crix.support@gmail.com>').trim();
  const m = from.match(/^(.*?)\s*<([^<>]+)>$/);
  const post = body => fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST',
    headers: { 'api-key': process.env.CRIX_BREVO_KEY.trim(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
  const body = { sender: { name: (m && m[1]) || 'Crix', email: m ? m[2] : from }, to: [{ email: to }], subject, textContent: text,
    ...(replyTo ? { replyTo: { email: replyTo } } : {}) };
  const files = attachments.map(a => ({ name: a.filename, content: a.content }));
  let r = await post(files.length ? { ...body, attachment: files } : body);
  // Brevo no acepta todos los tipos de archivo: si rechaza el adjunto, el mail sale igual, sin él.
  if (r.status === 400 && files.length) r = await post({ ...body,
    textContent: text + '\n\n(El adjunto no se pudo enviar por mail: revisalo en el panel de admin.)' });
  if (!r.ok) {
    const detail = (await r.text().catch(() => '')).slice(0, 300);
    const err = new Error('Brevo ' + r.status + ' ' + detail);
    if (r.status === 402 || r.status === 429 || /not_enough_credits|credits exceeded/i.test(detail)) {
      limit = { until: Date.now() + 3600 * 1000, msg: 'Se alcanzó el límite de correos. Probá de nuevo ' + (r.status === 429 ? 'en una hora.' : 'mañana.') };
      err.limit = true;
    }
    throw err;
  }
  limit.until = 0;
  return true;
}

async function sendGmail(mail) {
  const r = await fetch(process.env.CRIX_GMAIL_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: process.env.CRIX_GMAIL_SECRET, ...mail }), signal: AbortSignal.timeout(60000) });
  const out = await r.json().catch(() => null);
  if (!r.ok || !out || !out.ok) throw new Error('Gmail ' + r.status + ' ' + ((out && out.err) || 'respuesta inválida'));
  return true;
}

// attachments: [{ filename, content (base64) }]; to: destino (por defecto crix.support@gmail.com)
async function sendReportMail({ subject, text, attachments = [], replyTo, to }) {
  if (!configured()) throw new Error('El envío de mails no está configurado');
  if (brevo()) return sendBrevo({ to: to ? String(to).trim() : TO(), subject, text, attachments, replyTo });
  if (gmail()) return sendGmail({ to: to ? String(to).trim() : TO(), subject, text, attachments, replyTo });
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 60000);
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.CRIX_RESEND_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM(), to: [to ? String(to).trim() : TO()], subject, text, attachments, ...(replyTo ? { reply_to: replyTo } : {}) }),
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error('Resend ' + r.status + ' ' + (await r.text().catch(() => '')).slice(0, 300));
    return true;
  } finally { clearTimeout(timer); }
}

module.exports = { sendReportMail, configured, TO, limitMsg };

// Pegar en https://script.google.com y cambiar SECRETO por una clave larga y al azar (no la subas a GitHub).
const SECRETO = 'CAMBIAR';

function doPost(e) {
  const salida = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
  try {
    const m = JSON.parse(e.postData.contents);
    if (SECRETO === 'CAMBIAR' || m.secret !== SECRETO) return salida({ ok: false, err: 'clave incorrecta' });
    const opciones = { name: 'Crix' };
    if (m.replyTo) opciones.replyTo = m.replyTo;
    if (m.attachments && m.attachments.length)
      opciones.attachments = m.attachments.map(a => Utilities.newBlob(Utilities.base64Decode(a.content), 'application/octet-stream', a.filename));
    MailApp.sendEmail(m.to, m.subject, m.text, opciones);
    return salida({ ok: true });
  } catch (err) {
    return salida({ ok: false, err: String(err.message || err) });
  }
}

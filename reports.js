'use strict';
// Denuncias de contenido: cualquier cuenta denuncia; solo un admin las revisa.
// "Ocultar" no borra nada: marca modHidden y el contenido queda visible solo para su autor y los admins.
const crypto = require('crypto');
const { sendReportMail, configured: mailConfigured } = require('./report-mail');

const TYPES = ['map', 'video', 'post', 'user', 'accessory', 'reply', 'message', 'voice'];
// Solo se denuncia lo que prohíben las reglas de uso (ilegal, menores, íntimas sin consentimiento, odio o acoso, estafa, malware, copyright, abuso de servidores).
const REASONS = ['ilegal', 'menores', 'intimas', 'violencia', 'odio', 'estafa', 'malware', 'copyright', 'servidor'];
const REASON_TEXT = { ilegal:'Contenido ilegal', menores:'Pone en riesgo a menores', intimas:'Imágenes íntimas sin consentimiento', violencia:'Amenazas', odio:'Odio o acoso', estafa:'Estafa o robo de contraseñas', malware:'Virus o código malicioso', copyright:'Copia sin permiso', servidor:'Ataca o explota los servidores a propósito' };
const TYPE_TEXT = { map:'Juego/app', video:'Video', post:'Post', user:'Usuario', accessory:'Accesorio', reply:'Respuesta del foro', message:'Mensaje privado (chat cifrado)', voice:'Voz en una partida (chat cifrado)' };
const MAX_OPEN_PER_USER = 20;
// Evidencia (captura o video) que se adjunta al mail. El cliente la manda en base64.
const EVIDENCE_MAX_BYTES = 20 * 1048576;
const EVIDENCE_TYPES = { 'image/png':'png', 'image/jpeg':'jpg', 'image/webp':'webp', 'image/gif':'gif', 'video/mp4':'mp4', 'video/webm':'webm', 'video/quicktime':'mov' };

module.exports = function setupReports(app, { voice, getDB, saveDB, requireAuth, requireAdmin, hasMail, maskEmail, mailUser, onVisibility, onHide, chatOf }) {
  const all = () => { const DB = getDB(); return DB.reports || (DB.reports = {}); };
  function target(type, id) {
    const DB = getDB();
    if (type === 'accessory') return DB.accessories && Object.prototype.hasOwnProperty.call(DB.accessories, id) ? DB.accessories[id] : null;
    if (type === 'map') return Object.prototype.hasOwnProperty.call(DB.maps, id) ? DB.maps[id] : null;
    if (type === 'user') return Object.prototype.hasOwnProperty.call(DB.users, id) ? DB.users[id] : null;
    if (type === 'reply') {   // id = postId|replyId: la respuesta vive dentro de su post
      const [pid, rid] = String(id).split('|'), p = (DB.posts || []).find(x => x.id === pid);
      return (p && Array.isArray(p.replies) && p.replies.find(x => x.id === rid)) || null;
    }
    if (type === 'voice') {   // id = mapId|instanceId|userId: se denuncia a una persona por lo que dijo en la voz de esa partida
      const uid = String(id).split('|').pop(), u = Object.prototype.hasOwnProperty.call(DB.users, uid) ? DB.users[uid] : null;
      return u ? { authorId:uid, username:u.username } : null;
    }
    if (type === 'message') {   // id = convId|msgId: solo existe el sobre cifrado; el servidor no puede leerlo
      const [cid, mid] = String(id).split('|');
      const list = DB.convs && Object.prototype.hasOwnProperty.call(DB.convs, cid) && Array.isArray(DB.convs[cid]) ? DB.convs[cid] : [];
      const m = list.find(x => x && x.id === mid);
      return m ? { ...m, convId:cid } : null;
    }
    return (DB[type + 's'] || []).find(x => x.id === id) || null;
  }
  const nameOf = uid => getDB().users[uid]?.username || 'usuario';
  const label = (type, t) => String(type === 'message' ? 'Mensaje de ' + nameOf(t.from) : type === 'voice' ? 'Voz de ' + t.username : type === 'user' ? t.username : (t.name || t.title || t.text) || '(sin título)').slice(0, 120);

  app.post('/api/reports', requireAuth, async (req, res) => {
    const type = String(req.body?.type || ''), id = String(req.body?.id || ''), reason = String(req.body?.reason || '');
    if (!TYPES.includes(type) || !REASONS.includes(reason)) return res.status(400).json({ ok:false, err:'Denuncia inválida' });
    const t = target(type, id);
    if (!t) return res.status(404).json({ ok:false, err:'Eso ya no existe' });
    const authorId = type === 'user' ? id : type === 'message' ? t.from : t.authorId;
    if (type === 'message' && !t.convId.split('_').includes(req.user.id)) return res.status(403).json({ ok:false, err:'No pertenecés a esta conversación' });
    if (authorId === req.user.id) return res.status(400).json({ ok:false, err:'No podés denunciar lo tuyo' });
    const open = Object.values(all()).filter(r => r.status === 'open' && r.reporterId === req.user.id);
    if (open.some(r => r.type === type && r.targetId === id)) return res.json({ ok:true, repeated:true });
    if (open.length >= MAX_OPEN_PER_USER) return res.status(429).json({ ok:false, err:'Tenés demasiadas denuncias sin revisar' });
    // Evidencia opcional: { name, mime, data(base64) }
    let evidence = null;
    const ev = req.body?.evidence;
    if (ev) {
      const mime = String(ev.mime || '').toLowerCase(), data = String(ev.data || '');
      if (!EVIDENCE_TYPES[mime]) return res.status(400).json({ ok:false, err:'El adjunto tiene que ser una captura (png, jpg, webp, gif) o un video (mp4, webm, mov)' });
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length > Math.ceil(EVIDENCE_MAX_BYTES * 4 / 3) + 8) return res.status(400).json({ ok:false, err:'El adjunto es inválido o pesa más de 20 MB' });
      evidence = { mime, ext:EVIDENCE_TYPES[mime], data, size:Math.floor(data.length * 3 / 4) };
    }
    // Voz cifrada: el clip (≤ 30 s de UNA persona) llega cifrado y con sus claves selladas para Crix; el servidor no lo puede escuchar.
    // Se comprueba que sea real (sello del servidor en cada paquete) y se guarda cifrado hasta que un admin lo abre.
    let voiceRec = null;
    if (type === 'voice') {
      if (!voice || !voice.isReady()) return res.status(503).json({ ok:false, err:'La moderación de voz no está disponible' });
      const parts = id.split('|'), uid = parts.pop(), instanceId = parts.pop() || '', mapId = parts.join('|');
      if (!mapId || !instanceId || uid !== authorId) return res.status(400).json({ ok:false, err:'Denuncia inválida' });
      const chk = voice.checkClip(req.user.id, mapId, instanceId, uid, req.body?.voiceClip);
      if (!chk.ok) return res.status(400).json({ ok:false, err:chk.err });
      voiceRec = chk.rec;
    }
    // Chat cifrado: el servidor NO puede leer el mensaje. Quien denuncia lo descifra en su dispositivo y manda el texto (más algunos mensajes
    // anteriores si quiso). Ese texto lo informa el denunciante y no se puede verificar; sí se guarda una huella del sobre cifrado real
    // (msgHash) para comprobar que el mensaje existió, quién lo mandó y cuándo.
    let chat;
    if (type === 'message') {
      const members = t.convId.split('_');
      const items = Array.isArray(req.body?.chat?.transcript) ? req.body.chat.transcript.slice(-6) : [];
      chat = {
        convId:t.convId, msgId:t.id, sentAt:t.t,
        msgHash:crypto.createHash('sha256').update(JSON.stringify({ id:t.id, from:t.from, t:t.t, e2ee:t.e2ee })).digest('hex'),
        verified:false,
        transcript:items.map(x => ({
          id:String(x?.id || '').slice(0, 100), from:members.includes(x?.from) ? x.from : '?', fromName:String(x?.fromName || '').slice(0, 60),
          t:Number.isFinite(x?.t) ? x.t : 0, kind:String(x?.kind || 'text').slice(0, 12), text:String(x?.text || '').slice(0, 2000),
        })),
      };
    }
    const rid = 'rep_' + crypto.randomUUID();
    all()[rid] = { id:rid, type, targetId:id, authorId, label:label(type, t), reason,
      detail:[String(req.body?.detail || '').slice(0, 500), type === 'user' && chatOf?.(req.user.id, id) ? 'Chat de la partida (registrado por el servidor):\n' + chatOf(req.user.id, id) : ''].filter(Boolean).join('\n'), reporterId:req.user.id, reporterName:req.user.username, reporterEmail:(() => { const c = String(req.body?.contact || '').trim().slice(0, 200); return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(c) ? c : (hasMail(req.user) ? req.user.mail.address : ''); })(),
      status:'open', created:new Date().toISOString(), ...(chat ? { chat } : {}),
      ...(voiceRec ? { voice:{ mapId:voiceRec.mapId, instanceId:voiceRec.instanceId, uid:voiceRec.uid, frames:voiceRec.frames.length, spanMs:voiceRec.spanMs, from:voiceRec.from, to:voiceRec.to } } : {}),
      evidence: evidence ? { mime:evidence.mime, size:evidence.size } : undefined, emailed:false };
    if (voiceRec) {
      try { await voice.saveClip(rid, voiceRec); }
      catch (e) { delete all()[rid]; console.error('[DENUNCIA] no se pudo guardar el clip de voz: ' + e.message); return res.status(500).json({ ok:false, err:'No se pudo guardar el audio. Probá de nuevo.' }); }
    }
    saveDB();
    console.log(`[DENUNCIA] ${type} ${id} · ${reason}${evidence ? ' · con adjunto' : ''}${voiceRec ? ' · con clip de voz cifrado' : ''}`);
    res.json({ ok:true });
    mailReport(all()[rid], evidence, voiceRec ? await voice.readClip(rid) : null);
  });

  // Manda la denuncia a crix.support@gmail.com. Si falla, la denuncia sigue en el panel de admin.
  async function mailReport(r, evidence, voiceClip) {
    if (!mailConfigured()) { console.warn('[DENUNCIA] CRIX_RESEND_KEY sin configurar: no se mandó el mail de ' + r.id); return; }
    const base = String(process.env.CRIX_PUBLIC_URL || '').trim().replace(/\/+$/, '');
    const link = base && (r.type === 'map' ? `${base}/juego/${encodeURIComponent(r.targetId)}` : '');
    const text = [
      `Denuncia de ${TYPE_TEXT[r.type]}: ${r.label}`,
      `Motivo: ${REASON_TEXT[r.reason]}`,
      r.detail ? `Detalle: ${r.detail}` : '',
      '',
      `ID del contenido: ${r.targetId}` + (link ? `\nEnlace: ${link}` : ''),
      `Autor (ID): ${r.authorId}`,
      `Denunciante: ${r.reporterName} (${r.reporterId}) · mail de contacto: ${r.reporterEmail || 'no dejó (revisá la denuncia en el panel de admin)'}`,
      `Fecha: ${r.created}`,
      `ID de denuncia: ${r.id}`,
      r.chat ? `\nConversación (la informó el denunciante; no se puede verificar):\n` + r.chat.transcript.map(x => `[${x.t ? new Date(x.t).toISOString() : '?'}] ${x.fromName || x.from}: ${x.text}`).join('\n') + `\nHuella del mensaje cifrado guardado: ${r.chat.msgHash}` : '',
      r.voice ? `\nVoz: clip CIFRADO de ${(r.voice.spanMs / 1000).toFixed(1)} s (${r.voice.frames} paquetes) de ${r.authorId}. Solo se abre con la clave de moderación: panel de admin → Denuncias → «Escuchar», o el adjunto con tools/open-voice-clip.js.` : '',
      evidence ? `Adjunto: ${evidence.mime}, ${(evidence.size / 1048576).toFixed(1)} MB` : 'Sin captura ni video adjunto.',
    ].filter(x => x !== '').join('\n');
    try {
      await sendReportMail({
        subject: `[Crix] Denuncia: ${REASON_TEXT[r.reason]} · ${TYPE_TEXT[r.type]} «${r.label}»`.slice(0, 200),
        text,
        attachments: [
          ...(evidence ? [{ filename:`evidencia-${r.id}.${evidence.ext}`, content:evidence.data }] : []),
          ...(voiceClip ? [{ filename:`voz-${r.id}.crixvoice.json`, content:Buffer.from(JSON.stringify(voiceClip)).toString('base64') }] : []),
        ],
        ...(r.reporterEmail ? { replyTo: r.reporterEmail } : {}),
      });
      r.emailed = true; saveDB();
    } catch (e) { console.error('[DENUNCIA] no se pudo mandar el mail de ' + r.id + ': ' + e.message); }
  }

  app.get('/api/admin/reports', requireAuth, requireAdmin, (req, res) => {
    const list = Object.values(all())
      .sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || String(b.created).localeCompare(String(a.created)))
      .slice(0, 200)
      .map(r => { const t = target(r.type, r.targetId); return { ...r, exists:!!t, hidden:!!t?.modHidden, adultReason:r.type === 'accessory' && t?.adult ? t.adultReason || '' : '' }; });
    res.json({ ok:true, reports:list });
  });

  // Clip de voz de una denuncia. Por defecto se entrega CIFRADO (el admin lo abre en su navegador con la clave de moderación).
  // Con ?open=1 y la clave privada configurada en el servidor, se descifra un momento en memoria y se entrega para escucharlo.
  // Cada apertura queda registrada en la denuncia.
  app.get('/api/admin/reports/:rid/voice', requireAuth, requireAdmin, async (req, res) => {
    const r = Object.prototype.hasOwnProperty.call(all(), req.params.rid) ? all()[req.params.rid] : null;
    if (!r || !r.voice || !voice) return res.status(404).json({ ok:false, err:'Esta denuncia no tiene voz' });
    const clip = await voice.readClip(r.id);
    if (!clip) return res.status(410).json({ ok:false, err:'El clip ya se borró (se conserva 30 días, o 7 después de resolver la denuncia)' });
    const open = req.query.open === '1';
    (r.voiceAccess = r.voiceAccess || []).push({ by:req.user.id, name:req.user.username, at:new Date().toISOString(), how:open ? 'servidor' : 'descarga' });
    if (r.voiceAccess.length > 50) r.voiceAccess.shift();
    saveDB();
    console.log(`[VOZ] ${req.user.username} abrió el clip de ${r.id} (${open ? 'descifrado en el servidor' : 'descarga cifrada'})`);
    if (!open) return res.json({ ok:true, canOpenOnServer:voice.canOpenOnServer(), clip });
    try { res.json({ ok:true, ...(await voice.openClipOnServer(clip)) }); }
    catch (e) { res.status(409).json({ ok:false, err:e.message }); }
  });

  // action: hide (ocultar) · restore (volver a mostrar) · dismiss (descartar). `reply` (opcional) es un mensaje para el denunciante:
  // al resolverse la denuncia (y las demás sobre lo mismo) se le manda por mail a su dirección verificada, con o sin mensaje.
  app.post('/api/admin/reports/:rid', requireAuth, requireAdmin, async (req, res) => {
    const r = Object.prototype.hasOwnProperty.call(all(), req.params.rid) ? all()[req.params.rid] : null;
    const action = String(req.body?.action || ''), reply = String(req.body?.reply || '').trim().slice(0, 1000);
    if (!r) return res.status(404).json({ ok:false, err:'Denuncia no encontrada' });
    if (!['hide', 'restore', 'dismiss'].includes(action)) return res.status(400).json({ ok:false, err:'Acción inválida' });
    if (action !== 'dismiss') {
      const t = target(r.type, r.targetId);
      if (!t || r.type === 'user' || r.type === 'message' || r.type === 'voice') return res.status(400).json({ ok:false, err:'No se puede ocultar' });
      if (action === 'hide') t.modHidden = true; else delete t.modHidden;
      onVisibility(r.type, r.targetId, action === 'hide');
      if (action === 'hide' && r.type === 'map') onHide?.(req.user, t, r.targetId);
    }
    const status = { hide:'hidden', restore:'dismissed', dismiss:'dismissed' }[action];
    const toNotify = [];
    for (const o of Object.values(all()))
      if (o.id === r.id || (action !== 'dismiss' && o.type === r.type && o.targetId === r.targetId)) {
        if (o.status === 'open') toNotify.push(o);
        Object.assign(o, { status, reviewedBy:req.user.id, reviewedAt:new Date().toISOString(), ...(o.id === r.id && reply ? { reply } : {}) });
      }
    saveDB();
    // Un mail por persona (si denunció dos veces lo mismo, uno solo).
    const sent = new Set(); let emailed = 0, failed = 0;
    for (const o of toNotify) {
      const to = o.reporterEmail || (getDB().users[o.reporterId]?.mail?.verified ? getDB().users[o.reporterId].mail.address : '');
      if (!to || sent.has(to + '|' + o.targetId)) continue;
      sent.add(to + '|' + o.targetId);
      const outcome = action === 'hide'
        ? 'Revisamos tu denuncia y ocultamos el contenido porque rompe las reglas de uso de Crix.'
        : 'Revisamos tu denuncia y, por ahora, no encontramos que rompa las reglas de uso de Crix, así que no tomamos medidas.';
      const text = [
        `Hola ${o.reporterName},`, '',
        `Sobre tu denuncia de ${TYPE_TEXT[o.type]} «${o.label}» (${REASON_TEXT[o.reason] || 'motivo retirado'}):`, '',
        outcome,
        reply && o.id === r.id ? '\nMensaje del equipo de Crix:\n' + reply : '',
        '', 'Gracias por ayudar a cuidar Crix.', 'Equipo de Crix',
      ].join('\n');
      (await mailUser(to, `Respuesta a tu denuncia en Crix · ${TYPE_TEXT[o.type]} «${o.label}»`, text)) ? emailed++ : failed++;
    }
    saveDB();
    res.json({ ok:true, emailed, failed });
  });
};

// Botón de denuncia y lista de denuncias para el admin.
(function () {
  // Solo se puede denunciar lo ilegal (y el abuso de los servidores). No existen motivos de contenido legal.
  const REASONS = { ilegal:'Contenido ilegal', menores:'Pone en riesgo a menores', intimas:'Imágenes íntimas sin consentimiento', violencia:'Amenazas', odio:'Odio o acoso', estafa:'Estafa o robo de contraseñas', malware:'Virus o código malicioso', copyright:'Copia sin permiso', servidor:'Ataca o explota los servidores a propósito' };
  const TYPES = { map:'Juego/app', video:'Video', post:'Post', user:'Usuario', accessory:'Accesorio', reply:'Respuesta del foro', message:'Mensaje privado (chat cifrado)', voice:'Voz en una partida (chat cifrado)' };

// Animación de "Enviado": se ve UNA vez (el GIF dura ~5 s), dice Enviado y se cierra solo, dejando al usuario donde estaba.
  const SENT_GIF = '/crix-sent.gif', SENT_MS = 4960;
  window.crixSent = function (label, onDone) {
    document.getElementById('crix-sent')?.remove();
    const bg = document.createElement('div');
    bg.id = 'crix-sent';
    bg.style.cssText = 'position:fixed;inset:0;z-index:100001;background:rgba(5,8,18,.88);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;opacity:0;transition:opacity .25s ease';
    const img = document.createElement('img');
    img.alt = ''; img.draggable = false;
    img.style.cssText = 'width:min(260px,64vw);height:auto;display:block;user-select:none;-webkit-user-drag:none';
    img.src = SENT_GIF + '?t=' + Date.now();   // el query fuerza a arrancar desde el primer cuadro
    const t = document.createElement('div');
    t.textContent = label || 'Enviado';
    t.style.cssText = 'font-family:var(--display,inherit);font-size:26px;font-weight:800;color:#fff';
    // en temporada (Navidad, Año Nuevo, Pascua) la burbuja del GIF lleva su adorno encima
    const gifBox = window.CrixSeason && window.CrixSeason.wrapGif ? window.CrixSeason.wrapGif(img, 'sent', 'width:min(260px,64vw)') : img;
    bg.append(gifBox, t);
    document.body.appendChild(bg);
    requestAnimationFrame(() => { bg.style.opacity = '1'; });
    setTimeout(() => {
      bg.style.opacity = '0';
      setTimeout(() => { bg.remove(); if (onDone) try { onDone(); } catch (_) {} }, 260);
    }, SENT_MS);
  };

  async function call(url, body, noAuth) {
    try {
      const headers = { 'Content-Type':'application/json' };
      if (!noAuth) headers.Authorization = 'Bearer ' + DB.get('token');
      const r = await fetch(url, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
      return await r.json();
    } catch (_) { return { ok:false, err:'Sin conexión' }; }
  }
  function box(title) {
    document.getElementById('crix-report-box')?.remove();
    const bg = document.createElement('div');
    bg.id = 'crix-report-box';
    bg.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.75);display:flex;align-items:center;justify-content:center;padding:16px';
    bg.innerHTML = '<div style="background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:12px;padding:16px;width:100%;max-width:480px;max-height:85vh;overflow:auto"><div style="font-weight:800;font-size:18px;margin-bottom:12px"></div><div></div></div>';
    bg.firstChild.firstChild.textContent = title;
    bg.onclick = e => { if (e.target === bg) bg.remove(); };
    document.body.appendChild(bg);
    return bg.firstChild.lastChild;
  }
  function button(text, cls, fn) {
    const b = document.createElement('button');
    b.className = 'btn ' + cls; b.textContent = text; b.style.cssText = 'font-size:12px;margin:8px 8px 0 0'; b.onclick = fn;
    return b;
  }
  const field = 'width:100%;box-sizing:border-box;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:10px;font-size:16px;margin-bottom:8px';

  const EVIDENCE_MAX = 20 * 1048576;
  const toBase64 = file => new Promise((ok, fail) => {
    const fr = new FileReader();
    fr.onload = () => ok(String(fr.result).split(',')[1] || '');
    fr.onerror = () => fail(fr.error);
    fr.readAsDataURL(file);
  });

  // Vincula y verifica un mail (código de 6 dígitos). ctx: {} con sesión · { appealToken } o { username, pw } si la cuenta está baneada.
  window.crixLinkEmail = function (ctx, onDone, why) {
    ctx = ctx || {};
    const forced = !!ctx.required;
    const noAuth = !!(ctx.appealToken || ctx.username);
    const el = box('✉️ Vincular mail');
    if (forced) document.getElementById('crix-report-box').onclick = null;   // no se cierra tocando afuera
    const info = document.createElement('div');
    info.style.cssText = 'font-size:13px;color:var(--text2);margin-bottom:8px';
    info.textContent = (why ? why + ' ' : '') + 'Te mandamos un código para confirmar que el mail es tuyo. No lo mostramos a otras personas.';
    const email = document.createElement('input'); email.type = 'email'; email.maxLength = 200; email.placeholder = 'tu@mail.com'; email.autocomplete = 'email'; email.style.cssText = field;
    const code = document.createElement('input'); code.inputMode = 'numeric'; code.maxLength = 6; code.placeholder = 'Código de 6 dígitos'; code.style.cssText = field + ';display:none';
    const msg = document.createElement('div'); msg.style.cssText = 'font-size:12px;color:var(--red);min-height:16px;margin-bottom:4px';
    const current = document.createElement('input'); current.type = 'password'; current.placeholder = 'Tu contraseña actual'; current.autocomplete = 'current-password'; current.style.cssText = field;
    if (noAuth || (ME && (ME.passwordless || !(ME.mail && ME.mail.verified)))) current.style.display = 'none';
    const body = extra => Object.assign({}, ctx.appealToken ? { appealToken:ctx.appealToken } : ctx.username ? { username:ctx.username, pw:ctx.pw } : {}, extra);
    // Toda contraseña sale como clave derivada (ver crixWithPassword en index.html).
    async function withPw(url, data) {
      const key = data.pw !== undefined ? 'pw' : data.currentPw ? 'currentPw' : null;
      if (!key) return call(url, data, noAuth);
      try {
        return await window.crixWithPassword(data.username || ME.username, data[key], async (value, extra) => {
          const r = await call(url, Object.assign({}, data, { [key]:value, plain:!!extra.plain }), noAuth);
          if (r.legacy) throw Object.assign(new Error(r.err), { payload:r });
          return r;
        });
      } catch (e) { return e.payload || { ok:false, err:e.message }; }
    }
    const send = button('Enviar código', 'btn-p', async () => {
      msg.textContent = ''; send.disabled = true;
      const r = await withPw('/api/email/request', body(Object.assign({ email:email.value }, noAuth ? {} : { currentPw:current.value })));
      send.disabled = false;
      if (!r.ok) { msg.textContent = r.err || 'No se pudo enviar el código'; if (/contraseña actual/.test(r.err || '')) current.style.display = '';
        // Si el mail no se puede mandar (cupo o servicio caído) no se deja a nadie afuera de su cuenta.
        if (forced && !/no es válido/.test(r.err || '')) later.style.display = '';
        return; }
      code.style.display = ''; verify.style.display = ''; send.textContent = 'Reenviar código';
      info.textContent = 'Listo: te mandamos un código a ' + email.value.trim() + '. Revisá también la carpeta de spam.';
    });
    const verify = button('Verificar', 'btn-p', async () => {
      msg.textContent = ''; verify.disabled = true;
      const r = await withPw('/api/email/verify', body({ code:code.value }));
      verify.disabled = false;
      if (!r.ok) { msg.textContent = r.err || 'No se pudo verificar'; return; }
      if (!noAuth && ME) { ME.mail = r.mail; ME.needsMail = false; try { saveMe(); } catch (_) {} }
      document.getElementById('crix-report-box')?.remove();
      showToast('✅ Mail verificado');
      if (onDone) onDone(r);
    });
    verify.style.display = 'none';
    const close = () => document.getElementById('crix-report-box').remove();
    const later = button('Más tarde', 'btn-g', () => { mailSkipped = true; close(); });
    later.style.display = 'none';
    el.append(info, email, current, code, msg, send, verify, forced ? button('Cerrar sesión', 'btn-g', () => { close(); logout(); }) : button('Cancelar', 'btn-g', close), later);
  };

  // Las cuentas sin mail verificado tienen que cargar uno (el servidor lo marca con needsMail).
  let mailSkipped = false;
  setInterval(() => {
    if (mailSkipped || typeof ME === 'undefined' || !ME || ME.guest || !ME.needsMail || document.getElementById('crix-report-box')) return;
    window.crixLinkEmail({ required:true }, null, 'Para seguir usando Crix cargá un mail: es la única forma de recuperar tu contraseña.');
  }, 3000);

  window.crixReport = function (type, id, prefix = '') {
    if (!ME) return showToast('Iniciá sesión para denunciar');
    const el = box('🚩 Denunciar');
    const sel = document.createElement('select'); sel.style.cssText = field;
    for (const [k, v] of Object.entries(REASONS)) sel.add(new Option(v, k));
    const txt = document.createElement('textarea'); txt.style.cssText = field; txt.maxLength = 500; txt.rows = 3; txt.placeholder = 'Contanos qué pasa (opcional). Solo se denuncia lo que rompe las reglas de uso.';
    const contact = document.createElement('input'); contact.type = 'email'; contact.maxLength = 200; contact.autocomplete = 'email'; contact.style.cssText = field;
    contact.placeholder = 'Tu mail para que te contactemos (opcional)'; contact.value = (ME.mail && ME.mail.verified && ME.mail.address) || '';
    const note = document.createElement('div');
    note.style.cssText = 'font-size:12px;color:var(--text3);margin:2px 0 6px';
    note.textContent = 'Adjuntá una captura o un video que muestre el problema (máx. 20 MB). La denuncia llega a crix.support@gmail.com y, si dejás un mail, te contactamos ahí.';
    const file = document.createElement('input'); file.type = 'file'; file.accept = 'image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime';
    file.style.cssText = 'width:100%;font-size:13px;margin-bottom:8px;color:var(--text)';
    const send = button('Enviar denuncia', 'btn-red', async () => {
      const f = file.files[0];
      if (f && f.size > EVIDENCE_MAX) return showToast('El archivo pesa más de 20 MB');
      send.disabled = true;
      let evidence;
      if (f) {
        try { evidence = { name:f.name, mime:f.type, data:await toBase64(f) }; }
        catch (_) { send.disabled = false; return showToast('No se pudo leer el archivo'); }
      }
      const r = await call('/api/reports', { type, id, reason:sel.value, detail:(prefix + txt.value).slice(0, 500), contact:contact.value.trim(), evidence });
      if (!r.ok) {
        send.disabled = false;
        return showToast(r.err || 'No se pudo enviar');
      }
      document.getElementById('crix-report-box')?.remove();
      if (r.repeated) return showToast('Ya lo habías denunciado');
      crixSent('Enviado');   // la denuncia es un modal: al cerrarse queda la página donde estabas
    });
    el.append(sel, txt, contact, note, file, send, button('Cancelar', 'btn-g', () => document.getElementById('crix-report-box').remove()));
  };

  // Menú simple de acciones (mensaje del chat, cabecera del chat, etc.): items = [[texto, función, peligro?], …]
  window.crixActionSheet = function (title, items) {
    const el = box(title);
    items.forEach(([text, fn, danger]) => el.append(button(text, danger ? 'btn-red' : 'btn-g', () => { document.getElementById('crix-report-box')?.remove(); try { fn(); } catch (_) {} })));
    el.append(button('Cancelar', 'btn-g', () => document.getElementById('crix-report-box').remove()));
  };

  // Denuncia de un mensaje del chat cifrado de punta a punta. El servidor no puede leerlo: el mensaje se descifra en el dispositivo de quien
  // denuncia y se envía a Crix SOLO lo que se ve en la vista previa. ctx = { cid, mid, other:{id,username}, items:[{id,from,fromName,t,kind,text}], image }
  window.crixReportChat = function (ctx) {
    if (!ME) return showToast('Iniciá sesión para denunciar');
    const items = ctx.items || [], ctxN = items.length - 1, other = ctx.other || {};
    const el = box('🚩 Denunciar mensaje');
    const note = document.createElement('div');
    note.style.cssText = 'font-size:12px;color:var(--text2);margin-bottom:8px;line-height:1.5';
    note.textContent = '🔐 Tu chat es cifrado de punta a punta. Para denunciar, este mensaje se descifra un momento en tu dispositivo y se envía a Crix. No sale nada más del chat.';
    const sel = document.createElement('select'); sel.style.cssText = field;
    for (const [k, v] of Object.entries(REASONS)) sel.add(new Option(v, k));
    const row = (label, checked) => {
      const l = document.createElement('label'); l.style.cssText = 'display:flex;gap:8px;align-items:center;font-size:13px;margin:6px 0;cursor:pointer';
      const c = document.createElement('input'); c.type = 'checkbox'; c.checked = !!checked; l.append(c, label); return { l, c };
    };
    const ctxRow = ctxN > 0 ? row('Incluir los mensajes anteriores (contexto)', true) : null;
    const imgRow = ctx.image ? row('Adjuntar la imagen descifrada', true) : null;
    const blockRow = row('🚫 También bloquear a esta persona', false);
    const preview = document.createElement('div');
    preview.style.cssText = 'font-size:12px;background:var(--bg);border:1px solid var(--border);border-radius:8px;padding:8px;margin:6px 0 8px;max-height:150px;overflow:auto;white-space:pre-wrap;word-break:break-word;color:var(--text2)';
    const pick = () => items.slice(-(ctxRow && ctxRow.c.checked ? items.length : 1));
    const fmt = t => t ? new Date(t).toLocaleTimeString('es-AR', { hour:'2-digit', minute:'2-digit' }) : '';
    const draw = () => { preview.textContent = 'Esto es lo que se va a enviar:\n\n' + pick().map(m => `[${fmt(m.t)}] ${m.fromName}: ${m.text}`).join('\n'); };
    if (ctxRow) ctxRow.c.onchange = draw; draw();
    const txt = document.createElement('textarea'); txt.style.cssText = field; txt.maxLength = 500; txt.rows = 2; txt.placeholder = 'Contanos qué pasa (opcional).';
    const contact = document.createElement('input'); contact.type = 'email'; contact.maxLength = 200; contact.autocomplete = 'email'; contact.style.cssText = field;
    contact.placeholder = 'Tu mail para que te contactemos (opcional)'; contact.value = (ME.mail && ME.mail.verified && ME.mail.address) || '';
    const finish = () => { document.getElementById('crix-report-box')?.remove(); };
    const send = button('Enviar denuncia', 'btn-red', async () => {
      send.disabled = true;
      const evidence = imgRow && imgRow.c.checked ? ctx.image : undefined;
      const r = await call('/api/reports', { type:'message', id:ctx.cid + '|' + ctx.mid, reason:sel.value, detail:txt.value, contact:contact.value.trim(), evidence, chat:{ transcript:pick() } });
      if (!r.ok) { send.disabled = false; return showToast(r.err || 'No se pudo enviar'); }
      finish();
      if (blockRow.c.checked && other.id && window.crixBlockUser) await window.crixBlockUser(other.id, { quiet:true });
      if (r.repeated) return showToast('Ya lo habías denunciado');
      crixSent('Enviado');
    });
    const onlyBlock = button('🚫 Solo bloquear, sin denunciar', 'btn-g', async () => { finish(); if (window.crixBlockUser) await window.crixBlockUser(other.id); });
    el.append(note, sel, preview);
    if (ctxRow) el.append(ctxRow.l);
    if (imgRow) el.append(imgRow.l);
    el.append(blockRow.l, txt, contact, send, onlyBlock, button('Cancelar', 'btn-g', finish));
  };

  // Denuncia de la voz de una persona en una partida (chat de voz cifrado de punta a punta).
  // ctx = { mapId, instanceId, uid, name, build():Promise<{gen,frames,seals}>, block(uid, opts) }
  // El audio de esa persona (≤ 30 s) se descifra un momento en este dispositivo y llega a Crix sellado: solo Crix lo puede abrir.
  window.crixReportVoice = function (ctx) {
    if (!ME) return showToast('Iniciá sesión para denunciar');
    const el = box('🚩 Denunciar voz');
    const note = document.createElement('div');
    note.style.cssText = 'font-size:12px;color:var(--text2);margin-bottom:8px;line-height:1.5';
    note.textContent = '🔐 El chat de voz es cifrado de punta a punta. Para denunciar, lo que dijo ' + ctx.name + ' en los últimos 30 segundos se descifra un momento en tu dispositivo y llega a Crix, sellado para que solo Crix lo pueda escuchar. No sale nada más de la partida (ni la voz de otras personas ni la tuya).';
    const sel = document.createElement('select'); sel.style.cssText = field;
    for (const [k, v] of Object.entries(REASONS)) sel.add(new Option(v, k));
    const blockRow = document.createElement('label'); blockRow.style.cssText = 'display:flex;gap:8px;align-items:center;font-size:13px;margin:6px 0;cursor:pointer';
    const blockCb = document.createElement('input'); blockCb.type = 'checkbox'; blockRow.append(blockCb, '🚫 También bloquear a esta persona');
    const txt = document.createElement('textarea'); txt.style.cssText = field; txt.maxLength = 500; txt.rows = 2; txt.placeholder = 'Contanos qué pasa (opcional).';
    const contact = document.createElement('input'); contact.type = 'email'; contact.maxLength = 200; contact.autocomplete = 'email'; contact.style.cssText = field;
    contact.placeholder = 'Tu mail para que te contactemos (opcional)'; contact.value = (ME.mail && ME.mail.verified && ME.mail.address) || '';
    const send = button('Enviar denuncia', 'btn-red', async () => {
      send.disabled = true;
      let clip;
      try { clip = await ctx.build(); } catch (e) { send.disabled = false; return showToast(e.message || 'No se pudo preparar el audio'); }
      const r = await call('/api/reports', { type:'voice', id:ctx.mapId + '|' + ctx.instanceId + '|' + ctx.uid, reason:sel.value, detail:txt.value, contact:contact.value.trim(), voiceClip:clip });
      if (!r.ok) { send.disabled = false; return showToast(r.err || 'No se pudo enviar'); }
      document.getElementById('crix-report-box')?.remove();
      if (blockCb.checked && ctx.block) await ctx.block(ctx.uid, { quiet:true });
      if (r.repeated) return showToast('Ya lo habías denunciado');
      crixSent('Enviado');
    });
    el.append(note, sel, blockRow, txt, contact, send, button('Cancelar', 'btn-g', () => document.getElementById('crix-report-box').remove()));
  };

  // Admin: escucha el clip de una denuncia de voz. Se descifra un momento (en el servidor, si tiene la clave privada de moderación,
  // o en este navegador con la clave que elijas) y no se guarda descifrado. Cada apertura queda registrada.
  async function openVoiceClip(x, status) {
    status.textContent = '⏳ Descifrando…';
    try {
      let out = await call('/api/admin/reports/' + encodeURIComponent(x.id) + '/voice?open=1');
      if (!out.ok) {
        const enc = await call('/api/admin/reports/' + encodeURIComponent(x.id) + '/voice');
        if (!enc.ok) { status.textContent = enc.err || 'No se pudo abrir'; return; }
        status.textContent = 'El servidor no tiene la clave de moderación. Elegí tu archivo de clave privada (JSON):';
        const f = document.createElement('input'); f.type = 'file'; f.accept = '.json,application/json'; f.style.cssText = 'display:block;margin:6px 0;font-size:13px;color:var(--text)';
        status.append(f);
        f.onchange = async () => {
          try { out = await CrixVoice.openClipLocal(enc.clip, JSON.parse(await f.files[0].text())); }
          catch (_) { status.textContent = 'No se pudo abrir con esa clave.'; return; }
          f.remove(); playOut(out);
        };
        return;
      }
      playOut(out);
    } catch (_) { status.textContent = 'No se pudo abrir el clip'; }
    function playOut(o) {
      if (!o.frames.length) { status.textContent = 'No se pudo descifrar ningún paquete (' + o.bad + ' con error).'; return; }
      const secs = CrixVoice.playClip(o.frames, o.rate);
      status.textContent = '🔊 Reproduciendo ' + secs.toFixed(1) + ' s' + (o.bad ? ' (' + o.bad + ' paquetes no se pudieron abrir)' : '') + '. Se descifra en memoria y no se guarda.';
      status.append(button('⏹ Parar', 'btn-g', () => { CrixVoice.stopClip(); status.textContent = 'Detenido.'; }));
    }
  }

  window.crixReportsPanel = async function () {
    const r = await call('/api/admin/reports');
    if (!r.ok) return showToast(r.err || 'No se pudo cargar');
    const el = box('🚩 Denuncias');
    if (!r.reports.length) el.textContent = 'No hay denuncias.';
    for (const x of r.reports) {
      const card = document.createElement('div');
      card.style.cssText = 'border-top:1px solid var(--border);padding:10px 0;font-size:13px;white-space:pre-wrap;word-break:break-word';
      const state = !x.exists ? 'Borrado' : x.hidden ? 'Oculto' : x.status === 'open' ? 'PENDIENTE' : 'Revisada';
      card.textContent = `${state} · ${TYPES[x.type]}: ${x.label}\nMotivo: ${REASONS[x.reason] || 'Motivo retirado'}${x.evidence ? ' · 📎 con adjunto' : ''}${x.emailed ? ' · ✉️ enviada por mail' : ''}${x.detail ? '\n' + x.detail : ''}${x.adultReason ? '\n+18, motivo declarado por el creador: ' + x.adultReason : ''}\nDenunció: ${x.reporterName} · ID: ${x.targetId}\n`;
      if (x.chat) {
        const fmt = t => t ? new Date(t).toLocaleString('es-AR', { dateStyle:'short', timeStyle:'short' }) : '?';
        card.append('\n💬 Conversación (la informó el denunciante; no se puede verificar):\n' + x.chat.transcript.map(m => `[${fmt(m.t)}] ${m.fromName || m.from}: ${m.text}`).join('\n') + '\nHuella del mensaje cifrado guardado: ' + String(x.chat.msgHash || '').slice(0, 16) + '…\n');
      }
      if (x.voice) {
        const fmt = t => t ? new Date(t).toLocaleString('es-AR', { dateStyle:'short', timeStyle:'medium' }) : '?';
        card.append('\n🎙️ Clip de voz CIFRADO de ' + (x.voice.spanMs / 1000).toFixed(1) + ' s (' + fmt(x.voice.from) + '). El servidor comprobó que es real y de esa persona.\n');
        if (x.voiceAccess && x.voiceAccess.length) card.append('Abierto por: ' + x.voiceAccess.map(a => a.name + ' (' + fmt(Date.parse(a.at)) + ')').join(', ') + '\n');
        const vs = document.createElement('div'); vs.style.cssText = 'font-size:12px;color:var(--text2);margin:4px 0';
        card.append(button('🎧 Escuchar (se descifra un momento)', 'btn-p', () => openVoiceClip(x, vs)), vs);
      }
      let replyBox = null;
      if (x.status === 'open') {
        replyBox = document.createElement('textarea'); replyBox.style.cssText = field + ';margin-top:8px'; replyBox.rows = 2; replyBox.maxLength = 1000;
        replyBox.placeholder = 'Mensaje para ' + x.reporterName + ' (opcional): le llega por mail con lo que se decidió';
        card.append(replyBox);
      } else if (x.reply) card.append('Respuesta enviada: ' + x.reply + '\n');
      const act = async action => {
        const a = await call('/api/admin/reports/' + encodeURIComponent(x.id), { action, reply: replyBox ? replyBox.value : '' });
        if (!a.ok) return showToast(a.err || 'Error');
        showToast(a.emailed ? '✉️ Respuesta enviada por mail' : a.failed ? '⚠️ Resuelta, pero no se pudo mandar el mail' : 'Resuelta');
        crixReportsPanel();
      };
      if (x.exists && x.type !== 'user' && x.type !== 'message' && x.type !== 'voice') card.append(x.hidden ? button('Volver a mostrar', 'btn-g', () => act('restore')) : button('Ocultar', 'btn-red', () => act('hide')));
      if (x.status === 'open') card.append(button('Descartar', 'btn-g', () => act('dismiss')));
      if (x.exists) card.append(button('Banear autor', 'btn-g', () => { document.getElementById('crix-report-box').remove(); banUser(x.authorId); }));
      el.append(card);
    }
    el.append(button('Cerrar', 'btn-g', () => document.getElementById('crix-report-box').remove()));
  };

  window.crixAppealsPanel = async function () {
    const r = await call('/api/admin/appeals');
    if (!r.ok) return showToast(r.err || 'No se pudo cargar');
    const el = box('📨 Apelaciones');
    if (!r.appeals.length) el.textContent = 'No hay apelaciones.';
    const STATE = { open:'PENDIENTE', accepted:'Aceptada', rejected:'Rechazada' };
    for (const x of r.appeals) {
      const card = document.createElement('div');
      card.style.cssText = 'border-top:1px solid var(--border);padding:10px 0;font-size:13px;white-space:pre-wrap;word-break:break-word';
      card.textContent = `${STATE[x.status] || x.status} · ${x.username}${x.stillBanned ? '' : ' (ya no está baneado)'}\nBan: ${x.ban.reason || 'sin motivo'}${x.ban.permanent ? ' · permanente' : x.ban.until ? ' · hasta ' + new Date(x.ban.until).toLocaleString('es-AR') : ''}\n\n${x.message}\n\nResponder a: ${x.email}${x.emailed ? ' · ✉️ avisada al equipo' : ''}\n`;
      if (x.status === 'open') {
        const reply = document.createElement('textarea'); reply.style.cssText = field + ';margin-top:8px'; reply.rows = 3; reply.maxLength = 2000;
        reply.placeholder = 'Respuesta para ' + x.username + ' (le llega por mail; obligatoria si rechazás)';
        const act = async action => {
          const a = await call('/api/admin/appeals/' + encodeURIComponent(x.id), { action, reply:reply.value });
          if (!a.ok) return showToast(a.err || 'Error');
          showToast(a.emailed ? '✉️ Respuesta enviada por mail' : '⚠️ Resuelta, pero no se pudo mandar el mail');
          crixAppealsPanel();
        };
        card.append(reply, button('Aceptar y desbanear', 'btn-p', () => act('accept')), button('Rechazar', 'btn-red', () => act('reject')));
      } else if (x.reply) card.append('Respuesta: ' + x.reply + '\n');
      el.append(card);
    }
    el.append(button('Cerrar', 'btn-g', () => document.getElementById('crix-report-box').remove()));
  };
})();

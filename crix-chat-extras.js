// Responder, editar, borrar, reaccionar, fijar, buscar y «escribiendo…». Las acciones viajan cifradas como un mensaje más.
(() => {
  const css = document.createElement('style');
  css.textContent = `.cx-q{font-size:11px;opacity:.7;border-left:2px solid var(--acc);padding-left:6px;margin:2px 0}.cx-r{font-size:12px}.cx-r button,.cx-menu button,#cx-reply button{font:inherit;color:inherit;background:#8882;border:0;border-radius:8px;padding:4px 8px;margin:2px;cursor:pointer}
  #cx-reply,#cx-search{font:inherit;font-size:12px;color:inherit;padding:6px 10px}#cx-search{background:transparent;border:0;border-bottom:1px solid var(--border)}#cx-pins{position:sticky;top:0;background:var(--bg2);border-radius:8px;padding:6px 10px;font-size:12px;cursor:pointer;z-index:1}`;
  document.head.append(css);
  const $ = id => document.getElementById(id);
  let view = new Map(), mod = false, reply = null;
  const label = c => !c ? 'Mensaje' : c.text || { audio:'🎤 Audio', image:'📷 Foto', gif:'GIF', sticker:'Sticker', file:'📎 ' + (c.filename || 'Archivo') }[c.type] || 'Mensaje';
  // list: [{ id, from, t, name, content }]
  function render(list, canModerate) {
    view = new Map(); mod = !!canModerate;
    for (const m of list) {
      const c = m.content;
      if (c?.type !== 'op') { view.set(m.id, { ...m, reacts:{} }); continue; }
      const x = view.get(c.ref); if (!x) continue;
      if (c.op === 'react') { const s = new Set(x.reacts[c.emoji]); s.has(m.from) ? s.delete(m.from) : s.add(m.from); x.reacts[c.emoji] = [...s]; }
      else if (c.op === 'pin') x.pinned = !x.pinned;
      else if (c.op === 'edit' && m.from === x.from) { x.content = { ...x.content, text:String(c.text) }; x.edited = true; }
      else if (c.op === 'del' && (m.from === x.from || mod)) view.delete(c.ref);
    }
    const all = [...view.values()], pin = all.filter(x => x.pinned).pop();
    return (pin ? `<div id="cx-pins" onclick="cxGo('${htmlAttr(pin.id)}')">📌 ${esc(label(pin.content))}</div>` : '') + all.map(x => {
      const me = x.from === ME.id, side = me ? 'me' : 'other', q = x.content?.reply;
      const reacts = Object.entries(x.reacts).filter(([, u]) => u.length).map(([e, u]) => `<button onclick="cxAct('react','${htmlAttr(x.id)}','${esc(e)}')">${esc(e)} ${u.length}</button>`).join('');
      return `<div class="mb-wrap ${side}" data-mid="${htmlAttr(x.id)}">${!me && x.name ? `<div class="mb-time">${esc(x.name)}</div>` : ''}${q ? `<div class="cx-q">${esc(q.text)}</div>` : ''}${chatContentHtml(x.content, side)}${reacts ? `<div class="cx-r">${reacts}</div>` : ''}<div class="mb-time">${new Date(x.t).toLocaleTimeString('es-AR', { hour:'2-digit', minute:'2-digit' })}${x.edited ? ' · editado' : ''} <button type="button" class="mb-more" aria-label="Más opciones" onclick="cxMenu(this)">⋯</button></div></div>`;
    }).join('');
  }
  window.cxGo = id => document.querySelector(`#msg-messages [data-mid="${CSS.escape(id)}"]`)?.scrollIntoView({ block:'center' });
  window.cxMenu = btn => {
    const wrap = btn.closest('.mb-wrap'), id = wrap.dataset.mid, x = view.get(id), old = wrap.querySelector('.cx-menu');
    if (old || !x) return old?.remove();
    const me = x.from === ME.id, box = document.createElement('div'); box.className = 'cx-menu';
    const add = (text, fn) => box.append(Object.assign(document.createElement('button'), { textContent:text, onclick:fn }));
    ['👍','❤️','😂','😮','😢'].forEach(e => add(e, () => cxAct('react', id, e)));
    add('Responder', () => cxAct('reply', id)); add(x.pinned ? 'Desfijar' : 'Fijar', () => cxAct('pin', id));
    if (me && x.content?.text) add('Editar', () => cxAct('edit', id));
    if (me || mod) add('Borrar', () => cxAct('del', id));
    if (!me && !activeConvId.startsWith('sp:')) add('Denunciar', () => chatMsgMenu(id));
    wrap.append(box);
  };
  function cancelReply() { reply = null; $('cx-reply')?.remove(); }
  window.cxAct = async (op, ref, emoji) => {
    const x = view.get(ref), cid = activeConvId; if (!x) return;
    if (op === 'reply') {
      cancelReply(); reply = { cid, ref, text:label(x.content).slice(0, 80) };
      const bar = document.createElement('div'); bar.id = 'cx-reply'; bar.textContent = '↩ ' + reply.text;
      bar.append(Object.assign(document.createElement('button'), { textContent:'✕', onclick:cancelReply }));
      $('msg-input-area').prepend(bar); return $('msg-text').focus();
    }
    const msg = { type:'op', op, ref, emoji };
    if (op === 'edit') { msg.text = prompt('Editar mensaje', x.content.text)?.trim(); if (!msg.text) return; }
    if (op === 'del' && !confirm('¿Borrar este mensaje para todos?')) return;
    try {
      await pushMsg(cid, msg);
      if (op === 'del') {
        const [, id, rid] = cid.split(':');
        await apiRequest(rid ? `/api/spaces/${id}/rooms/${rid}/msg/${ref}` : `/api/convs/${encodeURIComponent(cid)}/msg/${ref}`, { method:'DELETE' });
      }
    } catch (e) { showToast(e.message); }
  };
  // Agrega la cita pendiente al próximo mensaje de ese chat.
  window.cxOutgoing = (cid, msg) => {
    if (msg.type === 'op' || reply?.cid !== cid) return msg;
    const out = { ...msg, reply:{ ref:reply.ref, text:reply.text } }; cancelReply(); return out;
  };
  // «Escribiendo…»
  let sent = 0, timer, bound;
  $('msg-text').addEventListener('input', () => {
    if (!activeConvId || !socket || Date.now() - sent < 2000) return;
    sent = Date.now(); socket.emit('chat_typing', { cid:activeConvId });
  });
  setInterval(() => {
    if (reply && reply.cid !== activeConvId) cancelReply();
    if (!socket || socket === bound) return; bound = socket;
    bound.on('chat_typing', ({ cid, name }) => {
      const sub = $('msg-hd-sub'); if (cid !== activeConvId || !sub) return;
      sub.dataset.base ||= sub.textContent; sub.textContent = name + ' está escribiendo…';
      clearTimeout(timer); timer = setTimeout(() => { if (sub.textContent.endsWith('escribiendo…')) sub.textContent = sub.dataset.base; delete sub.dataset.base; }, 3000);
    });
  }, 1000);
  // Búsqueda en el chat abierto
  const search = Object.assign(document.createElement('input'), { id:'cx-search', type:'search', placeholder:'🔍 Buscar en este chat' });
  const filter = () => { const q = search.value.toLowerCase(); document.querySelectorAll('#msg-messages .mb-wrap').forEach(n => { n.style.display = n.textContent.toLowerCase().includes(q) ? '' : 'none'; }); };
  search.oninput = filter; $('msg-messages').before(search);
  new MutationObserver(filter).observe($('msg-messages'), { childList:true });
  window.cxRender = render;
})();

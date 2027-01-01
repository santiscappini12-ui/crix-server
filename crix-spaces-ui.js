// Interfaz de grupos, servidores y canales. La voz sigue aunque cierres el panel y te pongas a jugar.
(() => {
  const css = document.createElement('style');
  css.textContent = `.sp-bar{display:flex;flex-wrap:wrap;gap:6px;padding:8px}.sp-bar button,#msg-messages>button,#msg-messages div>button,.sp button{font:inherit;font-size:12px;color:inherit;background:#8882;border:0;border-radius:8px;padding:6px 10px;cursor:pointer}
  .sp{position:fixed;z-index:2147483000;background:var(--bg2,#14171f);color:var(--text,#eee);border:1px solid #8884;border-radius:10px}
  #sp-voice{left:12px;bottom:76px;padding:8px;max-width:70vw}#sp-voice video{width:110px;border-radius:8px;margin:2px}#msg-messages img.sp-av{width:24px;height:24px;border-radius:50%}`;
  document.head.append(css);
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const btn = (t, fn) => el('button', { textContent:t, onclick:() => Promise.resolve(fn()).catch(e => showToast(e.message)) });
  const api = (p, method, body) => apiRequest('/api/spaces' + p, method ? { method, body } : {});
  const b64 = chatBytesToB64, raw = chatB64ToBytes, rand = n => crypto.getRandomValues(new Uint8Array(n));
  const aes = k => crypto.subtle.importKey('raw', k, 'AES-GCM', false, ['encrypt','decrypt']);
  const seal = async (key, bytes) => { const iv = rand(12); return { iv:b64(iv), ct:b64(await crypto.subtle.encrypt({ name:'AES-GCM', iv }, key, bytes)) }; };
  const open = (key, e) => crypto.subtle.decrypt({ name:'AES-GCM', iv:raw(e.iv) }, key, raw(e.ct));
  const wrap = async (uid, bytes) => { const salt = rand(16), k = await deriveChatMessageKey(await getChatPublicKey(uid), salt); return { salt:b64(salt), ...await seal(k, bytes) }; };
  const unwrap = async e => open(await deriveChatMessageKey(await getChatPublicKey(e.by), raw(e.salt)), e);
  const photo = uid => { const u = getUsers()[uid], src = u && profileAvatarSrc(u); return src ? el('img', { src, alt:'', className:'sp-av' }) : '👤 '; };
  const rawKey = async epoch => cur.plain?.[epoch] ? raw(cur.plain[epoch]) : new Uint8Array(await unwrap(cur.keys[epoch]));
  async function toggleOpen() {
    const on = !cur.open, plain = {};
    if (on) {
      if (!confirm('¿Hacerlo público? Cualquiera podrá encontrarlo, unirse solo y leer el historial, y el servidor guardará su clave.')) return;
      for (const e of new Set([...Object.keys(cur.keys), String(cur.epoch)])) plain[e] = b64(await rawKey(e));
    }
    await api(`/${cur.id}/open`, 'POST', { open:on, plain }); await load();
    if (on) await shareLink();
  }
  async function copy(link, done) {
    try { await navigator.clipboard.writeText(link); showToast(done); } catch { prompt('Copiá el enlace', link); }
  }
  const shareLink = () => copy(`${location.origin}/#unirse=${cur.slug}`, '🌐 Dirección pública copiada');
  const KIND = { group:'👥 Grupo', server:'🏠 Servidor', channel:'📢 Canal' };
  async function joinPublic(c) {
    if (!c.member) {
      if (!await initializeChatEncryption()) return;
      await api(`/${c.id}/join`, 'POST');
    }
    fetched = 0; bind(); await load(); goTab('msg'); await open_(c.id);
  }
  async function explore() {
    const results = el('div'), search = el('input', { className:'inp', placeholder:'Buscar grupos, servidores y canales' });
    let turn = 0, timer = null;
    const find = async () => {
      const mine = ++turn, list = (await api('/open?q=' + encodeURIComponent(search.value.trim()))).channels;
      if (mine !== turn) return;
      results.replaceChildren(...(list.length ? list.map(c => el('div', {}, c.photo ? el('img', { src:c.photo, alt:'', className:'sp-av' }) : '', `${KIND[c.type]} · ${c.name} (${c.count}) `,
        btn('Unirme', () => joinPublic(c)))) : [el('p', { textContent:'No encontré nada público con ese nombre.' })]));
    };
    search.oninput = () => { clearTimeout(timer); timer = setTimeout(() => find().catch(e => showToast(e.message)), 300); };
    show(el('b', { textContent:'Explorar' }), search, results); await find();
  }
  let spaces = [], cur = null, room = null, bound = null;
  const isAdmin = () => cur.owner === ME.id || cur.admins.includes(ME.id);

  async function load() {
    spaces = (await api('')).spaces; cur = spaces.find(s => s.id === cur?.id) || null;
    room = cur && (cur.rooms.find(r => r.id === room?.id) || cur.rooms[0]);
    if (cur?.stale) {   // lo hace cualquier miembro, sin esperar a un administrador
      const key = rand(32), keys = {};
      for (const m of cur.members) keys[m.id] = await wrap(m.id, key);
      // Si otro miembro llegó primero, solo se recarga.
      try { await api(`/${cur.id}/rotate`, 'POST', { epoch:cur.epoch, keys }); } catch (e) { if (e.status !== 409) throw e; }
      return load();
    }
    await draw();
  }
  async function create(type) {
    const name = prompt('Nombre'); if (!name) return;
    if (!await initializeChatEncryption()) return;
    const r = await api('', 'POST', { type, name, key:await wrap(ME.id, rand(32)) }); await load(); await open_(r.id);
  }
  async function addMember() {
    const q = (prompt('Nombre de usuario a agregar') || '').trim().toLowerCase(); if (!q) return;
    const u = Object.values(getUsers()).find(x => x.username?.toLowerCase() === q); if (!u) return showToast('No encontré ese usuario');
    await api(`/${cur.id}/members`, 'POST', { userId:u.id, key:await wrap(u.id, await rawKey(cur.epoch)) }); await load();
  }
  // ── Invitaciones ──
  const url64 = bytes => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const raw64 = t => raw(t.replace(/-/g, '+').replace(/_/g, '/'));
  async function invite() {
    const secret = rand(32), epoch = cur.epoch;
    const r = await api(`/${cur.id}/invites`, 'POST', { epoch, ...await seal(await aes(secret), await rawKey(epoch)) });
    const link = `${location.origin}/#invitar=${cur.id}.${r.invite}.${url64(secret)}`;
    try { await navigator.clipboard.writeText(link); showToast('🔗 Invitación copiada. Vale 7 días.'); }
    catch { prompt('Copiá la invitación (vale 7 días)', link); }
  }
  async function revoke() { if (!confirm('¿Anular todas las invitaciones de este chat?')) return; await api(`/${cur.id}/invites`, 'DELETE'); showToast('Invitaciones anuladas'); }
  const PENDING = 'crix_invite';
  const parseInvite = text => /invitar=([\w-]{1,60})\.([\w-]{8,40})\.([\w-]{43})/.exec(String(text || ''));
  // El enlace se guarda hasta que haya sesión, y se borra de la barra de direcciones.
  const parsePublic = text => /unirse=([a-z0-9-]{3,60})/.exec(String(text || ''));
  const parseLink = text => parseInvite(text) || parsePublic(text);
  function catchInvite() {
    const m = parseLink(location.hash); if (!m) return;
    sessionStorage.setItem(PENDING, m[0]); history.replaceState(null, '', location.pathname + location.search);
  }
  let joining = false;
  async function joinInvite() {
    const saved = sessionStorage.getItem(PENDING), m = parseInvite(saved), pub = !m && parsePublic(saved);
    if ((!m && !pub) || joining || !ME || ME.guest) return;
    joining = true;
    try {
      if (pub) {
        sessionStorage.removeItem(PENDING);
        const c = (await api('/public/' + pub[1])).space;
        if (c.member || confirm(`¿Unirte a «${c.name}»? (${c.count} integrantes)`)) await joinPublic(c);
        return;
      }
      const [, id, iid, secret] = m, info = await api(`/${id}/invites/${iid}`);
      if (!info.member) {
        const kind = { group:'al grupo', server:'al servidor', channel:'al canal' }[info.type];
        if (!confirm(`¿Unirte ${kind} «${info.name}»? (${info.count} integrantes)`)) return sessionStorage.removeItem(PENDING);
        // Sin clave de cifrado no se puede unir; no se reintenta solo para no insistir cada dos segundos.
        if (!await initializeChatEncryption()) { sessionStorage.removeItem(PENDING); return showToast('Activá el cifrado (candado del chat) y volvé a abrir la invitación.'); }
        const key = new Uint8Array(await open(await aes(raw64(secret)), info));
        await api(`/${id}/invites/${iid}`, 'POST', { key:await wrap(ME.id, key) });
      }
      sessionStorage.removeItem(PENDING); bind(); await load(); goTab('msg'); await open_(id);
    } catch (e) { sessionStorage.removeItem(PENDING); showToast(e.message); }
    finally { joining = false; }
  }
  function pasteInvite() {
    const m = parseLink(prompt('Pegá el enlace')); if (!m) return showToast('Ese enlace no sirve para unirse');
    sessionStorage.setItem(PENDING, m[0]); return joinInvite();
  }
  function changePhoto() {
    const input = el('input', { type:'file', accept:'image/*', onchange:async () => {
      const img = await createImageBitmap(input.files[0]), c = el('canvas', { width:128, height:128 }), m = Math.min(img.width, img.height);
      c.getContext('2d').drawImage(img, (img.width - m) / 2, (img.height - m) / 2, m, m, 0, 0, 128, 128);
      await api('/' + cur.id, 'PATCH', { photo:c.toDataURL('image/jpeg', .8) }); await load();
    } }); input.click();
  }
  async function newRoom() {
    const name = prompt('Nombre del canal'); if (!name) return;
    await api(`/${cur.id}/rooms`, 'POST', { name, kind:confirm('¿Canal de voz? (Cancelar = texto)') ? 'voice' : 'text',
      see:confirm('¿Visible solo para administradores?') ? 'admins' : 'all', write:confirm('¿Solo administradores escriben o hablan?') ? 'admins' : 'all' }); await load();
  }
  const $ = id => document.getElementById(id), ICON = { group:'👥', server:'🏠', channel:'📢' };
  const cid = () => `sp:${cur.id}:${room.id}`;
  function show(...kids) { $('msg-messages').replaceChildren(...kids); }
  function members() {
    show(...cur.members.map(m => el('div', {}, photo(m.id), m.username + (m.id === cur.owner ? ' (dueño)' : cur.admins.includes(m.id) ? ' (admin)' : ''),
      ...(cur.owner === ME.id && m.id !== ME.id ? [btn('Admin sí/no', async () => { await api('/' + cur.id, 'PATCH', { toggleAdmin:m.id }); await load(); members(); })] : []),
      ...(isAdmin() && m.id !== cur.owner && m.id !== ME.id ? [btn('Sacar', async () => { await api(`/${cur.id}/members/${m.id}`, 'DELETE'); await load(); })] : []))), btn('Volver', draw));
  }
  function header(on) {
    ['call-audio-btn','call-video-btn','msg-hd-menu','chat-e2ee-status','msg-hd-status'].forEach(i => { if ($(i)) $(i).style.display = on ? 'none' : ''; });
    if (!on) $('sp-bar')?.remove();
  }
  function close() { if (!cur) return; cur = room = null; header(false); }
  async function draw() {
    loadConvList();
    if (!cur || activeConvId !== cid()) return;
    header(true); const at = cid();
    $('msg-hd-av').textContent = ICON[cur.type]; $('msg-hd-name').textContent = cur.name;
    $('msg-hd-sub').textContent = `${cur.members.length} integrantes · cifrado`;
    let bar = $('sp-bar'); if (!bar) { bar = el('div', { id:'sp-bar', className:'sp-bar' }); $('msg-header').after(bar); }
    bar.replaceChildren(...(cur.type === 'server' ? cur.rooms.map(r => btn((r.kind === 'voice' ? '🔊 ' : '# ') + r.name, () => open_(cur.id, r.id))) : []),
      btn('Integrantes', members), btn('Salir', async () => { if (confirm('¿Salir?')) { await api(`/${cur.id}/members/${ME.id}`, 'DELETE'); close(); activeConvId = window._activeConvId = null; show(); $('msg-hd-name').textContent = 'Seleccioná un chat'; await load(); } }),
      ...(isAdmin() ? [btn('🔗 Invitar', invite), btn('Anular enlaces', revoke), btn('Agregar', addMember), btn('Foto', changePhoto), ...(cur.type === 'server' ? [btn('+ Canal', newRoom)] : [])] : []),
      ...(isAdmin() ? [btn(cur.open ? '🌐 Público: sí' : '🔒 Público: no', toggleOpen)] : []),
      ...(cur.open ? [btn('🌐 Dirección', shareLink)] : []));
    const input = $('msg-input-area'), canWrite = room.write !== 'admins' || isAdmin();
    input.style.display = room.kind !== 'voice' && canWrite ? '' : 'none';
    if (room.kind === 'voice') return show(btn('Entrar con voz', () => join(false)), btn('Entrar con video', () => join(true)));
    const msgs = (await api(`/${cur.id}/rooms/${room.id}`)).msgs, keys = {}, list = [];
    for (const m of msgs) {
      let content = { text:'🔒 Mensaje anterior a que entraras' };
      try {
        keys[m.epoch] ||= await aes(await rawKey(m.epoch));
        const plain = new TextDecoder().decode(await open(keys[m.epoch], m));
        content = { text:plain };   // los mensajes viejos son texto suelto
        if (plain.startsWith(TAG)) content = JSON.parse(plain.slice(TAG.length));
      } catch {}
      list.push({ id:m.id, from:m.from, t:m.t, content, name:cur.members.find(x => x.id === m.from)?.username || getUsers()[m.from]?.username || 'Usuario' });
    }
    if (activeConvId !== at) return;
    cur.unread = 0;
    $('msg-messages').innerHTML = window.cxRender(list, isAdmin()) || (canWrite ? '' : 'Solo publican los administradores.');
    $('msg-messages').scrollTop = $('msg-messages').scrollHeight;
  }
  const TAG = '\u0001crx1:';
  async function send(target, payload) {
    const [, id, rid] = target.split(':');
    const post = async () => {
      const s = spaces.find(x => x.id === id); if (!s) throw new Error('Ya no estás en este chat');
      const epoch = s.epoch, k = s.plain?.[epoch] ? raw(s.plain[epoch]) : new Uint8Array(await unwrap(s.keys[epoch]));
      await api(`/${id}/rooms/${rid}`, 'POST', { epoch, silent:payload.type === 'op', ...await seal(await aes(k), new TextEncoder().encode(TAG + JSON.stringify(payload))) });
    };
    try { await post(); } catch (e) { if (e.status !== 409) throw e; await load(); await post(); }
    await load();
  }
  async function open_(id, rid) {
    if (!await initializeChatEncryption()) return;
    cur = spaces.find(s => s.id === id); if (!cur) return;
    room = cur.rooms.find(r => r.id === rid) || cur.rooms[0];
    activeConvId = window._activeConvId = cid(); window._activeChatUserId = null;
    await load();
  }
  function rows() {
    refresh();
    return spaces.map(s => ({ t:s.last || 0, html:`<div class="msg-conv ${cur?.id === s.id ? 'active' : ''}" onclick="crixSpaces.open('${esc(s.id)}')"><div class="conv-av">${s.photo ? `<img src="${esc(s.photo)}" alt="" style="width:100%;height:100%;border-radius:50%">` : ICON[s.type]}</div><div class="conv-info"><div class="conv-name">${esc(s.name)}</div><div class="conv-last">${ICON[s.type]} ${{ group:'Grupo', server:'Servidor', channel:'Canal' }[s.type]}</div>${s.unread ? `<div class="unread-badge">${s.unread}</div>` : ''}</div></div>` }));
  }
  const actions = () => `<div class="sp-bar">${[['group','+ Grupo'],['server','+ Servidor'],['channel','+ Canal']].map(([t, l]) => `<button onclick="crixSpaces.create('${t}')">${l}</button>`).join('')}<button onclick="crixSpaces.explore()">🔍 Explorar</button><button onclick="crixSpaces.paste()">🔗 Tengo un enlace</button></div>`;
  let fetched = 0;
  function refresh() {
    if (!ME || ME.guest || Date.now() - fetched < 15000) return;
    fetched = Date.now(); bind();
    api('').then(r => { spaces = r.spaces; loadConvList(); }).catch(() => {});
  }

  // ── Voz y video (malla WebRTC) ──
  let stream = null, box = null; const peers = new Map();
  function drop(id) { const p = peers.get(id); if (p) { p.pc.close(); p.video.remove(); peers.delete(id); } }
  function hang() { bound?.emit('voice_space_leave'); [...peers.keys()].forEach(drop); stream?.getTracks().forEach(t => t.stop()); box?.remove(); stream = box = null; }
  async function peer(id) {
    if (peers.has(id)) return peers.get(id);
    const ice = await callIceServers();
    if (peers.has(id)) return peers.get(id);
    const pc = new RTCPeerConnection({ iceServers:ice }), video = el('video', { autoplay:true, playsInline:true }), p = { pc, video, ice:[] };
    peers.set(id, p); box.append(video);
    stream.getTracks().forEach(t => pc.addTrack(t, stream));
    pc.ontrack = e => { video.srcObject = e.streams[0]; };
    pc.onicecandidate = e => e.candidate && bound.emit('voice_space_signal', { to:id, data:{ candidate:e.candidate } });
    return p;
  }
  async function describe(id, pc, type) { await pc.setLocalDescription(type === 'offer' ? await pc.createOffer() : await pc.createAnswer()); bound.emit('voice_space_signal', { to:id, data:{ sdp:pc.localDescription } }); }
  let queue = Promise.resolve();
  async function signal({ from, data }) {
    if (!stream) return;
    const p = await peer(from);
    if (data.sdp) { await p.pc.setRemoteDescription(data.sdp); for (const c of p.ice.splice(0)) await p.pc.addIceCandidate(c); if (data.sdp.type === 'offer') await describe(from, p.pc, 'answer'); }
    else if (p.pc.remoteDescription) await p.pc.addIceCandidate(data.candidate); else p.ice.push(data.candidate);
  }
  function bind() {
    if (!socket || socket === bound) return;
    bound = socket;
    bound.on('space_update', d => { if (!d.rid || (d.id === cur?.id && d.rid === room?.id)) load().catch(() => {}); else { fetched = 0; refresh(); } });
    bound.on('voice_space_signal', m => { queue = queue.then(() => signal(m)).catch(e => console.warn(e)); });
    bound.on('voice_space_left', m => drop(m.peer));
    bound.on('disconnect', hang);
  }
  async function join(video) {
    bind(); if (!bound) return showToast('Sin conexión');
    hang(); stream = await navigator.mediaDevices.getUserMedia({ audio:{ echoCancellation:true, noiseSuppression:true }, video });
    box = el('div', { id:'sp-voice', className:'sp' }, el('div', { textContent:'🔊 ' + cur.name + ' / ' + room.name }),
      btn('Micrófono', () => stream.getAudioTracks().forEach(t => { t.enabled = !t.enabled; showToast(t.enabled ? 'Micrófono activado' : 'Silenciado'); })),
      ...(video ? [btn('Cámara', () => stream.getVideoTracks().forEach(t => { t.enabled = !t.enabled; }))] : []), btn('Colgar', hang));
    if (video) box.append(el('video', { autoplay:true, muted:true, playsInline:true, srcObject:stream }));
    document.body.append(box);
    bound.emit('voice_space_join', { id:cur.id, rid:room.id }, async r => {
      if (!r?.ok) { showToast(r?.err || 'No se pudo entrar'); return hang(); }
      for (const id of r.peers) await describe(id, (await peer(id)).pc, 'offer');
    });
  }
  const safe = fn => (...a) => Promise.resolve(fn(...a)).catch(e => showToast(e.message));
  window.crixSpaces = { rows, actions, close, send, open:safe(open_), create:safe(create), explore:safe(explore), paste:safe(pasteInvite) };
  catchInvite();
  addEventListener('hashchange', () => { catchInvite(); joinInvite(); });
  setInterval(joinInvite, 2000);
  setInterval(bind, 3000);
})();

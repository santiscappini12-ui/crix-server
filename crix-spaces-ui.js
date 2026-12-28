// Interfaz de grupos, servidores y canales. La voz sigue aunque cierres el panel y te pongas a jugar.
(() => {
  const css = document.createElement('style');
  css.textContent = `.sp{position:fixed;z-index:2147483000;background:var(--bg2,#14171f);color:var(--text,#eee);border:1px solid #8884;border-radius:10px}
  #sp-open{right:12px;bottom:76px;padding:10px}#sp-panel{inset:4vh 3vw;display:flex;overflow:hidden}#sp-side{width:34%;max-width:250px;overflow:auto;border-right:1px solid #8884;padding:8px}
  #sp-main{flex:1;display:flex;flex-direction:column;min-width:0;padding:8px}#sp-log{flex:1;overflow:auto}.sp button,.sp input{font:inherit;color:inherit;background:#8882;border:0;border-radius:8px;padding:7px 9px;margin:2px;cursor:pointer}
  #sp-side button{display:block;width:100%;text-align:left}.sp img{width:28px;height:28px;border-radius:50%;object-fit:cover;vertical-align:middle;margin-right:6px}
  #sp-voice{left:12px;bottom:76px;padding:8px;max-width:70vw}#sp-voice video{width:110px;border-radius:8px;margin:2px}`;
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
  const photo = uid => { const u = getUsers()[uid], src = u && profileAvatarSrc(u); return src ? el('img', { src, alt:'' }) : '👤 '; };
  const rawKey = async epoch => cur.plain?.[epoch] ? raw(cur.plain[epoch]) : new Uint8Array(await unwrap(cur.keys[epoch]));
  async function toggleOpen() {
    const on = !cur.open, plain = {};
    if (on) {
      if (!confirm('¿Permitir que cualquiera se una solo? El canal pasa a ser público y el servidor guarda su clave.')) return;
      for (const e of new Set([...Object.keys(cur.keys), String(cur.epoch)])) plain[e] = b64(await rawKey(e));
    }
    await api(`/${cur.id}/open`, 'POST', { open:on, plain }); await load();
  }
  async function explore() {
    const list = (await api('/open')).channels;
    main.replaceChildren(el('b', { textContent:'Canales abiertos' }), ...(list.length ? list.map(c => el('div', {}, c.photo ? el('img', { src:c.photo, alt:'' }) : '📢 ', `${c.name} (${c.count}) `,
      btn('Unirme', async () => { await api(`/${c.id}/join`, 'POST'); cur = { id:c.id }; await load(); }))) : [el('p', { textContent:'Todavía no hay canales abiertos.' })]));
  }
  let spaces = [], cur = null, room = null, panel, side, main, bound = null;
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
    const r = await api('', 'POST', { type, name, key:await wrap(ME.id, rand(32)) }); cur = { id:r.id }; await load();
  }
  async function addMember() {
    const q = (prompt('Nombre de usuario a agregar') || '').trim().toLowerCase(); if (!q) return;
    const u = Object.values(getUsers()).find(x => x.username?.toLowerCase() === q); if (!u) return showToast('No encontré ese usuario');
    await api(`/${cur.id}/members`, 'POST', { userId:u.id, key:await wrap(u.id, await rawKey(cur.epoch)) }); await load();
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
  function members() {
    main.replaceChildren(...cur.members.map(m => el('div', {}, photo(m.id), m.username + (m.id === cur.owner ? ' (dueño)' : cur.admins.includes(m.id) ? ' (admin)' : ''),
      ...(cur.owner === ME.id && m.id !== ME.id ? [btn('Admin sí/no', async () => { await api('/' + cur.id, 'PATCH', { toggleAdmin:m.id }); await load(); members(); })] : []),
      ...(isAdmin() && m.id !== cur.owner && m.id !== ME.id ? [btn('Sacar', async () => { await api(`/${cur.id}/members/${m.id}`, 'DELETE'); await load(); })] : []))), btn('Volver', draw));
  }
  async function draw() {
    if (!panel) return;
    side.replaceChildren(btn('✕ Cerrar', () => { panel.remove(); panel = null; }), btn('+ Grupo', () => create('group')), btn('+ Servidor', () => create('server')), btn('+ Canal', () => create('channel')), btn('🔍 Explorar canales', explore),
      ...spaces.map(s => { const b = btn(s.name, () => { cur = s; room = s.rooms[0]; return load(); }); b.prepend(s.photo ? el('img', { src:s.photo, alt:'' }) : { group:'👥 ', server:'🏠 ', channel:'📢 ' }[s.type]); return b; }));
    if (!cur) return main.replaceChildren('Elegí o creá un grupo, servidor o canal.');
    const head = el('div', {}, el('b', { textContent:cur.name }), btn('Integrantes', members), btn('Salir', async () => { if (confirm('¿Salir?')) { await api(`/${cur.id}/members/${ME.id}`, 'DELETE'); cur = null; await load(); } }));
    if (isAdmin()) head.append(btn('Agregar', addMember), btn('Foto', changePhoto), ...(cur.type === 'server' ? [btn('+ Canal', newRoom)] : []));
    if (isAdmin() && cur.type === 'channel') head.append(btn(cur.open ? 'Unirse solo: sí' : 'Unirse solo: no', toggleOpen));
    const tabs = el('div', {}, ...(cur.type === 'server' ? cur.rooms.map(r => btn((r.kind === 'voice' ? '🔊 ' : '# ') + r.name, () => { room = r; return draw(); })) : []));
    if (room.kind === 'voice') return main.replaceChildren(head, tabs, btn('Entrar con voz', () => join(false)), btn('Entrar con video', () => join(true)));
    const log = el('div', { id:'sp-log' }), at = `${cur.id}/${room.id}`, msgs = (await api(`/${cur.id}/rooms/${room.id}`)).msgs, keys = {};
    for (const m of msgs) {
      let body = '🔒 Mensaje anterior a que entraras';
      try { keys[m.epoch] ||= await aes(await rawKey(m.epoch)); body = new TextDecoder().decode(await open(keys[m.epoch], m)); } catch {}
      log.append(el('p', {}, photo(m.from), el('b', { textContent:(cur.members.find(x => x.id === m.from)?.username || getUsers()[m.from]?.username || 'Usuario') + ': ' }), body));
    }
    if (at !== `${cur?.id}/${room?.id}`) return;
    const inp = el('input', { placeholder:'Mensaje cifrado', style:'flex:1' });
    const send = async () => { const t = inp.value.trim(); if (!t) return; inp.value = '';
      const post = async () => api(`/${cur.id}/rooms/${room.id}`, 'POST', { epoch:cur.epoch, ...await seal(await aes(await rawKey(cur.epoch)), new TextEncoder().encode(t)) });
      try { await post(); } catch (e) { if (e.status !== 409) { inp.value = t; throw e; } await load(); await post(); await load(); } };
    inp.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') send().catch(x => showToast(x.message)); };
    const canWrite = room.write !== 'admins' || isAdmin();
    main.replaceChildren(head, tabs, log, canWrite ? el('div', { style:'display:flex' }, inp, btn('Enviar', send)) : 'Solo publican los administradores.');
    log.scrollTop = log.scrollHeight;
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
    bound.on('space_update', d => { if (panel && (!d.rid || (d.id === cur?.id && d.rid === room?.id))) load().catch(() => {}); });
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
      panel?.remove(); panel = null;
    });
  }
  const opener = el('button', { id:'sp-open', className:'sp', textContent:'👥 Grupos', onclick:async () => {
    if (!ME || ME.guest) return showToast('Iniciá sesión');
    if (panel || !await initializeChatEncryption()) return;
    bind(); side = el('div', { id:'sp-side' }); main = el('div', { id:'sp-main' }); panel = el('div', { id:'sp-panel', className:'sp' }, side, main); document.body.append(panel);
    load().catch(e => showToast(e.message));
  } });
  document.body.append(opener);
  setInterval(bind, 3000);
})();

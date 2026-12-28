// Grupos, servidores y canales. El servidor solo guarda mensajes cifrados y la clave de cada espacio envuelta para cada miembro.
const crypto = require('crypto');
module.exports = ({ app, io, getDB, saveDB, requireAuth, isBlockedPair, notifyPush }) => {
  const all = () => (getDB().spaces ||= {});
  const admin = (s, u) => s.owner === u || s.admins.includes(u);
  const sees = (s, r, u) => s.members.includes(u) && (r.see !== 'admins' || admin(s, u));
  const env = (e, by) => e && ['salt','iv','ct'].every(k => typeof e[k] === 'string' && e[k].length < 200) ? { by, salt:e.salt, iv:e.iv, ct:e.ct } : null;
  const sockets = id => [...io.sockets.sockets.values()].filter(k => k.data.user?.id === id);
  const notify = (s, data = {}, only = s.members) => only.forEach(u => sockets(u).forEach(k => k.emit('space_update', { id:s.id, ...data })));
  const text = (v, n) => String(v || '').trim().slice(0, n);
  const view = (s, u) => ({ id:s.id, type:s.type, name:s.name, photo:s.photo, owner:s.owner, admins:s.admins, epoch:s.epoch, stale:s.stale, open:!!s.open, plain:s.plain,
    members:s.members.map(id => ({ id, username:getDB().users[id]?.username || 'Usuario' })),
    rooms:s.rooms.filter(r => sees(s, r, u)), unread:s.rooms.filter(r => sees(s, r, u)).reduce((n, r) => n + (s.msgs[r.id] || []).filter(m => !m.silent && m.from !== u && m.t > (s.read?.[u]?.[r.id] || 0)).length, 0), last:Math.max(0, ...s.rooms.filter(r => sees(s, r, u)).map(r => s.msgs[r.id]?.at(-1)?.t || 0)), keys:Object.fromEntries(Object.entries(s.keys).filter(([, k]) => k[u]).map(([e, k]) => [e, k[u]])) });
  const route = (method, path, fn) => app[method]('/api/spaces' + path, requireAuth, (req, res) => {
    const me = req.user.id, s = req.params.id ? all()[req.params.id] : null;
    if (req.params.id && !s?.members.includes(me)) return res.status(404).json({ ok:false, err:'No estás en este espacio' });
    const fail = (err, code = 403) => res.status(code).json({ ok:false, err });
    fn({ req, res, me, s, b:req.body || {}, fail });
  });
  const dropVoice = (s, u) => sockets(u).forEach(k => { if (k.data.sv?.startsWith('sv:' + s.id + ':')) leave(k); });

  // Canales abiertos: cualquiera entra solo, así que el servidor guarda la clave para entregársela.
  const joinable = (s, u) => s.type === 'channel' && s.open && !s.members.includes(u) && !s.banned?.includes(u) && !isBlockedPair(s.owner, u);
  const plainKey = k => typeof k === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(k);
  app.get('/api/spaces/open', requireAuth, (req, res) => res.json({ ok:true, channels:Object.values(all()).filter(s => joinable(s, req.user.id))
    .map(s => ({ id:s.id, name:s.name, photo:s.photo, count:s.members.length })) }));
  app.post('/api/spaces/:id/join', requireAuth, (req, res) => {
    const s = all()[req.params.id];
    if (!s || !joinable(s, req.user.id)) return res.status(403).json({ ok:false, err:'No podés unirte a este canal' });
    s.members.push(req.user.id); saveDB(); notify(s); res.json({ ok:true });
  });
  route('post', '/:id/open', ({ res, me, s, b, fail }) => {
    if (s.type !== 'channel' || !admin(s, me)) return fail('Solo administradores de un canal');
    if (b.open) {
      const entries = Object.entries(b.plain || {});
      if (!plainKey(b.plain?.[s.epoch]) || !entries.every(([, k]) => plainKey(k))) return fail('Falta la clave', 400);
      s.open = true; s.plain = Object.fromEntries(entries);
    } else { s.open = false; delete s.plain; s.stale = true; }
    saveDB(); notify(s); res.json({ ok:true });
  });

  route('get', '', ({ res, me }) => res.json({ ok:true, spaces:Object.values(all()).filter(s => s.members.includes(me)).map(s => view(s, me)) }));
  route('post', '', ({ res, me, b, fail }) => {
    const type = ['group','server','channel'].includes(b.type) ? b.type : null, name = text(b.name, 60), key = env(b.key, me);
    if (!type || !name || !key) return fail('Faltan datos', 400);
    const room = { id:'general', name:'general', kind:'text', see:'all', write:type === 'channel' ? 'admins' : 'all' };
    const s = { id:crypto.randomUUID(), type, name, photo:'', owner:me, admins:[], members:[me], epoch:1, stale:false, keys:{ 1:{ [me]:key } }, rooms:[room], msgs:{} };
    if (type === 'server') s.rooms.push({ id:'voz', name:'Voz', kind:'voice', see:'all', write:'all' });
    all()[s.id] = s; saveDB(); res.json({ ok:true, id:s.id });
  });
  route('patch', '/:id', ({ res, me, s, b, fail }) => {
    if (!admin(s, me)) return fail('Solo administradores');
    if (text(b.name, 60)) s.name = text(b.name, 60);
    if (typeof b.photo === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(b.photo) && b.photo.length < 60000) s.photo = b.photo;
    if (b.toggleAdmin && s.owner === me && s.members.includes(b.toggleAdmin))
      s.admins = s.admins.includes(b.toggleAdmin) ? s.admins.filter(x => x !== b.toggleAdmin) : [...s.admins, b.toggleAdmin];
    saveDB(); notify(s); res.json({ ok:true });
  });
  route('post', '/:id/members', ({ res, me, s, b, fail }) => {
    const u = String(b.userId || ''), target = getDB().users[u];
    if (!admin(s, me)) return fail('Solo administradores');
    if (!target || target.banned || isBlockedPair(me, u)) return fail('No podés agregar a esta persona');
    const key = env(b.key, me); if (!key) return fail('Falta la clave', 400);
    if (!s.members.includes(u)) s.members.push(u);
    s.banned = (s.banned || []).filter(x => x !== u);
    s.keys[s.epoch][u] = key; saveDB(); notify(s); res.json({ ok:true });
  });
  // Expulsar (admin) o salir (uno mismo). Cualquier miembro que quede cambia la clave enseguida.
  route('delete', '/:id/members/:uid', ({ req, res, me, s, fail }) => {
    const u = req.params.uid;
    if (u !== me && (!admin(s, me) || u === s.owner)) return fail('No podés sacar a esta persona');
    s.members = s.members.filter(x => x !== u); s.admins = s.admins.filter(x => x !== u);
    if (s.owner === u) s.owner = s.admins[0] || s.members[0];
    Object.values(s.keys).forEach(k => delete k[u]); if (!s.open) s.stale = true;
    if (u !== me) (s.banned ||= []).push(u);   // al que sacan no vuelve a entrar solo dropVoice(s, u);
    if (!s.members.length) delete all()[s.id];
    saveDB(); notify(s, {}, [...s.members, u]); res.json({ ok:true });
  });
  route('post', '/:id/rotate', ({ res, me, s, b, fail }) => {
    if (!s.stale || b.epoch !== s.epoch) return fail('La clave ya se renovó', 409);
    const next = {};
    for (const u of s.members) { next[u] = env(b.keys?.[u], me); if (!next[u]) return fail('Faltan claves', 409); }
    s.keys[++s.epoch] = next; s.stale = false; saveDB(); notify(s); res.json({ ok:true });
  });
  route('post', '/:id/rooms', ({ res, me, s, b, fail }) => {
    if (s.type !== 'server' || !admin(s, me) || !text(b.name, 40)) return fail('No se puede crear el canal');
    const pick = v => v === 'admins' ? 'admins' : 'all';
    s.rooms.push({ id:crypto.randomUUID(), name:text(b.name, 40), kind:b.kind === 'voice' ? 'voice' : 'text', see:pick(b.see), write:pick(b.write) });
    saveDB(); notify(s); res.json({ ok:true });
  });
  // Hasta 200 mensajes, sin pasar de ~30 MB por respuesta (fotos y audios pesan).
  const recent = list => { let size = 0; return list.slice(-200).reverse().filter(m => (size += m.ct.length) < 30e6).reverse(); };
  const roomOf = (s, id, u) => s.rooms.find(r => r.id === id && sees(s, r, u));
  route('get', '/:id/rooms/:rid', ({ req, res, me, s, fail }) => {
    const rid = req.params.rid; if (!roomOf(s, rid, me)) return fail('Sin acceso');
    ((s.read ||= {})[me] ||= {})[rid] = Date.now(); saveDB();
    res.json({ ok:true, msgs:recent(s.msgs[rid] || []) });
  });
  route('delete', '/:id/rooms/:rid/msg/:mid', ({ req, res, me, s, fail }) => {
    const list = s.msgs[req.params.rid] || [], i = list.findIndex(m => m.id === req.params.mid);
    if (i < 0 || !roomOf(s, req.params.rid, me) || (list[i].from !== me && !admin(s, me))) return fail('No podés borrar este mensaje');
    list.splice(i, 1); saveDB(); notify(s, { rid:req.params.rid }); res.json({ ok:true });
  });
  route('post', '/:id/rooms/:rid', ({ req, res, me, s, b, fail }) => {
    const r = roomOf(s, req.params.rid, me);
    if (!r || (r.write === 'admins' && !admin(s, me))) return fail('No podés escribir acá');
    if (s.stale || b.epoch !== s.epoch) return fail('Se está renovando la clave: volvé a enviar', 409);
    if (typeof b.iv !== 'string' || typeof b.ct !== 'string' || b.ct.length > 15e6) return fail('Mensaje inválido', 400);
    (s.msgs[r.id] ||= []).push({ id:crypto.randomUUID(), from:me, t:Date.now(), epoch:s.epoch, iv:b.iv.slice(0, 40), ct:b.ct, silent:b.silent === true });
    if (b.silent !== true) s.members.filter(u => u !== me && sees(s, r, u)).forEach(u => notifyPush(u, { type:'space', title:s.name, body:'Mensaje nuevo', tag:'sp-' + s.id, url:'/' }, { ttl:24 * 3600 }));
    saveDB(); notify(s, { rid:r.id }, s.members.filter(u => sees(s, r, u))); res.json({ ok:true });
  });

  function leave(k) { const v = k.data.sv; if (!v) return; k.leave(v); k.data.sv = null; k.to(v).emit('voice_space_left', { peer:k.id }); }
  io.on('connection', k => {
    k.on('chat_typing', ({ cid } = {}) => {
      const u = k.data.user?.id, name = getDB().users[u]?.username; if (!u || typeof cid !== 'string') return;
      const [kind, id, rid] = cid.split(':');
      let to = [];
      if (kind === 'sp') { const s = all()[id], r = s && roomOf(s, rid, u); if (r && (r.write !== 'admins' || admin(s, u))) to = s.members.filter(x => sees(s, r, x)); }
      else { const m = cid.split('_'); if (m.length === 2 && m.includes(u) && !isBlockedPair(m[0], m[1])) to = m; }
      to.filter(x => x !== u).forEach(x => sockets(x).forEach(o => o.emit('chat_typing', { cid, name })));
    });
    k.on('voice_space_join', ({ id, rid } = {}, cb) => {
      const u = k.data.user?.id, s = all()[id], r = s && u && roomOf(s, rid, u);
      if (typeof cb !== 'function') return;
      if (!r || r.kind !== 'voice' || (r.write === 'admins' && !admin(s, u))) return cb({ ok:false, err:'Sin acceso al canal de voz' });
      leave(k); const name = 'sv:' + id + ':' + rid;
      const peers = [...(io.sockets.adapter.rooms.get(name) || [])];
      k.join(name); k.data.sv = name; cb({ ok:true, peers });
    });
    k.on('voice_space_signal', ({ to, data } = {}) => {
      if (k.data.sv && io.sockets.sockets.get(to)?.data.sv === k.data.sv) io.to(to).emit('voice_space_signal', { from:k.id, data });
    });
    k.on('voice_space_leave', () => leave(k));
    k.on('disconnecting', () => leave(k));
  });
};

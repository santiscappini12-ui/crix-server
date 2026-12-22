'use strict';
// Crikets: la moneda de Crix. El saldo y los precios viven SOLO en el servidor (DB.wallets y DB.shop).
// Se ganan únicamente con misiones de scripts (con esfuerzo verificado) y 100 % de cada pago va al vendedor.
const crypto = require('crypto');
const MAX_REWARD = 500, MAX_HARD = 1000, DAILY_CAP = 3000, MAX_PRICE = 100000, DAY = 864e5;
// seg: tiempo mínimo · dist: metros · cells: zonas de 4 m distintas · turns: cambios de dirección
const EFFORT = { normal: { seg: 30, dist: 60, cells: 8, turns: 4 }, hard: { seg: 180, dist: 400, cells: 40, turns: 20 } };
const int = v => Number.isSafeInteger(Number(v)) ? Number(v) : NaN;

module.exports = ({ getDB, save, io, rooms, roomPlayers, roomKey, isPublic, canEdit }) => {
  const missions = new Map(), prompts = new Map(), teleports = new Map();
  const col = k => (getDB()[k] || (getDB()[k] = {}));
  const wallet = id => col('wallets')[id] || (col('wallets')[id] = { bal: 0, games: {}, accs: {}, products: {}, done: {}, day: { at: 0, sum: 0 } });
  const shop = k => col('shop')[k] || { price: 0, products: {} };
  const has = id => !!(id && Object.prototype.hasOwnProperty.call(getDB().users, id));
  const err = m => { throw Object.assign(new Error(m), { crik: true }); };

  function pay(fromId, toId, amount) {
    if (!has(fromId) || !has(toId)) err('Hace falta una cuenta');
    if (fromId === toId) err('No podés pagarte a vos mismo');
    const from = wallet(fromId);
    if (from.bal < amount) err('No te alcanzan los Crikets');
    from.bal -= amount; wallet(toId).bal += amount; save();
  }
  const canPlay = (map, user) => !map || !shop('m:' + map.id).price ||
    !!(user && (canEdit(map, user) || wallet(user.id).games[map.id]));
  // Quita del aspecto los accesorios de pago que la persona no compró
  function filterLook(userId, look) {
    if (look && Array.isArray(look.equip)) look.equip = look.equip.filter(id => {
      const a = (getDB().accessories || {})[id];
      return !shop('a:' + id).price || (a && a.authorId === userId) || (has(userId) && wallet(userId).accs[id]);
    });
    return look;
  }

  // Muestreo cada segundo de las misiones abiertas
  setInterval(() => {
    for (const [key, m] of missions) {
      const room = rooms[m.roomId], p = room && roomPlayers(room).find(x => String(x.userId) === m.userId);
      if (!p || Date.now() - m.start > 3600e3) { missions.delete(key); continue; }
      const last = m.last; m.last = { x: +p.x || 0, z: +p.z || 0 };
      if (!last || Date.now() - (teleports.get(m.roomId + '|' + m.userId) || 0) < 2500) continue;
      const dx = m.last.x - last.x, dz = m.last.z - last.z, d = Math.hypot(dx, dz);
      if (d < 0.5 || d > 25) continue;   // quieto, o salto imposible
      m.active++; m.dist += d; m.cells.add(Math.floor(m.last.x / 4) + ',' + Math.floor(m.last.z / 4));
      const ang = Math.atan2(dz, dx);
      if (m.ang !== null && Math.abs(Math.atan2(Math.sin(ang - m.ang), Math.cos(ang - m.ang))) > 0.6) m.turns++;
      m.ang = ang;
    }
  }, 1000).unref();

  // Pedidos de los scripts del servidor
  function fromScript(room, req) {
    const map = getDB().maps[room.mapId], find = id => roomPlayers(room).find(p => String(p.userId) === String(id));
    const p = find(req.userId); if (!p || !has(p.userId)) err('El jugador no está o no tiene cuenta');
    const userId = String(p.userId), roomId = roomKey(room.mapId, room.instanceId), key = room.mapId + '|' + userId + '|' + req.mission;
    const w = wallet(userId);
    if (req.op === 'owns') return w.products[room.mapId + '|' + req.product] || 0;
    if (req.op === 'consume') {
      const k = room.mapId + '|' + req.product; if (!w.products[k]) return false;
      w.products[k]--; save(); return true;
    }
    if (req.op === 'start') {
      if (!missions.has(key)) missions.set(key, { roomId, userId, start: Date.now(), last: null, ang: null, active: 0, dist: 0, turns: 0, cells: new Set() });
      return true;
    }
    if (req.op === 'complete') {
      const m = missions.get(key), reward = int(req.reward), hard = req.hard === true;
      if (!(reward >= 1 && reward <= (hard ? MAX_HARD : MAX_REWARD))) err(`El premio va de 1 a ${hard ? MAX_HARD : MAX_REWARD} Crikets`);
      if (!m) err('Primero hay que llamar a startMission');
      if (!map || !isPublic(map)) err('Solo los juegos publicados dan Crikets');
      if (canEdit(map, { id: userId })) err('El creador y su equipo no ganan Crikets en su propio juego');
      const e = EFFORT[hard || reward > MAX_REWARD ? 'hard' : 'normal'], sec = (Date.now() - m.start) / 1000;
      // además: moverse al menos la mitad del tiempo mínimo
      if (sec < e.seg || m.active < e.seg / 2 || m.dist < e.dist || m.cells.size < e.cells || m.turns < e.turns) return { ok: false, reason: 'effort' };
      const done = room.mapId + '|' + req.mission, now = Date.now();
      if (now - (w.done[done] || 0) < DAY) return { ok: false, reason: 'cooldown' };
      if (now - w.day.at > DAY) w.day = { at: now, sum: 0 };
      const paid = Math.min(reward, DAILY_CAP - w.day.sum);
      if (paid <= 0) return { ok: false, reason: 'daily' };
      w.bal += paid; w.day.sum += paid; w.done[done] = now; missions.delete(key); save();
      io.to(p.socketId).emit('crik_reward', { amount: paid, balance: w.bal });
      return { ok: true, amount: paid };
    }
    // Ventanas de pago: el script solo PIDE; cobra recién cuando la persona confirma
    let offer;
    if (req.op === 'buy') {
      const pr = shop('m:' + room.mapId).products[req.product]; if (!pr) err('Ese producto no existe');
      offer = { to: map.authorId, amount: pr.price, product: req.product, title: pr.name };
    } else if (req.op === 'donate') {
      const t = find(req.toId), amount = int(req.amount);
      if (!t || !has(t.userId) || String(t.userId) === userId) err('Destinatario inválido');
      if (!(amount >= 1 && amount <= MAX_PRICE)) err('Cantidad inválida');
      offer = { to: String(t.userId), amount, title: 'Donación para ' + getDB().users[t.userId].username };
    } else err('Pedido desconocido');
    for (const [t, o] of prompts) if (o.from === userId || o.exp < Date.now()) prompts.delete(t);
    const token = crypto.randomUUID();
    prompts.set(token, { ...offer, from: userId, mapId: room.mapId, exp: Date.now() + 60000 });
    io.to(p.socketId).emit('crik_prompt', { token, title: offer.title, amount: offer.amount });
    return true;
  }

  function routes(app, requireAuth) {
    const route = (method, path, fn) => app[method]('/api/crikets' + path, requireAuth, (req, res) => {
      try { res.json({ ok: true, ...fn(req) }); }
      catch (e) { res.status(e.crik ? 400 : 500).json({ ok: false, err: e.crik ? e.message : 'Error con los Crikets' }); }
    });
    route('get', '', req => { const w = wallet(req.user.id); return { balance: w.bal, accs: w.accs, games: w.games }; });
    route('get', '/shop', () => ({ shop: col('shop') }));
    route('get', '/mine', req => ({ maps: Object.values(getDB().maps).filter(m => m.authorId === req.user.id)
      .map(m => ({ id: m.id, name: m.name, ...shop('m:' + m.id) })) }));
    route('post', '/price', req => {
      const { type, id, product, name } = req.body || {}, price = int(req.body.price);
      if (!(price >= 0 && price <= MAX_PRICE)) err('Precio inválido (0 a ' + MAX_PRICE + ')');
      const list = type === 'map' ? getDB().maps : type === 'acc' ? getDB().accessories : null;
      const item = list && Object.prototype.hasOwnProperty.call(list, id) && list[id];
      if (!item || item.authorId !== req.user.id) err('Solo el creador puede poner precios');
      const key = (type === 'map' ? 'm:' : 'a:') + id, s = col('shop')[key] || (col('shop')[key] = { price: 0, products: {} });
      if (type === 'map' && product) {
        if (!/^[\w-]{1,40}$/.test(product) || /^__/.test(product)) err('ID de producto: letras, números, - o _');
        if (!price) delete s.products[product];
        else if (!s.products[product] && Object.keys(s.products).length >= 50) err('Máximo 50 productos');
        else s.products[product] = { price, name: String(name || product).slice(0, 60) };
      } else s.price = price;
      save(); return {};
    });
    // Comprar juego o accesorio. `price` = lo que la persona vio, para no cobrar un precio cambiado.
    route('post', '/buy', req => {
      const { type, id } = req.body || {}, isMap = type === 'map';
      const list = isMap ? getDB().maps : getDB().accessories;
      const item = list && Object.prototype.hasOwnProperty.call(list, id) && list[id];
      if (!item || (isMap ? !isPublic(item) : item.scope !== 'public' || item.modHidden)) err('No está a la venta');
      const price = shop((isMap ? 'm:' : 'a:') + id).price, w = wallet(req.user.id), owned = isMap ? w.games : w.accs;
      if (!price) err('Es gratis');
      if (owned[id]) err('Ya lo tenés');
      if (int(req.body.price) !== price) err('El precio cambió: ahora es ' + price);
      pay(req.user.id, item.authorId, price); owned[id] = Date.now(); save();
      return { balance: w.bal };
    });
    route('post', '/confirm', req => {
      const o = prompts.get(req.body?.token);
      if (!o || o.from !== req.user.id || o.exp < Date.now()) err('La oferta venció');
      prompts.delete(req.body.token); pay(o.from, o.to, o.amount);
      const w = wallet(o.from);
      if (o.product) { const k = o.mapId + '|' + o.product; w.products[k] = (w.products[k] || 0) + 1; save(); }
      return { balance: w.bal };
    });
  }
  // Regalo de Navidad: una vez por cuenta y por año (no cuenta para el tope diario)
  function gift(userId, year, amount) {
    const w = wallet(userId), k = 'navidad' + year;
    if (w.done[k]) return 0;
    w.done[k] = Date.now(); w.bal += amount; save();
    return amount;
  }
  // Recompensa por sanción injusta (una vez por sanción)
  function compensate(userId, key, amount) {
    const w = wallet(userId);
    if (w.done[key]) return;
    w.done[key] = Date.now(); w.bal += amount; save();
  }
  return { compensate, gift, routes, fromScript, canPlay, filterLook, teleported: (room, userId) => teleports.set(roomKey(room.mapId, room.instanceId) + '|' + userId, Date.now()), priceOf: id => shop('m:' + id).price };
};

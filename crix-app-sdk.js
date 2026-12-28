// SDK de las apps de Crix (window.Crix dentro del iframe). Lo comparten:
//  · index.html (apps de un solo HTML: se inyecta con crixInjectSdk)
//  · server.js (apps con archivos: se inyecta en cada .html que sirve /appfs/…)
// La función debe ser autosuficiente: se serializa con toString() y se ejecuta dentro del iframe.
function crixSdkMain() {   // se ejecuta DENTRO del iframe de la app
  if (window.Crix) return;
  var seq = 0, pending = {}, handlers = {}, info = null, players = [], state = {}, readyDone = false, resolveReady, lastHost = null;
  var ready = new Promise(function (r) { resolveReady = r; });
  function post(m) { m.crix = 1; try { parent.postMessage(m, '*'); } catch (e) {} }
  function call(op, args, ms) {
    return new Promise(function (res) {
      var id = ++seq; pending[id] = res; post({ id: id, op: op, args: args || {} });
      setTimeout(function () { if (pending[id]) { delete pending[id]; res({ ok: false, err: 'Sin respuesta del servidor' }); } }, ms || 12000);
    });
  }
  function emit(ev, a, b) { (handlers[ev] || []).slice().forEach(function (fn) { try { fn(a, b); } catch (e) { console.error('[Crix]', e); } }); }
  function sorted() { return players.slice().sort(function (a, b) { return (a.joinedAt - b.joinedAt) || (a.socketId < b.socketId ? -1 : 1); }); }
  function checkHost() { var s = sorted(), h = s.length ? s[0].socketId : null; if (h !== lastHost) { lastHost = h; emit('host', api.isHost, s[0] || null); } }
  var api = {
    ready: ready,
    get me() { return info ? info.me : null; },
    get online() { return !!(info && info.online); },
    get room() { return info ? info.room : null; },
    get players() { return players.slice(); },
    get host() { var s = sorted(); return s.length ? s[0] : null; },
    get isHost() { var s = sorted(); return !!info && s.length > 0 && s[0].socketId === info.me.socketId; },
    on: function (ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); return api; },
    off: function (ev, fn) { handlers[ev] = (handlers[ev] || []).filter(function (f) { return f !== fn; }); return api; },
    send: function (type, data, to) { return call('send', { type: type, data: data, to: to }); },
    state: {
      get: function (k) { return state[k]; },
      all: function () { return JSON.parse(JSON.stringify(state)); },
      set: function (k, v) { return call('stateSet', { key: k, value: v }); },
      remove: function (k) { return call('stateSet', { key: k, value: null }); }
    },
    save: {
      get: function () { return call('dataGet').then(function (r) { return r.ok ? r.data : null; }); },
      set: function (d) { return call('dataSet', { data: d }); }
    },
    leaderboard: {
      submit: function (board, score, mode) { return call('scoreSubmit', { board: board, score: score, mode: mode }); },
      top: function (board, n) { return call('scoreTop', { board: board, n: n }); }
    }
  };
  window.addEventListener('message', function (e) {
    if (e.source !== parent) return;
    var m = e.data; if (!m || m.crix !== 1) return;
    if (m.reply) { var r = pending[m.id]; if (r) { delete pending[m.id]; r(m.result); } return; }
    if (m.ev === 'hello') {
      info = m.info; players = m.players || []; state = m.state || {};
      if (!readyDone) { readyDone = true; resolveReady(api); emit('ready', api); } else emit('reconnect', api);
      emit('players', api.players); checkHost();
    } else if (m.ev === 'join' && m.player) {
      if (!players.some(function (p) { return p.socketId === m.player.socketId; })) players.push(m.player);
      emit('join', m.player); emit('players', api.players); checkHost();
    } else if (m.ev === 'leave') {
      var gone = players.filter(function (p) { return p.socketId === m.socketId; })[0] || { socketId: m.socketId };
      players = players.filter(function (p) { return p.socketId !== m.socketId; });
      emit('leave', gone); emit('players', api.players); checkHost();
    } else if (m.ev === 'message' && m.msg) {
      emit('message', m.msg); emit('message:' + m.msg.type, m.msg.data, m.msg.from);
    } else if (m.ev === 'state') {
      if (m.value === null) delete state[m.key]; else state[m.key] = m.value;
      emit('state', m.key, m.value); emit('state:' + m.key, m.value);
    } else if (m.ev === 'native') {
      emit('device:' + m.name, m.data);
    }
  });
  // Crix.device: vibración, notificaciones, sensores… (los mismos nombres que `device` en los ScriptCliente, siempre con promesas)
  function nat(op, args) { return call('native', { op: op, args: args || {} }, op === 'dialog' ? 3600000 : 80000).then(function (r) { return r && r.ok ? r.result : null; }); }
  function mix(o, extra) { var a = {}, k; o = o || {}; for (k in o) a[k] = o[k]; for (k in extra) a[k] = extra[k]; return a; }
  api.device = {
    capabilities: function () { return nat('caps'); }, info: function () { return nat('info'); },
    vibrate: function (p) { return nat('vibrate', { pattern: p }); }, stopVibrate: function () { return nat('vibrate', { pattern: 0 }); },
    haptic: function (k) { return nat('haptic', { kind: k || 'medium' }); }, rumble: function (ms, s, w) { return nat('rumble', { ms: ms, strong: s, weak: w }); },
    notify: function (title, o) { return nat('notify', mix(o, { title: title })); }, requestNotifications: function () { return nat('notifyPermission'); },
    closeNotifications: function (tag) { return nat('closeNotifications', { tag: tag || '' }); },
    setBadge: function (n) { return nat('badge', { count: n }); }, clearBadge: function () { return nat('badge', { count: 0 }); },
    keepAwake: function (on) { return nat('wake', { on: on !== false }); }, share: function (o) { return nat('share', o || {}); },
    copy: function (t) { return nat('copy', { text: t }); }, paste: function () { return nat('paste'); },
    fullscreen: function (on) { return nat('fullscreen', { on: on !== false }); }, lockOrientation: function (m) { return nat('orientation', { mode: m || 'any' }); },
    getLocation: function (o) { return nat('location', o || {}); }, battery: function () { return nat('battery'); }, network: function () { return nat('network'); },
    speak: function (t, o) { return nat('speak', mix(o, { text: t })); }, stopSpeaking: function () { return nat('speakStop'); }, listen: function (o) { return nat('listen', o || {}); },
    install: function () { return nat('install'); }, saveFile: function (n, c, m) { return nat('saveFile', { name: n, content: c, mime: m }); },
    permission: function (n) { return nat('permission', { name: n }); },
    alert: function (m, o) { return nat('dialog', mix(o, { kind: 'alert', message: m })); }, confirm: function (m, o) { return nat('dialog', mix(o, { kind: 'confirm', message: m })); }, prompt: function (m, o) { return nat('dialog', mix(o, { kind: 'prompt', message: m })); },
    on: function (n, fn) { (handlers['device:' + n] = handlers['device:' + n] || []).push(fn); return nat('subscribe', { name: n }); },
    off: function (n) { handlers['device:' + n] = []; return nat('unsubscribe', { name: n }); }
  };
  // Crix.avatar: el avatar de Crix (modelo y animaciones) para usar dentro de la app. Se carga recién cuando se pide.
  var avatarLib = null;
  function avatarModule() {
    if (!avatarLib) avatarLib = new Promise(function (res, rej) {
      try { window.CrixAssetBase = new URL(location.href).origin; } catch (e) {}
      var s = document.createElement('script'); s.src = (window.CrixAssetBase || '') + '/crix-app-avatar.js';
      s.onload = function () { res(window.CrixAppAvatar); };
      s.onerror = function () { s.remove(); avatarLib = null; rej(new Error('No se pudo cargar el avatar de Crix (¿sin conexión?)')); };
      (document.head || document.documentElement).appendChild(s);
    });
    return avatarLib;
  }
  api.avatar = {
    load: function () { return avatarModule().then(function (m) { return m.load(); }); },
    create: function (o) { return avatarModule().then(function (m) { return m.create(o); }); },
    sprite: function (o) { return avatarModule().then(function (m) { return m.sprite(o); }); },
    get animations() { return window.CrixAvatar ? window.CrixAvatar.ANIMATIONS.slice() : []; },
    get faces() { return window.CrixAvatar ? window.CrixAvatar.FACES.slice() : []; }
  };
  window.Crix = api;
  post({ op: 'hello' });
}
if (typeof module !== 'undefined' && module.exports) module.exports = crixSdkMain;

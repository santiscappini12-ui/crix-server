// Service worker de Crix: notificaciones push y uso sin conexión (primero la red; las copias solo si la red falla).
const BUILD = '__CRIX_BUILD__';
const OFFLINE = 'crix-offline-v1', SHELL = 'crix-shell-v2';
const ICON = '/icons/icon-192.png';
const BADGE = '/icons/badge-72.png';

let REPLACED = false;   // ¿había ya un service worker activo? Entonces esto es una actualización
self.addEventListener('install', () => { REPLACED = !!(self.registration && self.registration.active); self.skipWaiting(); });

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    let had = false;
    try {
      const keys = await caches.keys();
      const old = keys.filter(k => k !== OFFLINE && k !== SHELL);   // las descargas NUNCA se borran al actualizar
      had = old.length > 0;
      await Promise.all(old.map(k => caches.delete(k)));
    } catch (_) {}
    await self.clients.claim();
    // Si había cachés viejos, las pestañas abiertas se recargan una vez para dejar de usar archivos guardados.
    if (had || REPLACED) (await self.clients.matchAll({ type: 'window' })).forEach(c => c.postMessage({ crixUpdated: true, build: BUILD }));
  })());
});

// ═══ Sin conexión ═══
// Siempre primero la red (nunca se muestran versiones viejas estando en línea); la copia solo se usa si la red falla.
self.addEventListener('fetch', event => {
  const req = event.request, url = new URL(req.url);
  if (req.method !== 'GET' || req.headers.get('X-Crix-Fetch') === 'network') return;
  const mine = url.origin === self.location.origin;
  const page = mine && req.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html');
  const file = (mine && /^\/(?!api\/|appfs\/|socket\.io\/(?!socket\.io\.js))[^?]*\.(js|css|png|jpe?g|webp|gif|svg|glb|mp3|wasm|webmanifest)$/.test(url.pathname)) || /(^|\.)(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(url.hostname);
  const api = mine && url.pathname.startsWith('/api/');
  const frame = mine && url.pathname === '/game-frame';   // marco de las apps: sin red sale de la copia
  if (!page && !file && !api && !frame) return;
  event.respondWith((async () => {
    const key = page ? self.location.origin + '/' : url.origin + url.pathname + (mine ? '' : url.search);
    try {
      const res = await fetch(req);
      if ((page || file) && res.status === 200) { const copy = res.clone(); event.waitUntil(caches.open(SHELL).then(c => c.put(key, copy)).catch(() => {})); }
      if (res.status < 502) return res;
      return (await saved(req, key)) || res;
    } catch (err) {
      const hit = await saved(req, key);
      if (hit) return hit;
      throw err;
    }
  })());
});
async function saved(req, key) {
  let hit = null;
  for (const name of [OFFLINE, SHELL]) if (!hit) hit = await (await caches.open(name)).match(key, { ignoreVary: true });
  const range = hit && /^bytes=(\d+)-(\d*)$/.exec(req.headers.get('Range') || '');
  if (!range) return hit;
  const blob = await hit.blob(), start = Number(range[1]), end = range[2] ? Math.min(Number(range[2]), blob.size - 1) : blob.size - 1;   // videos y sonidos piden por partes
  return new Response(blob.slice(start, end + 1), { status: 206, headers: { 'Content-Type': hit.headers.get('Content-Type') || '', 'Content-Range': `bytes ${start}-${end}/${blob.size}`, 'Content-Length': String(end - start + 1) } });
}

// ═══ Notificaciones push ═══
// El servidor solo manda push cuando la persona no tiene Crix a la vista, así que siempre se muestra algo
// (iOS y Chrome exigen una notificación visible por cada push).
function describe(d) {
  const name = d.fromName || 'Alguien';
  switch (d.type) {
    case 'call':
      return {
        title: name + ' te llama',
        body: d.callType === 'video' ? '📹 Videollamada entrante' : '📞 Llamada de voz entrante',
        tag: d.tag || 'call', renotify: true, requireInteraction: true,
        vibrate: [400, 200, 400, 200, 400, 200, 400, 200, 400],
        actions: [{ action: 'accept', title: 'Contestar' }, { action: 'decline', title: 'Rechazar' }]
      };
    case 'call_cancel':
      return {
        title: 'Llamada perdida',
        body: (d.callType === 'video' ? '📹 Videollamada' : '📞 Llamada') + ' de ' + name,
        tag: 'missed-' + (d.from || ''), renotify: true, vibrate: [200, 100, 200]
      };
    case 'message':
      return { title: name, body: '💬 Te envió un mensaje cifrado', tag: d.tag || 'msg', renotify: true, vibrate: [300, 150, 300, 150, 300] };
    case 'friend_request':
      return { title: 'Solicitud de amistad', body: name + ' quiere ser tu amigo en Crix', tag: d.tag || 'friend', renotify: true, vibrate: [150, 80, 150] };
    case 'friend_accepted':
      return { title: 'Solicitud aceptada', body: name + ' ahora es tu amigo en Crix', tag: d.tag || 'friend-ok', renotify: true, vibrate: [150, 80, 150] };
    case 'activity':   // comentarios, me gusta, seguidores, novedades de a quienes seguís, equipo, cuenta...
      return { title: d.title || 'Crix', body: d.body || '', tag: d.tag || 'act', renotify: true, vibrate: [150, 80, 150] };
    default:
      return { title: d.title || 'Crix', body: d.body || '', tag: d.tag || 'crix', renotify: true };
  }
}

self.addEventListener('push', event => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = {}; }
  const info = describe(d);
  event.waitUntil((async () => {
    // Una llamada cancelada hace desaparecer el timbre antes de mostrar "Llamada perdida".
    if (d.type === 'call_cancel') {
      const open = await self.registration.getNotifications();
      open.filter(n => (n.tag || '').startsWith('call-' + (d.from || ''))).forEach(n => n.close());
      if (!d.missed) return;
    }
    const data = { type: d.type, from: d.from, kind: d.kind, id: d.id, url: d.url || '/' };
    try {
      await self.registration.showNotification(info.title, {
        body: info.body, tag: info.tag, renotify: info.renotify, requireInteraction: !!info.requireInteraction,
        vibrate: info.vibrate, actions: info.actions, icon: ICON, badge: BADGE, silent: false,
        timestamp: Date.now(), data
      });
    } catch (err) {
      // Algunos navegadores (iOS/Safari sobre todo) rechazan opciones que no soportan y entonces no se muestra
      // nada. Se reintenta con lo mínimo para que el aviso aparezca siempre.
      try { await self.registration.showNotification(info.title, { body: info.body, tag: info.tag, icon: ICON, data }); }
      catch { await self.registration.showNotification(info.title, { body: info.body, data }); }
    }
  })());
});

self.addEventListener('notificationclick', event => {
  const n = event.notification, data = n.data || {};
  n.close();
  // Una llamada genera varios avisos apilados: al tocar uno se quitan todos los de esa persona.
  if (data.type === 'call') event.waitUntil(self.registration.getNotifications().then(list => list.filter(x => (x.tag || '').startsWith('call-' + (data.from || ''))).forEach(x => x.close())));
  const action = event.action || '';
  const msg = { crixNotif: true, type: data.type, from: data.from, kind: data.kind, id: data.id, action, tag: n.tag, script: data.script };
  // Si la app no está abierta, se abre con los datos en la URL y el cliente los procesa al iniciar sesión.
  let target = new URL(data.url || '/', self.location.origin);
  if (action) target.searchParams.set('a', action);
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = list.find(c => c.url.startsWith(self.location.origin));
    // "Colgar" desde el aviso de llamada en curso: se corta sin traer la app al frente.
    if (data.type === 'call_ongoing' && action === 'hangup') { list.forEach(c => c.postMessage(msg)); return; }
    if (existing) {
      try { await existing.focus(); } catch {}
      existing.postMessage(msg);
      return;
    }
    await self.clients.openWindow(target.href);
  })());
});

// Si el navegador renueva la suscripción, la app la vuelve a registrar al abrirse.
self.addEventListener('pushsubscriptionchange', event => {
  event.waitUntil(self.clients.matchAll({ includeUncontrolled: true }).then(list => list.forEach(c => c.postMessage({ crixResubscribe: true }))));
});

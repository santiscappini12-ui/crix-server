'use strict';
// CrixEngine — servicios de motor para el juego (cliente). Se carga después de crix-gfx.js y crix-post.js.
//
//   · clock     Tiempo de fotograma, FPS, percentiles (p95/máx) y detección de la frecuencia de la pantalla (60/90/120/144 Hz…).
//   · interp    Interpolación visual de la física de paso fijo (1/60 s): el jugador se dibuja entre el paso anterior y el actual,
//               así el movimiento es continuo en pantallas de 90/120/144 Hz y sin tirones aunque el reloj del navegador tiemble.
//   · camera    Cámara en tercera persona con «brazo de resorte»: choca contra las paredes (no atraviesa), zoom suave, FOV dinámico
//               (se ensancha un poco al ir más rápido que lo normal o al caer) y temblor por trauma (daño, golpes).
//   · input     Mando (Gamepad API): palanca izquierda = mover (analógico), derecha = cámara, A = saltar, gatillos = zoom.
//   · governor  Calidad adaptativa: baja/sube la resolución interna y el nivel de efectos para sostener ~60 FPS, con histéresis
//               (y «prohibiciones» crecientes para no oscilar). Ajuste manual: Configuración → Gráficos, o localStorage.crix_post.
//   · hud       Profiler en pantalla (F3): FPS, ms (promedio / p95 / máx), gráfico de tiempos, llamadas de dibujo, triángulos, memoria.
//
// Todo está pensado para fallar «hacia atrás»: cualquier error dentro del motor se atrapa y el juego sigue con su lógica de siempre
// (cada función por fotograma devuelve false si no hizo nada, y index.html conserva el código original como alternativa).
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CrixEngine = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const num = (v, d) => { v = Number(v); return Number.isFinite(v) ? v : d; };
  const HAS_DOM = typeof document !== 'undefined' && !!document.createElement;
  const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  const store = {
    get(k) { try { return root.localStorage ? root.localStorage.getItem(k) : null; } catch (_) { return null; } },
    set(k, v) { try { if (root.localStorage) root.localStorage.setItem(k, v); } catch (_) {} }
  };
  const log = (lvl, txt) => { try { if (root.CrixConsole) root.CrixConsole.add(lvl, 'CrixEngine', txt); else if (typeof console !== 'undefined') (lvl === 'error' ? console.error : console.warn)('[CrixEngine] ' + txt); } catch (_) {} };
  const reducedMotion = () => { try { return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (_) { return false; } };

  // ════════════════════════════════════════════════════════════════════════════════════════════
  // clock
  // ════════════════════════════════════════════════════════════════════════════════════════════
  const REFRESH_RATES = [24, 30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 180, 200, 240, 360];
  function detectRefresh(intervalsMs) {
    const a = intervalsMs.filter(v => v > 1 && v < 100).sort((x, y) => x - y);
    if (a.length < 20) return 60;
    const low = a.slice(0, Math.max(10, Math.floor(a.length * 0.6)));   // la mediana de la parte baja ignora los tirones
    const med = low[Math.floor(low.length / 2)], hz = 1000 / med;
    let best = 0, bd = 1e9;
    for (const r of REFRESH_RATES) { const d = Math.abs(r - hz) / r; if (d < bd) { bd = d; best = r; } }
    return bd < 0.06 ? best : Math.round(hz);
  }
  function makeClock() {
    const N = 240, ring = new Float32Array(N); let n = 0, i = 0, since = 0, refreshDone = false;
    const first = [];
    const c = { frames: 0, fps: 0, avgMs: 0, p95Ms: 0, maxMs: 0, refreshHz: 60 };
    c.tick = function (dtMs) {
      if (!(dtMs >= 0)) return;
      c.frames++; ring[i] = dtMs; i = (i + 1) % N; if (n < N) n++;
      if (!refreshDone) { first.push(dtMs); if (first.length >= 120) { c.refreshHz = detectRefresh(first); refreshDone = true; first.length = 0; } }
      since += dtMs;
      if (since >= 250 && n >= 10) {
        since = 0;
        const a = Array.prototype.slice.call(ring, 0, n).sort((x, y) => x - y);
        let s = 0; for (let k = 0; k < n; k++) s += a[k];
        c.avgMs = s / n; c.fps = c.avgMs > 0 ? 1000 / c.avgMs : 0; c.p95Ms = a[Math.min(n - 1, Math.floor(n * 0.95))]; c.maxMs = a[n - 1];
      }
    };
    c.samples = () => { const o = new Array(n); for (let k = 0; k < n; k++) o[k] = ring[(i - n + k + N * 2) % N]; return o; };
    return c;
  }

  // ════════════════════════════════════════════════════════════════════════════════════════════
  // interp — interpolación visual del paso fijo
  // ════════════════════════════════════════════════════════════════════════════════════════════
  //  Uso por fotograma:  begin(pos)  →  [ pre(pos); paso de física ] × N  →  end(pos, alpha)  → (cámara + render)
  //  begin  devuelve la posición FÍSICA (la que dejó el último paso) si antes habíamos puesto una interpolada para dibujar;
  //         si alguien movió al jugador por fuera (reaparición, teletransporte, script) adopta esa posición y no interpola.
  //  pre    guarda la posición justo antes de cada paso.   end  deja en `pos` la posición a dibujar: prev + (cur − prev) × alpha.
  function makeInterp() {
    const st = { init: false, enabled: true, prev: { x: 0, y: 0, z: 0 }, cur: { x: 0, y: 0, z: 0 }, shown: { x: 0, y: 0, z: 0 }, snaps: 0 };
    const TELEPORT2 = 25;   // más de 5 unidades en un solo paso = teletransporte: no se interpola
    const cp = (d, s) => { d.x = s.x; d.y = s.y; d.z = s.z; };
    return {
      state: st,
      get enabled() { return st.enabled; },
      set enabled(v) { st.enabled = !!v; if (!v) st.init = false; },
      begin(pos) {
        if (!st.enabled || !st.init) return;
        if (pos.x === st.shown.x && pos.y === st.shown.y && pos.z === st.shown.z) cp(pos, st.cur);
        else { cp(st.cur, pos); cp(st.prev, pos); st.snaps++; }
      },
      pre(pos) { if (st.enabled) cp(st.prev, pos); },
      end(pos, alpha) {
        if (!st.enabled) return;
        cp(st.cur, pos);
        if (!st.init) { cp(st.prev, pos); st.init = true; }
        const dx = st.cur.x - st.prev.x, dy = st.cur.y - st.prev.y, dz = st.cur.z - st.prev.z;
        if (dx * dx + dy * dy + dz * dz > TELEPORT2) { cp(st.prev, st.cur); st.snaps++; }
        const a = clamp(num(alpha, 1), 0, 1);
        pos.x = st.prev.x + (st.cur.x - st.prev.x) * a; pos.y = st.prev.y + (st.cur.y - st.prev.y) * a; pos.z = st.prev.z + (st.cur.z - st.prev.z) * a;
        cp(st.shown, pos);
      },
      reset() { st.init = false; }
    };
  }

  // ════════════════════════════════════════════════════════════════════════════════════════════
  // camera — tercera persona con brazo de resorte
  // ════════════════════════════════════════════════════════════════════════════════════════════
  // Entrada del segmento (origen + t·dir, 0 ≤ t ≤ maxT) en la caja inflada por r. Infinity = no choca. Si el origen ya está dentro
  // de la caja inflada se ignora (el jugador nunca queda a menos de su ancho de una pared, así que no pasa en la práctica).
  function segBox(ox, oy, oz, dx, dy, dz, maxT, bmin, bmax, r) {
    if (!(bmin.x <= bmax.x && bmin.y <= bmax.y && bmin.z <= bmax.z)) return Infinity;   // caja vacía o con NaN
    // Desenrollado a mano (sin arreglos): la cámara lo llama por cada collider y cada fotograma.
    let t0 = 0, t1 = maxT, inside = true, lo, hi, a, b, t;
    lo = bmin.x - r; hi = bmax.x + r;
    if (ox < lo || ox > hi) inside = false;
    if (dx > -1e-9 && dx < 1e-9) { if (ox < lo || ox > hi) return Infinity; }
    else { a = (lo - ox) / dx; b = (hi - ox) / dx; if (a > b) { t = a; a = b; b = t; } if (a > t0) t0 = a; if (b < t1) t1 = b; if (t0 > t1) return Infinity; }
    lo = bmin.y - r; hi = bmax.y + r;
    if (oy < lo || oy > hi) inside = false;
    if (dy > -1e-9 && dy < 1e-9) { if (oy < lo || oy > hi) return Infinity; }
    else { a = (lo - oy) / dy; b = (hi - oy) / dy; if (a > b) { t = a; a = b; b = t; } if (a > t0) t0 = a; if (b < t1) t1 = b; if (t0 > t1) return Infinity; }
    lo = bmin.z - r; hi = bmax.z + r;
    if (oz < lo || oz > hi) inside = false;
    if (dz > -1e-9 && dz < 1e-9) { if (oz < lo || oz > hi) return Infinity; }
    else { a = (lo - oz) / dz; b = (hi - oz) / dz; if (a > b) { t = a; a = b; b = t; } if (a > t0) t0 = a; if (b < t1) t1 = b; if (t0 > t1) return Infinity; }
    return inside ? Infinity : t0;
  }
  function makeCamera() {
    const C = { enabled: true, dist: null, zoom: null, fov: null, base: 0, trauma: 0, t: 0, hit: false, minDist: 1.6, radius: 0.28, kickMax: 5, reduced: reducedMotion(), lastDist: 0 };
    const wob = t => Math.sin(t) * 0.5 + Math.sin(t * 2.3 + 1.3) * 0.3 + Math.sin(t * 4.1 + 2.1) * 0.2;
    C.segBox = segBox;
    C.shake = function (amount) { if (!C.reduced) C.trauma = clamp(C.trauma + num(amount, 0.3), 0, 1); };
    C.reset = function () { C.dist = null; C.zoom = null; C.trauma = 0; C.hit = false; };
    // Coloca la cámara. `boxes`: lista de colliders del juego ({box:{min,max}}). info = { speed, base, vy }.
    C.place = function (camera, tx, ty, tz, theta, phi, userDist, dt, boxes, info) {
      if (!C.enabled || !camera) return false;
      try {
        dt = clamp(num(dt, 0.016), 0.0005, 0.1); info = info || {};
        if (C.zoom === null) C.zoom = userDist;
        C.zoom += (userDist - C.zoom) * (1 - Math.exp(-14 * dt));       // el zoom (rueda, pellizco, gatillos) se desliza
        const cph = Math.cos(phi), dx = Math.sin(theta) * cph, dy = Math.sin(phi), dz = Math.cos(theta) * cph;
        let maxD = C.zoom;
        if (boxes) for (let i = 0; i < boxes.length; i++) {
          const b = boxes[i] && boxes[i].box; if (!b) continue;
          const t = segBox(tx, ty, tz, dx, dy, dz, maxD, b.min, b.max, C.radius);
          if (t < maxD) maxD = t;
        }
        C.hit = maxD < C.zoom - 1e-4;
        const wanted = C.hit ? Math.max(Math.min(C.minDist, C.zoom), maxD - 0.05) : C.zoom;   // sin choque: exactamente la distancia pedida
        if (C.dist === null || wanted < C.dist) C.dist = wanted;         // se acerca de golpe: jamás se ve a través de la pared
        else C.dist += (wanted - C.dist) * (1 - Math.exp(-5 * dt));      // se aleja con calma: sin saltos al pasar junto a una columna
        // FOV dinámico: solo cuando se va más rápido que lo normal (turbo, trampolines) o se cae fuerte
        if (!C.base) C.base = camera.fov || 70;
        let kick = 0;
        if (!C.reduced) {
          const ratio = num(info.speed, 0) / Math.max(1e-4, num(info.base, 0.23));
          kick = clamp((ratio - 1.1) / 0.9, 0, 1) * C.kickMax + clamp((-num(info.vy, 0) - 0.55) / 0.45, 0, 1) * 3;
        }
        if (C.fov === null) C.fov = C.base;
        C.fov += (C.base + kick - C.fov) * (1 - Math.exp(-6 * dt));
        if (Math.abs(camera.fov - C.fov) > 0.02) { camera.fov = C.fov; if (camera.updateProjectionMatrix) camera.updateProjectionMatrix(); }
        camera.position.set(tx + dx * C.dist, ty + dy * C.dist, tz + dz * C.dist);
        camera.lookAt(tx, ty, tz);
        if (C.trauma > 0.001) {                                           // temblor: trauma² para que se note más con golpes fuertes
          C.trauma = Math.max(0, C.trauma - dt * 1.1); C.t += dt * 32;
          const s = C.trauma * C.trauma;
          if (camera.rotateY) { camera.rotateY(wob(C.t) * s * 0.045); camera.rotateX(wob(C.t + 17.3) * s * 0.045); camera.rotateZ(wob(C.t + 41.9) * s * 0.03); }
        }
        C.lastDist = C.dist;
        return true;
      } catch (e) { C.enabled = false; log('warn', 'La cámara del motor se apagó (' + (e && e.message || e) + '); se usa la de siempre.'); return false; }
    };
    return C;
  }

  // ════════════════════════════════════════════════════════════════════════════════════════════
  // input — mando
  // ════════════════════════════════════════════════════════════════════════════════════════════
  function radial(x, y, dz) {   // zona muerta radial + reescalado + curva suave (control fino al empujar poco)
    const len = Math.hypot(x, y);
    if (len <= dz) return { x: 0, y: 0, mag: 0 };
    const m = Math.min(1, (len - dz) / (1 - dz)), c = Math.pow(m, 1.15), k = c / len;
    return { x: x * k, y: y * k, mag: c };
  }
  function makeInput() {
    const I = { enabled: true, connected: false, name: '', deadzone: 0.2, _jump: false };
    I.getPads = function () { return root.navigator && root.navigator.getGamepads ? root.navigator.getGamepads() : null; };   // sustituible en pruebas
    const none = { active: false, mx: 0, mz: 0, mag: 0, rx: 0, ry: 0, zoom: 0, jumpPressed: false, jumpHeld: false };
    I.poll = function (dt) {
      if (!I.enabled) return none;
      let pads = null;
      try { pads = I.getPads(); } catch (_) { pads = null; }
      let gp = null;
      if (pads) for (let i = 0; i < pads.length; i++) { const p = pads[i]; if (p && p.connected !== false) { gp = p; break; } }
      if (!gp) { I.connected = false; I._jump = false; return none; }
      I.connected = true; I.name = gp.id || '';
      const ax = k => num(gp.axes && gp.axes[k], 0), bt = k => { const b = gp.buttons && gp.buttons[k]; return b ? (b.pressed ? Math.max(b.value || 0, 0.001) : (b.value || 0)) : 0; };
      const L = radial(ax(0), ax(1), I.deadzone), R = radial(ax(2), ax(3), I.deadzone);
      let mx = L.x, mz = L.y, mag = L.mag;
      const dpx = bt(15) - bt(14), dpz = bt(13) - bt(12);                 // cruceta: movimiento digital si la palanca está quieta
      if (mag === 0 && (dpx || dpz)) { const l = Math.hypot(dpx, dpz) || 1; mx = dpx / l; mz = dpz / l; mag = 1; }
      const jumpHeld = bt(0) > 0.5, jumpPressed = jumpHeld && !I._jump; I._jump = jumpHeld;
      const zoom = clamp(bt(7) - bt(6) + (bt(5) - bt(4)) * 0.6, -1.6, 1.6);   // RT/RB alejan · LT/LB acercan
      const active = mag > 0 || R.mag > 0 || jumpHeld || zoom !== 0;
      return { active, mx, mz, mag, rx: R.x, ry: R.y, zoom, jumpPressed, jumpHeld };
    };
    I.rumble = function (ms, strong, weak) {   // vibración del mando (daño, golpes)
      try {
        const pads = I.getPads(); if (!pads) return;
        for (let i = 0; i < pads.length; i++) { const p = pads[i], a = p && p.vibrationActuator; if (a && a.playEffect) { a.playEffect('dual-rumble', { duration: clamp(num(ms, 120), 20, 1000), strongMagnitude: clamp(num(strong, 0.6), 0, 1), weakMagnitude: clamp(num(weak, 0.4), 0, 1) }).catch(() => {}); return; } }
      } catch (_) {}
    };
    I.radial = radial;
    return I;
  }

  // ════════════════════════════════════════════════════════════════════════════════════════════
  // governor — calidad adaptativa
  // ════════════════════════════════════════════════════════════════════════════════════════════
  const LEVELS = [
    { tier: 'ultra', scale: 1.0 }, { tier: 'high', scale: 1.0 }, { tier: 'high', scale: 0.85 }, { tier: 'medium', scale: 0.85 },
    { tier: 'medium', scale: 0.7 }, { tier: 'medium', scale: 0.6 }, { tier: 'medium', scale: 0.5 }
  ];
  function Governor(opts) {
    opts = opts || {};
    this.levels = opts.levels || LEVELS; this.idx = clamp(opts.start | 0, 0, this.levels.length - 1); this.auto = opts.auto !== false;
    this.targetMs = opts.targetMs || 1000 / 60; this.time = 0; this.sinceChange = 0; this.ema = 0; this.badMs = 0; this.goodMs = 0;
    this.lastUpAt = -1e9; this.lastUpTo = -1; this.banUntil = {}; this.banDur = 30000; this.fails = {}; this.settleMs = opts.settleMs || 1500; this.upAfterMs = opts.upAfterMs || 12000; this.downAfterMs = opts.downAfterMs || 1500;
  }
  Governor.prototype.reset = function (idx) { this.idx = clamp(idx | 0, 0, this.levels.length - 1); this.sinceChange = 0; this.ema = 0; this.badMs = this.goodMs = 0; };
  // Devuelve el nuevo índice de nivel si cambió, o -1.
  Governor.prototype.update = function (dtMs) {
    if (!this.auto || !(dtMs > 0)) return -1;
    this.time += dtMs;
    if (dtMs > 200) { this.sinceChange = Math.min(this.sinceChange, this.settleMs - 400); return -1; }   // tirón (pestaña oculta, GC, cambio de resolución): se ignora
    this.ema = this.ema ? this.ema * 0.95 + dtMs * 0.05 : dtMs;
    this.sinceChange += dtMs;
    if (this.sinceChange < this.settleMs) return -1;
    if (this.ema > this.targetMs * 1.18) { this.badMs += dtMs; this.goodMs = 0; }
    else if (this.ema < this.targetMs * 1.06) { this.goodMs += dtMs; this.badMs = Math.max(0, this.badMs - dtMs); }
    else { this.badMs = Math.max(0, this.badMs - dtMs * 0.5); }
    if (this.badMs > this.downAfterMs && this.idx < this.levels.length - 1) return this._move(1);
    if (this.goodMs > this.upAfterMs && this.idx > 0) {
      const to = this.idx - 1;
      if (this.time >= (this.banUntil[to] || 0)) return this._move(-1);
    }
    return -1;
  };
  Governor.prototype._move = function (dir) {
    const from = this.idx; this.idx += dir; this.sinceChange = 0; this.badMs = this.goodMs = 0; this.ema = 0;
    if (dir < 0) { this.lastUpAt = this.time; this.lastUpTo = this.idx; }
    else if (from === this.lastUpTo && this.time - this.lastUpAt < 9000) {
      // bajó poco después de subir: ese nivel no se aguanta → se prohíbe un rato (cada vez más) para no oscilar
      this.fails[from] = (this.fails[from] || 0) + 1;
      this.banUntil[from] = this.time + (this.fails[from] >= 3 ? 600000 : this.banDur);
      this.banDur = Math.min(480000, this.banDur * 2);
    }
    return this.idx;
  };

  // ════════════════════════════════════════════════════════════════════════════════════════════
  // hud — profiler en pantalla (F3)
  // ════════════════════════════════════════════════════════════════════════════════════════════
  function makeHud(E) {
    const H = { on: false, el: null, cv: null, ctx: null, txt: null, last: 0, tick: 0 };
    function build() {
      if (H.el || !HAS_DOM) return;
      const el = document.createElement('div'); el.id = 'crix-hud'; el.setAttribute('aria-hidden', 'true');
      el.style.cssText = 'position:fixed;left:8px;top:8px;z-index:99998;font:11px/1.35 ui-monospace,Menlo,Consolas,monospace;color:#d9ffe4;background:rgba(4,10,18,.72);padding:6px 8px;border-radius:7px;pointer-events:none;max-width:94vw;border:1px solid rgba(120,255,170,.25)';
      const t = document.createElement('div'); t.style.whiteSpace = 'pre'; el.appendChild(t);
      const cv = document.createElement('canvas'); cv.width = 240; cv.height = 42; cv.style.cssText = 'display:block;margin-top:4px;width:240px;height:42px'; el.appendChild(cv);
      H.el = el; H.txt = t; H.cv = cv; H.ctx = cv.getContext('2d'); document.body.appendChild(el);
    }
    H.set = function (v) { H.on = !!v; store.set('crix_hud', H.on ? '1' : '0'); if (H.on) { build(); H.el.style.display = 'block'; H.draw(true); } else if (H.el) H.el.style.display = 'none'; };
    H.toggle = function () { H.set(!H.on); };
    H.draw = function (force) {
      if (!H.on || !H.el) return;
      const t = now(); if (!force && t - H.last < 250) { drawGraph(); return; } H.last = t;
      const c = E.clock, ps = E.post && E.post.getStats ? E.post.getStats() : null, r = E.renderer, inf = r && r.info ? r.info : null;
      const rc = ps && ps.enabled ? ps.sceneCalls : (inf ? inf.render.calls : 0), rt = ps && ps.enabled ? ps.sceneTris : (inf ? inf.render.triangles : 0);
      let size = ''; try { const v = { x: 0, y: 0 }; if (r) { const s = r.getDrawingBufferSize ? r.getDrawingBufferSize(new (root.THREE.Vector2)()) : null; if (s) { v.x = s.x; v.y = s.y; } } size = v.x + '×' + v.y; } catch (_) {}
      const mem = (typeof performance !== 'undefined' && performance.memory) ? Math.round(performance.memory.usedJSHeapSize / 1048576) + ' MB' : 'n/d';
      const lines = [
        'CRIX ENGINE · ' + c.fps.toFixed(0) + ' FPS · ' + c.avgMs.toFixed(1) + ' ms  (p95 ' + c.p95Ms.toFixed(1) + ' · máx ' + c.maxMs.toFixed(1) + ')',
        'Pantalla ' + c.refreshHz + ' Hz · lienzo ' + size + (ps && ps.enabled ? ' · interno ' + ps.width + '×' + ps.height + ' (' + Math.round(ps.scale * 100) + '%)' : ''),
        'Post: ' + (ps ? (ps.enabled ? ps.tier + (ps.ssao ? ' · SSAO' : '') + ' · bloom×' + ps.bloomMips + ' · ' + ps.passes + ' pases · ' + ps.cpuMs.toFixed(2) + ' ms CPU' : 'apagado' + (ps.failed ? ' (' + ps.failed + ')' : '')) : 'no disponible') + ' · modo ' + E.pref,
        'Dibujo: ' + rc + ' llamadas · ' + Math.round(rt / 1000) + 'k triángulos' + (inf ? ' · ' + inf.memory.geometries + ' geom · ' + inf.memory.textures + ' tex' + (inf.programs ? ' · ' + inf.programs.length + ' prog' : '') : ''),
        'Física: 60 Hz fijo · interpolación ' + (E.interp.enabled ? 'sí' : 'no') + ' · cámara ' + (E.camera.hit ? 'chocando' : 'libre') + ' (' + (E.camera.lastDist || 0).toFixed(1) + ')' + (E.input.connected ? ' · 🎮' : ''),
        'JS ' + mem + (E.gpuName ? ' · ' + E.gpuName : '')
      ];
      H.txt.textContent = lines.join('\n'); drawGraph();
    };
    function drawGraph() {
      const ctx = H.ctx; if (!ctx) return; const s = E.clock.samples(), W = H.cv.width, Hh = H.cv.height;
      ctx.clearRect(0, 0, W, Hh); ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fillRect(0, 0, W, Hh);
      const y60 = Hh - (16.7 / 33.4) * Hh; ctx.strokeStyle = 'rgba(120,255,170,.5)'; ctx.beginPath(); ctx.moveTo(0, y60); ctx.lineTo(W, y60); ctx.stroke();
      for (let i = 0; i < s.length; i++) { const v = s[i], h = Math.min(Hh, (v / 33.4) * Hh); ctx.fillStyle = v < 18 ? '#5af78e' : v < 34 ? '#f3f99d' : '#ff6e6e'; ctx.fillRect(i, Hh - h, 1, h); }
    }
    return H;
  }

  // ════════════════════════════════════════════════════════════════════════════════════════════
  // CrixEngine (estado global)
  // ════════════════════════════════════════════════════════════════════════════════════════════
  const PREFS = ['auto', 'ultra', 'high', 'medium', 'off'];
  const E = { version: 1, renderer: null, scene: null, camera: null, post: null, pref: 'auto', cap: 'ultra', gpuName: '', renderMs: 0, errors: 0, broken: false };
  E.clock = makeClock(); E.interp = makeInterp(); E.camera = makeCamera(); E.input = makeInput(); E.gov = new Governor({ start: 0 }); E.hud = makeHud(E);
  E.LEVELS = LEVELS; E.Governor = Governor; E.segBox = segBox; E.detectRefresh = detectRefresh; E.radial = radial;
  E.threeCamera = null;   // E.camera es el rig de cámara del motor; la cámara de Three va en E.threeCamera

  function readPref() { const q = String(store.get('crix_post') || 'auto').toLowerCase(); return PREFS.indexOf(q) >= 0 ? q : 'auto'; }
  function capTier() { return root.CrixGFX && root.CrixGFX.Q && root.CrixGFX.Q.quality === 'ultra' ? 'ultra' : 'high'; }
  function isMobile() {
    try { const n = root.navigator || {}; return /Android|webOS|iPhone|iPad|iPod/i.test(n.userAgent || '') || (n.platform === 'MacIntel' && n.maxTouchPoints > 1); } catch (_) { return false; }
  }
  function levelsFor(pref) {
    const cap = capTier();
    const allowed = LEVELS.filter(l => !(cap === 'high' && l.tier === 'ultra'));
    if (pref === 'auto') return allowed;
    return [{ tier: pref, scale: 1 }];
  }
  function startIndex(pref, levels) {
    if (pref !== 'auto') return 0;
    if (!isMobile()) return 0;
    const n = root.navigator || {}, strong = (n.deviceMemory || 4) >= 6 && (n.hardwareConcurrency || 4) >= 8;
    const want = strong ? { tier: 'high', scale: 0.85 } : { tier: 'medium', scale: 0.85 };
    const i = levels.findIndex(l => l.tier === want.tier && l.scale === want.scale);
    return i >= 0 ? i : Math.min(levels.length - 1, 2);
  }
  function applyLevel() { const l = E.gov.levels[E.gov.idx]; if (E.post && E.post.enabled && l) { E.post.setTier(l.tier); E.post.setScale(l.scale); } }

  function buildPipeline() {
    try { if (E.post) E.post.dispose(); } catch (_) {}
    E.post = null; E.cap = capTier();
    if (E.pref === 'off' || !root.CrixPost || !root.CrixGFX || !E.renderer) return;
    const levels = levelsFor(E.pref), start = startIndex(E.pref, levels);
    E.gov = new Governor({ levels, start, auto: E.pref === 'auto' });
    E.gov.targetMs = 1000 / 60;
    const l = levels[start];
    E.post = root.CrixPost.attach(E.renderer, { tier: l.tier, scale: l.scale });
  }

  // attach(renderer, scene, camera): se llama una vez, cuando el juego crea su renderer.
  E.attach = function (renderer, scene, camera) {
    try {
      E.renderer = renderer; E.scene = scene; E.threeCamera = camera; E.pref = readPref();
      // Interruptores de diagnóstico (localStorage): crix_interp / crix_cam / crix_pad = 'off' apagan cada parte por separado.
      if (store.get('crix_interp') === 'off') E.interp.enabled = false;
      if (store.get('crix_cam') === 'off') E.camera.enabled = false;
      if (store.get('crix_pad') === 'off') E.input.enabled = false;
      try { const gl = renderer.getContext(), d = gl && gl.getExtension && gl.getExtension('WEBGL_debug_renderer_info'); if (d) E.gpuName = String(gl.getParameter(d.UNMASKED_RENDERER_WEBGL) || '').replace(/ANGLE \(|\)$/g, '').slice(0, 60); } catch (_) {}
      buildPipeline();
      if (HAS_DOM && !E._keys) {
        E._keys = true;
        root.addEventListener('keydown', e => {
          if (e.code !== 'F3' || e.repeat) return;
          const g = document.getElementById('s-game'); if (g && !g.classList.contains('active')) return;
          e.preventDefault(); E.hud.toggle();
        });
        root.addEventListener('gamepadconnected', ev => { try { if (typeof root.showToast === 'function') root.showToast('🎮 Mando conectado'); } catch (_) {} });
        root.addEventListener('gamepaddisconnected', () => { try { if (typeof root.showToast === 'function') root.showToast('🎮 Mando desconectado'); } catch (_) {} });
        if (store.get('crix_hud') === '1') E.hud.set(true);
      }
      return true;
    } catch (e) { E.errors++; log('warn', 'No se pudo iniciar el motor: ' + (e && e.message || e)); return false; }
  };

  // frameStart(dtSeg): al comienzo de cada fotograma del juego (con el dt ya acotado por el juego).
  E.frameStart = function (dtSec) {
    try {
      const ms = num(dtSec, 0.016) * 1000; E.clock.tick(ms);
      if (E.post && E.post.enabled) { const i = E.gov.update(ms); if (i >= 0) applyLevel(); }
      if (E.hud.on) E.hud.draw(false);
    } catch (e) { E.errors++; }
  };

  // render(scene, camera, dt): devuelve true si dibujó (con post-proceso); false → el juego dibuja como siempre.
  E.render = function (scene, camera, dt) {
    if (!E.post || !E.post.enabled) return false;
    try { const t0 = now(); E.post.render(scene, camera, dt); E.renderMs = E.renderMs * 0.9 + (now() - t0) * 0.1; return true; }
    catch (e) { E.errors++; if (E.errors > 3) { try { E.post.fail('error repetido'); } catch (_) {} } return false; }
  };

  // Calidad desde Configuración → Gráficos: 'auto' | 'ultra' | 'high' | 'medium' | 'off'.
  E.getQuality = function () { return E.pref; };
  E.setQuality = function (v) {
    v = String(v || 'auto').toLowerCase(); if (PREFS.indexOf(v) < 0) v = 'auto';
    store.set('crix_post', v); E.pref = v;
    if (E.renderer) { try { if (E.post) E.post.dispose(); } catch (_) {} buildPipeline(); }
    return E.pref;
  };
  E.stats = function () { return { fps: E.clock.fps, avgMs: E.clock.avgMs, p95Ms: E.clock.p95Ms, maxMs: E.clock.maxMs, refreshHz: E.clock.refreshHz, pref: E.pref, post: E.post && E.post.getStats ? E.post.getStats() : null, level: E.gov.levels[E.gov.idx] }; };
  E.resetWorld = function () { E.interp.reset(); E.camera.reset(); };
  // Escala de la resolución interna respecto del lienzo (1 = completa). Los puntos de Three miden su tamaño en píxeles del lienzo,
  // así que las partículas (crix-fx.js) lo usan para verse igual de grandes con la resolución dinámica.
  E.renderScale = function () { return E.post && E.post.enabled ? E.post.scale : 1; };

  return E;
});

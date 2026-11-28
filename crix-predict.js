/* Crix — suavizado de lo que mueven los scripts del servidor (y la física) en el cliente.
 *
 * El servidor manda posiciones a ~20 Hz (script: scene_batch; física: world_delta), cada paquete con la hora del servidor `t`.
 *
 * MODO POR DEFECTO: interpolación por línea de tiempo («snapshot interpolation»), como los juegos de red:
 *   1. Cada pieza guarda sus últimas muestras (t, pose). El cliente dibuja el pasado cercano de la línea de tiempo del servidor:
 *      `ahora − offset − retardo`, con ~100 ms de retardo (se agranda solo si la red tiene jitter o si el servidor va más lento).
 *   2. La pose que se dibuja es la INTERPOLACIÓN entre las dos muestras que rodean ese instante. No se adivina nada (no hay velocidad
 *      ni aceleración estimadas), así que no hay rebotes: nunca se pasa de la última posición real del servidor.
 *   3. Todas las piezas usan la MISMA hora y el MISMO retardo: las piezas de un Model (raíz + uniones) que salieron en el mismo tick del
 *      servidor se dibujan sincronizadas aunque sus paquetes hayan llegado en momentos distintos.
 *   4. Y como el reloj de render es «hora del servidor − retardo», todos los jugadores ven lo mismo en el mismo instante real,
 *      sin importar su ping (cada uno compensa su propia latencia mínima).
 *   5. Una pieza quieta que vuelve a moverse no «resbala» desde su última posición vieja: se mantiene quieta hasta un instante antes
 *      de la primera muestra nueva. Los teletransportes (velocidad > MAX_SPEED) no se interpolan.
 *   6. El reloj (offset) y el retardo se corrigen despacio (nunca más rápido que el propio tiempo), así el tiempo de render jamás
 *      retrocede ni da saltos.
 *
 * MODO DE RESPALDO `{mode:'extrap'}` (el sistema anterior): estima velocidad/aceleración con las dos últimas muestras y extrapola
 * ~1,5 intervalos hacia adelante. Se mantiene por si hace falta comparar: en el navegador `localStorage.setItem('crix_net','extrap')`.
 *
 * Es un módulo puro (sin DOM ni three.js): funciona igual en el navegador (window.CrixPredict) y en Node (tests).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CrixPredict = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MAX_SPEED = 150;       // studs/s: más rápido = teletransporte, no se interpola ni se extrapola
  const MAX_SPIN = 40;         // rad/s
  const MIN_DT = 0.004;        // s: paquetes más juntos que esto se ignoran para la velocidad
  const MAX_GAP = 0.5;         // s: un hueco mayor reinicia la velocidad
  const MAX_ACCEL = 400;       // studs/s²
  const ACCEL_GAIN = 0.5;      // cuánto de la aceleración medida se usa (ruido de cuantización)
  const HOLD_GAP = 0.2;        // s: si pasó más que esto sin muestras, la pieza estaba quieta (el servidor solo manda lo que cambia)
  const BUF_MAX = 12;          // muestras por pieza
  const AXES = ['x', 'y', 'z'], ROT = ['rx', 'ry', 'rz'];

  const wrap = a => { a %= Math.PI * 2; if (a > Math.PI) a -= Math.PI * 2; else if (a < -Math.PI) a += Math.PI * 2; return a; };
  const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;

  function create(options) {
    const opt = Object.assign({ lead: 0, maxHorizon: 0.25, minHorizon: 0.06, accel: true, mode: 'interp', minDelay: 0.1, maxDelay: 0.3 }, options || {});
    const interp = opt.mode !== 'extrap';
    const ents = new Map();
    let off = null;            // ms: llegada − t mínimo observado (modo extrap)
    let lead = opt.lead;       // s (modo extrap)

    // ── Reloj ──
    function clock(t, recv) {
      const s = recv - t;
      if (off === null || s < off) off = s;
      else off += (s - off) * 0.02;           // deriva lenta hacia arriba (el reloj del cliente y el del servidor se separan)
    }

    // Reloj del modo interp: offset = mínimo de (llegada − t) en una ventana de ~3 s, corregido con límite de velocidad
    // (un offset que cambia a saltos haría saltar el tiempo de render).
    let bMin = Infinity, bStart = 0, bHist = [], offI = null, offAt = 0;
    let jmax = 0, jAt = 0;                    // s: peor retraso reciente de un paquete respecto al mínimo (decae 50 ms por segundo)
    let ivlPeak = 0.05, ivAt = 0;             // s: intervalo entre paquetes de la pieza más lenta (decae 20 ms por segundo)
    let delay = opt.minDelay, delayAt = 0;    // s: retardo de render actual
    function clockI(t, recv) {
      const s = recv - t;
      if (!bStart) bStart = recv;
      if (s < bMin) bMin = s;
      if (recv - bStart >= 500) { bHist.push(bMin); if (bHist.length > 5) bHist.shift(); bMin = Infinity; bStart = recv; }
      let target = bMin; for (let i = 0; i < bHist.length; i++) if (bHist[i] < target) target = bHist[i];
      if (offI === null) { offI = target; offAt = recv; }
      else {
        const dts = Math.max(0, (recv - offAt) / 1000); offAt = recv;
        const lim = (target > offI ? 40 : 20) * dts;      // ms de corrección por segundo: 4 % / 2 % de velocidad de reproducción como máximo
        offI += clamp(target - offI, -lim, lim);
      }
      const dj = jAt ? Math.max(0, (recv - jAt) / 1000) : 0; jAt = recv;
      jmax = Math.max(Math.min(0.4, Math.max(0, s - offI) / 1000), jmax - dj * 0.05);
    }
    function updateDelay(now) {
      const dts = delayAt ? clamp((now - delayAt) / 1000, 0, 0.25) : 0; delayAt = now;
      const tgt = clamp(Math.max(opt.minDelay, ivlPeak * 1.1 + jmax), opt.minDelay, opt.maxDelay);
      delay += clamp(tgt - delay, -0.01 * dts, 0.1 * dts);   // sube ≤ 100 ms/s y baja ≤ 10 ms/s → el tiempo de render nunca retrocede
      return delay;
    }

    // Añade una muestra al búfer de la pieza. Devuelve true si fue un teletransporte (el historial se descarta).
    function bufAdd(e, t, cur) {
      const buf = e.buf, last = buf[buf.length - 1];
      if (last && t - last.t < MIN_DT * 1000) { Object.assign(last, cur); last.t = t; return false; }   // muy junta: sustituye a la anterior
      let tele = false;
      if (last) {
        const dt = (t - last.t) / 1000;
        if (dt > HOLD_GAP) {   // estaba quieta: se queda en su pose vieja hasta un instante antes de la muestra nueva
          const ht = t - clamp(e.interval, 0.03, 0.1) * 1000;
          if (ht > last.t) buf.push(Object.assign({}, last, { t: ht }));
        }
        const prev = buf[buf.length - 1];
        const d = Math.hypot(cur.x - prev.x, cur.y - prev.y, cur.z - prev.z), span = (t - prev.t) / 1000;
        if (span > 0 && d / span > MAX_SPEED) { buf.length = 0; tele = true; }
      }
      buf.push(Object.assign({ t }, cur));
      if (buf.length > BUF_MAX) buf.splice(0, buf.length - BUF_MAX);
      return tele;
    }

    // Registra una muestra del servidor. `st` = {x,y,z,rx,ry,rz}. Devuelve false si es vieja (fuera de orden).
    function push(id, t, st, recv) {
      if (!(t > 0)) return false;
      if (interp) clockI(t, recv); else clock(t, recv);
      const key = String(id);
      let e = ents.get(key);
      const cur = { x: st.x || 0, y: st.y || 0, z: st.z || 0, rx: st.rx || 0, ry: st.ry || 0, rz: st.rz || 0 };
      if (!e) { ents.set(key, e = { t, p: cur, v: null, w: null, a: null, interval: 0.05, still: 0, buf: interp ? [Object.assign({ t }, cur)] : null, teleported: false }); return true; }
      if (t <= e.t) return false;
      const dt = (t - e.t) / 1000;
      e.teleported = false;
      if (dt < MIN_DT) { if (interp) bufAdd(e, t, cur); e.p = cur; e.t = t; return true; }
      if (dt > MAX_GAP) {
        e.v = null; e.w = null; e.a = null;
        if (interp) e.teleported = bufAdd(e, t, cur);
        e.p = cur; e.t = t; return true;
      }
      const v = { x: (cur.x - e.p.x) / dt, y: (cur.y - e.p.y) / dt, z: (cur.z - e.p.z) / dt };
      const w = { x: wrap(cur.rx - e.p.rx) / dt, y: wrap(cur.ry - e.p.ry) / dt, z: wrap(cur.rz - e.p.rz) / dt };
      if (dt <= HOLD_GAP) e.interval = e.interval * 0.7 + dt * 0.3;   // los huecos largos (pieza quieta) no cuentan como intervalo
      const teleport = Math.hypot(v.x, v.y, v.z) > MAX_SPEED;
      if (teleport) { e.v = null; e.w = null; e.a = null; }
      else {
        if (opt.accel && e.v && dt < 0.25) {
          let a = { x: (v.x - e.v.x) / dt, y: (v.y - e.v.y) / dt, z: (v.z - e.v.z) / dt };
          const m = Math.hypot(a.x, a.y, a.z);
          if (m > MAX_ACCEL) { const k = MAX_ACCEL / m; a = { x: a.x * k, y: a.y * k, z: a.z * k }; }
          // suavizado: una aceleración aislada (ruido) no domina
          e.a = e.a ? { x: e.a.x * 0.5 + a.x * 0.5, y: e.a.y * 0.5 + a.y * 0.5, z: e.a.z * 0.5 + a.z * 0.5 } : { x: a.x * 0.5, y: a.y * 0.5, z: a.z * 0.5 };
        } else e.a = null;
        e.v = v;
        e.w = Math.hypot(w.x, w.y, w.z) < MAX_SPIN ? w : null;
      }
      e.still = Math.hypot(v.x, v.y, v.z) < 1e-3 && !(e.w && Math.hypot(e.w.x, e.w.y, e.w.z) > 1e-3) ? e.still + 1 : 0;
      if (interp) {
        e.teleported = bufAdd(e, t, cur);
        if (dt <= HOLD_GAP) { const di = ivAt ? Math.max(0, (recv - ivAt) / 1000) : 0; ivAt = recv; ivlPeak = Math.max(ivlPeak - 0.02 * di, e.interval); }
      }
      e.p = cur; e.t = t;
      e.teleported = e.teleported || teleport;
      return true;
    }

    // Modo extrap (anterior): estado predicho para el instante `now` (ms, mismo reloj que `recv`).
    function sampleExtrap(e, now, out) {
      const H = clamp(e.interval * 1.5, opt.minHorizon, opt.maxHorizon);
      const raw = off === null ? 0 : (now - off - e.t) / 1000;     // s desde que el servidor tomó la muestra (sin jitter)
      const age = clamp(raw, 0, H) + lead;
      // Si pasado el horizonte no llega otro paquete, lo normal es que la pieza se haya detenido (fin de un tween): la extrapolación
      // se apaga en ~0,15 s y la pieza queda EXACTAMENTE en la última posición del servidor (sin sobrepaso permanente).
      const fade = raw <= H ? 1 : clamp(1 - (raw - H) / 0.15, 0, 1);
      const v = e.v, w = e.w, a = e.a;
      for (let i = 0; i < 3; i++) {
        const k = AXES[i];
        let d = v ? v[k] * age : 0;
        if (a && v) {
          const ad = 0.5 * a[k] * age * age * ACCEL_GAIN;
          // la corrección por aceleración nunca debe invertir el sentido ni pasar de la mitad del avance lineal
          d += clamp(ad, -Math.abs(d) * 0.5, Math.abs(d) * 0.5);
        }
        out[k] = e.p[k] + d * fade;
        out[ROT[i]] = e.p[ROT[i]] + (w ? w[k] * age * fade : 0);
      }
      out.moving = !!(v && (Math.abs(v.x) + Math.abs(v.y) + Math.abs(v.z) > 1e-3)) || !!(w && Math.abs(w.x) + Math.abs(w.y) + Math.abs(w.z) > 1e-3);
      return out;
    }

    // Modo interp: pose en la línea de tiempo del servidor, `delay` segundos atrás.
    function sampleInterp(e, now, out) {
      const buf = e.buf, n = buf.length, rt = now - offI - updateDelay(now) * 1000;
      const first = buf[0], last = buf[n - 1];
      let a, b, k = 0;
      if (rt >= last.t) a = b = last;
      else if (rt <= first.t) a = b = first;
      else {
        let i = n - 1; while (i > 0 && buf[i - 1].t > rt) i--;
        a = buf[i - 1]; b = buf[i]; k = (rt - a.t) / (b.t - a.t);
      }
      for (let i = 0; i < 3; i++) {
        out[AXES[i]] = a[AXES[i]] + (b[AXES[i]] - a[AXES[i]]) * k;
        out[ROT[i]] = a[ROT[i]] + wrap(b[ROT[i]] - a[ROT[i]]) * k;
      }
      out.moving = n > 1 && rt < last.t;   // «moviéndose» hasta alcanzar la última muestra: así la pieza no se da por llegada antes de tiempo
      return out;
    }

    function sample(id, now, out) {
      const e = ents.get(String(id)); if (!e) return null;
      out = out || {};
      return interp && offI !== null ? sampleInterp(e, now, out) : sampleExtrap(e, now, out);
    }

    return {
      push, sample, clock: interp ? clockI : clock,
      setLead(s) { lead = clamp(+s || 0, 0, 0.15); },
      reset(id) { ents.delete(String(id)); },
      clear() { ents.clear(); off = null; offI = null; bMin = Infinity; bStart = 0; bHist = []; jmax = 0; jAt = 0; delayAt = 0; delay = opt.minDelay; ivlPeak = 0.05; ivAt = 0; },
      vel(id) { const e = ents.get(String(id)); return e ? e.v : null; },
      ang(id) { const e = ents.get(String(id)); return e ? e.w : null; },
      interval(id) { const e = ents.get(String(id)); return e ? e.interval : 0.05; },
      teleported(id) { const e = ents.get(String(id)); return !!(e && e.teleported); },
      has(id) { return ents.has(String(id)); },
      get mode() { return interp ? 'interp' : 'extrap'; },
      get delay() { return interp ? delay : lead; },
      get offset() { return interp ? offI : off; }
    };
  }

  return { create, wrap, MAX_SPEED };
});

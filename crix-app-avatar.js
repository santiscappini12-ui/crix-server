/* ──────────────────────────────────────────────────────────────────────────────────────────────
 *  Crix.avatar — el avatar de Crix dentro de las apps (corre en el iframe de la app).
 *
 *  Lo carga bajo demanda el SDK (crix-app-sdk.js) la primera vez que la app usa Crix.avatar.
 *  Usa el MISMO modelo y las mismas animaciones que los juegos (crix-avatar.js): no hay copia aparte.
 *
 *    create()  → personaje 3D para una escena de three.js (con física propia o de cualquier motor)
 *    sprite()  → el mismo personaje dibujado en un <canvas>, para apps 2D
 *
 *  Unidades: el avatar mide AVATAR_H (3.05) con los pies en y = 0. speed y vy van en unidades/segundo.
 * ────────────────────────────────────────────────────────────────────────────────────────────── */
(function (global) {
  'use strict';
  if (global.CrixAppAvatar) return;
  const AVATAR_H = 3.05;
  const BASE = global.CrixAssetBase || '';
  const THREE_URL = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';

  const script = src => new Promise((ok, fail) => {
    const s = document.createElement('script'); s.src = src; s.async = false;
    s.onload = ok; s.onerror = () => { s.remove(); fail(new Error('No se pudo cargar ' + src)); };
    (document.head || document.documentElement).appendChild(s);
  });

  let loading = null;
  function load() {
    if (loading) return loading;
    loading = (async () => {
      if (!global.THREE) await script(THREE_URL);
      if (!global.THREE.GLTFLoader) await script(BASE + '/GLTFLoader.js');
      if (!global.CrixAnim) await script(BASE + '/crix-anim.js');
      if (!global.CrixAvatar) await script(BASE + '/crix-avatar.js');
      const A = global.CrixAvatar;
      if (!A || !A.build) throw new Error('El avatar necesita THREE (r128) como variable global');
      A.preload();
      await new Promise(done => A.onModelReady(done));   // si el .glb falla, queda el muñeco básico
      return A;
    })();
    loading.catch(() => { loading = null; });
    return loading;
  }

  // Aspecto a usar: opts.look, el de opts.player, o el propio.
  const lookOf = opts => opts.look || (opts.player && opts.player.look) || (!opts.player && global.Crix && global.Crix.me && global.Crix.me.look) || {};

  async function create(opts) {
    opts = opts || {};
    const A = await load(), THREE = global.THREE;
    const av = A.build(lookOf(opts), { shadows: opts.shadows !== false });
    const object = new THREE.Group(); object.add(av.root);   // la app mueve/rota/escala `object`; el interior es del avatar
    const k = opts.height > 0 ? opts.height / AVATAR_H : 1; object.scale.setScalar(k);
    let last = null, air = 0, disposed = false;
    const api = {
      object, height: AVATAR_H * k, raw: av,
      // Animación según el movimiento: { speed, vy, onGround, reverse, lookX, lookY } en unidades de la app.
      update(dt, s) {
        if (disposed) return api;
        s = s || {}; dt = Number(dt) || 0;
        const speed = s.speed !== undefined ? s.speed / k : (s.moving ? 13.8 : 0);
        A.update(av, dt, { speed, onGround: s.onGround !== false, vy: (Number(s.vy) || 0) / k / 60, reverse: !!s.reverse, lookX: s.lookX, lookY: s.lookY });
        return api;
      },
      // Para física propia: se le pasa dónde están los PIES del cuerpo en cada cuadro y deduce posición, velocidad, salto y hacia dónde mira.
      sync(pos, dt, s) {
        if (disposed || !pos) return api;
        s = s || {}; dt = Number(dt) || 0;
        const p = { x: Number(pos.x) || 0, y: Number(pos.y) || 0, z: Number(pos.z) || 0 };
        let vx = 0, vy = 0, vz = 0;
        if (last && dt > 0) { vx = (p.x - last.x) / dt; vy = (p.y - last.y) / dt; vz = (p.z - last.z) / dt; }
        last = p; object.position.set(p.x, p.y, p.z);
        const speed = Math.hypot(vx, vz);
        // sin onGround: se considera en el aire si sube o baja rápido durante unas décimas (una rampa o un escalón no cuentan)
        air = Math.abs(vy) > 4 * k ? air + dt : 0;
        const onGround = s.onGround !== undefined ? !!s.onGround : air < 0.08;
        if (s.turn !== false && speed > 0.6 * k) {
          const want = Math.atan2(vx, vz), d = Math.atan2(Math.sin(want - object.rotation.y), Math.cos(want - object.rotation.y));
          object.rotation.y += d * Math.min(1, dt * 12);
        }
        return api.update(dt, Object.assign({}, s, { speed, vy, onGround }));
      },
      // Gestos: 'wave', 'dance', 'sit', 'punch'… (lista en Crix.avatar.animations). Devuelve false si no existe.
      play(name, o) { return A.playAnimation(av, name, o); },
      stop(name) { A.stopAnimation(av, name); return api; },
      // Animaciones propias (formato del Animador del Studio, pistas kind:'bone'): reemplazan idle/walk/run/jump/fall o un gesto.
      //   av.setAnims({ idle: definicion, wave: otraDefinicion })   ·   av.setAnims(null) vuelve a las de Crix
      setAnims(map) {
        if (!map) { A.setAnims(av, null); return api; }
        const lib = global.CrixAnimLib || (global.CrixAnimLib = []), refs = {};
        for (const slot of Object.keys(map)) {
          let d = map[slot]; if (!d) continue;
          if (typeof d === 'object') { d = global.CrixAnim.sanitize(d); const i = lib.findIndex(x => x.id === d.id); if (i < 0) lib.push(d); else lib[i] = d; d = d.id; }
          refs[slot] = { t: 'crix', id: String(d) };
        }
        A.setAnims(av, refs); return api;
      },
      face(name, talk) { A.setFace(av, name, talk); return api; },
      bone(name, props) { A.setBone(av, name, props); return api; },   // { rot:[x,y,z] en grados, pos, scale, visible, color }
      resetBones(name) { A.resetBone(av, name); return api; },
      // Objeto de la app pegado a una parte del cuerpo ('HandR', 'Head', 'cabeza'…): sigue las animaciones.
      attach(boneName, obj) { const b = av.bones[A.resolveBone(boneName)]; if (b) b.add(obj); return !!b; },
      setLook(look) { A.setLook(av, look); return api; },
      dispose() { if (disposed) return; disposed = true; A.dispose(av); if (object.parent) object.parent.remove(object); }
    };
    return api;
  }

  // Un solo renderizador para todos los sprites (los navegadores limitan la cantidad de contextos WebGL).
  let shared = null;
  function renderer(w, h) {
    const THREE = global.THREE;
    if (!shared) { shared = new THREE.WebGLRenderer({ alpha: true, antialias: true }); shared.setClearColor(0x000000, 0); }
    shared.setSize(w, h, false);
    return shared;
  }

  async function sprite(opts) {
    opts = opts || {};
    const av = await create(Object.assign({}, opts, { height: 0, shadows: false }));
    const THREE = global.THREE;
    const w = Math.max(16, Math.min(1024, Math.round(opts.width || 256))), h = Math.max(16, Math.min(1024, Math.round(opts.height || 320)));
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    const scene = new THREE.Scene(); scene.add(av.object);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x666670, 0.85));
    const sun = new THREE.DirectionalLight(0xffffff, 0.5); sun.position.set(3, 6, 5); scene.add(sun);
    // margen para saltos, brazos arriba y volteretas; los pies quedan siempre en el mismo punto del lienzo
    const viewH = AVATAR_H * 1.5, viewW = viewH * w / h, feet = 0.3;
    const cam = new THREE.OrthographicCamera(-viewW / 2, viewW / 2, viewH - feet, -feet, 0.1, 100); cam.position.set(0, 0, 20);
    let turn = Number(opts.turn) || 0;
    const render = () => { const r = renderer(w, h); av.object.rotation.y = turn; r.render(scene, cam); ctx.clearRect(0, 0, w, h); ctx.drawImage(r.domElement, 0, 0, w, h); };
    const api = Object.assign({}, av, {
      canvas,
      // estado: lo mismo que en 3D (speed en unidades del avatar: 13.8 = correr normal; o moving:true) y turn (radianes, 0 = de frente).
      update(dt, s) { s = s || {}; if (s.turn !== undefined) turn = Number(s.turn) || 0; av.update(dt, s); render(); return api; },
      // Dibuja en el canvas 2D de la app: (x, y) es el punto entre los pies y `alto` la altura del personaje en píxeles.
      draw(target, x, y, alto) {
        const px = (alto || h * AVATAR_H / viewH) / AVATAR_H;
        target.drawImage(canvas, x - viewW * px / 2, y - (viewH - feet) * px, viewW * px, viewH * px);
        return api;
      }
    });
    delete api.sync;
    render();
    return api;
  }

  global.CrixAppAvatar = { load, create, sprite };
})(window);

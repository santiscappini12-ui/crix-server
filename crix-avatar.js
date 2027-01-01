/* ──────────────────────────────────────────────────────────────────────────────────────────────
 *  CrixAvatar — esqueleto, diseño y animación de avatares (cliente)
 *
 *  Un único módulo que construye el MISMO avatar para el jugador local, los jugadores remotos y los NPC.
 *  El origen del grupo está en los PIES (y = 0 es el suelo) y mide ~3.05 unidades, igual que la caja de colisión.
 *
 *  Esqueleto (25 huesos, jerarquía real: cada hueso rota alrededor de su articulación):
 *
 *     Root ─ Hips ─┬─ Spine ─ Chest ─┬─ Neck ─ Head ─┬─ Jaw
 *                  │                 │               ├─ Teeth  (dientes: setBone('Teeth', { visible: true|false }); sin orden, salen solos al abrir la boca)
 *                  │                 │               ├─ EyeL / EyeR
 *                  │                 │               └─ BrowL / BrowR (en la cara)
 *                  │                 ├─ ShoulderL ─ UpperArmL ─ LowerArmL ─ HandL
 *                  │                 └─ ShoulderR ─ UpperArmR ─ LowerArmR ─ HandR
 *                  ├─ UpperLegL ─ LowerLegL ─ FootL ─ ToesL
 *                  └─ UpperLegR ─ LowerLegR ─ FootR ─ ToesR
 *
 *  Estilos: 'cartoon' (muñeco blando de colores) y 'stick' (el mismo muñeco en arcilla de un solo color, sin articulaciones).
 *  Ambos comparten silueta, esqueleto, cara y animaciones: se puede cambiar de estilo en caliente.
 *
 *  Animación: poses procedurales por capas (locomoción + gesto + overrides de script) mezcladas con
 *  cuaterniones y suavizado exponencial. Los scripts pueden rotar/mover/escalar/ocultar/pintar cualquier hueso.
 * ────────────────────────────────────────────────────────────────────────────────────────────── */
(function (global) {
  'use strict';
  const DEG = Math.PI / 180;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const num = (v, d = 0) => { v = Number(v); return Number.isFinite(v) ? v : d; };

  // ══ PARTE COMPARTIDA (corre igual en el navegador y en Node: el servidor valida con estas mismas reglas) ══════
  // [nombre, padre, posición local de la articulación respecto al padre]
  const BONES = [
    ['Hips',       'Root',      [0, 1.30, 0]],
    ['Spine',      'Hips',      [0, 0.12, 0]],
    ['Chest',      'Spine',     [0, 0.42, 0]],
    ['Neck',       'Chest',     [0, 0.56, 0]],
    ['Head',       'Neck',      [0, 0.16, 0]],
    ['Jaw',        'Head',      [0, 0.08, 0.20]],
    ['Teeth',      'Head',      [0, 0.29, 0.62]],
    ['EyeL',       'Head',      [-0.17, 0.40, 0.42]],
    ['EyeR',       'Head',      [0.17, 0.40, 0.42]],
    ['ShoulderL',  'Chest',     [-0.44, 0.46, 0]],
    ['ShoulderR',  'Chest',     [0.42, 0.46, 0]],
    ['UpperArmL',  'ShoulderL', [-0.27, 0, 0]],
    ['UpperArmR',  'ShoulderR', [0.27, 0, 0]],
    ['LowerArmL',  'UpperArmL', [0, -0.52, 0]],
    ['LowerArmR',  'UpperArmR', [0, -0.52, 0]],
    ['HandL',      'LowerArmL', [0, -0.44, 0]],
    ['HandR',      'LowerArmR', [0, -0.44, 0]],
    ['UpperLegL',  'Hips',      [-0.24, -0.04, 0]],
    ['UpperLegR',  'Hips',      [0.24, -0.04, 0]],
    ['LowerLegL',  'UpperLegL', [0, -0.56, 0]],
    ['LowerLegR',  'UpperLegR', [0, -0.56, 0]],
    ['FootL',      'LowerLegL', [0, -0.54, 0]],
    ['FootR',      'LowerLegR', [0, -0.54, 0]],
    ['ToesL',      'FootL',     [0, -0.06, 0.30]],
    ['ToesR',      'FootR',     [0, -0.06, 0.30]],
  ];
  const BONE_NAMES = BONES.map(b => b[0]);
  // Animate reemplazable: { idle|walk|run|jump|fall|<gesto>: {t:'crix', id} | {t:'clip', n} }. Devuelve null si no queda nada válido.
  const SLOT_KEYS = ['idle', 'walk', 'run', 'jump', 'fall'];
  function sanitizeAnims(anims) {
    if (!anims || typeof anims !== 'object') return null; const o = {};
    for (const k of Object.keys(anims).slice(0, 60)) {
      const r = anims[k]; if (!r || typeof r !== 'object' || !(SLOT_KEYS.includes(k) || ANIM_NAMES.includes(k))) continue;
      if (r.t === 'crix' && typeof r.id === 'string' && r.id) o[k] = { t: 'crix', id: r.id.slice(0, 80) };
      else if (r.t === 'clip' && typeof r.n === 'string' && r.n) o[k] = { t: 'clip', n: r.n.slice(0, 120) };
    }
    return Object.keys(o).length ? o : null;
  }
  const BONE_SET = new Set(BONE_NAMES);
  const BONE_ALIAS = {
    pelvis: 'Hips', cadera: 'Hips', torso: 'Chest', pecho: 'Chest', espalda: 'Spine', cuello: 'Neck', cabeza: 'Head', mandibula: 'Jaw', dientes: 'Teeth', dentadura: 'Teeth',
    brazoizq: 'UpperArmL', brazoder: 'UpperArmR', antebrazoizq: 'LowerArmL', antebrazoder: 'LowerArmR', manoizq: 'HandL', manoder: 'HandR',
    piernaizq: 'UpperLegL', piernader: 'UpperLegR', pantorrillaizq: 'LowerLegL', pantorrillader: 'LowerLegR', pieizq: 'FootL', pieder: 'FootR',
    hombroizq: 'ShoulderL', hombroder: 'ShoulderR', ojoizq: 'EyeL', ojoder: 'EyeR',
    leftarm: 'UpperArmL', rightarm: 'UpperArmR', leftforearm: 'LowerArmL', rightforearm: 'LowerArmR', lefthand: 'HandL', righthand: 'HandR',
    leftleg: 'UpperLegL', rightleg: 'UpperLegR', leftshin: 'LowerLegL', rightshin: 'LowerLegR', leftfoot: 'FootL', rightfoot: 'FootR',
    lefttoes: 'ToesL', righttoes: 'ToesR', root: 'Root',
  };
  function resolveBone(name) {
    const s = String(name || '').replace(/[\s_\-.]/g, ''); if (!s) return null;
    if (BONE_SET.has(s)) return s;
    const low = s.toLowerCase();
    for (const b of BONE_NAMES) if (b.toLowerCase() === low) return b;
    return BONE_ALIAS[low] || null;
  }
  const ANIM_NAMES = ['wave', 'cheer', 'point', 'clap', 'dance', 'attack', 'punch', 'shrug', 'salute', 'sit', 'crouch', 'sleep', 'dead', 'swim', 'tpose', 'think', 'laugh', 'nod', 'no', 'bow', 'facepalm', 'flex', 'stretch', 'yawn', 'kick', 'spin', 'jumpingjacks', 'robot', 'floss', 'cry', 'fistpump', 'lookaround', 'backflip'];
  const ANIM_ALIAS = { saludar: 'wave', saludo: 'wave', celebrar: 'cheer', festejar: 'cheer', apuntar: 'point', aplaudir: 'clap', bailar: 'dance', golpear: 'punch', ataque: 'attack', sentarse: 'sit', sentado: 'sit', agacharse: 'crouch', dormir: 'sleep', muerto: 'dead', nadar: 'swim', pensar: 'think', reir: 'laugh', reirse: 'laugh', encoger: 'shrug', asentir: 'nod', si: 'nod', negar: 'no', reverencia: 'bow', inclinarse: 'bow', musculos: 'flex', estirar: 'stretch', estirarse: 'stretch', bostezar: 'yawn', patada: 'kick', patear: 'kick', girar: 'spin', tijeras: 'jumpingjacks', llorar: 'cry', puno: 'fistpump', mirar: 'lookaround', voltereta: 'backflip', saltomortal: 'backflip' };
  function resolveAnim(name) { const s = String(name || '').toLowerCase(); return ANIM_NAMES.includes(s) ? s : (ANIM_ALIAS[s] || null); }
  const FACES = ['neutral', 'happy', 'sad', 'angry', 'surprised', 'sleepy', 'wink', 'smug', 'scared', 'talk', 'dead', 'laugh', 'cry', 'love', 'dizzy', 'hurt', 'yawn', 'tongue', 'evil'];
  const HAIRS = ['none', 'short', 'spiky', 'long', 'bun', 'cap', 'mohawk'];
  const SHAPES = ['box', 'sphere', 'cylinder', 'cone', 'capsule'];
  // Piezas del cuerpo a las que se les puede elegir color por separado (look.parts = { Hueso: '#rrggbb' }; sin entrada = color de arcilla).
  const PART_KEYS = ['Head', 'Chest', 'Spine', 'Hips', 'UpperArmL', 'UpperArmR', 'LowerArmL', 'LowerArmR', 'HandL', 'HandR', 'UpperLegL', 'UpperLegR', 'LowerLegL', 'LowerLegR', 'FootL', 'FootR'];
  const PART_LABELS = { Head: 'Cabeza', Chest: 'Pecho', Spine: 'Abdomen', Hips: 'Pelvis', UpperArmL: 'Brazo izq.', UpperArmR: 'Brazo der.', LowerArmL: 'Antebrazo izq.', LowerArmR: 'Antebrazo der.', HandL: 'Mano izq.', HandR: 'Mano der.', UpperLegL: 'Muslo izq.', UpperLegR: 'Muslo der.', LowerLegL: 'Pantorrilla izq.', LowerLegR: 'Pantorrilla der.', FootL: 'Pie izq.', FootR: 'Pie der.' };
  const CLAY_HEX = '#dcdad6';
  const DEFAULT_LOOK = { style: 'stick', skin: '#ffd9b3', shirt: null, pants: '#3a4668', shoes: '#22262e', hair: 'none', hairColor: '#3b2a1e', eyes: '#1b1f2a', face: 'happy', scale: 1, equip: [], parts: {} };
  const MAX_ACCESSORIES = Infinity;   // sin límite de accesorios por avatar
  const MAX_EQUIPPED = Infinity, MAX_ACC_PARTS = 16;   // accesorios del perfil que se pueden llevar puestos / piezas por accesorio
  const ACC_ID_RE = /^ac_[a-z0-9]{6,24}$/;
  // Todos los avatares son el muñeco de arcilla de un solo color (la referencia). Poner en false para volver a permitir 'cartoon'.
  const FORCE_CLAY = true;

  const normalizeHex = (v, fallback) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) ? v : fallback;
  // Aspecto obligatorio: muñeco de arcilla calvo, aunque el look guardado diga otra cosa.
  function forceClay(o) { if (FORCE_CLAY) { o.style = 'stick'; o.hair = 'none'; } return o; }
  function sanitizeLook(src, base) {
    const o = Object.assign({}, base || DEFAULT_LOOK);
    if (!src || typeof src !== 'object') { o.parts = Object.assign({}, o.parts || {}); return forceClay(o); }
    if (src.style === 'cartoon' || src.style === 'stick') o.style = src.style;
    for (const k of ['skin', 'shirt', 'pants', 'shoes', 'hairColor', 'eyes']) if (src[k] !== undefined) o[k] = src[k] === null ? null : normalizeHex(src[k], o[k]);
    if (HAIRS.includes(src.hair)) o.hair = src.hair;
    if (FACES.includes(src.face)) o.face = src.face;
    if (src.scale !== undefined) o.scale = clamp(num(src.scale, 1), 0.25, 4);
    if (Array.isArray(src.equip)) o.equip = [...new Set(src.equip.filter(id => typeof id === 'string' && ACC_ID_RE.test(id)))].slice(0, MAX_EQUIPPED);
    else if (Array.isArray(o.equip)) o.equip = o.equip.slice();
    // Color por pieza: si viene `parts` REEMPLAZA a todo el conjunto (así quitar un color es simplemente no mandarlo); si no viene, se conserva el anterior.
    if (src.parts !== undefined) { o.parts = {}; if (src.parts && typeof src.parts === 'object') for (const k of PART_KEYS) { const c = normalizeHex(src.parts[k], null); if (c) o.parts[k] = c.toLowerCase(); } }
    else o.parts = Object.assign({}, o.parts || {});
    return forceClay(o);
  }
  // Aspecto guardado en el PERFIL: la expresión y el tamaño NO se eligen desde el menú (los cambian solo las animaciones y los scripts),
  // así que nunca se guardan ni se envían desde la cuenta.
  function profileLook(src) { const o = sanitizeLook(src, {}); delete o.face; delete o.scale; return o; }
  const vec3 = (v, lo, hi, d = 0) => { const a = Array.isArray(v) ? v : (v && typeof v === 'object' ? [v.x, v.y, v.z] : null); return a ? [clamp(num(a[0], d), lo, hi), clamp(num(a[1], d), lo, hi), clamp(num(a[2], d), lo, hi)] : null; };
  // Propiedades de un hueso (rotación en GRADOS). Devuelve null si no hay nada válido.
  function sanitizeBoneProps(p) {
    if (!p || typeof p !== 'object') return null; const o = {};
    const rot = vec3(p.rot !== undefined ? p.rot : p.rotation, -3600, 3600); if (rot) o.rot = rot;
    const pos = vec3(p.pos !== undefined ? p.pos : (p.position !== undefined ? p.position : p.offset), -20, 20); if (pos) o.pos = pos;
    const sc = p.scale !== undefined ? p.scale : p.scl;
    if (sc !== undefined) { if (typeof sc === 'number') { const k = clamp(num(sc, 1), 0.01, 20); o.scale = [k, k, k]; } else { const v = vec3(sc, 0.01, 20, 1); if (v) o.scale = v; } }
    if (p.weight !== undefined) o.weight = clamp(num(p.weight, 1), 0, 1);
    if (p.mode === 'add' || p.mode === 'set') o.mode = p.mode;
    if (p.duration !== undefined || p.time !== undefined) o.duration = clamp(num(p.duration !== undefined ? p.duration : p.time, 0), 0, 30);
    if (p.visible !== undefined) o.visible = !!p.visible;
    const c = normalizeHex(p.color, null); if (c) o.color = c;
    if (p.reset === true) o.reset = true;
    return Object.keys(o).length ? o : null;
  }
  function sanitizeAccessory(bone, spec) {
    const b = resolveBone(bone); if (!b || b === 'Root') return null; spec = spec && typeof spec === 'object' ? spec : {};
    const o = { bone: b, shape: SHAPES.includes(spec.shape) ? spec.shape : 'box' };
    o.size = vec3(spec.size, 0.01, 12, 0.3) || [0.3, 0.3, 0.3];
    o.offset = vec3(spec.offset !== undefined ? spec.offset : spec.position, -12, 12) || [0, 0, 0];
    o.rotation = vec3(spec.rotation, -3600, 3600) || [0, 0, 0];
    o.color = normalizeHex(spec.color, '#c0c8d6');
    if (spec.opacity !== undefined) o.opacity = clamp(num(spec.opacity, 1), 0.05, 1);
    const em = normalizeHex(spec.emissive, null); if (em) o.emissive = em;
    return o;
  }
  // ── Accesorios del perfil: los crea la gente (formas + un modelo .glb opcional) y se llevan puestos con look.equip ──
  // Definición: { name, parts:[{ bone, shape:'box'|'sphere'|'cylinder'|'cone'|'capsule'|'model', size, offset, rotation, color?, opacity?, emissive? }] }.
  // La ubicación (hueso + posición + rotación + tamaño) la elige quien lo crea ANTES de subirlo, y es la misma para todos los que lo usen.
  const r3 = a => a && a.map(x => Math.round(x * 1000) / 1000);
  // Imagen pegada al cuerpo (ropa, ombligo, dibujos): solo data: PNG/JPG/WebP chica, nunca enlaces externos.
  const IMG_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/, IMG_MAX_CHARS = 120000, IMG_MAX_PARTS = 4;
  function sanitizeAccPart(p) {
    if (!p || typeof p !== 'object') return null;
    const bone = resolveBone(p.bone); if (!bone || bone === 'Root') return null;
    const model = p.shape === 'model', image = p.shape === 'image';
    if (image && !(typeof p.img === 'string' && p.img.length <= IMG_MAX_CHARS && IMG_RE.test(p.img))) return null;
    const o = { bone, shape: model ? 'model' : image ? 'image' : (SHAPES.includes(p.shape) ? p.shape : 'box') };
    if (image) o.img = p.img;
    o.size = r3(vec3(p.size, 0.01, 12, model ? 1 : 0.3)) || (model ? [1, 1, 1] : [0.3, 0.3, 0.3]);
    o.offset = r3(vec3(p.offset, -12, 12)) || [0, 0, 0];
    o.rotation = r3(vec3(p.rotation, -3600, 3600)) || [0, 0, 0];
    if (!model && !image) {
      o.color = normalizeHex(p.color, '#c0c8d6');
      if (p.opacity !== undefined) o.opacity = Math.round(clamp(num(p.opacity, 1), 0.05, 1) * 100) / 100;
      const em = normalizeHex(p.emissive, null); if (em) o.emissive = em;
    }
    return o;
  }
  function sanitizeAccessoryDef(src) {
    if (!src || typeof src !== 'object') return null;
    const parts = []; let models = 0, images = 0;
    for (const p of (Array.isArray(src.parts) ? src.parts : []).slice(0, MAX_ACC_PARTS)) {
      const sp = sanitizeAccPart(p); if (!sp) continue;
      if (sp.shape === 'model' && ++models > 1) continue;   // un solo modelo importado por accesorio
      if (sp.shape === 'image' && ++images > IMG_MAX_PARTS) continue;
      parts.push(sp);
    }
    if (!parts.length) return null;
    const name = String(src.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40);
    return { name: name || 'Accesorio', parts, adult: src.adult === true };
  }
  // ── Animación de la cara (CrixAnim kind:'face') ──
  // faceAnim = { canal: [v, w, rd, add] } con el valor ya resuelto por prioridades (ver CrixAnim.resolve): el objetivo final del canal es
  //   base + (v − base)·w + rd + add, donde `base` es lo que pediría la expresión/parpadeo/mirada automáticos. Peso 0 = cara automática.
  const FACE_SUBS = { Mouth: ['open', 'curve', 'w', 'tongue', 'teeth', 'talk'], EyeL: ['close', 'cover', 'ps', 'big', 'lookX', 'lookY', 'tear'], EyeR: ['close', 'cover', 'ps', 'big', 'lookX', 'lookY', 'tear'], BrowL: ['angle', 'y'], BrowR: ['angle', 'y'], Expression: ['emotion'] };
  const FACE_ANIM_CHANNELS = Object.keys(FACE_SUBS).flatMap(sub => FACE_SUBS[sub].map(c => sub + '.' + c));   // «EyeL.close»: cada elemento de la cara es un destino aparte
  const BONE_ANIM_CHANNELS = ['rx', 'ry', 'rz', 'x', 'y', 'z', 'sx', 'sy', 'sz'];
  function sanitizeFaceAnim(src) {
    if (!src || typeof src !== 'object') return null; const o = {};
    for (const ch of FACE_ANIM_CHANNELS) { const a = src[ch]; if (!Array.isArray(a)) continue; o[ch] = [clamp(num(a[0]), -100, 100), clamp(num(a[1], 1), 0, 1), clamp(num(a[2]), -100, 100), clamp(num(a[3]), -100, 100)]; }
    return Object.keys(o).length ? o : null;
  }
  // boneAnim = { Hueso: { rx|ry|rz|x|y|z|sx|sy|sz: [v, w, rd, add] } }: igual que faceAnim pero por hueso del avatar (rotación en radianes).
  function sanitizeBoneAnim(src) {
    if (!src || typeof src !== 'object') return null; const o = {}; let n = 0;
    for (const name of Object.keys(src)) {
      const bone = resolveBone(name); if (!bone || n >= 40) continue; const ch = src[name]; if (!ch || typeof ch !== 'object') continue; const e = {};
      for (const c of BONE_ANIM_CHANNELS) { const a = ch[c]; if (!Array.isArray(a)) continue; e[c] = [clamp(num(a[0]), -1000, 1000), clamp(num(a[1], 1), 0, 1), clamp(num(a[2]), -1000, 1000), clamp(num(a[3]), -1000, 1000)]; }
      if (Object.keys(e).length) { o[bone] = e; n++; }
    }
    return n ? o : null;
  }
  const faceVal = (fa, ch, base) => { const e = fa && fa[ch]; return e ? base + (e[0] - base) * e[1] + e[2] + e[3] : base; };
  const accId = v => String(v || '').replace(/[^\w.-]/g, '').slice(0, 40);
  // Orden recibida (de un script o de un cliente) → diferencia validada, en el formato que entiende applyState.
  //   cmd: { op, ... }.  ops: anim, stop, bone, pose, reset, resetBone, face, faceAnim, boneAnim, look, addAcc, removeAcc, hold, move (solo NPC)
  // nodeAnim = { hueso: { canal: valor | [v, w, rd, add] } } para los modelos con su propio esqueleto (piezas «Rig»).
  function sanitizeNodeAnim(values) {
    if (!values || typeof values !== 'object') return null;
    const out = {}; let any = false;
    for (const name of Object.keys(values).slice(0, 400)) {
      const src = values[name]; if (!src || typeof src !== 'object' || name === '__proto__') continue;
      const c = {};
      for (const ch of ['rx', 'ry', 'rz', 'x', 'y', 'z', 'sx', 'sy', 'sz']) {
        const v = src[ch];
        if (Number.isFinite(v)) c[ch] = v; else if (Array.isArray(v) && v.length === 4 && v.every(Number.isFinite)) c[ch] = v.slice();
      }
      if (Object.keys(c).length) { out[name.slice(0, 80)] = c; any = true; }
    }
    return any ? out : null;
  }
  function sanitizeCommand(cmd) {
    if (!cmd || typeof cmd !== 'object') return null; const op = String(cmd.op || '');
    switch (op) {
      case 'anim': { const n = resolveAnim(cmd.name); if (!n) return null; const a = { name: n }; if (cmd.speed !== undefined) a.speed = clamp(num(cmd.speed, 1), 0.1, 5); if (cmd.loop === false) { a.loop = false; a.duration = clamp(num(cmd.duration, 2), 0.2, 30); } return { anim: a }; }
      case 'stop': { if (!cmd.name) return { stop: true }; const n = resolveAnim(cmd.name); return n ? { stop: n } : null; }
      case 'bone': { const b = resolveBone(cmd.bone), p = sanitizeBoneProps(cmd.props); if (!b || b === 'Root' || !p) return null; return { bones: { [b]: p } }; }
      case 'pose': { const out = {}; if (cmd.bones && typeof cmd.bones === 'object') for (const k of Object.keys(cmd.bones).slice(0, 40)) { const b = resolveBone(k), p = sanitizeBoneProps(cmd.bones[k]); if (b && b !== 'Root' && p) out[b] = p; } return Object.keys(out).length ? { bones: out } : null; }
      case 'resetBone': { const b = resolveBone(cmd.bone); return b && b !== 'Root' ? { bones: { [b]: { reset: true } } } : null; }
      case 'reset': return { reset: true };
      case 'face': { if (cmd.name === null || cmd.name === 'auto') return { face: null, talk: !!cmd.talk }; if (!FACES.includes(cmd.name)) return null; return { face: cmd.name, talk: !!cmd.talk }; }
      case 'look': { if (!cmd.look || typeof cmd.look !== 'object') return null; const full = sanitizeLook(cmd.look, {}), l = {}; for (const k of Object.keys(cmd.look)) if (k in full) l[k] = full[k]; return Object.keys(l).length ? { look: l } : null; }
      case 'addAcc': { const id = accId(cmd.id), a = sanitizeAccessory(cmd.bone, cmd.spec); return id && a ? { acc: { [id]: a } } : null; }
      case 'removeAcc': { const id = accId(cmd.id); return id ? { acc: { [id]: null } } : null; }
      case 'boneAnim': { if (cmd.values === null) return { boneAnim: null }; const v = sanitizeBoneAnim(cmd.values); return v ? { boneAnim: v } : null; }
      case 'nodeAnim': { if (cmd.values === null) return { nodeAnim: null }; const v = sanitizeNodeAnim(cmd.values); return v ? { nodeAnim: v } : null; }
      case 'faceAnim': { if (cmd.values === null) return { faceAnim: null }; const v = sanitizeFaceAnim(cmd.values); return v ? { faceAnim: v } : null; }
      case 'hold': return { hold: !!cmd.value };
      case 'anims': { if (cmd.slots === false) return { anims: false }; if (cmd.slots === null) return { anims: null }; const a = sanitizeAnims(cmd.slots); return a ? { anims: a } : null; }
      // Personaje con huesos del juego (modelo importado en el Studio): id «rg_…» o null para volver al muñeco normal.
      case 'rig': { if (cmd.id === null || cmd.id === '' || cmd.id === undefined) return { rig: null }; const id = String(cmd.id); return /^rg_[a-z0-9]{3,40}$/.test(id) ? { rig: id } : null; }
      // Mover un NPC (solo lo manda el servidor): de (fx,fz) a (tx,tz) a `speed` u/s desde la hora del servidor t0. speed 0 = instantáneo.
      case 'move': { const c = v => clamp(num(v, 0), -10000, 10000); return { move: { fx: c(cmd.fx), fz: c(cmd.fz), tx: c(cmd.tx), tz: c(cmd.tz), speed: clamp(num(cmd.speed, 0), 0, 200), t0: num(cmd.t0, 0), gx: c(cmd.gx === undefined ? cmd.tx : cmd.gx), gz: c(cmd.gz === undefined ? cmd.tz : cmd.gz), path: Array.isArray(cmd.path) && cmd.path.length ? cmd.path.slice(0, 400).map(q => [0, 1, 2, 3].map(i => c(q && q[i]))) : undefined } }; }
      default: return null;
    }
  }
  // Mezcla una diferencia en el estado completo (el que el servidor guarda para quien entra tarde).
  function mergeState(full, diff) {
    if (!diff) return full;
    if (diff.reset) { delete full.anim; delete full.face; delete full.talk; delete full.hold; delete full.rig; delete full.faceAnim; delete full.boneAnim; full.bones = {}; full.acc = {}; }
    if (diff.stop) { if (diff.stop === true || (full.anim && full.anim.name === diff.stop)) delete full.anim; }
    if (diff.anim) full.anim = diff.anim;
    if (diff.face !== undefined) { if (diff.face === null) delete full.face; else full.face = diff.face; full.talk = !!diff.talk; }
    if (diff.hold !== undefined) full.hold = diff.hold;
    if (diff.anims !== undefined) { if (diff.anims === null) delete full.anims; else full.anims = diff.anims; }
    if (diff.rig !== undefined) { if (diff.rig === null) delete full.rig; else full.rig = diff.rig; }
    if (diff.move !== undefined) { full.move = diff.move; full.hold = true; }   // mover a un NPC por script también lo deja de pasear
    if (diff.faceAnim !== undefined) { if (diff.faceAnim === null) delete full.faceAnim; else full.faceAnim = diff.faceAnim; }
    if (diff.boneAnim !== undefined) { if (diff.boneAnim === null) delete full.boneAnim; else full.boneAnim = diff.boneAnim; }
    if (diff.look) full.look = Object.assign(full.look || {}, diff.look);
    if (diff.bones) { full.bones = full.bones || {}; for (const k of Object.keys(diff.bones)) { const p = diff.bones[k]; if (p.reset) delete full.bones[k]; else full.bones[k] = Object.assign(full.bones[k] || {}, p); } }
    if (diff.acc) { full.acc = full.acc || {}; for (const k of Object.keys(diff.acc)) { if (diff.acc[k] === null) delete full.acc[k]; else if (Object.keys(full.acc).length < MAX_ACCESSORIES || full.acc[k]) full.acc[k] = diff.acc[k]; } }
    return full;
  }

  // ── Posición de los NPC (la calculan igual el navegador, el servidor y el proceso de scripts: es una función del reloj) ──
  //   data = { id, x, z } (donde lo puso el mapa) · st = estado del avatar { hold?, move? } · now = hora del servidor en ms.
  //   Sin move ni hold pasea alrededor de su punto; con hold se queda quieto; con move (game.moveNpc) camina en línea recta hasta el
  //   destino y ahí se queda (hold implícito); si después se activa setNpcWander(true), pasea alrededor del destino.
  const npcSeed = id => String(id || '').split('').reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  function npcMovePos(m, now) {
    if (m.path) {   // recorrido calculado por el servidor (crix-humanoid.js): [t, x, y, z]
      const P = m.path, el = Math.max(0, (now - m.t0) / 1000), end = P[P.length - 1];
      let i = 1; while (i < P.length && P[i][0] < el) i++;
      if (i >= P.length) return { x: end[1], y: end[2], z: end[3], arrived: true, eta: 0, dist: 0 };
      const a = P[i - 1], b = P[i], dt = b[0] - a[0] || 1, k = (el - a[0]) / dt;
      return { x: a[1] + (b[1] - a[1]) * k, y: a[2] + (b[2] - a[2]) * k, z: a[3] + (b[3] - a[3]) * k, vy: (b[2] - a[2]) / dt, arrived: false, eta: end[0] - el, dist: Math.hypot(end[1] - a[1], end[3] - a[3]) };
    }
    const dx = m.tx - m.fx, dz = m.tz - m.fz, dist = Math.hypot(dx, dz);
    if (!(m.speed > 0) || dist < 1e-6) return { x: m.tx, z: m.tz, arrived: true, eta: 0, dist };
    const total = dist / m.speed, el = Math.max(0, (now - m.t0) / 1000);
    if (el >= total) return { x: m.tx, z: m.tz, arrived: true, eta: 0, dist };
    const k = el / total;
    return { x: m.fx + dx * k, z: m.fz + dz * k, arrived: false, eta: total - el, dist };
  }
  function npcPosition(data, st, now) {
    st = st || {}; let bx = data.x || 0, bz = data.z || 0;
    if (st.move) { const p = npcMovePos(st.move, now); if (!p.arrived) return { x: p.x, y: p.y, z: p.z, vy: p.vy, moving: true, eta: p.eta }; bx = p.x; bz = p.z; }
    if (st.hold !== false) return { x: bx, y: st.move && st.move.path ? st.move.path[st.move.path.length - 1][2] : undefined, z: bz, moving: false, eta: 0 };
    // Pasea como un jugador: camina a velocidad normal (13.8 u/s) hasta un punto cercano, se queda un momento y sigue.
    const seed = npcSeed(data.id), T = 1600, clock = now + seed * 137, k = Math.floor(clock / T);
    const rnd = n => { const v = Math.sin(n * 12.9898 + seed * 78.233) * 43758.5453; return v - Math.floor(v); };
    const point = i => { const a = rnd(i) * Math.PI * 2, r = 3 + rnd(i + 0.5) * 5; return { x: bx + Math.sin(a) * r, z: bz + Math.cos(a) * r }; };
    const A = point(k - 1), B = point(k), d = Math.hypot(B.x - A.x, B.z - A.z), f = d ? Math.min(1, (clock - k * T) / 1000 * 13.8 / d) : 1;
    return { x: A.x + (B.x - A.x) * f, z: A.z + (B.z - A.z) * f, moving: false, eta: 0 };
  }
  const Shared = { sanitizeAnims, SLOT_KEYS, npcSeed, npcMovePos, npcPosition, PART_KEYS, PART_LABELS, CLAY_HEX, BONES: BONE_NAMES, BONE_TREE: BONES, ANIMATIONS: ANIM_NAMES, FACES, HAIRS, SHAPES, DEFAULT_LOOK, MAX_ACCESSORIES, MAX_EQUIPPED, MAX_ACC_PARTS, ACC_ID_RE, profileLook, sanitizeAccessoryDef, resolveBone, resolveAnim, sanitizeLook, sanitizeBoneProps, sanitizeAccessory, sanitizeCommand, sanitizeFaceAnim, sanitizeBoneAnim, FACE_SUBS, mergeState };
  if (typeof module !== 'undefined' && module.exports) module.exports = Shared;

  // ══ PARTE GRÁFICA (solo navegador, necesita THREE r128) ══════════════════════════════════════════════════════
  const THREE = global.THREE;
  if (!THREE) { global.CrixAvatarShared = Shared; return; }
  const CLAY = 0xdcdad6;      // color del estilo 'stick' (muñeco de arcilla de un solo color)
  const BASE_SCALE = 0.83;   // el rig completo mide ~3.1 unidades (caja de colisión del juego: 3.05)

  // ══ MODELO 3D (crix-avatar.glb = Rigged_Crix_Rig.glb) ═══════════════════════════════════════════════════════
  // El .glb trae un muñeco articulado de piezas RÍGIDAS (pelvis, abdomen, pecho, 3 piezas por brazo, 3 por pierna) y una cabeza esférica
  // negra; está en T-pose y mira hacia +X. Aquí se monta cada pieza sobre el hueso lógico que le corresponde (así TODAS las animaciones,
  // los scripts, setBone y la red siguen funcionando igual), con los brazos ya bajados. La cara original son planos sueltos que flotan
  // fuera de la esfera (por eso se veía rota): se descarta y se reconstruye curvada sobre la cabeza (ver buildModelFace).
  const MODEL = { state: 'idle', parts: null, geo: null, callbacks: [] };
  const ASSET_BASE = global.CrixAssetBase || '';   // las apps corren en un iframe aislado y piden los archivos a Crix
  const MODEL_URL = ASSET_BASE + '/crix-avatar.glb';
  const MK = 3.67 / 0.511;                                  // unidades del .glb → unidades internas del rig (3.67 × BASE_SCALE ≈ 3.05 unidades)
  const HEAD = { c: [0, 0.515, 0.047], R: 0.614 };          // centro y radio de la esfera de la cabeza, en el espacio del hueso Head
  const LIVE = new Set();
  const MODEL_POS = {
    Hips: [0, 1.27, 0], Spine: [0, 0.32, 0], Chest: [0, 0.405, 0], Neck: [0, 0.548, 0], Head: [0, 0, 0], Jaw: [0, 0.18, 0.46],
    ShoulderL: [-0.31, 0.294, 0], ShoulderR: [0.31, 0.294, 0], UpperArmL: [-0.29, 0, 0], UpperArmR: [0.29, 0, 0],
    LowerArmL: [0, -0.634, 0], LowerArmR: [0, -0.634, 0], HandL: [0, -0.52, 0], HandR: [0, -0.52, 0],
    UpperLegL: [-0.275, 0.158, 0], UpperLegR: [0.275, 0.158, 0], LowerLegL: [0, -0.618, 0], LowerLegR: [0, -0.618, 0],
    FootL: [0, -0.481, 0], FootR: [0, -0.481, 0], ToesL: [0, -0.2, 0.3], ToesR: [0, -0.2, 0.3],
  };
  const MODEL_ROT = {};
  // posición (yaw, pitch) sobre la esfera de la cabeza y orientación de la base (z saliendo de la superficie)
  const headPoint = (yaw, pitch, r) => { const R = r || HEAD.R; return [HEAD.c[0] + R * Math.sin(yaw) * Math.cos(pitch), HEAD.c[1] + R * Math.sin(pitch), HEAD.c[2] + R * Math.cos(yaw) * Math.cos(pitch)]; };
  const headQuat = (yaw, pitch) => new THREE.Quaternion().setFromEuler(new THREE.Euler(-pitch, yaw, 0, 'YXZ'));
  const EYE_YAW = 0.58, EYE_PITCH = 0.42, MOUTH_PITCH = -0.38;
  for (const s of ['L', 'R']) { const sx = s === 'L' ? -1 : 1; MODEL_POS['Eye' + s] = headPoint(sx * EYE_YAW, EYE_PITCH); MODEL_ROT['Eye' + s] = headQuat(sx * EYE_YAW, EYE_PITCH); }
MODEL_POS.Teeth = headPoint(0, MOUTH_PITCH); MODEL_ROT.Teeth = headQuat(0, MOUTH_PITCH);   // mismo punto y orientación que la boca

  // [malla del .glb, hueso lógico, articulación (nodo del .glb) sobre la que gira la pieza]
  const MODEL_PARTS = [
    ['mesh_id267', 'Hips', 'Bone'], ['mesh_id259', 'Spine', 'Bone001'], ['mesh_id252', 'Chest', 'Bone002'], ['Sphere', 'Head', 'Bone003'],
    ['mesh_id223004', 'UpperArmR', 'Bone005'], ['mesh_id222004', 'LowerArmR', 'Bone006'], ['mesh_id221004', 'HandR', 'Bone007'],
    ['mesh_id223', 'UpperArmL', 'Bone009'], ['mesh_id222', 'LowerArmL', 'Bone010'], ['mesh_id221', 'HandL', 'Bone011'],
    ['mesh_id223006', 'UpperLegL', 'Bone013'], ['mesh_id222006', 'LowerLegL', 'Bone014'], ['mesh_id221006', 'FootL', 'Bone015'],
    ['mesh_id223005', 'UpperLegR', 'Bone017'], ['mesh_id222005', 'LowerLegR', 'Bone018'], ['mesh_id221005', 'FootR', 'Bone019'],
  ];
  // Grosor de cada pieza. Con el mismo radio, las que se enciman (panza/pelvis, brazo/antebrazo…) peleaban por la superficie y, con
  // colores distintos, se veían dientes de sierra. Así en cada unión hay una que queda claramente por fuera: pecho > panza > pelvis > muslo.
  const PART_FIT = { Chest: 1.04, Spine: 1, Hips: 0.95, UpperLeg: 0.92, LowerLeg: 0.87, Foot: 0.94, UpperArm: 1, LowerArm: 0.93, Hand: 0.99 };
  function extractModel(gltf) {
    const scene = gltf.scene; scene.updateMatrixWorld(true);
    const byName = {}; scene.traverse(o => { if (!byName[o.name]) byName[o.name] = o; });
    // espacio del proyecto: de frente +X a frente +Z, centrado en (cx, cz), pies en y = 0, y escalado al rig
    const toInt = new THREE.Matrix4().makeScale(MK, MK, MK).multiply(new THREE.Matrix4().makeTranslation(0.0037, 0.27, -0.0275)).multiply(new THREE.Matrix4().makeRotationY(-Math.PI / 2));
    const jp = n => { if (!byName[n]) throw new Error('falta ' + n); return new THREE.Vector3().setFromMatrixPosition(byName[n].matrixWorld).applyMatrix4(toInt); };
    const parts = [];
    for (const [meshName, bone, jointName] of MODEL_PARTS) {
      const mesh = byName[meshName]; if (!mesh || !mesh.geometry) throw new Error('falta ' + meshName);
      const J = jp(jointName), M = toInt.clone().multiply(mesh.matrixWorld);
      const arm = /^(UpperArm|LowerArm|Hand)/.test(bone);
      let B = new THREE.Matrix4().makeTranslation(-J.x, -J.y, -J.z).multiply(M);
      if (arm) B = new THREE.Matrix4().makeRotationZ(J.x > 0 ? -Math.PI / 2 : Math.PI / 2).multiply(B);   // T-pose → brazos colgando
      const fit = PART_FIT[bone.replace(/[LR]$/, '')];
      if (fit) B.premultiply(new THREE.Matrix4().makeScale(fit, 1, fit));   // se afina a lo ancho, alrededor del eje del hueso
      const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); B.decompose(p, q, s);
      parts.push({ bone, geo: mesh.geometry, p, q, s, head: bone === 'Head' });
    }
    MODEL.parts = parts;
  }
  function loadModel(url) {
    if (MODEL.state !== 'idle') return;
    if (!THREE.GLTFLoader) { MODEL.state = 'failed'; return; }
    MODEL.state = 'loading';
    const done = () => { MODEL.callbacks.splice(0).forEach(f => { try { f(MODEL.state); } catch (_) { /* callback ajeno */ } }); for (const av of Array.from(LIVE)) { if (!av.root.parent && av.root.userData.avatar !== av) LIVE.delete(av); else upgradeAvatar(av); } };
    new THREE.GLTFLoader().load(url || MODEL_URL, gltf => {
      try { extractModel(gltf); MODEL.state = 'ready'; } catch (e) { console.warn('[CrixAvatar] modelo inválido, uso el muñeco básico:', e); MODEL.state = 'failed'; }
      done();
    }, undefined, e => { console.warn('[CrixAvatar] no se pudo cargar el modelo, uso el muñeco básico', e); MODEL.state = 'failed'; done(); });
  }
  // Malla REAL de una pieza del avatar (la del .glb), ya en el espacio del hueso y a escala de juego (BASE_SCALE), para que un Model
  // de piezas + Articulacion (los NPC) use exactamente las mismas piezas que el jugador. Devuelve null si el modelo aún no cargó.
  const BAKED = {};
  function modelBoneGeometry(bone) {
    if (MODEL.state !== 'ready' || !MODEL.parts) return null;
    if (BAKED[bone]) return BAKED[bone];
    const part = MODEL.parts.find(q => q.bone === bone); if (!part) return null;
    const m = new THREE.Matrix4().makeScale(BASE_SCALE, BASE_SCALE, BASE_SCALE).multiply(new THREE.Matrix4().compose(part.p, part.q, part.s));
    return (BAKED[bone] = part.geo.clone().applyMatrix4(m));
  }
  function onModelReady(fn) { if (MODEL.state === 'ready' || MODEL.state === 'failed') fn(MODEL.state); else MODEL.callbacks.push(fn); }
  function layoutBones(av, model) {
    for (const [name, , pos] of BONES) {
      const b = av.bones[name], p = model && MODEL_POS[name] ? MODEL_POS[name] : pos;
      b.position.set(p[0], p[1], p[2]); b.quaternion.identity(); if (model && MODEL_ROT[name]) b.quaternion.copy(MODEL_ROT[name]);
      b.userData.rest = { p: b.position.clone(), q: b.quaternion.clone() };
    }
  }
  function buildModelBody(av) {
    clearTag(av, 'body'); clearTag(av, 'joint'); clearTag(av, 'hair');
    if (MODEL.state !== 'ready') return;
    const clay = av.look.style === 'stick';
    for (const part of MODEL.parts) {
      const m = new THREE.Mesh(part.geo, part.head ? av.mats.head : av.mats.white);
      m.position.copy(part.p); m.quaternion.copy(part.q); m.scale.copy(part.s); m.userData.tag = 'body';
      av.visuals[part.bone].add(m);
    }
    buildHair(av, av.look.hair);
    wrapDecals(av);
  }
  // Pasa un avatar "pendiente" a modelo listo, o a muñeco básico si el .glb no cargó.
  function upgradeAvatar(av) {
    if (av.kind !== 'model' || av.built) return;
    if (MODEL.state === 'ready') {
      av.built = true; av.root.visible = true; buildModelBody(av); buildModelFace(av); applyLook(av, av.look);
    } else if (MODEL.state === 'failed') {
      av.kind = 'legacy'; av.built = true; av.root.visible = true; layoutBones(av, false); buildFace(av); av.style = null; applyLook(av, av.look);
    }
    // Si ya tiene un modelo con huesos puesto, el muñeco recién construido no debe taparlo.
    if (av.rig && global.CrixRig) global.CrixRig.rehide(av);
  }

  // ── Cara curvada sobre la esfera ─────────────────────────────────────────────────────────────
  // Todos los parches se dibujan en el plano tangente de su ancla y se "doblan" con sagZ para que sigan la curva de la cabeza.
  const sagZ = (x, y, R) => Math.sqrt(Math.max(R * R - x * x - y * y, R * R * 0.25)) - R;
  function setCurved(pos, nor, i, x, y, eps, R) { const z = eps + sagZ(x, y, R), l = Math.hypot(x, y, z + R) || 1; pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z; nor[i * 3] = x / l; nor[i * 3 + 1] = y / l; nor[i * 3 + 2] = (z + R) / l; }
  // Parche con forma de superelipse (exp 2 = elipse, ~3 = rectángulo redondeado), centrado en (0, yOff)
  function superPatch(w, h, eps, exp, yOff, zOff) {
    const R = HEAD.R, rings = 4, seg = 22, n = 1 + rings * seg, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), idx = [];
    yOff = yOff || 0; zOff = zOff || 0; setCurved(pos, nor, 0, 0, yOff, eps, R); pos[2] -= zOff;
    for (let r = 1; r <= rings; r++) for (let j = 0; j < seg; j++) {
      const a = j / seg * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), k = Math.pow(Math.pow(Math.abs(c), exp) + Math.pow(Math.abs(s), exp), -1 / exp), i = 1 + (r - 1) * seg + j;
      setCurved(pos, nor, i, c * k * r / rings * w / 2, yOff + s * k * r / rings * h / 2, eps, R); pos[i * 3 + 2] -= zOff;
    }
    for (let j = 0; j < seg; j++) idx.push(0, 1 + j, 1 + (j + 1) % seg);
    for (let r = 1; r < rings; r++) for (let j = 0; j < seg; j++) { const a = 1 + (r - 1) * seg + j, b = 1 + (r - 1) * seg + (j + 1) % seg, c = 1 + r * seg + j, d = 1 + r * seg + (j + 1) % seg; idx.push(a, c, d, a, d, b); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setIndex(idx); return g;
  }
  // Malla en rejilla (cols × rows) cuyos vértices se reescriben con fill(i, j, set) — boca y párpado
  function gridMesh(cols, rows, mat) {
    const n = (cols + 1) * (rows + 1), g = new THREE.BufferGeometry(), idx = [];
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 1, d = c + 1; idx.push(a, c, d, a, d, b); }
    g.setIndex(idx); const m = new THREE.Mesh(g, mat); m.frustumCulled = false; m.userData.tag = 'face'; m.userData.grid = { cols, rows }; return m;
  }
  function tubeLine(pts, r, mat, seg) { const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], p[1], 0))), seg || 24, r, 6, false), mat); m.userData.tag = 'face'; return m; }
  function heartGeo(s) {
    const sh = new THREE.Shape(); sh.moveTo(0, -0.5 * s);
    sh.bezierCurveTo(-0.15 * s, -0.35 * s, -0.5 * s, -0.15 * s, -0.5 * s, 0.12 * s); sh.bezierCurveTo(-0.5 * s, 0.4 * s, -0.1 * s, 0.5 * s, 0, 0.22 * s);
    sh.bezierCurveTo(0.1 * s, 0.5 * s, 0.5 * s, 0.4 * s, 0.5 * s, 0.12 * s); sh.bezierCurveTo(0.5 * s, -0.15 * s, 0.15 * s, -0.35 * s, 0, -0.5 * s);
    return new THREE.ShapeGeometry(sh, 10);
  }

  const BROW_Y = 0.30, PUPIL_R = 0.108, PUPIL_IN = 0.05, EYE_A = 0.21, EYE_B = 0.22, EYE_E = 2.8;
  // Mantiene la pupila (círculo de radio r) siempre dentro del blanco del ojo, con margen, sin importar hacia dónde mire
  function fitPupil(px, py, r) {
    const a = Math.max(0.01, EYE_A - 0.025 - r), b = Math.max(0.01, EYE_B - 0.025 - r), k = Math.pow(Math.pow(Math.abs(px) / a, EYE_E) + Math.pow(Math.abs(py) / b, EYE_E), 1 / EYE_E);
    return k > 1 ? [px / k, py / k] : [px, py];
  }
  // Ceja: banda arqueada, más gruesa en el extremo interior (hacia la nariz) y afinada hacia afuera; sigue la curvatura de la cabeza
  function browMesh(sx, mat) {
    const R = HEAD.R, cols = 16, rows = 2, m = gridMesh(cols, rows, mat), pos = m.geometry.attributes.position.array, nor = m.geometry.attributes.normal.array, L = 0.17, T = 0.088, z0 = sagZ(0, BROW_Y, R);
    for (let i = 0; i <= cols; i++) {
      const u = i / cols * 2 - 1, inner = (1 - sx * u) / 2, x = u * L + sx * 0.03, round = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 2.6)), 0.5);
      const th = T * (0.5 + 0.5 * inner) * round, yc = 0.032 * (1 - u * u) - 0.03 * (1 - inner);
      for (let j = 0; j <= rows; j++) { const k = j * (cols + 1) + i; setCurved(pos, nor, k, x, BROW_Y + yc + th * (0.5 - j / rows), 0.03, R); pos[k * 3 + 2] -= z0; }
    }
    m.geometry.attributes.position.needsUpdate = true; m.geometry.attributes.normal.needsUpdate = true; return m;
  }
  function buildModelFace(av) {
    if (av.face && av.face.group && av.face.group.parent) av.face.group.parent.remove(av.face.group);
    for (const s of ['L', 'R']) clearTag(av, 'face');
    const M = av.mats, F = new THREE.Group(); F.name = 'Face'; F.userData.noShadow = true; av.visuals.Head.add(F);
    const f = { kind: 'model', group: F, eyes: {}, brows: {}, cur: { open: 0, curve: 0.2, w: 0.16, browA: 0, browY: 0, cover: 0, ps: 1, big: 0, tongue: 0, lx: 0, ly: 0 } };
    const fm = (geo, mat, z) => { const m = new THREE.Mesh(geo, mat); m.userData.tag = 'face'; m.position.z = z || 0; return m; };
    for (const s of ['L', 'R']) {
      const sx = s === 'L' ? -1 : 1, bone = av.visuals['Eye' + s], e = { bone, sx };
      e.white = fm(superPatch(0.42, 0.44, 0.006, 2.8), M.eyeW);
      e.rim = (() => { const pts = [], R0 = HEAD.R; for (let i = 0; i < 40; i++) { const a = i / 40 * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a), k = Math.pow(Math.pow(Math.abs(c), 2.8) + Math.pow(Math.abs(sn), 2.8), -1 / 2.8), x = c * k * 0.21, y = sn * k * 0.22; pts.push(new THREE.Vector3(x, y, 0.006 + sagZ(x, y, R0))); }
        const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 48, 0.011, 5, true), M.line); m.userData.tag = 'face'; return m; })();   // contorno oscuro del ojo
      e.pupil = fm(new THREE.CircleGeometry(PUPIL_R, 24), M.eye, 0.016); e.glint = fm(new THREE.CircleGeometry(0.03, 12), M.eyeW, 0.02);
      e.heart = fm(heartGeo(0.30), M.heart, 0.02); e.heart.visible = false;
      e.spiral = (() => { const pts = []; for (let i = 0; i <= 40; i++) { const a = i / 40 * Math.PI * 5, r = 0.012 + i / 40 * 0.15; pts.push([Math.cos(a) * r, Math.sin(a) * r]); } const m = tubeLine(pts, 0.011, M.eye, 60); m.position.z = 0.02; m.visible = false; return m; })();
      e.xmark = new THREE.Group(); e.xmark.userData.tag = 'face'; e.xmark.visible = false; e.xmark.position.z = 0.02;
      for (const a of [Math.PI / 4, -Math.PI / 4]) { const b = fm(new THREE.BoxGeometry(0.3, 0.05, 0.012), M.line); b.rotation.z = a; e.xmark.add(b); }
      e.arc = tubeLine([[-0.15, -0.05], [-0.07, 0.04], [0, 0.07], [0.07, 0.04], [0.15, -0.05]], 0.026, M.line, 20); e.arc.position.set(0, -0.02, 0.012); e.arc.visible = false;
      e.hurt = new THREE.Group(); e.hurt.userData.tag = 'face'; e.hurt.visible = false; e.hurt.position.z = 0.02;
      for (const a of [0.55, -0.55]) { const b = fm(new THREE.BoxGeometry(0.17, 0.045, 0.012), M.line); b.position.set(-sx * 0.03, a * 0.1, 0); b.rotation.z = -sx * a; e.hurt.add(b); }
      e.lid = gridMesh(8, 3, M.head); e.lid.position.z = 0; e.lid._cov = -9;
      e.tear = fm(new THREE.SphereGeometry(0.034, 8, 6), M.tear, 0.03); e.tear.scale.set(1, 1.5, 0.4); e.tear.visible = false;
      for (const k of ['white', 'rim', 'pupil', 'glint', 'heart', 'spiral', 'xmark', 'arc', 'hurt', 'lid', 'tear']) bone.add(e[k]);
      f.eyes[s] = e;
      // ceja: pivote sobre el ojo, curvada a la altura que le toca
      const piv = new THREE.Group(); piv.position.fromArray(MODEL_POS['Eye' + s]); piv.quaternion.copy(MODEL_ROT['Eye' + s]); piv.userData.tag = 'face'; F.add(piv);
      const brow = new THREE.Group(); brow.userData.tag = 'face'; piv.add(brow);
      const bm = browMesh(sx, M.line); bm.position.y = -BROW_Y; brow.add(bm); brow.position.y = BROW_Y; brow.position.z = sagZ(0, BROW_Y, HEAD.R);
      f.brows[s] = { piv, brow };
    }
    // boca (blanca, como la del modelo original): malla deformable entre el labio superior y el inferior
    const G = new THREE.Group(); G.position.fromArray(headPoint(0, MOUTH_PITCH)); G.quaternion.copy(headQuat(0, MOUTH_PITCH)); G.userData.tag = 'face'; F.add(G);
    f.mouthGroup = G; f.mouth = gridMesh(20, 4, M.mouthW); G.add(f.mouth);
    // dientes (hueso 'Teeth', mismo punto y orientación que la boca): una tira blanca continua que cuelga del labio superior
    f.teeth = gridMesh(24, 2, M.teeth); f.teeth.userData.noShadow = true; f.teeth.visible = false; av.visuals.Teeth.add(f.teeth);
    f.tongue = fm(superPatch(0.2, 0.13, 0.008, 2.4), M.tongue, 0.012); f.tongue.visible = false; G.add(f.tongue);
    av.face = f; updateMouthModel(av);
  }
  // Dientes de arriba: tira lisa que sigue exactamente el contorno de la boca (mismas fórmulas que updateMouthModel); se afina hacia las comisuras
  function updateTeeth(av) {
    const f = av.face, m = f && f.teeth; if (!m) return;
    const c = f.mo || f.cur, R = HEAD.R, w = c.w, cv = c.curve * 0.1, op = c.open * 0.2, th = 0.045, g = m.userData.grid, pos = m.geometry.attributes.position.array, nor = m.geometry.attributes.normal.array, forced = av.teethMode === 'on';
    let maxH = 0;
    for (let i = 0; i <= g.cols; i++) {
      const t = (i / g.cols * 2 - 1) * 0.9, q = 1 - t * t, yb = -cv * q, tt = th * (0.35 + 0.65 * q) * 0.5, yU = yb + tt, yD = yb - tt - op * Math.pow(q, 0.7);
      let h = Math.min(0.05, (yU - yD) * 0.6) * Math.pow(q, 0.3); if (forced) h = Math.max(h, 0.03 * Math.pow(q, 0.5)); maxH = Math.max(maxH, h);
      for (let j = 0; j <= g.rows; j++) setCurved(pos, nor, j * (g.cols + 1) + i, t * w, yU + 0.002 - (h + 0.002) * j / g.rows, 0.011, R);
    }
    m.geometry.attributes.position.needsUpdate = true; m.geometry.attributes.normal.needsUpdate = true; m.visible = maxH > 0.012; f._tm = av.teethMode || null;
  }
  function updateMouthModel(av) {
    const f = av.face, c = f.mo || f.cur, R = HEAD.R, m = f.mouth, g = m.userData.grid, pos = m.geometry.attributes.position.array, nor = m.geometry.attributes.normal.array;
    const w = c.w, cv = c.curve * 0.1, op = c.open * 0.2, th = 0.045;
    for (let i = 0; i <= g.cols; i++) {
      const t = i / g.cols * 2 - 1, q = 1 - t * t, yb = -cv * q, tt = th * (0.35 + 0.65 * q) * 0.5, yU = yb + tt, yD = yb - tt - op * Math.pow(q, 0.7);
      for (let j = 0; j <= g.rows; j++) setCurved(pos, nor, j * (g.cols + 1) + i, t * w, yU + (yD - yU) * j / g.rows, 0.008, R);
    }
    m.geometry.attributes.position.needsUpdate = true; m.geometry.attributes.normal.needsUpdate = true;
    const lowY = -cv - op * 0.55, showT = c.tongue > 0.05 || c.open > 0.6;
    f.tongue.visible = showT;
    if (showT) { const out = c.tongue; f.tongue.position.set(0, lowY - 0.02 - out * 0.07, 0.012 + sagZ(0, lowY, R) * 0 + out * 0.01); f.tongue.scale.set(0.7 + out * 0.5, 0.7 + out * 0.7, 1); }
    updateTeeth(av);
  }
  function updateLid(e, cover, R) {
    const g = e.lid.userData.grid, pos = e.lid.geometry.attributes.position.array, nor = e.lid.geometry.attributes.normal.array, yb = 0.22 * (1 - 2 * cover);
    for (let j = 0; j <= g.rows; j++) for (let i = 0; i <= g.cols; i++) setCurved(pos, nor, j * (g.cols + 1) + i, -0.25 + i / g.cols * 0.5, yb + (g.rows - j) / g.rows * 0.28, 0.022, R);
    e.lid.geometry.attributes.position.needsUpdate = true; e.lid.geometry.attributes.normal.needsUpdate = true; e.lid.geometry.computeBoundingSphere();
  }
  // Presets de cara. open/curve/w: boca · browA: inclinación de cejas y párpados (+ enojo, − tristeza) · cover: párpado bajado · ps: pupila
  // eye: 'n' normal, 'heart', 'spiral', 'x', 'arc' (^ ^), 'hurt' (> <) · close: ojo cerrado · wink: lado guiñado · tear/tongue
  const MFACE = {
    neutral:   { open: 0,    curve: 0.12, w: 0.15, browA: 0,    browY: 0,     cover: 0 },
    happy:     { open: 0.12, curve: 0.6,  w: 0.24, browA: 0.05, browY: 0.02,  cover: 0 },
    sad:       { open: 0,    curve: -0.7, w: 0.15, browA: -0.55, browY: 0,    cover: 0.28, ps: 1.1, brows: 1 },
    angry:     { open: 0.08, curve: -0.5, w: 0.2,  browA: 0.65, browY: -0.03, cover: 0.32, brows: 1 },
    surprised: { open: 0.85, curve: 0,    w: 0.11, browA: 0,    browY: 0.05,   cover: 0, ps: 0.55, big: 0.12, brows: 1 },
    sleepy:    { open: 0,    curve: 0.05, w: 0.12, browA: -0.1, browY: -0.02, cover: 0.65 },
    wink:      { open: 0.12, curve: 0.6,  w: 0.24, browA: 0.05, browY: 0.02,  cover: 0, wink: 'R' },
    smug:      { open: 0,    curve: 0.4,  w: 0.2,  browA: 0.35, browY: 0,     cover: 0.38, brows: 1 },
    scared:    { open: 0.5,  curve: -0.3, w: 0.17, browA: -0.4, browY: 0.09,  cover: 0, ps: 0.45, big: 0.08, shake: 1, brows: 1 },
    talk:      { open: 0.2,  curve: 0.25, w: 0.18, browA: 0.05, browY: 0.01,  cover: 0, teeth: 1 },
    dead:      { open: 0.2,  curve: -0.3, w: 0.15, browA: -0.2, browY: 0,     cover: 0, close: 1 },   // muerto: ojos cerrados (antes X)
    laugh:     { open: 0.95, curve: 0.75, w: 0.3,  browA: 0,    browY: 0.02,  cover: 0, eye: 'arc', bounce: 1, teeth: 1 },
    cry:       { open: 0.4,  curve: -0.7, w: 0.19, browA: -0.6, browY: 0.01,  cover: 0.2, ps: 1.15, tear: 1, shake: 0.5, brows: 1 },
    love:      { open: 0.2,  curve: 0.65, w: 0.22, browA: 0,    browY: 0.04,  cover: 0, eye: 'heart' },
    dizzy:     { open: 0.18, curve: 0,    w: 0.15, browA: -0.1, browY: 0.02,  cover: 0, dizzy: 1 },   // mareado: las pupilas dan vueltas (antes espiral)
    hurt:      { open: 0.45, curve: -0.4, w: 0.2,  browA: -0.4, browY: 0.04,  cover: 0, eye: 'hurt', brows: 1 },
    yawn:      { open: 1.0,  curve: 0,    w: 0.13, browA: -0.1, browY: 0.05,  cover: 0, close: 1 },
    tongue:    { open: 0.4,  curve: 0.55, w: 0.22, browA: 0.1,  browY: 0.03,  cover: 0, tongue: 1, wink: 'L', teeth: 1 },
    evil:      { open: 0.2,  curve: 0.8,  w: 0.3,  browA: 0.75, browY: -0.04, cover: 0.4, teeth: 1, brows: 1 },
  };
  const eyeModes = ['heart', 'spiral', 'xmark', 'arc', 'hurt'], modeKey = { heart: 'heart', spiral: 'spiral', x: 'xmark', arc: 'arc', hurt: 'hurt' };
  function updateFaceModel(av, dt, hint, talk, ctx) {
    const S = av.state, f = av.face, c = f.cur, R = HEAD.R; S.faceT += dt;
    let name = av.layers.face || hint || (av.layers.anim && EMOTES[av.layers.anim.name] && EMOTES[av.layers.anim.name].fn(0, 1)._face) || (S.loco === 'fall' ? 'scared' : S.face);
    const fa = av.faceAnim, fv = (ch, base) => faceVal(fa, ch, base);
    const fe = fa && fa['Expression.emotion']; if (fe && fe[1] > 0.5) { const en = FACES[clamp(Math.round(fe[0]), 0, FACES.length - 1)]; if (en) name = en; }   // animación de la cara: la expresión por fotograma clave
    if (!MFACE[name]) name = 'neutral';
    const pr = MFACE[name], k = 1 - Math.exp(-dt * 12), talking = clamp(fv('Mouth.talk', Math.max(talk || 0, av.layers.talk ? 1 : 0, name === 'talk' ? 1 : 0)), 0, 1);
    // visemas: la boca salta a aperturas al azar mientras habla, con suavizado
    S.visT = (S.visT || 0) - dt; if (S.visT <= 0) { S.visT = 0.07 + Math.random() * 0.09; S.visA = 0.1 + Math.random() * 0.9; }
    S.visS = (S.visS || 0) + ((S.visA || 0) - (S.visS || 0)) * (1 - Math.exp(-dt * 22));
    let open = pr.open, w = pr.w;
    if (talking) { open = 0.12 + S.visS * 0.6 * talking; w = pr.w * (0.8 + 0.35 * (1 - S.visS)); }
    if (pr.bounce) open *= 0.75 + 0.25 * Math.abs(Math.sin(S.t * 16));
    c.open += (open - c.open) * k; c.curve += (pr.curve - c.curve) * k; c.w += (w - c.w) * k; c.browA += (pr.browA - c.browA) * k; c.browY += (pr.browY - c.browY) * k;
    c.cover += ((pr.cover || 0) - c.cover) * k; c.ps += ((pr.ps || 1) - c.ps) * k; c.big += ((pr.big || 0) - c.big) * k; c.tongue += ((pr.tongue || 0) - c.tongue) * k;
    // lo que dicen las pistas de animación (cada elemento por separado) se aplica encima de la cara automática, sin suavizado extra
    const mo = f.mo = { open: fv('Mouth.open', c.open), curve: fv('Mouth.curve', c.curve), w: fv('Mouth.w', c.w), tongue: fv('Mouth.tongue', c.tongue) };
    // parpadeo (a veces doble) y mirada con sacádicos
    S.blinkT -= dt; if (S.blinkT <= 0) { S.blink = 1; S.blinkT = Math.random() < 0.22 ? 0.22 : 2 + Math.random() * 4; }
    if (S.blink > 0) S.blink = Math.max(0, S.blink - dt * 7);
    const blinkK = Math.sin(S.blink * Math.PI);
    S.sacT = (S.sacT === undefined ? 1 : S.sacT) - dt; if (S.sacT <= 0) { S.sacT = 0.8 + Math.random() * 3; S.sx = (Math.random() * 2 - 1) * 0.5; S.sy = (Math.random() * 2 - 1) * 0.3; }
    const hasLook = ctx && ctx.lookX !== undefined, tx = hasLook ? clamp(num(ctx.lookX), -1, 1) : (S.sx || 0), ty = hasLook ? clamp(num(ctx.lookY), -1, 1) : (S.sy || 0), lk = 1 - Math.exp(-dt * 14);
    c.lx += (tx - c.lx) * lk; c.ly += (ty - c.ly) * lk;
    const mode = pr.eye || 'n', shake = pr.shake ? Math.sin(S.t * 38) * 0.012 * pr.shake : 0;
    for (const s of ['L', 'R']) {
      const e = f.eyes[s], sx = e.sx, P = 'Eye' + s + '.', Q = 'Brow' + s + '.', normal = mode === 'n', closeAmt = clamp(fv(P + 'close', Math.max(normal ? blinkK : 0, pr.close || 0, pr.wink === s ? 1 : 0)), 0, 1);
      const sq = Math.max(0.08, 1 - closeAmt * 0.92), big = 1 + fv(P + 'big', c.big);
      e.bone.scale.set(big, sq * big, 1);
      e.white.visible = normal || mode === 'heart' || mode === 'spiral'; e.pupil.visible = normal; e.glint.visible = normal;
      for (const m of eyeModes) e[m].visible = false; if (!normal) e[modeKey[mode]].visible = true;
      if (mode === 'heart') { e.heart.scale.setScalar(1 + Math.abs(Math.sin(S.t * 6)) * 0.18); e.white.visible = true; }
      if (mode === 'spiral') e.spiral.rotation.z = -S.t * 7 * sx;
      if (mode === 'arc' || mode === 'x' || mode === 'hurt') e.white.visible = false;
      const shut = normal && closeAmt > 0.7; if (shut) e.white.visible = e.pupil.visible = e.glint.visible = false;
      e.rim.visible = e.white.visible;
      if (shut) e.arc.visible = true;   // ojo cerrado (parpadeo/guiño) = una línea curva oscura; se compensa el aplastado del hueso para que no desaparezca
      e.arc.scale.y = shut ? 0.45 / (sq * big) : 1;
      // pupila: se mueve con la mirada, se achica o agranda
      const ps = fv(P + 'ps', c.ps), elx = clamp(fv(P + 'lookX', c.lx), -1, 1), ely = clamp(fv(P + 'lookY', c.ly), -1, 1), [px, py] = pr.dizzy ? (() => { const ph = S.t * 7 + (s === 'L' ? 0 : 0.9); return fitPupil(Math.cos(ph) * 0.1, Math.sin(ph) * 0.1 - 0.01, PUPIL_R * ps); })() : fitPupil(elx * 0.035 - sx * PUPIL_IN + shake, ely * 0.028 - 0.03, PUPIL_R * ps);   // PUPIL_IN: las dos pupilas se acercan a la nariz (convergen) para que no miren cada una hacia un lado   // mirada contenida: la pupila nunca se acerca al borde
      e.pupil.position.set(px, py, sagZ(px, py, R) + 0.016); e.pupil.scale.set(ps, ps, 1); e.glint.position.set(px + 0.034 * ps, py + 0.038 * ps, sagZ(px, py, R) + 0.02);
      // párpado negro: baja desde arriba e inclina según la emoción (enojo: lado interior abajo; tristeza: al revés)
      const cov = clamp(fv(P + 'cover', c.cover), 0, 0.95); e.lid.visible = normal && cov > 0.01;
      if (e.lid.visible) { if (Math.abs(cov - e.lid._cov) > 0.004) { e.lid._cov = cov; updateLid(e, cov, R); } e.lid.rotation.z = sx * fv(Q + 'angle', c.browA) * 0.5; }
      // lágrima que cae
      const tearOn = fv(P + 'tear', pr.tear ? 1 : 0) > 0.5; e.tear.visible = tearOn; if (tearOn) { const ph = (S.t * 0.9 + (s === 'L' ? 0 : 0.5)) % 1; e.tear.position.set(sx * 0.07, -0.16 - ph * 0.34, sagZ(0, -0.2 - ph * 0.34, R) + 0.03); e.tear.scale.set(1, 1.5, 0.4).multiplyScalar(1 - ph * 0.4); }
      // ceja
      const b = f.brows[s]; b.piv.visible = !!pr.brows || !!(fa && (fa[Q + 'angle'] || fa[Q + 'y']));   // las cejas solo se ven en las expresiones que las usan
      b.brow.position.y = BROW_Y + fv(Q + 'y', c.browY) + (pr.wink === s ? -0.025 : 0); b.brow.position.z = sagZ(0, b.brow.position.y, R); b.brow.rotation.z = sx * fv(Q + 'angle', c.browA) * 0.55;
    }
    // dientes: av.teethMode = 'on' | 'off' (forzado con setBone('Teeth', { visible })) o null (automático)
    const tm = av.teethMode, autoTeeth = (pr.teeth ? c.open > 0.14 : talking > 0 && c.open > 0.3);   // solo en caras que los piden, o al hablar con la boca bien abierta if ((tm || null) !== f._tm) updateTeeth(av);
    av.visuals.Teeth.visible = (tm === 'on' ? true : tm === 'off' ? false : fv('Mouth.teeth', autoTeeth ? 1 : 0) > 0.5) && av.visuals.Head.visible;
    if (Math.abs(mo.open - (f._lo === undefined ? -1 : f._lo)) > 0.008 || Math.abs(mo.curve - (f._lc === undefined ? -9 : f._lc)) > 0.008 || Math.abs(mo.w - (f._lw === undefined ? -1 : f._lw)) > 0.003 || Math.abs(mo.tongue - (f._lt === undefined ? -1 : f._lt)) > 0.01) { f._lo = mo.open; f._lc = mo.curve; f._lw = mo.w; f._lt = mo.tongue; updateMouthModel(av); }
  }

  // ── Cara del avatar sobre la pieza Head de un Model de piezas (NPC) ─────────────────────────────────────────
  // Reutiliza EXACTAMENTE la cara del jugador (ojos con pupila y brillo, cejas, boca, dientes, parpadeo, mirada y expresiones),
  // colgada de la malla de la cabeza. `look` es opcional: { face, eyes }; sin él usa la cara por defecto del jugador.
  const RIG_FACES = new Set(); let rigRaf = 0, rigLast = 0;
  function attachRigFace(head, lookIn) {
    if (!head || !head.isObject3D) return null;
    detachRigFace(head);
    const look = sanitizeLook(lookIn && typeof lookIn === 'object' ? lookIn : {});
    const mk = c => new THREE.MeshBasicMaterial({ color: c });
    const mats = { eyeW: mk(0xffffff), eye: mk(look.eyes || '#1b1f2a'), line: mk(0x1b1f2a), mouthIn: new THREE.MeshBasicMaterial({ color: 0x6a1d2a, side: THREE.DoubleSide }), mouthW: mk(0x2b1118),
      teeth: new THREE.MeshBasicMaterial({ color: 0xfaf6ea, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), tongue: mk(0xe5566f), heart: new THREE.MeshBasicMaterial({ color: 0xff3b5c, side: THREE.DoubleSide }), tear: mk(0x7fd0ff) };
    mats.head = mats.eyeW;
    const holder = new THREE.Group(); holder.name = 'CrixFace'; holder.scale.setScalar(BASE_SCALE); holder.userData.noShadow = true; head.add(holder);   // la malla de la cabeza ya viene a escala BASE_SCALE
    const visuals = {}; for (const n of BONE_NAMES) visuals[n] = new THREE.Group();
    visuals.Head = holder;
    for (const n of ['EyeL', 'EyeR', 'Teeth']) { const g = visuals[n]; g.position.fromArray(MODEL_POS[n]); g.quaternion.copy(MODEL_ROT[n]); holder.add(g); }
    const av = { head, holder, visuals, mats, look, face: null, teethMode: null, layers: { anim: null, emote: null, over: {}, face: null }, state: { t: Math.random() * 10, blinkT: 1 + Math.random() * 3, blink: 0, face: look.face, faceT: 0, talk: 0, loco: 'idle' } };
    buildModelFace(av); head.userData.rigFace = av; RIG_FACES.add(av);
    if (!rigRaf && typeof requestAnimationFrame === 'function') { rigLast = 0; rigRaf = requestAnimationFrame(rigFaceTick); }
    return av;
  }
  function detachRigFace(head) {
    const av = head && head.userData && head.userData.rigFace; if (!av) return;
    RIG_FACES.delete(av); if (av.holder.parent) av.holder.parent.remove(av.holder); delete head.userData.rigFace;
    for (const k in av.mats) av.mats[k].dispose && av.mats[k].dispose();
  }
  function rigFaceTick(now) {
    rigRaf = 0; const dt = rigLast ? Math.min(0.1, (now - rigLast) / 1000) : 0.016; rigLast = now;
    for (const av of Array.from(RIG_FACES)) {
      let top = av.head; while (top.parent) top = top.parent;
      if (!top.isScene) { RIG_FACES.delete(av); continue; }   // la pieza ya no está en ninguna escena (se recreó o se borró)
      if (!av.head.visible) continue;
      av.state.t += dt;
      try { updateFaceModel(av, dt, null, 0, undefined); } catch (e) { RIG_FACES.delete(av); console.warn('[CrixAvatar] cara de NPC:', e); }
    }
    if (RIG_FACES.size && typeof requestAnimationFrame === 'function') rigRaf = requestAnimationFrame(rigFaceTick);
  }

  // ── Geometría (r128: no hay CapsuleGeometry) ──────────────────────────────────────────────────
  function capsuleGeo(radius, length, seg = 10) {
    // Perfil de abajo hacia arriba (y ascendente, x: 0 → r → 0): así las normales de LatheGeometry salen hacia afuera.
    const pts = [], half = Math.max(0, length) / 2, rs = Math.max(3, seg >> 1);
    for (let i = 0; i <= rs; i++) { const a = (i / rs) * Math.PI / 2; pts.push(new THREE.Vector2(Math.sin(a) * radius, -half - Math.cos(a) * radius)); }
    for (let i = 0; i <= rs; i++) { const a = (i / rs) * Math.PI / 2; pts.push(new THREE.Vector2(Math.cos(a) * radius, half + Math.sin(a) * radius)); }
    return new THREE.LatheGeometry(pts, seg);
  }
  function roundedBoxGeo(w, h, d, r, seg = 3) {
    const g = new THREE.BoxGeometry(w, h, d, seg, seg, seg), p = g.attributes.position, v = new THREE.Vector3(), inner = new THREE.Vector3(w / 2 - r, h / 2 - r, d / 2 - r);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const c = new THREE.Vector3(clamp(v.x, -inner.x, inner.x), clamp(v.y, -inner.y, inner.y), clamp(v.z, -inner.z, inner.z));
      const dir = v.clone().sub(c); if (dir.lengthSq() > 1e-9) dir.normalize().multiplyScalar(r);
      p.setXYZ(i, c.x + dir.x, c.y + dir.y, c.z + dir.z);
    }
    g.computeVertexNormals(); return g;
  }
  // Perfil de revolución suave (r, y) del tronco, de la entrepierna (y=-0.40) a la base del cuello (y=1.16) respecto del hueso Spine.
  function torsoGeo() {
    const prof = [[0, -0.40], [0.29, -0.36], [0.43, -0.20], [0.48, 0.02], [0.49, 0.28], [0.47, 0.55], [0.43, 0.80], [0.36, 1.00], [0.25, 1.12], [0, 1.18]];
    const pts = new THREE.SplineCurve(prof.map(p => new THREE.Vector2(p[0], p[1]))).getPoints(56).map(v => new THREE.Vector2(Math.max(0, v.x), v.y));
    pts[0].x = 0; pts[pts.length - 1].x = 0;
    return new THREE.LatheGeometry(pts, 36);
  }
  const geoCache = {};
  function G(key, make) { return geoCache[key] || (geoCache[key] = make()); }

  // ── Construcción ──────────────────────────────────────────────────────────────────────────────
  // Cada hueso lleva un hijo "visual" (Group) donde viven las mallas; así se puede escalar/ocultar/pintar sin tocar la jerarquía.
  // Materiales: dentro del juego (opts.pbr) son PBR realistas con los MISMOS colores; en menús/editor y en Node siguen siendo Phong.
  const PBR_PRESETS = {
    skin:  { roughness: 0.52, clearcoat: 0.12, clearcoatRoughness: 0.55, envMapIntensity: 0.9 },
    shirt: { roughness: 0.82, envMapIntensity: 0.6 },
    pants: { roughness: 0.88, envMapIntensity: 0.5 },
    shoes: { roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.35, envMapIntensity: 0.8 },
    hair:  { roughness: 0.45, clearcoat: 0.35, clearcoatRoughness: 0.3, envMapIntensity: 0.9 },
    clay:  { roughness: 0.6, clearcoat: 0.08, clearcoatRoughness: 0.5, envMapIntensity: 0.8 },
    joint: { roughness: 0.32, metalness: 0.7, envMapIntensity: 1.1 },
    acc:   { roughness: 0.38, metalness: 0.15, clearcoat: 0.3, clearcoatRoughness: 0.25, envMapIntensity: 1 }
  };
  function lit(pbr, kind, params, shininess) {
    const G = typeof window !== 'undefined' && window.CrixGFX;
    if (pbr && G && G.avMat) return G.avMat(Object.assign({}, PBR_PRESETS[kind] || PBR_PRESETS.acc, params));
    return new THREE.MeshPhongMaterial(Object.assign({ shininess }, params));
  }
  function buildAvatar(look, opts) {
    look = sanitizeLook(look);
    const root = new THREE.Group(); root.name = 'CrixAvatar';
    const bones = { Root: root }, visuals = {}, mats = {};
    for (const [name, parent, pos] of BONES) {
      const b = new THREE.Group(); b.name = name; b.position.set(pos[0], pos[1], pos[2]); bones[parent].add(b); bones[name] = b;
      const v = new THREE.Group(); v.name = name + '_vis'; b.add(v); visuals[name] = v;
      b.userData.rest = { p: b.position.clone(), q: b.quaternion.clone() };
    }
    const av = { root, bones, visuals, look, mats, parts: {}, accessories: {}, face: null, hair: null, joints: [], style: null, kind: MODEL.state === 'failed' ? 'legacy' : 'model', built: false };
    layoutBones(av, av.kind === 'model');
    av.pbr = !!(opts && opts.pbr);
    av.mats.skin = lit(av.pbr, 'skin', { color: 0xffd9b3 }, 20);
    av.mats.shirt = lit(av.pbr, 'shirt', { color: 0x5b8def }, 25);
    av.mats.pants = lit(av.pbr, 'pants', { color: 0x3a4668 }, 15);
    av.mats.shoes = lit(av.pbr, 'shoes', { color: 0x22262e }, 30);
    av.mats.hair = lit(av.pbr, 'hair', { color: 0x3b2a1e }, 40);
    av.mats.white = lit(av.pbr, 'clay', { color: CLAY }, 8);
    av.mats.joint = lit(av.pbr, 'joint', { color: 0xb9c2d0 }, 40);
    av.mats.eyeW = new THREE.MeshBasicMaterial({ color: 0xffffff });
    av.mats.eye = new THREE.MeshBasicMaterial({ color: 0x1b1f2a });
    av.mats.line = new THREE.MeshBasicMaterial({ color: 0x1b1f2a });
    av.mats.mouthIn = new THREE.MeshBasicMaterial({ color: 0x6a1d2a, side: THREE.DoubleSide });
    av.mats.head = av.mats.skin;   // la cabeza usa el color de piel (arcilla en el estilo 'stick'), igual que el cuerpo: ya no es negra
    av.mats.mouthW = new THREE.MeshBasicMaterial({ color: 0x2b1118 });   // interior de la boca (oscuro, para que resalten los dientes sobre la cabeza clara)
    av.mats.teeth = new THREE.MeshBasicMaterial({ color: 0xfaf6ea, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }); av.mats.tongue = new THREE.MeshBasicMaterial({ color: 0xe5566f });
    av.mats.heart = new THREE.MeshBasicMaterial({ color: 0xff3b5c, side: THREE.DoubleSide }); av.mats.tear = new THREE.MeshBasicMaterial({ color: 0x7fd0ff });
        av.pose = {}; av.target = {}; av.layers = { anim: null, emote: null, over: {} };
    av.state = { t: Math.random() * 10, blinkT: 2 + Math.random() * 3, blink: 0, face: look.face, faceT: 0, talk: 0, loco: 'idle', locoBlend: 0, phase: 0, landT: 0, lastGround: true, lastVy: 0, sitting: false };
    for (const n of BONE_NAMES) { av.pose[n] = { q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1) }; }
    if (av.kind === 'model') { LIVE.add(av); if (MODEL.state === 'ready') { av.built = true; buildModelBody(av); buildModelFace(av); } else root.visible = false; }
    else { av.built = true; buildFace(av); }
    applyLook(av, look);
    if (opts && opts.shadows !== false) root.traverse(o => { if (o.isMesh && !o.userData.noShadow) { o.castShadow = true; o.receiveShadow = false; } });
    if (av.pbr) root.traverse(o => { if (o.isMesh && o.userData.tag !== 'face') o.receiveShadow = true; });   // en juego el cuerpo también recibe sombras (brazo sobre torso, gorra sobre la cara)
    root.userData.avatar = av;
    return av;
  }

  function addMesh(av, boneName, geo, mat, pos, rot, scl, tag) {
    const m = new THREE.Mesh(geo, mat); if (pos) m.position.set(pos[0], pos[1], pos[2]); if (rot) m.rotation.set(rot[0], rot[1], rot[2]); if (scl) m.scale.set(scl[0], scl[1], scl[2]);
    m.userData.tag = tag || 'body'; av.visuals[boneName].add(m); return m;
  }
  function clearTag(av, tag) {
    for (const n of BONE_NAMES) { const v = av.visuals[n]; for (let i = v.children.length - 1; i >= 0; i--) { const c = v.children[i]; if (c.userData.tag === tag) v.remove(c); } }
  }

  // Cuerpo: se vuelve a generar al cambiar de estilo.
  // Ambos estilos comparten la MISMA silueta de muñeco blando (cabeza grande y redonda, torso en forma de pera, brazos y
  // piernas gruesos que terminan en manoplas y pies redondos, sin cuello visible). Solo cambia el color:
  //   'cartoon' → piel / camisa / pantalón / zapatos          'stick' → todo de un solo color de arcilla, sin articulaciones.
  // Cada pieza es un elipsoide o una cápsula que nace en la articulación de su hueso, así que al doblarse las uniones
  // quedan redondeadas y sin huecos.
  function buildBody(av, style) {
    if (av.kind === 'model') return buildModelBody(av);
    clearTag(av, 'body'); clearTag(av, 'joint'); clearTag(av, 'hair');
    const M = av.mats, clay = style === 'stick';
    const C = clay ? { skin: M.white, shirt: M.white, pants: M.white, shoes: M.white } : { skin: M.skin, shirt: M.shirt, pants: M.pants, shoes: M.shoes };
    const ell = (bone, mat, pos, r) => addMesh(av, bone, G('uSph', () => new THREE.SphereGeometry(1, 28, 20)), mat, pos, null, r);   // elipsoide de radios r
    // cápsula colgando de la articulación: el cilindro baja `len` y las dos tapas redondeadas la suavizan
    const cap = (bone, mat, r, len, dy = 0) => addMesh(av, bone, G('pc' + r + 'x' + len, () => capsuleGeo(r, len, 14)), mat, [0, -len / 2 - dy, 0]);
    // tronco: una sola pieza lisa en forma de huevo/pera (sin anillos ni pliegues), colgada del hueso Spine
    addMesh(av, 'Spine', G('torso', () => torsoGeo()), C.shirt, [0, 0, 0], null, [1, 1, 0.76]);
    if (!clay) ell('Hips', C.pants, [0, -0.02, 0], [0.49, 0.30, 0.37]);   // parte baja con el color del pantalón
    ell('Neck',  C.skin,  [0, 0.06, 0],  [0.24, 0.20, 0.22]);
    addMesh(av, 'Head', G('cHead', () => new THREE.SphereGeometry(0.52, 32, 24)), C.skin, [0, 0.52, 0], null, [1.06, 1.0, 1.02]);
    for (const s of ['L', 'R']) {
      ell('Shoulder' + s, C.shirt, [0.0, -0.02, 0], [0.20, 0.19, 0.19]);
      cap('UpperArm' + s, C.shirt, 0.20, 0.32, 0.05);
      cap('LowerArm' + s, C.skin,  0.18, 0.26);
      ell('Hand' + s, C.skin, [0, -0.12, 0], [0.19, 0.22, 0.17]);   // manopla redondeada
      cap('UpperLeg' + s, C.pants, 0.22, 0.56);
      cap('LowerLeg' + s, C.pants, 0.21, 0.33);
      ell('Foot' + s, C.shoes, [0, -0.02, 0.06], [0.215, 0.15, 0.30]);
      ell('Toes' + s, C.shoes, [0, 0.0, 0.02],   [0.19, 0.10, 0.16]);
    }
    buildHair(av, av.look.hair);
  }

  // ── Cara: ojos con párpados y pupilas, cejas, boca deformable, rubor ─────────────────────────
  function buildFace(av) {
    const M = av.mats, head = av.visuals.Head, F = new THREE.Group(); F.name = 'Face'; head.add(F); F.userData.noShadow = true;
    const eyes = {}, brows = {};
    for (const s of ['L', 'R']) {
      const sx = s === 'L' ? -1 : 1, eyeBone = av.visuals['Eye' + s];
      const white = new THREE.Mesh(G('eyeW', () => new THREE.SphereGeometry(0.13, 14, 12)), M.eyeW); white.scale.set(1, 1.18, 0.55); white.userData.tag = 'face'; eyeBone.add(white);
      const pupil = new THREE.Mesh(G('eyeP', () => new THREE.SphereGeometry(0.078, 12, 10)), M.eye); pupil.position.set(0, 0, 0.05); pupil.scale.set(1, 1.1, 0.5); pupil.userData.tag = 'face'; eyeBone.add(pupil);
      const glint = new THREE.Mesh(G('eyeG', () => new THREE.SphereGeometry(0.02, 6, 6)), M.eyeW); glint.position.set(0.025, 0.03, 0.075); glint.userData.tag = 'face'; eyeBone.add(glint);
      const lid = new THREE.Mesh(G('lid', () => new THREE.SphereGeometry(0.122, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2)), M.skin); // párpado: media esfera que baja
      lid.scale.set(1, 1.2, 0.6); lid.userData.tag = 'face'; lid.position.z = 0.012; lid.rotation.x = -0.0; eyeBone.add(lid); lid.visible = false;
      eyes[s] = { white, pupil, glint, lid, bone: eyeBone };
      const brow = new THREE.Mesh(G('brow', () => capsuleGeo(0.032, 0.15, 6)), M.hair); brow.rotation.z = Math.PI / 2; brow.position.set(sx * 0.17, 0.60, 0.455); brow.userData.tag = 'face'; F.add(brow); brows[s] = brow;
    }
    // Boca: línea (tubo) con curva editable + interior oscuro para abierta
    const mouthGroup = new THREE.Group(); mouthGroup.position.set(0, 0.15, 0.475); F.add(mouthGroup);
    const mouthLine = new THREE.Mesh(new THREE.BufferGeometry(), M.line); mouthLine.userData.tag = 'face'; mouthGroup.add(mouthLine);
    const mouthIn = new THREE.Mesh(new THREE.BufferGeometry(), M.mouthIn); mouthIn.userData.tag = 'face'; mouthGroup.add(mouthIn);
    const nose = new THREE.Mesh(G('nose', () => new THREE.SphereGeometry(0.035, 8, 6)), M.skin); nose.position.set(0, 0.29, 0.51); nose.scale.set(1, 0.9, 0.8); nose.userData.tag = 'face'; F.add(nose);
    av.face = { group: F, eyes, brows, mouthLine, mouthIn, mouthGroup, cur: { open: 0, curve: 0.3, width: 0.12, browA: 0, browY: 0, browR: 0, lid: 0, look: [0, 0], blushA: 0.3 } };
    updateMouth(av);
  }
  const FACE_PRESETS = {
    neutral:   { open: 0, curve: 0.0,  width: 0.09, browA: 0,    browY: 0,    lid: 0,    blushA: 0.2 },
    happy:     { open: 0.04, curve: 0.55, width: 0.14, browA: 0.1, browY: 0.02, lid: 0,   blushA: 0.5 },
    sad:       { open: 0, curve: -0.5, width: 0.10, browA: -0.45, browY: 0.0,  lid: 0.25, blushA: 0.1 },
    angry:     { open: 0, curve: -0.35, width: 0.12, browA: 0.55, browY: -0.04, lid: 0.3, blushA: 0.1 },
    surprised: { open: 0.55, curve: 0.0, width: 0.08, browA: 0.2, browY: 0.07, lid: -0.2, blushA: 0.1 },
    sleepy:    { open: 0, curve: 0.05, width: 0.08, browA: -0.1, browY: -0.01, lid: 0.8, blushA: 0.3 },
    wink:      { open: 0.1, curve: 0.65, width: 0.15, browA: 0.1, browY: 0.02, lid: 0,   blushA: 0.5 },
    smug:      { open: 0, curve: 0.35, width: 0.13, browA: 0.3, browY: 0.0,  lid: 0.35, blushA: 0.2 },
    scared:    { open: 0.35, curve: -0.2, width: 0.10, browA: -0.3, browY: 0.06, lid: -0.15, blushA: 0.0 },
    talk:      { open: 0.2, curve: 0.2, width: 0.11, browA: 0.05, browY: 0.01, lid: 0,   blushA: 0.3 },
    dead:      { open: 0.15, curve: -0.3, width: 0.10, browA: -0.2, browY: 0,   lid: 0,   blushA: 0.0 },
  };
  function updateMouth(av) {
    const f = av.face, c = f.mo || f.cur, w = c.width, cv = c.curve * 0.09, op = c.open * 0.16, N = 14, pts = [];
    // curva > 0: sonrisa (el centro baja respecto de las comisuras); curva < 0: boca triste
    for (let i = 0; i <= N; i++) { const t = i / N * 2 - 1; pts.push(new THREE.Vector3(t * w, -cv * (1 - t * t), 0)); }
    f.mouthLine.geometry.dispose(); f.mouthLine.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 20, 0.018, 5, false);
    if (op > 0.01) { // interior abierto con forma de lente
      const shape = new THREE.Shape(); shape.moveTo(-w, 0);
      shape.quadraticCurveTo(0, -op * 2 - Math.abs(cv) * 0.5, w, 0); shape.quadraticCurveTo(0, Math.abs(cv) * 0.5 + 0.005, -w, 0);
      f.mouthIn.geometry.dispose(); f.mouthIn.geometry = new THREE.ShapeGeometry(shape, 8); f.mouthIn.visible = true; f.mouthIn.position.z = 0.002;
    } else f.mouthIn.visible = false;
  }

  // ── Pelo / accesorios de cabeza ──────────────────────────────────────────────────────────────
  function buildHair(av, kind) {
    clearTag(av, 'hair'); const M = av.mats, add = (geo, pos, rot, scl, mat) => addMesh(av, 'Head', geo, mat || M.hair, pos, rot, scl, 'hair');
    // Cúpula del pelo: solo cubre la parte alta de la cabeza (la cara queda libre) y queda un poco más grande que el cráneo.
    const dome = G('hDome', () => new THREE.SphereGeometry(0.575, 26, 14, 0, Math.PI * 2, 0, Math.PI * 0.46));
    const DP = [0, 0.55, -0.035], DR = [-0.16, 0, 0];
    switch (kind) {
      case 'short': add(dome, DP, DR); break;
      case 'spiky': add(dome, DP, DR); for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2; add(G('spk', () => new THREE.ConeGeometry(0.12, 0.34, 6)), [Math.cos(a) * 0.34, 1.0 + (i % 2) * 0.03, Math.sin(a) * 0.30 - 0.06], [Math.sin(a) * 0.45, 0, -Math.cos(a) * 0.45]); } add(G('spk2', () => new THREE.ConeGeometry(0.15, 0.42, 6)), [0, 1.12, -0.04]); break;
      case 'long': add(dome, DP, DR, [1.04, 1.02, 1.04]); add(G('hLong', () => roundedBoxGeo(1.08, 1.0, 0.30, 0.15)), [0, 0.26, -0.36]); break;
      case 'bun': add(dome, DP, DR); add(G('bun', () => new THREE.SphereGeometry(0.24, 14, 12)), [0, 1.10, -0.14]); break;
      case 'mohawk': for (let i = 0; i < 5; i++) add(G('mh', () => roundedBoxGeo(0.12, 0.34, 0.26, 0.05)), [0, 1.0 + (i === 2 ? 0.05 : 0) - Math.abs(i - 2) * 0.03, 0.30 - i * 0.15], [(i - 2) * 0.12, 0, 0]); break;
      case 'cap': add(dome, DP, DR, [1.03, 1.03, 1.03], M.shirt); add(G('visor', () => roundedBoxGeo(0.72, 0.06, 0.46, 0.03)), [0, 0.74, 0.50], [0.12, 0, 0], null, M.shirt); break;
      default: break;
    }
    av.mats.hair.needsUpdate = true;
    // cejas del color del pelo salvo "none"
    av.mats.brow = av.mats.hair;
  }

  // Color por pieza: cada pieza con color propio usa un material aparte (clon del de arcilla); sin color vuelve al material original.
  // La cabeza usa M.skin/M.head (los párpados y la nariz comparten ese material, así que quedan del mismo color).
  // Lo pintado por un script (setBone color → ownMat) manda sobre esto y no se toca.
  function applyPartColors(av) {
    const P = (av.look && av.look.parts) || {}; av.partMats = av.partMats || {};
    for (const bone of PART_KEYS) {
      const vis = av.visuals[bone]; if (!vis) continue; const col = P[bone];
      for (const c of vis.children) {
        if (!c.isMesh || c.userData.tag !== 'body' || c.userData.ownMat) continue;
        if (c.material === av.mats.skin) continue;   // cabeza del modelo: ya sigue a M.skin
        if (!col) { if (c.userData.baseMat) { c.material = c.userData.baseMat; delete c.userData.baseMat; } continue; }
        if (!c.userData.baseMat) c.userData.baseMat = c.material;
        let m = av.partMats[bone]; if (!m) { m = c.userData.baseMat.clone(); av.partMats[bone] = m; }
        m.color.set(col); c.material = m;
      }
    }
  }
  function applyLook(av, look) {
    av.look = sanitizeLook(look, av.look);
    const L = av.look, M = av.mats;
    M.skin.color.set((L.parts && L.parts.Head) || (L.style === 'stick' ? CLAY : L.skin)); M.pants.color.set(L.pants); M.shoes.color.set(L.shoes); M.hair.color.set(L.hairColor); M.eye.color.set(L.eyes);
    const shirt = L.shirt || (av.userColor || '#5b8def'); M.shirt.color.set(shirt);
    if (av.style !== L.style) { av.style = L.style; buildBody(av, L.style); }
    else buildHair(av, L.hair);
    // Monigote: cabeza y cejas visibles; cejas siempre en oscuro
    M.hair.color.set(L.style === 'stick' && L.hair === 'none' ? '#1b1f2a' : L.hairColor);
    av.root.scale.setScalar(L.scale * BASE_SCALE);
    av.state.face = L.face; av.state.faceT = 0;
    applyPartColors(av);
    syncEquip(av, L.equip);
    av.root.traverse(o => { if (o.isMesh && !o.userData.noShadow && o.userData.tag !== 'face') o.castShadow = true; });
  }
  function setUserColor(av, color) { av.userColor = color; if (!av.look.shirt) av.mats.shirt.color.set(color); }

  // ── Animación ────────────────────────────────────────────────────────────────────────────────
  // Una pose = { Bone: [rx, ry, rz] (radianes), Hips_y: offset vertical, Hips_z... }. Se arma por funciones puras de (t, ctx).
  const E = new THREE.Euler(), Q = new THREE.Quaternion();
  const sin = Math.sin, cos = Math.cos, PI = Math.PI;
  const smooth = (a, b, t) => a + (b - a) * t;

  function poseIdle(t, c) {
    const b = sin(t * 1.8), k = sin(t * 0.9);
    return { Hips: [0, 0, 0], _y: b * 0.015, Spine: [0.03 + b * 0.015, 0, 0], Chest: [0.02 + b * 0.02, k * 0.03, 0], Neck: [-0.03, k * 0.06, 0], Head: [0.02, -k * 0.05, 0],
      ShoulderL: [0, 0, 0.04 + b * 0.01], ShoulderR: [0, 0, -0.04 - b * 0.01],
      UpperArmL: [0.05 + b * 0.02, 0, 0.10], UpperArmR: [0.05 + b * 0.02, 0, -0.10], LowerArmL: [-0.14, 0, 0], LowerArmR: [-0.14, 0, 0], HandL: [0, 0, 0.05], HandR: [0, 0, -0.05],
      UpperLegL: [0, 0, 0.02], UpperLegR: [0, 0, -0.02], LowerLegL: [0.02, 0, 0], LowerLegR: [0.02, 0, 0], FootL: [0, 0, 0], FootR: [0, 0, 0] };
  }
  // Ciclo de marcha/carrera: fase p en [0, 2π). amp y lean dependen de la velocidad (0..1 caminar, 1..2 correr).
  function poseLocomotion(p, run, c) {
    const s = sin(p), s2 = sin(p + PI), cc = cos(p), c2 = cos(p + PI), r = clamp(run, 0, 1.6);
    const legAmp = smooth(0.62, 1.05, r), kneeAmp = smooth(0.7, 1.5, r), armAmp = smooth(0.55, 1.0, r), lean = smooth(0.04, 0.26, r);
    const kneeL = Math.max(0, cc) * kneeAmp + 0.08, kneeR = Math.max(0, c2) * kneeAmp + 0.08; // la rodilla se flexiona al levantar la pierna
    const bob = Math.abs(cos(p)) * smooth(0.05, 0.14, r);
    return { _y: -0.02 + bob - smooth(0.0, 0.05, r), Hips: [lean * 0.4, sin(p) * 0.12 * smooth(1, 0.6, r), cc * 0.05],
      Spine: [lean * 0.5, -sin(p) * 0.16, -cc * 0.03], Chest: [lean * 0.7, -sin(p) * 0.18, 0], Neck: [-lean * 0.6, sin(p) * 0.06, 0], Head: [-lean * 0.4, sin(p) * 0.05, 0],
      ShoulderL: [0, 0, 0.03], ShoulderR: [0, 0, -0.03],
      UpperArmL: [s2 * armAmp, 0, 0.12], UpperArmR: [s * armAmp, 0, -0.12],
      LowerArmL: [-(0.35 + Math.max(0, -s2) * 0.7 * r + r * 0.5), 0, 0], LowerArmR: [-(0.35 + Math.max(0, -s) * 0.7 * r + r * 0.5), 0, 0], HandL: [0, 0, 0], HandR: [0, 0, 0],
      UpperLegL: [s * legAmp, 0, 0.02], UpperLegR: [s2 * legAmp, 0, -0.02],
      LowerLegL: [kneeL * (cc > 0 ? 1 : 0.35), 0, 0], LowerLegR: [kneeR * (c2 > 0 ? 1 : 0.35), 0, 0],
      FootL: [-s * 0.3 - kneeL * 0.2, 0, 0], FootR: [-s2 * 0.3 - kneeR * 0.2, 0, 0], ToesL: [Math.max(0, -cc) * 0.3, 0, 0], ToesR: [Math.max(0, -c2) * 0.3, 0, 0] };
  }
  function poseJump(vy) { // subiendo: brazos arriba, piernas recogidas
    const k = clamp(vy * 2.5, 0, 1);
    return { _y: 0.04, Hips: [0.05, 0, 0], Spine: [-0.05, 0, 0], Chest: [-0.12 * k, 0, 0], Neck: [0.05, 0, 0], Head: [-0.1, 0, 0],
      UpperArmL: [-(1.2 + 0.9 * k), 0, 0.55], UpperArmR: [-(1.2 + 0.9 * k), 0, -0.55], LowerArmL: [-0.3, 0, 0], LowerArmR: [-0.3, 0, 0],
      UpperLegL: [-0.55, 0, 0.05], UpperLegR: [0.1, 0, -0.05], LowerLegL: [0.9, 0, 0], LowerLegR: [0.25, 0, 0], FootL: [0.2, 0, 0], FootR: [0.1, 0, 0] };
  }
  function poseFall(t) { // cayendo: brazos abiertos, piernas ligeramente separadas
    const f = sin(t * 9) * 0.06;
    return { _y: 0, Hips: [0.04, 0, 0], Spine: [-0.06, 0, 0], Chest: [-0.05, 0, 0], Head: [-0.12, 0, 0],
      UpperArmL: [-1.2 + f, 0, 0.95], UpperArmR: [-1.2 - f, 0, -0.95], LowerArmL: [-0.5, 0, 0], LowerArmR: [-0.5, 0, 0],
      UpperLegL: [-0.25, 0, 0.18], UpperLegR: [0.18, 0, -0.18], LowerLegL: [0.5, 0, 0], LowerLegR: [0.35, 0, 0], FootL: [0.35, 0, 0], FootR: [0.3, 0, 0] };
  }
  function poseLand(k) { // amortiguación al aterrizar (k: 1 → 0)
    return { _y: -0.34 * k, Hips: [0.18 * k, 0, 0], Spine: [0.2 * k, 0, 0], Chest: [0.18 * k, 0, 0], Head: [-0.2 * k, 0, 0],
      UpperArmL: [0.4 * k, 0, 0.3 * k], UpperArmR: [0.4 * k, 0, -0.3 * k],
      UpperLegL: [-0.95 * k, 0, 0.1], UpperLegR: [-0.95 * k, 0, -0.1], LowerLegL: [1.5 * k, 0, 0], LowerLegR: [1.5 * k, 0, 0], FootL: [-0.5 * k, 0, 0], FootR: [-0.5 * k, 0, 0] };
  }
  function poseSit() { return { _y: -0.58, Hips: [-0.05, 0, 0], Spine: [0.08, 0, 0], Head: [-0.05, 0, 0], UpperArmL: [-0.5, 0, 0.1], UpperArmR: [-0.5, 0, -0.1], LowerArmL: [-0.9, 0, 0], LowerArmR: [-0.9, 0, 0], UpperLegL: [-1.5, 0, 0.12], UpperLegR: [-1.5, 0, -0.12], LowerLegL: [1.5, 0, 0], LowerLegR: [1.5, 0, 0], FootL: [0, 0, 0], FootR: [0, 0, 0] }; }
  function poseCrouch(t) { const b = sin(t * 2) * 0.01; return { _y: -0.5, Hips: [0.35, 0, 0], Spine: [0.35, 0, 0], Chest: [0.2, 0, 0], Head: [-0.4 + b, 0, 0], UpperArmL: [-0.6, 0, 0.2], UpperArmR: [-0.6, 0, -0.2], LowerArmL: [-0.9, 0, 0], LowerArmR: [-0.9, 0, 0], UpperLegL: [-1.25, 0, 0.14], UpperLegR: [-1.25, 0, -0.14], LowerLegL: [1.9, 0, 0], LowerLegR: [1.9, 0, 0], FootL: [-0.55, 0, 0], FootR: [-0.55, 0, 0] }; }
  function poseSwim(t) { const s = sin(t * 5); return { _y: -0.6, Hips: [1.2, 0, 0], Spine: [0.1, 0, 0], Chest: [0, s * 0.2, 0], Head: [-1.0, 0, 0], UpperArmL: [-2.8 + s * 0.8, 0, 0.3], UpperArmR: [-2.8 - s * 0.8, 0, -0.3], LowerArmL: [-0.3, 0, 0], LowerArmR: [-0.3, 0, 0], UpperLegL: [-s * 0.5, 0, 0.1], UpperLegR: [s * 0.5, 0, -0.1], LowerLegL: [0.3 + s * 0.2, 0, 0], LowerLegR: [0.3 - s * 0.2, 0, 0] }; }
  function poseDead() { return { _y: -1.1, Hips: [-1.45, 0, 0], Spine: [0.1, 0, 0.1], Head: [0.2, 0.3, 0], UpperArmL: [-0.3, 0, 1.2], UpperArmR: [0.4, 0, -1.3], LowerArmL: [-0.4, 0, 0], LowerArmR: [-0.2, 0, 0], UpperLegL: [0.1, 0, 0.2], UpperLegR: [-0.1, 0, -0.35], LowerLegL: [0.2, 0, 0], LowerLegR: [0.5, 0, 0] }; }

  // Gestos / emotes: cada uno es (t) → pose parcial. Se mezclan sobre la locomoción con peso (los huesos no listados siguen a la capa base).
  const EMOTES = {
    wave:   { loop: true,  fn: t => ({ UpperArmR: [-2.7, 0, -0.45 + sin(t * 9) * 0.0], LowerArmR: [-0.6 + sin(t * 9) * 0.5, 0, 0], HandR: [0, 0, sin(t * 9) * 0.3], Head: [0, 0.15, 0.06], Chest: [0, -0.1, 0], _face: 'happy' }) },
    cheer:  { loop: true,  fn: t => ({ _y: Math.abs(sin(t * 6)) * 0.12, UpperArmL: [-2.9, 0, 0.35 + sin(t * 6) * 0.1], UpperArmR: [-2.9, 0, -0.35 - sin(t * 6) * 0.1], LowerArmL: [-0.3, 0, 0], LowerArmR: [-0.3, 0, 0], Head: [-0.25, 0, 0], Chest: [-0.1, 0, 0], UpperLegL: [-0.1 * sin(t * 6), 0, 0.1], UpperLegR: [0.1 * sin(t * 6), 0, -0.1], _face: 'happy' }) },
    point:  { loop: true,  fn: t => ({ UpperArmR: [-1.57, -0.15, -0.05], LowerArmR: [0, 0, 0], HandR: [0, 0, 0], Chest: [0, -0.2, 0], Head: [0, 0.2, 0] }) },
    clap:   { loop: true,  fn: t => { const k = (sin(t * 12) + 1) * 0.5; return { UpperArmL: [-1.2, 0.55 - k * 0.2, 0.15], UpperArmR: [-1.2, -0.55 + k * 0.2, -0.15], LowerArmL: [-1.2, 0.3, 0], LowerArmR: [-1.2, -0.3, 0], _face: 'happy' }; } },
    dance:  { loop: true,  fn: t => { const b = sin(t * 8), s = sin(t * 4); return { _y: Math.abs(b) * 0.1 - 0.05, Hips: [0, s * 0.45, b * 0.1], Spine: [0.05, -s * 0.3, -b * 0.08], Chest: [0, -s * 0.3, 0], Head: [b * 0.06, s * 0.3, -b * 0.12], UpperArmL: [-1.9 + b * 0.5, 0, 0.4 + s * 0.4], UpperArmR: [-1.9 - b * 0.5, 0, -0.4 + s * 0.4], LowerArmL: [-0.9, 0, 0], LowerArmR: [-0.9, 0, 0], UpperLegL: [-b * 0.4, 0, 0.18 + s * 0.12], UpperLegR: [b * 0.4, 0, -0.18 + s * 0.12], LowerLegL: [Math.max(0, b) * 0.9, 0, 0], LowerLegR: [Math.max(0, -b) * 0.9, 0, 0], _face: 'happy' }; } },
    attack: { loop: false, dur: 0.45, fn: (t, d) => { const k = clamp(t / d, 0, 1), w = k < 0.35 ? k / 0.35 : 1 - (k - 0.35) / 0.65, hit = k < 0.35 ? -w * 0.9 : w * 1.1; return { Chest: [0, -0.6 * (k < 0.35 ? w : -w * 0.4), 0], Spine: [0.1, -0.3 * (k < 0.35 ? w : -w * 0.4), 0], UpperArmR: [-1.0 - hit * 1.2, -0.3, -0.2], LowerArmR: [-0.5 + (k < 0.35 ? 0 : 0.5 * w), 0, 0], UpperArmL: [-0.5, 0, 0.5], LowerArmL: [-1.0, 0, 0], _face: 'angry' }; } },
    punch:  { loop: false, dur: 0.4, fn: (t, d) => { const k = clamp(t / d, 0, 1), e = k < 0.4 ? k / 0.4 : 1 - (k - 0.4) / 0.6; return { Chest: [0, 0.5 * e, 0], UpperArmR: [-1.57 * e, 0, -0.1], LowerArmR: [-0.3 + 0.3 * e, 0, 0], UpperArmL: [-0.8, 0, 0.3], LowerArmL: [-1.6, 0, 0], _face: 'angry' }; } },
    shrug:  { loop: false, dur: 1.2, fn: (t, d) => { const k = sin(clamp(t / d, 0, 1) * PI); return { ShoulderL: [0, 0, 0.45 * k], ShoulderR: [0, 0, -0.45 * k], UpperArmL: [-0.5 * k, 0, 0.5 * k], UpperArmR: [-0.5 * k, 0, -0.5 * k], LowerArmL: [-1.0 * k, 0, 0], LowerArmR: [-1.0 * k, 0, 0], Head: [0, 0, 0.15 * k], _face: 'smug' }; } },
    salute: { loop: true,  fn: t => ({ UpperArmR: [-1.0, 0.7, -1.5], LowerArmR: [-2.1, 0, 0], HandR: [0, 0, 0], Head: [-0.05, 0, 0] }) },
    sit:    { loop: true,  base: true, fn: t => poseSit() },
    crouch: { loop: true,  base: true, fn: t => poseCrouch(t) },
    sleep:  { loop: true,  base: true, fn: t => Object.assign(poseDead(), { _face: 'sleepy' }) },
    dead:   { loop: true,  base: true, fn: t => Object.assign(poseDead(), { _face: 'dead' }) },
    swim:   { loop: true,  base: true, fn: t => poseSwim(t) },
    tpose:  { loop: true,  base: true, fn: t => ({ UpperArmL: [0, 0, PI / 2], UpperArmR: [0, 0, -PI / 2] }) },
    think:  { loop: true,  fn: t => ({ UpperArmR: [-1.0, 0.5, -0.2], LowerArmR: [-2.2, 0, 0], Head: [0.1, 0.25, 0.1], _face: 'neutral' }) },
    laugh:  { loop: true,  fn: t => ({ Chest: [-0.15 + sin(t * 18) * 0.05, 0, 0], Head: [-0.25 + sin(t * 18) * 0.05, 0, 0], UpperArmL: [-0.5, 0, 0.3], UpperArmR: [-0.5, 0, -0.3], LowerArmL: [-1.4, 0, 0], LowerArmR: [-1.4, 0, 0], _face: 'happy', _talk: 1 }) },
    // ── Animaciones nuevas (el .glb solo trae T-pose): corporales + faciales ──
    nod:    { loop: true,  fn: t => ({ Head: [0.32 * sin(t * 8) - 0.04, 0, 0], Neck: [0.1 * sin(t * 8), 0, 0], Chest: [0.03 * sin(t * 8), 0, 0], _face: 'happy' }) },
    no:     { loop: true,  fn: t => ({ Head: [0, 0.55 * sin(t * 9), 0], Neck: [0, 0.2 * sin(t * 9), 0], Chest: [0, 0.06 * sin(t * 9), 0], _face: 'neutral' }) },
    bow:    { loop: false, dur: 1.7, fn: (t, d) => { const k = sin(clamp(t / d, 0, 1) * PI), e = Math.min(1, k * 1.6); return { Spine: [0.55 * e, 0, 0], Chest: [0.45 * e, 0, 0], Neck: [0.1 * e, 0, 0], Head: [0.2 * e, 0, 0], UpperArmL: [0.25 * e, 0, 0.1 * e], UpperArmR: [0.25 * e, 0, -0.1 * e], UpperLegL: [-0.1 * e, 0, 0], UpperLegR: [-0.1 * e, 0, 0], _face: 'happy' }; } },
    facepalm: { loop: true, fn: t => ({ UpperArmR: [-1.75, 0.25, 0.1], LowerArmR: [-1.95, 0, 0], HandR: [0, 0, 0], Head: [0.38 + sin(t * 2) * 0.02, 0.05, 0], Chest: [0.1, 0, 0], _face: 'sad' }) },
    flex:   { loop: true,  fn: t => { const p = 0.5 + 0.5 * sin(t * 4); return { UpperArmL: [0, 0, -(1.35 + 0.2 * p)], UpperArmR: [0, 0, 1.35 + 0.2 * p], LowerArmL: [0, 0, -(1.6 + 0.4 * p)], LowerArmR: [0, 0, 1.6 + 0.4 * p], Chest: [-0.12, 0, 0], Head: [-0.12, 0, 0], UpperLegL: [0, 0, -0.12], UpperLegR: [0, 0, 0.12], _face: 'smug' }; } },
    stretch: { loop: true, fn: t => { const s = sin(t * 1.6); return { UpperArmL: [-3.0, 0, -0.25 - 0.1 * s], UpperArmR: [-3.0, 0, 0.25 + 0.1 * s], Chest: [-0.22, 0, 0.1 * s], Spine: [-0.1, 0, 0.06 * s], Head: [-0.35, 0, 0], _face: 'yawn' }; } },
    yawn:   { loop: false, dur: 2.6, fn: (t, d) => { const k = sin(clamp(t / d, 0, 1) * PI), e = Math.min(1, k * 2); return { Head: [-0.35 * e, 0, 0], Chest: [-0.1 * e, 0, 0], UpperArmR: [-1.9 * e, 0, 0], LowerArmR: [-2.0 * e, 0, 0], _face: 'yawn' }; } },
    kick:   { loop: false, dur: 0.7, fn: (t, d) => { const k = clamp(t / d, 0, 1), e = Math.sin(Math.min(1, k * 1.15) * PI); return { Spine: [-0.18 * e, 0, 0], UpperLegR: [-1.55 * e, 0, 0], LowerLegR: [(0.9 - 0.9 * e) * e + 0.15 * e, 0, 0], FootR: [0.3 * e, 0, 0], UpperArmL: [-0.7 * e, 0, -0.35 * e], UpperArmR: [0.5 * e, 0, 0.3 * e], _face: 'angry' }; } },
    spin:   { loop: false, dur: 0.75, fn: (t, d) => { const k = clamp(t / d, 0, 1), e = k * k * (3 - 2 * k); return { _y: Math.sin(k * PI) * 0.3, Hips: [0, PI * 2 * e, 0], UpperArmL: [0, 0, -1.2 * Math.sin(k * PI)], UpperArmR: [0, 0, 1.2 * Math.sin(k * PI)], _face: 'happy' }; } },
    jumpingjacks: { loop: true, fn: t => { const k = 0.5 + 0.5 * sin(t * 10); return { _y: k * 0.14, UpperArmL: [0, 0, -(0.15 + 2.9 * k)], UpperArmR: [0, 0, 0.15 + 2.9 * k], UpperLegL: [0, 0, -(0.04 + 0.4 * k)], UpperLegR: [0, 0, 0.04 + 0.4 * k], LowerLegL: [0.1 * (1 - k), 0, 0], LowerLegR: [0.1 * (1 - k), 0, 0], _face: 'happy' }; } },
    robot:  { loop: true,  fn: t => { const st = Math.floor(t * 4), a = st % 2, b = (st >> 1) % 2; return { Head: [0, (b ? 0.5 : -0.5), 0], Chest: [0, (b ? -0.2 : 0.2), 0], UpperArmR: [-1.57 * a, 0, 0.15], LowerArmR: [-1.57 * (1 - a), 0, 0], UpperArmL: [-1.57 * (1 - a), 0, -0.15], LowerArmL: [-1.57 * a, 0, 0], UpperLegL: [0, 0, -0.1], UpperLegR: [0, 0, 0.1], _face: 'neutral' }; } },
    floss:  { loop: true,  fn: t => { const s = sin(t * 9); return { _y: -0.06 + Math.abs(s) * 0.03, Hips: [0, 0, -s * 0.22], Spine: [0.08, 0, s * 0.1], UpperArmL: [-0.5, 0, 0.1 + 0.95 * s], UpperArmR: [-0.5, 0, 0.95 * s - 0.1], LowerArmL: [-0.5, 0, 0], LowerArmR: [-0.5, 0, 0], UpperLegL: [-0.2, 0, 0], UpperLegR: [-0.2, 0, 0], LowerLegL: [0.4, 0, 0], LowerLegR: [0.4, 0, 0], Head: [0, 0, -s * 0.12], _face: 'smug' }; } },
    cry:    { loop: true,  fn: t => { const q = sin(t * 14) * 0.04; return { UpperArmL: [-2.05, 0.35, 0.0], UpperArmR: [-2.05, -0.35, 0.0], LowerArmL: [-1.9, 0, 0], LowerArmR: [-1.9, 0, 0], Head: [0.32 + q, 0, 0], Chest: [0.12 + q, 0, 0], Spine: [0.08, 0, 0], _face: 'cry' }; } },
    fistpump: { loop: true, fn: t => { const k = Math.max(0, sin(t * 8)); return { _y: k * 0.06, UpperArmR: [-0.4 - 1.5 * k, 0, 0.3], LowerArmR: [-1.5 - 0.3 * k, 0, 0], Chest: [-0.05, 0.15, 0], Head: [-0.12 * k, 0.1, 0], _face: 'happy' }; } },
    lookaround: { loop: true, fn: t => { const s = sin(t * 1.5); return { Head: [0.02, 0.85 * s, 0], Neck: [0, 0.3 * s, 0], Chest: [0, 0.15 * s, 0], _face: 'neutral' }; } },
    backflip: { loop: false, dur: 0.95, fn: (t, d) => { const k = clamp(t / d, 0, 1), e = k * k * (3 - 2 * k), tuck = Math.sin(clamp((k - 0.1) / 0.8, 0, 1) * PI); return { _y: Math.sin(k * PI) * 1.5, Hips: [-PI * 2 * e, 0, 0], UpperLegL: [-1.6 * tuck, 0, 0], UpperLegR: [-1.6 * tuck, 0, 0], LowerLegL: [1.9 * tuck, 0, 0], LowerLegR: [1.9 * tuck, 0, 0], UpperArmL: [-1.3 * tuck, 0, -0.3], UpperArmR: [-1.3 * tuck, 0, 0.3], _face: 'surprised' }; } },
  };

  for (const n of ['nod', 'no', 'bow', 'facepalm', 'flex', 'stretch', 'yawn', 'kick', 'spin', 'jumpingjacks', 'robot', 'floss', 'cry', 'fistpump', 'lookaround', 'backflip']) EMOTES[n].phys = true;


  // ══ ANIMATE REEMPLAZABLE ═══════════════════════════════════════════════════════════════════════════════════
  // La locomoción por defecto (reposo, caminar, correr, saltar, caer) y los gestos son poses procedurales. Con `av.anims` se reemplazan por
  // animaciones del Animador del Studio ({t:'crix', id}) o por clips del .glb importado ({t:'clip', n}), por estado:
  //   idle · walk · run · jump · fall   y cualquier gesto/base por nombre (wave, dance, sit, crouch, swim…).
  // Lo que no tiene animación asignada sigue con la pose procedural. Los clips importados los reproduce CrixRig sobre el esqueleto del modelo.
  const SLOT_REF = { walk: 8, run: 14 };   // u/s a los que la animación va a velocidad normal
  const _lib = { arr: null, n: -1, at: 0, map: null };
  function animLib() {
    const arr = global.CrixAnimLib; if (!arr) return null; const now = Date.now();
    if (_lib.arr !== arr || _lib.n !== arr.length || now - _lib.at > 1000) { _lib.arr = arr; _lib.n = arr.length; _lib.at = now; _lib.map = new Map(arr.map(a => [a.id, a])); }
    return _lib.map;
  }
  function crixAnimDef(id) { const lib = animLib(); return lib ? lib.get(String(id)) || null : null; }
  function refLength(av, ref) {
    if (!ref) return 0;
    if (ref.t === 'crix') { const d = crixAnimDef(ref.id), A = global.CrixAnim; return d && A ? A.animLength(d, animLib()) : 0; }
    if (ref.t === 'clip') return global.CrixRig ? global.CrixRig.clipLength(av, ref.n) : 0;
    return 0;
  }
  // Pose de una animación del editor en el instante t: rotaciones de hueso (radianes, Euler XYZ físico) + canales de posición/tamaño
  function crixPose(av, id, t, loop) {
    const A = global.CrixAnim, lib = animLib(), def = lib && lib.get(String(id)); if (!A || !def) return null;
    const cache = av._ap || (av._ap = {}), ck = id + (loop ? '|l' : '|o'); let p = cache[ck];
    if (!p || p.src !== def) { p = cache[ck] = A.createPlayer(def, { library: lib, loop: !!loop }); p.src = def; for (const x of p.layers) x.loop = !!loop; }
    p.seek(t);
    const acc = A.resolve(p.sampleInto({})), rot = {}, ba = {}; let any = false;
    for (const k in acc) {
      const e = acc[k]; if (e.kind !== 'bone') continue; const b = resolveBone(e.target); if (!b || b === 'Root') continue; const v = A.apply(e, 0);
      if (e.ch === 'rx' || e.ch === 'ry' || e.ch === 'rz') { (rot[b] = rot[b] || [0, 0, 0])[e.ch === 'rx' ? 0 : e.ch === 'ry' ? 1 : 2] = v; any = true; }
      else if (e.ch === 'x' || e.ch === 'y' || e.ch === 'z' || e.ch === 'sx' || e.ch === 'sy' || e.ch === 'sz') { (ba[b] = ba[b] || {})[e.ch] = [e.v, e.w, e.rd, e.add]; any = true; }
    }
    return any ? { rot, ba } : null;
  }
  // ¿Qué animación reemplazada manda ahora? (gesto > base mantenida > estado de movimiento)
  function slotChoose(av, loco, speed, anim, em) {
    const A = av.anims; if (!A) return null;
    if (em && A[em.name]) return { key: em.name, ref: A[em.name], layer: 'emote' };
    if (anim && A[anim.name]) return { key: anim.name, ref: A[anim.name], layer: 'base' };
    let key;
    if (loco === 'jump') key = 'jump'; else if (loco === 'fall') key = 'fall';
    else if (loco === 'move') key = A.run && (speed >= 10 || !A.walk) ? 'run' : (A.walk ? 'walk' : null); else key = 'idle';
    return key && A[key] ? { key, ref: A[key], layer: 'base' } : null;
  }
  function setAnims(av, anims) { av.animOff = anims === false; av.anims = sanitizeAnims(anims); av._ap = {}; av.slotKey = null; av.slotT = 0; }
  // Personaje con huesos: la resolución del id (URL, orientación, animaciones) la pone el juego con CrixAvatar.rigResolver
  function setRig(av, id) {
    if (!global.CrixRig) return;
    if (!id) { global.CrixRig.clear(av); return; }
    const cfg = AVATAR_API.rigResolver ? AVATAR_API.rigResolver(id) : null; if (cfg) global.CrixRig.apply(av, cfg);
  }

  // update(av, dt, ctx): avanza la animación.
  //   ctx.speed    velocidad horizontal en u/s (13.8 = velocidad normal del juego)
  //   ctx.onGround ¿apoyado en el suelo?        ctx.vy  velocidad vertical en unidades por tick de 60 Hz (como gVelY)
  //   ctx.lookX/lookY (opcional) mirada de los ojos −1..1        ctx.snap (opcional) sin suavizado
  const IDENT = new THREE.Quaternion();
  const LEGS = /Leg|Foot|Toes/;
  function blendInto(av, name, q, w) { // mezcla q en el objetivo del hueso con peso w (w=1 reemplaza)
    const T = av.target[name] || (av.target[name] = { q: new THREE.Quaternion(), has: false });
    if (!T.has) { T.q.copy(q); T.has = true; } else T.q.slerp(q, clamp(w, 0, 1));
  }
  function addInto(av, name, q, w) { // compone q ENCIMA de la pose actual del hueso (aditivo)
    const T = av.target[name] || (av.target[name] = { q: new THREE.Quaternion(), has: false });
    const qq = IDENT.clone().slerp(q, clamp(w, 0, 1)); if (!T.has) { T.q.copy(qq); T.has = true; } else T.q.multiply(qq);
  }
  // Las poses ORIGINALES se escribieron suponiendo que +Z en un hueso L es "hacia afuera" (ver poseFall: "brazos abiertos"), pero físicamente es hacia
  // adentro: por eso el reposo apretaba los brazos contra el torso y el salto los cruzaba. Se invierte Z de los huesos laterales al aplicarlas.
  // Las animaciones nuevas (marcadas phys) ya están escritas con Z físico (L: negativo = afuera, R: positivo = afuera).
  const LATERAL = /^(Shoulder|UpperArm|LowerArm|Hand|UpperLeg|LowerLeg|Foot|Toes)[LR]$/;
  const flipQ = (n, a) => eulerQ(LATERAL.test(n) ? [a[0], a[1], -(a[2] || 0)] : a);
  const eulerQ = (a) => { E.set(a[0] || 0, a[1] || 0, a[2] || 0, 'XYZ'); return new THREE.Quaternion().setFromEuler(E); };

  function update(av, dt, ctx) {
    dt = clamp(dt, 0, 0.1); const S = av.state; S.t += dt; ctx = ctx || {};
    const speed = Math.max(0, num(ctx.speed)), onGround = ctx.onGround !== false, vy = num(ctx.vy);
    if (onGround && !S.lastGround && S.lastVy < -0.12) S.landT = 1;           // aterrizaje
    S.landT = Math.max(0, S.landT - dt * 4.2); S.lastGround = onGround; S.lastVy = vy;
    let loco = 'idle';
    if (av.animOff) loco = 'idle'; else if (!onGround) loco = vy > 0.02 ? 'jump' : 'fall'; else if (speed > 0.6) loco = 'move';
    S.loco = loco; S.speed = speed;
    const run = clamp((speed - 6) / 12, 0, 1.5);                              // 0 = caminar, ~0.65 = velocidad normal, 1+ = sprint
    if (loco === 'move') S.phase += dt * clamp(6 + speed * 0.75, 8, 24) * (ctx.reverse ? -1 : 1);

    // — pose base —
    const anim = av.layers.anim, animDef = anim && EMOTES[anim.name], held = !!(animDef && animDef.base);
    // — Animate reemplazable: animación del editor / importada para este estado (ver ANIMATE REEMPLAZABLE) —
    const slot = av.anims ? slotChoose(av, loco, speed, anim, av.layers.emote) : null;
    let slotBA = null, slotRot = null;
    if (slot) {
      const rate = slot.layer === 'base' && SLOT_REF[slot.key] ? clamp(speed / SLOT_REF[slot.key], 0.4, 2.2) : 1;
      if (av.slotKey !== slot.key) { av.slotKey = slot.key; av.slotT = slot.layer === 'emote' ? (S.t - av.layers.emote.t0) : 0; }
      av.slotT += dt * rate * ((anim && slot.layer === 'base' && anim.speed) || 1);
      if (slot.ref.t === 'crix' && slot.layer === 'base') { const sp = crixPose(av, slot.ref.id, av.slotT, slot.key !== 'jump' && slot.key !== 'sit'); if (sp) { slotRot = sp.rot; slotBA = sp.ba; } }
    } else { av.slotKey = null; av.slotT = 0; }
    let base;
    if (slotRot) base = slotRot;
    else if (held) base = animDef.fn((S.t - anim.t0) * (anim.speed || 1), anim.dur || 1);
    else if (loco === 'jump') base = poseJump(vy); else if (loco === 'fall') base = poseFall(S.t);
    else if (loco === 'move') base = poseLocomotion(S.phase, run, ctx); else base = poseIdle(av.animOff ? 0 : S.t, ctx);
    av.target = {};
    for (const n of BONE_NAMES) if (base[n]) blendInto(av, n, slotRot || (held && animDef.phys) ? eulerQ(base[n]) : flipQ(n, base[n]), 1);
    let y = base._y || 0;
    if (S.landT > 0.01 && !held && loco !== 'fall' && loco !== 'jump') {      // amortiguación al aterrizar
      const lp = poseLand(S.landT * S.landT), m = clamp(1 - speed * 0.04, 0.4, 1), w = clamp(S.landT * 1.4, 0, 1) * m;
      for (const n of BONE_NAMES) if (lp[n]) blendInto(av, n, flipQ(n, lp[n]), w);
      y += (lp._y || 0) * m;
    }

    // — gestos: capa superior con fundido de entrada/salida —
    let faceHint = null, talk = 0; const em = av.layers.emote;
    if (em) {
      const def = EMOTES[em.name], el = S.t - em.t0, dur = em.dur || def.dur || 1.4;
      if (!def.loop && el > dur) av.layers.emote = null;
      else {
        const w = clamp(el / 0.18, 0, 1) * (def.loop ? 1 : clamp((dur - el) / 0.2, 0, 1));
        const ovr = av.anims && av.anims[em.name] && av.anims[em.name].t === 'crix' ? crixPose(av, av.anims[em.name].id, el * (em.speed || 1), def.loop) : null;
        const pp = ovr ? ovr.rot : def.fn(el * (em.speed || 1), dur), phys = ovr ? true : def.phys;
        const moving = loco === 'move';
        for (const n of Object.keys(pp)) { if (!BONE_SET.has(n)) continue; if (moving && (LEGS.test(n) || n === 'Hips')) continue; blendInto(av, n, phys ? eulerQ(pp[n]) : flipQ(n, pp[n]), w); }
        if (pp._y && !moving) y += pp._y * w;
        if (pp._face) faceHint = pp._face; if (pp._talk) talk = pp._talk;
      }
    }

    // — overrides de script: cada hueso puede reemplazar (set) o sumarse (add) a lo anterior, con peso y transición —
    for (const name of Object.keys(av.layers.over)) {
      const o = av.layers.over[name]; if (!o || !o.rot) continue;
      if (o.dur > 0 && o.k < 1) o.k = clamp(o.k + dt / o.dur, 0, 1);
      const k = o.dur > 0 ? o.k : 1, e = k * k * (3 - 2 * k);
      const rr = [smooth(o.fromRot[0], o.rot[0], e), smooth(o.fromRot[1], o.rot[1], e), smooth(o.fromRot[2], o.rot[2], e)];
      if (o.mode === 'add') addInto(av, name, eulerQ(rr), o.w); else blendInto(av, name, eulerQ(rr), o.w);
    }

    // — pistas de animación por hueso (CrixAnim kind:'bone'): cada canal se mezcla sobre lo que haya debajo (pose base, gestos, overrides) —
    let ba = av.boneAnim;
    if (slotBA) { const m = {}; for (const k of Object.keys(slotBA)) m[k] = slotBA[k]; if (ba) for (const k of Object.keys(ba)) m[k] = Object.assign({}, m[k] || {}, ba[k]); ba = m; }
    if (ba) for (const name of Object.keys(ba)) {
      if (!BONE_SET.has(name)) continue; const o = ba[name];
      if (o.rx || o.ry || o.rz) {
        const T = av.target[name] || (av.target[name] = { q: new THREE.Quaternion(), has: false });
        E.setFromQuaternion(T.has ? T.q : IDENT, 'XYZ');
        if (o.rx) E.x = faceVal(o, 'rx', E.x); if (o.ry) E.y = faceVal(o, 'ry', E.y); if (o.rz) E.z = faceVal(o, 'rz', E.z);
        T.q.setFromEuler(E); T.has = true;
      }
    }

    // — aplicar a los huesos (suavizado exponencial → transiciones fluidas entre cualquier par de poses) —
    const lerpK = 1 - Math.exp(-dt * (ctx.snap ? 200 : 18));
    for (const n of BONE_NAMES) {
      const b = av.bones[n], P = av.pose[n], T = av.target[n], o = av.layers.over[n], rp = b.userData.rest.p;
      P.q.slerp(T && T.has ? T.q : IDENT, lerpK);
      b.quaternion.copy(b.userData.rest.q).multiply(P.q);
      const an = ba && ba[n], op0 = o && o.pos ? o.pos : [0, 0, 0], os0 = o && o.scl ? o.scl : [1, 1, 1];
      if (an && (an.x || an.y || an.z)) b.position.set(rp.x + faceVal(an, 'x', op0[0]), rp.y + faceVal(an, 'y', op0[1]), rp.z + faceVal(an, 'z', op0[2]));
      else if (o && o.pos) b.position.set(rp.x + o.pos[0], rp.y + o.pos[1], rp.z + o.pos[2]); else if (b.position.x !== rp.x || b.position.y !== rp.y || b.position.z !== rp.z) b.position.copy(rp);
      if (an && (an.sx || an.sy || an.sz)) b.scale.set(faceVal(an, 'sx', os0[0]), faceVal(an, 'sy', os0[1]), faceVal(an, 'sz', os0[2]));
      else if (o && o.scl) b.scale.set(o.scl[0], o.scl[1], o.scl[2]); else if (b.scale.x !== 1 || b.scale.y !== 1 || b.scale.z !== 1) b.scale.set(1, 1, 1);
    }
    S._y = S._y === undefined ? y : S._y + (y - S._y) * (1 - Math.exp(-dt * 14));
    av.bones.Hips.position.y += S._y;
    updateFace(av, dt, faceHint, talk, ctx);
    if (av.rig && global.CrixRig) global.CrixRig.sync(av, dt);
    if (av.ext) av.ext(av, dt);   // personaje con su propio esqueleto (crix-model3d.js)
  }

  function updateFace(av, dt, hint, talk, ctx) {
    if (!av.face) return; if (av.face.kind === 'model') return updateFaceModel(av, dt, hint, talk, ctx);
    const S = av.state, f = av.face, cur = f.cur; S.faceT += dt;
    let name = av.layers.face || hint || (av.layers.anim && EMOTES[av.layers.anim.name] && EMOTES[av.layers.anim.name].fn(0, 1)._face) || (S.loco === 'fall' ? 'scared' : S.face);
    const fa = av.faceAnim, fv = (ch, base) => faceVal(fa, ch, base);
    const fe = fa && fa['Expression.emotion']; if (fe && fe[1] > 0.5) { const en = FACES[clamp(Math.round(fe[0]), 0, FACES.length - 1)]; if (en) name = en; }
    if (!FACE_PRESETS[name]) name = 'neutral';
    const pr = FACE_PRESETS[name], k = 1 - Math.exp(-dt * 12);
    let open = pr.open;
    if (talk || av.layers.talk || name === 'talk') { open = 0.15 + Math.abs(sin(S.t * 14)) * 0.35 * Math.max(talk, av.layers.talk ? 1 : 0, name === 'talk' ? 1 : 0); }
    cur.open += (open - cur.open) * k; cur.curve += (pr.curve - cur.curve) * k; cur.width += (pr.width - cur.width) * k;
    cur.browA += (pr.browA - cur.browA) * k; cur.browY += (pr.browY - cur.browY) * k; cur.lid += (pr.lid - cur.lid) * k; cur.blushA += (pr.blushA - cur.blushA) * k;
    const mo = f.mo = { open: fv('Mouth.open', cur.open), curve: fv('Mouth.curve', cur.curve), width: fv('Mouth.w', cur.width) };
    // parpadeo
    S.blinkT -= dt; if (S.blinkT <= 0) { S.blink = 1; S.blinkT = 2 + Math.random() * 4; }
    if (S.blink > 0) S.blink = Math.max(0, S.blink - dt * 7);
    const blinkK = Math.sin(S.blink * Math.PI);
    // mirada (hacia dirección de movimiento si se indica)
    const lx0 = clamp(num(ctx && ctx.lookX), -1, 1), ly0 = clamp(num(ctx && ctx.lookY), -1, 1);
    for (const s of ['L', 'R']) {
      const e = f.eyes[s], sx = s === 'L' ? -1 : 1, P = 'Eye' + s + '.', Q = 'Brow' + s + '.';
      let lx = clamp(fv(P + 'lookX', lx0), -1, 1) * 0.04, ly = clamp(fv(P + 'lookY', ly0), -1, 1) * 0.03; const lid = fv(P + 'cover', cur.lid);
      if (name === 'dizzy') { const ph = S.t * 7 + (s === 'L' ? 0 : 0.9); lx = Math.cos(ph) * 0.04; ly = Math.sin(ph) * 0.04; }
      const closeAmt = clamp(fv(P + 'close', Math.max(blinkK, cur.lid, name === 'wink' && s === 'R' ? 1 : 0, name === 'dead' ? 1 : 0)), 0, 1);
      e.bone.scale.set(1, Math.max(0.08, 1 - closeAmt * 0.92 + Math.max(0, -lid) * 0.25), 1);
      e.pupil.position.x = lx; e.pupil.position.y = ly; e.glint.position.x = 0.025 + lx; e.glint.position.y = 0.03 + ly;
      f.brows[s].position.y = 0.60 + fv(Q + 'y', cur.browY) + (name === 'wink' && s === 'R' ? -0.03 : 0); f.brows[s].rotation.z = Math.PI / 2 + sx * fv(Q + 'angle', cur.browA) * 0.55;   // browA > 0 (enojo): extremo interior hacia abajo
    }
    if (Math.abs(mo.open - (f._lo ?? -1)) > 0.01 || Math.abs(mo.curve - (f._lc ?? -9)) > 0.01 || Math.abs(mo.width - (f._lw ?? -1)) > 0.003) { f._lo = mo.open; f._lc = mo.curve; f._lw = mo.width; updateMouth(av); }
  }

  // ── API de control (la usan scripts, servidor y editor) ─────────────────────────────────────
  function playAnimation(av, name, opts) {
    const n = resolveAnim(name); if (!n) return false; opts = opts || {};
    const def = EMOTES[n], layer = { name: n, t0: av.state.t, speed: num(opts.speed, 1) || 1, dur: def.dur };
    const ovr = av.anims && av.anims[n]; if (ovr && !def.loop) { const L = refLength(av, ovr); if (L > 0) layer.dur = L; }
    if (opts.loop === false && def.loop && !def.base) layer.dur = clamp(num(opts.duration, 2), 0.2, 30);   // gesto cíclico que se corta solo
    if (def.base) av.layers.anim = layer; else av.layers.emote = layer;
    return true;
  }
  function stopAnimation(av, name) {
    if (!name) { av.layers.anim = null; av.layers.emote = null; return; }
    const n = resolveAnim(name); if (av.layers.anim && av.layers.anim.name === n) av.layers.anim = null; if (av.layers.emote && av.layers.emote.name === n) av.layers.emote = null;
  }
  // Rotación en GRADOS. mode 'set' (por defecto: reemplaza la animación en ese hueso) o 'add' (se suma a ella).
  // Acepta { rotation|rot, position|offset, scale, weight, mode, duration, visible, color, reset }.
  function setBone(av, bone, rawProps) {
    const n = resolveBone(bone); if (!n || n === 'Root') return false;
    const props = sanitizeBoneProps(rawProps); if (!props) return false;
    if (props.reset) { resetBone(av, n); if (Object.keys(props).length === 1) return true; }
    const o = av.layers.over[n] || (av.layers.over[n] = { rot: null, pos: null, scl: null, w: 1, mode: 'set', k: 1, dur: 0, fromRot: [0, 0, 0] });
    if (props.rot) { o.fromRot = o.rot ? o.rot.slice() : [0, 0, 0]; o.rot = props.rot.map(v => v * DEG); o.dur = props.duration || 0; o.k = o.dur > 0 ? 0 : 1; }
    if (props.pos) o.pos = props.pos;
    if (props.scale) o.scl = props.scale;
    if (props.weight !== undefined) o.w = props.weight;
    if (props.mode) o.mode = props.mode;
    if (props.visible !== undefined) { av.visuals[n].visible = props.visible; if (n === 'Teeth') av.teethMode = props.visible ? 'on' : 'off'; }
    if (props.color) setBoneColor(av, n, props.color);
    return true;
  }
  function setBoneColor(av, n, color) {
    const c = normalizeHex(color, null); if (!c) return;
    av.visuals[n].traverse(m => { if (m.isMesh && m.userData.tag === 'body') { if (!m.userData.ownMat) { m.material = m.material.clone(); m.userData.ownMat = true; } m.material.color.set(c); } });
  }
  function resetBone(av, n) {
    if (n) { delete av.layers.over[n]; av.visuals[n].visible = true; if (n === 'Teeth') av.teethMode = null; av.visuals[n].traverse(m => { if (m.isMesh && m.userData.ownMat) { m.userData.ownMat = false; } }); return; }
    av.layers.over = {}; av.teethMode = null; for (const b of BONE_NAMES) av.visuals[b].visible = true;
    av.style = null; applyLook(av, av.look); // restablece materiales por hueso
  }
  function setLook(av, look) { applyLook(av, look); if (av.rig && global.CrixRig) global.CrixRig.rehide(av); }
  function setFace(av, name, talk) { if (name === null || name === undefined || name === 'auto') av.layers.face = null; else if (FACES.includes(name)) av.layers.face = name; if (talk !== undefined) av.layers.talk = !!talk; }

  // ── Accesorios pegados a un hueso (espada, sombrero, mochila…) — solo visuales, sin colisión ──
  const ACC_SHAPES = { box: () => new THREE.BoxGeometry(1, 1, 1), sphere: () => new THREE.SphereGeometry(0.5, 14, 10), cylinder: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 14), cone: () => new THREE.ConeGeometry(0.5, 1, 14), capsule: () => capsuleGeo(0.5, 0.0001, 10) };
  function addAccessory(av, id, bone, rawSpec) {
    id = accId(id); const sp = sanitizeAccessory(bone, rawSpec); if (!id || !sp) return false;
    removeAccessory(av, id); if (Object.keys(av.accessories).length >= MAX_ACCESSORIES) return false;
    const mat = lit(av.pbr, 'acc', { color: new THREE.Color(sp.color), transparent: sp.opacity !== undefined && sp.opacity < 1, opacity: sp.opacity !== undefined ? sp.opacity : 1 }, 40);
    if (sp.emissive) mat.emissive = new THREE.Color(sp.emissive);
    const m = new THREE.Mesh(G('acc_' + sp.shape, ACC_SHAPES[sp.shape]), mat); m.castShadow = true; m.receiveShadow = !!av.pbr; m.userData.tag = 'acc';
    m.scale.set(sp.size[0], sp.size[1], sp.size[2]); m.position.set(sp.offset[0], sp.offset[1], sp.offset[2]); m.rotation.set(sp.rotation[0] * DEG, sp.rotation[1] * DEG, sp.rotation[2] * DEG);
    av.visuals[sp.bone].add(m); av.accessories[id] = { mesh: m, bone: sp.bone }; return true;
  }
  function removeAccessory(av, id) { const a = av.accessories[id]; if (!a) return false; a.mesh.parent && a.mesh.parent.remove(a.mesh); a.mesh.material.dispose(); delete av.accessories[id]; return true; }


  // ── Accesorios del perfil (creados por la gente) ─────────────────────────────────────────────────────────────
  // Se llevan puestos con look.equip = [ids]. La definición (formas + modelo .glb opcional) se baja de /api/accessories/:id una sola vez
  // y se guarda en memoria; la ubicación ya viene fijada por quien lo creó. Viven en av.equipped (aparte de av.accessories, que son
  // los de los scripts), por eso las animaciones, los scripts y "reset" no los quitan.
  const ACC_API = ASSET_BASE + '/api/accessories/';
  const AccCache = new Map();   // id → Promise<{ def, model }|null>
  // .glb → THREE.Group normalizado: centrado en el origen y escalado para que su lado mayor mida 1 (después se le aplica `size`).
  function parseGlb(buf) {
    return new Promise((ok, fail) => {
      if (!THREE.GLTFLoader) return fail(new Error('El cargador 3D no está disponible'));
      try {
        new THREE.GLTFLoader().parse(buf, '', gltf => {
          const sc = gltf.scene, junk = [];
          sc.traverse(o => { if (o.isLight || o.isCamera) junk.push(o); });
          junk.forEach(o => o.parent && o.parent.remove(o));
          sc.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(sc), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
          const m = Math.max(size.x, size.y, size.z);
          if (!(m > 0) || !Number.isFinite(m)) return fail(new Error('El modelo está vacío'));
          let tris = 0; sc.traverse(o => { if (o.isMesh && o.geometry) { const g = o.geometry; tris += (g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0)) / 3; } });
          const inner = new THREE.Group(); sc.position.sub(c); inner.add(sc); inner.scale.setScalar(1 / m);
          const outer = new THREE.Group(); outer.add(inner); outer.userData.tris = Math.round(tris);
          ok(outer);
        }, e => fail(e instanceof Error ? e : new Error('No se pudo leer el modelo')));
      } catch (e) { fail(e); }
    });
  }
  function loadAcc(id) {
    if (AccCache.has(id)) return AccCache.get(id);
    const p = fetch(ACC_API + encodeURIComponent(id)).then(r => r.ok ? r.json() : null).then(async j => {
      const def = j && j.accessory && sanitizeAccessoryDef(j.accessory); if (!def) return null;
      let model = null;
      if (def.parts.some(x => x.shape === 'model')) { try { const r = await fetch(ACC_API + encodeURIComponent(id) + '/model'); if (r.ok) model = await parseGlb(await r.arrayBuffer()); } catch (_) {} }
      return { def, model };
    }).catch(() => null);
    AccCache.set(id, p); p.then(v => { if (!v) setTimeout(() => { if (AccCache.get(id) === p) AccCache.delete(id); }, 30000); });
    return p;
  }
  // Calcomanía: cada vértice de la imagen se proyecta sobre la piel, así queda pegada a la forma del cuerpo.
  // Se calcula en la pose de reposo para que no dependa de la animación que esté corriendo.
  function wrapDecals(av) {
    const decals = [];
    for (const e of Object.values(av.equipped || {})) for (const x of e.out) if (x.obj.userData.decal) decals.push(x.obj);
    if (!decals.length) return;
    const saved = BONE_NAMES.map(n => { const b = av.bones[n], s = [b, b.position.clone(), b.quaternion.clone()]; b.position.copy(b.userData.rest.p); b.quaternion.copy(b.userData.rest.q); return s; });
    av.root.updateMatrixWorld(true);
    const body = []; av.root.traverse(o => { if (o.isMesh && o.userData.tag === 'body') body.push(o); });
    const ray = new THREE.Raycaster(), c = new THREE.Vector3(), n = new THREE.Vector3(), from = new THREE.Vector3(), k = av.root.getWorldScale(new THREE.Vector3()).x;
    for (const m of decals) {
      const p = m.geometry.attributes.position;
      n.set(0, 0, 1).transformDirection(m.matrixWorld);
      for (let i = 0; i < p.count; i++) {
        c.set(p.getX(i), p.getY(i), 0).applyMatrix4(m.matrixWorld);
        ray.set(from.copy(c).addScaledVector(n, 1.5 * k), n.clone().negate());
        const hit = ray.intersectObjects(body, false).find(h => h.point.distanceTo(c) < 0.6 * k);
        const v = m.worldToLocal(hit ? hit.point.addScaledVector(n, 0.006 * k) : c.clone());
        p.setXYZ(i, v.x, v.y, v.z);
      }
      p.needsUpdate = true; m.geometry.computeVertexNormals(); m.geometry.computeBoundingSphere();
    }
    for (const [b, pos, q] of saved) { b.position.copy(pos); b.quaternion.copy(q); }
    av.root.updateMatrixWorld(true);
  }
  // Punto de la superficie del cuerpo, en coordenadas del hueso elegido: se lanza un rayo desde adelante (dir 1) o atrás (dir -1).
  function surfacePoint(av, bone, y, dir) {
    const v = av.visuals[bone]; if (!v) return null;
    av.root.updateMatrixWorld(true);
    const from = v.localToWorld(new THREE.Vector3(0, y, 3 * dir)), to = v.localToWorld(new THREE.Vector3(0, y, 0));
    const body = []; av.root.traverse(o => { if (o.isMesh && o.userData.tag === 'body') body.push(o); });
    const hit = new THREE.Raycaster(from, to.sub(from).normalize()).intersectObjects(body, false)[0];
    return hit ? v.worldToLocal(hit.point.clone()) : null;
  }
  function buildAccParts(def, model, av) {
    const out = [], mats = [];
    for (const sp of def.parts) {
      let obj;
      if (sp.shape === 'model') { if (!model) continue; obj = model.clone(true); }
      else if (sp.shape === 'image') {
        const tex = new THREE.TextureLoader().load(sp.img);
        const mat = new THREE.MeshLambertMaterial({ map: tex, transparent: true, alphaTest: 0.05, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });
        const geo = new THREE.PlaneGeometry(1, 1, 20, 20);
        mats.push({ dispose() { geo.dispose(); tex.dispose(); mat.dispose(); } }); obj = new THREE.Mesh(geo, mat); obj.userData.noShadow = true; obj.userData.decal = true;
      }
      else {
        const mat = lit(av && av.pbr, 'acc', { color: new THREE.Color(sp.color), transparent: sp.opacity !== undefined && sp.opacity < 1, opacity: sp.opacity !== undefined ? sp.opacity : 1 }, 40);
        if (sp.emissive) mat.emissive = new THREE.Color(sp.emissive);
        mats.push(mat); obj = new THREE.Mesh(G('acc_' + sp.shape, ACC_SHAPES[sp.shape]), mat); obj.castShadow = true; obj.receiveShadow = !!(av && av.pbr);
      }
      obj.userData.eqacc = true;
      obj.scale.set(sp.size[0], sp.size[1], sp.size[2]); obj.position.set(sp.offset[0], sp.offset[1], sp.offset[2]); obj.rotation.set(sp.rotation[0] * DEG, sp.rotation[1] * DEG, sp.rotation[2] * DEG);
      out.push({ bone: sp.bone, obj });
    }
    return { out, mats, adult: !!def.adult };
  }
  function removeEquipped(av, key) {
    const e = av.equipped && av.equipped[key]; if (!e) return;
    e.out.forEach(x => x.obj.parent && x.obj.parent.remove(x.obj)); e.mats.forEach(m => m.dispose()); delete av.equipped[key];
  }
  let adultScene = false;   // true solo mientras se juega un juego +18
  const showAcc = (av, e) => e.out.forEach(x => { x.obj.visible = !av.hideAccessories && (!e.adult || adultScene || !!av.allowAdult); });
  function setAdultScene(on) { adultScene = !!on; for (const av of LIVE) for (const e of Object.values(av.equipped || {})) showAcc(av, e); }
  function mountEquipped(av, key, built) {
    removeEquipped(av, key); av.equipped = av.equipped || {};
    built.out.forEach(x => av.visuals[x.bone] && av.visuals[x.bone].add(x.obj)); av.equipped[key] = built; showAcc(av, built); wrapDecals(av);
  }
  function syncEquip(av, ids) {
    av.equipped = av.equipped || {};
    const want = new Set(Array.isArray(ids) ? ids : []);
    for (const k of Object.keys(av.equipped)) if (k[0] !== '_' && !want.has(k)) removeEquipped(av, k);
    for (const id of want) {
      if (av.equipped[id] || (av._eqLoading && av._eqLoading[id])) continue;
      (av._eqLoading = av._eqLoading || {})[id] = true;
      loadAcc(id).then(r => {
        delete av._eqLoading[id];
        if (!r || av.disposed || av.equipped[id] || !(av.look.equip || []).includes(id)) return;
        mountEquipped(av, id, buildAccParts(r.def, r.model, av));
      });
    }
  }
  // Vista previa del editor: accesorio sin subir (def + modelo ya leído del archivo) sobre el personaje.
  function setDraftAccessory(av, def, model) { if (!def) { removeEquipped(av, '_draft'); return; } mountEquipped(av, '_draft', buildAccParts(def, model, av)); }
  // Alguien editó o borró un accesorio: se vuelve a bajar y se rearma en todos los avatares que lo llevan puesto.
  function refreshAccessory(id) {
    AccCache.delete(id);
    for (const av of LIVE) if (av.equipped && av.equipped[id]) { removeEquipped(av, id); syncEquip(av, av.look.equip); }
  }

  // ── Estado serializable (para replicar por red y para jugadores que entran tarde) ────────────
  // Estructura: { look?, anim?, emote?, face?, talk?, bones?: {Name: {rot,pos,scale,weight,mode,visible,color}}, acc?: {id: {bone,...spec}} }
  function applyState(av, st) {
    if (!st || typeof st !== 'object') return;
    if (st.look) setLook(av, st.look);
    if (st.hold !== undefined) av.hold = !!st.hold;
    if (st.rig !== undefined) setRig(av, st.rig);
    if (st.anims !== undefined) setAnims(av, st.anims);
    if (st.move !== undefined) { av.move = st.move; av.hold = true; }
    if (st.faceAnim !== undefined) av.faceAnim = st.faceAnim || null;
    if (st.boneAnim !== undefined) av.boneAnim = st.boneAnim || null;
    if (st.reset) { av.faceAnim = null; av.boneAnim = null; stopAnimation(av); av.layers.face = null; av.layers.talk = false; av.hold = false; for (const id of Object.keys(av.accessories)) removeAccessory(av, id); resetBone(av); }
    if (st.stop) stopAnimation(av, st.stop === true ? null : st.stop);
    if (st.anim) playAnimation(av, st.anim.name, st.anim);
    if (st.face !== undefined) setFace(av, st.face, st.talk);
    if (st.bones) for (const k of Object.keys(st.bones)) setBone(av, k, st.bones[k]);
    if (st.acc) for (const id of Object.keys(st.acc)) { const a = st.acc[id]; if (a === null) removeAccessory(av, id); else addAccessory(av, id, a.bone, a); }
  }

  function dispose(av) { if (av.rig && global.CrixRig) global.CrixRig.detach(av); LIVE.delete(av); av.disposed = true; if (av.partMats) { for (const k of Object.keys(av.partMats)) av.partMats[k].dispose(); av.partMats = {}; } if (av.equipped) for (const k of Object.keys(av.equipped)) removeEquipped(av, k); av.root.traverse(o => { if (o.isMesh) { if (o.userData.ownMat || o.userData.tag === 'acc') o.material.dispose(); } }); }

  const AVATAR_API = global.CrixAvatar = Object.assign({}, Shared, { SLOT_KEYS, setAnims, setRig, crixAnimDef, rigResolver: null, ANIMATIONS: Object.keys(EMOTES),
    build: buildAvatar, preload: loadModel, modelState: () => MODEL.state, modelBoneGeometry, onModelReady, attachRigFace, detachRigFace, update, applyLook, setUserColor, setLook, playAnimation, stopAnimation, setBone, resetBone, setFace, addAccessory, removeAccessory, parseGlb, setDraftAccessory, surfacePoint, setAdultScene, refreshAccessory, applyState, dispose, capsuleGeo, roundedBoxGeo });
  global.CrixAvatarShared = Shared;
  loadModel(MODEL_URL);
})(typeof window !== 'undefined' ? window : globalThis);

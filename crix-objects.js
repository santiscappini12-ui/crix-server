'use strict';
// CrixObjects — catálogo de clases y propiedades de objetos de Crix (los nombres visibles están en `es`).
// Todo lo que está acá es DATOS + esquema para el inspector. El comportamiento lo escriben los scripts:
// ningún objeto trae IA, vida ni reglas propias (un Cuerpo es un contenedor de valores; un NPC es un Model).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./crix-joints.js'), require('./crix-names.js'));
  else root.CrixObjects = factory(root.CrixJoints, root.CrixNames);
})(typeof self !== 'undefined' ? self : this, function (CrixJoints, CrixNames) {
  const MATERIALS = ['SmoothPlastic', 'Plastic', 'Brick', 'Wood', 'WoodPlanks', 'Metal', 'DiamondPlate', 'Neon', 'Glass', 'Ice', 'Grass', 'Sand', 'Concrete', 'Rock', 'Marble', 'Cobblestone', 'Fabric'];
  const SHAPES = ['Block', 'Sphere', 'Cylinder', 'Wedge', 'Andamio'];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

  // ── Propiedades de las piezas (pieza) ─────────────────────────────────
  // t: bool | num | int | str | color | enum | strlist | attrs ; group: sección del inspector
  const PART_PROPS = [
    { k: 'type', label: 'Shape', t: 'enum', opts: SHAPES, group: 'Apariencia', rebuild: true, hint: 'Forma de la pieza' },
    { k: 'reflectance', label: 'Reflectance', t: 'num', min: 0, max: 1, step: 0.05, def: 0, group: 'Apariencia', hint: 'Brillo especular (0–1)' },
    { k: 'castShadow', label: 'CastShadow', t: 'bool', def: true, group: 'Apariencia' },
    { k: 'canCollide', label: 'CanCollide', t: 'bool', def: true, group: 'Colisión' },
    { k: 'canTouch', label: 'CanTouch', t: 'bool', def: true, group: 'Colisión', hint: 'Si es false no dispara onTouched' },
    { k: 'canQuery', label: 'CanQuery', t: 'bool', def: true, group: 'Colisión', hint: 'Si es false los raycast la atraviesan' },
    { k: 'collisionGroup', label: 'CollisionGroup', t: 'str', def: 'Default', max: 40, group: 'Colisión', hint: 'Dos piezas del mismo grupo (distinto de Default) no chocan entre sí en cuerdas/resortes' },
    { k: 'density', label: 'Density', t: 'num', min: 0.01, max: 100, step: 0.1, def: 0.7, group: 'Física', hint: 'Masa = volumen × densidad (resortes, cuerdas)' },
    { k: 'friction', label: 'Friction', t: 'num', min: 0, max: 1, step: 0.01, group: 'Física', optional: true },
    { k: 'bounce', label: 'Elasticity', t: 'num', min: 0, max: 1, step: 0.01, group: 'Física', optional: true },
    { k: 'drag', label: 'Drag', t: 'num', min: 0, max: 1, step: 0.001, group: 'Física', optional: true },
    { k: 'gravityScale', label: 'GravityScale', t: 'num', min: -5, max: 5, step: 0.1, group: 'Física', optional: true },
    { k: 'massless', label: 'Massless', t: 'bool', def: false, group: 'Física', hint: 'Guardada para tus scripts (la física actual no la usa)' },
    { k: 'locked', label: 'Locked', t: 'bool', def: false, group: 'Editor', hint: 'No se puede seleccionar con el visor 3D' },
    { k: 'tags', label: 'Tags', t: 'strlist', group: 'Datos', hint: 'Separadas por coma · game.getPartsByTag()' },
    { k: 'attributes', label: 'Attributes', t: 'attrs', group: 'Datos', hint: 'clave=valor por línea · game.getAttribute(id, clave)' },
  ];

  // ── Esquemas de otras clases ────────────────────────────────────────────
  const AXES = ['x', 'y', 'z'];
  const cfFields = (k, label) => ({ k, label, t: 'cf', group: 'Unión', hint: 'Desplazamiento (unidades) y rotación (grados) respecto de la pieza' });
  const jointCommon = [
    { k: 'name', label: 'Name', t: 'str', max: 80, group: 'Datos' },
    { k: 'enabled', label: 'Enabled', t: 'bool', def: true, group: 'Datos' },
    { k: 'part0', label: 'PiezaA', t: 'part', group: 'Unión' },
    { k: 'part1', label: 'PiezaB', t: 'part', group: 'Unión', hint: 'La pieza que sigue a PiezaA' },
  ];
  const drive = (angle) => [
    { k: 'axis', label: 'Axis', t: 'enum', opts: AXES, group: 'Movimiento' },
    { k: 'mode', label: 'ActuatorType', t: 'enum', opts: ['none', 'servo', 'velocity'], group: 'Movimiento', hint: 'none = libre · servo = va a un objetivo · velocity = gira sin parar' },
    angle ? { k: 'targetAngle', label: 'TargetAngle (rad)', t: 'num', step: 0.1, group: 'Movimiento' } : { k: 'targetPosition', label: 'TargetPosition', t: 'num', step: 0.5, group: 'Movimiento' },
    angle ? { k: 'angularVelocity', label: 'AngularVelocity (rad/s)', t: 'num', step: 0.5, group: 'Movimiento' } : { k: 'velocity', label: 'Velocity (u/s)', t: 'num', step: 0.5, group: 'Movimiento' },
    { k: 'maxVelocity', label: 'MaxVelocity', t: 'num', min: 0, step: 0.5, group: 'Movimiento' },
    { k: 'limitsEnabled', label: 'LimitsEnabled', t: 'bool', group: 'Límites' },
    angle ? { k: 'minAngle', label: 'LowerAngle (rad)', t: 'num', step: 0.1, group: 'Límites' } : { k: 'minPosition', label: 'LowerLimit', t: 'num', step: 0.5, group: 'Límites' },
    angle ? { k: 'maxAngle', label: 'UpperAngle (rad)', t: 'num', step: 0.1, group: 'Límites' } : { k: 'maxPosition', label: 'UpperLimit', t: 'num', step: 0.5, group: 'Límites' },
  ];
  const JOINT_PROPS = {
    Soldadura: [...jointCommon, cfFields('c0', 'OffsetA'), cfFields('c1', 'OffsetB')],
    SoldaduraFija: [...jointCommon],
    Articulacion: [...jointCommon, cfFields('c0', 'OffsetA'), cfFields('c1', 'OffsetB'), cfFields('transform', 'Transform'), ...drive(true)],
    Bisagra: [...jointCommon, cfFields('c0', 'Attachment0'), cfFields('c1', 'Attachment1'), ...drive(true), { k: 'damping', label: 'Damping (libre)', t: 'num', min: 0, step: 0.1, group: 'Movimiento' }],
    Deslizador: [...jointCommon, cfFields('c0', 'Attachment0'), cfFields('c1', 'Attachment1'), ...drive(false)],
    Rotula: [...jointCommon, cfFields('c0', 'Attachment0'), cfFields('c1', 'Attachment1')],
    Varilla: [...jointCommon, cfFields('c0', 'Attachment0'), cfFields('c1', 'Attachment1'), { k: 'length', label: 'Length', t: 'num', min: 0.01, step: 0.5, group: 'Movimiento' }],
    Cuerda: [...jointCommon, cfFields('c0', 'Attachment0'), cfFields('c1', 'Attachment1'), { k: 'length', label: 'Length', t: 'num', min: 0.01, step: 0.5, group: 'Movimiento' }],
    Resorte: [...jointCommon, cfFields('c0', 'Attachment0'), cfFields('c1', 'Attachment1'), { k: 'freeLength', label: 'FreeLength', t: 'num', min: 0, step: 0.5, group: 'Movimiento' }, { k: 'stiffness', label: 'Stiffness', t: 'num', min: 0, step: 5, group: 'Movimiento' }, { k: 'damping', label: 'Damping', t: 'num', min: 0, step: 0.5, group: 'Movimiento' }, { k: 'maxForce', label: 'MaxForce', t: 'num', min: 0, step: 100, group: 'Movimiento' }],
  };

  const nameProp = { k: 'name', label: 'Name', t: 'str', max: 80, group: 'Datos' };
  const lightProps = (spot) => [nameProp, { k: 'enabled', label: 'Enabled', t: 'bool', def: true, group: 'Luz' }, { k: 'color', label: 'Color', t: 'color', def: '#ffffff', group: 'Luz' }, { k: 'brightness', label: 'Brightness', t: 'num', min: 0, max: 20, step: 0.1, def: 1, group: 'Luz' }, { k: 'range', label: 'Range (unidades)', t: 'num', min: 1, max: 200, step: 1, def: 16, group: 'Luz' }].concat(spot ? [{ k: 'angle', label: 'Angle (°)', t: 'num', min: 5, max: 120, step: 5, def: 45, group: 'Luz' }] : []);
  const emitterProps = [nameProp, { k: 'enabled', label: 'Enabled', t: 'bool', def: true, group: 'Emisor' }, { k: 'rate', label: 'Rate (por s)', t: 'num', min: 0, max: 100, step: 1, def: 20, group: 'Emisor' }, { k: 'lifetime', label: 'Lifetime (s)', t: 'num', min: 0.1, max: 10, step: 0.1, def: 1.5, group: 'Emisor' }, { k: 'speed', label: 'Speed', t: 'num', min: 0, max: 50, step: 0.5, def: 4, group: 'Emisor' }, { k: 'spread', label: 'SpreadAngle (°)', t: 'num', min: 0, max: 180, step: 5, def: 25, group: 'Emisor' }, { k: 'size', label: 'Size', t: 'num', min: 0.05, max: 10, step: 0.05, def: 0.5, group: 'Emisor' }, { k: 'color', label: 'Color', t: 'color', def: '#ffaa33', group: 'Emisor' }, { k: 'color2', label: 'Color final', t: 'color', def: '#ff3300', group: 'Emisor' }, { k: 'acceleration', label: 'Acceleration Y', t: 'num', min: -50, max: 50, step: 0.5, def: 2, group: 'Emisor' }];

  const INSTANCE_PROPS = {
    Folder: [nameProp],
    Model: [nameProp, { k: 'primaryPart', label: 'PrimaryPart', t: 'part', group: 'Model', hint: 'Pieza de referencia del modelo' }, { k: 'showAccessories', label: 'Accesorios de cada jugador', t: 'bool', def: true, group: 'StarterCharacter', hint: 'Si es StarterCharacter: cada jugador lleva puestos sus accesorios sobre este personaje' }, { k: 'facing', label: 'Giro (°)', t: 'num', min: -180, max: 360, step: 90, def: 0, group: 'StarterCharacter', hint: 'Si el personaje camina de costado o de espaldas' }, ...['animIdle', 'animWalk', 'animRun', 'animJump', 'animFall'].map(k => ({ k, t: 'str', max: 80, hidden: true }))],
    Cuerpo: [nameProp, { k: 'displayName', label: 'DisplayName', t: 'str', max: 40, group: 'Cuerpo' }, { k: 'health', label: 'Health', t: 'num', min: 0, step: 1, def: 100, group: 'Cuerpo' }, { k: 'maxHealth', label: 'MaxHealth', t: 'num', min: 0, step: 1, def: 100, group: 'Cuerpo' }, { k: 'walkSpeed', label: 'WalkSpeed', t: 'num', min: 0, step: 1, def: 16, group: 'Cuerpo' }, { k: 'jumpPower', label: 'JumpPower', t: 'num', min: 0, step: 1, def: 50, group: 'Cuerpo' }, { k: 'hipHeight', label: 'HipHeight', t: 'num', min: 0, step: 0.1, def: 2, group: 'Cuerpo' }],
    Attachment: [nameProp, { k: 'x', label: 'Position X', t: 'num', step: 0.25, def: 0, group: 'Attachment' }, { k: 'y', label: 'Position Y', t: 'num', step: 0.25, def: 0, group: 'Attachment' }, { k: 'z', label: 'Position Z', t: 'num', step: 0.25, def: 0, group: 'Attachment' }],
    PointLight: lightProps(false),
    SpotLight: lightProps(true),
    SurfaceLight: lightProps(true),
    ParticleEmitter: emitterProps,
    Fire: emitterProps,
    Smoke: emitterProps,
    Sparkles: emitterProps,
  };
  const EMITTER_PRESETS = {
    ParticleEmitter: {},
    Fire: { rate: 40, lifetime: 0.9, speed: 2.5, spread: 20, size: 0.6, color: '#ffcc33', color2: '#ff3300', acceleration: 4 },
    Smoke: { rate: 12, lifetime: 3, speed: 2, spread: 25, size: 1.2, color: '#999999', color2: '#333333', acceleration: 1 },
    Sparkles: { rate: 25, lifetime: 1.2, speed: 5, spread: 180, size: 0.2, color: '#ffee88', color2: '#ffffff', acceleration: -4 },
  };

  // Catálogo para el menú «Objetos». `needs`: 'part' = requiere una pieza seleccionada como padre/PiezaA.
  const CATALOG = [
    { cat: 'Organización', items: [{ cls: 'Model', icon: '🗂', es: 'Model (agrupa; no suelda)' }, { cls: 'Folder', icon: '📁', es: 'Folder (organiza piezas y models)' }, { cls: 'Cuerpo', icon: '🧍', es: 'Cuerpo (datos)', needs: 'model' }, { cls: 'Attachment', icon: '📍', es: 'Attachment', needs: 'part' }] },
    { cat: 'Uniones', items: [{ cls: 'Soldadura', icon: '🔗', es: 'Soldadura (con desfase)', needs: 'part' }, { cls: 'SoldaduraFija', icon: '🧷', es: 'SoldaduraFija', needs: 'part' }, { cls: 'Articulacion', icon: '⚙', es: 'Articulacion (articulación animable)', needs: 'part' }, { cls: 'Bisagra', icon: '🚪', es: 'Bisagra (eje de giro)', needs: 'part' }, { cls: 'Rotula', icon: '⚽', es: 'Rotula (rótula)', needs: 'part' }, { cls: 'Deslizador', icon: '↔', es: 'Deslizador (riel)', needs: 'part' }, { cls: 'Varilla', icon: '📏', es: 'Varilla (distancia fija)', needs: 'part' }, { cls: 'Cuerda', icon: '🪢', es: 'Cuerda (distancia máxima)', needs: 'part' }, { cls: 'Resorte', icon: '🌀', es: 'Resorte (elástico)', needs: 'part' }] },
    { cat: 'Luces', items: [{ cls: 'PointLight', icon: '💡', es: 'PointLight', needs: 'part' }, { cls: 'SpotLight', icon: '🔦', es: 'SpotLight', needs: 'part' }, { cls: 'SurfaceLight', icon: '🖥', es: 'SurfaceLight', needs: 'part' }] },
    { cat: 'Efectos', items: [{ cls: 'ParticleEmitter', icon: '✨', es: 'ParticleEmitter', needs: 'part' }, { cls: 'Fire', icon: '🔥', es: 'Fire', needs: 'part' }, { cls: 'Smoke', icon: '💨', es: 'Smoke', needs: 'part' }, { cls: 'Sparkles', icon: '🎇', es: 'Sparkles', needs: 'part' }] },
  ];
  const ICONS = { Model: '🗂', Folder: '📁', Cuerpo: '🧍', Attachment: '📍', Soldadura: '🔗', SoldaduraFija: '🧷', Articulacion: '⚙', Bisagra: '🚪', Rotula: '⚽', Deslizador: '↔', Varilla: '📏', Cuerda: '🪢', Resorte: '🌀', PointLight: '💡', SpotLight: '🔦', SurfaceLight: '🖥', ParticleEmitter: '✨', Fire: '🔥', Smoke: '💨', Sparkles: '🎇' };
  const isJoint = cls => CrixJoints.CLASSES.includes(cls);

  function instanceDefaults(cls) {
    const out = {};
    for (const p of INSTANCE_PROPS[cls] || []) if (p.def !== undefined) out[p.k] = p.def;
    Object.assign(out, EMITTER_PRESETS[cls] || {});
    if (cls === 'Cuerpo') out.displayName = '';
    return out;
  }
  // Valida una instancia no-unión: { id, class, name, parent, props }.
  function sanitizeInstance(src, fallbackId) {
    const s = src && typeof src === 'object' ? src : {};
    const cls0 = CrixNames ? CrixNames.canonClass(s.class) : s.class, cls = INSTANCE_PROPS[cls0] ? cls0 : 'Folder';
    const props = { ...instanceDefaults(cls) };
    const given = s.props && typeof s.props === 'object' ? s.props : {};
    for (const p of INSTANCE_PROPS[cls]) {
      if (p.k === 'name' || given[p.k] === undefined) continue;
      const v = given[p.k];
      if (p.t === 'num') props[p.k] = clamp(num(v, p.def || 0), p.min === undefined ? -1e6 : p.min, p.max === undefined ? 1e6 : p.max);
      else if (p.t === 'bool') props[p.k] = v !== false;
      else if (p.t === 'color') props[p.k] = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(v)) ? String(v) : (p.def || '#ffffff');
      else props[p.k] = String(v).slice(0, p.max || 120);
    }
    return { id: String(s.id || fallbackId || 'i' + Math.random().toString(36).slice(2, 9)).slice(0, 120), class: cls, name: String(s.name || cls).slice(0, 80), parent: String(s.parent || '').slice(0, 120), props };
  }

  // ── NPC = el MISMO cuerpo que el jugador, como Model + piezas + Articulacion (sin ningún comportamiento) ──
  // Esqueleto de 25 huesos de crix-avatar.js (mismas posiciones, escala BASE_SCALE y jerarquía). Las 16 piezas del cuerpo usan la malla
  // REAL del avatar (propiedad avatarMesh = nombre del hueso; el cliente la toma de crix-avatar.glb). Ojos y boca son piezas simples y
  // los huesos sin malla (Neck, Jaw, ShoulderL/R, ToesL/R) son piezas invisibles. Todas las piezas se centran en su articulación, así
  // c1 = 0 y c0 = posición local del hueso. Devuelve { parts, joints, instances, rootId, modelId }. y = centro de la RaizCuerpo.
  const RIG_SCALE = 0.83, RIG_ROOT_Y = 1.525, RIG_CLAY = '#dcdad6';
  const RIG_HEAD = { c: [0, 0.515, 0.047], R: 0.614 };
  const rigHeadPoint = (yaw, pitch) => [RIG_HEAD.c[0] + RIG_HEAD.R * Math.sin(yaw) * Math.cos(pitch), RIG_HEAD.c[1] + RIG_HEAD.R * Math.sin(pitch), RIG_HEAD.c[2] + RIG_HEAD.R * Math.cos(yaw) * Math.cos(pitch)];
  // [hueso, padre, posición local (unidades del rig), forma, tamaño aprox. (unidades), eje del Articulacion, visible]
  const RIG_BONES = [
    ['Hips', 'Root', [0, 1.27, 0], 'Block', [0.9, 0.5, 0.7], 'y', 1], ['Spine', 'Hips', [0, 0.32, 0], 'Block', [0.8, 0.5, 0.6], 'y', 1],
    ['Chest', 'Spine', [0, 0.405, 0], 'Block', [0.9, 0.7, 0.65], 'y', 1], ['Neck', 'Chest', [0, 0.548, 0], 'Block', [0.2, 0.2, 0.2], 'y', 0],
    ['Head', 'Neck', [0, 0, 0], 'Block', [1.0, 1.0, 1.0], 'y', 1], ['Jaw', 'Head', [0, 0.18, 0.46], 'Block', [0.2, 0.1, 0.2], 'x', 0],
    ['Teeth', 'Head', rigHeadPoint(0, -0.38), 'Block', [0.25, 0.04, 0.04], 'x', 0],
    ['EyeL', 'Head', rigHeadPoint(-0.58, 0.42), 'Sphere', [0.13, 0.13, 0.13], 'y', 0], ['EyeR', 'Head', rigHeadPoint(0.58, 0.42), 'Sphere', [0.13, 0.13, 0.13], 'y', 0],
  ];
  for (const [L, sg] of [['L', -1], ['R', 1]]) RIG_BONES.push(
    ['Shoulder' + L, 'Chest', [sg * 0.31, 0.294, 0], 'Block', [0.2, 0.2, 0.2], 'z', 0],
    ['UpperArm' + L, 'Shoulder' + L, [sg * 0.29, 0, 0], 'Block', [0.3, 0.55, 0.3], 'x', 1], ['LowerArm' + L, 'UpperArm' + L, [0, -0.634, 0], 'Block', [0.28, 0.5, 0.28], 'x', 1],
    ['Hand' + L, 'LowerArm' + L, [0, -0.52, 0], 'Block', [0.25, 0.35, 0.25], 'x', 1],
    ['UpperLeg' + L, 'Hips', [sg * 0.275, 0.158, 0], 'Block', [0.4, 0.6, 0.4], 'x', 1], ['LowerLeg' + L, 'UpperLeg' + L, [0, -0.618, 0], 'Block', [0.35, 0.55, 0.35], 'x', 1],
    ['Foot' + L, 'LowerLeg' + L, [0, -0.481, 0], 'Block', [0.35, 0.3, 0.55], 'x', 1], ['Toes' + L, 'Foot' + L, [0, -0.2, 0.3], 'Block', [0.2, 0.1, 0.2], 'x', 0]);

  function buildHumanoidRig(o = {}) {
    const uid = String(o.id || Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36));
    const name = String(o.name || 'Rig').slice(0, 60), ry = num(o.ry, 0);
    const bx = num(o.x), by = num(o.y, RIG_ROOT_Y), bz = num(o.z);
    const body = /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : RIG_CLAY, dark = '#1b1f2a';
    const modelId = 'm' + uid, rootId = 'p' + uid + 'r';
    const cos = Math.cos(ry), sin = Math.sin(ry);
    // coordenadas con el origen en los pies → mundo
    const at = c => ({ x: bx + c[0] * cos + c[2] * sin, y: by + c[1] - RIG_ROOT_Y, z: bz - c[0] * sin + c[2] * cos });
    const P = bone => 'p' + uid + bone;
    const mk = (id, nm, type, c, size, color, extra) => Object.assign({ id, type, name: nm, ...at(c), sx: size[0], sy: size[1], sz: size[2], rx: 0, ry, rz: 0, color, material: 'SmoothPlastic', anchored: true, canCollide: false, transparent: 0, castShadow: true, parent: modelId }, extra || {});
    const ROOT_C = [0, RIG_ROOT_Y, 0];
    const parts = [mk(rootId, 'RaizCuerpo', 'Block', ROOT_C, [1.2, 3.05, 0.8], '#ffffff', { transparent: 1, canCollide: true, anchored: o.anchored === true, castShadow: false })];
    const abs = { Root: ROOT_C }, joints = [];
    for (const [bone, parent, lp, type, size, axis, vis] of RIG_BONES) {
      const pa = abs[parent], c = [pa[0] + lp[0] * RIG_SCALE, pa[1] + lp[1] * RIG_SCALE - (parent === 'Root' ? RIG_ROOT_Y : 0), pa[2] + lp[2] * RIG_SCALE];
      abs[bone] = parent === 'Root' ? [c[0], c[1] + RIG_ROOT_Y * 0 + 0, c[2]] : c;
    }
    // Hips: la raíz está en y=RIG_ROOT_Y pero lp[1] se mide desde los pies
    abs.Hips = [0, 1.27 * RIG_SCALE, 0];
    for (const [bone, parent, lp, type, size, axis, vis] of RIG_BONES) {
      if (bone === 'Hips') continue;
      const pa = abs[parent]; abs[bone] = [pa[0] + lp[0] * RIG_SCALE, pa[1] + lp[1] * RIG_SCALE, pa[2] + lp[2] * RIG_SCALE];
    }
    for (const [bone, parent, lp, type, size, axis, vis] of RIG_BONES) {
      const extra = vis === 1 ? { avatarMesh: bone } : vis === 0 ? { transparent: 1, castShadow: false } : {};
      parts.push(mk(P(bone), bone, type, abs[bone], size, vis === 2 ? dark : body, extra));
      const pa = abs[parent === 'Root' ? 'Root' : parent], c0 = parent === 'Root'
        ? [0, abs.Hips[1] - ROOT_C[1], 0] : [lp[0] * RIG_SCALE, lp[1] * RIG_SCALE, lp[2] * RIG_SCALE];
      joints.push(CrixJoints.sanitize({ id: 'j' + uid + bone, class: 'Articulacion', name: bone, part0: parent === 'Root' ? rootId : P(parent), part1: P(bone), c0: { x: c0[0], y: c0[1], z: c0[2] }, c1: { x: 0, y: 0, z: 0 }, axis, parent: modelId }, 'j' + uid + bone));
    }
    const instances = [
      { id: modelId, class: 'Model', name, parent: '', props: { primaryPart: rootId } },
      { id: 'i' + uid + 'hum', class: 'Cuerpo', name: 'Cuerpo', parent: modelId, props: { displayName: name, health: 100, maxHealth: 100, walkSpeed: 16, jumpPower: 50, hipHeight: 1.05 } },
    ];
    parts[0].attributes = { Health: 100, MaxHealth: 100, WalkSpeed: 16, JumpPower: 50, DisplayName: name };
    return { parts, joints, instances, rootId, modelId };
  }


  // [[hueso, padre, eje]] del rig humanoide. Es la MISMA tabla para los NPC y para el Model de cada jugador (scripts: game.getModel).
  function rigSpec() { return RIG_BONES.map(b => [b[0], b[1], b[5]]); }
  // Model de un jugador: mismos nombres de pieza/unión que el NPC. Sus ids son 'pp:<userId>:<Hueso>' (piezas) y 'pj:<userId>:<Hueso>' (Articulacion).
  function playerModelInfo(userId, name, hum) {
    const k = String(userId), h = hum || {}, root = 'pp:' + k + ':RaizCuerpo';
    const info = { id: 'player:' + k, name: String(name || k), isPlayer: true, userId: k, root, parts: { RaizCuerpo: root }, joints: {}, humanoid: { Health: num(h.health, 100), MaxHealth: num(h.maxHealth, 100), WalkSpeed: num(h.walkSpeed, 16), JumpPower: num(h.jumpPower, 50), HipHeight: 1.05, DisplayName: String(name || k) } };
    for (const [bone] of RIG_BONES) { info.parts[bone] = 'pp:' + k + ':' + bone; info.joints[bone] = 'pj:' + k + ':' + bone; }
    return info;
  }
  // updateJoint sobre una unión de jugador → orden de hueso del avatar (grados). Devuelve { userId, bone, cmd } o null si no es una unión de jugador.
  function playerJointCommand(jointId, patch) {
    const a = String(jointId).split(':'); if (a.length !== 3 || a[0] !== 'pj') return null;
    const row = RIG_BONES.find(b => b[0] === a[2]); if (!row) return null;
    const pt = patch && typeof patch === 'object' ? patch : {}, deg = v => num(v) * 180 / Math.PI;
    const rad = pt.targetAngle !== undefined ? pt.targetAngle : pt.angle; let rot;
    if (rad !== undefined) { rot = [0, 0, 0]; rot['xyz'.indexOf(row[5])] = deg(rad); }
    else if (pt.transform && typeof pt.transform === 'object') rot = [deg(pt.transform.rx), deg(pt.transform.ry), deg(pt.transform.rz)];
    else return { userId: a[1], bone: a[2], cmd: null };
    const props = { rot, mode: 'set' }; if (pt.duration !== undefined) props.duration = num(pt.duration);
    return { userId: a[1], bone: a[2], cmd: { op: 'bone', bone: a[2], props } };
  }

  // Valores de la ficha del Cuerpo → atributos de la raíz del modelo (así los scripts los leen con getAttribute).
  function humanoidAttributes(props) {
    return { Health: num(props.health, 100), MaxHealth: num(props.maxHealth, 100), WalkSpeed: num(props.walkSpeed, 16), JumpPower: num(props.jumpPower, 50), HipHeight: num(props.hipHeight, 2), DisplayName: String(props.displayName || '') };
  }

  // Datos estáticos de cada Model para game.getModel(): ids de piezas y uniones por nombre + valores del Cuerpo.
  function buildModelsInfo(parts, joints, instances) {
    const out = [];
    for (const m of (instances || []).filter(i => i && i.class === 'Model')) {
      const info = { id: m.id, name: m.name, root: (m.props && m.props.primaryPart) || '', parts: {}, joints: {}, humanoid: null };
      // un Model incluye lo de sus Models/Folders anidados (se agrupa cualquier cosa, no solo personajes)
      const within = (pid) => { let cur = pid, g = 0; while (cur && g++ < 50) { if (cur === m.id) return true; const n = (instances || []).find(i => i && i.id === cur); cur = n && n.parent; } return false; };
      for (const p of parts || []) if (p && p.name && within(p.parent) && !info.parts[p.name]) info.parts[p.name] = p.id;
      for (const j of joints || []) if (j && j.name && within(j.parent) && !info.joints[j.name]) info.joints[j.name] = j.id;
      const h = (instances || []).find(i => i && i.class === 'Cuerpo' && i.parent === m.id);
      if (h) info.humanoid = humanoidAttributes(h.props || {});
      out.push(info);
    }
    return out;
  }

  // NPC antiguos (pieza con isNPC, IA y vida incorporadas) → Model de partes + Articulacion + Cuerpo, sin comportamiento.
  // Determinista: los ids salen del id viejo, así editor, cliente y servidor generan lo mismo.
  function migrateLegacyNpcs(map) {
    const src = map && Array.isArray(map.parts) ? map.parts : [];
    // Los NPC con modelo importado (rigId) o con el avatar de un jugador (keepLook) se dejan como están: convertirlos borraba su aspecto.
    const legacy = p => !!(p && p.isNPC && !p.rigId && !p.keepLook);
    if (!src.some(legacy)) return { parts: src, joints: (map && map.joints) || [], instances: (map && map.instances) || [], converted: 0 };
    const parts = [], joints = [], instances = []; let converted = 0;
    for (const p of src) {
      if (!legacy(p)) { parts.push(p); continue; }
      converted++;
      const rig = buildHumanoidRig({ id: String(p.id || 'npc' + converted).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60), name: p.name || 'NPC', x: num(p.x), y: num(p.y) + 2, z: num(p.z), ry: num(p.ry), anchored: p.anchored === true });
      const hp = Math.max(0, num(p.maxHp, num(p.hp, 100)));
      const hum = rig.instances.find(i => i.class === 'Cuerpo');
      if (hum) { hum.props.maxHealth = hp; hum.props.health = Math.max(0, num(p.hp, hp)); rig.parts[0].attributes = humanoidAttributes(hum.props); }
      parts.push(...rig.parts); joints.push(...rig.joints); instances.push(...rig.instances);
    }
    return { parts, joints: ((map && map.joints) || []).concat(joints), instances: ((map && map.instances) || []).concat(instances), converted };
  }

  // Ojos y dientes de NPC guardados antes (piezas oscuras sueltas): ahora la cara real va sobre la cabeza, así que se dibujan invisibles.
  const isRigFacePiece = d => !!d && !!d.parent && !d.avatarMesh && (d.name === 'EyeL' || d.name === 'EyeR' || d.name === 'Teeth') && String(d.color).toLowerCase() === '#1b1f2a';
  // ── Almacenes (no se ven ni chocan en la partida) y StarterCharacter hecho con piezas ──
  const HIDDEN_SERVICES = ['AlmacenCompartido', 'AlmacenServidor'];
  // StarterPlayer (o ScriptsJugador) guarda el personaje: sus objetos tampoco están en el mundo. Los scripts de ahí sí se ejecutan.
  const STARTER_SERVICES = ['StarterPlayer', 'ScriptsJugador'];
  function serviceOf(item, instances) {           // almacén que contiene al objeto (directo o dentro de Folders/Models), o ''
    const isScript = !!item && item.code !== undefined;
    const byId = new Map((instances || []).map(i => [i.id, i])), seen = new Set();
    for (let p = item && item.parent; p && !seen.has(p); p = byId.get(p) && byId.get(p).parent) { if (HIDDEN_SERVICES.includes(p) || (!isScript && STARTER_SERVICES.includes(p))) return p; seen.add(p); }
    return '';
  }
  function inside(item, groupId, byId) { const seen = new Set(); for (let p = item && item.parent; p && !seen.has(p); p = byId.get(p) && byId.get(p).parent) { if (p === groupId) return true; seen.add(p); } return false; }
  // Un Model llamado StarterCharacter (o PersonajeInicial) que tenga un Cuerpo. No se exige ninguna pieza concreta.
  function starterModel(instances, parts) {
    const list = instances || [], byId = new Map(list.map(i => [i.id, i]));
    const inStarter = m => STARTER_SERVICES.includes(serviceOf({ parent: m.parent }, list));
    // Un modelo con huesos (pieza Rig) en el Mundo es un modelo más: solo pasa a ser el personaje al meterlo en StarterPlayer.
    const rigInWorld = m => !inStarter(m) && (parts || []).some(p => p && p.type === 'Rig' && inside(p, m.id, byId));
    const ordered = list.filter(m => m.class === 'Model').sort((a, b) => inStarter(b) - inStarter(a));
    return ordered.find(m => !rigInWorld(m) && /^(starter ?character|personaje ?inicial)$/i.test(String(m.name || '').trim()) && list.some(c => (c.class === 'Cuerpo' || c.class === 'Humanoid') && c.parent === m.id)) || null;
  }
  function splitWorld(parts, instances) {
    const list = instances || [], byId = new Map(list.map(i => [i.id, i])), model = starterModel(list, parts), world = [], stored = [], starter = [];
    for (const p of parts || []) {
      if (!p) continue;
      const service = serviceOf(p, list);
      if (model && inside(p, model.id, byId)) starter.push(p);
      else if (service) {
        const path = []; for (let g = byId.get(p.parent), n = 0; g && n < 32; g = byId.get(g.parent), n++) path.push(g.name);
        stored.push({ part: p, service, path });
      } else world.push(p);
    }
    return { world, stored, starter, model };
  }

  return { HIDDEN_SERVICES, STARTER_SERVICES, serviceOf, starterModel, splitWorld, isRigFacePiece, rigSpec, playerModelInfo, playerJointCommand, migrateLegacyNpcs, buildModelsInfo, MATERIALS, SHAPES, PART_PROPS, JOINT_PROPS, INSTANCE_PROPS, EMITTER_PRESETS, CATALOG, ICONS, isJoint, instanceDefaults, sanitizeInstance, buildHumanoidRig, humanoidAttributes };
});

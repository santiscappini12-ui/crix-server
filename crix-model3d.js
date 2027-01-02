// CrixModel3D — modelos .glb con huesos como objetos NORMALES del Mundo (pieza type:'Rig'), no como avatares.
//
//  · En el Mundo: la pieza es una caja invisible (se selecciona, mueve, escala y choca como cualquier otra) con el modelo adentro,
//    con su propio esqueleto tal como vino (sin emparejarlo con el avatar).
//  · Las animaciones del archivo se convierten en animaciones del Animador (pistas kind:'node', un hueso por pista).
//  · Un Model con un Cuerpo, llamado StarterCharacter y arrastrado a StarterPlayer, pasa a ser el personaje de todos.
(function (global) {
  const THREE = global.THREE;
  if (!THREE) return;
  const Q = THREE.Quaternion, V3 = THREE.Vector3, EU = THREE.Euler, D = 180 / Math.PI;
  const SEP = '\u0002';   // separa «hueso» y «canal» dentro del acumulador de CrixAnim
  const toast = m => { if (typeof showToast === 'function') showToast(m); };
  const round = (v, n) => { const k = Math.pow(10, n); return Math.round(v * k) / k; };

  // Las cajas (colisión, selección, cámara) de la pieza no cuentan el modelo de adentro: su geometría sin deformar puede medir cualquier cosa.
  const expand = THREE.Box3.prototype.expandByObject;
  THREE.Box3.prototype.expandByObject = function (o) { return o.name === 'CrixModel3D' ? this : expand.apply(this, arguments); };

  // ── De dónde se baja cada modelo: del juego que se está jugando o del abierto en el Studio ──
  function source(rid) {
    const game = document.getElementById('s-game'), playing = !!(game && game.classList.contains('active'));
    let mid = null, meta = null;
    try {
      if (playing) { mid = gMapIdForRigs; meta = gMapRigs[rid]; } else { mid = stMapId; meta = ((getMaps()[stMapId] || {}).rigs || {})[rid]; }
    } catch (_) { /* fuera del juego y del Studio */ }
    if (!mid || !rid) return null;
    return { key: rid + '|' + String((meta && (meta.at || meta.size)) || ''), url: '/api/maps/' + encodeURIComponent(mid) + '/rigs/' + encodeURIComponent(rid) };
  }
  function load(rid, cb) {
    const s = source(rid);
    if (!s || !global.CrixRig) return cb(null);
    global.CrixRig.ensure(s.key, s.url, {}, data => { if (!data) global.CrixRig.forget(s.key); cb(data); });
  }

  // Caja real del modelo en su pose de reposo (aplicando la piel: con armaduras escaladas la caja de la geometría miente).
  function measure(scene) {
    scene.updateMatrixWorld(true);
    const box = new THREE.Box3(), v = new V3();
    scene.traverse(o => {
      if (!o.isMesh || !o.geometry.attributes.position) return;
      if (o.isSkinnedMesh) o.skeleton.update();
      const p = o.geometry.attributes.position, step = Math.max(1, Math.floor(p.count / 4000));
      for (let i = 0; i < p.count; i += step) {
        if (o.isSkinnedMesh && o.boneTransform) o.boneTransform(i, v); else v.fromBufferAttribute(p, i);
        box.expandByPoint(v.applyMatrix4(o.matrixWorld));
      }
    });
    if (box.isEmpty()) box.set(new V3(-0.5, 0, -0.5), new V3(0.5, 1, 0.5));
    return box;
  }

  // ── Una copia del modelo, ajustada a una caja de tamaño (sx, sy, sz) centrada en el origen ──
  function build(data, sx, sy, sz) {
    const clone = global.CrixRig.cloneSkinned(data.scene);
    const box = data.box || (data.box = measure(data.scene)), size = box.getSize(new V3()), c = box.getCenter(new V3());
    const k = new V3(sx / Math.max(size.x, 1e-6), sy / Math.max(size.y, 1e-6), sz / Math.max(size.z, 1e-6));
    const holder = new THREE.Group(); holder.name = 'CrixModel3D';
    holder.scale.copy(k); holder.position.set(-c.x * k.x, -c.y * k.y, -c.z * k.z); holder.add(clone);
    const nodes = new Map();
    clone.traverse(o => {
      if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; }
      if (o.name && !nodes.has(o.name)) nodes.set(o.name, { o, q: o.quaternion.clone(), p: o.position.clone(), s: o.scale.clone(), e: new EU().setFromQuaternion(o.quaternion, 'XYZ') });
    });
    return { group: holder, nodes, posed: new Set() };
  }

  // values = { hueso: { canal: valor | [v, w, rd, add] } }; null = volver a la pose de reposo.
  const resolve = (x, base) => Array.isArray(x) ? base + (x[0] - base) * x[1] + x[2] + x[3] : (x === undefined ? base : x);
  function pose(inst, values) {
    const now = new Set();
    for (const name in (values || {})) {
      const n = inst.nodes.get(name); if (!n) continue;
      const c = values[name]; now.add(name);
      if (c.rx !== undefined || c.ry !== undefined || c.rz !== undefined) n.o.quaternion.setFromEuler(new EU(resolve(c.rx, n.e.x), resolve(c.ry, n.e.y), resolve(c.rz, n.e.z), 'XYZ')); else n.o.quaternion.copy(n.q);
      n.o.position.set(resolve(c.x, n.p.x), resolve(c.y, n.p.y), resolve(c.z, n.p.z));
      n.o.scale.set(resolve(c.sx, n.s.x), resolve(c.sy, n.s.y), resolve(c.sz, n.s.z));
    }
    for (const name of inst.posed) if (!now.has(name)) { const n = inst.nodes.get(name); n.o.quaternion.copy(n.q); n.o.position.copy(n.p); n.o.scale.copy(n.s); }
    inst.posed = now;
  }

  // La «pieza» del Mundo: caja invisible + modelo adentro.
  function makeMesh(d) {
    const sx = d.sx || 4, sy = d.sy || 4, sz = d.sz || 4;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), new THREE.MeshBasicMaterial({ visible: false }));
    mesh.position.set(d.x || 0, d.y || 0, d.z || 0); mesh.rotation.set(d.rx || 0, d.ry || 0, d.rz || 0);
    mesh.userData.model3d = { inst: null, values: null, hidden: Number(d.transparent) >= 1 };
    // Si algo falla, la pieza se ve como una caja roja de alambre y se avisa el motivo (antes quedaba invisible).
    const failed = (why, err) => {
      console.error('[CrixModel3D] ' + why, d.rigId, source(d.rigId), err || '');
      mesh.material = new THREE.MeshBasicMaterial({ color: 0xff3333, wireframe: true });
      toast('No se ve el modelo «' + (d.name || d.rigId) + '»: ' + why);
    };
    load(d.rigId, data => {
      const m = mesh.userData.model3d;
      if (!data) return failed(source(d.rigId) ? 'no se pudo descargar o leer el archivo' : 'no se encontró el juego o el identificador del modelo');
      try {
        m.inst = build(data, sx, sy, sz); m.inst.group.visible = !m.hidden;
        // se selecciona y choca por la caja de la pieza, no por la malla sin deformar
        m.inst.group.traverse(o => { o.raycast = () => {}; o.userData.studioRoot = mesh; o.layers.mask = mesh.layers.mask; });
        mesh.add(m.inst.group); if (m.values) pose(m.inst, m.values);
        let meshes = 0; m.inst.group.traverse(o => { if (o.isMesh) meshes++; });
        if (!meshes) failed('el archivo no trae ninguna malla');
      } catch (err) { failed('error al armarlo: ' + err.message, err); }
    });
    return mesh;
  }
  function poseMesh(mesh, values) { const m = mesh && mesh.userData.model3d; if (!m) return; m.values = values || null; if (m.inst) pose(m.inst, m.values); }
  function setHidden(mesh, hidden) { const m = mesh && mesh.userData.model3d; if (!m) return; m.hidden = !!hidden; if (m.inst) m.inst.group.visible = !hidden; }

  // Agrupa una muestra de CrixAnim (ya resuelta) por pieza: { pieza: { hueso: { canal: [v,w,rd,add] } } }
  function groupNodes(values) {
    const out = {};
    for (const k in values) {
      const e = values[k]; if (e.kind !== 'node') continue;
      const i = e.ch.indexOf(SEP), bone = e.ch.slice(0, i), ch = e.ch.slice(i + 1);
      const t = out[e.target] || (out[e.target] = {}), b = t[bone] || (t[bone] = {});
      b[ch] = [e.v, e.w, e.rd, e.add];
    }
    return out;
  }

  // ── Clips del archivo → animaciones del Animador ──
  // Quita las claves que salen igual interpolando entre sus vecinas.
  function simplify(times, vals, tol) {
    const n = times.length; if (n <= 2) return times.map((t, i) => i);
    const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
    const stack = [[0, n - 1]];
    while (stack.length) {
      const [a, b] = stack.pop(); let worst = tol, at = -1;
      for (let i = a + 1; i < b; i++) {
        const f = (times[i] - times[a]) / Math.max(1e-9, times[b] - times[a]), d = Math.abs(vals[i] - (vals[a] + (vals[b] - vals[a]) * f));
        if (d > worst) { worst = d; at = i; }
      }
      if (at >= 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
    }
    return times.map((t, i) => i).filter(i => keep[i]);
  }
  // Euler XYZ continuo: entre las dos formas equivalentes de la misma rotación, la más cercana a la clave anterior.
  function continuous(e, prev) {
    const near = (v, p) => v + Math.round((p - v) / (2 * Math.PI)) * 2 * Math.PI;
    const a = [near(e.x, prev[0]), near(e.y, prev[1]), near(e.z, prev[2])];
    const b = [near(e.x + Math.PI, prev[0]), near(Math.PI - e.y, prev[1]), near(e.z + Math.PI, prev[2])];
    const dist = v => Math.abs(v[0] - prev[0]) + Math.abs(v[1] - prev[1]) + Math.abs(v[2] - prev[2]);
    return dist(a) <= dist(b) ? a : b;
  }
  function clipToAnim(scene, clip, partName, loose) {
    const byName = new Map(); scene.traverse(o => { if (o.name && !byName.has(o.name)) byName.set(o.name, o); });
    const nodes = new Map();
    for (const t of clip.tracks) {
      const i = t.name.lastIndexOf('.'), name = t.name.slice(0, i), prop = t.name.slice(i + 1), o = byName.get(name);
      if (!o || (prop !== 'quaternion' && prop !== 'position' && prop !== 'scale')) continue;
      // Igual que al sumar animaciones (crix-import3d.js): los huesos solo rotan y la cadera además se traslada.
      // La escala y la posición de los demás nodos cambian el tamaño o la forma del modelo de un clip a otro.
      const bone = name.replace(/^mixamorig\d*/i, '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^(bip\d*|def)/, '');
      if (prop === 'scale' || (prop === 'position' && !/^(hips|pelvis)$/.test(bone))) continue;
      let list = nodes.get(name); if (!list) nodes.set(name, list = { o, channels: {} });
      const times = Array.from(t.times), v = t.values;
      const put = (ch, ts, vs, rest, tol) => {
        if (vs.every(x => Math.abs(x - rest) <= tol)) return;   // no se mueve de la pose de reposo
        const idx = vs.every(x => Math.abs(x - vs[0]) <= tol) ? [0] : simplify(ts, vs, tol);
        list.channels[ch] = idx.map(k => ({ t: round(Math.max(0, ts[k]), 4), v: round(vs[k], 5), ease: 'linear' }));
      };
      if (prop === 'quaternion') {
        const ts = [], es = [[], [], []], rest = new EU().setFromQuaternion(o.quaternion, 'XYZ'), a = new Q(), b = new Q(), q = new Q(), e = new EU();
        let prev = [rest.x, rest.y, rest.z], last = null;
        const add = (time, quat) => { e.setFromQuaternion(quat, 'XYZ'); prev = continuous(e, prev); ts.push(time); for (let c = 0; c < 3; c++) es[c].push(prev[c]); };
        for (let k = 0; k < times.length; k++) {
          b.fromArray(v, k * 4).normalize();
          if (last !== null) {   // giros grandes entre claves: se rellenan para que los ángulos no tomen el camino largo
            const steps = Math.ceil(a.angleTo(b) * D / 20);
            for (let s = 1; s < steps; s++) { q.copy(a).slerp(b, s / steps); add(last + (times[k] - last) * s / steps, q); }
          }
          add(times[k], b); a.copy(b); last = times[k];
        }
        ['rx', 'ry', 'rz'].forEach((ch, c) => put(ch, ts, es[c], [rest.x, rest.y, rest.z][c], 0.006 * loose));
      } else {
        const keys = prop === 'position' ? ['x', 'y', 'z'] : ['sx', 'sy', 'sz'], rest = prop === 'position' ? o.position : o.scale;
        const tol = (prop === 'position' ? 0.002 * Math.max(Math.abs(rest.x), Math.abs(rest.y), Math.abs(rest.z), 0.05) : 0.002) * loose;
        keys.forEach((ch, c) => put(ch, times, times.map((_, k) => v[k * 3 + c]), rest.getComponent(c), tol));
      }
    }
    const tracks = [];
    for (const [name, n] of nodes) if (Object.keys(n.channels).length) tracks.push({ target: partName, kind: 'node', sub: name, rel: false, channels: n.channels });
    return tracks;
  }
  const countKeys = tracks => tracks.reduce((s, t) => s + Object.values(t.channels).reduce((a, k) => a + k.length, 0), 0);
  // El juego se guarda también en el navegador: se limita el tamaño (más tolerancia si un clip es muy denso).
  const CLIP_KEYS = 9000, TOTAL_KEYS = 30000;
  function clipsToAnims(scene, clips, partName, modelName) {
    const anims = [], skipped = []; let total = 0;
    for (const clip of clips || []) {
      let tracks = [], n = 0;
      for (const loose of [1, 3, 8, 20]) { tracks = clipToAnim(scene, clip, partName, loose); n = countKeys(tracks); if (n <= CLIP_KEYS) break; }
      if (!tracks.length) continue;
      if (total + n > TOTAL_KEYS) { skipped.push(clip.name); continue; }
      total += n;
      anims.push({ id: 'anim_' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36), name: (modelName + ' · ' + (clip.name || 'Clip')).slice(0, 80),
        loop: true, fps: 30, length: Math.max(0.05, round(clip.duration, 4)), layers: [{ name: 'Capa 1', priority: 'Action', tracks }], events: [] });
    }
    return { anims, skipped };
  }

  // ── Importar: sube el archivo y lo deja en el Mundo como un Model normal ──
  function putRig(mapId, rid, file, name, onUpload) {
    return _xhrUpload('/api/maps/' + encodeURIComponent(mapId) + '/rigs/' + encodeURIComponent(rid) + '?name=' + encodeURIComponent(name),
      { method: 'PUT', headers: { Authorization: 'Bearer ' + DB.get('token'), 'Content-Type': 'model/gltf-binary' }, body: file }, onUpload)
      .then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok || !j.ok) throw new Error(j.err || ('Error ' + r.status)); return j; });
  }
  const uniqueName = (base, taken) => { let n = base, k = 2; while (taken.has(n)) n = base + ' ' + k++; return n; };
  async function importRig(files, bar) {
    bar = bar || pubProgress('Importando el modelo…');
    if (!stMapId) return bar.fail('No hay un juego abierto');
    if (!ME || !DB.get('token')) { bar.fail('No se pudo importar'); toast('Iniciá sesión para importar modelos con huesos'); return; }
    try {
      await pubStep(bar, 10, 'Leyendo los huesos…');
      const file = await CrixImport3D.toGLB(files), buf = await file.arrayBuffer();
      const gltf = await new Promise((ok, ko) => new THREE.GLTFLoader().parse(buf.slice(0), '', ok, ko));
      const bones = []; gltf.scene.traverse(o => { if (o.isBone) bones.push({ name: o.name, obj: o, depth: 0, pos: new V3().setFromMatrixPosition(o.matrixWorld) }); });
      if (!bones.length) throw new Error('Este archivo no trae huesos. Exportalo de nuevo incluyendo el armature y los pesos.');
      gltf.scene.updateMatrixWorld(true); bones.forEach(b => b.pos.setFromMatrixPosition(b.obj.matrixWorld));
      const humanoid = global.CrixRig.autoMap(bones).core >= 5;
      const size = measure(gltf.scene).getSize(new V3()), max = Math.max(size.x, size.y, size.z);
      // Se respeta el tamaño del archivo; solo se corrige si quedaría diminuto o gigante.
      let k = 1;
      if (humanoid && (size.y < 2.5 || size.y > 8)) k = 3.05 / Math.max(size.y, 1e-6); else if (max < 1 || max > 40) k = 5 / Math.max(max, 1e-6);
      const dim = v => round(Math.max(0.1, v * k), 3);

      await pubStep(bar, 25, 'Guardando el juego…');
      stuSave(true); await apiRequest('/api/maps', { method: 'POST', body: getMaps()[stMapId] });   // el juego tiene que existir en el servidor
      const rid = 'rg_' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
      const base = file.name.replace(/\.glb$/i, '').slice(0, 50) || 'Modelo';
      await pubStep(bar, 35, 'Subiendo el modelo…');
      const r = await putRig(stMapId, rid, file, base, f => bar.set(35 + 50 * f, f < 1 ? 'Subiendo el modelo…' : 'El servidor lo está guardando…'));
      const maps = getMaps(); if (maps[stMapId]) { maps[stMapId].rigs = r.rigs; DB.set('maps', maps); }

      const name = uniqueName(base, new Set([...stParts.map(p => p.data.name), ...CrixExt.state.instances.map(i => i.name)]));
      recordStudioHistory();
      const uid = Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36), modelId = 'm' + uid, partId = 'p' + uid;
      const entry = addPartMesh({ id: partId, type: 'Rig', name, rigId: rid, x: stCamTarget.x, y: dim(size.y) / 2, z: stCamTarget.z, sx: dim(size.x), sy: dim(size.y), sz: dim(size.z),
        rx: 0, ry: 0, rz: 0, color: '#cccccc', material: 'SmoothPlastic', anchored: true, canCollide: true, transparent: 0, parent: modelId });
      const add = (cls, id, nm, parent, props) => CrixExt.state.instances.push(CrixObjects.sanitizeInstance({ id, class: cls, name: nm, parent, props }, id));
      add('Model', modelId, name, '', { primaryPart: partId });
      if (humanoid) add('Cuerpo', 'i' + uid, 'Cuerpo', modelId, { displayName: name });

      await pubStep(bar, 90, 'Preparando las animaciones…');
      const anim = clipsToAnims(gltf.scene, gltf.animations, name, name);
      if (anim.anims.length && global.CrixAnimator) CrixAnimator.add(anim.anims);
      CrixExt.state.open.add(modelId); selectPart(entry); updateStStatus(); stuSave(true);
      toast('🦴 ' + name + ': ' + bones.length + ' huesos' + (anim.anims.length ? ' · ' + anim.anims.length + ' animación(es) en el 🎞 Animador' : ' · sin animaciones') +
        (anim.skipped.length ? ' · no entraron por tamaño: ' + anim.skipped.join(', ') : ''));
      bar.done('¡Modelo importado!');
    } catch (e) { bar.fail('No se pudo importar'); toast(e.message || 'No se pudo importar el modelo'); }
  }

  // ── Personaje de los jugadores hecho con un modelo con huesos ──
  const SLOT = { idle: /idle|reposo|breath|quieto/i, walk: /walk|camin/i, run: /run|sprint|corr/i, jump: /jump|salt/i, fall: /fall|caer|ca[ií]da/i };
  const AVATAR_H = 3.05;
  const SLOTS = [['idle', 'animIdle', '🧍 Quieto'], ['walk', 'animWalk', '🚶 Caminar'], ['run', 'animRun', '🏃 Correr'], ['jump', 'animJump', '⬆ Saltar'], ['fall', 'animFall', '⬇ Caer']];
  const animsOf = partName => (global.CrixAnimLib || []).filter(a => a.layers.some(l => l.tracks.some(t => t.kind === 'node' && t.target === partName)));
  const clipName = a => a.name.split(' · ').pop();   // el nombre es «Modelo · Clip»: se mira solo el clip
  // Qué animación va en cada estado: la elegida en el Model; sin elección, la que se llame así. 'none' = ninguna.
  function slotAnims(partName, props) {
    const mine = animsOf(partName), out = { all: mine, chosen: false };
    for (const [slot, key] of SLOTS) {
      const pick = (props && props[key]) || '';
      const picked = pick && mine.find(a => a.id === pick);
      if (picked || pick === 'none') out.chosen = true;
      out[slot] = pick === 'none' ? null : picked || mine.find(a => SLOT[slot].test(clipName(a))) || null;
    }
    return out;
  }
  // Selectores del inspector (solo en un Model con un modelo con huesos).
  function animFields(model, parts) {
    const part = parts.find(p => p.type === 'Rig'); if (!part) return '';
    const e = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    const mine = animsOf(part.name), auto = slotAnims(part.name, null);
    let h = '<div class="prop-row"><div class="prop-lbl">Animaciones del personaje (StarterCharacter)</div></div>';
    if (!mine.length) return h + '<div class="prop-row" style="font-size:10px;color:var(--text3)">Este modelo no tiene animaciones. Creá una en el 🎞 Animador con «＋ Hueso de modelo».</div>';
    for (const [slot, key, label] of SLOTS) {
      const cur = model.props[key] || '';
      const opt = (v, t) => '<option value="' + e(v) + '"' + (cur === v ? ' selected' : '') + '>' + e(t) + '</option>';
      h += '<div class="prop-row"><div class="prop-lbl">' + label + '</div><select class="prop-inp" onchange="CrixExt.set(\'inst\',\'' + e(model.id) + '\',\'' + key + '\',this.value)">' +
        opt('', 'Automática (' + (auto[slot] ? clipName(auto[slot]) : 'ninguna con ese nombre') + ')') + opt('none', 'Ninguna') + mine.map(a => opt(a.id, clipName(a))).join('') + '</select></div>';
    }
    return h;
  }
  function hideBody(av) {
    av.root.traverse(o => { if (o.isMesh && (o.userData.tag === 'body' || o.userData.tag === 'face' || o.userData.tag === 'hair')) o.visible = false; });
    for (const g of [av.face && av.face.group, av.hair && av.hair.group]) if (g) g.visible = false;
  }
  // Reproduce la animación que toca según lo que está haciendo el personaje. `target()` da el esqueleto donde posarla (o null si aún no está).
  function player(partName, slots, native, target) {
    const players = new Map(); let cur = null;
    return (av, dt) => {
      const inst = target(av); if (!inst) return;
      const loco = av.state.loco || 'idle';
      const anim = loco === 'move' ? (slots.run && (!slots.walk || av.state.speed >= 10) ? slots.run : slots.walk || slots.run)
        : loco === 'jump' ? slots.jump : loco === 'fall' ? (slots.fall || slots.jump)
          : (slots.idle || (native && !slots.chosen && !slots.walk && !slots.run ? slots.all[0] : null));
      if (!anim) { if (cur) { cur = null; pose(inst, null); } return; }
      let p = players.get(anim.id); if (!p) players.set(anim.id, p = global.CrixAnim.createPlayer(anim, { loop: loco !== 'jump' }));
      if (cur !== anim.id) { cur = anim.id; p.seek(0); p.playing = true; }
      const r = p.update(dt, false);
      pose(inst, groupNodes(r.values || p.sample())[partName] || null);
    };
  }
  function dress(av, part, props) {
    const facing = Number(props && props.facing) || 0;
    load(part.rigId, data => {
      if (!data || av.disposed) return;
      const slots = slotAnims(part.name, props);
      const bones = []; data.scene.updateMatrixWorld(true);
      data.scene.traverse(o => { if (o.isBone) bones.push({ name: o.name, obj: o, depth: 0, pos: new V3().setFromMatrixPosition(o.matrixWorld) }); });
      const humanoid = global.CrixRig.autoMap(bones).core >= 5;
      // Humanoide sin animación para caminar/correr: se mueve como el avatar, y las demás elegidas van encima.
      if (humanoid && !slots.walk && !slots.run) {
        const s = source(part.rigId);
        global.CrixRig.apply(av, { rigId: part.rigId, url: s.url, v: s.key.split('|')[1], yaw: facing, scale: (part.sy || AVATAR_H) / AVATAR_H });
        let inst = null, rig = null;
        av.ext = player(part.name, slots, false, a => {
          if (a.rig !== rig) { rig = a.rig; inst = rig && { nodes: new Map(rig.nodes.map(n => [n.o.name, { o: n.o, q: n.rq, p: n.rp, s: n.rs, e: new EU().setFromQuaternion(n.rq, 'XYZ') }])), posed: new Set() }; }
          return inst;
        });
        return;
      }
      const inst = build(data, part.sx || 1, part.sy || AVATAR_H, part.sz || 1);
      const holder = new THREE.Group(); holder.rotation.y = facing * Math.PI / 180; inst.group.position.y += (part.sy || AVATAR_H) / 2; holder.add(inst.group); av.root.add(holder);
      const play = player(part.name, slots, true, () => inst);
      av.ext = (a, dt) => { hideBody(a); play(a, dt); };
      hideBody(av);
    });
  }

  global.CrixModel3D = { SEP, makeMesh, animFields, slotAnims, poseMesh, setHidden, groupNodes, clipsToAnims, measure, importRig, dress, load, build, pose };
})(window);

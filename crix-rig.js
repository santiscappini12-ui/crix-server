'use strict';
// CrixRig — modelos .glb CON HUESOS (personajes) para el avatar de Crix. Solo navegador (necesita THREE r128 + GLTFLoader + CrixAvatar).
//
//  · analyze(buffer)  → lee el .glb, encuentra el esqueleto y lo EMPAREJA con los 25 huesos lógicos del avatar (Hips, Spine, UpperArmL…)
//                       por nombre (Mixamo, Blender/Rigify, Unity, VRM, genérico) y por posición. También lista las animaciones del archivo.
//  · ensure(id, url)  → baja y deja listo un modelo (caché por id).   · apply(av, cfg) → viste a un avatar con ese modelo.
//  · El avatar sigue siendo el esqueleto lógico: scripts, setBone, red, animaciones del editor y la locomoción siguen funcionando igual.
//    Cada cuadro, sync() copia la pose de los huesos lógicos al esqueleto del modelo (retarget por rotaciones de mundo, corrigiendo la
//    pose de reposo: un modelo en T-pose o A-pose queda con los brazos abajo como el avatar).
//  · Animaciones del archivo (clips) cuyos huesos COINCIDEN con el modelo se pueden asignar a idle/walk/run/jump/fall… y se reproducen
//    directamente sobre el esqueleto del modelo (con fundido entre ellas).
(function (global) {
  const THREE = global.THREE, AV = global.CrixAvatar;
  if (!THREE || !AV || !THREE.GLTFLoader) return;
  const BONE_TREE = AV.BONE_TREE, BONE_NAMES = AV.BONES;
  const PARENT = {}; for (const [n, p] of BONE_TREE) PARENT[n] = p;
  const Q = THREE.Quaternion, V3 = THREE.Vector3;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const CORE = ['Hips', 'Head', 'UpperArmL', 'UpperArmR', 'UpperLegL', 'UpperLegR'];

  // ───────────────────────── emparejado de huesos ─────────────────────────
  const tokens = name => String(name || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const SKIP = new Set(['twist', 'roll', 'ik', 'pole', 'target', 'helper', 'end', 'nub', 'tip', 'top', 'corrective', 'ctrl', 'control', 'mch', 'tweak']);
  const FINGER = /(thumb|index|middle|ring|pinky|pinkie|little|finger|metacarpal)/;
  // Devuelve { key, lateral } o null. key: Hips|Spine*|Neck|Head|Jaw|Eye|Shoulder|UpperArm|LowerArm|Hand|UpperLeg|LowerLeg|Foot|Toes
  function classify(name) {
    const tk = tokens(name); if (!tk.length) return null;
    if (tk.some(t => SKIP.has(t))) return null;
    const s = tk.join('');
    if (FINGER.test(s)) return null;
    if (/(lid|brow|lash|cheek|lip|tongue|teeth|nose|ear)/.test(s) && !/(forearm|ear$)/.test(s) && !/(bear)/.test(s)) { if (/(lid|brow|lash|cheek|lip|tongue|teeth|nose)/.test(s)) return null; }
    if (/(hips?|pelvis)/.test(s) && !/ship/.test(s)) return { key: 'Hips' };
    if (/neck/.test(s)) return { key: 'Neck' };
    if (/jaw/.test(s)) return { key: 'Jaw' };
    if (/head/.test(s)) return { key: 'Head' };
    if (/eye/.test(s)) return { key: 'Eye', lateral: true };
    if (/(shoulder|clavicle|collar|shldr)/.test(s)) return { key: 'Shoulder', lateral: true };
    if (/(forearm|lowerarm|elbow|armlower|lowarm|arm2)/.test(s) || (tk.includes('fore') && tk.includes('arm'))) return { key: 'LowerArm', lateral: true };
    if (/(upperarm|uparm|armupper|arm1)/.test(s) || /(^|[^a-z])arm$/.test(tk.filter(t => !/^[lr]$|left|right/.test(t)).join(' ')) || tk.includes('arm')) return { key: 'UpperArm', lateral: true };
    if (/(hand|wrist)/.test(s)) return { key: 'Hand', lateral: true };
    if (/(upleg|upperleg|thigh|legupper|leg1)/.test(s)) return { key: 'UpperLeg', lateral: true };
    if (/(lowerleg|lowleg|calf|shin|knee|leglower|leg2)/.test(s)) return { key: 'LowerLeg', lateral: true };
    if (/(foot|ankle)/.test(s)) return { key: 'Foot', lateral: true };
    if (/(toe|ball)/.test(s)) return { key: 'Toes', lateral: true };
    if (tk.includes('leg')) return { key: 'Leg', lateral: true };   // «Leg» a secas: muslo o pantorrilla según el resto del esqueleto
    if (/(spine|chest|torso|abdomen|waist)/.test(s)) return { key: 'Spine' };
    return null;
  }
  // bones: [{name,obj,depth,pos:Vector3(mundo, en reposo)}]  → { mapping:{Logical:nombreNodo}, missing:[…], warnings:[…] }
  function autoMap(bones) {
    const by = {}, push = (k, b) => (by[k] = by[k] || []).push(b);
    for (const b of bones) { const c = classify(b.name); if (c) push(c.key, b); }
    const mapping = {}, warnings = [];
    const single = (key, logical) => { const l = by[key]; if (l && l.length) { l.sort((a, b) => a.depth - b.depth); mapping[logical] = l[0].name; } };
    single('Hips', 'Hips'); single('Neck', 'Neck'); single('Head', 'Head'); single('Jaw', 'Jaw');
    // lateral: de los candidatos se queda con los más cercanos a la raíz de cada lado; el lado se decide por la posición (x < 0 = «L» del avatar)
    const cx = mapping.Hips ? bones.find(b => b.name === mapping.Hips).pos.x : 0;
    const lat = (key, logicalBase) => {
      const l = (by[key] || []).slice().sort((a, b) => a.depth - b.depth); if (!l.length) return;
      const left = l.filter(b => b.pos.x < cx - 1e-4), right = l.filter(b => b.pos.x > cx + 1e-4);
      if (left.length) mapping[logicalBase + 'L'] = left[0].name; if (right.length) mapping[logicalBase + 'R'] = right[0].name;
      // Modelo que mira de costado (los dos lados tienen la misma x): se decide por el nombre. El «left» del modelo es el lado R del avatar.
      if (!left.length && !right.length) for (const [words, side] of [[['left', 'l'], 'R'], [['right', 'r'], 'L']]) { const b = l.find(x => tokens(x.name).some(t => words.includes(t))); if (b) mapping[logicalBase + side] = b.name; }
    };
    // «Leg» genérico (Mixamo: LeftUpLeg + LeftLeg): si ya hay muslo, es la pantorrilla; si no, el más alto es el muslo y el siguiente la pantorrilla
    if (by.Leg) { if (by.UpperLeg && by.UpperLeg.length) by.LowerLeg = (by.LowerLeg || []).concat(by.Leg); else { const g = by.Leg.slice().sort((a, b) => a.depth - b.depth), half = Math.ceil(g.length / 2); by.UpperLeg = g.slice(0, half); by.LowerLeg = (by.LowerLeg || []).concat(g.slice(half)); } }
    for (const [k, l] of [['Eye', 'Eye'], ['Shoulder', 'Shoulder'], ['UpperArm', 'UpperArm'], ['LowerArm', 'LowerArm'], ['Hand', 'Hand'], ['UpperLeg', 'UpperLeg'], ['LowerLeg', 'LowerLeg'], ['Foot', 'Foot'], ['Toes', 'Toes']]) lat(k, l);
    const sp = (by.Spine || []).slice().sort((a, b) => a.depth - b.depth);
    if (sp.length) { mapping.Spine = sp[0].name; if (sp.length > 1) mapping.Chest = sp[sp.length - 1].name; }
    const missing = BONE_NAMES.filter(n => !mapping[n]);
    const coreMissing = CORE.filter(n => !mapping[n]);
    if (coreMissing.length) warnings.push('No se encontraron huesos clave: ' + coreMissing.join(', '));
    return { mapping, missing, warnings, core: CORE.length - coreMissing.length };
  }

  // ───────────────────────── lectura del .glb ─────────────────────────
  function parseBuffer(buf) {
    return new Promise((ok, ko) => { try { new THREE.GLTFLoader().parse(buf, '', ok, ko); } catch (e) { ko(e); } });
  }
  // Nodos que pertenecen a un esqueleto (huesos de las skins) en orden de jerarquía
  function collectBones(scene) {
    const set = new Set(); scene.traverse(o => { if (o.isSkinnedMesh && o.skeleton) o.skeleton.bones.forEach(b => set.add(b)); });
    if (!set.size) scene.traverse(o => { if (o.isBone) set.add(o); });
    scene.updateMatrixWorld(true);
    const out = [];
    const depthOf = o => { let d = 0; for (let p = o.parent; p; p = p.parent) d++; return d; };
    for (const b of set) out.push({ name: b.name, obj: b, depth: depthOf(b), pos: new V3().setFromMatrixPosition(b.matrixWorld) });
    return out;
  }
  function clipInfo(clips, nodeNames) {
    return (clips || []).map(c => {
      const names = new Set(); for (const t of c.tracks) { const i = t.name.lastIndexOf('.'); names.add(i > 0 ? t.name.slice(0, i) : t.name); }
      let hit = 0; for (const n of names) if (nodeNames.has(n)) hit++;
      const ratio = names.size ? hit / names.size : 0;
      return { name: c.name || 'Clip', duration: +c.duration.toFixed(3), tracks: c.tracks.length, nodes: names.size, matched: hit, match: ratio >= 0.8 && hit >= 8 };
    });
  }
  // Para el Studio: analiza un archivo antes de subirlo.
  async function analyze(buf) {
    const g = await parseBuffer(buf), bones = collectBones(g.scene);
    const m = autoMap(bones), nodeNames = new Set(); g.scene.traverse(o => nodeNames.add(o.name));
    const box = new THREE.Box3().setFromObject(g.scene), size = box.getSize(new V3());
    return { ok: true, err: null, boneCount: bones.length, mapping: m.mapping, missing: m.missing, warnings: m.warnings,
      clips: clipInfo(g.animations, nodeNames), height: +size.y.toFixed(3) };
  }

  // ───────────────────────── modelos cargados (caché) ─────────────────────────
  const CACHE = {};   // id → { state, data, cbs:[], url }
  async function fetchBuf(url) {
    let token = null; try { token = typeof DB !== 'undefined' && DB.get ? DB.get('token') : null; } catch (_) { /* sin sesión */ }
    const r = await fetch(url, token ? { headers: { Authorization: 'Bearer ' + token } } : undefined);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.arrayBuffer();
  }
  function prepare(gltf, cfg) {
    const scene = gltf.scene, bones = collectBones(scene), auto = autoMap(bones);
    const mapping = Object.assign({}, auto.mapping, cfg && cfg.map || {});
    for (const k of Object.keys(mapping)) if (!mapping[k] || !bones.some(b => b.name === mapping[k])) delete mapping[k];
    const nodeNames = new Set(); scene.traverse(o => nodeNames.add(o.name));
    return { scene, mapping, clips: gltf.animations || [], clipInfo: clipInfo(gltf.animations, nodeNames), cfg: cfg || {} };
  }
  function ensure(id, url, cfg, cb) {
    let e = CACHE[id];
    if (!e) {
      e = CACHE[id] = { state: 'loading', data: null, cbs: [], url };
      fetchBuf(url).then(parseBuffer).then(g => { e.data = prepare(g, cfg); e.state = 'ready'; }).catch(err => { console.warn('[CrixRig] no se pudo cargar el modelo', id, err); e.state = 'failed'; })
        .then(() => { for (const f of e.cbs.splice(0)) { try { f(e.state === 'ready' ? e.data : null); } catch (_) { /* ajeno */ } } });
    }
    if (cb) { if (e.state === 'loading') e.cbs.push(cb); else cb(e.state === 'ready' ? e.data : null); }
    return e;
  }
  function forget(id) { delete CACHE[id]; }

  // ───────────────────────── instancia por avatar ─────────────────────────
  // Copia de un modelo con piel (SkeletonUtils.clone)
  function cloneSkinned(src) {
    const clone = src.clone(true), a = [], b = []; src.traverse(o => a.push(o)); clone.traverse(o => b.push(o));
    const idx = new Map(a.map((o, i) => [o, i]));
    a.forEach((o, i) => {
      if (!o.isSkinnedMesh) return;
      const c = b[i], bones = o.skeleton.bones.map(x => b[idx.get(x)]);
      c.skeleton = new THREE.Skeleton(bones, o.skeleton.boneInverses); c.bind(c.skeleton, o.bindMatrix); c.frustumCulled = false;
    });
    return clone;
  }
  const ID = new Q();
  function attach(av, data) {
    detach(av);
    const clone = cloneSkinned(data.scene); clone.updateMatrixWorld(true);
    const nodes = [], index = new Map();
    clone.traverse(o => { index.set(o, nodes.length); nodes.push({ o, parent: o.parent && index.has(o.parent) ? index.get(o.parent) : -1, rq: o.quaternion.clone(), rp: o.position.clone(), rs: o.scale.clone(), wq: new Q(), logical: null }); });
    const mw = new V3(), ws = new V3();
    for (const n of nodes) { const q = new Q(); n.o.matrixWorld.decompose(mw, q, ws); n.wq.copy(q); n.wpos = mw.clone(); n.wscale = (ws.x + ws.y + ws.z) / 3; }
    const byName = new Map(); nodes.forEach(n => { if (!byName.has(n.o.name)) byName.set(n.o.name, n); });
    const logicalOf = {}; for (const [ln, nn] of Object.entries(data.mapping)) { const nd = byName.get(nn); if (nd) { nd.logical = ln; logicalOf[ln] = nd; } }
    // Sin cadera reconocida: se usa el primer hueso (o la raíz del modelo) para que igual se pueda usar como personaje.
    const noHips = !logicalOf.Hips;
    if (noHips) { const nd = nodes.find(n => n.o.isBone && !n.logical) || nodes[0]; if (nd.logical) delete logicalOf[nd.logical]; nd.logical = 'Hips'; logicalOf.Hips = nd; }
    // reposo del avatar lógico (en el espacio de la raíz del avatar)
    const lr = {}, lp = {};
    for (const [n, p] of BONE_TREE) {
      const b = av.bones[n], r = b.userData.rest, pq = p === 'Root' ? ID : lr[p].q, pp = p === 'Root' ? new V3() : lp[p];
      const q = pq.clone().multiply(r.q); lr[n] = { q }; lp[n] = pp.clone().add(r.p.clone().applyQuaternion(pq));
    }
    const yaw = (Number(data.cfg.yaw) || 0) * Math.PI / 180, Ry = new Q().setFromAxisAngle(new V3(0, 1, 0), yaw), RyI = Ry.clone().invert();
    // escala y posición: pies en el suelo (y = 0) y la cadera a la altura de la cadera lógica
    const box = new THREE.Box3(); clone.traverse(o => { if (o.isMesh) { o.geometry.computeBoundingBox(); const bb = o.geometry.boundingBox.clone(); bb.applyMatrix4(o.matrixWorld); box.union(bb); } });
    const hipsN = logicalOf.Hips;
    // altura según los huesos (más fiable que la caja si el modelo viene en centímetros o con la malla escalada aparte)
    let floorY = box.isEmpty() ? NaN : box.min.y;
    { const feet = ['FootL', 'FootR', 'ToesL', 'ToesR'].map(x => logicalOf[x]).filter(Boolean), head = logicalOf.Head;
      if (feet.length && head) { const fy = Math.min(...feet.map(f => f.wpos.y)), hb = head.wpos.y - fy, bh = box.max.y - box.min.y;
        if (!Number.isFinite(floorY) || bh < hb * 0.9 || bh > hb * 2.2 || floorY > fy) floorY = fy - 0.05 * hb; } else if (!Number.isFinite(floorY)) floorY = hipsN.wpos.y - 1; }
    const hipsH = Math.max(1e-3, hipsN.wpos.y - floorY);
    const badHips = !box.isEmpty() && (noHips || hipsN.wpos.y - floorY < (box.max.y - box.min.y) * 0.1);
    if (badHips) floorY = box.min.y;
    const k = (badHips ? (lp.Head.y * 1.15) / Math.max(1e-3, box.max.y - box.min.y) : lp.Hips.y / hipsH) * (Number(data.cfg.scale) || 1);
    // alineación de reposo: rotación mínima que lleva la dirección hueso→hijo del modelo a la del avatar
    const CHILD = { Hips: 'Spine', Spine: 'Chest', Chest: 'Neck', Neck: 'Head', ShoulderL: 'UpperArmL', ShoulderR: 'UpperArmR', UpperArmL: 'LowerArmL', UpperArmR: 'LowerArmR', LowerArmL: 'HandL', LowerArmR: 'HandR',
      UpperLegL: 'LowerLegL', UpperLegR: 'LowerLegR', LowerLegL: 'FootL', LowerLegR: 'FootR', FootL: 'ToesL', FootR: 'ToesR' };
    const FALLBACK = { Head: 'Neck', HandL: 'LowerArmL', HandR: 'LowerArmR', FootL: 'LowerLegL', FootR: 'LowerLegR', ToesL: 'FootL', ToesR: 'FootR', EyeL: 'Head', EyeR: 'Head', Jaw: 'Head', Chest: 'Spine' };
    const Ob = {};
    const mapped = Object.keys(logicalOf);
    const dirOf = (ln, ch) => {   // dirección (hueso → hijo) del modelo y del avatar, o null si el hijo no está emparejado
      const a = logicalOf[ln], c = logicalOf[ch]; if (!a || !c) return null;
      const dm = c.wpos.clone().sub(a.wpos).applyQuaternion(Ry), dl = lp[ch].clone().sub(lp[ln]);
      return dm.length() > 1e-6 && dl.length() > 1e-6 ? { dm: dm.normalize(), dl: dl.normalize() } : null;
    };
    for (const ln of mapped) { const d = CHILD[ln] ? dirOf(ln, CHILD[ln]) : null; if (d) Ob[ln] = new Q().setFromUnitVectors(d.dm, d.dl); }
    for (const ln of mapped) if (!Ob[ln]) Ob[ln] = (FALLBACK[ln] && Ob[FALLBACK[ln]]) ? Ob[FALLBACK[ln]].clone() : new Q();
    // cuaternión de reposo del nodo en el espacio del avatar
    for (const n of nodes) n.wqAv = Ry.clone().multiply(n.wq);
    const G = new THREE.Group(); G.name = 'CrixRigModel'; G.rotation.y = yaw; G.scale.setScalar(k);
    G.position.set(-k * (hipsN.wpos.x * Math.cos(yaw) + hipsN.wpos.z * Math.sin(yaw)), -floorY * k, hipsN.wpos.x * k * Math.sin(yaw) - hipsN.wpos.z * k * Math.cos(yaw));
    G.add(clone);
    clone.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = !!av.pbr; o.userData.rigMesh = true; } });
    // oculta el cuerpo y la cara por defecto del avatar (los accesorios, que cuelgan de los huesos lógicos, siguen visibles)
    const hidden = [];
    av.root.traverse(o => { if (o.isMesh && (o.userData.tag === 'body' || o.userData.tag === 'face' || o.userData.tag === 'hair') && o.visible) { o.visible = false; hidden.push(o); } });
    for (const g of [av.face && av.face.group, av.hair && av.hair.group].filter(Boolean)) if (g.visible) { g.visible = false; hidden.push(g); }
    av.root.add(G);
    const Wl = {}; for (const n of BONE_NAMES) Wl[n] = new Q();
    av.rig = { data, G, clone, nodes, logicalOf, Ob, Ry, RyI, lr, lp, k, hidden, Wl, Wc: nodes.map(() => new Q()), tmp: new Q(), tmp2: new Q(), tv: new V3(),
      hipsRestY: lp.Hips.y, clip: { cur: null, prev: null }, clipCache: {} };
    return true;
  }
  function detach(av) {
    const r = av.rig; if (!r) return; av.rig = null;
    if (r.G.parent) r.G.parent.remove(r.G);
    for (const o of r.hidden) o.visible = true;
  }

  // ───────────────────────── clips importados ─────────────────────────
  function clipOf(r, name) {
    if (r.clipCache[name] !== undefined) return r.clipCache[name];
    const clip = r.data.clips.find(c => c.name === name); if (!clip) return (r.clipCache[name] = null);
    const nodeTracks = new Map();   // índice de nodo → { q, p }
    const byName = new Map(); r.nodes.forEach((n, i) => { if (!byName.has(n.o.name)) byName.set(n.o.name, i); });
    for (const t of clip.tracks) {
      const i = t.name.lastIndexOf('.'); if (i < 1) continue; const nn = t.name.slice(0, i), prop = t.name.slice(i + 1), ni = byName.get(nn); if (ni === undefined) continue;
      let e = nodeTracks.get(ni); if (!e) nodeTracks.set(ni, e = {});
      if (prop === 'quaternion') e.q = t.createInterpolant(); else if (prop === 'position') e.p = t.createInterpolant();
    }
    return (r.clipCache[name] = { duration: clip.duration, tracks: nodeTracks, hipsOnly: false });
  }
  function clipLength(av, name) { const r = av && av.rig; const c = r && clipOf(r, name); return c ? c.duration : 0; }
  // Estado de fundido entre el clip actual y el anterior
  function clipFade(r, key, t, dt, loop) {
    const f = r.clip, want = key || null;
    if (!f.cur || f.cur.key !== want) { if (f.cur && f.cur.key) { f.prev = f.cur; f.prev.w = 1; } f.cur = { key: want, t, w: want ? 0 : 1 }; if (!f.prev && !want) f.cur.w = 1; }
    f.cur.t = t; f.cur.loop = loop;
    if (f.cur.w < 1) f.cur.w = Math.min(1, f.cur.w + dt / 0.18);
    if (f.prev) { f.prev.t += dt; f.prev.w = Math.max(0, f.prev.w - dt / 0.18); if (f.prev.w <= 0) f.prev = null; }
  }

  // ───────────────────────── retarget por cuadro ─────────────────────────
  const dq = new Q(), nq = new Q();
  function sync(av, dt) {
    const r = av.rig; if (!r) return;
    dt = clamp(dt || 0.016, 0, 0.1);
    // mundo actual de cada hueso lógico (en el espacio de la raíz del avatar)
    for (const [n, p] of BONE_TREE) { const w = r.Wl[n]; if (p === 'Root') w.copy(av.bones[n].quaternion); else w.copy(r.Wl[p]).multiply(av.bones[n].quaternion); }
    // clip importado activo (si el ref de la ranura actual es un clip de este modelo)
    let ref = av.anims && av.slotKey ? av.anims[av.slotKey] : null; if (ref && ref.t !== 'clip') ref = null;
    const key = ref ? ref.n : null;
    clipFade(r, key, av.slotT || 0, dt, true);
    const layers = [];
    const add = c => { if (!c || !c.key || c.w <= 0.001) return; const cl = clipOf(r, c.key); if (cl) layers.push({ cl, w: c.w, t: cl.duration > 0 ? (c.loop ? (((c.t % cl.duration) + cl.duration) % cl.duration) : Math.min(c.t, cl.duration)) : 0 }); };
    add(r.clip.prev); add(r.clip.cur);
    const total = layers.reduce((s, l) => s + l.w, 0), clipW = Math.min(1, total);
    const nodes = r.nodes, Wc = r.Wc, lq = r.tmp, aq = r.tmp2, pinv = r.pinv || (r.pinv = new Q()), cv = r.cv || (r.cv = new Q());
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i], o = n.o, parent = n.parent >= 0 ? Wc[n.parent] : null;
      if (parent) pinv.copy(parent).invert();
      if (n.logical) {
        const L = n.logical;
        dq.copy(r.lr[L].q).invert(); dq.premultiply(r.Wl[L]);                        // D = Wl · Wl_rest⁻¹
        nq.copy(dq).multiply(r.Ob[L]).multiply(n.wqAv).premultiply(r.RyI);           // objetivo en el espacio del modelo
        if (parent) lq.copy(pinv).multiply(nq); else lq.copy(nq);
      } else lq.copy(n.rq);
      if (layers.length) {   // clips importados: se mezclan sobre lo calculado
        let has = false, accW = 0;
        for (const l of layers) {
          const tr = l.cl.tracks.get(i); if (!tr || !tr.q) continue;
          const v = tr.q.evaluate(l.t); cv.set(v[0], v[1], v[2], v[3]);
          if (!has) { aq.copy(cv); accW = l.w; has = true; } else { accW += l.w; aq.slerp(cv, l.w / accW); }
        }
        if (has) lq.slerp(aq, clipW);
      }
      o.quaternion.copy(lq);
      if (n.logical === 'Hips') {   // el vaivén de la cadera lógica (saltos, agacharse…) se traslada al modelo
        const hp = av.bones.Hips.position, rp = av.bones.Hips.userData.rest.p, d = r.tv.set(hp.x - rp.x, hp.y - rp.y, hp.z - rp.z).applyQuaternion(r.RyI).divideScalar(r.k);
        if (parent) d.applyQuaternion(pinv);
        const ps = n.parent >= 0 && nodes[n.parent].wscale ? nodes[n.parent].wscale : 1; d.divideScalar(ps);
        o.position.set(n.rp.x + d.x, n.rp.y + d.y, n.rp.z + d.z);
      }
      if (layers.length) for (const l of layers) { const tr = l.cl.tracks.get(i); if (tr && tr.p) { const v = tr.p.evaluate(l.t); o.position.lerp(r.tv.set(v[0], v[1], v[2]), clipW * (l.w / Math.max(total, 1e-6))); } }
      const w = Wc[i]; if (parent) w.copy(parent).multiply(o.quaternion); else w.copy(o.quaternion);
    }
    r.clone.updateMatrixWorld(true);
  }

  // ───────────────────────── API para el juego ─────────────────────────
  // cfg = { rigId, url, yaw?, scale?, map?:{Logical:nodo}, anims?:{slot:{t:'crix',id}|{t:'clip',n}} }
  function apply(av, cfg, done) {
    if (!av || !cfg || !cfg.rigId) return;
    av.rigCfg = cfg; if (cfg.anims) AV.setAnims(av, cfg.anims);
    ensure(cfg.rigId + '|' + (cfg.v || ''), cfg.url, cfg, data => {
      if (av.disposed || av.rigCfg !== cfg) return;
      if (!data) { forget(cfg.rigId + '|' + (cfg.v || '')); if (typeof showToast === 'function') showToast('No se pudo cargar el modelo con huesos (mirá la consola, F12)'); if (done) done(false); return; }
      const ok = attach(av, Object.assign({}, data, { cfg: cfg, mapping: Object.assign({}, data.mapping, cfg.map || {}) }));
      if (done) done(ok);
    });
  }
  function rehide(av) {   // si el avatar reconstruyó su cuerpo o su cara (cambio de aspecto), se vuelven a ocultar
    const r = av.rig; if (!r) return;
    av.root.traverse(o => { if (o.isMesh && (o.userData.tag === 'body' || o.userData.tag === 'face' || o.userData.tag === 'hair') && o.visible) { o.visible = false; r.hidden.push(o); } });
    for (const g of [av.face && av.face.group, av.hair && av.hair.group].filter(Boolean)) if (g.visible) { g.visible = false; r.hidden.push(g); }
  }
  function clear(av) { if (av) { av.rigCfg = null; detach(av); } }
  global.CrixRig = { cloneSkinned, analyze, ensure, forget, apply, clear, attach, detach, rehide, sync, clipLength, autoMap, classify, cache: CACHE };
})(window);


// ═════════════════════════ PANEL DEL STUDIO: personaje inicial + Animate ═════════════════════════
// Se agrega al final de ⚙ Juego. Guarda en los ajustes del mapa:
//   stSettings.starterCharacter = { rigId, force, yaw }          (personaje con huesos forzado para todos los jugadores)
//   stSettings.animate          = { idle|walk|run|jump|fall|<gesto>: {t:'crix', id} | {t:'clip', n} }
(function () {
  const RUI = { info: {}, busy: false, msg: '' };
  const E = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const toast = m => { if (typeof showToast === 'function') showToast(m); };
  const mapRec = () => { try { return getMaps()[stMapId] || {}; } catch (_) { return {}; } };
  const SLOT_LABEL = { idle: '🧍 Reposo (idle)', walk: '🚶 Caminar (walk)', run: '🏃 Correr (run)', jump: '⬆ Saltar (jump)', fall: '⬇ Caer (fall)', sit: '🪑 Sentarse (sit)', crouch: '🧎 Agacharse (crouch)', swim: '🏊 Nadar (swim)', wave: '👋 Saludar (wave)', dance: '💃 Bailar (dance)' };

  function boneTargets(anim) {   // huesos que anima una animación del editor (pistas «hueso»)
    const out = new Set();
    for (const l of (anim.layers || [])) for (const t of (l.tracks || [])) if (t.kind === 'bone' && t.target) { const b = window.CrixAvatar && CrixAvatar.BONES.find(x => x.toLowerCase() === String(t.target).replace(/[\s_\-.]/g, '').toLowerCase()); out.add(b || t.target); }
    return out;
  }
  // ¿coincide la animación del editor con el modelo? Debe animar huesos y, con un modelo elegido, al menos uno que el modelo tenga emparejado.
  function crixMatch(anim, rigInfo) {
    const b = boneTargets(anim); if (!b.size) return { ok: false, why: 'no anima huesos' };
    if (!rigInfo) return { ok: true, why: b.size + ' huesos' };
    const hit = [...b].filter(x => rigInfo.mapping[x]).length;
    return hit ? { ok: true, why: hit + '/' + b.size + ' huesos del modelo' } : { ok: false, why: 'ningún hueso coincide con el modelo' };
  }
  async function loadInfo(rid) {
    if (RUI.info[rid]) return RUI.info[rid];
    try {
      let token = null; try { token = DB.get('token'); } catch (_) { /* nada */ }
      const r = await fetch('/api/maps/' + encodeURIComponent(stMapId) + '/rigs/' + encodeURIComponent(rid), token ? { headers: { Authorization: 'Bearer ' + token } } : undefined);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      RUI.info[rid] = await CrixRig.analyze(await r.arrayBuffer());
    } catch (e) { RUI.info[rid] = { ok: false, err: 'No se pudo leer el modelo (' + e.message + ')', mapping: {}, clips: [], missing: [] }; }
    return RUI.info[rid];
  }
  function putRig(mapId, rid, file, name, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', '/api/maps/' + encodeURIComponent(mapId) + '/rigs/' + encodeURIComponent(rid) + '?name=' + encodeURIComponent(name));
      xhr.setRequestHeader('Authorization', 'Bearer ' + DB.get('token')); xhr.setRequestHeader('Content-Type', 'model/gltf-binary');
      xhr.upload.onprogress = e => { if (e.lengthComputable && onProgress) onProgress(Math.round(e.loaded / e.total * 100)); };
      xhr.onload = () => { let j = {}; try { j = JSON.parse(xhr.responseText); } catch (_) { /* nada */ } (xhr.status >= 200 && xhr.status < 300 && j.ok) ? resolve(j) : reject(new Error(j.err || ('Error ' + xhr.status))); };
      xhr.onerror = () => reject(new Error('Sin conexión con el servidor')); xhr.send(file);
    });
  }
  const refresh = () => { try { openGameSettings(); } catch (_) { /* panel cerrado */ } };

  // place = true (botón «Importar 3D»): además lo coloca en el workspace y no cambia el personaje inicial.
  window.crxRigImport = async function (input, place) {
    const files = Array.from(input.files || []); input.value = ''; if (!files.length || !stMapId) return;
    let f;
    if (!ME || !DB.get('token')) { toast('Iniciá sesión para importar modelos'); return; }
    RUI.busy = true; RUI.msg = 'Leyendo el modelo…'; refresh();
    const bar = pubProgress('Importando el modelo…');
    try {
      await pubStep(bar, 5, 'Leyendo el modelo…');
      f = await CrixImport3D.toGLB(files);
      const info = await CrixRig.analyze(await f.arrayBuffer());
      if (!info.ok) throw new Error(info.err || 'El modelo no tiene un esqueleto humanoide reconocible');
      if (!info.boneCount) throw new Error('Este archivo no trae huesos. Exportalo de nuevo incluyendo el armature y los pesos.');
      const rid = 'rg_' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
      stuSave(); const maps = getMaps(); await apiRequest('/api/maps', { method: 'POST', body: maps[stMapId] });   // el juego tiene que existir en el servidor
      const name = f.name.replace(/\.glb$/i, '').slice(0, 60) || 'Personaje';
      const r = await putRig(stMapId, rid, f, name, p => { bar.set(35 + p * 0.55, p < 100 ? 'Subiendo el modelo…' : 'El servidor lo está guardando…'); RUI.msg = 'Subiendo ' + p + ' %'; const el = document.getElementById('rig-status'); if (el) el.textContent = RUI.msg; });
      const cur = getMaps(); if (cur[stMapId]) { cur[stMapId].rigs = r.rigs; DB.set('maps', cur); }
      RUI.info[rid] = info;
      if (!place) stSettings.starterCharacter = Object.assign({ force: true, yaw: 0 }, stSettings.starterCharacter || {}, { rigId: rid });
      RUI.msg = '✔ ' + name + ': ' + Object.keys(info.mapping).length + '/25 huesos reconocidos' + (info.clips.length ? ' · ' + info.clips.length + ' animación(es)' : '');
      if (place) { window.crxRigPlace(rid); stuSave(true); } else toast('Modelo importado. Guardá con 💾 para aplicarlo al juego.');
      bar.done('¡Modelo importado!');
    } catch (e) { bar.fail('No se pudo importar'); RUI.msg = '✖ ' + e.message; toast(e.message); }
    RUI.busy = false; if (!place) refresh();
  };
  // Botón «Sumar animaciones»: agrega archivos de animación a un modelo que ya está subido.
  window.crxRigAddAnims = async function (input, rid) {
    const files = Array.from(input.files || []); input.value = '';
    const meta = (mapRec().rigs || {})[rid]; if (!files.length || !meta || RUI.busy) return;
    if (!ME || !DB.get('token')) { toast('Iniciá sesión para sumar animaciones'); return; }
    RUI.busy = true;
    const bar = pubProgress('Sumando animaciones…');
    try {
      const res = await fetch('/api/maps/' + encodeURIComponent(stMapId) + '/rigs/' + encodeURIComponent(rid), { headers: { Authorization: 'Bearer ' + DB.get('token') }, cache: 'no-store' });
      if (!res.ok) throw new Error('No se pudo bajar el modelo (HTTP ' + res.status + ')');
      bar.set(20);
      const name = meta.name || 'Personaje', out = await CrixImport3D.addAnimations(await res.arrayBuffer(), files, name);
      const info = await CrixRig.analyze(await out.file.arrayBuffer());
      await pubStep(bar, 50, 'Subiendo el modelo…');
      const r = await putRig(stMapId, rid, out.file, name, p => bar.set(50 + p * 0.45));
      const cur = getMaps(); if (cur[stMapId]) { cur[stMapId].rigs = r.rigs; DB.set('maps', cur); }
      RUI.info[rid] = info;
      // las nuevas que se reconocen por nombre se asignan solas y se actualizan los modelos ya colocados
      const auto = autoAnims(info.clips.filter(c => out.added.includes(c.name)), true);
      if (stSettings.starterCharacter && stSettings.starterCharacter.rigId === rid && auto) stSettings.animate = Object.assign({}, stSettings.animate, auto);
      for (const p of stParts) {
        if (!p.data.isNPC || p.data.rigId !== rid) continue;
        if (auto) p.data.anims = Object.assign({}, p.data.anims, auto);
        stScene.remove(p.mesh); p.mesh = makeHumanoidRig(p.data, true); stScene.add(p.mesh);
      }
      if (selPart && selPart.data.rigId === rid) selectPart(selPart);
      stuSave(true);
      toast('✔ Sumadas: ' + out.added.join(', ') + (out.skipped.length ? ' · No coinciden: ' + out.skipped.join(', ') : ''));
      bar.done('¡Animaciones sumadas!');
    } catch (e) { bar.fail('No se pudieron sumar'); toast(e.message || 'No se pudieron sumar las animaciones'); }
    RUI.busy = false;
  };
  const addBtn = rid => '<div class="prop-row"><label class="btn btn-g" style="width:100%;font-size:11px;cursor:pointer;text-align:center">➕ Sumar animaciones<input type="file" multiple accept="' + CrixImport3D.ACCEPT + '" style="display:none" onchange="crxRigAddAnims(this,\'' + E(rid) + '\')"></label></div>';
  window.crxRigPick = function (rid) {
    const sc = stSettings.starterCharacter || {};
    if (!rid) delete stSettings.starterCharacter; else stSettings.starterCharacter = Object.assign({ force: true, yaw: 0 }, sc, { rigId: rid });
    refresh();
  };
  window.crxRigForce = function () { const sc = stSettings.starterCharacter; if (sc) sc.force = sc.force === false; refresh(); };
  window.crxRigYaw = function (v) { const sc = stSettings.starterCharacter; if (sc) sc.yaw = Number(v) || 0; };
  window.crxRigDelete = async function (rid) {
    if (!confirm('¿Borrar este modelo del juego?')) return;
    try {
      const r = await apiRequest('/api/maps/' + encodeURIComponent(stMapId) + '/rigs/' + encodeURIComponent(rid), { method: 'DELETE' });
      const cur = getMaps(); if (cur[stMapId]) { cur[stMapId].rigs = r.rigs || {}; DB.set('maps', cur); }
      if (stSettings.starterCharacter && stSettings.starterCharacter.rigId === rid) delete stSettings.starterCharacter;
      delete RUI.info[rid]; CrixRig.forget(rid);
    } catch (e) { toast(e.message || 'No se pudo borrar'); }
    refresh();
  };
  window.crxAnimSet = function (slot, val, scope) {
    const npc = scope === 'n';
    if (npc && !(typeof selPart !== 'undefined' && selPart && selPart.data.isNPC)) return;
    if (npc && typeof recordStudioHistory === 'function') recordStudioHistory();
    const holder = npc ? selPart.data : stSettings, key = npc ? 'anims' : 'animate';
    holder[key] = holder[key] || {};
    if (!val) delete holder[key][slot];
    else { const i = val.indexOf(':'), t = val.slice(0, i), v = val.slice(i + 1); holder[key][slot] = t === 'crix' ? { t: 'crix', id: v } : { t: 'clip', n: v }; }
    if (!Object.keys(holder[key]).length) delete holder[key];
    if (npc) { try { CrixAvatar.setAnims(selPart.mesh.userData.avatar, selPart.data.anims || null); } catch (_) { /* sin vista previa */ } }
  };
  // Selectores de animación por estado (compartidos por el juego entero y por cada NPC)
  const SLOTS = ['idle', 'walk', 'run', 'jump', 'fall', 'sit', 'crouch', 'swim', 'wave', 'dance'];
  function animateHtml(an, info, scope) {
    const lib = window.CrixAnimLib || [], clips = info && info.clips || [];
    const okLib = lib.map(a => ({ a, m: crixMatch(a, info) })), good = okLib.filter(x => x.m.ok), bad = okLib.filter(x => !x.m.ok), gc = clips.filter(c => c.match);
    let h = '';
    for (const k of SLOTS) {
      const sel = an[k] ? (an[k].t === 'crix' ? 'crix:' + an[k].id : 'clip:' + an[k].n) : '';
      let opts = '<option value="">Por defecto (procedural)</option>';
      if (good.length) opts += '<optgroup label="Animador del Studio">' + good.map(x => '<option value="crix:' + E(x.a.id) + '"' + (sel === 'crix:' + x.a.id ? ' selected' : '') + '>✔ ' + E(x.a.name) + ' · ' + E(x.m.why) + '</option>').join('') + '</optgroup>';
      if (gc.length) opts += '<optgroup label="Importadas del modelo">' + gc.map(c => '<option value="clip:' + E(c.name) + '"' + (sel === 'clip:' + c.name ? ' selected' : '') + '>✔ ' + E(c.name) + ' · ' + c.duration + ' s</option>').join('') + '</optgroup>';
      if (sel && !good.some(x => 'crix:' + x.a.id === sel) && !gc.some(c => 'clip:' + c.name === sel)) opts += '<option value="' + E(sel) + '" selected>⚠ ' + E(an[k].t === 'crix' ? an[k].id : an[k].n) + ' (ya no coincide)</option>';
      h += '<div class="prop-row"><div class="prop-lbl">' + SLOT_LABEL[k] + '</div><select class="prop-inp" onchange="crxAnimSet(\'' + k + '\',this.value,\'' + scope + '\')">' + opts + '</select></div>';
    }
    const nm = bad.map(x => x.a.name + ' (' + x.m.why + ')').concat(clips.filter(c => !c.match).map(c => c.name + ' (huesos distintos)')).slice(0, 8);
    if (nm.length) h += '<div style="padding:0 12px 4px;font-size:9px;color:var(--text3);line-height:1.5">No coinciden: ' + E(nm.join(' · ')) + '</div>';
    return h;
  }
  // Coloca un modelo con huesos suelto en el mapa: un NPC que no pasea («quieto») y que se articula con el Animador, los scripts o clips.
  // Reparte las animaciones del archivo por estado según su nombre. Si ninguna es de reposo, la primera queda como reposo.
  function autoAnims(clips, onlyNamed) {
    const good = (clips || []).filter(c => c.match); if (!good.length) return null;
    const RE = { idle: /idle|reposo|breath/i, walk: /walk|camin/i, run: /run|sprint|corr/i, jump: /jump|salt/i, fall: /fall|caer|caida/i, sit: /sit|sent/i, crouch: /crouch|agach/i, swim: /swim|nad/i, wave: /wave|salud/i, dance: /danc|bail/i };
    const out = {};
    for (const slot in RE) { const c = good.find(x => RE[slot].test(x.name)); if (c) out[slot] = { t: 'clip', n: c.name }; }
    if (!out.idle && !onlyNamed) out.idle = { t: 'clip', n: good[0].name };
    return Object.keys(out).length ? out : null;
  }
  window.crxRigPlace = function (rid) {
    const meta = (mapRec().rigs || {})[rid]; if (!meta || typeof addPartMesh !== 'function') return;
    const d = { id: 'npc' + Date.now(), type: 'NPC', name: String(meta.name || 'Modelo').slice(0, 80), x: stCamTarget.x, y: 0.5, z: stCamTarget.z, sx: 1, sy: 3.05, sz: 1, rx: 0, ry: 0, rz: 0, color: '#cccccc', skinColor: '#ffd9b3', look: {},
      anchored: false, canCollide: true, transparent: 0, material: 'SmoothPlastic', isNPC: true, npcType: 'Modelo', hp: 100, maxHp: 100, npcIcon: '🦴', rigId: rid, rigYaw: 0, still: true };
    const auto = autoAnims(RUI.info[rid] && RUI.info[rid].clips); if (auto) d.anims = auto;
    const entry = addPartMesh(d); refreshExplorer(); selectPart(entry); toast('🦴 ' + d.name + ' colocado. Podés animarlo con el Animador o con game.animate().');
  };
  window.crxNpcRig = function (rid) {
    if (!selPart || !selPart.data.isNPC) return; recordStudioHistory();
    if (rid) selPart.data.rigId = rid; else delete selPart.data.rigId;
    rebuildMesh();
  };
  window.crxNpcYaw = function (v) { if (!selPart) return; recordStudioHistory(); selPart.data.rigYaw = Number(v) || 0; rebuildMesh(); };
  window.crxNpcStill = function () { if (!selPart) return; recordStudioHistory(); if (selPart.data.still) delete selPart.data.still; else selPart.data.still = true; renderProps(selPart); };
  function npcSection(entry) {
    const d = entry.data, rigs = mapRec().rigs || {}, ids = Object.keys(rigs), info = d.rigId && rigs[d.rigId] ? RUI.info[d.rigId] : null;
    if (d.rigId && rigs[d.rigId] && !info) loadInfo(d.rigId).then(() => { if (typeof selPart !== 'undefined' && selPart === entry) renderProps(entry); });
    const hd = t => '<div style="padding:5px 12px;margin-top:6px;font-size:9px;font-weight:700;letter-spacing:2px;color:var(--yellow);background:var(--bg3);border-top:1px solid var(--border);border-bottom:1px solid var(--border)">' + t + '</div>';
    let h = hd('🦴 MODELO CON HUESOS Y ANIMACIONES');
    if (ids.length) {
      h += '<div class="prop-row"><div class="prop-lbl">Modelo</div><select class="prop-inp" onchange="crxNpcRig(this.value)"><option value="">Muñeco de Crix</option>' + ids.map(id => '<option value="' + E(id) + '"' + (d.rigId === id ? ' selected' : '') + '>' + E(rigs[id].name || id) + '</option>').join('') + '</select></div>';
    } else h += '<div style="padding:4px 12px;font-size:10px;color:var(--text3)">Importá un modelo .glb con huesos en ⚙ Juego para usarlo acá.</div>';
    if (d.rigId && rigs[d.rigId]) {
      h += '<div class="prop-row"><div class="prop-lbl">Hacia dónde mira el modelo</div><select class="prop-inp" onchange="crxNpcYaw(this.value)">' + [[0, 'Hacia +Z (lo normal)'], [90, 'Girado 90°'], [180, 'De espaldas (180°)'], [270, 'Girado 270°']].map(o => '<option value="' + o[0] + '"' + ((Number(d.rigYaw) || 0) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></div>';
      if (info) h += '<div style="padding:2px 12px 6px;font-size:10px;line-height:1.5;color:' + (info.ok === false ? 'var(--red,#f66)' : 'var(--text3)') + '">' + (info.ok === false ? E(info.err) : '🦴 <b>' + Object.keys(info.mapping || {}).length + '/25</b> huesos emparejados') + '</div>';
    }
    h += '<div class="prop-row"><div class="tgl-row" onclick="crxNpcStill()"><div class="tgl ' + (d.still ? 'on' : '') + '"><div class="tgl-k"></div></div><span class="prop-lbl" style="margin:0">Quieto (no pasea; se mueve solo con scripts/animaciones)</span></div></div>';
    if (d.rigId && rigs[d.rigId]) h += addBtn(d.rigId);
    h += animateHtml(d.anims || {}, info, 'n');
    return h;
  }

  function section() {
    const rec = mapRec(), rigs = rec.rigs || {}, sc = stSettings.starterCharacter || null, cur = sc && rigs[sc.rigId] ? sc : null;
    const info = cur ? RUI.info[cur.rigId] : null;
    if (cur && !info) loadInfo(cur.rigId).then(() => { if (document.getElementById('rig-box')) refresh(); });
    const hd = t => '<div style="padding:5px 12px;margin-top:6px;font-size:9px;font-weight:700;letter-spacing:2px;color:var(--yellow);background:var(--bg3);border-top:1px solid var(--border);border-bottom:1px solid var(--border)">' + t + '</div>';
    let h = hd('🧍 PERSONAJE INICIAL (StarterCharacter)') + '<div id="rig-box">';
    h += '<div class="prop-row"><label class="btn btn-g" style="width:100%;font-size:11px;cursor:pointer;text-align:center' + (RUI.busy ? ';opacity:.6;pointer-events:none' : '') + '">📂 Importar modelo 3D con huesos<input type="file" multiple accept="' + CrixImport3D.ACCEPT + '" style="display:none" onchange="crxRigImport(this)"></label></div>';
    h += '<div id="rig-status" style="padding:0 12px 4px;font-size:10px;color:var(--text3)">' + E(RUI.msg) + '</div>';
    const ids = Object.keys(rigs);
    if (ids.length) {
      h += '<div class="prop-row"><div class="prop-lbl">Modelo del personaje</div><select class="prop-inp" onchange="crxRigPick(this.value)"><option value="">Ninguno (muñeco de Crix)</option>' +
        ids.map(id => '<option value="' + E(id) + '"' + (cur && cur.rigId === id ? ' selected' : '') + '>' + E(rigs[id].name || id) + '</option>').join('') + '</select></div>';
      h += '<div class="prop-row"><div style="font-size:10px;color:var(--text3);margin-bottom:4px">Colocar en el mapa como modelo articulado / NPC:</div>' + ids.map(id => '<button class="btn btn-g" style="width:100%;font-size:11px;margin-bottom:3px" onclick="crxRigPlace(\'' + E(id) + '\')">➕ ' + E(rigs[id].name || id) + '</button>').join('') + '</div>';
    }
    if (cur) h += addBtn(cur.rigId);
    if (cur) {
      h += '<div class="prop-row"><div class="tgl-row" onclick="crxRigForce()"><div class="tgl ' + (cur.force !== false ? 'on' : '') + '"><div class="tgl-k"></div></div><span class="prop-lbl" style="margin:0">Forzar para todos los jugadores</span></div></div>';
      h += '<div class="prop-row"><div class="prop-lbl">Hacia dónde mira el modelo</div><select class="prop-inp" onchange="crxRigYaw(this.value)">' +
        [[0, 'Hacia +Z (lo normal)'], [90, 'Girado 90°'], [180, 'De espaldas (180°)'], [270, 'Girado 270°']].map(o => '<option value="' + o[0] + '"' + ((Number(cur.yaw) || 0) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></div>';
      if (info) {
        const n = Object.keys(info.mapping || {}).length;
        h += '<div style="padding:2px 12px 6px;font-size:10px;line-height:1.55;color:' + (info.ok === false ? 'var(--red,#f66)' : 'var(--text3)') + '">' + (info.ok === false ? E(info.err) : '🦴 ' + (info.boneCount || '?') + ' huesos · <b>' + n + '/25</b> emparejados con el avatar' + (info.missing && info.missing.length ? '<br>Sin emparejar: ' + E(info.missing.join(', ')) : '') + (info.warnings && info.warnings.length ? '<br>⚠ ' + E(info.warnings.join(' ')) : '')) + '</div>';
      } else h += '<div style="padding:2px 12px 6px;font-size:10px;color:var(--text3)">Analizando huesos…</div>';
      h += '<div class="prop-row"><button class="btn btn-g" style="width:100%;font-size:11px" onclick="crxRigDelete(\'' + E(cur.rigId) + '\')">🗑 Borrar este modelo</button></div>';
    }
    h += '</div>';
    // ── Animate ──
    h += hd('🏃 ANIMATE (animaciones por estado de los jugadores)');
    h += '<div style="padding:4px 12px;font-size:10px;line-height:1.55;color:var(--text3)">Reemplaza el movimiento por defecto con animaciones del <b>Animador</b>' + (cur ? ' o importadas del modelo' : '') + '. Solo se ofrecen las que <b>coinciden</b> con el modelo; lo que dejes en «por defecto» sigue como siempre. Cada NPC puede tener las suyas.</div>';
    h += animateHtml(stSettings.animate || {}, info, 'g');
    return h;
  }
  function install() {
    if (typeof window.openGameSettings !== 'function' || !window.CrixRig) return false;
    const o = window.openGameSettings;
    window.openGameSettings = function () {
      const r = o.apply(this, arguments); const body = document.getElementById('props-body');
      if (body) { const tail = body.lastElementChild, box = document.createElement('div'); box.innerHTML = section(); if (tail) body.insertBefore(box, tail); else body.appendChild(box); }
      return r;
    };
    if (typeof window.renderProps === 'function' && !window.renderProps.__rig) {
      const rp = window.renderProps;
      window.renderProps = function (entry) {
        const r = rp.apply(this, arguments); const body = document.getElementById('props-body');
        if (body && entry && entry.data && entry.data.isNPC) { const box = document.createElement('div'); box.innerHTML = npcSection(entry); body.appendChild(box); }
        return r;
      };
      window.renderProps.__rig = true;
    }
    return true;
  }
  if (!install()) window.addEventListener('load', () => { install(); });
})();

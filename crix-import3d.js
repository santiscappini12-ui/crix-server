// CrixImport3D — convierte GLB, GLTF, FBX, OBJ, DAE, STL, PLY, 3DS y 3MF a .glb en el navegador.
// El servidor sigue recibiendo solo .glb autocontenido (mismas validaciones de siempre).
(() => {
  'use strict';
  const EXT = ['glb', 'gltf', 'fbx', 'obj', 'dae', 'stl', 'ply', '3ds', '3mf'];
  const ACCEPT = EXT.concat('bin', 'mtl', 'png', 'jpg', 'jpeg', 'webp', 'tga').map(e => '.' + e).join(',');
  const T = 'https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/';
  const FFLATE = 'https://cdn.jsdelivr.net/npm/fflate@0.6.9/umd/index.js';
  const NEEDS = {
    gltf: [], fbx: [FFLATE, T + 'curves/NURBSUtils.js', T + 'curves/NURBSCurve.js', T + 'loaders/TGALoader.js', T + 'loaders/FBXLoader.js'],
    obj: [T + 'loaders/MTLLoader.js', T + 'loaders/OBJLoader.js'], dae: [T + 'loaders/TGALoader.js', T + 'loaders/ColladaLoader.js'],
    stl: [T + 'loaders/STLLoader.js'], ply: [T + 'loaders/PLYLoader.js'], '3ds': [T + 'loaders/TDSLoader.js'], '3mf': [FFLATE, T + 'loaders/3MFLoader.js'],
  };
  const BLANK = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  const ext = n => (String(n).split('.').pop() || '').toLowerCase();
  const base = n => decodeURIComponent(String(n).split(/[\\/]/).pop().split('?')[0]).toLowerCase();
  const scripts = {};
  const script = src => scripts[src] || (scripts[src] = new Promise((ok, ko) => {
    const s = document.createElement('script'); s.src = src; s.onload = ok;
    s.onerror = () => { delete scripts[src]; s.remove(); ko(new Error('No se pudo cargar el importador. Revisá tu conexión.')); };
    document.head.appendChild(s);
  }));

  function pick(files) {
    const list = Array.from(files || []);
    for (const e of EXT) { const f = list.find(x => ext(x.name) === e); if (f) return { main: f, list, type: e }; }
    throw new Error('Formato no compatible. Usá: ' + EXT.join(', ').toUpperCase() + '. Si es .blend, exportalo desde Blender.');
  }

  async function load(files) {
    const { main, list, type } = pick(files), kind = type === 'glb' ? 'gltf' : type;
    for (const s of NEEDS[kind]) await script(s);
    const urls = new Map(), url = f => { if (!urls.has(f)) urls.set(f, URL.createObjectURL(f)); return urls.get(f); };
    const manager = new THREE.LoadingManager();
    manager.setURLModifier(u => {
      if (u.startsWith('data:') || [...urls.values()].includes(u)) return u;
      const f = list.find(x => x.name.toLowerCase() === base(u));
      if (f) return url(f);
      return /\.(png|jpe?g|webp|bmp|gif|tga|tiff?)$/i.test(u) ? BLANK : u.startsWith('blob:') ? u : 'data:,';
    });
    if (THREE.TGALoader) manager.addHandler(/\.tga$/i, new THREE.TGALoader(manager));
    let timer;
    const all = new Promise((ok, ko) => { manager.onLoad = ok; timer = setTimeout(() => ko(new Error('El modelo tardó demasiado en leerse')), 60000); });
    const run = (loader, u) => new Promise((ok, ko) => loader.load(u, ok, undefined, () => ko(new Error('El archivo está dañado o le falta un archivo asociado'))));
    try {
      const names = { gltf: 'GLTFLoader', fbx: 'FBXLoader', obj: 'OBJLoader', dae: 'ColladaLoader', stl: 'STLLoader', ply: 'PLYLoader', '3ds': 'TDSLoader', '3mf': 'ThreeMFLoader' };
      const loader = new THREE[names[kind]](manager);
      const mtl = kind === 'obj' && list.find(f => ext(f.name) === 'mtl');
      let r;
      manager.itemStart('crix');
      if (mtl) { const m = await run(new THREE.MTLLoader(manager), url(mtl)); m.preload(); loader.setMaterials(m); }
      r = await run(loader, url(main));
      manager.itemEnd('crix');
      await all;
      let scene = r.scene || r;
      if (r.isBufferGeometry) {   // STL y PLY traen solo geometría
        if (!r.attributes.normal) r.computeVertexNormals();
        const mesh = new THREE.Mesh(r, new THREE.MeshStandardMaterial({ color: 0xcccccc, vertexColors: !!r.attributes.color }));
        scene = new THREE.Group(); scene.add(mesh);
      }
      return { scene, animations: r.animations || scene.animations || [], name: main.name };
    } finally { clearTimeout(timer); urls.forEach(u => URL.revokeObjectURL(u)); }
  }

  // Devuelve un File .glb (si ya era .glb, el mismo archivo sin tocar).
  async function toGLB(files) {
    const { main, type } = pick(files);
    if (type === 'glb') return main;
    const { scene, animations } = await load(files);
    await script(T + 'exporters/GLTFExporter.js');
    scene.traverse(o => {
      if (!o.isMesh) return;
      const conv = m => {
        const map = m.map && m.map.image && m.map.image.width > 1 ? m.map : null;
        return new THREE.MeshStandardMaterial({ name: m.name, color: m.color || 0xcccccc, map, vertexColors: m.vertexColors, transparent: m.transparent, opacity: m.opacity, side: m.side, skinning: !!o.isSkinnedMesh, roughness: 0.8, metalness: 0 });
      };
      o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
    });
    const buf = await new Promise((ok, ko) => { try { new THREE.GLTFExporter().parse(scene, ok, { binary: true, animations, embedImages: true }); } catch (e) { ko(e); } });
    return new File([buf], main.name.replace(/\.[^.]+$/, '') + '.glb', { type: 'model/gltf-binary' });
  }

  window.CrixImport3D = { load, toGLB, ACCEPT, EXT };
})();

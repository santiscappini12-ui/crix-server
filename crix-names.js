'use strict';
// CrixNames — nombres propios de Crix para clases, tipos de script, carpetas del explorador y piezas,
// y compatibilidad con los nombres anteriores (los que se parecían a los de otros motores).
//
// Los juegos ya guardados siguen cargando: `migrateMap(map)` convierte en el lugar los nombres viejos a los nuevos
// (es idempotente: llamarlo dos veces no cambia nada). Los scripts también pueden seguir usando los nombres viejos
// (game.createJoint('Motor6D', …), game.motor6d, game.weld…): `canonClass` los traduce.
//
// UNIDAD DE MEDIDA: Crix no usa «studs». La unidad interna se llama «unidad» (u). 1 u ≈ 0,57 m, así que el avatar
// (3,05 u de alto) mide unos 1,75 m. La física y los mapas no cambian: solo cambia cómo se la nombra.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CrixNames = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // clase vieja → clase de Crix (uniones y datos del cuerpo)
  const CLASS = {
    Motor6D: 'Articulacion', Weld: 'Soldadura', WeldConstraint: 'SoldaduraFija',
    Hinge: 'Bisagra', BallSocket: 'Rotula', Prismatic: 'Deslizador',
    Rod: 'Varilla', Rope: 'Cuerda', Spring: 'Resorte',
    Humanoid: 'Cuerpo',
  };
  // tipo de elemento del explorador (scripts y señales)
  const SCRIPT_TYPE = { LocalScript: 'ScriptCliente', ModuleScript: 'Modulo', RemoteEvent: 'Senal' };
  // forma de pieza
  const PART_TYPE = { TrussPart: 'Andamio' };
  // nombre de pieza del cuerpo
  const PART_NAME = { HumanoidRootPart: 'RaizCuerpo' };
  // carpetas del explorador del Hub (ids guardados en `script.parent`)
  const FOLDER = {
    Workspace: 'Mundo', ServerScriptService: 'ScriptsServidor', LocalScriptService: 'ScriptsCliente',
    ReplicatedStorage: 'AlmacenCompartido', ServerStorage: 'AlmacenServidor', StarterPlayerScripts: 'ScriptsJugador',
  };

  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const canon = table => v => (typeof v === 'string' && has(table, v)) ? table[v] : v;
  const canonClass = canon(CLASS), canonScriptType = canon(SCRIPT_TYPE), canonPartType = canon(PART_TYPE),
    canonPartName = canon(PART_NAME), canonFolder = canon(FOLDER);
  // Inversa (nombre nuevo → viejo), por si algo externo todavía espera el nombre anterior.
  const invert = t => Object.keys(t).reduce((a, k) => (a[t[k]] = k, a), {});
  const LEGACY = { CLASS: invert(CLASS), SCRIPT_TYPE: invert(SCRIPT_TYPE), PART_TYPE: invert(PART_TYPE), PART_NAME: invert(PART_NAME), FOLDER: invert(FOLDER) };

  // Convierte en el lugar un juego guardado con nombres viejos. Devuelve cuántos valores cambió (0 = ya estaba al día).
  function migrateMapCount(map) {
    let n = 0;
    const set = (o, k, v) => { if (o[k] !== v) { o[k] = v; n++; } };
    if (!map || typeof map !== 'object') return 0;
    if (Array.isArray(map.parts)) for (const p of map.parts) {
      if (!p || typeof p !== 'object') continue;
      set(p, 'type', canonPartType(p.type)); set(p, 'name', canonPartName(p.name));
    }
    if (Array.isArray(map.scripts)) for (const s of map.scripts) {
      if (!s || typeof s !== 'object') continue;
      set(s, 'type', canonScriptType(s.type)); set(s, 'parent', canonFolder(s.parent));
      // nombre por defecto («LocalScript_0») → «ScriptCliente_0»
      if (typeof s.name === 'string') set(s, 'name', s.name.replace(/^(LocalScript|ModuleScript|RemoteEvent)(?=_\d+$)/, m => SCRIPT_TYPE[m]));
    }
    for (const key of ['joints', 'instances']) if (Array.isArray(map[key])) for (const o of map[key]) {
      if (!o || typeof o !== 'object') continue;
      // el nombre por defecto de un objeto era el de su clase («Motor6D», «Humanoid»): si no lo cambiaron, se actualiza
      if (typeof o.name === 'string') set(o, 'name', canonPartName(has(CLASS, o.name) ? CLASS[o.name] : o.name));
      set(o, 'class', canonClass(o.class));
    }
    return n;
  }
  function migrateMap(map) { migrateMapCount(map); return map; }

  return { CLASS, SCRIPT_TYPE, PART_TYPE, PART_NAME, FOLDER, LEGACY, canonClass, canonScriptType, canonPartType, canonPartName, canonFolder, migrateMap, migrateMapCount };
});

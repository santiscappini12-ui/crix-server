// Crix de temporada: la burbuja del logo se viste según la fecha.
//   · Navidad    → gorro de Papá Noel: desde que se arma el árbol (8 de diciembre) hasta que terminan los Reyes Magos (6 de enero).
//   · Año Nuevo  → gorro de fiesta que dice «¡AÑO!»: el 31 de diciembre y el 1 de enero (el año que empieza). El 2 de enero vuelve el de Navidad.
//   · Pascua     → huevos de Pascua: de Domingo de Ramos a Lunes de Pascua (se calcula solo cada año).
//   · Halloween  → solicitudes de empleo detrás del logo (lo que más miedo da): del 24 al 31 de octubre.
// Funciona igual en el navegador (<script src="/crix-season.js">) y en Node (require): el servidor lo usa para los íconos de la PWA.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CrixSeason = factory(root);
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  // ── Calendario (todo se ajusta acá) ──
  const NAVIDAD_DESDE = [12, 8];     // 8 de diciembre: se arma el árbol
  const NUEVO_DESDE = [12, 31];      // 31 de diciembre y 1 de enero: ¡AÑO NUEVO!
  const REYES_HASTA = [1, 6];        // 6 de enero (Reyes Magos), inclusive
  const HALLOWEEN_DESDE = [10, 24];  // del 24 al 31 de octubre
  const PASCUA_ANTES = 7;            // días antes del Domingo de Pascua (Domingo de Ramos)
  const PASCUA_DESPUES = 1;          // días después (Lunes de Pascua)

  // Domingo de Pascua (calendario gregoriano; Meeus/Jones/Butcher).
  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
      g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4,
      l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
      mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
    return [mo, da];
  }
  const dayNum = (y, m, d) => Math.floor(Date.UTC(y, m - 1, d) / 86400000);

  // Año / mes / día en la zona horaria pedida (sin zona: la del dispositivo).
  function ymd(date, tz) {
    if (tz) {
      try {
        const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
        const o = {}; p.forEach(x => { o[x.type] = x.value; });
        return [+o.year, +o.month, +o.day];
      } catch (_) { /* zona inválida: se usa la local */ }
    }
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  }

  // Temporada de un día. Devuelve { kind: 'navidad' | 'nuevo' | 'pascua' | '', year, key }.
  // `year` solo importa en 'nuevo' (el año que empieza). `key` cambia cuando cambia el dibujo.
  function at(date, tz) {
    const [y, m, d] = ymd(date || new Date(), tz);
    let kind = '', year = y;
    if (m === 12 && d >= NUEVO_DESDE[1]) { kind = 'nuevo'; year = y + 1; }
    else if (m === 1 && d === 1) kind = 'nuevo';
    else if ((m === 12 && d >= NAVIDAD_DESDE[1]) || (m === 1 && d <= REYES_HASTA[1])) kind = 'navidad';
    else if (m === 10 && d >= HALLOWEEN_DESDE[1]) kind = 'halloween';
    else {
      const [em, ed] = easter(y), n = dayNum(y, m, d), e = dayNum(y, em, ed);
      if (n >= e - PASCUA_ANTES && n <= e + PASCUA_DESPUES) kind = 'pascua';
    }
    return { kind, year, key: kind === 'nuevo' ? 'nuevo-' + year : kind };
  }

  // ── Dibujos (en las coordenadas del logo: la burbuja es la elipse de centro 1221.59, 209.28 y radios 263.41 × 208.78) ──
  let uid = 0;
  const RED = '#e63946', RED_D = '#b81d34', FUR = '#ffffff', FUR_S = '#d6e2fb';

  function santaHat() {
    // cono alto que se dobla hacia la derecha y deja colgar el pompón; todo con el borde blanco del logo
    const body = 'M-132 4C-130-92-72-178 26-190C104-199 170-164 196-90L166-62C142-108 104-132 64-124C98-84 122-40 132 4Z';
    return '<g class="csn csn-navidad" transform="translate(1122 14) rotate(-14)">'
      + '<path d="' + body + '" fill="' + RED + '" stroke="#fff" stroke-width="22" stroke-linejoin="round"/>'
      + '<path d="' + body + '" fill="' + RED + '"/>'
      // sombra del pliegue y brillo
      + '<path d="M64-124C98-84 122-40 132 4L96 4C92-34 78-78 40-112Z" fill="' + RED_D + '" opacity=".6"/>'
      + '<path d="M-96-20C-92-84-50-142 14-160C-20-120-52-78-60-20Z" fill="#ff7a85" opacity=".55"/>'
      // pompón esponjoso (cuelga de la punta)
      + '<g fill="' + FUR + '" stroke="#fff" stroke-width="10"><circle cx="194" cy="-56" r="48"/></g>'
      + '<g fill="' + FUR + '"><circle cx="164" cy="-62" r="24"/><circle cx="224" cy="-34" r="23"/><circle cx="190" cy="-12" r="22"/><circle cx="226" cy="-80" r="23"/><circle cx="172" cy="-92" r="22"/></g>'
      + '<circle cx="186" cy="-50" r="17" fill="' + FUR_S + '" opacity=".7"/>'
      // ribete de piel con bordes esponjosos
      + '<g fill="' + FUR + '" stroke="#fff" stroke-width="10" stroke-linejoin="round"><rect x="-156" y="-30" width="312" height="60" rx="30"/>'
      + '<circle cx="-140" cy="0" r="34"/><circle cx="140" cy="0" r="34"/></g>'
      + '<g fill="' + FUR + '"><rect x="-156" y="-30" width="312" height="60" rx="30"/><circle cx="-140" cy="0" r="34"/><circle cx="140" cy="0" r="34"/></g>'
      + '<path d="M-130 14C-70 28 70 28 130 14C110 30 70 36 0 36C-70 36-110 30-130 14Z" fill="' + FUR_S + '"/>'
      + '<g fill="' + FUR_S + '" opacity=".9"><circle cx="-70" cy="-8" r="6"/><circle cx="-10" cy="-14" r="5"/><circle cx="62" cy="-6" r="6"/></g>'
      + '</g>';
  }

  function partyHat(year) {
    const id = 'csnp' + (++uid), txt = '¡' + year + '!', cone = 'M0-262L-138 6L138 6Z';
    return '<g class="csn csn-nuevo" transform="translate(1128 38) rotate(-16)">'
      + '<defs><clipPath id="' + id + '"><path d="' + cone + '"/></clipPath></defs>'
      + '<path d="' + cone + '" fill="#7b2ff7" stroke="#fff" stroke-width="22" stroke-linejoin="round"/>'
      + '<path d="' + cone + '" fill="#7b2ff7"/>'
      + '<g clip-path="url(#' + id + ')">'
      + '<path d="M-170-150L170-215L170-180L-170-115Z" fill="#ffd23f"/>'
      + '<path d="M-170-6L170-70L170-38L-170 26Z" fill="#ff5d8f"/>'
      + '<circle cx="-30" cy="-176" r="9" fill="#2fe0c6"/><circle cx="34" cy="-132" r="8" fill="#2fe0c6"/><circle cx="-92" cy="-70" r="8" fill="#ffd23f"/><circle cx="92" cy="-96" r="8" fill="#ffd23f"/>'
      + '</g>'
      // año, escrito en el cono
      + '<text x="0" y="-62" text-anchor="middle" font-family="\'Arial Black\',\'Helvetica Neue\',Arial,sans-serif" font-weight="900" font-size="58" textLength="206" lengthAdjust="spacingAndGlyphs" fill="#fff" stroke="#3a1a8a" stroke-width="11" paint-order="stroke" stroke-linejoin="round">' + txt + '</text>'
      + '<circle cx="0" cy="-266" r="30" fill="#ffd23f" stroke="#fff" stroke-width="10"/>'
      + '<rect x="-148" y="-18" width="296" height="38" rx="19" fill="#ffd23f" stroke="#fff" stroke-width="10"/>'
      + '</g>'
      // confeti suelto alrededor
      + '<g class="csn csn-confeti"><circle cx="985" cy="-8" r="13" fill="#ffd23f"/><circle cx="1450" cy="30" r="12" fill="#ff5d8f"/>'
      + '<circle cx="1398" cy="-30" r="10" fill="#2fe0c6"/><rect x="976" y="76" width="24" height="24" rx="5" transform="rotate(25 988 88)" fill="#2fe0c6"/>'
      + '<rect x="1478" y="96" width="22" height="22" rx="5" transform="rotate(-20 1489 107)" fill="#ffd23f"/></g>';
  }

  function eggs() {
    const out = ['<g class="csn csn-pascua">'];
    const defs = [
      { x: 1010, y: 402, r: -14, s: 1.22, base: '#ff7eb6', dark: '#e0408a', alt: '#ffe66d', pat: 'zig' },
      { x: 1126, y: 430, r: 5, s: 1.38, base: '#ffd23f', dark: '#f0a500', alt: '#7b5cff', pat: 'dots' },
      { x: 1240, y: 414, r: 15, s: 1.12, base: '#4fd1c5', dark: '#1e9e93', alt: '#ffffff', pat: 'band' },
    ];
    defs.forEach(e => {
      const id = 'csne' + (++uid);
      const shape = 'M0-62C34-62 52-8 52 26C52 56 30 74 0 74C-30 74-52 56-52 26C-52-8-34-62 0-62Z';
      let pat = '';
      if (e.pat === 'zig') pat = '<path d="M-60 6L-40-12L-20 6L0-12L20 6L40-12L60 6V26L40 8L20 26L0 8L-20 26L-40 8L-60 26Z" fill="' + e.alt + '"/>'
        + '<circle cx="-18" cy="-36" r="6" fill="' + e.alt + '"/><circle cx="18" cy="-36" r="6" fill="' + e.alt + '"/>';
      else if (e.pat === 'dots') pat = '<rect x="-60" y="2" width="120" height="16" fill="' + e.alt + '"/>'
        + [[-30, -26], [0, -34], [30, -26], [-34, 44], [0, 50], [34, 44], [-16, 32], [16, 32]].map(p => '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="7" fill="' + e.alt + '"/>').join('');
      else pat = '<rect x="-60" y="-18" width="120" height="22" fill="' + e.alt + '"/><rect x="-60" y="16" width="120" height="12" fill="' + e.dark + '"/>'
        + '<circle cx="0" cy="-38" r="7" fill="' + e.alt + '"/>';
      out.push('<g transform="translate(' + e.x + ' ' + e.y + ') rotate(' + e.r + ') scale(' + e.s + ')">'
        + '<defs><clipPath id="' + id + '"><path d="' + shape + '"/></clipPath></defs>'
        + '<path d="' + shape + '" fill="' + e.base + '" stroke="#fff" stroke-width="22" stroke-linejoin="round"/>'
        + '<path d="' + shape + '" fill="' + e.base + '"/>'
        + '<g clip-path="url(#' + id + ')">' + pat
        + '<path d="M-52 26C-52 56-30 74 0 74C30 74 52 56 52 26C40 44 20 54 0 54C-20 54-40 44-52 26Z" fill="' + e.dark + '" opacity=".45"/></g>'
        + '<ellipse cx="-20" cy="-30" rx="8" ry="16" transform="rotate(14 -20 -30)" fill="#fff" opacity=".7"/>'
        + '</g>');
    });
    out.push('</g>');
    return out.join('');
  }

  // Halloween: hojas de «Solicitud de empleo». A diferencia de los otros adornos, van DETRÁS del logo.
  function jobSheet(x, y, r, k) {
    const line = (lx, ly, w) => '<rect x="' + lx + '" y="' + ly + '" width="' + w + '" height="7" rx="3" fill="#b9bfd0"/>';
    return '<g transform="translate(' + x + ' ' + y + ') rotate(' + r + ') scale(' + k + ')">'
      + '<rect x="-110" y="-145" width="220" height="290" rx="8" fill="#fffdf4" stroke="#8a8fa3" stroke-width="5"/>'
      + '<g font-family="Arial,sans-serif" font-weight="900" text-anchor="middle" fill="#1f2333" font-size="29"><text x="0" y="-105">SOLICITUD</text><text x="0" y="-72">DE EMPLEO</text></g>'
      + '<rect x="-90" y="-52" width="54" height="64" fill="none" stroke="#8a8fa3" stroke-width="4"/>'
      + line(-20, -38, 110) + line(-20, -14, 90) + line(-20, 8, 105)
      + line(-90, 42, 180) + line(-90, 70, 150) + line(-90, 98, 175) + line(-90, 124, 100)
      + '</g>';
  }
  function jobForms() {
    return '<g class="csn csn-halloween">'
      + [[110, 190, -16, 1.15], [420, 250, 11, 1.1], [720, 180, -7, 1.2], [960, 270, 14, 1.05], [1420, 170, 12, 1.15]]
        .map(p => jobSheet.apply(null, p)).join('')
      + '</g>';
  }

  // Adorno de una temporada (texto SVG) para dibujarlo ENCIMA de la burbuja (salvo Halloween: detrás), en las coordenadas del logo.
  function decor(kind, year) {
    if (kind === 'navidad') return santaHat();
    if (kind === 'nuevo') return partyHat(year || new Date().getFullYear());
    if (kind === 'pascua') return eggs();
    if (kind === 'halloween') return jobForms();
    return '';
  }

  // ── Ícono cuadrado (PWA, pestaña, notificaciones) ──
  const BUBBLE = '<ellipse cx="1221.59" cy="209.28" rx="263.41" ry="208.78" fill="#fff" stroke="#fff" stroke-width="54" stroke-linejoin="round" stroke-linecap="round"/>'
    + '<polygon points="1330.08 336.73 1519.66 433.08 1414.54 255.93 1330.08 336.73" fill="#fff" stroke="#fff" stroke-width="54" stroke-linejoin="round" stroke-linecap="round"/>'
    + '<ellipse cx="1221.59" cy="209.28" rx="263.41" ry="208.78" fill="#1b1464"/>'
    + '<polygon points="1330.08 336.73 1519.66 433.08 1414.54 255.93 1330.08 336.73" fill="#1b1464"/>'
    + '<ellipse cx="1265.18" cy="257.95" rx="119.75" ry="100.7" transform="translate(-26.02 254.94) rotate(-11.39)" fill="#fff"/>'
    + '<rect x="1109.04" y="138.22" width="273.24" height="120.74" transform="translate(-10.29 315.65) rotate(-14.38)" fill="#1b1464"/>'
    + '<ellipse cx="1128.67" cy="147.74" rx="42.25" ry="66.3" fill="#fff"/>'
    + '<path d="M1248.47,200.66c17.06-14.8,50.76-15.7,71.32-9.89,15.96,4.52,19.99,11.94,30.95,9.89,10.46-1.96,21.17-11.42,20.19-19.49-1.85-15.18-45.04-25.07-78.05-24.44-10.26.2-48.97.93-64.62,22.16-2.17,2.95-9.64,13.07-5.35,21.78,1.77,3.59,5.83,7.51,10.77,7.94,6.36.55,11.34-4.93,14.8-7.94Z" fill="#fff"/>';
  // Cuánto sobresale el adorno por arriba/abajo/los lados de la burbuja (para centrarlo y que entre en la zona segura del ícono "maskable").
  const EXTENT = {
    '': { t: -27, b: 460, l: 931, r: 1547 },
    navidad: { t: -230, b: 460, l: 931, r: 1547 },
    nuevo: { t: -330, b: 460, l: 931, r: 1547 },
    pascua: { t: -27, b: 560, l: 931, r: 1547 },
    halloween: { t: -27, b: 460, l: 931, r: 1547 },
  };
  function iconSvg(kind, year, size, opts) {
    size = size || 512; opts = opts || {};
    const e = EXTENT[kind] || EXTENT[''], h = e.b - e.t;
    const s = Math.min(0.6018, (opts.safe || 0.76) * 512 / h);
    const cx = (e.l + e.r) / 2, cy = (e.t + e.b) / 2;
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 512 512"><rect width="512" height="512" fill="#2f80ff"/>'
      + '<g transform="translate(256 256) scale(' + s.toFixed(4) + ') translate(' + (-cx).toFixed(2) + ' ' + (-cy).toFixed(2) + ')">' + (kind === 'halloween'
        ? jobSheet(985, 120, -15, 1.25) + jobSheet(1465, 135, 14, 1.25) + jobSheet(1000, 360, 9, 1.1) + BUBBLE
        : BUBBLE + decor(kind, year)) + '</g></svg>';
  }

  // ── Lo que sigue solo corre en el navegador ──
  const api = { at, easter, decor, iconSvg, ymd, EXTENT };
  if (!root || typeof document === 'undefined') return api;

  // Los GIF (carga, envío) se dibujan con la burbuja en un lugar fijo: se calza el adorno con ese lugar.
  // viewBox = (marco del GIF) expresado en coordenadas del logo.
  const GIFS = {
    splash: { w: 500, h: 395, x0: 27, y0: 26, s: 0.7873 },
    loading: { w: 500, h: 395, x0: 27, y0: 26, s: 0.7873 },
    sent: { w: 560, h: 488, x0: 75, y0: 37, s: 0.723 },
  };
  function gifViewBox(g) { return [958.18 - g.x0 / g.s, 0.5 - g.y0 / g.s, g.w / g.s, g.h / g.s].map(n => +n.toFixed(2)).join(' '); }

  let current = at(new Date());

  function stripOld(svg) { svg.querySelectorAll(':scope > g.csn, :scope > g.csn-wrap').forEach(n => n.remove()); }

  // Logo con letras ("Crix" + burbuja): el adorno se dibuja arriba; el SVG ya deja desbordar (overflow:visible).
  function paintWordmarks(season) {
    document.querySelectorAll('svg[aria-label="Crix"]').forEach(svg => {
      stripOld(svg);
      if (svg.closest('.nav-logo')) { svg.style.position = season.kind ? 'relative' : ''; svg.style.top = season.kind === 'pascua' ? '-3px' : season.kind && season.kind !== 'halloween' ? '4px' : ''; }
      if (!season.kind) return;
      const w = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      w.setAttribute('class', 'csn-wrap');
      // En la barra de arriba el logo es chico y no hay lugar sobre él: el adorno se achica y el logo baja un poco.
      const inNav = !!svg.closest('.nav-logo'), k = inNav ? ({ navidad: 0.8, nuevo: 0.62, pascua: 0.85, halloween: 0.9 })[season.kind] : 1;
      const [ax, ay] = season.kind === 'halloween' ? [760, 215] : season.kind === 'pascua' ? [1125, 380] : [1130, 40];
      w.innerHTML = k === 1 ? decor(season.kind, season.year)
        : '<g transform="translate(' + ax + ' ' + ay + ') scale(' + k + ') translate(' + -ax + ' ' + -ay + ')">' + decor(season.kind, season.year) + '</g>';
      if (season.kind === 'halloween') svg.prepend(w); else svg.appendChild(w);
    });
  }
  // Animaciones (GIF): un SVG transparente encima de la imagen.
  function paintOverlays(season) {
    document.querySelectorAll('svg.csn-ov').forEach(svg => {
      const g = GIFS[svg.dataset.gif];
      if (!g) return;
      svg.setAttribute('viewBox', gifViewBox(g));
      svg.innerHTML = season.kind ? decor(season.kind, season.year) : '';
      behind(svg, season.kind);
      // los huevos cuelgan por debajo de la burbuja: en la pantalla de carga no tienen que pisar el texto
      if (svg.dataset.gif === 'loading' && svg.parentElement) svg.parentElement.style.marginBottom = season.kind === 'pascua' ? '12%' : '';
    });
  }
  // En Halloween la capa del GIF queda detrás de la imagen en vez de encima.
  function behind(ov, kind) {
    const on = kind === 'halloween';
    ov.style.zIndex = on ? '-1' : '';
    if (ov.parentElement) ov.parentElement.style.isolation = on ? 'isolate' : '';
  }
  // Envuelve una <img> (GIF) para que lleve el adorno encima. Devuelve el contenedor (o la propia imagen si hoy no hay temporada).
  function wrapGif(img, which, css) {
    const box = document.createElement('span');
    box.className = 'csn-box';
    box.style.cssText = 'position:relative;display:block;line-height:0;' + (css || '');
    const ov = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ov.setAttribute('class', 'csn-ov'); ov.dataset.gif = which;
    ov.setAttribute('aria-hidden', 'true');
    ov.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible;pointer-events:none';
    img.style.width = '100%';
    box.append(img, ov);
    behind(ov, current.kind);
    const g = GIFS[which]; ov.setAttribute('viewBox', gifViewBox(g));
    ov.innerHTML = current.kind ? decor(current.kind, current.year) : '';
    return box;
  }

  // Pestaña del navegador: se cambia el ícono por uno de temporada (un SVG en línea, sirve para cualquier año).
  let origIcons = null;
  function paintFavicon(season) {
    const links = [...document.querySelectorAll('link[rel="icon"]')];
    if (!origIcons) origIcons = links.map(l => ({ l, href: l.getAttribute('href'), type: l.getAttribute('type') }));
    if (!season.kind) { origIcons.forEach(o => { o.l.setAttribute('href', o.href); if (o.type) o.l.setAttribute('type', o.type); }); return; }
    // todos los <link rel=icon> (incluido el PNG de 48 px) pasan al mismo dibujo, así ningún navegador elige el viejo
    const href = 'data:image/svg+xml,' + encodeURIComponent(iconSvg(season.kind, season.year, 128));
    links.forEach(l => { l.setAttribute('href', href); l.setAttribute('type', 'image/svg+xml'); l.removeAttribute('sizes'); });
  }

  function paintAll() {
    paintWordmarks(current); paintOverlays(current);
    if (origIcons || current.kind) { try { paintFavicon(current); } catch (_) {} }
  }
  function refresh() {
    const s = at(new Date());
    if (s.key !== current.key) { current = s; paintAll(); }
  }

  api.current = () => current;
  api.wrapGif = wrapGif;
  api.apply = paintAll;
  api.refresh = refresh;

  // Pinta apenas existe el DOM; después revisa cada tanto (la pestaña puede quedar abierta pasando la medianoche).
  const start = () => { paintAll(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  setInterval(refresh, 10 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  return api;
});

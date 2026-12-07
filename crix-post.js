'use strict';
// CrixPost — post-proceso HDR para el juego (Three.js r128, solo el núcleo: no usa EffectComposer ni addons).
//
//   escena → RT half-float (+ textura de profundidad)
//          → SSAO (oclusión ambiental, medio-res, filtro bilateral)
//          → Bloom (cadena de 13 taps con promedio de Karis + tent 9-tap)
//          → Rayos de sol (dispersión radial con oclusión por profundidad)
//          → Composite (AO + bloom + rayos + corrección de color) → FXAA + nitidez + dither → pantalla
//
// Principios:
//   • El aspecto base NO cambia: el tone mapping ACES, la codificación sRGB y la niebla siguen en los materiales, igual que
//     en el render directo. El RT guarda colores ya codificados (sRGB) en half-float, así que lo que superan los 1.0 (sol, neón,
//     partículas aditivas) conserva su energía y es lo que alimenta al bloom.
//   • Hace realidad los ajustes que el Hub ya tenía y no hacían nada: BloomEffect, SunRaysEffect, blur y la corrección de color
//     (que pasa de un filtro CSS sobre el canvas a hacerse en el shader, con el mismo resultado).
//   • Seguro por diseño: sin WebGL2 / half-float, con un shader roto o con pantalla negra se apaga solo y el juego vuelve al render
//     directo de siempre. Apagarlo a mano: localStorage.setItem('crix_post','off') (o ?post=off en la dirección) y recargar.
//   • Resolución dinámica (setScale) y niveles de calidad (medium / high / ultra) que controla CrixEngine para sostener los FPS.
//
// API:  CrixPost.supported(renderer) → {ok, reason}
//       CrixPost.attach(renderer, opts) → pipeline | null      (opts: { tier, scale })
//       pipeline.render(scene, camera, dt)   pipeline.setLighting(L)   pipeline.setTier(t)   pipeline.setScale(s)
//       pipeline.getStats()   pipeline.dispose()   pipeline.enabled
//       CrixPost.onLighting(canvas, L) → true si el pipeline de ese canvas se encarga de la corrección de color
(function (root) {
  const T = root.THREE;
  if (!T) return;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const num = (v, d) => { v = Number(v); return Number.isFinite(v) ? v : d; };
  const log = (lvl, txt) => { try { if (root.CrixConsole) root.CrixConsole.add(lvl, 'CrixPost', txt); else (lvl === 'error' ? console.error : console.warn)('[CrixPost] ' + txt); } catch (_) {} };

  // ── Niveles de calidad ────────────────────────────────────────────────────────────────────────
  //  ao: muestras de SSAO (0 = sin SSAO) · bloomMips: niveles de la cadena de bloom · rayN: pasos de los rayos · sharpen: nitidez final
  const TIERS = {
    medium: { ao: 0, bloomMips: 4, rayN: 24, sharpen: 0.0 },
    high: { ao: 10, bloomMips: 5, rayN: 32, sharpen: 0.15 },
    ultra: { ao: 16, bloomMips: 6, rayN: 40, sharpen: 0.25 }
  };
  const TIER_ORDER = ['medium', 'high', 'ultra'];

  // ── Shaders ───────────────────────────────────────────────────────────────────────────────────
  const VERT = 'varying vec2 vUv;\nvoid main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const COMMON = [
    'precision highp sampler2D;',   // la lectura de HDR y de profundidad no debe truncarse a lowp (el valor por defecto de sampler2D en GLSL 3.00)
    'vec3 srgbToLin(vec3 c){ c = max(c, vec3(0.0)); return mix(pow(c * 0.9478672986 + vec3(0.0521327014), vec3(2.4)), c * 0.0773993808, vec3(lessThanEqual(c, vec3(0.04045)))); }',
    'vec3 linToSrgb(vec3 c){ c = max(c, vec3(0.0)); return mix(pow(c, vec3(0.41666)) * 1.055 - vec3(0.055), c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308)))); }',
    'float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }',
    'float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }'
  ].join('\n');

  // Profundidad → posición en espacio de vista, sin matriz inversa: uProj = (P00, P11, P22, P32) de la cámara en perspectiva.
  const DEPTH_FNS = [
    'uniform vec4 uProj;',
    'float vz(float d){ return -uProj.w / (d * 2.0 - 1.0 + uProj.z); }',
    'vec3 vp(vec2 uv, float d){ float z = vz(d); vec2 n = uv * 2.0 - 1.0; return vec3(n.x * (-z) / uProj.x, n.y * (-z) / uProj.y, z); }'
  ].join('\n');

  // SSAO estilo SAO (McGuire): muestras en espiral alrededor del píxel, normal reconstruida desde la profundidad.
  const AO_FRAG = [
    'uniform sampler2D tDepth; uniform vec2 uDepthTexel, uFade; uniform float uRadius, uIntensity, uBias, uPxScale, uMaxPx;',
    DEPTH_FNS,
    'varying vec2 vUv;',
    'void main(){',
    '  float d0 = texture2D(tDepth, vUv).x;',
    '  if (d0 >= 0.99999) { gl_FragColor = vec4(1.0); return; }',
    '  vec3 P = vp(vUv, d0);',
    '  float dist = -P.z;',
    '  float fade = 1.0 - smoothstep(uFade.x, uFade.y, dist);',   // el AO es un efecto cercano; lejos la profundidad pierde precisión (bandas en el suelo)
    '  if (fade <= 0.0) { gl_FragColor = vec4(1.0); return; }',
    '  vec2 e = uDepthTexel;',
    '  vec2 uvl = vUv - vec2(e.x, 0.0), uvr = vUv + vec2(e.x, 0.0), uvd = vUv - vec2(0.0, e.y), uvu = vUv + vec2(0.0, e.y);',
    '  vec3 Pl = vp(uvl, texture2D(tDepth, uvl).x), Pr = vp(uvr, texture2D(tDepth, uvr).x);',
    '  vec3 Pd = vp(uvd, texture2D(tDepth, uvd).x), Pu = vp(uvu, texture2D(tDepth, uvu).x);',
    '  vec3 dx = abs(Pr.z - P.z) < abs(P.z - Pl.z) ? (Pr - P) : (P - Pl);',
    '  vec3 dy = abs(Pu.z - P.z) < abs(P.z - Pd.z) ? (Pu - P) : (P - Pd);',
    '  vec3 N = normalize(cross(dx, dy));',
    '  if (dot(N, -normalize(P)) < 0.0) N = -N;',
    '  float ssR = min(uRadius * uPxScale / dist, uMaxPx);',
    '  if (ssR < 1.0) { gl_FragColor = vec4(1.0); return; }',
    '  float R2 = uRadius * uRadius;',
    '  float rnd = ign(gl_FragCoord.xy) * 6.28318530718;',
    '  float sum = 0.0, bias = uBias + dist * 0.0015;',
    '  for (int i = 0; i < AO_N; i++) {',
    '    float a = (float(i) + 0.5) / float(AO_N);',
    '    float ang = a * AO_TURNS * 6.28318530718 + rnd;',
    '    vec2 uvS = vUv + vec2(cos(ang), sin(ang)) * (ssR * a) * uDepthTexel;',
    '    float ds = texture2D(tDepth, uvS).x;',
    '    if (ds >= 0.99999) continue;',
    '    vec3 v = vp(uvS, ds) - P;',
    '    float vv = dot(v, v), vn = dot(v, N);',
    '    float f = max(R2 - vv, 0.0);',
    '    sum += f * f * f * max((vn - bias) / (0.01 + vv), 0.0);',
    '  }',
    '  float R6 = R2 * R2 * R2;',
    '  float A = max(0.0, 1.0 - sum * uIntensity * (5.0 / R6) / float(AO_N));',
    '  gl_FragColor = vec4(vec3(mix(1.0, A, fade)), 1.0);',
    '}'
  ].join('\n');

  // Filtro bilateral separable (respeta los bordes de profundidad).
  const BLUR_FRAG = [
    'uniform sampler2D tAO, tDepth; uniform vec2 uDir; uniform float uEdge;',
    DEPTH_FNS,
    'varying vec2 vUv;',
    'void main(){',
    '  float dc = texture2D(tDepth, vUv).x;',
    '  if (dc >= 0.99999) { gl_FragColor = vec4(1.0); return; }',
    '  float zc = vz(dc);',
    '  float sum = texture2D(tAO, vUv).r, wsum = 1.0;',
    '  for (int i = 1; i <= 4; i++) {',
    '    float g = exp(-float(i * i) * 0.18);',
    '    vec2 o = uDir * float(i);',
    '    vec2 u1 = vUv + o, u2 = vUv - o;',
    '    float w1 = g * exp(-abs(vz(texture2D(tDepth, u1).x) - zc) / (-zc) * uEdge);',
    '    float w2 = g * exp(-abs(vz(texture2D(tDepth, u2).x) - zc) / (-zc) * uEdge);',
    '    sum += texture2D(tAO, u1).r * w1 + texture2D(tAO, u2).r * w2; wsum += w1 + w2;',
    '  }',
    '  gl_FragColor = vec4(vec3(sum / wsum), 1.0);',
    '}'
  ].join('\n');

  // Bloom: primer nivel = umbral suave + promedio de Karis (evita luciérnagas) sobre 13 taps.
  const BLOOM_PRE_FRAG = [
    'uniform sampler2D tSrc; uniform vec2 uTexel; uniform vec2 uThr;',   // uThr = (umbral lineal, rodilla)
    'varying vec2 vUv;',
    'vec3 pf(vec2 o){',
    '  vec3 c = min(srgbToLin(texture2D(tSrc, vUv + o * uTexel).rgb), vec3(10.0));',
    '  float br = max(c.r, max(c.g, c.b));',
    '  float knee = uThr.x * uThr.y + 1e-4;',
    '  float soft = clamp(br - uThr.x + knee, 0.0, 2.0 * knee); soft = soft * soft / (4.0 * knee + 1e-4);',
    '  return c * (max(soft, br - uThr.x) / max(br, 1e-4));',
    '}',
    'void main(){',
    '  vec3 a = pf(vec2(-2.0, 2.0)), b = pf(vec2(0.0, 2.0)), c = pf(vec2(2.0, 2.0));',
    '  vec3 d = pf(vec2(-2.0, 0.0)), e = pf(vec2(0.0, 0.0)), f = pf(vec2(2.0, 0.0));',
    '  vec3 g = pf(vec2(-2.0, -2.0)), h = pf(vec2(0.0, -2.0)), i = pf(vec2(2.0, -2.0));',
    '  vec3 j = pf(vec2(-1.0, 1.0)), k = pf(vec2(1.0, 1.0)), l = pf(vec2(-1.0, -1.0)), m = pf(vec2(1.0, -1.0));',
    '  vec3 g0 = (j + k + l + m) * 0.25, g1 = (a + b + d + e) * 0.25, g2 = (b + c + e + f) * 0.25, g3 = (d + e + g + h) * 0.25, g4 = (e + f + h + i) * 0.25;',
    '  float w0 = 0.5 / (1.0 + luma(g0)), w1 = 0.125 / (1.0 + luma(g1)), w2 = 0.125 / (1.0 + luma(g2)), w3 = 0.125 / (1.0 + luma(g3)), w4 = 0.125 / (1.0 + luma(g4));',
    '  gl_FragColor = vec4((g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4), 1.0);',
    '}'
  ].join('\n');

  const BLOOM_DOWN_FRAG = [
    'uniform sampler2D tSrc; uniform vec2 uTexel;',
    'varying vec2 vUv;',
    'vec3 s(vec2 o){ return texture2D(tSrc, vUv + o * uTexel).rgb; }',
    'void main(){',
    '  vec3 a = s(vec2(-2.0, 2.0)), b = s(vec2(0.0, 2.0)), c = s(vec2(2.0, 2.0)), d = s(vec2(-2.0, 0.0)), e = s(vec2(0.0, 0.0)), f = s(vec2(2.0, 0.0));',
    '  vec3 g = s(vec2(-2.0, -2.0)), h = s(vec2(0.0, -2.0)), i = s(vec2(2.0, -2.0)), j = s(vec2(-1.0, 1.0)), k = s(vec2(1.0, 1.0)), l = s(vec2(-1.0, -1.0)), m = s(vec2(1.0, -1.0));',
    '  gl_FragColor = vec4(e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125, 1.0);',
    '}'
  ].join('\n');

  // Subida: up[i] = mezcla(down[i], tent(up[i+1]), scatter). Como es una mezcla (no una suma) la energía se conserva: sirve igual para
  // el bloom (se suma encima con poca fuerza) y para el desenfoque de pantalla (se usa tal cual).
  const BLOOM_UP_FRAG = [
    'uniform sampler2D tLow, tHigh; uniform vec2 uTexel; uniform float uScatter;',
    'varying vec2 vUv;',
    'vec3 s(vec2 o){ return texture2D(tLow, vUv + o * uTexel).rgb; }',
    'void main(){',
    '  vec3 low = (s(vec2(-1.0, 1.0)) + s(vec2(0.0, 1.0)) * 2.0 + s(vec2(1.0, 1.0)) + s(vec2(-1.0, 0.0)) * 2.0 + s(vec2(0.0, 0.0)) * 4.0 + s(vec2(1.0, 0.0)) * 2.0 + s(vec2(-1.0, -1.0)) + s(vec2(0.0, -1.0)) * 2.0 + s(vec2(1.0, -1.0))) * (1.0 / 16.0);',
    '  gl_FragColor = vec4(mix(texture2D(tHigh, vUv).rgb, low, uScatter), 1.0);',
    '}'
  ].join('\n');

  // Rayos de sol: dispersión radial hacia la posición del sol en pantalla; solo emite el cielo (profundidad 1) y la geometría tapa.
  const RAYS_FRAG = [
    'uniform sampler2D tScene, tDepth; uniform vec2 uSun; uniform float uDensity, uDecay, uWeight, uThr;',
    'varying vec2 vUv;',
    'void main(){',
    '  vec2 delta = (uSun - vUv) * (uDensity / float(RAY_N));',
    '  vec2 uv = vUv + delta * ign(gl_FragCoord.xy);',
    '  float illum = 1.0; vec3 acc = vec3(0.0);',
    '  for (int i = 0; i < RAY_N; i++) {',
    '    uv += delta;',
    '    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;',
    '    if (texture2D(tDepth, uv).x >= 0.99999) {',
    '      vec3 c = srgbToLin(texture2D(tScene, uv).rgb);',
    '      acc += c * smoothstep(uThr, uThr + 0.9, luma(c)) * illum;',
    '    }',
    '    illum *= uDecay;',
    '  }',
    '  gl_FragColor = vec4(acc * (uWeight / float(RAY_N)), 1.0);',
    '}'
  ].join('\n');

  // Composite: todo en lineal; el resultado se vuelve a codificar a sRGB y recibe la corrección de color (igual que el filtro CSS
  // brightness → contrast → saturate que reemplaza, con recorte entre cada paso).
  const COMP_FRAG = [
    'uniform sampler2D tScene, tAO, tBloom, tRays;',
    'uniform float uAO, uBloom, uRays, uBlurMix, uBright, uContrast, uSat; uniform vec3 uRaysCol;',
    'varying vec2 vUv;',
    'void main(){',
    '  vec3 c = texture2D(tScene, vUv).rgb;',
    '#ifdef USE_BLUR',
    '  c = mix(c, linToSrgb(texture2D(tBloom, vUv).rgb), uBlurMix);',
    '#endif',
    '  vec3 lin = srgbToLin(c);',
    '#ifdef USE_AO',
    '  lin *= mix(1.0, texture2D(tAO, vUv).r, uAO);',
    '#endif',
    '#if defined(USE_BLOOM) && !defined(USE_BLUR)',
    '  lin += texture2D(tBloom, vUv).rgb * uBloom;',
    '#endif',
    '#ifdef USE_RAYS',
    '  lin += texture2D(tRays, vUv).rgb * uRaysCol * uRays;',
    '#endif',
    '  vec3 o = clamp(linToSrgb(lin), 0.0, 1.0);',
    '#ifdef USE_GRADE',
    '  o = clamp(o * uBright, 0.0, 1.0);',
    '  o = clamp((o - 0.5) * uContrast + 0.5, 0.0, 1.0);',
    '  float l = dot(o, vec3(0.213, 0.715, 0.072));',
    '  o = clamp(mix(vec3(l), o, uSat), 0.0, 1.0);',
    '#endif',
    '  gl_FragColor = vec4(o, 1.0);',
    '}'
  ].join('\n');

  // FXAA 3.11 (calidad) + nitidez limitada al rango local (sin halos) + dither triangular que elimina el banding del cielo.
  const FINAL_FRAG = [
    'uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uSharpen, uTime;',
    'varying vec2 vUv;',
    'vec3 tx(vec2 p){ return texture2D(tSrc, p).rgb; }',
    'float qs(int i){ return i == 0 ? 1.0 : (i == 1 ? 1.5 : (i < 6 ? 2.0 : (i == 6 ? 4.0 : 8.0))); }',
    'vec3 fxaa(vec2 posM){',
    '  vec2 px = uTexel;',
    '  vec3 rgbM = tx(posM);',
    '  float lumaM = luma(rgbM);',
    '  float lumaS = luma(tx(posM + vec2(0.0, -px.y)));',
    '  float lumaE = luma(tx(posM + vec2(px.x, 0.0)));',
    '  float lumaN = luma(tx(posM + vec2(0.0, px.y)));',
    '  float lumaW = luma(tx(posM + vec2(-px.x, 0.0)));',
    '  float rangeMin = min(lumaM, min(min(lumaN, lumaW), min(lumaS, lumaE)));',
    '  float rangeMax = max(lumaM, max(max(lumaN, lumaW), max(lumaS, lumaE)));',
    '  float range = rangeMax - rangeMin;',
    '  if (range < max(0.0312, rangeMax * 0.125)) return rgbM;',
    '  float lumaNW = luma(tx(posM + vec2(-px.x, px.y)));',
    '  float lumaSE = luma(tx(posM + vec2(px.x, -px.y)));',
    '  float lumaNE = luma(tx(posM + vec2(px.x, px.y)));',
    '  float lumaSW = luma(tx(posM + vec2(-px.x, -px.y)));',
    '  float lumaNS = lumaN + lumaS, lumaWE = lumaW + lumaE;',
    '  float subpixRcpRange = 1.0 / range;',
    '  float subpixNSWE = lumaNS + lumaWE;',
    '  float edgeHorz1 = (-2.0 * lumaM) + lumaNS;',
    '  float edgeVert1 = (-2.0 * lumaM) + lumaWE;',
    '  float lumaNESE = lumaNE + lumaSE, lumaNWNE = lumaNW + lumaNE, lumaNWSW = lumaNW + lumaSW, lumaSWSE = lumaSW + lumaSE;',
    '  float edgeHorz2 = (-2.0 * lumaE) + lumaNESE;',
    '  float edgeVert2 = (-2.0 * lumaN) + lumaNWNE;',
    '  float edgeHorz3 = (-2.0 * lumaW) + lumaNWSW;',
    '  float edgeVert3 = (-2.0 * lumaS) + lumaSWSE;',
    '  float edgeHorz4 = (abs(edgeHorz1) * 2.0) + abs(edgeHorz2);',
    '  float edgeVert4 = (abs(edgeVert1) * 2.0) + abs(edgeVert2);',
    '  float edgeHorz = abs(edgeHorz3) + edgeHorz4;',
    '  float edgeVert = abs(edgeVert3) + edgeVert4;',
    '  float subpixNWSWNESE = lumaNWSW + lumaNESE;',
    '  float lengthSign = px.x;',
    '  bool horzSpan = edgeHorz >= edgeVert;',
    '  float subpixA = subpixNSWE * 2.0 + subpixNWSWNESE;',
    '  if (!horzSpan) lumaN = lumaW;',
    '  if (!horzSpan) lumaS = lumaE;',
    '  if (horzSpan) lengthSign = px.y;',
    '  float subpixB = (subpixA * (1.0 / 12.0)) - lumaM;',
    '  float gradientN = lumaN - lumaM, gradientS = lumaS - lumaM;',
    '  float lumaNN = lumaN + lumaM, lumaSS = lumaS + lumaM;',
    '  bool pairN = abs(gradientN) >= abs(gradientS);',
    '  float gradient = max(abs(gradientN), abs(gradientS));',
    '  if (pairN) lengthSign = -lengthSign;',
    '  float subpixC = clamp(abs(subpixB) * subpixRcpRange, 0.0, 1.0);',
    '  vec2 posB = posM;',
    '  vec2 offNP = vec2(horzSpan ? px.x : 0.0, horzSpan ? 0.0 : px.y);',
    '  if (!horzSpan) posB.x += lengthSign * 0.5;',
    '  if (horzSpan) posB.y += lengthSign * 0.5;',
    '  vec2 posN = posB - offNP;',
    '  vec2 posP = posB + offNP;',
    '  float subpixD = ((-2.0) * subpixC) + 3.0;',
    '  float lumaEndN = luma(tx(posN));',
    '  float subpixE = subpixC * subpixC;',
    '  float lumaEndP = luma(tx(posP));',
    '  if (!pairN) lumaNN = lumaSS;',
    '  float gradientScaled = gradient * 0.25;',
    '  float lumaMM = lumaM - lumaNN * 0.5;',
    '  float subpixF = subpixD * subpixE;',
    '  bool lumaMLTZero = lumaMM < 0.0;',
    '  lumaEndN -= lumaNN * 0.5; lumaEndP -= lumaNN * 0.5;',
    '  bool doneN = abs(lumaEndN) >= gradientScaled, doneP = abs(lumaEndP) >= gradientScaled;',
    '  if (!doneN) posN -= offNP * 1.5;',
    '  if (!doneP) posP += offNP * 1.5;',
    '  bool doneNP = (!doneN) || (!doneP);',
    '  for (int i = 2; i < 12; i++) {',
    '    if (!doneNP) break;',
    '    if (!doneN) lumaEndN = luma(tx(posN.xy)) - lumaNN * 0.5;',
    '    if (!doneP) lumaEndP = luma(tx(posP.xy)) - lumaNN * 0.5;',
    '    doneN = abs(lumaEndN) >= gradientScaled; doneP = abs(lumaEndP) >= gradientScaled;',
    '    if (!doneN) posN -= offNP * qs(i);',
    '    if (!doneP) posP += offNP * qs(i);',
    '    doneNP = (!doneN) || (!doneP);',
    '  }',
    '  float dstN = horzSpan ? (posM.x - posN.x) : (posM.y - posN.y);',
    '  float dstP = horzSpan ? (posP.x - posM.x) : (posP.y - posM.y);',
    '  bool goodSpanN = (lumaEndN < 0.0) != lumaMLTZero;',
    '  bool goodSpanP = (lumaEndP < 0.0) != lumaMLTZero;',
    '  float spanLengthRcp = 1.0 / (dstP + dstN);',
    '  bool directionN = dstN < dstP;',
    '  float dst = min(dstN, dstP);',
    '  bool goodSpan = directionN ? goodSpanN : goodSpanP;',
    '  float subpixG = subpixF * subpixF;',
    '  float pixelOffset = (dst * (-spanLengthRcp)) + 0.5;',
    '  float subpixH = subpixG * 0.75;',
    '  float pixelOffsetSubpix = max(goodSpan ? pixelOffset : 0.0, subpixH);',
    '  vec2 posF = posM;',
    '  if (!horzSpan) posF.x += pixelOffsetSubpix * lengthSign;',
    '  if (horzSpan) posF.y += pixelOffsetSubpix * lengthSign;',
    '  return tx(posF);',
    '}',
    'void main(){',
    '  vec3 col = fxaa(vUv);',
    '  if (uSharpen > 0.001) {',
    '    vec3 n = tx(vUv + vec2(0.0, uTexel.y)), s = tx(vUv - vec2(0.0, uTexel.y)), e = tx(vUv + vec2(uTexel.x, 0.0)), w = tx(vUv - vec2(uTexel.x, 0.0));',
    '    vec3 mn = min(min(n, s), min(e, w)), mx = max(max(n, s), max(e, w));',
    '    col = clamp(col + (col - (n + s + e + w) * 0.25) * uSharpen, min(mn, col), max(mx, col));',
    '  }',
    '  float nz = ign(gl_FragCoord.xy + uTime * 61.0) + ign(gl_FragCoord.yx + uTime * 37.0) - 1.0;',
    '  gl_FragColor = vec4(clamp(col + nz / 255.0, 0.0, 1.0), 1.0);',
    '}'
  ].join('\n');

  // ── Soporte ───────────────────────────────────────────────────────────────────────────────────
  function supported(renderer) {
    try {
      const caps = renderer && renderer.capabilities;
      if (!caps || !caps.isWebGL2) return { ok: false, reason: 'sin WebGL2' };
      const ex = renderer.extensions, has = n => { try { return !!(ex.has ? ex.has(n) : ex.get(n)); } catch (_) { return false; } };
      if (!has('EXT_color_buffer_float') && !has('EXT_color_buffer_half_float')) return { ok: false, reason: 'el dispositivo no puede dibujar en half-float' };
      if (!T.WebGLRenderTarget || !T.DepthTexture || !T.HalfFloatType) return { ok: false, reason: 'Three.js sin render targets' };
      if ((caps.maxTextureSize || 0) < 2048) return { ok: false, reason: 'textura máxima muy chica' };
      return { ok: true, reason: '' };
    } catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
  }

  function prefTier() {
    let v = '';
    try { v = String(new URLSearchParams(location.search).get('post') || localStorage.getItem('crix_post') || '').toLowerCase(); } catch (_) {}
    return v;
  }

  // ── Pipeline ──────────────────────────────────────────────────────────────────────────────────
  const BY_CANVAS = new WeakMap();   // canvas → pipeline activo
  const LAST_L = new WeakMap();      // canvas → últimos ajustes de iluminación (para un pipeline que se cree después)

  function attach(renderer, opts) {
    opts = opts || {};
    const pref = prefTier();
    if (pref === 'off' || pref === '0' || pref === 'false') return null;
    const sup = supported(renderer);
    if (!sup.ok) { log('warn', 'Post-proceso desactivado (' + sup.reason + '): se usa el render directo.'); return null; }
    let pipe = null;
    try { pipe = createPipeline(renderer, opts); } catch (e) { log('warn', 'No se pudo crear el post-proceso: ' + (e && e.message || e)); return null; }
    if (pipe && renderer.domElement) {
      BY_CANVAS.set(renderer.domElement, pipe);
      const L = LAST_L.get(renderer.domElement);
      if (L) { try { pipe.setLighting(L); renderer.domElement.style.filter = ''; } catch (_) {} }
    }
    return pipe;
  }

  function createPipeline(renderer, opts) {
    const gl = renderer.getContext();
    const S = {
      enabled: true, failed: '', tier: TIER_ORDER.indexOf(opts.tier) >= 0 ? opts.tier : 'high', scale: clamp(num(opts.scale, 1), 0.5, 1),
      w: 0, h: 0, iw: 0, ih: 0, dirtyAlloc: true, frames: 0, time: 0, seq: 0,
      fx: { bloom: false, rays: false, blur: false, ssao: true },
      grade: { b: 1, c: 1, s: 1 }, sunDir: new T.Vector3(0, 1, 0), sunCol: new T.Color(1, 1, 1),
      stats: { passes: 0, cpuMs: 0, sceneCalls: 0, sceneTris: 0, scenePoints: 0, sceneLines: 0 },
      knownPrograms: 0, checkFrames: 0
    };

    // Triángulo de pantalla completa, compartido por todos los pases.
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    geo.setAttribute('uv', new T.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    const cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const passes = {};   // nombre → { scene, mesh, mat }
    const owned = [];    // todo lo que hay que liberar

    function makePass(name, frag, uniforms, defines, extra) {
      const mat = new T.ShaderMaterial(Object.assign({
        uniforms: uniforms, vertexShader: VERT, fragmentShader: COMMON + '\n' + frag, defines: defines || {},
        depthTest: false, depthWrite: false, blending: T.NoBlending, fog: false, lights: false
      }, extra || {}));
      mat.toneMapped = false; mat.name = 'crix-post-' + name;
      const mesh = new T.Mesh(geo, mat); mesh.frustumCulled = false;
      const scene = new T.Scene(); scene.add(mesh);
      passes[name] = { scene, mesh, mat }; owned.push(mat);
      return passes[name];
    }
    const U = (v) => ({ value: v });
    const v2 = (x, y) => new T.Vector2(x, y);

    function runPass(name, target) {
      const p = passes[name]; renderer.setRenderTarget(target || null); renderer.render(p.scene, cam); S.stats.passes++;
    }

    // ── Render targets ──
    const rts = { scene: null, ao: null, ao2: null, ldr: null, rays: null, bloom: [], up: [] };
    function mkRT(w, h, type, depth, srgb) {
      const rt = new T.WebGLRenderTarget(Math.max(2, w | 0), Math.max(2, h | 0), {
        minFilter: T.LinearFilter, magFilter: T.LinearFilter, format: T.RGBAFormat, type: type, depthBuffer: !!depth, stencilBuffer: false, generateMipmaps: false
      });
      rt.texture.generateMipmaps = false;
      // En three r128 el encoding del RT decide cómo codifican los materiales: sRGB = igual que al dibujar en pantalla (el tone mapping
      // ACES y la niebla también quedan dentro del material). En half-float no cambia el formato de almacenamiento.
      if (srgb) rt.texture.encoding = T.sRGBEncoding;
      if (depth) { rt.depthTexture = new T.DepthTexture(Math.max(2, w | 0), Math.max(2, h | 0), T.UnsignedIntType); }
      return rt;
    }
    function freeRTs() {
      [rts.scene, rts.ao, rts.ao2, rts.ldr, rts.rays].concat(rts.bloom, rts.up).forEach(rt => { if (rt) { if (rt.depthTexture) rt.depthTexture.dispose(); rt.dispose(); } });
      rts.scene = rts.ao = rts.ao2 = rts.ldr = rts.rays = null; rts.bloom = []; rts.up = [];
    }
    const tmpV2 = new T.Vector2();
    function alloc() {
      renderer.getDrawingBufferSize(tmpV2);
      const W = Math.max(2, tmpV2.x | 0), H = Math.max(2, tmpV2.y | 0);
      S.w = W; S.h = H; S.iw = Math.max(2, Math.floor(W * S.scale)); S.ih = Math.max(2, Math.floor(H * S.scale));
      freeRTs();
      const tc = TIERS[S.tier];
      rts.scene = mkRT(S.iw, S.ih, T.HalfFloatType, true, true);
      rts.ldr = mkRT(S.iw, S.ih, T.UnsignedByteType, false);
      if (tc.ao > 0) { const aw = Math.max(2, S.iw >> 1), ah = Math.max(2, S.ih >> 1); rts.ao = mkRT(aw, ah, T.UnsignedByteType, false); rts.ao2 = mkRT(aw, ah, T.UnsignedByteType, false); }
      let bw = Math.max(2, S.iw >> 1), bh = Math.max(2, S.ih >> 1);
      for (let i = 0; i < tc.bloomMips; i++) { rts.bloom.push(mkRT(bw, bh, T.HalfFloatType, false)); bw = Math.max(2, bw >> 1); bh = Math.max(2, bh >> 1); if (bw <= 2 && bh <= 2) break; }
      for (let i = 0; i < rts.bloom.length - 1; i++) rts.up.push(mkRT(rts.bloom[i].width, rts.bloom[i].height, T.HalfFloatType, false));
      rts.rays = mkRT(Math.max(2, S.iw >> 2), Math.max(2, S.ih >> 2), T.HalfFloatType, false);
      S.dirtyAlloc = false;
    }

    // ── Materiales ──
    const aoDef = () => ({ AO_N: TIERS[S.tier].ao || 8, AO_TURNS: (TIERS[S.tier].ao >= 16 ? '5.0' : '7.0') });
    makePass('ao', AO_FRAG, { tDepth: U(null), uDepthTexel: U(v2(1, 1)), uProj: U(new T.Vector4(1, 1, -1, -1)), uRadius: U(1.6), uIntensity: U(1.0), uBias: U(0.04), uPxScale: U(500), uMaxPx: U(120), uFade: U(v2(24, 65)) }, { AO_N: 12, AO_TURNS: '7.0' });
    makePass('blurH', BLUR_FRAG, { tAO: U(null), tDepth: U(null), uDir: U(v2(0, 0)), uEdge: U(60), uProj: U(new T.Vector4(1, 1, -1, -1)) });
    makePass('blurV', BLUR_FRAG, { tAO: U(null), tDepth: U(null), uDir: U(v2(0, 0)), uEdge: U(60), uProj: U(new T.Vector4(1, 1, -1, -1)) });
    makePass('bloomPre', BLOOM_PRE_FRAG, { tSrc: U(null), uTexel: U(v2(1, 1)), uThr: U(v2(0.9, 0.5)) });
    makePass('bloomDown', BLOOM_DOWN_FRAG, { tSrc: U(null), uTexel: U(v2(1, 1)) });
    makePass('bloomUp', BLOOM_UP_FRAG, { tLow: U(null), tHigh: U(null), uTexel: U(v2(1, 1)), uScatter: U(0.7) });
    makePass('rays', RAYS_FRAG, { tScene: U(null), tDepth: U(null), uSun: U(v2(0.5, 0.5)), uDensity: U(0.95), uDecay: U(0.965), uWeight: U(1.4), uThr: U(0.35) }, { RAY_N: 32 });
    const compU = { tScene: U(null), tAO: U(null), tBloom: U(null), tRays: U(null), uAO: U(0.85), uBloom: U(0.06), uRays: U(0.35), uBlurMix: U(0.85), uBright: U(1), uContrast: U(1), uSat: U(1), uRaysCol: U(new T.Color(1, 1, 1)) };
    makePass('comp', COMP_FRAG, compU, {});
    makePass('final', FINAL_FRAG, { tSrc: U(null), uTexel: U(v2(1, 1)), uSharpen: U(0), uTime: U(0) });
    const finalU = passes.final.mat.uniforms;

    // ── Estado derivado de los ajustes del mapa ──
    function setLighting(L) {
      L = L || {};
      const el = clamp(num(L.sunElevation, 55), 2, 89) * Math.PI / 180, az = num(L.sunAzimuth, 35) * Math.PI / 180;
      S.sunDir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
      const warm = clamp((28 - el * 180 / Math.PI) / 28, 0, 1);
      S.sunCol.setRGB(1, 0.96 - 0.3 * warm, 0.9 - 0.55 * warm);
      S.fx.bloom = !!L.bloom; S.fx.rays = !!L.sunRays; S.fx.blur = !!L.blur; S.fx.ssao = L.ssao !== false;
      S.grade.b = Math.max(0, num(L.colorBrightness, 1)); S.grade.c = Math.max(0, 1 + num(L.colorContrast, 0)); S.grade.s = Math.max(0, num(L.colorSaturation, 1));
      if (!S.enabled) cssFilter();
    }
    function gradeNeutral() { return Math.abs(S.grade.b - 1) < 0.01 && Math.abs(S.grade.c - 1) < 0.01 && Math.abs(S.grade.s - 1) < 0.01; }
    function cssFilter() {   // si el pipeline se apaga, la corrección de color vuelve a ser un filtro CSS (como antes)
      try { const cv = renderer.domElement; if (cv) cv.style.filter = gradeNeutral() ? '' : 'brightness(' + S.grade.b + ') contrast(' + S.grade.c + ') saturate(' + S.grade.s + ')'; } catch (_) {}
    }

    // ── Render ──
    const sv = new T.Vector3();
    function sunScreen(camera) {   // posición del sol en pantalla [0..1] y cuánto se ve (de frente a la cámara)
      sv.copy(S.sunDir).transformDirection(camera.matrixWorldInverse);
      if (sv.z >= -0.02) return null;
      const pe = camera.projectionMatrix.elements, w = -sv.z, nx = pe[0] * sv.x / w, ny = pe[5] * sv.y / w;
      const edge = 1 - clamp((Math.max(Math.abs(nx), Math.abs(ny)) - 1.0) / 0.9, 0, 1), face = clamp((-sv.z - 0.02) / 0.3, 0, 1);
      return { u: nx * 0.5 + 0.5, v: ny * 0.5 + 0.5, vis: edge * face };
    }

    function direct(scene, camera) { renderer.setRenderTarget(null); renderer.render(scene, camera); }

    function renderPost(scene, camera, dt) {
      const t0 = performance.now();
      S.stats.passes = 0; S.time += dt || 0.016;
      renderer.getDrawingBufferSize(tmpV2);
      if (S.dirtyAlloc || (tmpV2.x | 0) !== S.w || (tmpV2.y | 0) !== S.h) alloc();
      const tc = TIERS[S.tier], persp = !!camera.isPerspectiveCamera, neutral = !!S.neutral;
      const autoClear = renderer.autoClear;
      // 1. Escena → HDR (con la profundidad en una textura)
      renderer.setRenderTarget(rts.scene); renderer.autoClear = true;
      renderer.render(scene, camera);
      const inf = renderer.info.render; S.stats.sceneCalls = inf.calls; S.stats.sceneTris = inf.triangles; S.stats.scenePoints = inf.points; S.stats.sceneLines = inf.lines;
      renderer.autoClear = false;
      const depthTex = rts.scene.depthTexture, pe = camera.projectionMatrix.elements;

      // 2. SSAO
      const aoOn = !neutral && persp && tc.ao > 0 && S.fx.ssao && !!rts.ao;
      if (aoOn) {
        const P = passes.ao, u = P.mat.uniforms, aw = rts.ao.width, ah = rts.ao.height;
        const df = aoDef(); P.mat.defines.AO_N = df.AO_N; P.mat.defines.AO_TURNS = df.AO_TURNS;
        if (P._n !== df.AO_N) { P._n = df.AO_N; P.mat.needsUpdate = true; }
        u.tDepth.value = depthTex; u.uDepthTexel.value.set(1 / rts.scene.width, 1 / rts.scene.height); u.uProj.value.set(pe[0], pe[5], pe[10], pe[14]);
        u.uPxScale.value = rts.scene.height * pe[5] * 0.5; u.uMaxPx.value = rts.scene.height * 0.12;
        runPass('ao', rts.ao);
        const bh = passes.blurH.mat.uniforms, bv = passes.blurV.mat.uniforms;
        bh.tAO.value = rts.ao.texture; bh.tDepth.value = depthTex; bh.uDir.value.set(1 / aw, 0); bh.uProj.value.set(pe[0], pe[5], pe[10], pe[14]);
        runPass('blurH', rts.ao2);
        bv.tAO.value = rts.ao2.texture; bv.tDepth.value = depthTex; bv.uDir.value.set(0, 1 / ah); bv.uProj.value.set(pe[0], pe[5], pe[10], pe[14]);
        runPass('blurV', rts.ao);
      }

      // 3. Bloom (también sirve para el desenfoque de pantalla)
      const nb = rts.bloom.length, bloomOn = !neutral && nb >= 2, blurOn = bloomOn && S.fx.blur;
      if (bloomOn) {
        const pre = passes.bloomPre.mat.uniforms;
        pre.tSrc.value = rts.scene.texture; pre.uTexel.value.set(1 / rts.scene.width, 1 / rts.scene.height);
        if (blurOn) pre.uThr.value.set(0, 0); else if (S.fx.bloom) pre.uThr.value.set(0.82, 0.6); else pre.uThr.value.set(1.0, 0.5);
        runPass('bloomPre', rts.bloom[0]);
        const dn = passes.bloomDown.mat.uniforms;
        for (let i = 1; i < nb; i++) { dn.tSrc.value = rts.bloom[i - 1].texture; dn.uTexel.value.set(1 / rts.bloom[i - 1].width, 1 / rts.bloom[i - 1].height); runPass('bloomDown', rts.bloom[i]); }
        const up = passes.bloomUp.mat.uniforms;
        for (let i = nb - 2; i >= 0; i--) {
          const low = i === nb - 2 ? rts.bloom[i + 1] : rts.up[i + 1];
          up.tLow.value = low.texture; up.tHigh.value = rts.bloom[i].texture; up.uTexel.value.set(1 / low.width, 1 / low.height); up.uScatter.value = blurOn ? 0.88 : 0.72;
          runPass('bloomUp', rts.up[i]);
        }
      }

      // 4. Rayos de sol
      // La variante del shader (USE_RAYS) depende solo del ajuste del mapa, no de si el sol está a la vista: así no se recompila al girar la cámara.
      const raysOn = !neutral && persp && S.fx.rays && !!rts.rays;
      let ss = null, raysVis = 0;
      if (raysOn) ss = sunScreen(camera);
      if (raysOn && ss && ss.vis > 0.01) {
        raysVis = ss.vis;
        const P = passes.rays, u = P.mat.uniforms;
        if (P._n !== tc.rayN) { P._n = tc.rayN; P.mat.defines.RAY_N = tc.rayN; P.mat.needsUpdate = true; }
        u.tScene.value = rts.scene.texture; u.tDepth.value = depthTex; u.uSun.value.set(ss.u, ss.v);
        runPass('rays', rts.rays);
      }

      // 5. Composite → LDR
      const cm = passes.comp.mat, cu = cm.uniforms, d = cm.defines;
      const want = { USE_AO: aoOn, USE_BLOOM: bloomOn, USE_BLUR: blurOn, USE_RAYS: raysOn, USE_GRADE: !neutral && !gradeNeutral() };
      let changed = false;
      for (const k in want) { if (!!d[k] !== want[k]) { if (want[k]) d[k] = 1; else delete d[k]; changed = true; } }
      if (changed) cm.needsUpdate = true;
      cu.tScene.value = rts.scene.texture; cu.tAO.value = aoOn ? rts.ao.texture : null; cu.tBloom.value = bloomOn ? rts.up[0].texture : null; cu.tRays.value = raysOn ? rts.rays.texture : null;
      cu.uAO.value = 0.85; cu.uBloom.value = S.fx.bloom ? 0.22 : 0.10; cu.uRays.value = 0.35 * raysVis; cu.uRaysCol.value.copy(S.sunCol);
      cu.uBlurMix.value = 0.85; cu.uBright.value = S.grade.b; cu.uContrast.value = S.grade.c; cu.uSat.value = S.grade.s;
      runPass('comp', rts.ldr);

      // 6. FXAA + nitidez + dither → pantalla
      finalU.tSrc.value = rts.ldr.texture; finalU.uTexel.value.set(1 / rts.ldr.width, 1 / rts.ldr.height);
      finalU.uSharpen.value = neutral ? 0 : tc.sharpen * (S.scale < 0.999 ? 1.6 : 1); finalU.uTime.value = S.time % 100;
      runPass('final', null);
      renderer.autoClear = autoClear;
      S.stats.cpuMs = performance.now() - t0;
    }

    // Comprobaciones de seguridad: shader que no compiló o pantalla negra → se apaga y vuelve el render directo.
    function selfCheck() {
      const progs = (renderer.info && renderer.info.programs) || [];
      for (let i = 0; i < progs.length; i++) {
        const dg = progs[i] && progs[i].diagnostics;
        if (dg && dg.runnable === false) return 'un shader no compiló' + (dg.fragmentShader && dg.fragmentShader.log ? ': ' + String(dg.fragmentShader.log).split('\n')[0] : '');
      }
      if (S.frames === 5 || S.frames === 6 || S.frames === 7) {
        try {
          const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, px = new Uint8Array(4);
          let any = false;
          for (let gx = 1; gx <= 4 && !any; gx++) for (let gy = 1; gy <= 4; gy++) {
            gl.readPixels(Math.floor(W * gx / 5), Math.floor(H * gy / 5), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
            if (px[0] || px[1] || px[2]) { any = true; break; }
          }
          S._black = any ? 0 : (S._black || 0) + 1;
          if (S._black >= 3) return 'la imagen salió negra';
        } catch (_) { /* sin lectura: se omite */ }
      }
      return '';
    }

    // Compara, en un mismo fotograma, el render directo con el del pipeline en modo neutro (sin AO, bloom, rayos ni corrección): deben
    // coincidir (salvo bordes por FXAA). Si no, algo del encoding/tone mapping/niebla no cuadra en esta versión de Three o en este
    // dispositivo → se apaga el post-proceso en vez de mostrar una imagen distinta a la de siempre.
    function readRows() {
      const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, rows = [];
      for (const f of [0.2, 0.4, 0.6, 0.8]) { const b = new Uint8Array(W * 4); gl.readPixels(0, Math.floor(H * f), W, 1, gl.RGBA, gl.UNSIGNED_BYTE, b); rows.push(b); }
      return rows;
    }
    function validate(scene, camera, dt) {
      let A, B;
      try { direct(scene, camera); A = readRows(); S.neutral = true; renderPost(scene, camera, dt); S.neutral = false; B = readRows(); }
      catch (e) { S.neutral = false; if (A && !B) throw e; return true; }   // sin lectura de píxeles: no se puede validar
      const abs = [], lum = (r, i) => 0.2126 * r[i] + 0.7152 * r[i + 1] + 0.0722 * r[i + 2]; let sg = 0;
      for (let r = 0; r < A.length; r++) for (let i = 0; i < A[r].length; i += 20) { const d = lum(B[r], i) - lum(A[r], i); abs.push(Math.abs(d)); sg += d; }
      abs.sort((a, b) => a - b);
      const med = abs[abs.length >> 1] || 0, mean = abs.length ? sg / abs.length : 0;
      S.validation = { median: +med.toFixed(2), meanSigned: +mean.toFixed(2), samples: abs.length };
      if (med > 5 || Math.abs(mean) > 7) { fail('la imagen no coincide con el render directo (mediana ' + med.toFixed(1) + ', sesgo ' + mean.toFixed(1) + ')'); return false; }
      return true;
    }

    function fail(reason) {
      if (!S.enabled) return;
      S.enabled = false; S.failed = reason;
      log('warn', 'Post-proceso apagado (' + reason + '). El juego sigue con el render directo.');
      try { renderer.setRenderTarget(null); renderer.autoClear = true; } catch (_) {}
      cssFilter();
      try { freeRTs(); } catch (_) {}
    }

    function render(scene, camera, dt) {
      if (!S.enabled) { direct(scene, camera); return; }
      try {
        if (S.frames === 3 && !S.validated) {
          S.validated = true; S.frames++;
          if (!validate(scene, camera, dt)) direct(scene, camera);
          return;
        }
        renderPost(scene, camera, dt); S.frames++;
        const why = S.frames <= 8 ? selfCheck() : '';
        if (why) { fail(why); }
      } catch (e) { S.neutral = false; fail('error: ' + (e && e.message || e)); direct(scene, camera); }
    }

    function setTier(t) { if (TIERS[t] && t !== S.tier) { S.tier = t; S.dirtyAlloc = true; } }
    function setScale(s) { s = Math.round(clamp(num(s, 1), 0.5, 1) * 20) / 20; if (Math.abs(s - S.scale) > 1e-6) { S.scale = s; S.dirtyAlloc = true; } }
    function dispose() { try { freeRTs(); owned.forEach(m => m.dispose()); geo.dispose(); } catch (_) {} const was = S.enabled; S.enabled = false; if (renderer.domElement) { if (BY_CANVAS.get(renderer.domElement) === api) BY_CANVAS.delete(renderer.domElement); if (was) cssFilter(); } }
    function getStats() {
      return { enabled: S.enabled, failed: S.failed, tier: S.tier, scale: S.scale, width: S.iw, height: S.ih, passes: S.stats.passes, cpuMs: S.stats.cpuMs,
        sceneCalls: S.stats.sceneCalls, sceneTris: S.stats.sceneTris, scenePoints: S.stats.scenePoints, sceneLines: S.stats.sceneLines, ssao: !!(TIERS[S.tier].ao && S.fx.ssao), bloomMips: rts.bloom.length, grade: gradeNeutral() ? 'neutro' : 'activa', validation: S.validation || null };
    }

    const api = {
      get enabled() { return S.enabled; }, get tier() { return S.tier; }, get scale() { return S.scale; }, tiers: TIER_ORDER.slice(),
      render, setLighting, setTier, setScale, getStats, dispose, fail, direct, isGradeHandled() { return S.enabled; }, _debug() { return { rts, S, passes }; }
    };
    return api;
  }

  // Lo llama applyLightingToScene (index.html): si el pipeline de ese canvas está activo se encarga de los efectos y de la
  // corrección de color; devuelve true para que el filtro CSS de siempre no se aplique encima.
  function onLighting(canvas, L) {
    if (canvas) LAST_L.set(canvas, L);
    const p = canvas && BY_CANVAS.get(canvas);
    if (!p || !p.enabled) return false;
    try { p.setLighting(L); } catch (e) { return false; }
    return true;
  }

  root.CrixPost = { supported, attach, onLighting, TIERS, TIER_ORDER, version: 1 };
})(typeof window !== 'undefined' ? window : globalThis);

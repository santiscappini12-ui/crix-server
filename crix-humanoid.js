// Recorrido de NPC calculado en el servidor: rodea paredes, choca, sube escalones, salta y cae.
// El resultado (puntos con tiempo) viaja en la orden «move», así todos los jugadores lo ven igual.
const worldPhysics = require('./world-physics');
const HW = 0.5, H = 3.05, STEP_UP = 0.7, GRAV = 64.8, DT = 1 / 60, MAX_T = 60;

const over = (b, x, z) => x + HW > b.minX + 1e-4 && x - HW < b.maxX - 1e-4 && z + HW > b.minZ + 1e-4 && z - HW < b.maxZ - 1e-4;
const hit = (boxes, x, y, z) => boxes.find(b => over(b, x, z) && y + H > b.minY + 1e-4 && y < b.maxY - 1e-4);

// A* sobre una grilla de 1 unidad. Si no hay paso, devuelve el camino hasta el punto más cercano.
function route(boxes, from, to, ignoreBelow) {
  const solid = boxes.filter(b => b.maxY > from.y + ignoreBelow && b.minY < from.y + H);
  const blocked = (i, j) => solid.some(b => over(b, from.x + i, from.z + j));
  const gi = Math.round(to.x - from.x), gj = Math.round(to.z - from.z), M = 20;
  const lo = [Math.max(-80, Math.min(0, gi) - M), Math.max(-80, Math.min(0, gj) - M)], hi = [Math.min(80, Math.max(0, gi) + M), Math.min(80, Math.max(0, gj) + M)];
  const h = (i, j) => Math.hypot(gi - i, gj - j), start = { i: 0, j: 0, g: 0, f: h(0, 0), p: null };
  const open = [start], cost = new Map([['0,0', 0]]); let best = start;
  for (let n = 0; open.length && n < 6000; n++) {
    let k = 0; for (let m = 1; m < open.length; m++) if (open[m].f < open[k].f) k = m;
    const c = open.splice(k, 1)[0];
    if (h(c.i, c.j) < h(best.i, best.j)) best = c;
    if (c.i === gi && c.j === gj) break;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const i = c.i + di, j = c.j + dj, key = i + ',' + j, g = c.g + Math.hypot(di, dj);
      if (i < lo[0] || j < lo[1] || i > hi[0] || j > hi[1] || (cost.get(key) <= g) || blocked(i, j) || (di && dj && (blocked(c.i + di, c.j) || blocked(c.i, c.j + dj)))) continue;
      cost.set(key, g); open.push({ i, j, g, f: g + h(i, j), p: c });
    }
  }
  const cells = []; for (let c = best; c; c = c.p) cells.unshift({ x: from.x + c.i, z: from.z + c.j });
  if (best.i === gi && best.j === gj) cells.push({ x: to.x, z: to.z });
  // Se quitan los puntos intermedios cuando hay paso recto.
  const clear = (a, b) => { const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) * 4); for (let s = 1; s <= n; s++) if (hit(solid, a.x + (b.x - a.x) * s / n, from.y + ignoreBelow, a.z + (b.z - a.z) * s / n)) return false; return true; };
  const out = []; for (let a = 0; a < cells.length - 1;) { let b = cells.length - 1; while (b > a + 1 && !clear(cells[a], cells[b])) b--; out.push(cells[b]); a = b; }
  return out;
}

function plan(parts, from, to, opts) {
  const boxes = Object.values(parts).filter(p => p && !p.isNPC && p.type !== 'Spawn' && p.canCollide !== false).map(p => worldPhysics.partBox(p));
  let { x, y, z } = from, vy = opts.jump ? opts.jumpPower : 0, t = 0, air = !!opts.jump;
  const way = opts.speed > 0 ? route(boxes, from, to, opts.jump ? Math.max(STEP_UP, opts.jumpPower * opts.jumpPower / (2 * GRAV)) : STEP_UP + 0.05) : [];
  const raw = [[0, x, y, z]];
  let stuck = 0;
  while (t < MAX_T) {
    while (way.length && Math.hypot(way[0].x - x, way[0].z - z) < 0.05) way.shift();
    if (!way.length && !air && t > 0) break;
    const ox = x, oz = z;
    if (way.length) {
      const dx = way[0].x - x, dz = way[0].z - z, d = Math.hypot(dx, dz), s = Math.min(d, opts.speed * DT);
      for (const [axis, v] of [['x', dx / d * s], ['z', dz / d * s]]) {
        const nx = axis === 'x' ? x + v : x, nz = axis === 'z' ? z + v : z, b = hit(boxes, nx, y, nz);
        if (!b) { x = nx; z = nz; } else if (b.maxY - y <= STEP_UP && !hit(boxes, nx, b.maxY, nz)) { x = nx; z = nz; y = b.maxY; }
      }
    }
    let floor = -Infinity; for (const b of boxes) if (over(b, x, z) && b.maxY <= y + 0.05 && b.maxY > floor) floor = b.maxY;
    if (floor === -Infinity) floor = Math.min(y, opts.baseY);   // sin piso debajo no cae al vacío
    vy -= GRAV * DT; let ny = y + vy * DT;
    if (vy > 0 && hit(boxes, x, ny, z)) { vy = 0; ny = y; }
    if (ny <= floor) { ny = floor; vy = 0; air = false; } else air = true;
    y = ny; t += DT; raw.push([t, x, y, z]);
    stuck = !air && Math.hypot(x - ox, z - oz) < 1e-4 ? stuck + 1 : 0;
    if (stuck > 15) break;
  }
  // Compresión: solo quedan los puntos donde cambia el movimiento.
  const path = [raw[0]]; let a = 0;
  for (let i = 2; i < raw.length; i++) {
    const A = raw[a], B = raw[i], bad = raw.slice(a + 1, i).some(P => { const k = (P[0] - A[0]) / (B[0] - A[0]); return [1, 2, 3].some(c => Math.abs(A[c] + (B[c] - A[c]) * k - P[c]) > 0.05); });
    if (bad) { a = i - 1; path.push(raw[a]); }
  }
  if (raw.length > 1) path.push(raw[raw.length - 1]);
  return { path: path.slice(0, 400).map(p => p.map(v => Math.round(v * 1000) / 1000)), reached: Math.hypot(to.x - x, to.z - z) < 0.3 };
}
module.exports = { plan };

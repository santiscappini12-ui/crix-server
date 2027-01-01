'use strict';
// Política de scripts estricta para la página de Crix. El código de los creadores corre en páginas aparte
// (/game-frame y /script-worker.js) para que no herede esa política.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const read = () => fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8').replace(/\r\n?/g, '\n');
const html = read();

// Huellas de los <script> internos (se calculan al arrancar, así no hay que actualizarlas a mano).
const hashes = [...html.matchAll(/^<script>([\s\S]*?)<\/script>/gm)]
  .map(m => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);

const PAGE_CSP = [
  "script-src 'self' https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/ https://cdn.jsdelivr.net/npm/fflate@0.6.9/umd/index.js https://accounts.google.com/gsi/client blob: 'wasm-unsafe-eval' " + hashes.join(' '),
  "script-src-attr 'unsafe-inline'",   // los botones con onclick="…" de la interfaz
  "object-src 'none'", "base-uri 'self'", "frame-ancestors 'self'",
].join('; ');

const literal = html.match(/const SCRIPT_WORKER_SOURCE = (`[\s\S]*?\n\};`);/);
if (!literal) throw new Error('No se encontró SCRIPT_WORKER_SOURCE en index.html');
const SCRIPT_WORKER = vm.runInNewContext(literal[1], { CrixNames: require('./crix-names.js'), CrixAvatarShared: require('./crix-avatar.js'), JSON });

const SYNTAX_WORKER = `onmessage = e => {
  let error = '';
  try { new Function('env','print','warn','error','workspace','math','task','tonumber','tostring','game','require','localPlayer','gui','time', e.data); }
  catch (err) { error = err.message || 'Error de sintaxis'; }
  postMessage(error);
};`;

// Corre SIEMPRE aislada (cabecera sandbox), también si alguien abre la dirección directamente.
const GAME_FRAME = `<!doctype html><meta charset="utf-8"><script>
addEventListener('message', function run(e) {
  if (e.source !== parent || !e.data || typeof e.data.crixGameHtml !== 'string') return;
  removeEventListener('message', run);
  document.open(); document.write(e.data.crixGameHtml); document.close();
});
parent.postMessage({ crixFrameReady: true }, '*');
</script>`;

module.exports = { PAGE_CSP, SCRIPT_WORKER, SYNTAX_WORKER, GAME_FRAME };

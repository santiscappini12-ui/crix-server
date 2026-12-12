// Punto de entrada: restaura la base y las texturas desde el almacenamiento externo
// (si está configurado) y recién después inicia el servidor.
//
// IMPORTANTE: el puerto se abre ANTES de restaurar. Si la restauración falla, el
// proceso NO se cierra (eso producía "upstream connect error ... Connection refused"
// en el proxy): sigue reintentando y mientras tanto muestra el motivo en pantalla.
// Nunca arranca con una base vacía, para no pisar la copia del bucket.
const http = require('http');
const LR = require('./low-resource');
if (LR.low) {
  // Contenedor pequeño: limitar el heap a ~45 % de la memoria para que el recolector actúe antes de que el sistema mate el proceso.
  try { require('v8').setFlagsFromString('--max-old-space-size=' + Math.max(64, Math.round(LR.memMB * 0.45))); } catch (_) {}
  console.log(`[RECURSOS] Modo ligero: ${LR.memMB} MB de RAM, ${Math.round(LR.cpus * 100) / 100} vCPU`);
}
const persist = require('./persist');

const PORT = process.env.PORT || 3000;
let lastError = null;
let lastDiag = '';
let attempt = 0;

let restoring = true;
const placeholder = http.createServer((req, res) => {
  if (req.url === '/healthz') { res.writeHead(200); return res.end('ok'); }
  res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '10' });
  if (!restoring) return res.end('Crix está iniciando…\n\nDatos restaurados, arrancando el servidor. Recargá en unos segundos.');
  res.end(
    'Crix está iniciando…\n\n' +
    `Intento de restauración #${attempt}\n` +
    (lastError
      ? `Último error: ${lastError}\n\n` + (lastDiag ? `Diagnóstico por destino:\n${lastDiag}\n\n` : '') + (/cap exceeded|Caps & Alerts|403|429/i.test(lastError)
          ? 'Supabase rechazó la conexión (403/429). Revisá en Supabase → Storage → S3 Connection que endpoint, región y claves coincidan con CRIX_S3_*, y que el bucket exista (si usás Storj, también CRIX_STORJ_*). Se reintenta solo.'
          : 'Revisá las variables CRIX_S3_* (y CRIX_STORJ_* si usás Storj): bucket, claves, endpoint, región.')
      : 'Restaurando datos desde el almacenamiento externo.')
  );
});

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function boot() {
  await new Promise((resolve, reject) => {
    placeholder.once('error', reject);
    placeholder.listen(PORT, resolve);
  });
  console.log(`[BOOT] Puerto ${PORT} abierto, restaurando datos…`);

  for (;;) {
    attempt++;
    try {
      await persist.restore();
      lastError = null; lastDiag = '';
      break;
    } catch (err) {
      lastError = err.message;
      try { lastDiag = await persist.diagnose(); if (lastDiag) console.error('[PERSIST] Diagnóstico:\n' + lastDiag); } catch { lastDiag = ''; }
      console.error(`[PERSIST] No se pudieron restaurar los datos (intento ${attempt}):`, err.message);
      console.error('[PERSIST] No arranco con base vacía para no reemplazar la copia del bucket. Reintento con espera creciente (hasta 10 min). Revisá las variables CRIX_S3_*.');
      await sleep(Math.min(15000 * 2 ** (attempt - 1), 600000));
    }
  }

  // NO se cierra el puerto: antes se liberaba y server.js lo volvía a abrir recién después de cargar la base y (con Redis) de
  // esperar hasta 10 s; en ese hueco el proxy respondía "upstream connect error ... Connection refused". Ahora server.js
  // adopta este mismo servidor ya escuchando (ver adoptOrListen en server.js) y el puerto nunca queda cerrado.
  global.__crixPlaceholder = placeholder;
  restoring = false;
  require('./server.js');
}

boot().catch(err => {
  console.error('[BOOT] Error fatal:', err);
  process.exit(1);
});

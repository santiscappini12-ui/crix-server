# Crix

Crix es una plataforma web social de juegos y creación con cuentas compartidas, publicación de mapas, apps HTML y videos, foros y juego multijugador con Node.js, Express y Socket.IO. La interfaz también se puede instalar como una aplicación web progresiva (PWA).

## Ejecutar localmente

Se necesita Node.js 22 o 24. La instalación incluye `isolated-vm`, que compila un módulo nativo; en Windows puede requerir las herramientas de compilación de C++ de Visual Studio.

```bash
npm install
npm start
```

Abrí `http://localhost:3000`.

## Apps con archivos y carpetas (tipo repositorio)

Una app de Crix ya no tiene que ser un solo HTML: puede ser un árbol de archivos (`index.html`, `css/`, `js/`, `img/`, sonidos, JSON, WASM, fuentes, módulos ES…) que sirve el propio servidor de Crix. Las apps viejas de un solo HTML siguen funcionando; al abrirlas en el editor aparecen como `index.html` y, al guardar, pasan a ser archivos.

**Editor** (✏️ Editar en una app): árbol de carpetas, editor de texto con pestañas de archivo (Tab indenta, Ctrl+S guarda), vista previa de imágenes/audio/video, y botones para 📄 archivo nuevo, 📁 carpeta, ⬆ subir archivos, ⬆ subir una carpeta entera, 🗜 importar ZIP (sirve el ZIP de un repo de GitHub: se quita la carpeta raíz), ⬇ descargar todo en un ZIP, ✏️ renombrar/mover, 🗑 borrar, ⭐ elegir el HTML de entrada y ▶ probar. También se puede arrastrar archivos o un ZIP sobre el editor, y subir un `.zip` desde «Subir» para crear una app nueva.

**Cómo se guarda y se sirve**
- Los archivos viven en disco (`<datos>_apps/<id>/<ruta>`) con copia en el bucket (`apps/<id>/<ruta>`), igual que texturas y sonidos. El mapa solo guarda el índice: `appFiles = { 'js/main.js': { s: bytes, m: ms } }` y `appEntry` (el HTML de entrada; por defecto `index.html`). Los clientes no pueden pisar ese índice con `POST /api/maps`.
- Al jugar, el cliente pide `POST /api/maps/:id/app-ticket` y abre `/appfs/<id>/<sello>/<entrada>` en el iframe. El sello es un HMAC (app + cuenta + vencimiento 6 h), válido en cualquier instancia; así las **rutas relativas** (`css/estilo.css`, `./lib/util.js`, `fetch('data/nivel.json')`) funcionan sin cabeceras ni cookies. Cada vez se vuelven a comprobar privacidad, ban y +18.
- Seguridad: el iframe sigue sin `allow-same-origin` y cada respuesta lleva `Content-Security-Policy: sandbox …`, así que el código de la app corre en un origen aislado (sin sesión ni cookies de Crix), también si alguien abre la dirección directamente. Responde con `Access-Control-Allow-Origin: *` para que funcionen módulos ES, `fetch` y fuentes.
- `window.Crix` (salas, estado, guardado, ranking, `Crix.device`) se inyecta en cada `.html` que sirve el servidor (`crix-app-sdk.js`).

**API** (autor/equipo): `GET /api/maps/:id/files` · `GET|PUT|DELETE /api/maps/:id/files/<ruta>` (`?dir=1` borra una carpeta) · `POST /api/maps/:id/files-move {from,to}` · `POST /api/maps/:id/files-import[?replace=1]` (cuerpo = ZIP) · `GET /api/maps/:id/files.zip` (también si el creador habilitó ver el código) · `PUT /api/maps/:id/app-entry {entry}`. La página pública de código (`/juego/:id/codigo`) incluye los archivos de texto.

**Límites** (variables de entorno): `CRIX_MAX_APPFILE_MB` (25 por archivo), `CRIX_MAX_APP_MB` (100 por app), `CRIX_MAX_APP_FILES` (1000 archivos). `CRIX_APP_SECRET` fija el secreto de los sellos (si falta, se genera y se guarda en la base). Pruebas: `npm run test:appfiles`.

## Modelos con huesos y StarterCharacter

- **Importar 3D** con un archivo que trae huesos lo deja en el Mundo como un Model normal (pieza `Rig`, con su propio esqueleto). Si el esqueleto parece humanoide, el Model ya trae un **Cuerpo**.
- Sus animaciones aparecen en el **🎞 Animador** como «Modelo · Clip» (pistas por hueso) y se usan con `game.animate(id)`.
- Para que sea el personaje de los jugadores: el Model tiene que tener un **Cuerpo**, llamarse **StarterCharacter** y estar en **StarterPlayer** (o ScriptsJugador). La propiedad **Accesorios de cada jugador** del Model muestra u oculta los accesorios.
- En las propiedades del Model se elige qué animación va en Quieto, Caminar, Correr, Saltar y Caer. En «Automática» se usa la que se llame así (idle, walk, run, jump, fall o en español). Un humanoide sin walk ni run usa el movimiento normal del avatar.

## Modo realista dentro del juego

Dentro de los juegos 3D (no en los menús ni en el editor de avatar) Crix se ve más realista, sin cambiar personajes ni accesorios:

- Tone mapping cinematográfico ACES, sol más marcado y relleno más suave, sombras de 4096 px y filtrado anisotrópico 16×.
- El avatar (jugador local y remotos) y los accesorios usan materiales PBR (rugosidad, barniz, reflejos del cielo) con los mismos colores y formas, y reciben sombras.
- Viñeteado de cámara suave.
- Para volver al aspecto anterior: `localStorage.setItem('crix_cine','off')` (sin tone mapping) o `localStorage.setItem('crix_gfx','high')` (sombras 2048) y recargar.


## Pisadas y salto

`crix-steps.js` genera con Web Audio (sin archivos de audio) pisadas realistas y bajitas, y un sonido de salto y aterrizaje. Cada pisada mezcla un roce filtrado y un golpe grave, con variación al azar y pie izquierdo/derecho alternados. En modo automático el sonido cambia según el `material` de la pieza que se pisa (pasto, arena, madera, piedra, metal, suave). Las pisadas de otros jugadores suenan más bajas con la distancia y paneadas según de qué lado están.

Se configuran **por juego, desde el Hub**: *Configuración del juego → 🦶 Pisadas y salto* (pisadas on/off, salto y aterrizaje on/off, pisadas de los otros jugadores on/off, volumen —30 por defecto— y tipo de sonido, automático o fijo, con botón ▶ Probar sonido). Se guardan con el mapa (💾) y valen para todos los jugadores de ese juego. Los campos son `stepsOn`, `jumpOn`, `stepsOthers`, `stepVol` y `stepStyle` dentro de los ajustes del mapa; el asistente del Hub también los puede editar.

## Chat de voz cifrado de las partidas

Los juegos y apps con sala pueden tener chat de voz. **Lo activa o desactiva el creador** (casilla «🎙️ Activar el chat de voz en las partidas» al publicar; se guarda como `voiceChat` en el juego, por defecto apagado). Solo lo cambia el dueño o un admin: quien colabora no. Si lo apaga, la voz se corta en las partidas en curso; si lo enciende, el botón 🎙️ aparece al momento. Los juegos clasificados «Para niños» no pueden tenerlo.

**Cómo se usa:** dentro de la partida aparece el botón 🎙️ Voz → «Unirme a la voz» (entrás solo escuchando) → el micrófono lo prendés y apagás vos con el botón 🎤 (o apretando **V** una vez para prender y otra para apagar); mientras está prendido el botón se pone rojo y dice **MIC ACTIVO**. Solo se manda audio cuando hablás. Hace falta tener cuenta; hasta 16 personas por sala; quien bloqueaste (o te bloqueó) no te oye ni lo oís. Podés silenciar a alguien solo para vos (🔈/🔇) y denunciar su voz (🚩).

**Cifrado (de punta a punta)** — `crix-voice-core.js` (el mismo archivo corre en el navegador y en Node):
- Cada sesión de voz de una partida tiene una clave aleatoria que genera quien entra primero y se reparte entre los miembros cifrada con ECDH P-256 efímero + AES-GCM. **El servidor nunca la ve**: solo retransmite sobres cifrados y reparte claves públicas.
- Cada paquete de 100 ms (µ-law, 12 kHz) se cifra con AES-256-GCM con una clave derivada por ventana de 60 s (HKDF). Los datos autenticados atan el paquete a la partida, a quién habla, al número de paquete y a la ventana: no se puede suplantar ni reordenar.
- Solo reciben audio los miembros de la voz de **esa** sala (quien está en la partida pero no entró a la voz no oye nada). Al quedar vacía la sala, la próxima sesión usa otra clave.
- Cada miembro ve un **código de seguridad** (ej. `D62-E78`) que tiene que ser igual para todos; si alguien ve otro, la clave fue interceptada. Es la defensa contra un servidor que cambie claves públicas; sin comparar el código, la confianza en ese punto es la misma que en el chat privado E2EE.

**Denunciar la voz** (🚩 en la lista de la voz, `type:'voice'` en `/api/reports`):
- El audio de **esa persona** de los últimos ≤ 30 s se descifra un momento en el dispositivo de quien denuncia y llega a Crix **sellado con la clave pública de moderación**: solo se entregan las claves de las ventanas del clip, nunca la clave de la partida, y nada más de la partida sale.
- El servidor comprueba que el clip sea real: cada paquete que retransmite lleva un sello HMAC (quién lo mandó y cuándo). Un clip inventado, alterado, atribuido a otra persona, de hace más de 10 minutos o de alguien que no estuvo en esa voz se rechaza.
- El clip se guarda **cifrado** en `voice-reports/` (y en el bucket si hay persistencia) y se manda como adjunto `voz-<id>.crixvoice.json` al mail de denuncias. Se borra a los 7 días de resolverse la denuncia o a los 30 si nadie la revisó.
- Un admin lo escucha en **Denuncias → 🎧 Escuchar**: se descifra en memoria y no se guarda descifrado. Cada apertura queda registrada en la denuncia (`voiceAccess`).

**Clave de moderación:**
- Sin configurar nada, el servidor genera una y la guarda en la base de datos (puede abrir clips denunciados; solo esos). Se avisa en el log.
- Recomendado: `node tools/gen-voice-mod-key.js` y poner la **pública** en `CRIX_VOICE_MOD_PUBLIC_KEY`. La privada se guarda fuera del servidor; el admin elige el archivo en «Escuchar» (se descifra en su navegador) o usa `node tools/open-voice-clip.js clip.json privada.json` para sacar un WAV. Si preferís que el panel abra directo, poné también `CRIX_VOICE_MOD_PRIVATE_KEY`.
- `CRIX_VOICE_SECRET`: secreto de los sellos del servidor (obligatorio en varias instancias para que verifiquen igual; si falta se genera uno y se guarda en la base de datos).

**Eventos de Socket.IO** (viajan como el resto de eventos de sala, también entre instancias): `voice_join`, `voice_ready`, `voice_key_req`, `voice_key_give`, `voice_frame`, `voice_leave` (cliente → servidor) y `voice_member`, `voice_frame`, `voice_closed`, `voice_available` (servidor → cliente). `join_ack` trae `voice: true|false`. `GET /api/voice/config` devuelve la clave pública de moderación.

**Pruebas:** `npm run test:voice` (cifrado, claves, relevo solo a miembros, bloqueos, límites, apagado por el creador, validación y apertura de denuncias).

## Reconexión en partida

Si el socket se corta en plena partida (cambio de WiFi a datos, túnel, pestaña dormida, bloqueo breve del servidor), el jugador **no sale de la sala**: el servidor le guarda el lugar `CRIX_RECONNECT_GRACE_MS` (60 000 ms por defecto) y el cliente vuelve a entrar solo. Al volver retoma su posición y su avatar, los demás no ven «salió/entró» y el mundo de la sala no se reinicia aunque fuera el único jugador. En el cliente la barra de red muestra 🟡 *Reconectando…* en vez de *Offline*, y un corte del servidor durante una partida **no** activa el modo sin conexión (ese modo es solo para cuando el dispositivo no tiene internet y el juego está descargado). Salir a propósito (botón, cerrar sesión) y las pruebas del editor se limpian al instante, como siempre. `CRIX_RECONNECT_GRACE_MS=0` lo desactiva. Los invitados sin cuenta no conservan lugar.

## Continuar jugando / viendo por cuenta

El historial de «▶ Continuar jugando» y «🎬 Continuar viendo» (con la posición de cada video) es **de la cuenta**, no del dispositivo: lo que jugás o mirás en uno aparece en los demás, y quitar algo lo quita en todos. Se guarda en `DB.cont[userId]` (aparte de `users`, que se lista a otras personas) y se sincroniza entre instancias. API: `GET /api/continue` y `POST /api/continue/ops` (`{ops:[{op:'g+'|'g-'|'v='|'v-', id, ts, pos?, dur?}]}`; gana la operación con `ts` más reciente). Los dispositivos mandan sus cambios por una cola persistente (sin conexión se suben después), reciben el aviso `continue_update` en vivo, y la primera vez suben el historial que ya tenían. Tope: 60 juegos y 100 videos por cuenta (como antes en juegos). Los invitados sin cuenta siguen solo en el dispositivo.

## Sin caché

Crix **no guarda cachés** en el navegador ni en el dispositivo:

- Todas las respuestas del servidor salen con `Cache-Control: no-store` (y sin `ETag`/`Last-Modified`), incluidos archivos, imágenes, videos y sonidos.
- El service worker (`service-worker.js`) ya no intercepta pedidos ni guarda nada; existe solo para las notificaciones push. Al activarse borra todos los Cache Storage que hubiera (el de la app y el de las descargas sin conexión).
- El cliente borra `caches` y el índice `crix_offline_index` en cada arranque, y `/` envía una vez `Clear-Site-Data: "cache"` (cookie `crix_cc`) para vaciar el caché HTTP viejo en los navegadores que lo soportan.
- **Las descargas sin conexión están desactivadas** (`DISABLED` en `crix-offline.js`) y la app ya no abre sin internet.

Consecuencia: cada visita vuelve a bajar todo (más tráfico y más lento en videos y modelos grandes). Un navegador siempre puede guardar archivos de forma temporal para mostrarlos mientras están abiertos; `no-store` es la forma estándar de pedirle que no los conserve.

## Gráficos realistas

`crix-gfx.js` activa un render PBR: salida sRGB con tone mapping ACES, materiales Standard/Physical (rugosidad, metal, barniz y relieve), iluminación por entorno generada desde el cielo (reflejos reales en metal, vidrio, hielo y mármol) y un cielo procedural con sol y nubes. La calidad se elige sola (celular = `low`, PC = `high`) y se puede forzar con `localStorage.setItem('crix_gfx', 'low' | 'high' | 'ultra')` y recargando.

## Motor de juego (Crix Engine)

Dos módulos de cliente, `crix-post.js` (imagen) y `crix-engine.js` (movimiento, cámara, mando, calidad y profiler), se cargan después de `crix-gfx.js` y se enganchan al renderer y al bucle del juego con cambios mínimos en `index.html`. Solo usan la API núcleo de Three r128 (sin EffectComposer ni addons). **Todo falla hacia atrás**: ante cualquier error el juego sigue con su render y su lógica de siempre.

### Imagen: post-proceso HDR (`crix-post.js`)
- **Pipeline:** escena → RT half-float con textura de profundidad → **SSAO** (medio-res, filtro bilateral) → **Bloom** (cadena de 13 taps con promedio de Karis; sirve también para el desenfoque) → **Rayos de sol** (dispersión radial con oclusión por profundidad) → composite → **FXAA** + nitidez limitada al rango local + *dither* (adiós al banding del cielo).
- **El aspecto base no cambia:** tone mapping ACES, sRGB y niebla siguen en los materiales. Lo que supera 1.0 (sol, neón, partículas aditivas) conserva su energía y es lo que alimenta al bloom: un bloom suave siempre activo y uno fuerte con *BloomEffect*.
- **Hace reales los ajustes del Hub** que antes eran marcadores: *BloomEffect*, *SunRaysEffect*, *blur*, y el nuevo *AmbientOcclusion (SSAO)* (activado por defecto). La corrección de color (brillo/contraste/saturación) pasó del filtro CSS al shader con el mismo resultado (verificado contra `ctx.filter` del navegador).
- **Calidad:** Configuración → **Gráficos** (*Automática*, *Ultra*, *Alta*, *Media*, *Clásica*) o `localStorage.setItem('crix_post', 'auto|ultra|high|medium|off')`; `?post=off` en la dirección lo apaga. *Automática* usa un gobernador que sube/baja la **resolución interna** (100 % → 50 %) y el nivel de efectos para sostener ~60 FPS, con histéresis y «prohibiciones» crecientes para no oscilar. `crix_gfx=high` limita el tope a *Alta*.
- **Seguridad:** sin WebGL2 / half-float, con un shader que no compila, con un error en pleno juego o con la pantalla negra, se apaga solo (y la corrección de color vuelve al filtro CSS).
- **Límites conocidos:** el SSAO se desvanece entre ~24 y 65 unidades (lejos la profundidad pierde precisión); las piezas transparentes no escriben profundidad (no ocluyen AO ni rayos); FXAA reemplaza al MSAA del canvas; el editor no usa el post-proceso.

### Movimiento, cámara y mando (`crix-engine.js`)
- **Interpolación del paso fijo:** la física sigue a 1/60 s (idéntica bit a bit), pero lo que se **dibuja** se interpola entre el paso anterior y el actual. En pantallas de 75/90/120/144 Hz desaparecen los tirones (a 144 Hz, de ~58 % de fotogramas quietos a 0). Los teletransportes y reapariciones no se interpolan.
- **Cámara con brazo de resorte:** choca contra las piezas con colisión (no atraviesa paredes), acerca de golpe y aleja con calma, zoom suave, FOV que se ensancha un poco al ir más rápido de lo normal o al caer fuerte, y temblor al recibir daño (respeta *reducir movimiento* del sistema).
- **Mando (Gamepad):** palanca izquierda = mover (**analógico**: media palanca = caminar), derecha = cámara, **A** = saltar, gatillos/bumpers = zoom, cruceta = mover; vibra al recibir daño. Teclado y joystick táctil no cambian.
- **Interruptores de diagnóstico** (`localStorage.setItem(clave, 'off')` y recargar): `crix_interp` (interpolación), `crix_cam` (cámara con colisión) y `crix_pad` (mando).
- **Profiler (F3 en el juego):** FPS, ms (promedio / p95 / máx), gráfico de tiempos, frecuencia de la pantalla detectada, resolución interna, estado del post, llamadas de dibujo, triángulos, geometrías/texturas/programas, memoria JS y GPU.

### Pruebas
- `npm test` — lógica del motor en Node (reloj, interpolación, cámara, mando, gobernador).
- `npm run test:gl` — ejecuta `crix-post.js` y `crix-engine.js` en Chromium headless (WebGL2 por SwiftShader) con un mini-Three de prueba (`tests/gl/three-mini.js`) y guarda capturas en `tests/gl/out/`. Necesita `playwright` instalado; no es parte del servidor.

## Movimiento de los Scripts del servidor (cómo llega a los jugadores)

Todo lo que mueven los Script de servidor (`updatePart`, `tween`, `game.animate`, uniones) sigue siendo **autoritativo del servidor**: todos ven lo mismo. Para que se vea fluido:

- **Un lote por tick.** El runner junta todo lo que hicieron los scripts en un tick y lo manda en un solo mensaje con la hora del tick; el servidor lo aplica completo, resuelve las uniones de lo que se movió y emite **un** paquete `scene_batch` `{t, ups, poses}`. Las piezas de un Model (raíz + uniones) llegan juntas y con la misma hora. Solo se envía lo que cambió (una pieza que un script reescribe igual cada tick ya no genera tráfico) y varias escrituras a la misma pieza en un tick se fusionan en una.
- **Tiempo real.** Los tweens y animaciones avanzan con el `dt` real entre ticks (acotado a 0,15 s), no con un `dt` fijo.
- **Sin descartes.** Ya no hay un tope silencioso de 300 comandos/s. Si un lote trae más de `CRIX_SCRIPT_UPDATES_PER_BATCH` piezas distintas (800 por defecto), el resto pasa al lote siguiente conservando lo más reciente de cada pieza.
- **Interpolación en el cliente** (`crix-predict.js`). Cada cliente dibuja la línea de tiempo del servidor con ~100 ms de retardo (se agranda solo si hay jitter) y **interpola** entre muestras reales, sin extrapolar: no rebota ni se pasa de la posición final. Como el reloj de render es «hora del servidor − retardo», todos los jugadores ven lo mismo en el mismo instante, sea cual sea su ping.

Variables y opciones:

| Qué | Valor |
| --- | --- |
| `CRIX_SCRIPT_TICK_MS` | Intervalo del tick de scripts (16–200 ms). Por defecto 50 (100 en contenedores pequeños). Más bajo = más suave y más CPU. |
| `CRIX_SCRIPT_UPDATES_PER_BATCH` | Piezas distintas por lote antes de pasar el resto al siguiente (800). |
| `localStorage.setItem('crix_net','extrap')` | Vuelve al suavizado anterior (extrapolación) para comparar. `removeItem('crix_net')` para volver a interpolar. |

## Cuentas y almacenamiento

Las cuentas son globales para quienes usan la misma plataforma y dominio público de Crix; no dependen del dispositivo. Las contraseñas se guardan con hash scrypt y la sesión dura 30 días. Las cuentas locales anteriores se pueden migrar iniciando sesión desde el navegador donde están guardadas.

Para habilitar la cuenta administrativa `Crix`, configurá `CRIX_ADMIN_PASSWORD` como secreto del entorno y registrá o iniciá sesión con el nombre `Crix` y esa contraseña. Es necesario configurar el secreto antes de crear la cuenta.

Los datos se guardan en un archivo JSON (`CRIX_DATA_FILE` elige la ruta; por defecto `crix_data.json` junto al servidor) y los medios en carpetas junto a él.

### Persistencia en Render sin disco de pago

Render (plan gratis) borra el disco local en cada deploy o reinicio. Crix puede respaldar **usuarios, juegos, posts, videos y texturas** en un bucket compatible con S3 y restaurarlos solo al arrancar:

- Al iniciar, `start.js` baja la base del bucket; las texturas y los videos se bajan bajo demanda la primera vez que alguien los pide.
- Cada cambio de la base se sube comprimida (como máximo una vez cada ~1 s) y cada video/textura se sube al guardarse.
- Al recibir `SIGTERM` (cada deploy de Render) se guarda y se sube todo lo pendiente antes de salir.
- Se conserva un respaldo diario de la base (los últimos 7 días) en `db/backup-AAAA-MM-DD.json.gz`.
- Si el bucket no responde al arrancar, el servidor **no arranca**, para no reemplazar tus datos con una base vacía.
- Si se configura el bucket y ya había datos en el disco local, lo que falte en el bucket se sube solo.

Configuración con **Supabase Storage** (usa su API compatible con S3):

1. En Supabase → *Storage* creá un bucket **privado** (no marques *Public bucket*).
2. En Supabase → *Storage* → *S3 Connection* copiá el **Endpoint** y la **Region**, y generá un *Access key* (te da un *Access key ID* y un *Secret access key*; el secreto se muestra una sola vez). Son distintas de las claves `anon`/`service_role`.
3. En Suga (o Render) → *Environment* cargá las variables:

| Variable | Valor |
| --- | --- |
| `CRIX_S3_BUCKET` | nombre exacto del bucket |
| `CRIX_S3_ACCESS_KEY_ID` | *Access key ID* de S3 Connection |
| `CRIX_S3_SECRET_ACCESS_KEY` | *Secret access key* de S3 Connection |
| `CRIX_S3_ENDPOINT` | `https://<project-ref>.storage.supabase.co/storage/v1/s3` |
| `CRIX_S3_REGION` | región del proyecto, por ejemplo `us-east-1` (tiene que coincidir con la del proyecto) |
| `CRIX_S3_PREFIX` | (opcional) carpeta dentro del bucket |

4. El *Start Command* tiene que ser `npm start` (no `node server.js`; en ese caso el servidor se niega a iniciar para proteger los datos).

Cosas a tener en cuenta con Supabase:

- **Límite por archivo:** 50 MB en el plan gratis (en planes de pago se sube en *Storage → Settings → Global file size limit*, y también existe un límite por bucket). Un video o audio mayor queda solo en el disco local y se avisa en el log; no se reintenta.
- **Espacio y tráfico:** el plan gratis incluye 1 GB de almacenamiento y 5 GB de salida al mes.
- **Sin versionado de objetos:** Supabase no guarda versiones anteriores. La protección son los respaldos diarios `db/backup-AAAA-MM-DD.json.gz` (últimos 7). `node recover-db.js list` los lista.
- **Error 403 al arrancar:** casi siempre es endpoint, región o claves que no coinciden, o un bucket que no existe.


### Segundo bucket: Storj como desborde de Supabase

Con el plan gratis de Supabase (1 GB) el espacio se acaba rápido. Podés sumar **Storj** (gateway compatible con S3) como segundo destino: Crix usa Supabase mientras haya lugar y manda el resto a Storj, y al leer busca en los dos.

1. En Storj creá un bucket y, en *Access → S3 Credentials*, generá un *Access key* y un *Secret key* con permiso de lectura y escritura sobre ese bucket.
2. Cargá estas variables **además** de las `CRIX_S3_*` de Supabase:

| Variable | Valor |
| --- | --- |
| `CRIX_STORJ_BUCKET` | nombre del bucket en Storj |
| `CRIX_STORJ_ACCESS_KEY_ID` | Access key de las credenciales S3 de Storj |
| `CRIX_STORJ_SECRET_ACCESS_KEY` | Secret key |
| `CRIX_STORJ_ENDPOINT` | (opcional) por defecto `https://gateway.storjshare.io` |
| `CRIX_STORJ_REGION` | (opcional) por defecto `us-1` |
| `CRIX_STORJ_PREFIX` | (opcional) carpeta dentro del bucket |
| `CRIX_STORJ_QUOTA_MB` | (opcional) tamaño total de Storj, solo para la barra del panel de Admin. Por defecto `25000` (los 25 GB de la prueba); `0` = barra sin tope |
| `CRIX_S3_LABEL` | (opcional) nombre del principal en el panel de Admin. Por defecto `Supabase` |
| `CRIX_S3_QUOTA_MB` | (opcional) cuánto usar de Supabase antes de pasar a Storj. Por defecto `900`. `0` = sin tope: solo se desborda si Supabase falla o rechaza el archivo |

Cómo se reparte:

- **Videos, texturas, sonidos, modelos:** cada archivo vive en **un** destino. Va a Supabase hasta llegar a la cuota; después a Storj. Si Supabase da error (403/429, sin espacio) o rechaza el archivo por tamaño (50 MB en el plan gratis), ese archivo se guarda en Storj. Al reemplazar un archivo que ya no cabe, se mueve y se borra la copia vieja.
- **Base de datos y respaldos diarios (`db/`):** se escriben en **los dos** (copia redundante). Al leer gana la copia más nueva.
- **Lectura:** se busca primero donde se sabe que está y, si no, en el otro. Borrar un archivo lo borra de ambos.
- Al arrancar y cada 10 min (`CRIX_QUOTA_REFRESH_MS`) se lee el listado de los dos para recalcular el espacio usado; se ve en el log como `[PERSIST] Uso: …`. Si un destino rechaza escrituras se lo saltea 5 min (`CRIX_BACKEND_PAUSE_MS`).
- La cuenta de espacio cuenta solo lo que hay en el bucket/carpeta configurado; si el proyecto de Supabase tiene otros buckets, bajá `CRIX_S3_QUOTA_MB` en consecuencia.
- Si configurás **solo** Storj (sin `CRIX_S3_*`), funciona como único destino.
- `node recover-db.js` usa Supabase; para recuperar desde Storj ejecutalo con `CRIX_RECOVER_FROM=storj` (usa las variables `CRIX_STORJ_*`).
- **Panel de Admin → Almacenamiento:** una barra por cada destino conectado, con el espacio usado, el total y la cantidad de archivos (verde, amarilla desde 70 %, roja desde 90 %). Un destino sin configurar no aparece; uno configurado que no responde aparece como «sin respuesta». Los datos vienen de `GET /api/admin/storage` (solo admins).
- Prueba: `npm run test:persist`.

Sin estas variables Crix funciona como antes, solo con disco local.

## Sin moderación automática

Crix **no filtra ni modera contenido automáticamente**: no hay filtros de palabras, detección de imágenes, censura de chat ni bloqueos o baneos automáticos. Lo único que se rechaza es lo **ilegal** (cuestionario de legalidad al subir un medio, ver abajo); lo demás se **clasifica por edad**, no se prohíbe. Los baneos son siempre una decisión manual de un admin. Los límites de ritmo (anti-flood de comentarios, comandos, etc.) son técnicos y no miran el contenido.

## Reglas de uso y denuncias

Estas reglas reemplazan lo que se dice arriba sobre qué se permite: hay que aceptarlas para registrarse y para publicar (texto en `crix-rules.js`, control en `rules.js`). Cualquier cuenta puede denunciar juegos, videos, posts y perfiles; un admin los revisa en **Panel de Admin → Ver denuncias** y puede ocultarlos (`reports.js`).

## Clasificación de medios por país

Crix solo prohíbe lo **ilegal**. Antes de subir un video, un juego o una app hay que completar un cuestionario propio de Crix para que el medio lleve la insignia de edad de **tu país**: Crix AR, Crix EUU, Crix EU, Crix DE, Crix BR, Crix JP, Crix KR, Crix AU, Crix MX, Crix CL, Crix CO, o Crix Global para el resto. Cada una tiene su propia forma y código. Si se declara «para niños» junto con contenido de 13+ no se rechaza: se clasifica por el contenido y se quita la marca infantil. Se clasifica el medio **entero** (un video, o un juego completo con sus texturas y sonidos), nunca cada textura o archivo suelto.

- **Legalidad:** si se responde "sí" a algo ilegal (contenido sexual con menores, imágenes íntimas sin consentimiento, terrorismo, amenazas/doxxing, malware) o "no" a "tengo los derechos", el medio **no se sube**. Algunos países agregan preguntas propias (p. ej. símbolos nazis y negación del Holocausto en Alemania/Austria).
- **Contenido:** violencia, miedo, sexo y desnudez, lenguaje, discriminación, drogas, apuestas, compras con dinero real, interacción entre usuarios y público infantil. La edad mínima sale de la respuesta más alta (0, 7, 12, 16, 18). Lo explícito para adultos se permite, pero queda como **18+** y para abrirlo hay que tener la edad verificada (ver *Contenido +18* más abajo).
- **País:** se detecta con las cabeceras del hosting (`CF-IPCountry`, `X-Vercel-IP-Country`, `X-AppEngine-Country`…). La persona puede cambiarlo.
- **APIs:** `GET /api/classification/config` (preguntas y países, `?kind=video|game|app&lang=es|en`), `GET /api/classification/geo` y `POST /api/classification/evaluate` (calcula la etiqueta o responde `422` si es ilegal).
- **Obligatorio en el servidor:** `POST /api/videos` rechaza un video nuevo sin clasificación válida; `POST /api/maps` recalcula siempre la clasificación desde las respuestas (el cliente nunca decide la etiqueta). Un juego o app **nuevo** sin clasificar queda como borrador oculto (solo lo ven su autor, colaboradores y admins) hasta que se clasifique con 🏷️. Lo publicado antes de esta función sigue visible y se puede clasificar cuando su autor quiera.
- **Humor tabú y cuerpo con fin educativo:** el sexo u otros temas tabú contados *como humor* (sin erotismo y sin mostrar partes íntimas) **no suben a 18+**: quedan en 12+ (leve) o 16+ (fuerte), ajustable con `AGE_TABOO_MILD` / `AGE_TABOO_STRONG` en `classification.js`. Mostrar genitales con fin **educativo** (educación sexual, anatomía, salud) también queda por debajo de 18+ (`AGE_BODY_EDU`). La desnudez parcial y los movimientos sexuales simulados (sin genitales ni sexo explícito) quedan en **16+**. Mostrar **genitales descubiertos sin fin educativo**, o sexo explícito, es siempre **18+** (con la etiqueta explícita en AR, MX y AU). Una parte íntima **suelta**, que no está unida a ningún cuerpo ni personaje (por ejemplo un objeto flotante), no cuenta como desnudez: se declara como humor tabú (16+). Lo ilegal (por ejemplo, sexualización de menores, aunque sea humor o dibujo) sigue bloqueado por el bloque legal. La pregunta `taboo` es **opcional** en la API (`optional: true` en `/config`): si falta en `answers`, se toma "No hay", así los clientes viejos y los juegos ya clasificados siguen siendo válidos.
- Las insignias son **propias de Crix**: dibujos nuestros (SVG, en `index.html`, tabla `CLS_SYS`), sin logos, sellos ni nombres de organismos de clasificación. No son una clasificación oficial ni dicen serlo. Si un organismo autoriza el uso de su sello, se agrega aparte. Las preguntas están en español, inglés, portugués, francés, alemán e italiano (los idiomas de la app); las traducciones están en `classification-i18n.js` y, si falta alguna, se usa inglés. Los nombres de países salen de `Intl.DisplayNames`. Para agregar países, sistemas o preguntas, editá `classification.js` (y `CLS_SYS` en `index.html` para el dibujo).

## API de clasificación (para usar fuera de Crix)

Cualquier usuario con sesión puede conseguir sus propias claves desde **⚙️ Configuración → 🔑 Conseguir API de clasificación** (sin límite de cantidad; cada vez que toca el botón se crea una distinta). La clave completa se muestra **una sola vez**; el servidor guarda solo su hash. Se puede borrar en cualquier momento.

- `GET /api/v1/rating/config?kind=game|app|video&lang=es|en`: preguntas, países y sistemas.
- `POST /api/v1/rating/evaluate`: cuerpo `{ kind, country, answers, legal, declared }`. Devuelve la insignia Crix del país (`system`, `label`, `age`, `adult`, `descriptors`, `badgeUrl` y `badge` en SVG) o `422` si el contenido es ilegal.
- `GET /api/v1/rating/badge.svg?system=AR&age=12&size=48` (`explicit=1` para la categoría explícita): dibujo de la insignia. Es público y sin clave, para usarlo en un `<img>`.
- La clave va en la cabecera `X-Crix-Key`. Hay CORS abierto en `/api/v1`, y el límite por defecto es de 120 pedidos por minuto por clave (`429` si se pasa); se cambia con la variable `CRIX_API_RATE` (`0` = sin límite).
- Para probarla desde el navegador, abrí `/probar-api` en tu Crix (pega la clave y calcula).
- Las insignias son propias de Crix, no una clasificación oficial. Quien use la API es responsable de la veracidad de las respuestas que envía.

### Contenido +18 (verificación de edad)

Un juego, app o video clasificado como **18+** (`classification.adult`) solo se abre con la edad verificada. Lo decide **el servidor**: a una cuenta sin verificar no le entrega el juego (`GET /api/maps/:id`, texturas, sonidos, salas, `join_game`, `play`) ni el video (`/data`, `/stream`); responde `403` con `code: "AGE_REQUIRED"`. En los listados la tarjeta con su insignia se sigue viendo, pero sin el contenido. El autor y los colaboradores siempre abren lo suyo. Hay dos caminos:

1. **ageefy.com** (estimación de edad por selfie, gratis y sin cuentas). `POST /api/age/start` crea la sesión en ageefy (`minAge: 18`, `internalId` = id de la cuenta) y devuelve la `url` a la que se manda a la persona. Al volver a `/?age=done&id=…` el cliente llama a `POST /api/age/complete`: el servidor **consulta él mismo** `POST /api/verification/check` y solo marca la cuenta si la sesión es la que esa cuenta abrió, está `completed` y la edad estimada es ≥ 18. No se usa el webhook (ageefy no lo firma). De ageefy solo se guarda método, fecha e id de sesión; no la edad estimada. `GET /api/age/status` dice si ya está verificada.
2. **Un admin te conoce**: `POST /api/admin/users/:id/adult` con `{ "adult": true }` (o `false` para quitarlo). Un admin también puede marcarse a sí mismo; sin marcarse, un admin no entra a contenido +18. En la app: botón **🔞 Marcar +18** en el perfil y en el panel de admin.

> **Alcance de la clasificación (juegos y apps).** El cuestionario pregunta si toda la clasificación aplica a todo el juego (`scope`): *sí*, *tiene partes de otras clasificaciones* (descriptor `mixed`) o *tiene secciones +18 separadas sin que todo el juego sea +18* (descriptor `adult_parts`). Las secciones +18 no suben la edad del juego; deben mostrarse solo a quien tenga +18 verificado (`player.isAdult` en los scripts). Un medio "para niños" no puede declarar secciones +18. Es opcional en la API (si falta, se toma "todo el juego").

Variables opcionales: `CRIX_PUBLIC_URL` (URL pública, por si hay un proxy que oculta el dominio real) y `AGEEFY_BASE` (por defecto `https://www.ageefy.com`). La edad estimada por cámara es aproximada: ageefy puede dejar pasar a alguien cercano a los 18.


## Notificaciones (PWA)

Al instalar Crix como aplicación (o desde el navegador) aparece un aviso para **activar las notificaciones**. Con ellas activas, el teléfono o la PC **suena y vibra** cuando alguien te llama (con botones *Contestar* / *Rechazar*), te escribe o te manda una solicitud de amistad, aunque Crix esté cerrado o en segundo plano. Funciona con Web Push (VAPID) a través del service worker.

- El servidor solo manda push si la persona **no** tiene Crix a la vista, así que no hay avisos dobles.
- Los avisos de mensajes no incluyen el texto (el chat es E2EE): dicen quién escribió.
- Una llamada sigue sonando hasta 45 s con la app cerrada; si se corta queda un aviso de **llamada perdida**. Al abrir la app desde el aviso, el timbre aparece de inmediato.
- Dentro de la app hay sonido de mensaje y de solicitud de amistad, timbre de llamada más fuerte, título parpadeante e insignia numérica en el ícono instalado. `toggleSound()` silencia los sonidos (la llamada entrante siempre suena).
- **iPhone/iPad**: el push solo funciona con la app instalada (*Compartir → Agregar a inicio*, iOS 16.4 o superior).
- Claves: se generan solas y se guardan en la base. Opcionalmente fijalas con `CRIX_VAPID_PUBLIC_KEY`, `CRIX_VAPID_PRIVATE_KEY` y `CRIX_VAPID_SUBJECT` (por ejemplo `mailto:vos@dominio.com`). Si cambian, los dispositivos se vuelven a suscribir al abrir la app.
- Requiere HTTPS (o `localhost`). Rutas: `GET /api/push/key`, `POST /api/push/subscribe`, `POST /api/push/unsubscribe`.

- **Íconos de la PWA**: la carpeta `icons/` (192, 512, maskable, apple-touch y badge) tiene que estar desplegada. Si falta un solo archivo, antes el service worker no se instalaba y por eso no llegaba ninguna notificación; ahora el service worker tolera archivos faltantes, pero sin íconos la app no se puede instalar bien en el teléfono.

## Funciones nativas del dispositivo para juegos (`device`)

Los juegos pueden vibrar, mandar notificaciones y usar el resto de funciones nativas del teléfono, tablet o PC desde sus scripts. En un **ScriptCliente** (y en ▶ Probar) existe el objeto global `device` (también `game.device`); en un **juego HTML** es `Crix.device`. Todo devuelve una **promesa** (`false`/`null` si el dispositivo no lo soporta o la persona dijo que no), así que un juego nunca se rompe por una función que falte. `device.supports("vibrate")` y `device.capabilities` dicen qué hay; `device.info` trae `platform`, `standalone`, `touch`, `language`, `screen`…

```js
function onStart() {
  game.on("coin", () => device.haptic("success"));
  game.on("died", () => device.vibrate([200, 80, 200, 80, 400]));   // vibra, pausa, vibra…
  device.on("shake", () => gui.toast("¡Sacudida!"));
}
await device.notify("Tu cosecha está lista", { body: "Volvé a jugar", tag: "cosecha", onlyHidden: true });
```

| Función | Qué hace |
| --- | --- |
| `vibrate(ms \| [vibra, pausa, …])`, `stopVibrate()` | Vibración (máx. 10 s, 30 tramos). En iPhone Safari no existe: Crix usa el motor háptico (iOS 18+, solo mientras se toca la pantalla). |
| `haptic("light"\|"medium"\|"heavy"\|"select"\|"success"\|"warning"\|"error")` | Toque háptico: vibración del teléfono o del mando conectado. |
| `rumble(ms, fuerte, suave)` | Vibra el mando (Gamepad API). |
| `notify(titulo, { body, tag, silent, onlyHidden, requireInteraction, vibrate, actions:[{action,title}], data })` | Notificación del sistema. `onlyHidden` la muestra solo si Crix no está a la vista. Hasta 2 botones, sin límite de cantidad. |
| `requestNotifications()`, `closeNotifications(tag)` | Pide el permiso / cierra avisos del juego. |
| `setBadge(n)`, `clearBadge()` | Número en el ícono de la app instalada. |
| `keepAwake(true\|false)` | Evita que la pantalla se apague (Wake Lock). |
| `share({ title, text, url })` | Menú de compartir del sistema → `"shared"`, `"cancelled"`, `"unsupported"`. |
| `copy(texto)`, `paste()` | Portapapeles. |
| `fullscreen(on)`, `lockOrientation("landscape"\|"portrait"\|"any")` | Pantalla completa y orientación (en Android el bloqueo exige pantalla completa; Crix la pide sola). |
| `getLocation({ high })` | `{ lat, lng, accuracy, altitude, speed, heading, timestamp }`. |
| `battery()`, `network()` | `{ level, charging }` y `{ online, type, downlink, rtt, saveData }`. |
| `speak(texto, { lang, rate, pitch, volume })`, `stopSpeaking()`, `listen({ lang })` | Voz en voz alta y reconocimiento de voz (devuelve el texto). |
| `install()` | Instala Crix como app (en iOS indica *Compartir → Agregar a inicio*). |
| `saveFile(nombre, contenido, mime)` | Descarga un archivo de texto (máx. 2 MB). |
| `alert(msj)`, `confirm(msj)`, `prompt(msj)` | Cartel dentro del juego con aspecto de ventana de Windows (título, ícono, Aceptar/Cancelar; Enter y Esc funcionan). Devuelven `true`, `true`/`false` y el texto o `null`. Opciones: `title`, `ok`, `cancel`, `value`, `placeholder`. |
| `onDialog(fn)` | Si el creador hizo su propio cartel, `device.onDialog((tipo, opciones) => …)` lo usa en lugar del de Crix (la función devuelve el resultado, o una promesa). |
| `permission(nombre)` | `"granted"`, `"denied"`, `"prompt"` para `notifications`, `geolocation`, `microphone`, `camera`… |
| `on(evento, fn)`, `off(evento)` | Eventos: `orientation` (`alpha/beta/gamma`), `motion`, `shake`, `location`, `online`, `offline`, `network`, `visibility`, `battery`, `gamepad`, `install`, `screen`, `fullscreen`, `notificationclick` (`{ tag, action, data }`). |

**Permisos y seguridad.** Los scripts los escribe cualquiera y corren en el dispositivo de quien juega, por eso:

- **Notificaciones, ubicación, micrófono (reconocimiento de voz), lectura del portapapeles y sensores de movimiento** piden primero un permiso propio de Crix **por juego** («“Mi juego” quiere enviarte notificaciones») y recién después el del navegador. La respuesta se recuerda por juego (`localStorage`, claves `crix:nc:<juego>:<permiso>`; `CrixNative.resetConsent()` las borra).
- Compartir, copiar, pantalla completa, instalar y los permisos del navegador solo funcionan justo después de un toque. Si el script los pide sin toque reciente, Crix muestra un botón **«Tocá para continuar»** (así no falla en silencio).
- Cada notificación lleva el **nombre del juego en el título** (no puede hacerse pasar por Crix) y usa `tag` propio del juego (repetir el `tag` reemplaza el aviso anterior en vez de apilarlo). Vibración, sensores, ubicación, pantalla encendida y voz **se apagan solos** al salir del juego.
- Las operaciones que esperan a la persona (permisos, diálogos) no cuentan para el límite de 2,5 s por evento de los scripts.

**Cosas a tener en cuenta**

- `notify` usa el service worker (`registration.showNotification`), así que funciona en Android con la app instalada; en **iPhone/iPad** solo con la app instalada (iOS 16.4+). Son avisos **locales**: se muestran mientras Crix está abierto o en segundo plano. Para avisar con Crix cerrado hace falta Web Push desde el servidor (ver *Notificaciones (PWA)*).
- `notificationclick` se entrega si Crix sigue abierto o en segundo plano; si el toque abre Crix desde cero, el juego se abre pero el evento no se repite.
- Un **Script de servidor** no tiene `device` (corre en el servidor). Para vibrar a un jugador: `game.fireClient(jugador, "vibrar", [200])` en el servidor y `game.onServerEvent("vibrar", p => device.vibrate(p))` en un ScriptCliente.
- No incluido a propósito: cámara/micrófono en bruto, Bluetooth, USB, serie, NFC y MIDI (requieren selector de dispositivo, solo existen en algunos navegadores y tienen riesgos de privacidad que merecen su propio permiso).
- Archivos: `crix-native.js` (nuevo; ejecuta las operaciones en la página), `index.html` (objeto `device` del worker, puente de comandos, `Crix.device`, editor y ejemplos), `service-worker.js` (pasa los datos del toque a la página), `server.js` (publica `/crix-native.js`).

## Llamadas en segundo plano

Una PWA no puede mantener el micrófono abierto "a la fuerza" cuando el sistema la pasa a segundo plano (no existe esa API web). Lo que sí hace Crix, en orden de efectividad:

- **Ventana flotante (🗗, Picture-in-Picture)**: es lo que mejor funciona en iPhone y Android, porque el sistema trata la llamada como un video en reproducción y no suspende la página. Ahora está disponible también en **llamadas de voz** (se muestra una tarjeta con avatar, nombre y cronómetro) y en videollamadas cuando el otro no tiene cámara. Chrome en Android la abre solo al salir de la app; en iPhone hay que tocar 🗗 **antes** de salir.
- **Sesión de audio de llamada** (`navigator.audioSession = "play-and-record"`, Safari 16.4+), audio de relleno silencioso, Media Session (colgar / silenciar desde el sistema) y pantalla encendida mientras Crix está a la vista.
- **Aviso fijo "En llamada con X"** con botón *Colgar* (con notificaciones activas) para volver con un toque.
- **Recuperación automática al volver**: si el sistema cortó o pausó el micrófono/cámara, se vuelven a pedir y se reemplazan en la llamada sin cortarla; se reconecta el socket y se reinicia la ruta (ICE) desde cualquiera de los dos lados. Las señales que llegan mientras alguien estaba en segundo plano las guarda el servidor y se las entrega al volver.
- **Avisos a la otra persona**: por un canal de datos WebRTC la otra persona ve "en segundo plano", "micrófono pausado por el sistema", "sin cámara", etc., en vez de quedarse sin saber por qué no se escucha.
- El servidor no corta una llamada aceptada si se cae el socket de uno de los dos; espera hasta 2 minutos.
- Limitación real: si el usuario sale de Crix **sin** ventana flotante, iPhone/iPad puede suspender la PWA y el micrófono se pausa hasta que vuelva (Android suele mantener el audio, pero apaga la cámara). Para llamadas largas con el teléfono bloqueado hace falta una app nativa.

## Iluminación y sombras

El sol proyecta sombras que **siguen al jugador** (o a la cámara del editor) con una cámara de sombras amplia y ajustada a la rejilla del mapa de sombras para que no titilen; las piezas translúcidas y de alambre no proyectan sombra y los avatares sí. El juego ahora usa la configuración de **Lighting** del editor (antes se ignoraba): ambiente, brillo, niebla, color de cielo, brillo/contraste/saturación y los nuevos controles *Intensidad*, *Altura* y *Dirección* del sol y el interruptor *Sombras*. Las cuñas (Wedge) tenían tres caras invertidas y ahora se ven completas con sombreado plano. Bloom, Blur, SunRays y SSAO ahora funcionan de verdad en el juego y en *Probar* (ver **Motor de juego**); el viewport del editor sigue con el render directo.

## Plataforma global y servidores de juego

La plataforma es **global**: cuentas, perfiles, juegos, videos y publicaciones los ve todo el mundo, estén en el servidor o instancia que estén. Cada vez que alguien sube un video, publica en los Foros, publica un juego o se registra, el servidor lo avisa por Socket.IO a todos los conectados y sus pantallas se actualizan sin recargar. Cada vez que alguien toca **Jugar**, Crix crea una instancia de partida separada con su propio identificador; los jugadores de una instancia no se mezclan con los de otra. La presencia (qué juego e instancia está jugando cada persona) es pública para los juegos públicos: la home tiene una sección **En línea ahora**, y tanto ahí como en el perfil y en la búsqueda aparece **Unirme** para entrar al servidor exacto de **cualquier persona**, sea amiga o no (`POST /api/join-user/:id`; el servidor comprueba que exista, que tengas acceso al juego y que haya lugar). En la ficha de un juego también se listan sus servidores activos. Las partidas de juegos no públicos solo revelan su presencia a personas autorizadas. Cada juego puede fijar su máximo de jugadores por servidor (por defecto 50).

En esta versión las instancias son salas separadas coordinadas por el proceso Node.js de Crix. No significa que todos jueguen en una sola sala. Para repartir salas entre varias máquinas físicas a gran escala, la plataforma todavía necesita un coordinador compartido y almacenamiento global con soporte para varios procesos; el repositorio no configura esa infraestructura por sí solo.

## Varias instancias del servidor (sincronización)

Si el alojamiento corre **más de una instancia** (escalado, o el solape entre el proceso viejo y el nuevo en un deploy), todas comparten la base a través del bucket (`CRIX_S3_*`). Cada registro (juego, usuario, sesión, video, publicación) lleva una marca `_u` de última modificación y los borrados dejan una lápida en `tomb`. Cada instancia baja la base remota cada 5 min (`CRIX_SYNC_MS` en ms lo cambia; `0` lo apaga si hay una sola instancia; `CRIX_FRESH_MS` fija el mínimo entre consultas previas a lecturas, 120 s por defecto) y antes de cada subida, y la **fusiona registro por registro** (gana el más reciente), así que un juego subido en una instancia aparece en todas y ninguna pisa el trabajo de las otras. Después avisa por Socket.IO a los clientes conectados a esa instancia (`map_new`, `map_updated`, `map_deleted`, …). Los mensajes del chat y las suscripciones push se unen sin perder ninguno.

Sin bucket configurado hay un solo disco por instancia y no hay nada que compartir: ahí conviene correr **una sola** instancia.

### Salas y presencia compartidas entre instancias (Redis)

Con la variable `CRIX_REDIS_URL` (o `REDIS_URL`, por ejemplo `rediss://default:clave@host:6379`; sirve Upstash, Redis Cloud, etc.) las instancias juegan **juntas**:

- Cada sala vive en la instancia que la creó (su id va de prefijo en el `instanceId`: `<instancia>-<uuid>`). Quien entra desde otra instancia queda conectado a la sala por Redis: se ven, se mueven, chatean y usan el SDK de apps igual que si estuvieran en la misma.
- **En línea ahora**, el perfil, la búsqueda y la lista de servidores activos muestran a todos, estén en la instancia que estén, y **Unirme** entra a la instancia exacta de esa persona.
- Cada instancia manda un latido cada 5 s; si la dueña de una sala cae (15 s sin latido), quienes jugaban desde otra instancia reciben un aviso y pueden volver a entrar.
- Redis solo hace de canal (pub/sub); no guarda datos. Sin la variable todo funciona como antes, con una sola instancia.

Siguen siendo por instancia: las llamadas y el estado de los scripts de servidor (corren en la instancia dueña de la sala).

## Límites

Se quitaron los topes de **cantidad y tamaño** de scripts (cantidad, caracteres, módulos), piezas (por instancia, en el editor y en la IA), texturas, sonidos, videos, importación OBJ, imágenes de GUI, colaboradores por proyecto, jugadores por servidor, posts, estado y rankings de las apps. Se mantienen solo protecciones que evitan que un script o un cliente cuelgue el servidor: tiempo máximo por llamada y por tick de un script, frecuencia de mensajes y de cuentas/inicios de sesión, y la validación de formatos. La memoria de cada script de servidor es de 512 MB por defecto (`CRIX_SCRIPT_MEMORY_MB`).

## Publicación y privacidad

- Los juegos y mapas son públicos por defecto y se pueden limitar a amigos, usuarios asignados o solo al creador. Todo lo público aparece en el catálogo global de Crix para cualquier cuenta, sin importar el país ni la instancia de juego.
- Las apps creadas en Crix se guardan como proyectos HTML y usan los mismos ajustes de privacidad y publicación que los juegos.
- Los videos pueden ser públicos o privados. Cada video público se entrega desde el catálogo global de Crix a cualquier persona, sin requisito de amistad; el video privado se entrega solo tras comprobar permisos.
- El catálogo de juegos muestra las creaciones públicas en páginas sucesivas; el directorio incluye a todos los creadores públicos de Crix. Los videos y publicaciones públicos se consultan desde el mismo catálogo global.
- Las publicaciones del foro y sus imágenes son públicas.
- Los medios que se guardan en el servidor requieren que el alojamiento tenga espacio de disco suficiente y mantenga el volumen persistente.
- Los videos (MP4, WebM u OGG; hasta 60 MB) se suben como archivo binario con barra de progreso, se validan por su formato real (no por el nombre) y se guardan como archivos en disco junto a la base de datos, no dentro del JSON. Se reproducen por streaming con soporte de rangos (se puede adelantar y retroceder) y la app genera una miniatura automática. Los videos antiguos guardados como base64 se migran solos al iniciar el servidor.
- **Filtro de miniaturas (videos y juegos).** Quien sube el video o publica el juego declara qué muestra la miniatura (se ve en el catálogo aunque nadie entre al video): 0 nada sensible · 1 desnudez parcial (16+) · 2 humor tabú en caricatura (16+) · 3 genitales descubiertos en un cuerpo o personaje (18+). El cliente de Crix difumina por defecto los niveles 1 y 3. El difuminado es un **ajuste global de cada usuario** (⚙️ Configuración → *Difuminado de miniaturas*), no depende de cada video: se puede activar o desactivar, cambiar su intensidad (2–60 px) y elegir si alcanza a todo lo sensible o solo a lo explícito (nivel 3); se guarda en el navegador. **Solo con +18 verificado** se puede desactivar el difuminado o limitarlo a lo explícito; sin +18 queda siempre activo (intensidad mínima 12 px). Sin +18 verificado los niveles 1 y 3 no se muestran, sin importar el ajuste. El nivel 2 **nunca se difumina ni se oculta**: una parte íntima suelta o un personaje/objeto que solo tiene esa forma (p. ej. la cabeza de un personaje) cuenta como humor tabú, no como +18 explícito; el cuestionario de clasificación lo aclara en las preguntas de sexo y de humor tabú. En los juegos, el selector está en *Publicar juego* y se exige una clasificación acorde (16+ para los niveles 1 y 2, 18+ para el 3); una miniatura de nivel 1 o 3 no se usa como ícono automático del acceso directo. La API solo entrega `thumbLevel`/`thumbAge`; un admin puede corregir el nivel con `POST /api/admin/videos/:id/thumb-level` o `POST /api/admin/maps/:id/thumb-level`.
- La foto de perfil se cambia desde el perfil propio. Crix la recorta a 256 × 256, la comprime y la muestra en perfiles públicos y listas de usuarios; se guarda junto a la cuenta en el servidor.

## Modo equipo (creación en conjunto)

Cualquier proyecto (mapa 3D o app HTML) puede tener **colaboradores**. El creador los agrega desde **👥 Equipo** (barra del editor, o el editor de apps) escribiendo su nombre de usuario; hasta 20 personas por proyecto.

- **Co-edición en vivo** de mapas: quienes están en el editor ven al instante las piezas que agrega, mueve, escala o borra el resto, y también los scripts, la iluminación, los ajustes y las pantallas GUI. Cada persona ve de qué color es la pieza que está seleccionando cada integrante, y hay un **chat del equipo**. Si dos personas tocan la misma pieza a la vez gana el último cambio.
- **El servidor es la fuente de verdad** mientras hay una sesión activa (`team_join` / `team_ops`): aplica cada cambio sobre el mapa, lo reenvía al resto y lo guarda (con un pequeño retraso). Un guardado completo (`POST /api/maps`) no pisa las partes, scripts ni luces durante una sesión, así que el botón *Guardar* de alguien con datos viejos no deshace el trabajo del resto. Si se corta la conexión, al volver se fusionan los cambios sin perder lo que esa persona editó mientras tanto.
- **Permisos**: quienes colaboran pueden ver (aunque sea privado), editar, guardar y subir texturas. Solo el creador (o un admin) puede borrar el proyecto, cambiar su visibilidad o administrar el equipo; si se quita a alguien, se lo saca de la sesión en el momento.
- En el perfil de cada juego aparece **✏️ Editar (equipo)** para quien colabora, y en 👥 Equipo hay una lista de *Proyectos en los que colaborás*. Las apps HTML comparten permisos y chat, pero su código se guarda completo (gana el último guardado).
- API: `GET/POST /api/maps/:id/team` (`{ "add": "usuario" }` o `{ "remove": "idUsuario" }`), `GET /api/maps/:id/edit-state`; eventos Socket.IO `team_join`, `team_leave`, `team_ops`, `team_sel`, `team_chat`.

## Apps y juegos HTML con servidor y multijugador (SDK `Crix`)

Los archivos `.html` que se suben desde la PC (o las apps creadas en Crix) corren en un iframe aislado, sin acceso a la cuenta ni a la red. Crix les inyecta automáticamente un objeto global **`window.Crix`** que usa por detrás la misma sala de multijugador de los juegos: cada vez que alguien toca **Jugar** se crea una instancia, y **Unirme** / *Instancias activas* entran a la misma sala. No hay que importar nada ni cambiar el archivo.

```js
Crix.ready.then(async () => {
  Crix.me            // { id, username, color, socketId }
  Crix.online        // false si se abrió sin iniciar sesión (modo solo)
  Crix.players       // todas las personas de la sala (incluida esta)
  Crix.isHost        // la persona que entró primero; pasa sola a otra si se va

  Crix.send('mover', { x: 1 });            // a todos los demás (máx. 8 KB)
  Crix.send('golpe', { dmg: 5 }, otroId);  // a una sola persona (socketId o id de cuenta)
  Crix.on('message:mover', (data, from) => {});

  Crix.state.set('turno', 'ana');          // estado compartido de la sala (null borra la clave)
  Crix.on('state:turno', valor => {});
  Crix.state.get('turno'); Crix.state.all();

  const partida = await Crix.save.get();   // guardado propio en el servidor (64 KB, requiere cuenta)
  await Crix.save.set({ nivel: 3 });

  await Crix.leaderboard.submit('puntos', 120);         // se conserva el mejor puntaje
  await Crix.leaderboard.submit('tiempo', 41.2, 'min'); // 'min': gana el más bajo
  const { top, me } = await Crix.leaderboard.top('puntos', 10);

  Crix.on('join', p => {}).on('leave', p => {}).on('players', lista => {}).on('host', soyHost => {});
});
```

Todas las funciones que hablan con el servidor devuelven una promesa con `{ ok, ... }` (o `{ ok:false, err }`). Si la app se abre sin sesión, `Crix.online` es `false`, la sala es solo para esa persona y `Crix.state` funciona localmente. Un ejemplo completo está en `examples/crix-multiplayer-demo.html`.

Sin topes de tamaño ni de cantidad (mensajes, claves de estado, rankings, entradas por ranking y guardados). Solo se conservan los límites de frecuencia contra inundación: 90 mensajes/s por persona. El estado de la sala se borra cuando se va la última persona. El servidor solo reenvía entre personas de la misma instancia y nunca expone el token de sesión al iframe. Eventos Socket.IO: `app_hello`, `app_send`, `app_state_set`, `app_data_get/set`, `app_score_submit`, `app_score_top`.

### El avatar de Crix en las apps (`Crix.avatar`)

Es opcional: la app puede usar el mismo muñeco y las mismas animaciones que los juegos. No se descarga nada hasta que se pide.

**3D (three.js), con la física que use la app.** `sync` recibe la posición de los pies en cada cuadro y saca solo la caminata, la carrera, el salto, la caída y hacia dónde mira:

```js
const yo = await Crix.avatar.create();          // tu avatar; { player } para otro jugador, { height } para el tamaño
scene.add(yo.object);                           // THREE es el global r128 (se carga solo si la app no lo trae)
// en cada cuadro (dt en segundos):
yo.sync({ x: body.x, y: body.y - body.alto / 2, z: body.z }, dt, { onGround: body.enElPiso });
yo.play('wave');                                // gestos: Crix.avatar.animations
```

**2D (canvas), sin escena 3D:**

```js
const s = await Crix.avatar.sprite({ width: 256, height: 320 });
s.update(dt, { speed: 13.8, turn: Math.PI / 2 });   // turn: 0 de frente, ±PI/2 de perfil
s.draw(ctx, x, yPies, 90);                          // 90 = altura en píxeles
```

También: `face(nombre)`, `bone(hueso, { rot })`, `attach(hueso, objeto)`, `setAnims({ idle: definicion })` (animaciones del Animador), `setLook`, `dispose()`. En 3D hacen falta luces en la escena. `Crix.players` y `Crix.me` traen `look`. Solo funciona con conexión, y con un three.js cargado como módulo hay que usar `sprite()`.

## Llamadas de voz y video

Desde cualquier conversación se puede iniciar una **llamada de voz** o una **videollamada** con WebRTC real: se ve quién llama, se acepta o rechaza, hay timbre, silenciar micrófono, apagar cámara, cronómetro y avisos claros (rechazada, ocupado, sin respuesta, se cortó la conexión, falta el permiso del micrófono o la cámara). El audio y el video viajan directo entre las dos personas con cifrado DTLS-SRTP; el servidor solo retransmite la negociación (SDP e ICE) y lleva el estado de la llamada, y comprueba que quien envía señales sea realmente parte de una llamada aceptada.

Por defecto se usan servidores STUN públicos, que alcanzan solo cuando las dos personas pueden conectarse directo (mismo wifi, o redes sin NAT estricto). **Entre dos teléfonos con datos móviles (CGNAT) suele fallar**: la llamada queda en "Conectando…" y cada uno solo se ve a sí mismo. La solución es un servidor **TURN**; el servidor entrega las credenciales a los clientes desde `GET /api/ice`. Configurá **una** de estas opciones en las variables de entorno (Render → *Environment*):

| Opción | Variables | Notas |
| --- | --- | --- |
| **Metered Open Relay** (recomendada, sin tarjeta) | `CRIX_METERED_DOMAIN` (ej. `crix.metered.live`), `CRIX_METERED_API_KEY` | 20 GB/mes gratis, solo registro con email. Las credenciales se piden solas a la API. |
| **TURN con usuario/clave fijos** (ExpressTURN, coturn, etc.) | `CRIX_TURN_URL` (varias separadas por coma, ej. `turn:turn.midominio.com:3478,turns:turn.midominio.com:443?transport=tcp`), `CRIX_TURN_USER`, `CRIX_TURN_PASS` | |

**ExpressTURN (gratis, 1 TB/mes).** En Render → *Environment* alcanza con:

```
CRIX_TURN_URL  = relay1.expressturn.com
CRIX_TURN_USER = (usuario del panel de ExpressTURN)
CRIX_TURN_PASS = (contraseña del panel de ExpressTURN)
```

Si ponés solo el host, Crix lo expande solo a `turn:…:3478?transport=udp`, `turn:…:3478?transport=tcp` y `turns:…:443?transport=tcp` (esta última atraviesa redes que bloquean 3478). También se aceptan URLs completas separadas por coma. Para comprobar que responde: iniciá sesión y abrí `/api/ice/test` (dice por cada URL si responde, si rechaza usuario/clave o si el puerto está bloqueado); el mismo resultado sale en el log al arrancar (`ICE: TURN … → OK`). Si una llamada no conecta, la pantalla ahora indica el motivo real (usuario/clave rechazados o TURN inalcanzable).

El log del servidor indica al arrancar si hay TURN (`ICE servidores listos · TURN: metered`). Si no hay TURN, la llamada avisa en pantalla a los 7 s qué está pasando. Las llamadas requieren HTTPS (o `localhost`) para que el navegador permita el micrófono y la cámara.

## Chat privado E2EE

Los mensajes, audios y adjuntos nuevos se cifran en el navegador con ECDH P-256, HKDF-SHA-256 y AES-GCM-256 antes de enviarse. El servidor guarda y retransmite los sobres cifrados; el tipo y el contenido del mensaje no quedan guardados como texto plano. El servidor aún ve quién escribe a quién y cuándo. La clave privada de cada cuenta se cifra con una clave derivada de su contraseña (PBKDF2-SHA-256) y se almacena en una bóveda cifrada para permitir el acceso desde otros dispositivos. El navegador desbloquea la clave con la contraseña al iniciar sesión; una sesión restaurada puede pedirla al abrir el chat. La huella de la clave pública del contacto queda fijada en ese dispositivo; si cambia, Crix avisa antes de permitir leer o enviar.

El chat y las llamadas son **solo entre amigos**: la lista de contactos muestra únicamente a tus amigos y el servidor rechaza mensajes y llamadas entre cuentas que no se hayan aceptado como amigas. Ambas cuentas deben iniciar sesión una vez con esta versión para crear sus claves. Si se pierde la contraseña, no hay recuperación de la clave privada ni de los mensajes E2EE. Los mensajes anteriores a esta versión estaban en texto plano y se eliminan al actualizar; no pueden convertirse retroactivamente en E2EE. El servidor conserva el historial cifrado mientras el almacenamiento persistente tenga espacio disponible. Los adjuntos del chat tienen un límite de 10 MB. Las llamadas que muestra la interfaz siguen siendo una simulación y no se incluyen en este cifrado de mensajes.

Crix no agrega filtros de moderación de contenido. La privacidad de las publicaciones y el aislamiento técnico de scripts del editor siguen aplicándose.

## Crix Hub y scripting

**Crix Hub** (antes Crix Studio) incluye una escena 3D con Explorador filtrable, inspector de propiedades, selección, movimiento, rotación, escala, ajuste a cuadrícula, historial de deshacer/rehacer, atajos, duplicación, guardado y prueba del juego con retorno directo al editor. También permite importar geometría `.obj` (hasta 2 MB y 60.000 vértices expandidos); la geometría se guarda dentro del proyecto. Los materiales y texturas externos del OBJ no se importan.

### Anclar y soltar piezas

Todas las piezas están **ancladas** salvo que se suelten (`anchored: false`). En el editor: botones **🔒 Anclar** / **🔓 Soltar** (sin selección actúan sobre todo el mapa), el interruptor *Anchored* del inspector y el icono 🔒/🔓 en el Explorador. **⚛ Física** simula la gravedad dentro del editor y al apagarla restaura las posiciones. Al jugar, las piezas sueltas caen y se apoyan sobre otras piezas, tanto en ▶ Probar como en partidas online.

### Color, materiales y texturas

El inspector tiene un selector de **color** (muestra, hexadecimal, paleta de 28 colores, recientes y gotero en los navegadores que lo ofrecen) con vista previa en vivo y un único paso de deshacer por arrastre, una grilla visual de **17 materiales** (plástico liso, plástico, ladrillo, madera, tablones, metal, chapa, neón, vidrio, hielo, pasto, arena, hormigón, roca, mármol, adoquín y tela) que se ven distintos de verdad —patrones procedurales que se repiten según el tamaño de la pieza— y un control de transparencia. Podés **importar tus propias texturas** (PNG, JPG, WEBP o GIF): se ajustan a 512 px como máximo, se guardan como archivos en el servidor (hasta 16 y 450 KB cada una por juego), se pueden reutilizar en otras piezas, elegir su tamaño de repetición y mezclarlas o no con el color. Cualquier persona que juegue ese juego las ve igual; en juegos privados solo las ven quienes tienen acceso.

### Juegos completos sin programar

Cada pieza tiene un **Comportamiento**: ☠ lava/daño, ⬆ trampolín, 🚩 checkpoint, ⚡ acelerador, 🪙 moneda, 💚 cura, 🌀 teletransporte (por nombre de pieza) y 🏆 meta. El jugador tiene vida, monedas y reaparición (en el último checkpoint) con HUD propio. **⚙ Juego** ajusta velocidad, salto, gravedad, vida máxima, mensaje de bienvenida y jugadores máximos por servidor.

### Editor de GUI

**🖼 GUI** abre un editor visual (arrastrar, redimensionar, flechas para ajustar, Ctrl+D duplica, Supr borra) con Marcos, Textos, Botones, **Botones con imagen** (imagen propia + texto opcional + las mismas acciones que un Botón; se hunden al presionar y se aclaran al pasar el mouse; `gui.get("Nombre").onClick(fn)` también funciona), Imágenes, Barras de progreso y Cajas de texto, varias pantallas por juego y plantillas (HUD, menú, contador con script). Los textos admiten `{coins}`, `{health}`, `{maxHealth}`, `{deaths}` y `{time}`; una Barra puede enlazarse a la vida; un Botón puede mostrar/ocultar pantallas, teletransportar, reaparecer, mostrar un mensaje o salir, sin escribir código. Los elementos se controlan desde un `ScriptCliente` con `gui.get("Nombre")`. Las imágenes se guardan dentro del proyecto (máx. ~380 KB) y el texto nunca se interpreta como HTML.

### Editor de código

Resaltado de sintaxis, autocompletado de la API (Ctrl+Espacio), plantillas (`onStart`, `onTouched`…), autoindentado, cierre automático de paréntesis/comillas, Tab/Shift+Tab, Ctrl+/ para comentar, Ctrl+S guardar, Ctrl+Enter ejecutar, chequeo de sintaxis en vivo, ejemplos listos y un panel **📖 API** con la documentación.

El lenguaje con ejecución completa es **JavaScript**. En el modo **Probar** del editor, los scripts corren en un Web Worker local. En una partida publicada, los `Script` corren una sola vez por instancia en `script-runner.js`, un proceso aparte con un isolate de V8; los `ScriptCliente` siguen corriendo en cada navegador. `onStart(player, players)` inicia el script, `onUpdate(dt, player, players)` corre hasta 20 veces por segundo mientras hay jugadores y `onStop(player, players)` se llama al cerrar la instancia. Los cambios de mundo del servidor se validan, se replican a todos los jugadores de esa instancia y se envían como estado inicial a quienes entran más tarde. Partidas distintas mantienen estados distintos. `Modulo` se carga con `require("Nombre")` o `require("id")`; `task.wait(segundos)` y `task.delay(segundos, fn)` permiten programar trabajo dentro del ciclo del servidor. Los `ScriptCliente` (y los `Script` en ▶ Probar) disponen además de: `gui` (`gui.get(nombre).text/.visible/.value/.onClick(fn)/.onSubmit(fn)`, `gui.show/hide/toast`), `localPlayer` (`setSpeed`, `setJump`, `teleport`, `damage`, `heal`, `setHealth`, `kill`, `addCoins`, `setCheckpoint`, `say`, y las propiedades `health`, `maxHealth`, `coins`, `deaths`, `position`), eventos (`game.onTouched(pieza, fn)`, `game.onKey(tecla, fn)`, `game.on("died"|"won"|"coin", fn)`), `task.every(segundos, fn)` / `task.cancel(id)`, `time()` y `math.lerp/clamp/dist/tan/atan2/log/exp/sign`. Los `Script` de servidor no tienen `gui`, `localPlayer` ni teclas: para eso son los `ScriptCliente`.

La API disponible incluye:

```js
const id = game.createPart({
  name: "Plataforma",
  type: "Block", // Block, Sphere, Cylinder, Wedge o Andamio
  position: { x: 0, y: 8, z: 0 },
  size: { x: 4, y: 1, z: 4 },
  color: "#5b8def",
  anchored: false,
  canCollide: true
});

game.updatePart(id, { anchored: true, canCollide: false });
game.destroyPart(id);
const player = game.getPlayer();
const players = game.getPlayers();
const parts = workspace.getChildren();
const ground = workspace.findFirstChild("Suelo");
```

Las piezas con `anchored: false` reciben gravedad del servidor; las piezas con `canCollide: false` atraviesan el escenario y el jugador. Las posiciones de piezas se sincronizan con los demás jugadores. La física actual resuelve gravedad y colisiones verticales sencillas; todavía no es un sistema físico completo. El proceso limita cada instancia a 8 `Script`, 500 piezas, 16 MB de memoria de isolate como referencia, 25 ms por evento y 20 instancias con scripts activas por proceso. Cada callback tiene presupuesto de CPU para que un bucle infinito no congele el servidor web.

**Física realista (Rapier).** Las piezas con `anchored: false` y colisión se simulan con [Rapier](https://rapier.rs) (`crix-rigid.js`), el mismo código en el servidor y en la prueba local del Hub: rotación 3D completa (las cajas vuelcan y ruedan), masa = densidad × volumen, fricción de Coulomb y rebote por material, apilamiento estable, cuerpos que se duermen en reposo y detección continua de colisiones (nada atraviesa paredes finas). Formas: `Block`, `Sphere`, `Cylinder`, `Cone`, `Wedge` (casco convexo), `Andamio` e `ImportedMesh` (caja de su tamaño). Una pieza anclada que un script mueve (plataforma, ascensor) arrastra y empuja lo que tiene encima. Propiedades opcionales de pieza: `density`, `friction`, `bounce`, `drag`, `gravityScale`. Un jugador que camina contra una pieza suelta la empuja con una fuerza limitada: las livianas ceden y las pesadas no. Para volver a la física clásica, el mapa define `physicsMode: "classic"` (también se usa si Rapier no cargó). Scripts de servidor: `setVelocity`, `addImpulse` y `getVelocity` siguen igual; la masa y la velocidad angular están en `worldPhysics.getMass/getAngularVelocity/setAngularVelocity`. Límites actuales: los jugadores colisionan con la caja que envuelve a una pieza que está girando (no con su forma exacta), y las piezas `ImportedMesh` usan una caja.

**Física y contactos en el servidor.** La gravedad de las piezas con `anchored: false` corre en `world-physics.js` a 60 pasos por segundo (los mismos valores que el cliente) y usa la caja de cada pieza tal como se dibuja: con su rotación y con el origen real de cada forma (la cuña tiene el origen en la base). Una pieza apoyada acompaña a su soporte, así que ascensores y plataformas movidas con `updatePart` la llevan consigo; si un script cambia a mano la posición de una pieza dinámica, se descarta su velocidad. Los `Script` pueden enterarse de los choques:

```js
game.onTouched("Lava", (jugador, info) => { });   // jugador es null si la toca otra pieza
game.onTouchEnded("Lava", (jugador, info) => { });
game.onImpact("Caja", info => { }, 5);            // solo golpes de al menos 5 u/s (por defecto 2)
const caja = game.getPart("Caja");                // estado actual, también por id
```

`info` trae `speed` (velocidad relativa en u/s; en un aterrizaje es la velocidad exacta de caída), `normal` (de la otra pieza hacia esta), `velocity` (relativa), `part` y `other` (`{ kind: "player" | "part", name, x, y, z… }`). Los toques se calculan solo para las piezas que algún script registró por nombre o id, usan la caja barrida entre ticks (una bala rápida no atraviesa una pared fina; un salto de más de 16 unidades en un tick se considera teletransporte) y no se disparan por solapamientos que ya existían al crear la pieza. Los jugadores que llegan a `onUpdate` incluyen `velocity`, `height`, `size` y `bounds` (el origen `x, y, z` está en los pies).

**Límites actuales:** JavaScript es el lenguaje con soporte completo. CrixScript conserva una conversión básica de sintaxis tipo Lua; no es un intérprete completo. Los `Script` sí se ejecutan en el servidor y replican el mundo de su instancia; `ScriptCliente` es local, por lo que el estado que crean (GUI, monedas, piezas creadas por un ScriptCliente) es de cada jugador y no se comparte con los demás. Todavía no hay `Senal` reales entre cliente y servidor, animaciones personalizadas guardables (el almacenamiento persistente existe como `game.getDataStore`, ver *DataStore, fetch y NPC en movimiento*); los elementos *Sound*, *Bloom*, *Blur* y *SunRays* del Explorador son marcadores. `ScriptsServidor` y `ScriptsCliente` distinguen el tipo de ejecución, aunque la jerarquía de servicios todavía es básica. `isolated-vm` limita memoria y tiempo, pero ejecutar código público requiere mantener Node y el módulo nativo actualizados; para alojar scripts de personas desconocidas a gran escala conviene correr `script-runner.js` en un contenedor sin privilegios separado del servidor web. Esto todavía no incluye todas las capacidades de Roblox Studio o Unity, ni intérpretes para todos los lenguajes, binario o ensamblador.

Hay un solo tipo de NPC (🧍 Personaje) y es el mismo cuerpo que el del jugador; se construye como humanoide 3D con articulaciones básicas y animación procedural; todavía no hay editor visual de rigging, huesos ni animación (ver *Lo que todavía no existe en avatares y NPC*).

### Asistente de IA en Crix Hub

El botón **🤖 Asistente** de Crix Hub abre una ventana flotante (se mueve, se redimensiona, se minimiza y se cierra; recuerda su posición) donde se le pide al modelo que edite el proyecto abierto: **piezas** (crear, modificar, borrar), **scripts** (crear o reescribir `Script`, `ScriptCliente` y `Modulo`), **iluminación**, **ajustes del juego**, **pantallas de GUI** y el nombre del proyecto. Los cambios se aplican directo en el editor, por el mismo camino que los cambios manuales: se pueden deshacer con Ctrl+Z (o con el botón *Deshacer estos cambios* del chat), viajan por el modo equipo y se guardan con 💾. No se guarda nada en el servidor hasta que la persona guarda. El asistente ve el estado actual del proyecto (piezas, scripts, ajustes, GUI) en cada mensaje.

El servidor no ejecuta el modelo: reenvía la conversación a cualquier endpoint compatible con la API de OpenAI (`/v1/chat/completions`) y la clave queda en el servidor. Variables de entorno:

| Variable | Valor |
| --- | --- |
| `CRIX_AI_BASE_URL` | URL del servidor del modelo, por ejemplo `http://mi-gpu:8000/v1`. Sin esta variable el asistente queda desactivado. |
| `CRIX_AI_MODEL` | (opcional) por defecto `mshodiqul/qwen3.5-9b-uncensored` |
| `CRIX_AI_API_KEY` | (opcional) clave o token que pida el endpoint |
| `CRIX_AI_THINKING` | (opcional) `1` deja que Qwen razone antes de responder: mejores resultados, bastante más lento. Por defecto apagado. |
| `CRIX_AI_MAX_TOKENS` | (opcional) tope de la respuesta, por defecto 3500 |
| `CRIX_AI_TIMEOUT_MS` | (opcional) por defecto 180000 |

**Dónde correr el modelo.** `mshodiqul/qwen3.5-9b-uncensored` no está disponible en ningún proveedor de Inference Providers de Hugging Face, y 9.000 millones de parámetros en BF16 necesitan una GPU con unos 20 GB de VRAM, así que no puede correr en el plan gratis de Render. Opciones: un Inference Endpoint dedicado de Hugging Face, una GPU alquilada o propia, o cualquier servidor compatible con OpenAI. Con vLLM:

```bash
vllm serve mshodiqul/qwen3.5-9b-uncensored --max-model-len 32768 --reasoning-parser qwen3
# CRIX_AI_BASE_URL=http://TU-HOST:8000/v1
```

El asistente no usa *tool calling* nativo: el modelo escribe bloques ` ```crix:accion ` (`add_parts`, `update_parts`, `delete_parts`, `set_script`, `delete_script`, `read_script`, `set_lighting`, `set_settings`, `set_gui`, `rename_project`) y el editor los valida (rangos, colores, materiales, tipos) antes de aplicarlos; lo que no cumple se ignora y se informa en el chat. Por eso funciona con cualquier backend sin flags especiales. Rutas: `GET /api/ai/status` y `POST /api/ai/chat` (requieren sesión).

Al ser un modelo sin filtros, cualquier persona con sesión podría usarlo para generar lo que quiera dentro de sus propios proyectos: el asistente está abierto a todas las cuentas, sin límite de pedidos por persona.


## Nombres y unidad de medida

Crix usa nombres propios (no los de otros motores) y una escala pensada para ser realista.

**Unidad.** No hay «studs»: la unidad se llama **unidad** (`u`). **1 u ≈ 0,57 m**, así que el avatar (3,05 u de alto) mide unos 1,75 m. Velocidades en `u/s`, gravedad 64,8 `u/s²`. Es solo el nombre y la equivalencia: la física y los juegos guardados no cambian.

**Nombres.** Los juegos guardados con los nombres anteriores se convierten solos al cargarlos (`crix-names.js`, en el navegador y en el servidor), y los scripts viejos siguen funcionando (`game.motor6d`, `game.weld`, `game.createJoint('Motor6D', …)`, `workspace`, `HumanoidRootPart` y `humanoid` se traducen a los nombres nuevos).

| Antes | Ahora |
| --- | --- |
| `Motor6D` | `Articulacion` (`game.articulacion(a, b, props)`) |
| `Weld` / `WeldConstraint` | `Soldadura` / `SoldaduraFija` (`game.soldar(a, b)`) |
| `Hinge` / `BallSocket` / `Prismatic` | `Bisagra` / `Rotula` / `Deslizador` |
| `Rod` / `Rope` / `Spring` | `Varilla` / `Cuerda` / `Resorte` |
| `Humanoid` | `Cuerpo` (en `game.getModel(...)`: `cuerpo`) |
| `HumanoidRootPart` | `RaizCuerpo` |
| `Part0` / `Part1` (uniones) | `PiezaA` / `PiezaB` |
| `TrussPart` | `Andamio` |
| `LocalScript` / `ModuleScript` / `RemoteEvent` | `ScriptCliente` / `Modulo` / `Senal` |
| `Workspace` | `Mundo` (en scripts: `game.mundo.buscar(nombre)`, `game.mundo.piezas()`) |
| `ServerScriptService` / `LocalScriptService` / `StarterPlayerScripts` / `ReplicatedStorage` | `ScriptsServidor` / `ScriptsCliente` / `ScriptsJugador` / `AlmacenCompartido` |

## Objetos, uniones y Output

Crix Hub tiene un modelo de objetos propio (ver *Nombres y unidad de medida* más abajo). **Nada trae comportamiento propio**: todo se programa con Scripts.

**Menú 🧩 Objetos** (barra del Hub, junto a NPC): inserta `Model`, `Folder`, `Cuerpo` (solo datos), `Attachment`, uniones (`Soldadura`, `SoldaduraFija`, `Articulacion`, `Bisagra`, `Rotula`, `Deslizador`, `Varilla`, `Cuerda`, `Resorte`), luces (`PointLight`, `SpotLight`, `SurfaceLight`) y efectos (`ParticleEmitter`, `Fire`, `Smoke`, `Sparkles`). Para uniones, luces y efectos primero se selecciona la pieza (PiezaA / padre). Al elegir PiezaB en el inspector la unión conserva la pose actual (nada salta).

**NPC = Model.** Los NPC de la biblioteca ya no son una pieza con IA: son un `Model` con el esqueleto completo del avatar: RaizCuerpo + 25 piezas (Hips, Spine, Chest, Neck, Head, Jaw, Teeth, EyeL/R, ShoulderL/R, UpperArmL/R, LowerArmL/R, HandL/R, UpperLegL/R, LowerLegL/R, FootL/R, ToesL/R) unidas por 25 `Articulacion` con el nombre del hueso. Las 16 piezas del cuerpo usan la malla real de `crix-avatar.glb` (propiedad de pieza `avatarMesh`) y un `Cuerpo` con sus valores. No caminan, no tienen vida ni dañan: eso lo escribe el script. Los mapas viejos con `isNPC` se convierten solos a Model al abrirlos o jugarlos (nombre, posición, color y vida pasan al Model/Cuerpo; ya no hay IA). Los personajes se insertan desde 🧩 Objetos → Personajes y viven dentro de Mundo como cualquier Model.

**El jugador también es un Model.** Cada jugador tiene el mismo Model que un NPC: `RaizCuerpo` + 25 piezas con los nombres de los huesos del avatar + 25 `Articulacion` + `Cuerpo`. Desde un Script de servidor (`game.getModel("NombreOId")`) o un ScriptCliente (`game.getModel("me")`) devuelve `{ id, name, isPlayer, userId, root, rootPart, parts:{Hips:"pp:<id>:Hips",…}, joints:{UpperArmL:"pj:<id>:UpperArmL",…}, humanoid:{Health,MaxHealth,WalkSpeed,JumpPower,HipHeight,DisplayName} }`. Las uniones del jugador se mueven con la misma API que las de cualquier Model: `game.updateJoint(model.joints.UpperArmL, { targetAngle: 1.2 })` (radianes; también `transform:{rx,ry,rz}` y `duration`), y el avatar se anima igual que antes (`playAnimation`, `setBone`, `setPose` siguen funcionando y se replican a todos). El cuerpo del jugador se dibuja con el esqueleto de `crix-avatar.js`, que es la misma tabla de huesos que usa el rig de los NPC.

**Propiedades de pieza** (sección «Propiedades de la pieza» del inspector): Shape, Reflectance, CastShadow, CanCollide, CanTouch, CanQuery, CollisionGroup, Density, Friction, Elasticity, Drag, GravityScale, Massless, Locked, Tags y Attributes.

**🔗 Uniones** (botón de la barra) prueba motores y bisagras en el editor y al parar vuelve todo a su sitio. **🩺 Revisar** busca uniones rotas, modelos sin PrimaryPart, nombres repetidos, etc.

**API de scripts** (Script de servidor, ScriptCliente y ▶ Probar):
```js
const npc = game.getModel("Guardia");          // { id, name, root, rootPart, parts:{nombre:id}, joints:{nombre:id}, humanoid:{Health,…} }
const j = game.createJoint("Articulacion", a, b, { axis: "y", mode: "velocity", angularVelocity: 3 });
game.updateJoint(npc.joints["UpperArmL"], { mode: "servo", targetAngle: 1.2, maxVelocity: 20 });
game.destroyJoint(j);   game.weld(a, b);   game.motor6d(a, b, props);
game.setAttribute(id, "equipo", "rojo");   game.getAttribute(id, "equipo");
```
`mode`: `none` (libre) · `servo` (va a `targetAngle`/`targetPosition`) · `velocity` (gira o se mueve sin parar). Las uniones se resuelven en `crix-joints.js` (el mismo código en navegador y servidor). En partidas online el servidor las resuelve y envía `joint_poses` a 20 Hz.

**Output en medio del juego.** Botón 🪲 (arriba a la derecha) o **F9**. Muestra errores de JavaScript, promesas rechazadas, `console.error/warn`, errores de Scripts locales y de servidor, y de las uniones (Part inexistente, ciclos…), con filtros, búsqueda, copiar, limpiar y repetidos agrupados. Se abre sola ante el primer error (botón ⚡ Auto).

Archivos nuevos: `crix-joints.js`, `crix-objects.js`, `crix-fx.js`, `crix-ext.js`, `crix-console.js`. El mapa guarda `joints` e `instances` además de `parts`.

## Sincronización del mundo entre jugadores

Todo lo que cambia en una partida online se ve igual para todos los jugadores de la instancia:

- **Piezas con física** (`anchored:false`): el servidor simula y emite un único paquete `world_delta` por tick (20 Hz) con todas las piezas que se movieron. El cliente **interpola** hacia esas posiciones a 60 Hz (`_stepNetInterp`), así que si alguien empuja una caja, una esfera rueda o un script mueve una plataforma, los demás lo ven fluido y no a saltos. Los saltos grandes (más de 12 unidades) y el snapshot inicial se colocan directamente.
- **Resincronización de seguridad:** cada 2 s el servidor manda `world_sync` con la posición autoritativa de las piezas con física; el cliente corrige suavemente las que ya tiene. Nunca crea piezas nuevas por esta vía.
- **Jugadores nuevos** reciben el estado actual (`room_state`): piezas movidas, creadas/destruidas por scripts y coleccionables ya recogidos.
- **Coleccionables compartidos** (`behavior: coin`): el cliente avisa con `part_collect`; el servidor valida que la pieza exista, que no esté recogida y que el jugador esté cerca, y avisa al resto con `part_collected`. La moneda desaparece para todos y no reaparece para quien entra después.
- Posiciones, animación y rotación de avatares: `player_move` / `player_moved` (20 Hz, con suavizado).

## Motor de físicas y scripts (v2)

### Físicas
- **Jugador a paso fijo (60 Hz):** el movimiento ya no depende de los FPS (antes iba más rápido en monitores de 120/144 Hz). Incluye aceleración, inercia en el aire, *coyote time* y salto guardado, subida automática de escalones (hasta 0.7 unidades), deslizamiento por las paredes (ya no se queda pegado), plataformas móviles que llevan al jugador, y las cajas de colisión solo se recalculan cuando una pieza se mueve.
- **Piezas sueltas (`anchored:false`, servidor):** velocidad en los 3 ejes, fricción según material (hielo desliza, arena frena), rebote, arrastre, gravedad por pieza, choques con paredes y otras piezas, apilado, plataformas móviles que arrastran lo que llevan encima, y el jugador puede empujar piezas ligeras.
- Propiedades por pieza (opcionales): `friction`, `bounce`, `drag` (0–1) y `gravityScale` (-5…5). Si no se indican, se usan los del material.
- Los eventos de contacto (`onTouched`, etc.) ahora también se detectan en choques rápidos que ocurren entre dos ticks.

### Scripts de servidor (nuevas funciones de `game`)
- Física: `setVelocity(id, v)`, `applyImpulse(id, v)`, `getVelocity(id)`, `setPhysics(id, {friction, bounce, drag, gravityScale})` (velocidades en u/s).
- `raycast(origen, dirección, {maxDistance, ignore:[…], players:true})` → `{id, name, distance, point, normal}` o `null`.
- `tween(id, {position, size, x, y, z, sx, sy, sz, rx, ry, rz, transparent}, segundos, easing, alTerminar)`; easings: `linear, quadIn, quadOut, quadInOut, sine, cubicOut, back, bounce`.
- Búsqueda: `findParts(nombre|función)`, `getPartsByTag`, `addTag/removeTag/hasTag`, `getPartsInRadius`, `getPlayersInRadius`, `clonePart`, `destroyAfter`.
- Jugadores: `onPlayerAdded(fn)`, `onPlayerRemoved(fn)` (o funciones globales `onPlayerAdded/onPlayerRemoved`), `teleportPlayer`, `launchPlayer`, `setPlayerSpeed`, `setPlayerJump`, `damagePlayer`, `healPlayer`, `setPlayerHealth`, `killPlayer`, `giveCoins`, `setPlayerCheckpoint`, `message`, `broadcast`.
- Eventos entre cliente y servidor: en un ScriptCliente `game.fireServer("nombre", datos)` y `game.onServerEvent("nombre", fn)`; en el Script de servidor `game.onClientEvent("nombre", (jugador, datos) => …)`, `game.fireClient(jugador, "nombre", datos)` y `game.fireAllClients("nombre", datos)`. Límites: 4 KB por evento, 30/s por jugador. **Valida siempre los datos que llegan del cliente.**
- Eventos entre scripts: `game.on(nombre, fn)` / `game.emit(nombre, …)`.
- Temporizadores: `task.every(segundos, fn)`, `task.cancel(id)`, `task.spawn(fn)`; `task.delay` devuelve un id.
- Utilidades: `Vector3.new(x,y,z)` (add, sub, mul, dot, cross, lerp, distance, magnitude, unit), `math.lerp/clamp/dist/round/random(a,b)`.
- Un error ya no apaga el script a la primera: se registra y solo se desactiva tras 10 errores seguidos. Límite de cambios al mundo: 300/s.

### DataStore, fetch y NPC en movimiento (solo `Script` de servidor)

Los tres son asíncronos o dependen del reloj del servidor, así que se usan con `async`/`await` en **JavaScript** (CrixScript no tiene `await`). Una función `async` que falla ya no se pierde: el error aparece en la consola del juego.

**DataStore: guardado persistente por juego.** Los datos viven dentro de la base JSON (`DB.datastores[idDelJuego]`), se respaldan igual que el resto (S3/Supabase, copias diarias) y se sincronizan entre instancias (`db-sync.js` trata el DataStore de cada juego como un registro; si dos instancias escriben a la vez gana la escritura más reciente de ese juego). Al borrar un juego se borra su DataStore; al migrar su id se mueve con él.
```js
const puntos = game.getDataStore('Puntos');                 // un DataStore por nombre
game.onPlayerAdded(async (jugador) => {
  const datos = await puntos.get(String(jugador.userId));   // valor guardado o null
  game.message(jugador, 'Monedas guardadas: ' + (datos ? datos.monedas : 0));
});
await puntos.set(clave, { monedas: 5, nivel: 2 });          // cualquier JSON (máx. 16 KB)
await puntos.increment('partidas', 1);                      // atómico → el número nuevo
await puntos.update(clave, v => ({ ...(v || {}), nivel: 3 })); // lee, aplica y guarda (undefined = no cambiar); misma clave en fila
await puntos.remove(clave);
await puntos.keys({ prefix: 'j_', limit: 50 });             // claves
await puntos.top(10);                                       // [{key, value}] de mayor a menor entre los números (rankings)
```
Límites: nombre de DataStore de 1–50 caracteres (letras, números, espacio, `. : _ -`), clave de 1–100, valor de 16 KB, 20 DataStores por juego, 5000 claves por DataStore, 1 MB por juego y 60 pedidos por segundo por instancia. Los errores rechazan la promesa; usá `try/catch`. El DataStore **no** existe en `ScriptCliente`: el cliente pide con `game.fireServer` y el servidor responde con `fireClient`. Lógica pura y probable en `datastore.js`.

**fetch: HTTP/HTTPS saliente.**
```js
const r = await fetch('https://api.ejemplo.com/dato', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: { a: 1 } });
if (r.ok) { const datos = await r.json(); print(datos); }   // también r.text(), r.status, r.headers.get('content-type'), r.truncated
```
`game.fetch` es lo mismo. Métodos `GET, HEAD, POST, PUT, PATCH, DELETE`; `body` puede ser texto u objeto (se manda como JSON). Como los scripts los escribe cualquiera que publique un juego, `script-fetch.js` es un cliente enjaulado: solo `http`/`https`, puertos 80/443/8080/8443, sin usuario:clave en la URL, **sin llegar a `localhost`, IPs privadas, link-local (incluido `169.254.169.254`, el metadato de la nube), CGNAT, multicast ni reservadas** (se valida la IP resuelta en la propia conexión, así que el DNS rebinding tampoco pasa, y se revalida cada redirección, máx. 3), 8 s por pedido, respuesta de 256 KB como máximo (se corta y `truncated` es `true`), pedido de 64 KB, 30 por minuto y 5 simultáneos por instancia y 20 en todo el servidor. No se envían cookies ni se devuelven `set-cookie`, y `Authorization` no se reenvía a otro dominio en una redirección. Variables de entorno (opcionales):

| Variable | Efecto |
| --- | --- |
| `CRIX_FETCH=off` | Apaga `fetch` en todo el servidor |
| `CRIX_FETCH_ALLOW` | Lista separada por comas de dominios permitidos (y sus subdominios); si está, solo se puede llegar a ellos |
| `CRIX_FETCH_ALLOW_PRIVATE=1` | Permite IPs privadas y cualquier puerto (**solo para pruebas locales**, no lo uses en producción) |

Nunca pongas claves secretas de API dentro de un script: cualquiera que pueda editar el juego las ve.

**NPC en movimiento.** Se identifican por el nombre exacto del editor (o su id).
```js
const mov = game.moveNpc('Guardia', { x: 20, z: -5 }, { speed: 8 });  // camina en línea recta (u/s; 8 por defecto)
print(mov.eta, mov.distance);                                         // segundos y unidades que le faltan
if (await mov.done) game.playAnimation('Guardia', 'wave');            // true al llegar, false si otra orden lo interrumpe (también opts.onArrive)
game.teleportNpc('Guardia', { x: 0, z: 0 });                          // instantáneo
game.stopNpc('Guardia');                                              // se frena donde está
game.getNpc('Guardia');                                               // { id, name, x, y, z, moving, eta } o null
game.getNpcs();                                                       // todos
game.setNpcWander('Guardia', true);                                   // vuelve a pasear alrededor de donde esté
```
Se mueve en `x`/`z` (la altura no cambia). Mover un NPC lo deja de hacer pasear (como `setNpcWander(nombre, false)`). Cómo funciona: la posición de un NPC es una función de la hora del servidor (`CrixAvatar.npcPosition` en `crix-avatar.js`, la usan igual el navegador, el servidor y el proceso de scripts); el script manda una orden `move` con el punto de partida, el destino, la velocidad y la hora de inicio, y los clientes interpolan solos con el reloj del servidor (`serverNow` en `room_state` y `ts` en `avatar_cmd`). Así todos lo ven en el mismo lugar, quien entra tarde lo ve donde corresponde y no hay tráfico por cuadro. Solo valen NPC: `move` se descarta si el destino es un jugador (para eso está `teleportPlayer`) y los clientes no pueden mandarlo. No hay búsqueda de caminos ni colisiones del NPC: atraviesa lo que encuentre, así que para recorridos con obstáculos encadená puntos. Un bucle de patrulla tiene que esperar de verdad en cada vuelta:
```js
async function onStart() {
  while (true) {
    await game.moveNpc('Guardia', { x: 20, z: 0 }).done; await task.wait(1);
    await game.moveNpc('Guardia', { x: -20, z: 0 }).done; await task.wait(1);
  }
}
```

### Avatares: huesos, cara y animaciones
Todos los personajes (tu avatar, los demás jugadores y los NPC) usan el mismo esqueleto, definido en `crix-avatar.js` (se carga en el navegador y el servidor lo reutiliza para validar). Mide ~3.1 unidades, igual que la caja de colisión.

- **24 huesos con jerarquía real**: `Hips → Spine → Chest → Neck → Head (+ Jaw, EyeL, EyeR)`, `ShoulderL/R → UpperArmL/R → LowerArmL/R → HandL/R`, `UpperLegL/R → LowerLegL/R → FootL/R → ToesL/R`. Rotar un hueso mueve todo lo que cuelga de él. También valen alias (`cabeza`, `brazoDer`, `manoIzq`, `pieDer`, `LeftArm`…).
- **Un solo aspecto: el muñeco `crix-avatar.glb`** (el `Rigged_Crix_Rig.glb`: cabeza esférica negra, cuerpo blanco articulado de piezas rígidas). Se carga una vez con `GLTFLoader.js` y cada pieza se monta sobre su hueso lógico (con los brazos ya bajados, la T-pose del archivo no se usa), así que todas las animaciones, `setBone`, accesorios y la red funcionan igual que antes. Los avatares creados antes de que termine de cargar aparecen solos al estar listo el modelo; si el `.glb` no carga, se usa el muñeco básico de antes (`CrixAvatar.modelState()` dice `ready` o `failed`). También sin pelo (`FORCE_CLAY`).
- **Cara reconstruida**: la cara original del `.glb` eran planos sueltos (ojos y boca) que flotaban fuera de la esfera y se cortaban al acercar la cámara, así que se descartan y la cara se dibuja curvada sobre la cabeza (`buildModelFace`). Ojos blancos con pupila y brillo, párpado negro que baja e inclina (enojo/tristeza), cejas, boca blanca deformable (abierta, curva, ancho, lengua), parpadeo (a veces doble), mirada con sacádicos y visemas al hablar.
- **Expresiones** (`/cara`, `game.setFace`, editor): `neutral, happy, sad, angry, surprised, sleepy, wink, smug, scared, talk, dead` y nuevas `laugh` (ojos ^ ^), `cry` (lágrimas), `love` (corazones), `dizzy` (espirales), `hurt` (> <), `yawn`, `tongue`, `evil`. En español: `/cara risa`, `llanto`, `amor`, `mareado`, `dolor`, `bostezo`, `lengua`, `malvado`.
- **Animación procedural por capas**: locomoción (reposo, caminar→correr según la velocidad real, salto, caída, amortiguación al aterrizar) + gestos encima + órdenes de script, todo mezclado con cuaterniones (transiciones suaves entre cualquier pose). Gestos: `wave, cheer, point, clap, dance, attack, punch, shrug, salute, sit, crouch, sleep, dead, swim, tpose, think, laugh` y nuevos `nod` (asentir), `no` (negar), `bow` (reverencia), `facepalm`, `flex` (músculos), `stretch`, `yawn`, `kick`, `spin`, `jumpingjacks`, `robot`, `floss`, `cry`, `fistpump`, `lookaround`, `backflip` (también en español: `saludar, bailar, aplaudir, sentarse, asentir, reverencia, patada, girar, voltereta`…). Corrección: las poses originales tenían el eje Z de los huesos laterales invertido (los brazos quedaban hacia dentro, apretados contra el torso, y en el salto se cruzaban); ahora apuntan hacia afuera.
- **Chat**: `/e bailar`, `/e wave`, `/e stop`, `/cara feliz`.

**API para Script de servidor** (se replica a TODOS los jugadores de la instancia y la reciben también quienes entran tarde). `objetivo` = un jugador (objeto o userId), `'*'` (todos los jugadores) o el nombre/id de un NPC. Rotaciones en **grados**.
```js
game.setBone(jugador, 'Head', { rotation:{x:20, y:40, z:0}, duration:0.3 });   // rotar (con transición)
game.setBone(jugador, 'UpperArmR', { rotation:[-90,0,0], mode:'add', weight:0.5 }); // 'add' se suma a la animación; 'set' la reemplaza
game.setBone(jugador, 'Head',  { scale:2 });                    // agrandar una parte (número o [x,y,z])
game.setBone(jugador, 'HandL', { offset:[0,0.3,0], color:'#ff0000', visible:true }); // mover, pintar, ocultar
game.setPose('*', { Chest:[10,0,0], UpperArmL:{x:-80}, Head:{x:-15} }, { duration:0.4 }); // varios huesos a la vez
game.playAnimation(jugador, 'dance', { speed:1.2 });            // loop:false + duration:3 para cortarlo solo
game.stopAnimation(jugador);  game.resetBone(jugador, 'Head');  game.resetAvatar(jugador);
game.setFace(jugador, 'angry', /*hablando*/ false);             // null = automática
game.setLook(jugador, { style:'stick', skin:'#ffd9b3', shirt:'#e0554f', hair:'spiky', hairColor:'#222222', scale:1.2 });
game.addAccessory(jugador, 'espada', 'HandR', { shape:'box', size:[0.12,1.8,0.12], offset:[0,-0.5,0.25], rotation:[0,0,0], color:'#dddddd', opacity:1, emissive:'#000000' });
game.removeAccessory(jugador, 'espada');                        // formas: box, sphere, cylinder, cone, capsule (hasta 24 por avatar)
game.setNpcWander('Guardia', false);                            // el NPC deja de pasear y se queda donde está (true = vuelve a pasear)
game.moveNpc('Guardia', { x:10, z:5 }, { speed:8 });            // camina hasta ahí (ver «DataStore, fetch y NPC en movimiento»)
```
Constantes útiles: `game.BONES`, `game.ANIMATIONS`, `game.FACES`, `game.HAIRS`, `game.SHAPES`.

**ScriptCliente / ▶ Probar**: `localPlayer.setBone(...)`, `localPlayer.setPose(...)`, `localPlayer.playAnimation(...)`, `setFace`, `setLook`, `addAccessory`, `removeAccessory`, `resetAvatar` controlan TU avatar y se replican a los demás (máx. 20 mensajes/s); `game.setBone(nombreNpc, ...)` en un ScriptCliente solo cambia lo que ves tú.

**NPC**: ahora son personajes completos. Una parte NPC puede traer `look` (mismo formato que `setLook`); los NPC nuevos de la biblioteca ya traen uno. Los NPC pasean con un reloj compartido, así todos los jugadores los ven en el mismo lugar.

**Lo que todavía no existe en avatares y NPC**:
- **Los NPC sí se mueven por script** (`game.moveNpc`, ver *DataStore, fetch y NPC en movimiento*), pero en línea recta: no hay búsqueda de caminos ni colisiones del NPC con el mapa.
- **No hay animaciones personalizadas guardables.** No se pueden crear, guardar ni reutilizar animaciones propias (ni como archivo ni dentro del juego). Hoy se arman combinando las animaciones existentes con `setBone` y `setPose`, y esa combinación hay que volver a pedirla desde el script cada vez.
- **No hay un panel visual para editar huesos** dentro del editor de mapas. Los huesos se controlan solo por código (`setBone`, `setPose`) o, para el aspecto, desde **Perfil → 🧍 Avatar**.

**Seguridad y límites**: el servidor valida cada orden con las mismas reglas que el cliente (rotaciones ±3600°, posiciones ±20, escala 0.01–20, colores `#rrggbb`, nombres de hueso/animación conocidos), guarda como máximo 24 KB de estado por avatar y cuenta cada orden dentro del límite de 300 cambios/s del mundo. La apariencia (`look`) es cosmética: no cambia la caja de colisión.

### CrixScript (nuevo traductor)
Reescrito con tokens (`crixscript.js`): ya no rompe cadenas ni comentarios, y soporta `if/elseif/else`, `while`, `for i = a, b, paso`, `for k, v in pairs/ipairs`, `repeat … until`, `function` anónimas / con nombre / `a.b.c` / `a:b`, tablas `{a = 1}` y `{1, 2, 3}`, `~=`, `..`, `and/or/not`, `nil`, `#`, `^`, `a, b = x, y` y `return a, b`. Incluye `table.insert/remove/concat/sort`, `string.format/sub/upper/lower/split/rep` y `os.time`. **Las listas empiezan en 0** (son arreglos de JavaScript).

## API principal

| Ruta | Uso |
|---|---|
| `POST /api/register` | Crear una cuenta y una sesión |
| `POST /api/login` | Iniciar sesión |
| `GET /api/session` | Consultar la cuenta de la sesión actual |
| `POST /api/logout` | Cerrar y revocar la sesión actual |
| `GET /api/maps` | Listar creaciones públicas de la plataforma y contenido privado autorizado |
| `POST /api/maps` | Crear o guardar un juego propio |
| `GET /api/maps/:id/instances` | Ver las instancias activas de un juego autorizado |
| `POST /api/maps/:id/instances` | Crear una instancia de partida nueva |
| `GET /api/videos` | Listar videos públicos y privados autorizados |
| `POST /api/videos` | Crear o actualizar los datos de un video propio |
| `PUT /api/videos/:id/file` | Subir el archivo del video (binario); recién ahí se publica y se avisa a todos |
| `GET /api/videos/:id/stream` | Reproducir un video por streaming con rangos (los privados aceptan `?t=` con la sesión) |
| `GET /api/ice` | Servidores ICE (STUN/TURN) para las llamadas |
| `POST /api/maps/:id/textures` | Subir texturas de un juego propio |
| `GET /api/maps/:id/textures/:tid` | Descargar una textura (con caché) |
| `GET /api/convs/:userId/:convId` | Sincronizar sobres E2EE de una conversación propia |
| `POST /api/convs/:convId` | Guardar y retransmitir un mensaje cifrado |
| `GET /api/e2ee/keys/:id` | Obtener la clave pública de una cuenta |
| `POST /api/e2ee/keys` | Registrar una clave pública y bóveda privada cifrada |
| `GET /api/online` | Personas en línea con el juego e instancia que están jugando (si tenés acceso) |
| `POST /api/join-user/:id` | Obtener el juego e instancia de una persona en línea para unirte a su servidor |
| `GET /status` | Consultar el estado del servidor |

Solo se publican los archivos del cliente (`index.html`, `service-worker.js`, `manifest.webmanifest`, `crix-icon.svg`); el código del servidor ya no se sirve por HTTP. El registro y el login tienen límite de intentos por IP. Las rutas de escritura requieren una sesión Bearer; las operaciones administrativas también comprueban el rol en el servidor.


## Acceso directo de un juego

En la ficha de cada juego público hay un botón **📌 Acceso directo**: agrega el juego a la pantalla de inicio (o al escritorio) con su nombre y su propio ícono, y al tocarlo abre ese juego. En **Publicar** el creador elige el **ícono del acceso directo** (se recorta cuadrado); si no elige ninguno se usa la miniatura. Cada juego tiene su manifiesto en `/juego/<id>/manifest.webmanifest` y su ícono en `/juego/<id>/icon.png`. En iPhone/iPad el botón explica el paso *Compartir → Agregar a inicio*. Los juegos que no son públicos no exponen nombre ni ícono.

## Modo invitado, idiomas y acceso con Google

- **Entrar sin cuenta (solo ver):** botón en la pantalla de acceso. El invitado puede mirar juegos, videos, foros y perfiles, pero no jugar, crear, comentar, dar me gusta, seguir ni chatear (aparece un aviso para iniciar sesión). Sus datos viven solo en memoria.
- **Idiomas:** ⚙️ Configuración → Idioma (español, English, Português, Français, Deutsch, Italiano). También hay un selector en la pantalla de acceso. Para sumar textos, agregá una fila a `ROWS` en el script final de `index.html`.
- **Acceso con Google:** definí la variable de entorno `GOOGLE_CLIENT_ID` (ID de cliente OAuth tipo "Web" de Google Cloud, con tu dominio en "Orígenes de JavaScript autorizados"). Sin la variable, el botón no aparece.
- **GIFs y stickers (Giphy) en el chat:** definí `CRIX_GIPHY_KEY` (o `GIPHY_API_KEY`) con una API key de developers.giphy.com. Sin la variable, el botón GIF muestra que no está activado. El modo "sin restricciones" (hasta clasificación R, el máximo de Giphy) solo se entrega a cuentas con +18 verificado; el resto ve como máximo PG. El GIF viaja dentro del mensaje cifrado; el servidor solo ve las búsquedas.

## Comentarios y novedades por notificación

- **Comentarios en todo lo que se crea**: juegos y apps (`GET/POST /api/maps/:id/comments`, `DELETE /api/maps/:id/comments/:cid`), videos (`POST /api/videos/:id/comment`, `DELETE .../comments/:cid`) y publicaciones del foro (`POST /api/posts/:id/reply`, `DELETE .../replies/:rid`). Pueden borrar un comentario su autor, el creador del contenido y los admins. Para leer o comentar un juego +18 hay que poder abrirlo. Los comentarios de un juego se guardan en `map.comments` (máx. 1000) y no viajan dentro del registro del juego: el catálogo solo trae `commentCount`.
- **Novedades como notificación** (push al PWA cuando la app no está a la vista; con la app abierta se ven como aviso en pantalla): comentario o respuesta en lo tuyo (y en hilos donde ya respondiste), me gusta, seguidor nuevo, juego/app/video/publicación nuevos de a quienes seguís o de tus amigos (lo +18 solo a quien puede abrirlo), te sumaron a un equipo, cambio de tu acceso +18, suspensión o reactivación de tu cuenta; además de lo que ya existía (mensajes, llamadas, solicitudes de amistad). Al tocar el aviso se abre el juego, video, foro o perfil correspondiente. Los avisos repetidos de lo mismo se reemplazan (mismo `tag`) en vez de apilarse.


## Animador: prioridades por capa (por pieza)

Cada capa de una animación tiene una **prioridad**: `Core 0 · Idle 1 · Movement 2 · Action 3 · Action2 4 · Action3 5 · Action4 6` (o cualquier número). Como cada pista anima *una pieza o unión*, la prioridad vale **pieza por pieza y canal por canal**: una capa `Action2` que mueve el brazo manda sobre el brazo, y las piernas siguen con la capa `Movement`.

- **Mezcla:** de mayor a menor prioridad, cada capa toma su `peso` del hueco libre y el resto pasa a la siguiente (peso 1 = tapa a las de abajo; peso 0.5 = mitad y mitad). A igual prioridad manda la capa de más abajo en la lista, o la animación que empezó después. Las capas **Suma** (additive) se agregan siempre encima.
- **Entre animaciones:** varias `game.animate` a la vez se mezclan juntas con estas reglas (antes la última pisaba a las demás). Una animación en pausa sigue mandando con su pose.
- **Editor:** en 🎞 Animador, panel de la capa → *Prioridad* (nombre o número). Se ve como ⬆Nombre junto a la capa.
- **Scripts:** `game.animate('id', { model, priority:'Action', layerPriority:{ Brazos:'Action2' } })`; `priority` pisa todas las capas, `layerPriority` solo las nombradas. El manejador tiene `setPriority(p)`, `setLayerPriority(capa, p)` y `getLayerPriority(capa)`. `game.PRIORITIES` lista los nombres y `game.listAnimations()` devuelve `priorities` por capa.
- Las animaciones viejas (sin prioridad) usan todas `Action`, así que se comportan como antes: manda la capa de más abajo.

### Todo es una pista suelta (nada viene armado)

En el Animador cada cosa animable es **una pista independiente** que se pone en la capa que se quiera; la capa trae la prioridad. Nada está agrupado de antemano:

| Pista | Destino | Canales |
|---|---|---|
| 🧊 Objeto (`part`) | una pieza | x y z rx ry rz sx sy sz transparent |
| 🔗 Unión (`joint`) | una unión | x y z rx ry rz angle |
| 🦴 Hueso (`bone`) | un hueso del avatar de un jugador/NPC | rx ry rz x y z sx sy sz |
| 😀 Cara (`face`) + elemento | **un elemento de la cara por separado** | ver abajo |

Elementos de la cara (cada uno es su propia pista y se puede poner en otra capa/prioridad): `Mouth` (open, curve, w, tongue, teeth, talk) · `EyeL` y `EyeR` (close, cover, ps, big, lookX, lookY, tear) · `BrowL` y `BrowR` (angle, y) · `Expression` (emotion: elige una expresión por nombre; usá peso 1).

- **Prioridad por canal:** `EyeL.close` en una capa `Action2` manda sobre `EyeL.close` de una capa `Idle`, mientras `Mouth.open` sigue con la suya. Lo mismo para huesos y piezas.
- **Peso:** el valor animado se mezcla con la cara/pose automática (peso 1 = manda la animación, 0 = automático). Cuando ninguna animación toca un destino, vuelve solo a lo automático.
- **Editor:** botones **＋ Objeto, ＋ Unión, ＋ Hueso, ＋ Cara** (la cara pide el elemento). La vista previa mueve piezas, uniones y la cara; los huesos de avatar se ven en el juego.
- **Scripts:** `game.animate('id', { model:'Bot' })` manda las caras a la pieza Head del Model. Para jugadores/NPC con avatar (huesos y cara): `game.animate('id', { avatar: jugador })` o `avatar:'NombreNPC'`.

## Editor: selección múltiple, Models y Folders, unión de piezas

- **Seleccionar varias:** `Shift` (o `Ctrl`) + clic izquierdo en el visor o el Explorador. Shift + arrastrar sigue moviendo la cámara. En pantallas táctiles, el botón **☑ Multi** del visor hace que cada toque sume o quite.
- **Un Model se selecciona entero** al tocar cualquiera de sus piezas, y el gizmo lo mueve/gira entero. Las piezas de un **Folder** se seleccionan de una en una: el Folder solo organiza. `Alt` + clic entra a una pieza de un Model; en el Explorador siempre se elige exactamente lo que tocás.
- **Model y Folder sirven para cualquier cosa** (no solo personajes): se anidan entre sí y se arman con cualquier selección (piezas, otros Models, Folders). `game.getModel()` incluye las piezas y uniones de los Models anidados.
- **Agrupar NO suelda.** Hacer un Model no une las piezas: siguen con físicas separadas. Para que se muevan juntas se pone una unión **dentro del Model**: con varias piezas elegidas, 🔗 Soldadura, 🧷 SoldaduraFija, ⚙ Articulacion u «Otra unión…» (Bisagra, Rotula, Deslizador, Varilla, Cuerda, Resorte) crean una unión entre la **primera** pieza que elegiste (PiezaA) y cada una de las demás, conservando la pose. Si todas están en el mismo Model, la unión queda dentro de él.
- **Barra del visor:** 🗂 Model · 📁 Folder · ⤴ Sacar del grupo · ⤓ Desagrupar · ⬡ Unir · ➖ Restar · ◐ Negar · uniones · ⧉ Duplicar · ✕ Borrar (todo con Ctrl+Z).
- **Unión de piezas:** ⬡ **Unir** funde las piezas elegidas en una sola malla; las marcadas ◐ **negativas** (rojas translúcidas) se **restan** al unir. ➖ **Restar** = la primera menos todas las demás. El resultado es una pieza `ImportedMesh` que conserva color/material del primer positivo y **colisiona como su caja envolvente**. Límite de complejidad para que el editor no se cuelgue (si es demasiado, avisa). Las uniones de las piezas originales se quitan.
- **Explorador:** árbol de Models y Folders anidados con sus piezas, uniones y objetos.

## Denunciar mensajes del chat cifrado, respuestas del foro y bloquear

- **Respuestas del foro:** cada respuesta ajena tiene 🚩 (denunciar) y 🚫 (bloquear). Un admin puede ocultarla (queda visible solo para su autor y los admins).
- **Mensajes del chat E2EE:** en cada mensaje recibido hay un ⋯ → *Denunciar mensaje*. El servidor no puede leerlo, así que el mensaje se **descifra un momento en el dispositivo de quien denuncia** y se manda a Crix solo lo que se ve en la vista previa (el mensaje y, si se deja tildado, los 4 anteriores; si es una imagen se puede adjuntar). Ese texto lo informa el denunciante y **no se puede verificar**; el servidor guarda además una huella (SHA-256) del sobre cifrado real para comprobar que el mensaje existió, quién lo mandó y cuándo. Llega en el mail de la denuncia y se ve en el panel de admin (no se puede «ocultar», solo descartar o banear al autor).
- **Bloquear sin denunciar:** desde ⋯ en el chat, el perfil, los posts y respuestas del foro, o en la propia denuncia («Solo bloquear, sin denunciar»). Los dos lados dejan de poder escribirse, llamarse y mandarse solicitudes (con el mismo mensaje de error, para no revelar quién bloqueó), y quien bloquea no ve sus posts ni respuestas. La otra persona no se entera. La lista es privada (`blockedIds`, no se publica) y se administra en Configuración → *Usuarios bloqueados* (API: `GET /api/blocks`, `POST`/`DELETE /api/blocks/:userId`).

## Denuncias por mail

Cada 🚩 (tarjetas de juegos/apps, videos, accesorios, posts y perfiles) abre un formulario con motivo, detalle y una **captura o video opcional** (png/jpg/webp/gif/mp4/webm/mov, máx. 20 MB). La denuncia se guarda para el panel de admin y además se manda a **crix.support@gmail.com** con el adjunto.

El mail sale por la API HTTP de [Resend](https://resend.com) (Render gratis bloquea SMTP). Variables de entorno:

| Variable | Valor |
| --- | --- |
| `CRIX_RESEND_KEY` | Clave de API de Resend. Sin ella la denuncia se guarda igual pero no se envía el mail. |
| `CRIX_MAIL_FROM` | Remitente, p. ej. `Crix <denuncias@tudominio.com>` (dominio verificado en Resend). Por defecto `onboarding@resend.dev`, que solo puede escribirle al correo con el que creaste la cuenta de Resend: creala con crix.support@gmail.com. |
| `CRIX_REPORT_TO` | Destino (por defecto `crix.support@gmail.com`). |

## Denuncias, apelaciones y mail vinculado

Para **denunciar** o **apelar un ban** la cuenta necesita un mail **verificado** (se vincula con un código de 6 dígitos que llega a esa dirección; en la pantalla de ban también se puede vincular con el token de apelación). El mail no se muestra en perfiles ni en la lista de usuarios.

- Las denuncias y apelaciones llegan a `CRIX_REPORT_TO` (por defecto `crix.support@gmail.com`) con `reply_to` = el mail verificado de la persona.
- Desde el panel de admin (**🚩 Ver denuncias** y **📨 Apelaciones**) se puede escribir una respuesta: le llega por mail a la persona junto con lo que se decidió (denuncia: ocultado/descartado; apelación: aceptada, que además desbanea, o rechazada).
- API: `POST /api/email/request` · `POST /api/email/verify` · `POST /api/appeals` · `GET/POST /api/admin/appeals[/:id]` · `POST /api/admin/reports/:id` (acepta `reply`).
- **Requisito de envío:** mandarle mails a los usuarios exige `CRIX_RESEND_KEY` y un **dominio verificado en Resend** en `CRIX_MAIL_FROM` (con el remitente por defecto `onboarding@resend.dev` Resend solo entrega a la cuenta dueña de la clave, así que los códigos y las respuestas no llegarían). Sin `CRIX_RESEND_KEY` no se puede verificar ningún mail y, por lo tanto, nadie puede denunciar ni apelar.


## Partidas que sobreviven a reinicios del servidor

Las salas viven en memoria; antes, si el servidor se reiniciaba (deploy, falta de RAM, caída) todo lo ocurrido dentro de la
partida se perdía. Ahora, cada `CRIX_ROOM_SNAP_MS` (10 s por defecto) y al recibir SIGTERM, el servidor guarda en disco y en el
bucket (`rooms/<nodo>.json.gz`) lo que cambió en cada sala **con jugadores**: piezas creadas, movidas o destruidas por scripts y
físicas, monedas recogidas, uniones, estado de la app (`app_state_set`), estado de los NPC y los últimos mensajes del chat.
Al volver, el cliente se reconecta solo a la misma sala y `join_game` la reconstruye desde esa copia.

- Las salas vacías no se guardan: por diseño se reinician cuando se va el último jugador.
- La copia caduca a los 15 min (`CRIX_ROOM_SNAP_TTL_MS`).
- `CRIX_ROOM_SNAP=0` lo desactiva. Con varias instancias (Redis) conviene fijar `CRIX_NODE_ID` (8 hex) distinto en cada una.
- No se restauran las variables internas de los scripts del servidor: al volver, los scripts arrancan de cero sobre el mundo restaurado.


## Árbitro de predicciones (el servidor decide qué es real)

Cada cliente simula en local las piezas sueltas para que se vean fluidas. Cuando esa predicción se aparta de lo último que dijo el
servidor (más de 0,8 unidades), el cliente lo informa (`pred_report`, ≤10/s, ≤24 piezas, con la hora del servidor estimada) y el servidor
**decide cuál es el estado real**:

1. Compara cada informe con lo que el servidor tenía *en ese instante* (historial de 1,5 s por pieza), no con el estado de ahora.
2. Si coincide dentro de `CRIX_PRED_TOL` (1 unidad por defecto), el cliente solo iba con retraso: el servidor tenía razón.
3. Si difiere, junta ~150 ms de informes de todos los jugadores y agrupa los que coinciden entre sí. Un grupo gana solo si tiene
   **más votos** que quienes apoyan al servidor (él mismo + los clientes que coinciden con él): un cliente solo nunca gana.
4. Gana el servidor → `pred_verdict` solo a quienes divergieron (pieza, rotación y velocidad). Gana un grupo → el servidor adopta ese
   estado, resetea la pieza y lo manda a toda la sala. Las piezas unidas siguen a su raíz con la misma transformación.

Se descartan informes de piezas ancladas, movidas por uniones, a más de 150 unidades del jugador o con saltos de más de 60 unidades.
`CRIX_PRED_ARBITER=0` lo desactiva.

**Sincronización de la predicción (sin «caídas repetidas»).** Un paquete del servidor siempre trae un estado pasado (la red tarda), así que una pieza que cae ya va más abajo en el cliente. El cliente guarda la trayectoria que predijo en los últimos ~1,5 s por pieza (`_ph` en `index.html`) y compara al servidor con **esa trayectoria**, no con la posición de ahora: si el servidor está sobre ella solo va con retraso y no se corrige nada (ni se informa al servidor). Solo lo que se sale más de 0,8 unidades se corrige, **trasladando** la trayectoria (la pieza sigue su recorrido) y conservando la velocidad: el motor rígido recibe `keepVel` y mueve el cuerpo sin borrarle la velocidad (modo `shift` de `placeBody` en `crix-rigid.js`). Lo mismo vale para los `pred_verdict` del árbitro. Antes se la devolvía a la posición vieja del servidor y se la dejaba sin velocidad, y volvía a caer una y otra vez.


## 🧍 Personaje con huesos, StarterCharacter forzado y Animate reemplazable

**Importar modelos con huesos.** En el Studio, ⚙ Juego → *Personaje inicial* → «📂 Importar modelo con huesos (.glb)». El archivo debe ser glTF 2.0 autocontenido,
con esqueleto (skin) y sin Draco/KTX/meshopt (hasta 40 MB, 12 modelos por juego). El cliente detecta los huesos y los empareja con los 25 del avatar
(Mixamo, Blender/Rigify, Unity/VRM y nombres genéricos; el lado se decide por la posición). El panel muestra cuántos se emparejaron y cuáles faltan.
El modelo se corrige solo respecto a la pose de reposo (T-pose/A-pose → brazos abajo) y se escala a la altura del avatar.
El avatar lógico sigue siendo el de siempre, así que scripts, `setBone`, emotes, red y animaciones del editor funcionan igual sobre el modelo.

**StarterCharacter forzado.** Con el interruptor «Forzar para todos los jugadores» (`settings.starterCharacter = { rigId, force, yaw }`), cada jugador (local y remotos)
aparece con ese modelo, sin importar su aspecto de perfil. Desde un Script de servidor: `game.setCharacter(jugador|NPC, 'rg_…')` o `null` para volver al muñeco.

**Animate reemplazable.** `settings.animate = { idle, walk, run, jump, fall, sit, crouch, swim, wave, dance… }`. Cada estado puede usar una animación del **Animador**
(`{t:'crix', id}`, pistas de huesos) o un **clip importado del .glb** (`{t:'clip', n}`). El panel solo ofrece las que *coinciden* con el modelo:
las del editor deben animar huesos que el modelo tenga emparejados; los clips, tener ≥ 80 % de sus huesos en el esqueleto. Lo que quede en «por defecto» usa la
pose procedural de siempre. walk/run se aceleran con la velocidad real; hay fundido entre clips. Vale también sin modelo importado (con el muñeco de Crix).

Archivos: `crix-rig.js` (detección, retarget, clips, panel), `crix-avatar.js` (ranuras de animación, comando `rig`), `server.js`/`persist.js` (`/api/maps/:id/rigs/:rid`).

**También para NPC y modelos articulados.** Al seleccionar un NPC, el panel de propiedades tiene «🦴 Modelo con huesos y animaciones»: elegís el modelo importado, hacia dónde mira,
si está «Quieto» (no pasea) y sus propias animaciones por estado (idle/walk/run/jump/fall + gestos). En ⚙ Juego, cada modelo importado tiene «➕ Colocar en el mapa»: crea un NPC quieto
con ese modelo, que se articula con el Animador (`game.animate(id, { avatar: 'Nombre' })`, pistas de huesos), con scripts (`game.setBone`, `game.playAnimation`) o con clips del `.glb`.
Scripts: `game.setCharacter(objetivo, 'rg_…'|null)` cambia el modelo y `game.setAnimate(objetivo, { walk: {t:'crix', id:'…'} } | null)` cambia el Animate en vivo.
Datos del NPC: `rigId`, `rigYaw`, `still`, `anims`.

## Disponibilidad por país

Crix **no está disponible** en los países de `COUNTRY_REASONS` (`geoblock.js`), y cada uno lleva su razón, que también se muestra en la página de bloqueo y en la respuesta de la API:

- **Japón (`JP`)**: el Código Penal (art. 175) exige censurar los genitales en el contenido explícito y Crix no lo censura. No es un bloqueo por falta de libertad de expresión.
- **Países «No libres» según Freedom House (Freedom in the World 2026)**: China, Rusia, Bielorrusia, Azerbaiyán, Tayikistán, Myanmar, Sudán, República Centroafricana, Siria, Gabón, Nicaragua, Venezuela, Mali, Burkina Faso, Turquía e Irán. **La lista es parcial**: Freedom House clasifica 59 países como «No libres» y aquí solo están los que se pudieron verificar; para completarla, agregá los códigos a `COUNTRY_REASONS`.
- **Prohibición o bloqueo nacional de pornografía** (choca con el contenido +18): Irán, Arabia Saudita, Iraq, Indonesia, Bangladesh, Uganda y Nauru.

Detección: cabeceras del CDN/hosting (`cf-ipcountry`, etc.). Responde `451` (página en chino, japonés, inglés y español; en la API `{code:'REGION_BLOCKED', country, reasons}`) y rechaza Socket.IO. `/healthz` queda exento. Si no se puede determinar el país, se deja pasar.

`CRIX_BLOCKED_COUNTRIES` **reemplaza** la lista (códigos ISO separados por comas; vacío = no bloquear a nadie). Para que sea fiable, poné el servidor detrás de un CDN que ponga la cabecera de país (p. ej. Cloudflare): las cabeceras enviadas directamente por el cliente se pueden falsear.

## Crix de temporada

La burbuja del logo se viste sola según la fecha (`crix-season.js`, el mismo archivo sirve en el navegador y en el servidor):

| Temporada | Cuándo | Adorno |
|---|---|---|
| Navidad | 8 de dic → 6 de ene (también 2–6 de ene, después de Año Nuevo) | gorro de Papá Noel |
| Año Nuevo | 31 de dic y 1 de ene | gorro de fiesta con «¡AÑO!» (el año que empieza) |
| Pascua | de Domingo de Ramos a Lunes de Pascua (se calcula cada año) | huevos de Pascua |

- Fechas y duración de Pascua: constantes al principio de `crix-season.js`.
- Se ve en el logo de la barra y del login, en las animaciones de carga y de «Enviado», y en el ícono de la pestaña.
- El servidor (hora de Argentina, `CRIX_SEASON_TZ` para cambiarla) sirve íconos de temporada en `/manifest.webmanifest`, `/icons/*.png`, `/favicon-48.png`, `/favicon.svg` y `/crix-icon.svg`: la PWA instalada actualiza su ícono sola.
- Los PNG están en `icons/season/` (hasta 2050). Para más años: `node tools/make-season-icons.js 2051 2080` (requiere `rsvg-convert`).

## Crikets 🪙 (moneda de Crix)

```js
await game.startMission(jugador, 'torre');
const r = await game.completeMission(jugador, 'torre', 500);              // {ok, amount} o {ok:false, reason}
await game.completeMission(jugador, 'jefe', 1000, { hard: true });
await game.promptPurchase(jugador, 'espada');                             // producto creado en el panel 🪙
if (await game.ownsProduct(jugador, 'espada')) { /* ... */ }
await game.consumeProduct(jugador, 'pocion');                             // true si gastó una
await game.promptDonation(jugador, otroJugador, 50);
```

Esfuerzo mínimo: normal 30 s, 60 m, 8 zonas, 4 giros; difícil (o más de 500) 180 s, 400 m, 40 zonas, 20 giros.
Cada misión paga una vez cada 24 h por jugador y hay un tope de 3000 por día (constantes en `crikets.js`).

## Adjuntos y Foro de creadores

Las publicaciones del foro común y los temas y respuestas de **🛠 Creadores** admiten varios archivos de cualquier tipo. Imágenes, audio y video se ven en la página; el resto se descarga. Se guardan en `<datos>_files` y en el bucket (`files/`). Límites: `CRIX_MAX_ATTACH_MB` (50 por archivo) y `CRIX_MAX_FILES_PER_POST` (10).

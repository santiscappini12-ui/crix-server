'use strict';
// ═══════════════════════════════════════════════════════════════════════════
// Chat de voz de la partida (cliente). Necesita crix-voice-core.js.
//
// Lo activa el creador del juego. Está cifrado de punta a punta: el servidor solo retransmite sobres que no puede abrir.
// Cualquiera de la partida puede denunciar lo que oyó: ese audio (≤ 30 s de UNA persona) se descifra un momento y llega a Crix,
// sellado para que solo Crix lo abra. Nada más de la partida sale.
//
// Uso (index.html):  CrixVoice.init({ socket:()=>socket, me:()=>ME, token:()=>DB.get('token'), toast:showToast });
//                    CrixVoice.onJoined(joinAck)  ·  CrixVoice.onLeftGame()
// ═══════════════════════════════════════════════════════════════════════════
(function () {
  const Core = window.CrixVoiceCore;
  if (!Core) { console.warn('[VOZ] falta crix-voice-core.js'); return; }
  const RATE = Core.RATE, FRAME = Core.FRAME_SAMPLES;
  const VAD_RMS = 0.012, VAD_HANG_MS = 350;          // umbral de voz y cuánto sigue enviando después de callar
  const RX_KEEP_MS = 35000, RX_MAX_PER_USER = 340;   // lo último recibido (cifrado) para poder denunciar
  let H = { socket: () => null, me: () => null, token: () => '', toast: m => console.log(m) };
  let S = null;                                      // sesión de voz actual (null = fuera de la voz)
  let room = null, avail = false, ui = null, panelOpen = false;
  let sharedCtx = null;                              // el AudioContext se reutiliza entre reconexiones (crearlo de nuevo en iOS exige un toque)
  const JIT_MIN = 0.2, JIT_MAX = 0.6;                // colchón contra el jitter: arranca en 160 ms y crece solo si el audio se corta
  const rx = new Map();                              // uid → [{t,e,q,g,k,n,c,tag}]
  let modKey = null;

  // ── Down: reduce de 44,1/48 kHz a RATE promediando (conserva el resto entre bloques) ──
  class Down {
    constructor(inRate, outRate) { this.r = inRate / outRate; this.buf = new Float32Array(0); this.pos = 0; }
    push(chunk) {
      const b = new Float32Array(this.buf.length + chunk.length); b.set(this.buf); b.set(chunk, this.buf.length);
      const out = []; let p = this.pos;
      for (;;) {
        const s0 = Math.round(p), e0 = Math.round(p + this.r);
        if (e0 > b.length || e0 <= s0) break;
        let sum = 0; for (let j = s0; j < e0; j++) sum += b[j];
        out.push(sum / (e0 - s0)); p += this.r;
      }
      const drop = Math.floor(p); this.buf = b.slice(drop); this.pos = p - drop;
      return out;
    }
  }
  const el = (tag, css, text) => { const e = document.createElement(tag); if (css) e.style.cssText = css; if (text !== undefined) e.textContent = text; return e; };
  const ctxInfo = () => ({ mapId: room.mapId, instanceId: room.instanceId, gen: S.gen });

  // ── claves de ventana ──
  async function epochKey(e) {
    if (!S || !S.rk) return null;
    let k = S.keys.get(e);
    if (!k) { k = await Core.epochKey(S.rk, S.gen, e); S.keys.set(e, k); if (S.keys.size > 8) S.keys.delete(S.keys.keys().next().value); }
    return k;
  }

  // ── conexión a la voz ──
  async function join(opts) {
    const resumeMic = !!(opts && opts.resumeMic === true);
    const sock = H.socket(), me = H.me();
    if (S || !sock || !me || !room) return;
    if (!window.crypto || !crypto.subtle) return H.toast('Tu navegador no permite audio cifrado en esta página');
    bind(sock);
    S = { gen: null, rk: null, sid: null, keys: new Map(), members: new Map(), mic: false, status: 'joining', seq: 0, fp: '', ctx: null, heads: new Map(), gains: new Map(), askTimer: null, rxq: Promise.resolve(), txq: Promise.resolve(), selfUntil: 0, jit: JIT_MIN, rxPending: 0, resumeMic, st: { under: 0, skip: 0, grew: 0 } };
    const mine = S;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!sharedCtx || sharedCtx.state === 'closed') sharedCtx = new AC({ latencyHint: 'balanced' });
      S.ctx = sharedCtx; if (S.ctx.state === 'suspended') S.ctx.resume().catch(() => {});
      S.out = S.ctx.createGain(); S.out.gain.value = 1; S.out.connect(S.ctx.destination);
      S.mykeys = await Core.newMemberKeys();
    } catch (e) { teardown(); return H.toast('No se pudo iniciar el audio'); }
    render();
    sock.emit('voice_join', { pub: S.mykeys.pub }, async ack => {
      if (S !== mine) return;
      if (!ack || !ack.ok) { const msg = (ack && ack.err) || 'No se pudo entrar a la voz'; teardown(); return H.toast('🎙️ ' + msg); }
      S.gen = ack.gen; S.sid = ack.sid;
      for (const m of ack.members) S.members.set(m.sid, { ...m, speakingUntil: 0, muted: false });
      if (ack.seed) { S.rk = Core.newRoomKey(); await gotKey(); }
      else askKey(0);
      render();
    });
  }
  async function gotKey() {
    if (!S || !S.rk) return;
    clearTimeout(S.askTimer);
    S.fp = await Core.fingerprint(S.rk, S.gen); S.status = 'on';
    H.socket().emit('voice_ready');
    render();
    if (S.resumeMic) { S.resumeMic = false; startMic(); }   // volvió la conexión: el micrófono se vuelve a prender solo
  }
  function askKey(n) {
    if (!S || S.rk) return;
    const mine = S;
    H.socket().emit('voice_key_req', {}, ack => { /* si nadie la tiene todavía, se reintenta */ });
    S.askTimer = setTimeout(() => {
      if (S !== mine || S.rk) return;
      if (n >= 8) { teardown(); H.toast('🎙️ No se pudo obtener la clave de la voz. Probá de nuevo.'); return; }
      askKey(n + 1);
    }, 1500);
  }
  function leave(why) {
    const sock = H.socket();
    if (S && sock) { try { sock.emit('voice_leave'); } catch (_) {} }
    teardown(true);
    if (why) H.toast(why);
  }
  function teardown(closeCtx) {
    if (S) {
      clearTimeout(S.askTimer); stopMic();
      try { S.out && S.out.disconnect(); } catch (_) {}
      if (closeCtx) { try { sharedCtx && sharedCtx.close(); } catch (_) {} sharedCtx = null; }
    }
    S = null; rx.clear(); render();
  }

  // ── eventos del servidor ──
  function bind(sock) {
    if (sock.__crixVoice) return; sock.__crixVoice = true;
    sock.on('voice_member', m => {
      if (!S) return;
      if (m.action === 'join') S.members.set(m.sid, { sid: m.sid, uid: m.uid, name: m.name, pub: m.pub, ready: !!m.ready, speakingUntil: 0, muted: false });
      else if (m.action === 'leave') { S.members.delete(m.sid); S.heads.delete(m.uid); }
      else if (m.action === 'ready') { const x = S.members.get(m.sid); if (x) x.ready = true; }
      render();
    });
    // Alguien entró y pide la clave: se la envío cifrada con su clave efímera (el servidor no la puede abrir).
    sock.on('voice_key_req', async ({ from, pub, gen }) => {
      if (!S || !S.rk || gen !== S.gen || !pub) return;
      try { sock.emit('voice_key_give', { to: from, wrapped: await Core.wrapKeyFor(S.mykeys.priv, pub, S.rk, ctxInfo(), S.sid, from) }); } catch (_) {}
    });
    sock.on('voice_key_give', async ({ from, gen, wrapped }) => {
      if (!S || S.rk || gen !== S.gen) return;
      const giver = S.members.get(from); if (!giver) return;
      try { S.rk = await Core.unwrapKeyFrom(S.mykeys.priv, giver.pub, wrapped, ctxInfo(), from, S.sid); await gotKey(); } catch (_) { S.rk = null; }
    });
    sock.on('voice_frame', f => {
      if (!S || !S.rk) return;
      // Si el dispositivo se trabó y se acumularon paquetes, se descartan los más viejos: mejor un saltito que audio atrasado.
      if (S.rxPending > 25) return;
      const mine = S; S.rxPending++;
      S.rxq = S.rxq.then(() => receive(f)).catch(() => {}).then(() => { mine.rxPending--; });
    });
    sock.on('voice_closed', ({ why }) => { if (S) { teardown(true); H.toast(why === 'gone' ? '🎙️ Se borró el juego' : '🎙️ El creador apagó el chat de voz'); } });
    sock.on('voice_available', ({ on }) => { avail = !!on; if (!on && S) teardown(); render(); });
    sock.on('disconnect', () => { if (S) { const hadMic = S.mic; teardown(false); room && (room.rejoin = { hadMic }); } });
  }
  async function receive(f) {
    if (!S || !S.rk || f.g !== S.gen || !f.uid || !f.c) return;
    const buf = rx.get(f.uid) || (rx.set(f.uid, []), rx.get(f.uid));
    buf.push({ t: f.t, e: f.e, q: f.q, g: f.g, k: f.k, n: f.n, c: f.c, tag: f.tag });
    while (buf.length > RX_MAX_PER_USER || (buf.length && f.t - buf[0].t > RX_KEEP_MS)) buf.shift();
    const m = S.members.get(f.from); if (!m || m.muted) return;
    const ek = await epochKey(f.e); if (!ek) return;
    let pcm; try { pcm = await Core.openFrame(ek, ctxInfo(), f.uid, f); } catch (_) { return; }   // no abre: no es de esta sesión o fue alterado
    if (pcm.length < 1 || pcm.length > FRAME * 2) return;
    m.speakingUntil = Date.now() + 350; speakingTick();
    play(f.uid, pcm);
  }
  function play(uid, pcm, volume) {
    const ctx = S.ctx; if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const ab = ctx.createBuffer(1, pcm.length, RATE), ch = ab.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = Core.mulawDec(pcm[i]) / 32768;
    const src = ctx.createBufferSource(); src.buffer = ab; src.connect(S.out);
    const now = ctx.currentTime; let head = S.heads.get(uid) || 0, jit = S.jit || JIT_MIN;
    if (head < now + 0.01) {                                              // se quedó sin audio (o primer paquete / vuelve a hablar tras una pausa)
      const gap = now - head;
      if (head && gap > 0.005 && gap < 0.3) { S.st.under++; S.jit = jit = Math.min(JIT_MAX, jit + 0.04); S.jitAt = Date.now(); render(true); }   // hablaba seguido y se acabó el audio: corte real → colchón más grande
      else if (jit > JIT_MIN && Date.now() - (S.jitAt || 0) > 20000) { S.jit = jit = Math.max(JIT_MIN, jit - 0.02); S.jitAt = Date.now(); }  // 20 s sin cortes: vuelve a bajar el retraso
      head = now + jit;
    } else if (head > now + jit + 0.5) { S.st.skip++; return; }           // demasiado adelantado: se salta este paquete para no acumular retraso
    src.start(head); S.heads.set(uid, head + ab.duration);
  }

  // ── micrófono ──
  async function startMic() {
    if (!S || S.mic || S.micPending || S.status !== 'on') return;
    S.micPending = true;
    try {
      S.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) { if (S) S.micPending = false; return H.toast('🎤 Sin acceso al micrófono'); }
    if (!S || S.mic) { stopStream(); return; }
    const ctx = S.ctx; if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const src = ctx.createMediaStreamSource(S.stream), zero = ctx.createGain(); zero.gain.value = 0;
    const down = ctx.sampleRate === RATE ? null : new Down(ctx.sampleRate, RATE);
    const acc = new Float32Array(FRAME); let n = 0, hang = 0;
    const mine = S;
    // Procesa un bloque de audio del micrófono: lo baja a 12 kHz, detecta si hablás y manda paquetes de 100 ms.
    const handle = input => {
      if (S !== mine || !mine.mic) { n = 0; return; }
      const f = down ? down.push(input) : input;
      for (let i = 0; i < f.length; i++) {
        acc[n++] = f[i];
        if (n === FRAME) {
          n = 0; let sum = 0; for (let j = 0; j < FRAME; j++) sum += acc[j] * acc[j];
          const loud = Math.sqrt(sum / FRAME) > VAD_RMS, now = Date.now();
          if (loud) hang = now + VAD_HANG_MS;
          if (!loud && now > hang) continue;                                // silencio: no se manda nada (ahorra datos y no delata el ruido de fondo)
          const pcm = new Uint8Array(FRAME); for (let j = 0; j < FRAME; j++) pcm[j] = Core.mulawEnc(Math.max(-1, Math.min(1, acc[j])) * 32767);
          sendFrame(mine, pcm);
        }
      }
    };
    // El micrófono se captura en un AudioWorklet (hilo de audio aparte): así el juego en 3D no lo traba ni le corta paquetes.
    // Si el navegador no lo soporta, se usa el método viejo (ScriptProcessor, en el hilo principal).
    let nodes = null;
    try {
      if (ctx.audioWorklet && typeof AudioWorkletNode === 'function') {
        if (!ctx.__crixMicMod) {
          const code = "class M extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(1024);this.n=0}process(i){const c=i[0]&&i[0][0];if(c){for(let k=0;k<c.length;k++){this.b[this.n++]=c[k];if(this.n===1024){this.port.postMessage(this.b);this.b=new Float32Array(1024);this.n=0}}}return true}}registerProcessor('crix-mic',M)";
          const url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
          try { await ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
          ctx.__crixMicMod = true;
        }
        if (S !== mine) return;   // se salió de la voz mientras cargaba (teardown ya apagó el micrófono)
        const node = new AudioWorkletNode(ctx, 'crix-mic', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
        node.port.onmessage = e => handle(e.data);
        src.connect(node); node.connect(zero); zero.connect(ctx.destination); nodes = [src, node, zero];
      }
    } catch (_) { nodes = null; }
    if (!nodes) {
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      proc.onaudioprocess = e => handle(e.inputBuffer.getChannelData(0));
      src.connect(proc); proc.connect(zero); zero.connect(ctx.destination); nodes = [src, proc, zero];
    }
    S.micPending = false; S.mic = true; S.micNodes = nodes; render(); H.toast('🎙️ Micrófono ACTIVADO');
  }
  function sendFrame(mine, pcm) {
    mine.selfUntil = Date.now() + 350; speakingTick();
    mine.txq = mine.txq.then(async () => {
      if (S !== mine || !mine.rk) return;
      const e = Core.epochOf(Date.now()), ek = await epochKey(e), me = H.me();
      const f = await Core.sealFrame(ek, ctxInfo(), me.id, mine.gen, e, mine.seq++, pcm);
      const sock = H.socket();
      if (sock && sock.connected) { const wb = sock.io && sock.io.engine && sock.io.engine.writeBuffer; if (!wb || wb.length < 30) sock.emit('voice_frame', f); }   // sin .volatile (se perdía con la conexión ocupada); si la cola ya está muy atrasada, se salta
    }).catch(() => {});
  }
  function stopStream() { if (S && S.stream) { S.stream.getTracks().forEach(t => t.stop()); S.stream = null; } }
  function stopMic() {
    if (!S) return;
    (S.micNodes || []).forEach(n => { try { n.disconnect(); } catch (_) {} }); S.micNodes = null;
    stopStream(); S.mic = false; S.micPending = false;
  }
  function toggleMic() {
    if (!S || S.status !== 'on') return;
    if (S.mic) { stopMic(); render(); H.toast('🔇 Micrófono apagado'); } else startMic();
  }

  document.addEventListener('visibilitychange', () => { if (!document.hidden && sharedCtx && sharedCtx.state === 'suspended') sharedCtx.resume().catch(() => {}); });

  // Tecla V: prende / apaga el micrófono (no actúa mientras escribís en un campo de texto).
  const typing = () => { const t = document.activeElement; return !!t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable); };
  window.addEventListener('keydown', e => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || !S || S.status !== 'on' || typing() || String(e.key).toLowerCase() !== 'v') return;
    toggleMic();
  });

  // ── denuncia ──
  async function modPublicKey() {
    if (modKey) return modKey;
    const r = await fetch('/api/voice/config').then(x => x.json()).catch(() => null);
    if (!r || !r.ok || !r.enabled || !r.publicKey) throw new Error('La moderación de voz no está disponible');
    return (modKey = r.publicKey);
  }
  // Arma el clip de UNA persona: sus últimos ≤ 30 s (siguen cifrados) + la clave de cada ventana sellada para Crix.
  async function buildClip(uid) {
    if (!S || !S.rk) throw new Error('Ya no estás en la voz de esta partida');
    const all = rx.get(uid) || []; if (!all.length) throw new Error('No hay audio reciente de esa persona');
    const last = all[all.length - 1].t, frames = all.filter(f => last - f.t <= Core.CLIP_MAX_MS).slice(-300);
    const pub = await modPublicKey(), epochs = [...new Set(frames.map(f => f.e))], ctx = ctxInfo(), seals = [];
    for (const e of epochs) seals.push(await Core.sealForCrix(pub, await Core.rawKey(await epochKey(e)), ctx, uid, e));
    return { gen: S.gen, frames, seals };
  }
  function report(sid) {
    const m = S && S.members.get(sid); if (!m || !room) return;
    if (!window.crixReportVoice) return H.toast('No se puede denunciar ahora');
    window.crixReportVoice({ mapId: room.mapId, instanceId: room.instanceId, uid: m.uid, name: m.name, build: () => buildClip(m.uid), block: window.crixBlockUser });
  }

  // ── reproducción de un clip descifrado (panel de admin): frames [{t, d (b64 µ-law)}] ──
  let clipCtx = null;
  function playClip(clip, rate) {
    stopClip();
    const AC = window.AudioContext || window.webkitAudioContext; clipCtx = new AC();
    const ctx = clipCtx; let head = ctx.currentTime + 0.2, last = 0;
    for (const f of clip) {
      const pcm = Core.unb64(f.d), ab = ctx.createBuffer(1, pcm.length, rate || RATE), ch = ab.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) ch[i] = Core.mulawDec(pcm[i]) / 32768;
      if (last && f.t - last > 250) head += Math.min(1.5, (f.t - last) / 1000 - ab.duration);   // respeta las pausas (máx. 1,5 s)
      last = f.t;
      const src = ctx.createBufferSource(); src.buffer = ab; src.connect(ctx.destination); src.start(head); head += ab.duration;
    }
    return head - ctx.currentTime;
  }
  function stopClip() { if (clipCtx) { try { clipCtx.close(); } catch (_) {} clipCtx = null; } }
  // Abre un clip cifrado con la clave privada de moderación (JWK) en el navegador del admin.
  async function openClipLocal(clip, privJwk) {
    const out = await Core.openClip(privJwk, clip);
    return { rate: RATE, bad: out.bad, frames: out.frames.map(f => ({ t: f.t, q: f.q, d: Core.b64(f.pcm) })) };
  }

  // ── interfaz ──
  let speakTimer = null;
  function speakingTick() { if (speakTimer) return; speakTimer = setInterval(() => { render(true); if (!S || (S.selfUntil <= Date.now() && ![...S.members.values()].some(m => m.speakingUntil > Date.now()))) { clearInterval(speakTimer); speakTimer = null; render(true); } }, 250); }
  function build() {
    const root = el('div', 'position:fixed;right:10px;top:56px;z-index:9000;font-family:inherit;display:none;flex-direction:column;align-items:flex-end;gap:6px');
    root.id = 'crix-voice';
    const btn = el('button', 'background:rgba(15,18,30,.82);color:#fff;border:1px solid rgba(255,255,255,.22);border-radius:20px;padding:7px 12px;font-size:13px;font-weight:700;cursor:pointer;backdrop-filter:blur(6px)');
    btn.onclick = () => { panelOpen = !panelOpen; render(); };
    const panel = el('div', 'display:none;width:min(290px,86vw);max-height:60vh;overflow:auto;background:rgba(15,18,30,.94);color:#fff;border:1px solid rgba(255,255,255,.18);border-radius:14px;padding:12px;font-size:13px;line-height:1.45;box-shadow:0 8px 30px rgba(0,0,0,.5)');
    const mic = el('button', 'display:none;align-items:center;gap:6px;border:2px solid transparent;border-radius:20px;padding:7px 12px;font-size:13px;font-weight:800;cursor:pointer;color:#fff;touch-action:manipulation');
    mic.onclick = toggleMic; mic.title = 'Prender / apagar micrófono (tecla V)';
    if (!document.getElementById('crix-voice-css')) {
      const st = document.createElement('style'); st.id = 'crix-voice-css';
      st.textContent = '@keyframes crixMicPulse{0%{box-shadow:0 0 0 0 rgba(229,72,77,.75)}70%{box-shadow:0 0 0 10px rgba(229,72,77,0)}100%{box-shadow:0 0 0 0 rgba(229,72,77,0)}}@keyframes crixMicDot{0%,100%{opacity:1}50%{opacity:.25}}';
      document.head.appendChild(st);
    }
    root.append(mic, btn, panel); document.body.appendChild(root);
    return { root, btn, mic, panel };
  }
  const bt = (text, css, fn) => { const b = el('button', 'border:0;border-radius:10px;padding:8px 10px;font-size:13px;font-weight:700;cursor:pointer;' + css, text); b.onclick = fn; return b; };
  function render(light) {
    if (!ui) { if (!document.body) return; ui = build(); }
    const show = !!(avail && room && H.me());
    ui.root.style.display = show ? 'flex' : 'none';
    if (!show) { panelOpen = false; return; }
    const talking = !!(S && S.members && (S.selfUntil > Date.now() || [...S.members.values()].some(m => m.speakingUntil > Date.now())));
    ui.btn.textContent = S ? (S.status === 'on' ? (S.mic ? '🎙️ Voz' : '🎧 Voz') : '🎙️ Conectando…') + (talking ? ' 🔊' : '') : '🎙️ Voz';
    // Botón de micrófono: solo cuando ya estás dentro de la voz. Rojo y parpadeando = el micrófono está ACTIVO.
    const inVoice = !!(S && S.status === 'on'), sending = !!(S && S.selfUntil > Date.now());
    ui.mic.style.display = inVoice ? 'flex' : 'none';
    if (inVoice) {
      if (S.mic) {
        ui.mic.style.background = '#e5484d'; ui.mic.style.borderColor = sending ? '#7CFC9A' : '#ffb4b6'; ui.mic.style.animation = 'crixMicPulse 1.4s infinite';
        ui.mic.innerHTML = '<span style="animation:crixMicDot 1s infinite">🔴</span> MIC ACTIVO' + (sending ? ' 🔊' : '');
      } else if (S.micPending) {
        ui.mic.style.background = '#a16207'; ui.mic.style.borderColor = 'transparent'; ui.mic.style.animation = 'none'; ui.mic.textContent = '⏳ Pidiendo permiso…';
      } else {
        ui.mic.style.background = 'rgba(15,18,30,.82)'; ui.mic.style.borderColor = 'rgba(255,255,255,.22)'; ui.mic.style.animation = 'none'; ui.mic.textContent = '🎤 Mic apagado';
      }
    }
    ui.panel.style.display = panelOpen ? 'block' : 'none';
    if (!panelOpen) return;
    const p = ui.panel; p.textContent = '';
    p.append(el('div', 'font-weight:800;margin-bottom:4px', '🎙️ Chat de voz'));
    p.append(el('div', 'font-size:12px;color:#9fb0d0;margin-bottom:8px', '🔐 Cifrado de punta a punta: solo lo oyen quienes están en esta partida. Si alguien lo denuncia, ese audio se descifra un momento y llega a Crix.'));
    if (!S) {
      p.append(bt('Unirme a la voz', 'background:#2f80ff;color:#fff;width:100%', join));
      p.append(el('div', 'font-size:11px;color:#7f8fb0;margin-top:8px', 'Entrás solo escuchando. El micrófono lo prendés vos.'));
      return;
    }
    if (S.status !== 'on') { p.append(el('div', 'margin:6px 0', '⏳ Obteniendo la clave de la partida…')); p.append(bt('Cancelar', 'background:#3a4668;color:#fff;width:100%;margin-top:6px', () => leave())); return; }
    p.append(bt(S.mic ? '🔴 Micrófono ACTIVO (tocá para apagar)' : '🎤 Micrófono apagado (tocá para prender)', (S.mic ? 'background:#e5484d' : 'background:#2f80ff') + ';color:#fff;width:100%', toggleMic));
    p.append(el('div', 'font-size:11px;color:#7f8fb0;margin:4px 0 8px', 'Tip: apretá la tecla V una vez para prender el micrófono y otra para apagarlo. Mientras está prendido, solo se manda audio cuando hablás.'));
    p.append(el('div', 'font-size:11px;color:#7f8fb0;margin-bottom:4px', '📶 Retraso de audio ~' + Math.round((S.jit || JIT_MIN) * 1000) + ' ms · cortes: ' + S.st.under + ' · saltados: ' + S.st.skip));
    p.append(el('div', 'font-size:11px;color:#9fb0d0;margin-bottom:8px', '🔑 Código de seguridad: ' + S.fp + ' · tiene que ser igual para todos (comparalo hablando).'));
    const me = H.me();
    const list = el('div', 'display:flex;flex-direction:column;gap:4px');
    const row = (name, speaking, extra) => {
      const r = el('div', 'display:flex;align-items:center;gap:6px;padding:4px 6px;border-radius:8px;background:' + (speaking ? 'rgba(52,199,89,.25)' : 'rgba(255,255,255,.05)'));
      r.append(el('span', '', speaking ? '🔊' : '·'), el('span', 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', name));
      (extra || []).forEach(x => r.append(x)); return r;
    };
    list.append(row((me && me.username || 'Vos') + ' (vos)', S.selfUntil > Date.now()));
    for (const [sid, m] of S.members) {
      const mute = el('button', 'background:none;border:0;color:#fff;cursor:pointer;font-size:15px', m.muted ? '🔇' : '🔈'); mute.title = m.muted ? 'Volver a escuchar' : 'Silenciar para mí'; mute.onclick = () => { m.muted = !m.muted; render(); };
      const rep = el('button', 'background:none;border:0;color:#fff;cursor:pointer;font-size:15px', '🚩'); rep.title = 'Denunciar su voz'; rep.onclick = () => report(sid);
      list.append(row(m.name + (m.ready ? '' : ' …'), m.speakingUntil > Date.now(), [mute, rep]));
    }
    p.append(list);
    p.append(bt('Salir de la voz', 'background:#3a4668;color:#fff;width:100%;margin-top:10px', () => leave()));
  }

  // ── API pública ──
  window.CrixVoice = {
    init(h) { H = Object.assign(H, h); },
    // join_ack del servidor: { mapId, instanceId, voice }
    onJoined(d) {
      const same = room && room.mapId === d.mapId && room.instanceId === d.instanceId, prev = room && room.rejoin;
      room = { mapId: d.mapId, instanceId: d.instanceId }; avail = !!d.voice;
      const sock = H.socket(); if (sock) bind(sock);
      render();
      if (same && prev && avail && !S) join({ resumeMic: !!prev.hadMic });   // volvió la conexión: vuelve a entrar a la voz y, si lo tenías prendido, el micrófono se prende solo
    },
    onLeftGame() { if (S) leave(); room = null; avail = false; panelOpen = false; render(); },
    isActive: () => !!S, join, leave, buildClip, openClipLocal, playClip, stopClip,
  };
})();

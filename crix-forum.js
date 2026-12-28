'use strict';
// Adjuntos múltiples (foro común y de creadores) y el Foro de creadores.
window.CrixForum = (() => {
  const CATS = { anuncios:'📣 Anuncios', scripts:'📜 Ayuda con scripts', construccion:'🧱 Construcción y diseño', recursos:'📦 Recursos de la comunidad',
    tutoriales:'📚 Tutoriales', equipo:'🤝 Buscar equipo', errores:'🐞 Errores', sugerencias:'💡 Sugerencias', creaciones:'🎨 Mostrá tu creación', avatares:'Avatares en categoría incorrecta' };
  const picks = { post:[], topic:[], reply:[] }, level = {}, shown = new Set();
  let cat = '', query = '', openId = null, busy = false, limits = null;
  const $ = id => document.getElementById(id);
  const size = n => n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
  const previewId = k => k === 'post' ? 'compose-media-preview' : 'df-' + k + '-files';
  const topics = () => getPosts().filter(p => p.forum === 'dev' && !isBlocked(p.authorId));
  const lastAt = p => Math.max(Date.parse(p.created) || 0, ...(p.replies || []).map(r => Date.parse(r.created) || 0));

  // ── Elegir y subir archivos (se suben recién al publicar) ──
  async function pick(k, input) {
    const chosen = [...input.files]; input.value = '';
    limits = limits || await apiRequest('/api/uploads/limits').catch(() => null);
    for (const f of chosen) {
      if (limits && picks[k].length >= limits.maxFiles) { showToast('Hasta ' + limits.maxFiles + ' archivos'); break; }
      if (limits && f.size > limits.maxBytes) { showToast(f.name + ' supera ' + size(limits.maxBytes)); continue; }
      picks[k].push({ file:f, url:/^(image|video)\//.test(f.type) ? URL.createObjectURL(f) : '' });
    }
    preview(k);
  }
  function preview(k) {
    const box = $(previewId(k)); if (!box) return;
    box.innerHTML = picks[k].map((x, i) => '<div style="display:flex;gap:8px;align-items:center;margin-top:6px;border:1px solid var(--border);padding:6px;font-size:12px">' +
      (x.url && x.file.type.startsWith('image/') ? '<img src="' + x.url + '" alt="" style="width:40px;height:40px;object-fit:cover">' : '<span>' + (x.file.type.startsWith('video/') ? '🎬' : x.file.type.startsWith('audio/') ? '🎵' : '📄') + '</span>') +
      '<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(x.file.name) + ' · ' + size(x.file.size) + '</span>' +
      '<button type="button" aria-label="Quitar" style="background:none;border:none;color:var(--text2);cursor:pointer" onclick="CrixForum.drop(\'' + k + '\',' + i + ')">✕</button></div>').join('') +
      (k !== 'reply' && picks[k].some(x => x.url) ? '<select class="inp" style="margin-top:6px;font-size:12px" aria-label="Tipo de contenido" onchange="CrixForum.setLevel(\'' + k + '\',this)">' +
        [['none', 'Contenido normal'], ['sensitive', '⚠️ Sensible (se oculta y avisa)'], ['adult', '🔞 Pornográfico (solo +18 verificado)']].map(([v, t]) => '<option value="' + v + '"' + (level[k] === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>' : '');
  }
  async function setLevel(k, sel) {
    if (sel.value === 'adult' && !ageIsOk() && !(await ageGateModal('18+'))) sel.value = 'sensitive';
    level[k] = sel.value;
  }
  function clear(k) { picks[k].forEach(x => x.url && URL.revokeObjectURL(x.url)); picks[k] = []; delete level[k]; preview(k); }
  // Sube lo pendiente y devuelve los datos de cada archivo. Lo ya subido no se repite si hay que reintentar.
  async function send(k) {
    const out = [];
    for (const [i, x] of picks[k].entries()) {
      if (!x.info) {
        showToast('Subiendo ' + (i + 1) + ' de ' + picks[k].length + '…');
        const r = await fetch('/api/uploads?name=' + encodeURIComponent(x.file.name), { method:'POST', headers:{ Authorization:'Bearer ' + DB.get('token'), 'Content-Type':'application/octet-stream' }, body:x.file });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.ok) throw new Error(d.err || 'no se pudo subir ' + x.file.name);
        x.info = d.file;
      }
      out.push(x.info);
    }
    return out;
  }
  async function upload(k) {
    const files = await send(k);
    return files.length ? { type:'files', files, adult:level[k] === 'adult', sensitive:level[k] === 'sensitive' } : null;
  }

  // ── Mostrar adjuntos ──
  function list(files, key) {
    return '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">' + (files || []).filter(f => /^[a-f0-9]{32}$/.test(f.id)).map(f => {
      const src = '/f/' + f.id, tag = 'data-fv="' + esc(key + '|' + f.id) + '"';
      if (f.kind === 'image') return '<img src="' + src + '" alt="' + esc(f.name) + '" loading="lazy" style="max-width:100%;max-height:' + (files.length > 1 ? 180 : 400) + 'px;object-fit:cover;cursor:zoom-in" onclick="crixViewMedia(this.src)">';
      if (f.kind === 'video') return '<div ' + tag + ' style="width:100%"><video src="' + src + '" controls playsinline preload="metadata" style="width:100%;max-height:400px;background:#000"></video></div>';
      if (f.kind === 'audio') return '<div ' + tag + ' style="width:100%"><div style="font-size:12px">' + esc(f.name) + '</div><audio src="' + src + '" controls preload="none" style="width:100%"></audio></div>';
      return '<a href="' + src + '?dl=1" download style="display:flex;gap:8px;width:100%;border:1px solid var(--border);padding:8px;font-size:12px;color:var(--text);text-decoration:none">📄 <span style="flex:1;word-break:break-all">' + esc(f.name) + '</span><span style="color:var(--text3)">' + size(Number(f.size) || 0) + ' · Descargar</span></a>';
    }).join('') + '</div>';
  }
  function filesHtml(p, key) {
    const m = p.media, mine = ME && p.authorId === ME.id;
    const box = (text, fn) => '<button type="button" onclick="' + fn + '" style="width:100%;margin-top:6px;background:var(--bg3);border:1px solid var(--border);color:var(--text);padding:24px;cursor:pointer">' + text + '</button>';
    if (m.adult && (m.locked || !(ageIsOk() || mine))) return box('🔞 Contenido +18 · Tocá para verificar tu edad', 'postUnlock()');
    if ((m.adult || m.sensitive) && thumbBlurPref() && !shown.has(p.id)) return box('⚠️ Contenido sensible · Tocá para ver', 'CrixForum.reveal(\'' + p.id + '\')');
    return list(m.files, key);
  }
  function reveal(id) { shown.add(id); renderForumsKeepDrafts(); render(); }

  // ── Foro de creadores ──
  const btn = (label, fn, on) => '<button type="button" class="filter-btn' + (on ? ' active' : '') + '" onclick="' + fn + '">' + label + '</button>';
  const attach = k => '<label style="cursor:pointer;color:var(--acc);font-size:13px">📎 Adjuntar<input type="file" multiple style="display:none" onchange="CrixForum.pick(\'' + k + '\',this)"></label><div id="' + previewId(k) + '"></div>';
  const field = 'class="inp" style="width:100%;margin-bottom:8px"';
  function shell() {
    const root = $('devforum-root'), key = openId || 'list';
    if (root.dataset.view === key) return;
    root.dataset.view = key;
    root.innerHTML = '<div class="section-hd"><div class="section-hd-accent" style="background:var(--acc)"></div>Foro de creadores</div>' + (openId
      ? btn('← Volver a los temas', 'CrixForum.open(null)') + '<div id="df-thread" style="margin:12px 0"></div>' +
        (ME && !document.body.classList.contains('is-guest') ? '<textarea id="df-reply" ' + field + ' rows="4" maxlength="5000" placeholder="Escribí tu respuesta"></textarea>' + attach('reply') + '<button class="btn btn-p" style="margin-top:8px" onclick="CrixForum.answer()">Responder</button>' : '')
      : '<div class="set-note">Pedí ayuda, compartí recursos y armá equipo con otros creadores de Crix.</div>' +
        (document.body.classList.contains('is-guest') ? '' : '<details style="margin-bottom:12px;border:1px solid var(--border);padding:10px"><summary style="cursor:pointer;font-weight:700">Nuevo tema</summary><div style="margin-top:10px">' +
          '<input id="df-title" ' + field + ' maxlength="120" placeholder="Título"><select id="df-cat" ' + field + '>' + Object.entries(CATS).filter(([k]) => k !== 'anuncios' || isAdmin()).map(([k, v]) => '<option value="' + k + '"' + (k === 'scripts' ? ' selected' : '') + '>' + v + '</option>').join('') + '</select>' +
          '<textarea id="df-body" ' + field + ' rows="6" maxlength="10000" placeholder="Contá los detalles. Podés pegar código."></textarea>' + attach('topic') + '<button class="btn btn-p" style="margin-top:8px" onclick="CrixForum.create()">Publicar tema</button></div></details>') +
        '<input type="search" ' + field + ' placeholder="🔎 Buscar temas" value="' + esc(query) + '" oninput="CrixForum.search(this.value)"><div id="df-cats" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px"></div><div id="df-list"></div>');
    preview(openId ? 'reply' : 'topic');
  }
  const text = t => '<div style="white-space:pre-wrap;word-break:break-word;font-size:14px;line-height:1.55;margin-top:6px">' + esc(t || '') + '</div>';
  const link = (label, fn) => '<button type="button" style="background:none;border:none;color:var(--text2);cursor:pointer;font-size:12px;padding:0 8px 0 0" onclick="' + fn + '">' + label + '</button>';
  const byline = x => '<b style="cursor:pointer" onclick="goTab(\'profile\',\'' + esc(x.authorId) + '\')">' + esc(x.authorName) + '</b> <span style="color:var(--text3);font-size:11px">' + timeAgo(x.created) + '</span>';
  const card = (html, ok) => '<div style="background:var(--bg2);border:1px solid ' + (ok ? '#22c55e' : 'var(--border)') + ';padding:14px;margin-bottom:8px">' + html + '</div>';
  function thread(p) {
    const mine = ME && (p.authorId === ME.id || isAdmin());
    const replies = (p.replies || []).filter(r => !isBlocked(r.authorId));
    return card('<div style="font-size:11px;color:var(--text3)">' + (CATS[p.category] || '') + (p.solved ? ' · ✅ Resuelto' : '') + '</div><h2 style="font-size:19px;margin:4px 0 8px;word-break:break-word">' + esc(p.title) + '</h2>' + byline(p) + text(p.text) + (p.media ? filesHtml(p, p.id) : '') +
      '<div style="margin-top:10px">' + link(((p.likes || []).includes(ME?.id) ? '❤️ ' : '🤍 ') + (p.likes || []).length, 'CrixForum.like()') + link('👎 ' + (p.dislikes || []).length + ((p.dislikes || []).includes(ME?.id) ? ' (tuyo)' : ''), 'CrixForum.dislike()') +
      (ME && p.authorId !== ME.id ? link('🚩 Denunciar', 'crixReport(\'post\',\'' + p.id + '\')') : '') + (mine ? link('🗑 Borrar tema', 'CrixForum.remove()') : '') + '</div>') +
      replies.map(r => { const ok = p.solved === r.id; return card((ok ? '<div style="color:#22c55e;font-size:12px;font-weight:700">✅ Solución</div>' : '') + byline(r) + text(r.text) + list(r.files, r.id) +
        '<div style="margin-top:8px">' + (mine ? link(ok ? 'Quitar solución' : '✅ Marcar como solución', 'CrixForum.solve(\'' + (ok ? '' : r.id) + '\')') : '') +
        (ME && r.authorId !== ME.id ? link('🚩 Denunciar', 'crixReport(\'reply\',\'' + p.id + '|' + r.id + '\')') : '') +
        (ME && (mine || r.authorId === ME.id) ? link('🗑 Borrar', 'CrixForum.removeReply(\'' + r.id + '\')') : '') + '</div>', ok); }).join('');
  }
  function render() {
    if (!$('devforum-root')) return;
    if (openId && !topics().some(p => p.id === openId)) openId = null;
    shell();
    if (openId) {
      const el = $('df-thread'), playing = [...el.querySelectorAll('[data-fv]')].filter(b => [...b.querySelectorAll('video,audio')].some(m => !m.paused));
      el.innerHTML = thread(topics().find(p => p.id === openId));
      for (const old of playing) [...el.querySelectorAll('[data-fv]')].find(b => b.dataset.fv === old.dataset.fv)?.replaceWith(old);
      return;
    }
    $('df-cats').innerHTML = btn('Todo', "CrixForum.filter('')", !cat) + Object.entries(CATS).map(([k, v]) => btn(v, "CrixForum.filter('" + k + "')", cat === k)).join('');
    const q = query.toLowerCase();
    const rows = topics().filter(p => (!cat || p.category === cat) && (!q || (p.title + ' ' + p.text).toLowerCase().includes(q))).sort((a, b) => lastAt(b) - lastAt(a));
    $('df-list').innerHTML = rows.map(p => '<button type="button" onclick="CrixForum.open(\'' + p.id + '\')" style="display:flex;gap:10px;width:100%;text-align:left;background:var(--bg2);border:none;border-bottom:1px solid var(--border);color:var(--text);padding:12px;cursor:pointer;font-family:var(--font)">' +
      '<span style="flex:1;min-width:0"><span style="display:block;font-weight:700;font-size:14px;word-break:break-word">' + (p.solved ? '✅ ' : '') + esc(p.title) + (p.media ? ' 📎' : '') + '</span><span style="font-size:11px;color:var(--text3)">' + (CATS[p.category] || '') + ' · ' + esc(p.authorName) + '</span></span>' +
      '<span style="font-size:11px;color:var(--text2);text-align:right;white-space:nowrap">💬 ' + (p.replies || []).length + ' · ❤️ ' + (p.likes || []).length + ' · 👎 ' + (p.dislikes || []).length + '<br>' + timeAgo(new Date(lastAt(p)).toISOString()) + '</span></button>').join('') ||
      '<div class="set-note">No hay temas acá todavía. Abrí el primero con «Nuevo tema».</div>';
  }
  const open = id => { if (openId !== id) { picks.reply = []; openId = id; } goTab('devforum'); render(); };
  const reload = async () => { const r = await apiRequest('/api/posts'); savePosts(keepFreshOwnPosts(r.posts || [])); render(); };
  async function act(fn) {
    if (busy) return; busy = true;
    try { await fn(); } catch (e) { showToast(e.message); } finally { busy = false; }
  }
  const api = (path, method, body) => apiRequest('/api/posts' + path, { method, body });
  const create = () => act(async () => {
    const title = $('df-title').value.trim(), body = $('df-body').value.trim();
    if (title.length < 5) return showToast('El título necesita al menos 5 letras');
    const id = 'd' + Date.now() + Math.floor(Math.random() * 1e6), category = $('df-cat').value;
    await api('', 'POST', { id, forum:'dev', title, category, text:body, media:await upload('topic') });
    clear('topic'); $('devforum-root').dataset.view = '';
    await reload(); open(id); showToast('Tema publicado');
  });
  const answer = () => act(async () => {
    const id = openId, body = $('df-reply').value.trim();
    if (!body && !picks.reply.length) return showToast('Escribí algo o adjuntá un archivo');
    const files = (await send('reply')).map(f => f.id);
    await api('/' + id + '/reply', 'POST', { reply:body, files });
    clear('reply'); $('df-reply').value = '';
    await reload(); showToast('Respuesta enviada');
  });
  const like = () => act(async () => { await api('/' + openId + '/like', 'POST', {}); await reload(); });
  const dislike = () => act(async () => { await api('/' + openId + '/dislike', 'POST', {}); await reload(); });
  const solve = rid => act(async () => { await api('/' + openId + '/solved', 'POST', { replyId:rid }); await reload(); });
  const removeReply = rid => act(async () => { if (!confirm('¿Borrar esta respuesta?')) return; await api('/' + openId + '/replies/' + rid, 'DELETE'); await reload(); });
  const remove = () => act(async () => {
    if (!confirm('¿Borrar este tema?')) return;
    const id = openId; await api('/' + id, 'DELETE');
    _postGone.add(id); savePosts(getPosts().filter(p => p.id !== id)); openId = null; render();
  });

  return { pick, setLevel, clear, upload, filesHtml, reveal, render, open, create, answer, like, dislike, solve, remove, removeReply,
    count:k => picks[k].length, drop:(k, i) => { picks[k].splice(i, 1); preview(k); },
    replyFiles:(r, pid) => r.files ? list(r.files, pid + r.id) : '',
    filter:k => { cat = k; render(); }, search:v => { query = v; render(); } };
})();

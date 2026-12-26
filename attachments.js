'use strict';
// Adjuntos de los foros: cualquier tipo de archivo. Cada uno vive en disco (y en el bucket) como files/<id> + files/<id>.json.
// El tipo se decide por los primeros bytes; solo imagen, audio y video conocidos se muestran en la página. Todo lo demás
// (HTML, SVG, ejecutables…) se descarga, así nada subido por un usuario puede ejecutar código en el dominio de Crix.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const ID_RE = /^[a-f0-9]{32}$/;

function sniff(b, name) {
  const s = (a, z) => b.toString('latin1', a, z), ext = path.extname(name).toLowerCase();
  if (s(0, 4) === '\x89PNG') return 'image/png';
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'image/jpeg';
  if (s(0, 4) === 'GIF8') return 'image/gif';
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return 'image/webp';
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WAVE') return 'audio/wav';
  if (s(4, 8) === 'ftyp') {
    const brand = s(8, 12);
    if (/^avi[fs]/.test(brand)) return 'image/avif';
    if (/^(hei|mif)/.test(brand)) return null;
    return brand.startsWith('M4A') || ext === '.m4a' ? 'audio/mp4' : 'video/mp4';
  }
  if (b[0] === 0x1A && b[1] === 0x45 && b[2] === 0xDF && b[3] === 0xA3) return ext === '.weba' ? 'audio/webm' : 'video/webm';
  if (s(0, 4) === 'OggS') return ext === '.ogv' ? 'video/ogg' : 'audio/ogg';
  if (s(0, 4) === 'fLaC') return 'audio/flac';
  if (ext === '.mp3' && (s(0, 3) === 'ID3' || (b[0] === 0xFF && (b[1] & 0xE0) === 0xE0))) return 'audio/mpeg';
  return null;
}

module.exports = function setupAttachments(app, { persist, readSession, streamToFile, settleUpload }) {
  const DIR = persist.FILES_DIR;
  const MAX = Math.round((Number(process.env.CRIX_MAX_ATTACH_MB) || 50) * 1048576);
  const PER_POST = Number(process.env.CRIX_MAX_FILES_PER_POST) || 10;
  const uploads = new Map();   // userId → horas de las subidas recientes

  async function meta(id) {
    if (!ID_RE.test(id)) return null;
    const f = path.join(DIR, id + '.json');
    if (!(await persist.ensureLocal(`files/${id}.json`, f))) return null;
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
  }

  app.get('/api/uploads/limits', (req, res) => res.json({ ok:true, maxBytes:MAX, maxFiles:PER_POST }));

  app.post('/api/uploads', async (req, res) => {
    const user = readSession(req);
    if (!user) return res.status(401).json({ ok:false, err:'Iniciá sesión para publicar' });
    const tooBig = () => res.status(413).json({ ok:false, err:'Cada archivo puede pesar hasta ' + Math.round(MAX / 1048576) + ' MB' });
    if (Number(req.headers['content-length']) > MAX) return tooBig();
    const recent = (uploads.get(user.id) || []).filter(t => Date.now() - t < 3600000);
    if (recent.length >= 100) return res.status(429).json({ ok:false, err:'Subiste muchos archivos. Probá más tarde.' });
    uploads.set(user.id, [...recent, Date.now()]);
    const id = crypto.randomBytes(16).toString('hex'), file = path.join(DIR, id);
    const name = String(req.query.name || 'archivo').replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(-120);
    try {
      fs.mkdirSync(DIR, { recursive:true });
      const size = await streamToFile(req, file, MAX);
      if (!size) { fs.rmSync(file, { force:true }); return res.status(400).json({ ok:false, err:'El archivo está vacío' }); }
      const head = Buffer.alloc(16), fd = fs.openSync(file, 'r'); fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
      const mime = sniff(head, name) || 'application/octet-stream';
      const kind = /^(image|audio|video)\//.test(mime) ? mime.split('/')[0] : 'file';
      const info = { id, name, size, mime, kind };
      fs.writeFileSync(file + '.json', JSON.stringify({ ...info, owner:user.id }));
      await settleUpload(Promise.all([persist.putFile('files/' + id, file), persist.putFile(`files/${id}.json`, file + '.json')]));
      res.json({ ok:true, file:info });
    } catch (e) {
      fs.rmSync(file, { force:true });
      if (e.code === 'TOO_BIG') return tooBig();
      res.status(500).json({ ok:false, err:'No se pudo subir el archivo' });
    }
  });

  app.get('/f/:id', async (req, res) => {
    const m = await meta(req.params.id), file = m && path.join(DIR, m.id);
    if (!m || !(await persist.ensureLocal('files/' + m.id, file))) return res.sendStatus(404);
    const inline = m.kind !== 'file' && req.query.dl !== '1';
    res.set({
      'Content-Type': m.mime,
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(m.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}`,
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
    });
    res.sendFile(file, { dotfiles:'allow' });
  });

  return {
    // El cliente solo manda ids: nombre, tipo y tamaño salen del servidor, y solo se puede adjuntar lo que subió uno mismo.
    async resolve(user, list) {
      const ids = [...new Set((Array.isArray(list) ? list : []).map(x => String(x?.id || x)))];
      const fail = msg => { const e = new Error(msg); e.status = 400; throw e; };
      if (ids.length > PER_POST) fail('Se pueden adjuntar hasta ' + PER_POST + ' archivos');
      const out = [];
      for (const id of ids) {
        const m = await meta(id);
        if (!m || m.owner !== user.id) fail('Un adjunto no está disponible. Volvé a subirlo.');
        const { owner, ...info } = m; out.push(info);
      }
      return out;
    },
    // Borra los archivos de algo eliminado, salvo los que otra publicación siga usando.
    remove(gone, posts) {
      const idsOf = x => [x, ...(x.replies || [])].flatMap(y => (y.media?.files || y.files || []).map(f => f.id));
      const used = new Set((posts || []).flatMap(idsOf));
      for (const id of idsOf(gone)) {
        if (used.has(id) || !ID_RE.test(id)) continue;
        for (const k of [id, id + '.json']) { fs.rmSync(path.join(DIR, k), { force:true }); persist.delKey('files/' + k); }
      }
    },
  };
};

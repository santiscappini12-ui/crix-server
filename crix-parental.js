// Panel del control parental satírico (se abre desde ⚙️ Configuración).
(function () {
  const OPTS = [
    ['social', 'Bloquear la vida social de mi hijo y aislarlo socialmente hasta que tenga 18, por su seguridad (y si a los 18 no sabe saludar, mejor: así no se va de casa)', 'Sin chat, mensajes, foros, comentarios, voz, llamadas ni amigos nuevos.'],
    ['titere', 'Manejar a mi hijo como un títere, porque pensar por sí mismo cansa mucho y para eso estoy yo, que ya cometí todos los errores y no pienso prestarle ninguno', 'Tu orden le tapa la pantalla cada 10 minutos.'],
    ['max5', 'Hacer que mi hijo no tenga acceso a juegos para mayores de 5 años aunque ya tenga 14, porque para mí sigue siendo mi bebito que se comía la plastilina', 'Solo abre contenido clasificado hasta 5 años.'],
    ['edu', 'Hacer que mi hijo solo pueda jugar juegos educativos, sin un minuto de diversión en su miserable niñez, así algún día me agradece desde terapia con un vocabulario impecable', 'Solo abre lo que se declare educativo en el nombre o la descripción.'],
    ['dormir', 'Mandarlo a dormir a las 8 en punto, aunque sea verano, sábado y su cumpleaños, porque después de las 8 salen las malas ideas y los jueguitos', 'Sin juegos ni videos de 20:00 a 7:00.'],
    ['talento', 'Cortar de raíz cualquier talento antes de que se haga famoso, se mude a una mansión y se olvide de llamarme los domingos', 'No puede publicar juegos, videos, accesorios ni posts.'],
    ['amigos', 'Prohibirle hacer amigos nuevos hasta que cada candidato me presente partida de nacimiento, boletín de notas, certificado de vacunas y una carta de su abuela', 'No puede mandar ni aceptar solicitudes de amistad.'],
    ['llamadas', 'Que nadie lo llame nunca, salvo yo, que voy a llamarlo 47 veces por hora para preguntarle si comió, si tiene frío y por qué no me atiende', 'Sin llamadas ni chat de voz.'],
    ['videos', 'Esconderle todos los videos, porque vio uno de un gato saltando y ahora tengo miedo de que quiera saltar, o peor, de que quiera un gato', 'No puede reproducir ningún video.'],
    ['foros', 'Impedir que opine en internet, porque en esta casa la única opinión que existe es la mía y la de la señora del grupo de padres', 'No puede escribir posts ni comentarios.'],
    ['gris', 'Quitarle los colores a su vida, así va practicando para cuando tenga un trabajo de oficina y se le muera la última ilusión un martes a las 15:40', 'Todo Crix se ve en blanco y negro.'],
    ['cartel', 'Ponerle una etiqueta como a un tupper, porque lo parí yo, es mío, y pienso reclamarlo aunque tenga 47 años, canas y tres hijos', 'Cartel permanente de “Propiedad de mami”.'],
    ['traumas', 'Fabricarle recuerdos para terapia, porque pagué este hijo con mis mejores años y alguien tiene que darle trabajo a un psicólogo', 'Cada 5 minutos aparece una verdad incómoda.'],
    ['herencia', 'Desheredarlo un poquito cada vez que entra, aunque la herencia sea una licuadora rota, dos deudas y el lugar de al lado en mi tumba', 'Al abrir Crix le informa por qué perdió la herencia hoy.'],
    ['burbuja', 'Meterlo en una burbuja hasta que se jubile, porque el mundo está lleno de peligros como el viento, las esquinas, la mayonesa al sol y la gente divertida', 'Una burbuja rodea la pantalla.'],
    ['todo', 'Aislarlo de absolutamente todo, porque ya probé las otras opciones y todavía lo vi sonreír', 'Cartel con Crix llorando que tapa todo. Solo se saca con el PIN.']
  ];
  const el = (tag, css, text) => { const e = document.createElement(tag); if (css) e.style.cssText = css; if (text) e.textContent = text; return e; };
  const FIELD = 'width:100%;box-sizing:border-box;padding:12px;margin:8px 0;border:2px solid #241a3d;border-radius:8px;font:16px inherit;background:#fff;color:#241a3d';
  let order = '', timer = null;

  const TRAUMAS = ['Tu hámster no se fue a vivir a una granja.', 'Las fotos tuyas de bebé en la bañera ya están listas para tu primera cita.', 'Antes de vos en esta casa se podía dormir. Y había plata.', 'Tu pieza ya tiene dueño para el día que te vayas: la bici fija.', 'El perro es el favorito. El pez muerto va segundo.'];
  const MOTIVOS = ['respirar con actitud', 'decir “ya voy” y no ir nunca', 'dejar un vaso sin lavar desde la era de los dinosaurios', 'preferir a tu papá un jueves', 'cumplir años sin permiso'];
  const any = a => a[Math.floor(Math.random() * a.length)];
  function overlay(text, emoji) {
    if (document.getElementById('par-order')) return;
    const o = el('div', 'position:fixed;inset:0;z-index:100000;background:#241a3d;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;text-align:center');
    o.id = 'par-order';
    const b = el('button', FIELD + ';max-width:280px', 'Sí, mami. Sí, papi.');
    b.onclick = () => o.remove();
    o.append(el('div', 'font-size:64px', emoji), el('p', 'font-size:24px', text), b);
    document.body.appendChild(o);
  }
  function showOrder() { if (order) overlay(order, '🎭'); }
  function effects(on) {
    if (on.gris) document.documentElement.style.filter = 'grayscale(1)';
    if (on.cartel) document.body.appendChild(el('div', 'position:fixed;left:0;right:0;bottom:0;z-index:99990;pointer-events:none;background:#fff4c7;color:#241a3d;font:bold 12px sans-serif;text-align:center;padding:4px', '🏷️ Propiedad de mami. Si lo encuentra, devolver (sin apuro).'));
    if (on.burbuja) document.body.appendChild(el('div', 'position:fixed;inset:0;z-index:99989;pointer-events:none;box-shadow:inset 0 0 60px 18px rgba(120,200,255,.7);border-radius:40px'));
    if (on.traumas) setInterval(() => overlay(any(TRAUMAS), '🛋️'), 5 * 60000);
    if (on.herencia) overlay('Hoy quedaste fuera del testamento por ' + any(MOTIVOS) + '.', '⚰️');
  }
  function cryBaby() {
    const o = el('div', 'position:fixed;inset:0;z-index:99998;background:#1b1464;color:#fff;overflow:auto;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;text-align:center');
    const face = el('div', 'position:relative;width:200px;height:240px');
    const logo = el('img', 'width:200px;border-radius:40px'); logo.src = '/crix-icon.svg'; logo.alt = 'Crix llorando';
    face.append(logo, el('span', 'position:absolute;right:-10px;bottom:20px;font-size:64px', '🍼'));
    for (const [x, delay] of [[55, 0], [75, .5], [135, .25], [155, .75]]) {
      const tear = el('span', 'position:absolute;top:80px;left:' + x + 'px;font-size:28px', '💧');
      tear.animate([{ transform:'translateY(0)', opacity:1 }, { transform:'translateY(150px)', opacity:0 }], { duration:1000, delay:delay * 1000, iterations:Infinity });
      face.append(tear);
    }
    const adult = el('button', FIELD + ';max-width:280px', '🔑 Soy el adulto (tengo el PIN)'); adult.onclick = () => openParental();
    o.append(face, el('p', 'font-size:22px;font-weight:bold;max-width:420px', 'Guaaa, lo sentimos, tus padres eligieron esto, estás aislado de todo aspecto de tu vida'), adult);
    document.body.appendChild(o);
  }
  function apply(r) {
    order = r.order || '';
    clearInterval(timer);
    if (order) timer = setInterval(showOrder, 10 * 60000);
  }

  window.openParental = async function () {
    let st;
    try { st = await apiRequest('/api/parental'); } catch (e) { return alert(e.message); }
    const back = el('div', 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.7);overflow:auto;padding:16px');
    const box = el('div', 'max-width:460px;margin:auto;background:#fff4c7;color:#241a3d;border-radius:14px;padding:20px;text-align:left');
    box.append(el('h2', 'margin:0 0 4px', '👑 Control parental extremo'), el('p', 'margin:0 0 12px', 'Porque la confianza es para familias débiles. (Los nombres son chiste; los bloqueos, no.)'));
    const checks = {};
    for (const [key, title, real] of OPTS) {
      const label = el('label', 'display:flex;gap:10px;padding:10px 0;border-top:1px dashed #241a3d');
      const c = el('input', 'width:22px;height:22px;flex:none'); c.type = 'checkbox'; c.checked = !!st.on[key]; checks[key] = c;
      const t = el('span'); t.append(el('b', 'display:block', title), el('small', '', real));
      label.append(c, t); box.append(label);
    }
    const ord = el('input', FIELD); ord.maxLength = 140; ord.placeholder = 'Orden del títere: “Lavá los platos”'; ord.value = st.order || '';
    const pin = el('input', FIELD); pin.type = 'password'; pin.inputMode = 'numeric'; pin.maxLength = 8;
    pin.placeholder = st.active ? 'PIN de adulto' : 'Creá un PIN (4 a 8 números)';
    const msg = el('p', 'color:#a30024;font-weight:bold');
    const send = async off => {
      const on = {}; for (const k in checks) on[k] = checks[k].checked;
      try {
        apply(await apiRequest('/api/parental', { method:'POST', body:{ pin:pin.value, on, off, order:ord.value, tz:new Date().getTimezoneOffset() } }));
        location.reload();
      } catch (e) { msg.textContent = e.message; }
    };
    const save = el('button', FIELD + ';background:#241a3d;color:#fff', 'Arruinarle la infancia'); save.onclick = () => send(false);
    const free = el('button', FIELD, 'Devolverle la libertad (qué blando)'); free.onclick = () => send(true);
    const close = el('button', FIELD, 'Cerrar'); close.onclick = () => back.remove();
    const all = el('button', FIELD, '☢️ Marcar todo (no lo quiero, lo quiero ENTERO para mí)');
    all.onclick = () => Object.values(checks).forEach(c => { c.checked = true; });
    box.append(all, ord, pin, msg, save); if (st.active) box.append(free); box.append(close);
    back.append(box); document.body.appendChild(back);
  };

  const original = window.openSettings;
  window.openSettings = function () {
    original.apply(this, arguments);
    const box = document.getElementById('set-account');
    if (!box || !DB.get('token')) return;
    const b = el('button', 'margin-bottom:10px', '👑 Control parental extremo');
    b.className = 'btn btn-g';
    b.onclick = () => { closeModal('mo-settings'); openParental(); };
    box.prepend(b);
  };
  let seen = null;
  function check() {
    const token = DB.get('token') || null;
    if (token === seen) return;
    if (seen) return location.reload();   // cambió la cuenta: se quitan los efectos de la anterior
    seen = token;
    if (seen) apiRequest('/api/parental').then(r => { apply(r); if (r.on.todo) return cryBaby(); effects(r.on); showOrder(); }).catch(() => {});
  }
  check();
  setInterval(check, 2000);
})();

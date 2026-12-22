/* Interfaz de Crikets. Usa apiRequest, showToast y esc de index.html. */
window.CrikUI = (() => {
  let data = { balance: 0, accs: {}, games: {} }, shop = {};
  const post = (p, body) => apiRequest('/api/crikets' + p, { method: 'POST', body });
  const show = v => document.querySelectorAll('.crik-bal').forEach(el => { el.textContent = v; });
  async function refresh() {
    try {
      data = await apiRequest('/api/crikets'); shop = (await apiRequest('/api/crikets/shop')).shop;
      show(data.balance);
    } catch (_) { show(''); }
  }
  async function run(fn) { try { await fn(); } catch (e) { showToast(e.message); } await refresh(); }
  const buy = (type, id) => run(async () => {
    await refresh();
    const price = shop[(type === 'map' ? 'm:' : 'a:') + id]?.price;
    if (price && confirm(`¿Comprar por ${price} Crikets? Tenés ${data.balance}.`)) {
      await post('/buy', { type, id, price }); showToast('¡Comprado! Ya podés usarlo');
      if (type === 'acc' && typeof accLoadList === 'function') accLoadList();
    }
  });
  const setPrice = (type, id) => run(async () => {
    const v = prompt('Precio en Crikets (0 = gratis):', shop[(type === 'map' ? 'm:' : 'a:') + id]?.price || 0);
    if (v !== null) { await post('/price', { type, id, price: Number(v) }); showToast('Precio guardado'); await refresh(); if (type === 'map') await render(); }
  });
  // Pantalla de Crikets: saldo, cómo se ganan y precios de tus juegos
  async function render() {
    const el = document.getElementById('crikets-inner'); if (!el) return;
    el.innerHTML = 'Cargando…';
    try {
      await refresh();
      const { maps } = await apiRequest('/api/crikets/mine');
      const btn = (label, call) => `<button class="btn btn-g" onclick="CrikUI.${call}">${label}</button>`;
      el.innerHTML = `<h2>🪙 ${data.balance} Crikets</h2>
        <p>Ganalos cumpliendo misiones en los juegos y usalos en juegos, productos y accesorios.</p>
        <h3>Precios de tus juegos</h3>` + (maps.map(m => `<div style="background:var(--bg3);border-radius:10px;padding:10px;margin-bottom:8px">
          <b>${esc(m.name)}</b> · ${m.price ? m.price + ' 🪙' : 'Gratis'}
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">${btn('Precio del juego', `setPrice('map','${esc(m.id)}')`)}${btn('＋ Producto', `product('${esc(m.id)}')`)}
          ${Object.entries(m.products).map(([k, p]) => btn(`${esc(p.name)}: ${p.price} 🪙`, `product('${esc(m.id)}','${esc(k)}')`)).join('')}</div></div>`).join('') || '<p>Todavía no tenés juegos.</p>');
    } catch (e) { el.textContent = e.message; }
  }
  const product = (mapId, key) => run(async () => {
    const old = shop['m:' + mapId]?.products[key];
    const id = key || prompt('ID del producto (el que usa tu script):'); if (!id) return;
    const name = prompt('Nombre del producto:', old?.name || id); if (name === null) return;
    const price = prompt('Precio en Crikets (0 = borrar):', old?.price || 10); if (price === null) return;
    await post('/price', { type: 'map', id: mapId, product: id, name, price: Number(price) }); showToast('Producto guardado');
    await refresh(); await render();
  });
  const accButton = (a, mine, style) => {
    const price = shop['a:' + a.id]?.price || 0;
    if (mine) return `<button class="btn btn-g" style="${style}" onclick="CrikUI.setPrice('acc','${esc(a.id)}')">🪙${price || ''}</button>`;
    return price && !data.accs[a.id] ? `<button class="btn btn-p" style="${style}" onclick="CrikUI.buy('acc','${esc(a.id)}')">🪙 ${price}</button>` : '';
  };
  const offer = o => run(async () => {
    await refresh();
    if (confirm(`${o.title}\n${o.amount} Crikets (tenés ${data.balance}). ¿Pagar?`)) { await post('/confirm', { token: o.token }); showToast('Pago hecho'); }
  });
  const bind = socket => {
    socket.on('crik_prompt', offer);
    socket.on('crik_reward', r => { showToast(`+${r.amount} Crikets 🪙`); refresh(); });
  };
  refresh(); setInterval(refresh, 30000);
  return { buy, setPrice, product, render, accButton, bind, refresh };
})();

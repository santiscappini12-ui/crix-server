/* Interfaz de Crikets. Usa apiRequest, showToast y esc de index.html. */
window.CrikUI = (() => {
  let data = { balance: 0, accs: {}, games: {} }, shop = {};
  const post = (p, body) => apiRequest('/api/crikets' + p, { method: 'POST', body });
  const badge = document.createElement('button');
  badge.style.cssText = 'position:fixed;left:8px;bottom:calc(72px + env(safe-area-inset-bottom,0px));z-index:900;border:0;border-radius:20px;padding:6px 12px;font-weight:700;background:#ffd54a;color:#222;display:none';
  document.body.appendChild(badge);
  async function refresh() {
    try {
      data = await apiRequest('/api/crikets'); shop = (await apiRequest('/api/crikets/shop')).shop;
      badge.textContent = '🪙 ' + data.balance; badge.style.display = '';
    } catch (_) { badge.style.display = 'none'; }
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
    if (v !== null) { await post('/price', { type, id, price: Number(v) }); showToast('Precio guardado'); }
  });
  // Panel del creador: precio de cada juego y sus productos
  badge.onclick = () => run(async () => {
    const { maps } = await apiRequest('/api/crikets/mine');
    if (!maps.length) return showToast('Tenés ' + data.balance + ' Crikets');
    const n = Number(prompt('Tus juegos (escribí el número):\n' + maps.map((m, i) => `${i + 1}. ${m.name} — ${m.price || 'gratis'}`).join('\n')));
    const m = maps[n - 1]; if (!m) return;
    const id = prompt('Vacío = precio del juego entero.\nO escribí el ID de un producto:\n' + Object.entries(m.products).map(([k, p]) => `${k}: ${p.price}`).join('\n'), '');
    if (id === null) return;
    if (!id) return setPrice('map', m.id);
    const name = prompt('Nombre del producto:', m.products[id]?.name || id); if (name === null) return;
    const price = prompt('Precio (0 = borrar):', m.products[id]?.price || 10); if (price === null) return;
    await post('/price', { type: 'map', id: m.id, product: id, name, price: Number(price) }); showToast('Producto guardado');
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
  return { buy, setPrice, accButton, bind, refresh };
})();

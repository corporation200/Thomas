/* THOMAS MOBILITY — Espace administrateur */
(function () {
  'use strict';
  const { esc } = TM;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const eur = (n) => TM.num(n) + ' €';
  const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' Mo' : Math.max(1, Math.round(b / 1024)) + ' Ko');
  const ago = (iso) => {
    const s = (Date.now() - Date.parse(iso)) / 1000;
    if (s < 60) return "à l'instant";
    if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
    if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
    if (s < 7 * 86400) return `il y a ${Math.floor(s / 86400)} j`;
    return TM.date(iso);
  };
  const initials = (name) => String(name || '?').split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();
  const animateIn = (el, from = 'translateY(12px)') => !TM.reduceMotion && el.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: 'none' }], { duration: 450, easing: 'cubic-bezier(.16,1,.3,1)' });

  const V_STATUS = {
    published: ['En ligne', 'bg-success text-on-success'], draft: ['Brouillon', 'bg-surface-container-highest text-on-surface border border-outline-variant'],
    reserved: ['Réservé', 'bg-warning text-on-warning'], sold: ['Vendu', 'bg-primary text-on-primary'],
  };
  const O_STATUS = {
    pending: ['En attente', 'bg-warning text-on-warning', 'hourglass_top'], confirmed: ['Confirmée', 'bg-[#2563eb] text-snow', 'task_alt'],
    payment: ['Paiement en cours', 'bg-[#7c3aed] text-snow', 'payments'], shipping: ['En livraison', 'bg-[#0891b2] text-snow', 'local_shipping'],
    delivered: ['Livrée', 'bg-success text-on-success', 'flag'], cancelled: ['Annulée', 'bg-error text-on-error', 'cancel'],
  };
  const I_STATUS = { new: ['Nouvelle', 'bg-primary text-on-primary'], in_progress: ['En cours', 'bg-warning text-on-warning'], done: ['Traitée', 'bg-success text-on-success'] };
  const PAYMODE = { deposit: 'Acompte avant livraison', installments: 'Paiement échelonné', delivery_first: 'Livraison avant paiement' };
  const badge = (map, key, extra = '') => `<span class="badge ${map[key] ? map[key][1] : ''} ${extra}">${esc(map[key] ? map[key][0] : key)}</span>`;

  const state = {
    data: null, tab: 'overview',
    vFilter: 'all', vCat: '', vSearch: '', view: localStorage.getItem('tm_admin_view') || 'grid',
    oFilter: 'all', oSearch: '', iFilter: 'all',
    order: null, poll: null, lastUnread: null,
  };

  /* ------------------------------------------------------------------ */
  /* Outils                                                              */
  /* ------------------------------------------------------------------ */
  function toast(msg, ok = true) {
    const t = $('#toast');
    const top = $$('dialog[open]').pop();
    (top || document.body).appendChild(t);
    TM.toast(msg, ok);
  }
  let loading = 0;
  function busy(on) {
    loading = Math.max(0, loading + (on ? 1 : -1));
    const b = $('#loadbar');
    if (loading) { b.style.opacity = '1'; b.style.width = '70%'; } else {
      b.style.width = '100%';
      setTimeout(() => { if (!loading) { b.style.opacity = '0'; setTimeout(() => { if (!loading) b.style.width = '0'; }, 400); } }, 250);
    }
  }
  async function api(url, opts = {}) {
    busy(true);
    try {
      const isForm = opts.body instanceof FormData;
      const res = await fetch(url, { ...opts, headers: isForm ? {} : { 'Content-Type': 'application/json' } });
      if (res.status === 401) { location.href = '/admin/connexion'; throw new Error('Session expirée.'); }
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Une erreur est survenue.');
      return body;
    } finally { busy(false); }
  }
  // Envoi de fichiers avec barre de progression
  function upload(url, method, fd, onProgress) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open(method, url);
      x.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
      x.onload = () => {
        let b = {}; try { b = JSON.parse(x.responseText); } catch (e) { /* vide */ }
        if (x.status === 401) { location.href = '/admin/connexion'; return; }
        if (x.status >= 200 && x.status < 300) resolve(b); else reject(new Error(b.error || "Erreur lors de l'envoi."));
      };
      x.onerror = () => reject(new Error("Connexion perdue pendant l'envoi."));
      x.send(fd);
    });
  }
  function confirmDialog(text, okLabel = 'Supprimer') {
    const d = $('#confirm-modal');
    $('#confirm-text').textContent = text;
    $('#confirm-ok').textContent = okLabel;
    d.showModal();
    return new Promise((resolve) => {
      const done = (v) => { d.close(); $('#confirm-ok').onclick = null; d.onclose = null; resolve(v); };
      $('#confirm-ok').onclick = () => done(true);
      d.onclose = () => resolve(false);
    });
  }
  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-close]');
    if (c) c.closest('dialog').close();
  });
  // Clic sur le fond : ferme les fenêtres légères
  $$('#share-modal, #confirm-modal, #order-drawer').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));

  /* ------------------------------------------------------------------ */
  /* Données & onglets                                                   */
  /* ------------------------------------------------------------------ */
  const TITLES = { overview: 'Tableau de bord', vehicles: 'Véhicules', orders: 'Commandes', inquiries: 'Demandes clients', categories: 'Catégories & avis', content: 'Contenu & réglages' };

  async function load(silent) {
    const data = await api('/api/admin/data');
    const prevUnread = state.lastUnread;
    state.data = data;
    state.lastUnread = data.stats.unreadMessages + data.stats.pendingOrders;
    if (silent && prevUnread !== null && state.lastUnread > prevUnread) toast('Nouvelle activité client : commande ou message.', true);
    document.title = (data.stats.unreadMessages ? `(${data.stats.unreadMessages}) ` : '') + 'Administration — THOMAS MOBILITY';
    renderCounts();
    renderTab(silent);
  }

  function renderCounts() {
    const s = state.data.stats;
    const set = (k, n) => $$(`[data-nav-count="${k}"]`).forEach((el) => {
      if (k === 'vehicles') { el.textContent = n; return; }
      el.textContent = n; el.classList.toggle('hidden', !n);
    });
    set('vehicles', s.total);
    set('orders', s.unreadMessages + s.pendingOrders);
    set('inquiries', s.newInquiries);
    $('#default-pw-warning').classList.toggle('hidden', !state.data.defaultPassword);
    $('#default-pw-warning').classList.toggle('flex', state.data.defaultPassword);
  }

  function setTab(tab) {
    if (!TITLES[tab]) tab = 'overview';
    state.tab = tab;
    $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === tab));
    $$('[data-panel]').forEach((p) => {
      const on = p.dataset.panel === tab;
      p.classList.toggle('hidden', !on); p.classList.toggle('flex', on);
      if (on) animateIn(p);
    });
    $('#page-title').textContent = TITLES[tab];
    history.replaceState(null, '', '#' + tab);
    const m = $(`#nav-mobile [data-tab="${tab}"]`); if (m) m.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    scrollTo({ top: 0 });
    if (state.data) renderTab();
  }
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]'); if (t) setTab(t.dataset.tab);
    const g = e.target.closest('[data-goto]'); if (g) setTab(g.dataset.goto);
  });

  function renderTab(silent) {
    const r = { overview: renderOverview, vehicles: renderVehicles, orders: renderOrders, inquiries: renderInquiries, categories: renderCategories, content: renderContent }[state.tab];
    if (state.tab === 'content' && silent) return; // ne pas écraser une saisie en cours
    r(silent);
  }

  const chips = (el, items, current, attr) => {
    el.innerHTML = items.map(([k, label, n]) => `<button type="button" data-${attr}="${k}" class="admin-tab-m border-outline-variant ${current === k ? 'is-active' : 'bg-surface-container hover:bg-surface-container-high'}">${esc(label)}${n !== undefined ? ` <span class="opacity-70 tabular-nums">${n}</span>` : ''}</button>`).join('');
  };
  const emptyState = (icon, title, text, action = '') => `
    <div class="card p-gutter-xl flex flex-col items-center text-center gap-gutter-md col-span-full animate-fade-up">
      <span class="w-20 h-20 rounded-full bg-primary/10 inline-flex items-center justify-center animate-float"><span class="material-symbols-outlined text-display-md-mobile text-rouge-vif" aria-hidden="true">${icon}</span></span>
      <p class="font-headline text-headline-sm text-on-surface">${esc(title)}</p>
      <p class="text-body-md text-on-surface-variant max-w-md">${esc(text)}</p>${action}</div>`;

  /* ------------------------------------------------------------------ */
  /* Tableau de bord                                                     */
  /* ------------------------------------------------------------------ */
  function renderOverview() {
    const { stats: s, orders, inquiries } = state.data;
    $('#today').textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    $('#hello').textContent = (new Date().getHours() < 18 ? 'Bonjour' : 'Bonsoir') + ' 👋';
    const cards = [
      ['directions_car', 'Véhicules en ligne', s.published, '', 'vehicles', `${s.total} au total`],
      ['bookmark_added', 'Réservés', s.reserved, '', 'vehicles', `${s.sold30} vendu(s) sur 30 jours`],
      ['shopping_bag', 'Commandes actives', s.orders, '', 'orders', `${s.pendingOrders} en attente de validation`, s.pendingOrders > 0],
      ['forum', 'Messages non lus', s.unreadMessages, '', 'orders', 'Dans les discussions clients', s.unreadMessages > 0],
      ['savings', 'Encaissé', s.cashed, ' €', 'orders', 'Paiements marqués « reçus »'],
      ['account_balance_wallet', 'Reste à encaisser', s.toCash, ' €', 'orders', 'Sur les commandes actives'],
      ['visibility', 'Visites ce mois', s.visitsMonth, '', null, 'Pages vues du site public'],
      ['inbox', 'Demandes', s.inquiries, '', 'inquiries', `${s.newInquiries} nouvelle(s)`, s.newInquiries > 0],
    ];
    $('#stats').innerHTML = cards.map(([icon, label, value, suffix, goto, sub, hot], i) => `
      <button type="button" ${goto ? `data-goto="${goto}"` : ''} class="stat-card text-left" data-reveal="up" style="--i:${i % 4}">
        <div class="flex items-center justify-between relative z-10">
          <span class="w-11 h-11 rounded-xl ${hot ? 'bg-primary text-snow' : 'bg-primary/10 text-rouge-vif'} inline-flex items-center justify-center relative">
            <span class="material-symbols-outlined" aria-hidden="true">${icon}</span>${hot ? '<span class="absolute inset-0 rounded-xl bg-primary animate-pulse-ring -z-10"></span>' : ''}</span>
          ${goto ? '<span class="material-symbols-outlined text-on-surface-variant text-title-md" aria-hidden="true">arrow_outward</span>' : ''}
        </div>
        <p class="text-label-sm text-on-surface-variant mt-2 relative z-10">${esc(label)}</p>
        <p class="font-mono text-headline-md text-on-surface tabular-nums relative z-10" data-count="${value}" data-suffix="${suffix}">0${suffix}</p>
        <p class="text-label-sm text-on-surface-variant relative z-10">${esc(sub)}</p>
      </button>`).join('');
    TM.reveal($('#stats'));

    // Visites sur 6 mois
    const months = Array.from({ length: 6 }, (_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - (5 - i)); return d; });
    const vals = months.map((d) => s.visits[d.toISOString().slice(0, 7)] || 0);
    const max = Math.max(1, ...vals);
    $('#visits-chart').innerHTML = months.map((d, i) => `
      <div class="flex-1 h-full flex flex-col items-center justify-end gap-1.5 group">
        <span class="text-[11px] font-mono text-on-surface-variant opacity-0 group-hover:opacity-100 transition-opacity">${vals[i]}</span>
        <div class="w-full rounded-t-md ${i === 5 ? 'bg-gradient-to-t from-primary to-rouge-vif shadow-glow' : 'bg-surface-container-highest group-hover:bg-primary/60'} transition-all duration-[1000ms] ease-out" style="height:0%;transition-delay:${i * 80}ms" data-h="${Math.max(4, (vals[i] / max) * 100)}"></div>
        <span class="text-[11px] text-on-surface-variant capitalize">${d.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '')}</span>
      </div>`).join('');
    requestAnimationFrame(() => requestAnimationFrame(() => $$('#visits-chart [data-h]').forEach((b) => { b.style.height = b.dataset.h + '%'; })));

    const total = s.cashed + s.toCash;
    const pct = total ? Math.round((s.cashed / total) * 100) : 0;
    $('#cash-in').textContent = eur(s.cashed); $('#cash-left').textContent = eur(s.toCash); $('#cash-pct').textContent = pct + ' %';
    requestAnimationFrame(() => requestAnimationFrame(() => { $('#cash-bar').style.width = pct + '%'; }));

    $('#recent-orders').innerHTML = orders.length ? orders.slice(0, 6).map(orderRow).join('')
      : `<p class="p-gutter-xl text-center text-body-md text-on-surface-variant">Aucune commande pour le moment. Elles apparaîtront ici dès qu'un client validera son panier.</p>`;
    $('#recent-inquiries').innerHTML = inquiries.length ? inquiries.slice(0, 5).map((q) => `
      <button type="button" data-goto="inquiries" class="w-full text-left px-gutter-lg py-3 flex items-center gap-3 hover:bg-surface-container-high transition-colors">
        <span class="w-9 h-9 rounded-full bg-surface-container-highest text-label-sm font-semibold inline-flex items-center justify-center shrink-0">${esc(initials(q.name))}</span>
        <span class="flex-1 min-w-0"><span class="block text-label-lg text-on-surface truncate">${esc(q.name)} <span class="text-on-surface-variant font-normal">· ${esc(q.country)}</span></span>
        <span class="block text-label-sm text-on-surface-variant truncate">${esc(q.vehicleLabel || q.subject)} — ${esc(q.message)}</span></span>
        ${badge(I_STATUS, q.status)}<span class="text-label-sm text-on-surface-variant whitespace-nowrap hidden sm:inline">${ago(q.createdAt)}</span>
      </button>`).join('') : '<p class="p-gutter-xl text-center text-body-md text-on-surface-variant">Aucune demande pour le moment.</p>';
  }

  function orderRow(o) {
    return `<button type="button" data-open-order="${esc(o.id)}" class="w-full text-left px-gutter-lg py-3 flex items-center gap-3 hover:bg-surface-container-high transition-colors">
      <span class="relative w-12 h-9 rounded-md overflow-hidden bg-surface-container-highest shrink-0">${o.vehicle.cover ? `<img src="${esc(o.vehicle.cover)}" alt="" class="w-full h-full object-cover">` : ''}</span>
      <span class="flex-1 min-w-0"><span class="block text-label-lg text-on-surface truncate"><span class="font-mono">${esc(o.number)}</span> · ${esc(o.customer.name)}</span>
      <span class="block text-label-sm text-on-surface-variant truncate">${esc(o.vehicle.brand)} ${esc(o.vehicle.model)} — ${esc(PAYMODE[o.payment.mode])}</span></span>
      ${o.unread ? `<span class="count-dot animate-pulse" title="Messages non lus">${o.unread}</span>` : ''}
      ${badge(O_STATUS, o.status, 'hidden sm:inline-flex')}
      <span class="font-mono text-label-lg text-on-surface whitespace-nowrap">${eur(o.total)}</span>
    </button>`;
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-open-order]'); if (b) openOrder(b.dataset.openOrder); });

  /* ------------------------------------------------------------------ */
  /* Véhicules                                                           */
  /* ------------------------------------------------------------------ */
  function renderVehicles() {
    const { vehicles, categories } = state.data;
    const count = (st) => vehicles.filter((v) => v.status === st).length;
    chips($('#veh-chips'), [['all', 'Tous', vehicles.length], ['published', 'En ligne', count('published')], ['draft', 'Brouillons', count('draft')], ['reserved', 'Réservés', count('reserved')], ['sold', 'Vendus', count('sold')]], state.vFilter, 'vfilter');
    const sel = $('#veh-cat');
    sel.innerHTML = '<option value="">Toutes catégories</option>' + categories.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    sel.value = state.vCat;
    $$('[data-view]').forEach((b) => { const on = b.dataset.view === state.view; b.classList.toggle('bg-primary', on); b.classList.toggle('text-snow', on); });

    const q = state.vSearch.toLowerCase();
    const list = vehicles.filter((v) => (state.vFilter === 'all' || v.status === state.vFilter) && (!state.vCat || v.category === state.vCat)
      && (!q || `${v.brand} ${v.model} ${v.year} ${v.color}`.toLowerCase().includes(q)));
    const box = $('#vehicles-list');
    if (!vehicles.length) {
      box.className = '';
      box.innerHTML = emptyState('add_photo_alternate', 'Ajoutez votre premier véhicule', 'Le catalogue est vide. Créez une fiche avec ses photos, vidéos et toutes ses caractéristiques : elle apparaîtra aussitôt sur le site.',
        '<button type="button" class="btn-primary" data-add-vehicle><span class="material-symbols-outlined text-title-md" aria-hidden="true">add</span>Ajouter un véhicule</button>');
      return;
    }
    if (!list.length) { box.className = ''; box.innerHTML = emptyState('search_off', 'Aucun résultat', 'Aucun véhicule ne correspond à ces filtres.'); return; }

    const statusSelect = (v) => `<select data-vact="status" data-id="${esc(v.id)}" class="field py-1.5 text-label-sm w-auto" aria-label="Statut">${Object.entries(V_STATUS).map(([k, [l]]) => `<option value="${k}" ${v.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    const actions = (v) => `
      <button type="button" data-vact="feature" data-id="${esc(v.id)}" class="btn-icon w-9 h-9 ${v.featured ? '!text-warning' : ''}" title="${v.featured ? 'Retirer de la une' : "Mettre en avant sur l'accueil"}" aria-label="Mettre en avant"><span class="material-symbols-outlined ${v.featured ? 'icon-fill' : ''}" aria-hidden="true">star</span></button>
      <a href="/vehicules/${esc(v.slug)}" target="_blank" class="btn-icon w-9 h-9 ${v.status === 'draft' ? 'pointer-events-none opacity-40' : ''}" title="Voir sur le site" aria-label="Voir sur le site"><span class="material-symbols-outlined" aria-hidden="true">open_in_new</span></a>
      <button type="button" data-vact="edit" data-id="${esc(v.id)}" class="btn-icon w-9 h-9" title="Modifier" aria-label="Modifier"><span class="material-symbols-outlined" aria-hidden="true">edit</span></button>
      <button type="button" data-vact="delete" data-id="${esc(v.id)}" class="btn-icon w-9 h-9 hover:!text-error hover:!border-error" title="Supprimer" aria-label="Supprimer"><span class="material-symbols-outlined" aria-hidden="true">delete</span></button>`;
    const mediaCount = (v) => { const p = v.media.filter((m) => m.type === 'image').length; const vid = v.media.length - p; return `<span class="badge bg-ink/70 text-snow backdrop-blur"><span class="material-symbols-outlined text-[14px]" aria-hidden="true">photo_camera</span>${p}${vid ? ` <span class="material-symbols-outlined text-[14px]" aria-hidden="true">videocam</span>${vid}` : ''}</span>`; };

    if (state.view === 'grid') {
      box.className = 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-gutter-md';
      box.innerHTML = list.map((v, i) => `
        <article class="card card-hover overflow-hidden flex flex-col group" data-reveal="up" style="--i:${i % 4}">
          <button type="button" data-vact="edit" data-id="${esc(v.id)}" class="relative aspect-[16/10] bg-surface-container-high overflow-hidden block" aria-label="Modifier ${esc(v.brand)} ${esc(v.model)}">
            ${v.cover ? `<img src="${esc(v.cover)}" alt="" loading="lazy" class="w-full h-full object-cover transition-transform duration-slow group-hover:scale-110">` : TM.placeholder()}
            <span class="absolute top-2.5 left-2.5 flex gap-1.5">${badge(V_STATUS, v.status)}${v.featured ? '<span class="badge bg-warning text-on-warning"><span class="material-symbols-outlined text-[14px] icon-fill" aria-hidden="true">star</span>Une</span>' : ''}</span>
            <span class="absolute bottom-2.5 right-2.5">${mediaCount(v)}</span>
            <span class="absolute inset-0 bg-ink/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center"><span class="btn-glass btn-sm"><span class="material-symbols-outlined text-title-md" aria-hidden="true">edit</span>Modifier</span></span>
          </button>
          <div class="p-gutter-md flex-1 flex flex-col gap-1">
            <p class="text-label-sm text-on-surface-variant">${esc(v.categoryName || '')} · ${esc(v.year)} · ${TM.km(v.mileage)}</p>
            <p class="text-title-md text-on-surface truncate">${esc(v.brand)} ${esc(v.model)}</p>
            <p class="font-mono text-title-lg text-on-surface">${eur(v.price)}</p>
          </div>
          <footer class="px-gutter-md py-2.5 border-t border-outline-variant flex items-center justify-between gap-2">${statusSelect(v)}<span class="flex gap-1">${actions(v)}</span></footer>
        </article>`).join('');
    } else {
      box.className = 'card overflow-x-auto';
      box.innerHTML = `<table class="tbl w-full min-w-[820px]"><thead><tr><th>Véhicule</th><th>Catégorie</th><th>Année / km</th><th>Prix</th><th>Médias</th><th>Statut</th><th class="text-right">Actions</th></tr></thead><tbody>
        ${list.map((v) => `<tr>
          <td><button type="button" data-vact="edit" data-id="${esc(v.id)}" class="flex items-center gap-3 text-left group"><span class="w-16 h-11 rounded overflow-hidden bg-surface-container-high shrink-0">${v.cover ? `<img src="${esc(v.cover)}" alt="" class="w-full h-full object-cover">` : ''}</span><span><span class="block text-label-lg group-hover:text-rouge-vif transition-colors">${esc(v.brand)} ${esc(v.model)}</span>${v.featured ? '<span class="text-label-sm text-warning">★ À la une</span>' : ''}</span></button></td>
          <td class="text-on-surface-variant">${esc(v.categoryName || '')}</td>
          <td class="font-mono text-label-sm">${esc(v.year)} · ${TM.km(v.mileage)}</td>
          <td class="font-mono">${eur(v.price)}</td>
          <td class="text-label-sm text-on-surface-variant">${v.media.length}</td>
          <td>${statusSelect(v)}</td>
          <td><span class="flex gap-1 justify-end">${actions(v)}</span></td></tr>`).join('')}</tbody></table>`;
    }
    TM.reveal(box);
  }

  $('#veh-chips').addEventListener('click', (e) => { const b = e.target.closest('[data-vfilter]'); if (b) { state.vFilter = b.dataset.vfilter; renderVehicles(); } });
  $('#veh-cat').addEventListener('change', (e) => { state.vCat = e.target.value; renderVehicles(); });
  $('#veh-search').addEventListener('input', (e) => { state.vSearch = e.target.value; renderVehicles(); });
  $$('[data-view]').forEach((b) => b.addEventListener('click', () => { state.view = b.dataset.view; localStorage.setItem('tm_admin_view', state.view); renderVehicles(); }));

  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-add-vehicle]')) return openVehicle(null);
    const b = e.target.closest('[data-vact]');
    if (!b || b.tagName === 'SELECT') return;
    const v = state.data.vehicles.find((x) => x.id === b.dataset.id);
    if (!v) return;
    if (b.dataset.vact === 'edit') openVehicle(v);
    if (b.dataset.vact === 'feature') {
      try { await api('/api/admin/vehicles/' + v.id, { method: 'PATCH', body: JSON.stringify({ featured: !v.featured }) }); toast(v.featured ? 'Retiré de la une.' : 'Mis en avant sur l\'accueil ✨'); load(); } catch (err) { toast(err.message, false); }
    }
    if (b.dataset.vact === 'delete') {
      if (!(await confirmDialog(`Supprimer définitivement « ${v.brand} ${v.model} » et ses ${v.media.length} média(s) ?`))) return;
      try { await api('/api/admin/vehicles/' + v.id, { method: 'DELETE' }); toast('Véhicule supprimé.'); load(); } catch (err) { toast(err.message, false); }
    }
  });
  document.addEventListener('change', async (e) => {
    const s = e.target.closest('select[data-vact="status"]');
    if (!s) return;
    try { await api('/api/admin/vehicles/' + s.dataset.id, { method: 'PATCH', body: JSON.stringify({ status: s.value }) }); toast('Statut mis à jour : ' + V_STATUS[s.value][0]); load(); } catch (err) { toast(err.message, false); }
  });

  /* ---------------------------- Fiche véhicule ---------------------------- */
  const vm = { el: $('#vehicle-modal'), form: $('#vehicle-form'), id: null, media: [], dragIndex: null };
  const SPEC_PRESETS = [
    ['Autonomie', 'Range'], ['Consommation mixte', 'Combined consumption'], ['Émissions CO₂', 'CO₂ emissions'], ["Crit'Air", "Crit'Air sticker"],
    ['Première mise en circulation', 'First registration'], ['Nombre de propriétaires', 'Previous owners'], ['Garantie', 'Warranty'], ['Contrôle technique', 'Roadworthiness test'],
    ['Cylindrée', 'Engine size'], ['Batterie', 'Battery'], ['Temps de recharge', 'Charging time'], ['Vitesse max.', 'Top speed'], ['Poids', 'Weight'],
    ['Permis requis', 'Licence required'], ['Charge utile', 'Payload'], ['Volume utile', 'Cargo volume'], ['Taille du cadre', 'Frame size'], ['Carnet d\'entretien', 'Service book'],
  ];
  $('#spec-presets').innerHTML += SPEC_PRESETS.map(([fr], i) => `<option value="${i}">${esc(fr)}</option>`).join('');

  function vTab(name) {
    $$('#vm-tabs [data-vtab]').forEach((b) => b.classList.toggle('is-active', b.dataset.vtab === name));
    $$('[data-vpane]', vm.form).forEach((p) => {
      const on = p.dataset.vpane === name;
      p.classList.toggle('hidden', !on);
      p.classList.toggle(p.dataset.vpane === 'general' || p.dataset.vpane === 'text' ? 'grid' : 'flex', on);
      if (on) animateIn(p, 'translateX(16px)');
    });
  }
  $('#vm-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-vtab]'); if (b) vTab(b.dataset.vtab); });

  function specRow(s = {}) {
    const row = document.createElement('div');
    row.className = 'grid grid-cols-1 sm:grid-cols-[1fr_1fr_1fr_40px] gap-gutter-sm p-2 sm:p-0 rounded-lg bg-surface-container-low sm:bg-transparent animate-fade-up';
    row.innerHTML = `<input data-spec="label" class="field py-2" placeholder="Libellé (FR)" value="${esc(s.label || '')}">
      <input data-spec="labelEn" class="field py-2" placeholder="Label (EN)" value="${esc(s.labelEn || '')}">
      <input data-spec="value" class="field py-2" placeholder="Valeur" value="${esc(s.value || '')}">
      <button type="button" class="btn-icon w-10 h-10 hover:!text-error" data-rm-spec aria-label="Supprimer la ligne"><span class="material-symbols-outlined" aria-hidden="true">delete</span></button>`;
    $('#specs-rows').appendChild(row);
    return row;
  }
  $('#add-spec').onclick = () => specRow().querySelector('input').focus();
  $('#spec-presets').onchange = (e) => {
    const p = SPEC_PRESETS[e.target.value]; e.target.value = '';
    if (p) specRow({ label: p[0], labelEn: p[1] }).querySelector('[data-spec="value"]').focus();
  };
  $('#specs-rows').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rm-spec]'); if (!b) return;
    const row = b.parentElement;
    row.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(20px)' }], { duration: 220 }).onfinish = () => row.remove();
  });

  function renderMedia() {
    const box = $('#vm-media');
    const n = vm.media.length;
    $('#vm-media-count').textContent = n; $('#vm-media-count').classList.toggle('hidden', !n);
    const coverIdx = vm.media.findIndex((m) => m.type === 'image');
    box.innerHTML = vm.media.map((m, i) => `
      <div class="media-tile group animate-pop" draggable="true" data-i="${i}">
        ${m.type === 'video' ? `<video src="${esc(m.url)}" muted preload="metadata" class="w-full h-full object-cover pointer-events-none"></video><span class="absolute inset-0 flex items-center justify-center pointer-events-none"><span class="w-10 h-10 rounded-full bg-ink/60 text-snow inline-flex items-center justify-center"><span class="material-symbols-outlined icon-fill" aria-hidden="true">play_arrow</span></span></span>`
          : `<img src="${esc(m.url)}" alt="" class="w-full h-full object-cover pointer-events-none">`}
        <span class="absolute top-1.5 left-1.5 flex gap-1">${i === coverIdx ? '<span class="badge bg-primary text-snow py-0.5 px-2">Couverture</span>' : `<span class="badge bg-ink/70 text-snow py-0.5 px-2 font-mono">${i + 1}</span>`}${m.kind === 'new' ? '<span class="badge bg-success text-snow py-0.5 px-2">Nouveau</span>' : ''}</span>
        <span class="absolute bottom-1.5 inset-x-1.5 flex justify-between opacity-100 sm:opacity-0 group-hover:opacity-100 transition-opacity">
          <span class="flex gap-1">
            <button type="button" data-mmove="-1" data-i="${i}" class="w-7 h-7 rounded bg-ink/70 text-snow inline-flex items-center justify-center hover:bg-primary" aria-label="Avancer"><span class="material-symbols-outlined text-[18px]" aria-hidden="true">chevron_left</span></button>
            <button type="button" data-mmove="1" data-i="${i}" class="w-7 h-7 rounded bg-ink/70 text-snow inline-flex items-center justify-center hover:bg-primary" aria-label="Reculer"><span class="material-symbols-outlined text-[18px]" aria-hidden="true">chevron_right</span></button>
          </span>
          <button type="button" data-mrm="${i}" class="w-7 h-7 rounded bg-error text-snow inline-flex items-center justify-center hover:scale-110 transition-transform" aria-label="Retirer"><span class="material-symbols-outlined text-[18px]" aria-hidden="true">delete</span></button>
        </span>
        ${m.kind === 'new' ? `<span class="absolute top-1.5 right-1.5 text-[10px] font-mono bg-ink/70 text-snow rounded px-1">${fmtSize(m.file.size)}</span>` : ''}
      </div>`).join('') || '<p class="col-span-full text-center text-body-md text-on-surface-variant py-gutter-lg">Aucun média pour le moment.</p>';
  }
  function addFiles(fileList) {
    let skipped = 0;
    for (const f of fileList) {
      const type = f.type.startsWith('video/') ? 'video' : f.type.startsWith('image/') ? 'image' : null;
      if (!type || f.size > 250 * 1024 * 1024) { skipped++; continue; }
      vm.media.push({ kind: 'new', file: f, url: URL.createObjectURL(f), type });
    }
    if (skipped) toast(`${skipped} fichier(s) ignoré(s) : format non pris en charge ou plus de 250 Mo.`, false);
    renderMedia();
  }
  const dz = $('#dropzone');
  $('#vm-files').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); dz.classList.add('is-over'); } }));
  ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, () => dz.classList.remove('is-over')));
  dz.addEventListener('drop', (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); addFiles(e.dataTransfer.files); } });

  const mbox = $('#vm-media');
  mbox.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-mrm]');
    if (rm) { const [m] = vm.media.splice(Number(rm.dataset.mrm), 1); if (m.kind === 'new') URL.revokeObjectURL(m.url); renderMedia(); return; }
    const mv = e.target.closest('[data-mmove]');
    if (mv) {
      const i = Number(mv.dataset.i); const j = i + Number(mv.dataset.mmove);
      if (j < 0 || j >= vm.media.length) return;
      [vm.media[i], vm.media[j]] = [vm.media[j], vm.media[i]]; renderMedia();
    }
  });
  mbox.addEventListener('dragstart', (e) => { const t = e.target.closest('.media-tile'); if (!t) return; vm.dragIndex = Number(t.dataset.i); t.classList.add('is-dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.dataset.i); });
  mbox.addEventListener('dragend', () => { vm.dragIndex = null; $$('.media-tile', mbox).forEach((t) => t.classList.remove('is-dragging', 'ring-2', 'ring-rouge-vif')); });
  mbox.addEventListener('dragover', (e) => { if (vm.dragIndex === null) return; e.preventDefault(); const t = e.target.closest('.media-tile'); $$('.media-tile', mbox).forEach((x) => x.classList.toggle('ring-2', x === t)); $$('.media-tile', mbox).forEach((x) => x.classList.toggle('ring-rouge-vif', x === t)); });
  mbox.addEventListener('drop', (e) => {
    if (vm.dragIndex === null) return;
    e.preventDefault(); e.stopPropagation();
    const t = e.target.closest('.media-tile'); if (!t) return;
    const to = Number(t.dataset.i); const [m] = vm.media.splice(vm.dragIndex, 1); vm.media.splice(to, 0, m);
    vm.dragIndex = null; renderMedia();
  });

  function openVehicle(v) {
    const f = vm.form; f.reset();
    vm.id = v ? v.id : null;
    $('#vm-title').textContent = v ? `Modifier — ${v.brand} ${v.model}` : 'Ajouter un véhicule';
    f.category.innerHTML = state.data.categories.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    $('#brand-list').innerHTML = [...new Set(state.data.vehicles.map((x) => x.brand))].map((b) => `<option value="${esc(b)}">`).join('');
    const d = v || { condition: 'used', status: 'published', year: new Date().getFullYear(), mileage: 0, category: state.vCat || (state.data.categories[0] || {}).id };
    for (const k of ['brand', 'model', 'category', 'price', 'year', 'mileage', 'condition', 'fuel', 'transmission', 'power', 'color', 'doors', 'seats', 'status', 'description', 'descriptionEn']) {
      if (f[k]) f[k].value = d[k] ?? '';
    }
    if (v && !v.doors) f.doors.value = ''; if (v && !v.seats) f.seats.value = '';
    f.equipment.value = (d.equipment || []).join('\n');
    f.equipmentEn.value = (d.equipmentEn || []).join('\n');
    f.featured.checked = !!d.featured;
    $('#specs-rows').innerHTML = '';
    (d.specs || []).forEach((s) => specRow(s));
    vm.media.forEach((m) => m.kind === 'new' && URL.revokeObjectURL(m.url));
    vm.media = (d.media || []).map((m) => ({ kind: 'old', url: m.url, type: m.type }));
    renderMedia();
    $('#vm-error').classList.add('hidden'); $('#vm-progress').classList.add('hidden');
    $$('.field', f).forEach((x) => x.classList.remove('!border-error'));
    vTab('general');
    vm.el.showModal();
    setTimeout(() => f.brand.focus(), 50);
  }

  vm.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = vm.form;
    const missing = ['brand', 'model', 'price'].filter((k) => !String(f[k].value).trim());
    $$('.field', f).forEach((x) => x.classList.remove('!border-error'));
    if (missing.length) {
      vTab('general');
      missing.forEach((k) => { f[k].classList.add('!border-error'); f[k].animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }], { duration: 300 }); });
      f[missing[0]].focus();
      return;
    }
    const fd = new FormData();
    for (const k of ['brand', 'model', 'category', 'price', 'year', 'mileage', 'condition', 'fuel', 'transmission', 'power', 'color', 'doors', 'seats', 'status', 'description', 'descriptionEn', 'equipment', 'equipmentEn']) fd.append(k, f[k].value);
    fd.append('featured', f.featured.checked ? 'true' : 'false');
    const specs = $$('#specs-rows > div').map((r) => ({ label: $('[data-spec="label"]', r).value.trim(), labelEn: $('[data-spec="labelEn"]', r).value.trim(), value: $('[data-spec="value"]', r).value.trim() })).filter((s) => s.label && s.value);
    fd.append('specs', JSON.stringify(specs));
    let n = 0;
    const order = vm.media.map((m) => { if (m.kind === 'old') return m.url; fd.append('media', m.file); return 'new:' + n++; });
    fd.append('order', JSON.stringify(order));

    const btn = $('#vm-submit'); btn.disabled = true;
    const label = btn.innerHTML; btn.innerHTML = '<span class="material-symbols-outlined animate-spin" aria-hidden="true">progress_activity</span>Enregistrement…';
    $('#vm-error').classList.add('hidden');
    if (n) { $('#vm-progress').classList.remove('hidden'); $('#vm-progress-bar').style.width = '0'; }
    try {
      await upload(vm.id ? '/api/admin/vehicles/' + vm.id : '/api/admin/vehicles', vm.id ? 'PUT' : 'POST', fd, (p) => {
        $('#vm-progress-bar').style.width = Math.round(p * 100) + '%'; $('#vm-progress-pct').textContent = Math.round(p * 100) + ' %';
      });
      vm.el.close();
      toast(vm.id ? 'Véhicule mis à jour ✓' : 'Véhicule ajouté au catalogue 🎉');
      if (state.tab !== 'vehicles' && !vm.id) setTab('vehicles');
      await load();
    } catch (err) {
      $('#vm-error').textContent = err.message; $('#vm-error').classList.remove('hidden');
    } finally {
      btn.disabled = false; btn.innerHTML = label; $('#vm-progress').classList.add('hidden');
    }
  });

  /* ------------------------------------------------------------------ */
  /* Commandes                                                           */
  /* ------------------------------------------------------------------ */
  function renderOrders() {
    const { orders } = state.data;
    const count = (st) => orders.filter((o) => o.status === st).length;
    chips($('#ord-chips'), [['all', 'Toutes', orders.length], ...Object.entries(O_STATUS).map(([k, [l]]) => [k, l, count(k)])], state.oFilter, 'ofilter');
    const q = state.oSearch.toLowerCase();
    const list = orders.filter((o) => (state.oFilter === 'all' || o.status === state.oFilter)
      && (!q || `${o.number} ${o.customer.name} ${o.customer.email} ${o.vehicle.brand} ${o.vehicle.model}`.toLowerCase().includes(q)));
    const box = $('#orders-list');
    if (!orders.length) { box.innerHTML = emptyState('shopping_bag', 'Aucune commande', "Quand un client valide une commande, elle apparaît ici avec son récapitulatif, l'échéancier et une discussion privée."); return; }
    if (!list.length) { box.innerHTML = emptyState('search_off', 'Aucun résultat', 'Aucune commande ne correspond à ces filtres.'); return; }
    box.innerHTML = list.map((o, i) => {
      const pct = o.total ? Math.round((o.paid / o.total) * 100) : 0;
      const last = o.lastMessage;
      const lastText = last ? (last.from === 'system' ? 'ℹ️ ' + sysText(last) : (last.from === 'admin' ? 'Vous : ' : '') + (last.text || `📎 ${last.files} fichier(s)`)) : '';
      return `<button type="button" data-open-order="${esc(o.id)}" class="card card-hover text-left p-gutter-md flex flex-col gap-gutter-md ${o.unread ? 'border-rouge-vif/60' : ''}" data-reveal="up" style="--i:${i % 4}">
        <div class="flex items-center justify-between gap-2">
          <span class="flex items-center gap-2 min-w-0"><span class="font-mono text-label-lg text-on-surface">${esc(o.number)}</span><span class="text-label-sm text-on-surface-variant truncate">· ${ago(o.createdAt)}</span></span>
          <span class="flex items-center gap-1.5">${o.unread ? `<span class="badge bg-primary text-snow animate-pulse"><span class="material-symbols-outlined text-[14px]" aria-hidden="true">chat</span>${o.unread}</span>` : ''}${badge(O_STATUS, o.status)}</span>
        </div>
        <div class="flex gap-gutter-md">
          <span class="w-24 aspect-[4/3] rounded-md overflow-hidden bg-surface-container-high shrink-0">${o.vehicle.cover ? `<img src="${esc(o.vehicle.cover)}" alt="" class="w-full h-full object-cover">` : ''}</span>
          <span class="flex-1 min-w-0 flex flex-col gap-0.5">
            <span class="text-title-md text-on-surface truncate">${esc(o.vehicle.brand)} ${esc(o.vehicle.model)}</span>
            <span class="text-label-sm text-on-surface-variant truncate"><span class="material-symbols-outlined text-[14px] align-[-2px]" aria-hidden="true">person</span> ${esc(o.customer.name)} · ${esc(o.customer.country)}</span>
            <span class="text-label-sm text-on-surface-variant truncate"><span class="material-symbols-outlined text-[14px] align-[-2px]" aria-hidden="true">payments</span> ${esc(PAYMODE[o.payment.mode])}</span>
          </span>
          <span class="font-mono text-title-md text-on-surface whitespace-nowrap">${eur(o.total)}</span>
        </div>
        <div>
          <div class="flex justify-between text-label-sm text-on-surface-variant mb-1"><span>Payé ${eur(o.paid)}</span><span>${pct} %</span></div>
          <div class="h-1.5 rounded-full bg-surface-container-highest overflow-hidden"><div class="h-full rounded-full bg-success" style="width:${pct}%"></div></div>
        </div>
        ${lastText ? `<p class="text-label-sm ${o.unread ? 'text-on-surface font-semibold' : 'text-on-surface-variant'} truncate border-t border-outline-variant pt-2"><span class="material-symbols-outlined text-[14px] align-[-2px]" aria-hidden="true">forum</span> ${esc(lastText)}</p>` : ''}
      </button>`;
    }).join('');
    TM.reveal(box);
  }
  $('#ord-chips').addEventListener('click', (e) => { const b = e.target.closest('[data-ofilter]'); if (b) { state.oFilter = b.dataset.ofilter; renderOrders(); } });
  $('#ord-search').addEventListener('input', (e) => { state.oSearch = e.target.value; renderOrders(); });

  /* ---------------------------- Détail commande ---------------------------- */
  const od = { el: $('#order-drawer'), files: [], share: [], shown: new Set(), updatedAt: '' };

  async function openOrder(id) {
    let res;
    try { res = await api('/api/admin/orders/' + id); } catch (err) { return toast(err.message, false); }
    state.order = res;
    od.files = []; od.share = []; od.shown = new Set(); od.updatedAt = '';
    $('#od-messages').innerHTML = ''; $('#od-text').value = ''; renderComposerFiles(); stick = true;
    od.el.showModal();
    renderOrderDetail(res, true);
    clearInterval(state.poll);
    state.poll = setInterval(refreshOrder, 4000);
  }
  od.el.addEventListener('close', () => { clearInterval(state.poll); state.poll = null; state.order = null; load(true); });

  async function refreshOrder() {
    if (!state.order || document.visibilityState !== 'visible') return;
    try { const res = await fetch('/api/admin/orders/' + state.order.order.id).then((r) => (r.ok ? r.json() : null)); if (res) renderOrderDetail(res, false); } catch (e) { /* réseau */ }
  }

  function renderOrderDetail(res, first) {
    state.order = res;
    const o = res.order;
    $('#od-title').textContent = `${o.number} — ${o.customer.name}`;
    $('#od-client-link').href = '/commande/' + o.token;
    $('#od-print').href = '/commande/' + o.token + '/recapitulatif';
    appendMessages(res.messages, first);
    const side = $('#od-side');
    if (first || (o.updatedAt !== od.updatedAt && !side.contains(document.activeElement))) renderOrderSide(o, res.messages, first);
    od.updatedAt = o.updatedAt;
    // Réponses rapides
    const instr = o.lang === 'en' ? (state.data.settings.paymentInstructionsEn || state.data.settings.paymentInstructions) : state.data.settings.paymentInstructions;
    const quick = o.lang === 'en'
      ? ['Hello, thank you for your order! We are checking everything and will get back to you shortly.', 'Here are the photos and videos of the vehicle.', 'Your vehicle is ready for delivery.']
      : ['Bonjour, merci pour votre commande ! Nous vérifions tout et revenons vers vous très vite.', 'Voici les photos et vidéos du véhicule.', 'Votre véhicule est prêt pour la livraison.'];
    $('#od-quick').innerHTML = (instr ? `<button type="button" class="badge-neutral hover:border-rouge-vif transition-colors" data-quick="${esc(instr)}"><span class="material-symbols-outlined text-[14px]" aria-hidden="true">account_balance</span>Instructions de paiement</button>` : '')
      + quick.map((q) => `<button type="button" class="badge-neutral hover:border-rouge-vif transition-colors max-w-[220px] truncate" data-quick="${esc(q)}">${esc(q)}</button>`).join('')
      + `<span class="badge-neutral opacity-70">Langue du client : ${o.lang === 'en' ? '🇬🇧 anglais' : '🇫🇷 français'}</span>`;
  }

  function attachmentsHTML(list, mine) {
    if (!list || !list.length) return '';
    return `<div class="grid ${list.length > 1 ? 'grid-cols-2' : 'grid-cols-1'} gap-1.5 mt-1.5">${list.map((a) => {
      const dl = `<a href="${esc(a.url)}" download="${esc(a.name)}" class="absolute top-1.5 right-1.5 w-8 h-8 rounded-full bg-ink/70 text-snow inline-flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity" title="Télécharger"><span class="material-symbols-outlined text-[18px]" aria-hidden="true">download</span></a>`;
      if (a.type === 'image') return `<div class="relative group rounded-md overflow-hidden bg-ink/20"><a href="${esc(a.url)}" target="_blank" rel="noopener"><img src="${esc(a.url)}" alt="${esc(a.name)}" loading="lazy" class="w-full max-h-60 object-cover"></a>${dl}</div>`;
      if (a.type === 'video') return `<div class="relative group"><video src="${esc(a.url)}" controls playsinline preload="metadata" class="w-full max-h-64 rounded-md bg-ink"></video>${dl}</div>`;
      return `<a href="${esc(a.url)}" download="${esc(a.name)}" class="flex items-center gap-2 p-2 rounded-md ${mine ? 'bg-snow/15' : 'bg-surface-container-highest'} hover:opacity-90"><span class="material-symbols-outlined" aria-hidden="true">description</span><span class="min-w-0"><span class="block text-label-lg truncate">${esc(a.name)}</span><span class="block text-label-sm opacity-70">${a.size ? fmtSize(a.size) + ' · ' : ''}Télécharger</span></span></a>`;
    }).join('')}</div>`;
  }
  function sysText(m) {
    if (m.key === 'sys.status' && m.vars) return TM.t('sys.status', { status: TM.t(m.vars.status) });
    if (m.vars && m.vars.amount !== undefined) return TM.t(m.key, { amount: eur(m.vars.amount) });
    return m.key ? TM.t(m.key) : m.text;
  }
  function messageHTML(m) {
    if (m.from === 'system') return `<div class="self-center text-center animate-pop"><span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface-container-high border border-outline-variant text-label-sm text-on-surface-variant"><span class="material-symbols-outlined text-[16px] text-rouge-vif" aria-hidden="true">info</span>${esc(sysText(m))}</span><p class="text-[11px] text-on-surface-variant/70 mt-1">${esc(TM.date(m.createdAt, true))}</p></div>`;
    const mine = m.from === 'admin';
    const name = mine ? 'Vous' : state.order.order.customer.name;
    return `<div class="flex items-end gap-2 ${mine ? 'self-end flex-row-reverse' : 'self-start'} max-w-[88%] sm:max-w-[75%] ${mine ? 'animate-slide-in-right' : 'animate-fade-up'}">
      <span class="w-8 h-8 rounded-full ${mine ? 'bg-primary text-snow' : 'bg-surface-container-highest text-on-surface'} text-[11px] font-semibold inline-flex items-center justify-center shrink-0">${mine ? 'TM' : esc(initials(name))}</span>
      <div class="flex flex-col ${mine ? 'items-end' : 'items-start'}">
        <div class="px-3.5 py-2.5 rounded-2xl ${mine ? 'bg-primary text-snow rounded-br-sm' : 'bg-surface-container-high text-on-surface border border-outline-variant rounded-bl-sm'}">
          ${m.text ? `<p class="text-body-md whitespace-pre-line break-words">${esc(m.text)}</p>` : ''}${attachmentsHTML(m.attachments, mine)}
        </div>
        <span class="text-[11px] text-on-surface-variant/80 mt-1 px-1">${esc(name)} · ${esc(TM.date(m.createdAt, true))}${mine ? (m.readByClient ? ' · <span class="text-success">Lu ✓✓</span>' : ' · Envoyé ✓') : ''}</span>
      </div></div>`;
  }
  function appendMessages(list, first) {
    const box = $('#od-messages');
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
    let added = false;
    for (const m of list) {
      if (od.shown.has(m.id)) {
        // mettre à jour l'accusé de lecture
        if (m.from === 'admin' && m.readByClient) { const el = box.querySelector(`[data-mid="${m.id}"]`); if (el && !el.dataset.read) { el.dataset.read = '1'; el.outerHTML = `<div data-mid="${m.id}" data-read="1" class="flex flex-col">${messageHTML(m).replace(/animate-[\w-]+/g, '')}</div>`; } }
        continue;
      }
      od.shown.add(m.id); added = true;
      box.insertAdjacentHTML('beforeend', `<div data-mid="${m.id}" ${m.readByClient ? 'data-read="1"' : ''} class="flex flex-col">${messageHTML(m)}</div>`);
    }
    if (added && (first || near)) requestAnimationFrame(() => box.scrollTo({ top: box.scrollHeight, behavior: first ? 'auto' : 'smooth' }));
    if (added && !first) refreshFilesList();
  }

  function lineLabel(l) {
    if (l.kind === 'deposit') return `Acompte (${l.pct} %)`;
    if (l.kind === 'balance') return 'Solde';
    if (l.kind === 'installment') return `Mensualité ${l.n}/${l.of}`;
    return 'Paiement intégral';
  }
  const lineWhen = (l) => (l.due === 'order' ? 'À la commande' : l.due === 'delivery' ? 'À la livraison' : `Mois ${l.month}`);

  function renderOrderSide(o, messages, first) {
    const c = o.customer; const d = o.delivery; const v = o.vehicle;
    const wa = String(c.phone || '').replace(/[^\d]/g, '');
    const pct = o.total ? Math.round((o.paid / o.total) * 100) : 0;
    const steps = ['pending', 'confirmed', 'payment', 'shipping', 'delivered'];
    const idx = steps.indexOf(o.status);
    const s = state.data.settings;
    $('#od-side').innerHTML = `
      <div class="card p-gutter-md flex flex-col gap-gutter-sm" ${first ? 'data-reveal="right"' : ''}>
        <div class="flex items-center justify-between"><h3 class="text-title-md text-on-surface">Statut</h3>${badge(O_STATUS, o.status)}</div>
        <div class="grid grid-cols-5 gap-1">${steps.map((st, i) => `<div class="h-1.5 rounded-full ${o.status === 'cancelled' ? 'bg-error/40' : i <= idx ? 'bg-rouge-vif' : 'bg-surface-container-highest'} transition-colors" title="${esc(O_STATUS[st][0])}"></div>`).join('')}</div>
        <select id="od-status" class="field py-2">${Object.entries(O_STATUS).map(([k, [l]]) => `<option value="${k}" ${o.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <label class="flex items-center gap-2 text-label-sm text-on-surface-variant cursor-pointer"><input type="checkbox" id="od-auto" class="check" checked>Mettre à jour le statut du véhicule (réservé / vendu / remis en ligne)</label>
      </div>

      <div class="card p-gutter-md flex flex-col gap-gutter-sm" ${first ? 'data-reveal="right" style="--i:1"' : ''}>
        <h3 class="text-title-md text-on-surface">Paiement</h3>
        <div class="flex items-center gap-2">
          <label class="flex-1 flex flex-col gap-1"><span class="field-label-sm">Montant total (€)</span><input id="od-total" type="number" min="0" value="${o.total}" class="field py-2 font-mono"></label>
          <button type="button" id="od-total-save" class="btn-secondary btn-sm self-end h-[42px]">OK</button>
        </div>
        <div>
          <div class="flex justify-between text-label-sm mb-1"><span class="text-success">Payé ${eur(o.paid)}</span><span class="text-on-surface-variant">Reste ${eur(o.remaining)}</span></div>
          <div class="h-2 rounded-full bg-surface-container-highest overflow-hidden"><div class="h-full rounded-full bg-gradient-to-r from-success to-[#4ade80] transition-all duration-1000" style="width:${pct}%"></div></div>
        </div>
        <ul class="flex flex-col gap-1.5">${o.payment.lines.map((l, i) => `
          <li class="flex items-center justify-between gap-2 px-3 py-2 rounded-md transition-colors ${l.paid ? 'bg-success/10 border border-success/30' : 'bg-surface-container-high border border-transparent'}">
            <span class="flex flex-col"><span class="text-label-lg text-on-surface">${esc(lineLabel(l))}</span><span class="text-label-sm text-on-surface-variant">${esc(l.paid && l.paidAt ? 'Reçu le ' + TM.date(l.paidAt) : lineWhen(l))}</span></span>
            <span class="flex items-center gap-2.5"><span class="font-mono text-label-lg ${l.paid ? 'text-success' : 'text-on-surface'}">${eur(l.amount)}</span>
            <label class="cursor-pointer" title="Marquer comme payé"><input type="checkbox" class="sr-only" data-line="${i}" ${l.paid ? 'checked' : ''}><span class="switch"></span></label></span>
          </li>`).join('')}</ul>
        <details class="group">
          <summary class="cursor-pointer text-label-lg text-rouge-vif list-none inline-flex items-center gap-1"><span class="material-symbols-outlined text-title-md group-open:rotate-90 transition-transform" aria-hidden="true">chevron_right</span>Modifier la formule (${esc(PAYMODE[o.payment.mode])})</summary>
          <div class="flex flex-col gap-gutter-sm mt-gutter-sm">
            <select id="od-mode" class="field py-2">${Object.entries(PAYMODE).map(([k, l]) => `<option value="${k}" ${o.payment.mode === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
            <div class="grid grid-cols-2 gap-gutter-sm">
              <label class="flex flex-col gap-1"><span class="field-label-sm">Acompte (${s.depositMin}–${s.depositMax} %)</span><input id="od-pct" type="number" min="${s.depositMin}" max="${s.depositMax}" value="${o.payment.depositPct || s.depositMin}" class="field py-2 font-mono"></label>
              <label class="flex flex-col gap-1"><span class="field-label-sm">Mensualités (2–${s.maxInstallments})</span><input id="od-inst" type="number" min="2" max="${s.maxInstallments}" value="${o.payment.installments || 3}" class="field py-2 font-mono"></label>
            </div>
            <button type="button" id="od-mode-save" class="btn-secondary btn-sm">Recalculer l'échéancier</button>
          </div>
        </details>
      </div>

      <div class="card p-gutter-md flex flex-col gap-gutter-sm" ${first ? 'data-reveal="right" style="--i:2"' : ''}>
        <h3 class="text-title-md text-on-surface">Client</h3>
        <p class="text-body-md text-on-surface font-semibold">${esc(c.name)}</p>
        <div class="flex flex-col gap-1 text-body-md text-on-surface-variant">
          <a href="mailto:${esc(c.email)}?subject=${encodeURIComponent(o.number)}" class="hover:text-rouge-vif break-all inline-flex items-center gap-2"><span class="material-symbols-outlined text-title-md" aria-hidden="true">mail</span>${esc(c.email)}</a>
          <a href="tel:${esc(c.phone)}" class="hover:text-rouge-vif inline-flex items-center gap-2"><span class="material-symbols-outlined text-title-md" aria-hidden="true">call</span>${esc(c.phone)}</a>
          ${wa ? `<a href="https://wa.me/${wa}" target="_blank" rel="noopener" class="hover:text-success inline-flex items-center gap-2"><span class="material-symbols-outlined text-title-md" aria-hidden="true">chat</span>WhatsApp</a>` : ''}
          <span class="inline-flex items-start gap-2"><span class="material-symbols-outlined text-title-md" aria-hidden="true">home</span>${esc([c.address, c.zip, c.city, c.country].filter(Boolean).join(', '))}</span>
        </div>
        <div class="border-t border-outline-variant pt-gutter-sm text-body-md text-on-surface-variant">
          <p class="text-label-lg text-on-surface mb-1">${d.mode === 'pickup' ? '🏬 Retrait en agence' : '🚚 Livraison à domicile'}</p>
          ${d.mode === 'home' ? `<p>${esc([d.address, d.zip, d.city, d.country].filter(Boolean).join(', '))}</p>` : ''}
        </div>
      </div>

      <div class="card p-gutter-md flex gap-gutter-md items-center" ${first ? 'data-reveal="right" style="--i:3"' : ''}>
        <span class="w-20 aspect-[4/3] rounded overflow-hidden bg-surface-container-high shrink-0">${v.cover ? `<img src="${esc(v.cover)}" alt="" class="w-full h-full object-cover">` : ''}</span>
        <span class="flex-1 min-w-0"><span class="block text-label-lg text-on-surface truncate">${esc(v.brand)} ${esc(v.model)}</span><span class="block text-label-sm text-on-surface-variant">${esc(v.year)} · ${TM.km(v.mileage)} · prix fiche ${eur(v.price)}</span></span>
        ${state.data.vehicles.some((x) => x.id === v.id) ? `<button type="button" data-vact="edit" data-id="${esc(v.id)}" class="btn-icon w-9 h-9" title="Modifier la fiche" aria-label="Modifier la fiche"><span class="material-symbols-outlined" aria-hidden="true">edit</span></button>` : ''}
      </div>

      <div class="card p-gutter-md flex flex-col gap-gutter-sm">
        <div class="flex items-center justify-between"><h3 class="text-title-md text-on-surface">Fichiers échangés</h3><button type="button" id="od-dl-all" class="text-label-sm text-rouge-vif inline-flex items-center gap-1 hover:underline"><span class="material-symbols-outlined text-title-md" aria-hidden="true">download</span>Tout télécharger</button></div>
        <div id="od-files-list" class="grid grid-cols-3 gap-1.5"></div>
      </div>

      <div class="card p-gutter-md flex flex-col gap-gutter-sm">
        <h3 class="text-title-md text-on-surface flex items-center gap-2"><span class="material-symbols-outlined text-title-md text-on-surface-variant" aria-hidden="true">lock</span>Note interne</h3>
        <textarea id="od-note" rows="3" class="field" placeholder="Visible uniquement par vous">${esc(o.adminNote || '')}</textarea>
        <button type="button" id="od-note-save" class="btn-secondary btn-sm self-start">Enregistrer la note</button>
      </div>

      <button type="button" id="od-delete" class="btn-ghost text-error hover:!bg-error/10 self-start"><span class="material-symbols-outlined text-title-md" aria-hidden="true">delete</span>Supprimer la commande</button>`;
    refreshFilesList();
    if (first) TM.reveal($('#od-side'));
  }

  function allAttachments() {
    return (state.order ? state.order.messages : []).flatMap((m) => (m.attachments || []).map((a) => ({ ...a, from: m.from })));
  }
  function refreshFilesList() {
    const box = $('#od-files-list'); if (!box) return;
    const list = allAttachments();
    box.innerHTML = list.length ? list.map((a) => `
      <a href="${esc(a.url)}" download="${esc(a.name)}" title="${esc(a.name)} — ${a.from === 'admin' ? 'envoyé' : 'reçu'}" class="relative aspect-square rounded-md overflow-hidden bg-surface-container-high border border-outline-variant group">
        ${a.type === 'image' ? `<img src="${esc(a.url)}" alt="" loading="lazy" class="w-full h-full object-cover">` : `<span class="w-full h-full flex flex-col items-center justify-center gap-1 p-1 text-on-surface-variant"><span class="material-symbols-outlined" aria-hidden="true">${a.type === 'video' ? 'movie' : 'description'}</span><span class="text-[10px] truncate max-w-full">${esc(a.name)}</span></span>`}
        <span class="absolute top-1 left-1 text-[9px] px-1 rounded ${a.from === 'admin' ? 'bg-primary text-snow' : 'bg-ink/70 text-snow'}">${a.from === 'admin' ? 'Envoyé' : 'Reçu'}</span>
        <span class="absolute inset-0 bg-ink/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-snow"><span class="material-symbols-outlined" aria-hidden="true">download</span></span>
      </a>`).join('') : '<p class="col-span-3 text-label-sm text-on-surface-variant">Aucun fichier pour le moment.</p>';
  }

  // Actions du panneau latéral
  const patchOrder = async (body, msg) => {
    try {
      const o = await api('/api/admin/orders/' + state.order.order.id, { method: 'PATCH', body: JSON.stringify(body) });
      state.order.order = o; od.updatedAt = '';
      if (msg) toast(msg);
      await refreshOrder();
      renderOrderSide(state.order.order, state.order.messages, false);
    } catch (err) { toast(err.message, false); }
  };
  $('#od-side').addEventListener('change', (e) => {
    if (e.target.id === 'od-status') patchOrder({ status: e.target.value, autoVehicle: $('#od-auto').checked }, 'Statut mis à jour — le client est notifié dans la discussion.');
    if (e.target.dataset.line !== undefined) {
      const paid = e.target.checked;
      e.target.closest('li').animate([{ transform: 'scale(1)' }, { transform: 'scale(1.02)' }, { transform: 'scale(1)' }], { duration: 300 });
      patchOrder({ lineIndex: Number(e.target.dataset.line), paid }, paid ? 'Paiement enregistré 💶' : 'Paiement annulé.');
    }
  });
  $('#od-side').addEventListener('click', async (e) => {
    const id = e.target.closest('button') && e.target.closest('button').id;
    if (id === 'od-total-save') patchOrder({ total: Number($('#od-total').value) }, 'Montant mis à jour.');
    if (id === 'od-mode-save') patchOrder({ payment: { mode: $('#od-mode').value, depositPct: Number($('#od-pct').value), installments: Number($('#od-inst').value) } }, 'Échéancier recalculé.');
    if (id === 'od-note-save') patchOrder({ adminNote: $('#od-note').value }, 'Note enregistrée.');
    if (id === 'od-dl-all') {
      const list = allAttachments();
      if (!list.length) return toast('Aucun fichier à télécharger.', false);
      list.forEach((a, i) => setTimeout(() => { const l = document.createElement('a'); l.href = a.url; l.download = a.name; document.body.appendChild(l); l.click(); l.remove(); }, i * 400));
      toast(`${list.length} téléchargement(s) lancé(s).`);
    }
    if (id === 'od-delete') {
      const o = state.order.order;
      if (!(await confirmDialog(`Supprimer la commande ${o.number}, sa discussion et les fichiers échangés ?`))) return;
      try { await api('/api/admin/orders/' + o.id, { method: 'DELETE' }); od.el.close(); toast('Commande supprimée.'); } catch (err) { toast(err.message, false); }
    }
  });
  $('#od-copy').onclick = async () => {
    const url = location.origin + '/commande/' + state.order.order.token;
    try { await navigator.clipboard.writeText(url); toast('Lien client copié.'); } catch (e) { prompt('Lien client :', url); }
  };

  // Composeur
  function renderComposerFiles() {
    const items = [
      ...od.files.map((f, i) => ({ i, kind: 'file', name: f.name, icon: f.type.startsWith('image') ? 'image' : f.type.startsWith('video') ? 'movie' : 'description', size: f.size })),
      ...od.share.map((u, i) => ({ i, kind: 'share', name: u.split('/').pop(), icon: 'photo_library' })),
    ];
    $('#od-files').innerHTML = items.map((x) => `<span class="badge-neutral gap-1.5 animate-pop"><span class="material-symbols-outlined text-[16px] ${x.kind === 'share' ? 'text-rouge-vif' : ''}" aria-hidden="true">${x.icon}</span><span class="max-w-[160px] truncate">${esc(x.name)}</span>${x.size ? `<span class="opacity-60 font-mono text-[10px]">${fmtSize(x.size)}</span>` : ''}<button type="button" data-rmf="${x.kind}:${x.i}" aria-label="Retirer"><span class="material-symbols-outlined text-[16px]" aria-hidden="true">close</span></button></span>`).join('');
  }
  $('#od-files').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rmf]'); if (!b) return;
    const [k, i] = b.dataset.rmf.split(':'); (k === 'file' ? od.files : od.share).splice(Number(i), 1); renderComposerFiles();
  });
  $('#od-file-input').addEventListener('change', (e) => {
    let skipped = 0;
    for (const f of e.target.files) { if (f.size > 250 * 1024 * 1024 || od.files.length >= 20) { skipped++; continue; } od.files.push(f); }
    if (skipped) toast(`${skipped} fichier(s) ignoré(s) (250 Mo max., 20 fichiers par message).`, false);
    e.target.value = ''; renderComposerFiles();
  });
  // Glisser-déposer des fichiers dans la discussion
  const msgBox = $('#od-messages');
  let stick = true;
  msgBox.addEventListener('scroll', () => { stick = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight < 140; }, { passive: true });
  ['load', 'loadedmetadata'].forEach((ev) => msgBox.addEventListener(ev, () => { if (stick) msgBox.scrollTop = msgBox.scrollHeight; }, true));
  msgBox.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); msgBox.classList.add('ring-2', 'ring-inset', 'ring-rouge-vif'); } });
  msgBox.addEventListener('dragleave', () => msgBox.classList.remove('ring-2', 'ring-inset', 'ring-rouge-vif'));
  msgBox.addEventListener('drop', (e) => {
    msgBox.classList.remove('ring-2', 'ring-inset', 'ring-rouge-vif');
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    for (const f of e.dataTransfer.files) if (f.size <= 250 * 1024 * 1024 && od.files.length < 20) od.files.push(f);
    renderComposerFiles();
  });
  $('#od-quick').addEventListener('click', (e) => {
    const b = e.target.closest('[data-quick]'); if (!b) return;
    const t = $('#od-text'); t.value = (t.value ? t.value + '\n' : '') + b.dataset.quick; t.dispatchEvent(new Event('input')); t.focus();
  });
  const odText = $('#od-text');
  odText.addEventListener('input', () => { odText.style.height = 'auto'; odText.style.height = Math.min(160, odText.scrollHeight) + 'px'; });
  odText.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#od-composer').requestSubmit(); } });

  $('#od-composer').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!odText.value.trim() && !od.files.length && !od.share.length) return;
    const fd = new FormData();
    fd.append('text', odText.value);
    od.files.forEach((f) => fd.append('files', f));
    fd.append('vehicleMedia', JSON.stringify(od.share));
    const btn = $('#od-send'); btn.disabled = true;
    btn.innerHTML = '<span class="material-symbols-outlined animate-spin" aria-hidden="true">progress_activity</span>';
    const hasFiles = od.files.length > 0;
    if (hasFiles) { $('#od-progress').classList.remove('hidden'); $('#od-progress-bar').style.width = '0'; }
    try {
      const m = await upload(`/api/admin/orders/${state.order.order.id}/messages`, 'POST', fd, (p) => { $('#od-progress-bar').style.width = Math.round(p * 100) + '%'; });
      state.order.messages.push(m);
      appendMessages([m], false);
      msgBox.scrollTo({ top: msgBox.scrollHeight, behavior: 'smooth' });
      odText.value = ''; odText.style.height = ''; od.files = []; od.share = []; renderComposerFiles();
    } catch (err) { toast(err.message, false); } finally {
      btn.disabled = false; btn.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">send</span>';
      $('#od-progress').classList.add('hidden');
    }
  });

  // Partage des médias du véhicule
  $('#od-share-media').onclick = () => {
    const media = state.order.vehicleMedia || [];
    if (!media.length) return toast("Ce véhicule n'a pas de photo ni de vidéo en ligne.", false);
    $('#share-grid').innerHTML = media.map((m) => `
      <label class="relative aspect-[4/3] rounded-md overflow-hidden cursor-pointer group border-2 border-transparent has-[:checked]:border-rouge-vif transition-all">
        <input type="checkbox" value="${esc(m.url)}" class="peer sr-only" ${od.share.includes(m.url) ? 'checked' : ''}>
        ${m.type === 'video' ? `<video src="${esc(m.url)}" muted preload="metadata" class="w-full h-full object-cover"></video>` : `<img src="${esc(m.url)}" alt="" class="w-full h-full object-cover group-hover:scale-105 transition-transform">`}
        <span class="absolute top-1.5 right-1.5 w-6 h-6 rounded-full border-2 border-snow bg-ink/40 peer-checked:bg-primary peer-checked:border-primary inline-flex items-center justify-center text-snow transition-colors"><span class="material-symbols-outlined text-[16px]" aria-hidden="true">check</span></span>
        ${m.type === 'video' ? '<span class="absolute bottom-1.5 left-1.5 badge bg-ink/70 text-snow py-0.5 px-2"><span class="material-symbols-outlined text-[14px]" aria-hidden="true">videocam</span>Vidéo</span>' : ''}
      </label>`).join('');
    $('#share-modal').showModal();
  };
  $('#share-confirm').onclick = () => {
    od.share = $$('#share-grid input:checked').map((i) => i.value);
    $('#share-modal').close(); renderComposerFiles();
  };

  /* ------------------------------------------------------------------ */
  /* Demandes                                                            */
  /* ------------------------------------------------------------------ */
  function renderInquiries() {
    const { inquiries } = state.data;
    const count = (st) => inquiries.filter((q) => q.status === st).length;
    chips($('#inq-chips'), [['all', 'Toutes', inquiries.length], ...Object.entries(I_STATUS).map(([k, [l]]) => [k, l, count(k)])], state.iFilter, 'ifilter');
    const list = inquiries.filter((q) => state.iFilter === 'all' || q.status === state.iFilter);
    const box = $('#inquiries-list');
    if (!inquiries.length) { box.innerHTML = emptyState('inbox', 'Aucune demande', 'Les messages envoyés via le formulaire de contact ou les fiches véhicules arriveront ici.'); return; }
    if (!list.length) { box.innerHTML = emptyState('done_all', 'Rien ici', 'Aucune demande avec ce statut.'); return; }
    box.innerHTML = list.map((q, i) => {
      const wa = String(q.phone || '').replace(/[^\d]/g, '');
      const subject = encodeURIComponent('THOMAS MOBILITY — ' + (q.vehicleLabel || q.subject || 'Votre demande'));
      return `<article class="card p-gutter-lg flex flex-col gap-gutter-md ${q.status === 'new' ? 'border-l-4 border-l-rouge-vif' : ''}" data-reveal="up" style="--i:${i % 4}">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm">
          <div class="flex items-center gap-3 min-w-0">
            <span class="w-11 h-11 rounded-full bg-primary/10 text-rouge-vif font-semibold inline-flex items-center justify-center shrink-0">${esc(initials(q.name))}</span>
            <div class="min-w-0"><p class="text-title-md text-on-surface truncate">${esc(q.name)} <span class="text-label-sm text-on-surface-variant">· ${esc(q.country)} ${q.lang === 'en' ? '🇬🇧' : '🇫🇷'}</span></p>
            <p class="text-label-sm text-on-surface-variant">${esc(TM.date(q.createdAt, true))} · ${ago(q.createdAt)}</p></div>
          </div>
          <div class="flex items-center gap-2">
            <select data-iact="status" data-id="${esc(q.id)}" class="field py-1.5 text-label-sm w-auto" aria-label="Statut">${Object.entries(I_STATUS).map(([k, [l]]) => `<option value="${k}" ${q.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
            <button type="button" data-iact="delete" data-id="${esc(q.id)}" class="btn-icon w-9 h-9 hover:!text-error" aria-label="Supprimer"><span class="material-symbols-outlined" aria-hidden="true">delete</span></button>
          </div>
        </div>
        <p class="text-label-lg text-rouge-vif flex items-center gap-1.5"><span class="material-symbols-outlined text-title-md" aria-hidden="true">${q.vehicleLabel ? 'directions_car' : 'label'}</span>${esc(q.vehicleLabel || q.subject || 'Demande générale')}</p>
        <p class="text-body-md text-on-surface whitespace-pre-line bg-surface-container-low rounded-lg p-gutter-md">${esc(q.message)}</p>
        <div class="flex flex-wrap gap-gutter-sm">
          <a href="mailto:${esc(q.email)}?subject=${subject}" class="btn-primary btn-sm"><span class="material-symbols-outlined text-title-md" aria-hidden="true">reply</span>Répondre par e-mail</a>
          <a href="tel:${esc(q.phone)}" class="btn-secondary btn-sm"><span class="material-symbols-outlined text-title-md" aria-hidden="true">call</span>${esc(q.phone)}</a>
          ${wa ? `<a href="https://wa.me/${wa}" target="_blank" rel="noopener" class="btn-secondary btn-sm"><span class="material-symbols-outlined text-title-md text-success" aria-hidden="true">chat</span>WhatsApp</a>` : ''}
        </div>
      </article>`;
    }).join('');
    TM.reveal(box);
  }
  $('#inq-chips').addEventListener('click', (e) => { const b = e.target.closest('[data-ifilter]'); if (b) { state.iFilter = b.dataset.ifilter; renderInquiries(); } });
  $('#inquiries-list').addEventListener('change', async (e) => {
    const s = e.target.closest('[data-iact="status"]'); if (!s) return;
    try { await api('/api/admin/inquiries/' + s.dataset.id, { method: 'PATCH', body: JSON.stringify({ status: s.value }) }); toast('Demande mise à jour.'); load(); } catch (err) { toast(err.message, false); }
  });
  $('#inquiries-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-iact="delete"]'); if (!b) return;
    if (!(await confirmDialog('Supprimer cette demande ?'))) return;
    try { await api('/api/admin/inquiries/' + b.dataset.id, { method: 'DELETE' }); toast('Demande supprimée.'); load(); } catch (err) { toast(err.message, false); }
  });

  /* ------------------------------------------------------------------ */
  /* Catégories & avis                                                   */
  /* ------------------------------------------------------------------ */
  const GROUPS = { voitures: 'Voitures', 'deux-roues': 'Deux-roues', utilitaires: 'Utilitaires', autres: 'Autres' };
  function renderCategories() {
    const { categories, vehicles, testimonials } = state.data;
    $('#categories-list').innerHTML = categories.map((c, i) => {
      const n = vehicles.filter((v) => v.category === c.id).length;
      return `<article class="card card-hover overflow-hidden group" data-reveal="up" style="--i:${i % 4}">
        <div class="relative aspect-[4/3] bg-surface-container-high overflow-hidden">
          ${c.image ? `<img src="${esc(c.image)}" alt="" loading="lazy" class="w-full h-full object-cover group-hover:scale-110 transition-transform duration-slow">` : TM.placeholder(c.icon)}
          <div class="absolute inset-0 bg-gradient-to-t from-ink/80 to-transparent"></div>
          <span class="absolute top-2 left-2 badge bg-ink/70 text-snow">${esc(GROUPS[c.group] || c.group || '')}</span>
          <div class="absolute bottom-2 left-3 right-3 text-snow"><p class="text-title-md flex items-center gap-1.5"><span class="material-symbols-outlined text-title-md" aria-hidden="true">${esc(c.icon)}</span>${esc(c.name)}</p><p class="text-label-sm opacity-75">🇬🇧 ${esc(c.nameEn || '—')} · ${n} véhicule(s)</p></div>
        </div>
        <div class="p-2 flex justify-end gap-1">
          <button type="button" data-cact="edit" data-id="${esc(c.id)}" class="btn-icon w-9 h-9" aria-label="Modifier"><span class="material-symbols-outlined" aria-hidden="true">edit</span></button>
          <button type="button" data-cact="delete" data-id="${esc(c.id)}" class="btn-icon w-9 h-9 hover:!text-error" aria-label="Supprimer"><span class="material-symbols-outlined" aria-hidden="true">delete</span></button>
        </div></article>`;
    }).join('') || emptyState('category', 'Aucune catégorie', 'Créez au moins une catégorie avant d\'ajouter des véhicules.');

    $('#testimonials-list').innerHTML = testimonials.map((t, i) => `
      <article class="card p-gutter-lg flex flex-col gap-gutter-sm ${t.published ? '' : 'opacity-80'}" data-reveal="up" style="--i:${i % 3}">
        <div class="flex items-center justify-between gap-2">
          <span class="flex gap-0.5 text-warning">${'<span class="material-symbols-outlined icon-fill text-title-md" aria-hidden="true">star</span>'.repeat(5)}</span>
          <label class="flex items-center gap-2 cursor-pointer text-label-sm text-on-surface-variant">${t.published ? 'Publié' : 'Masqué'}<input type="checkbox" class="sr-only" data-tpub="${esc(t.id)}" ${t.published ? 'checked' : ''}><span class="switch"></span></label>
        </div>
        ${t.example ? '<span class="badge bg-warning/20 text-on-surface border border-warning/50 self-start">Exemple de la maquette — à remplacer par un vrai avis</span>' : ''}
        <p class="text-body-md text-on-surface italic">« ${esc(t.text)} »</p>
        ${t.textEn ? `<p class="text-label-sm text-on-surface-variant italic">🇬🇧 « ${esc(t.textEn)} »</p>` : ''}
        <div class="flex items-center justify-between gap-2 mt-auto pt-gutter-sm border-t border-outline-variant">
          <p class="text-label-lg text-on-surface">${esc(t.name)} <span class="text-on-surface-variant font-normal">· ${esc(t.location)}</span></p>
          <span class="flex gap-1">
            <button type="button" data-tact="edit" data-id="${esc(t.id)}" class="btn-icon w-9 h-9" aria-label="Modifier"><span class="material-symbols-outlined" aria-hidden="true">edit</span></button>
            <button type="button" data-tact="delete" data-id="${esc(t.id)}" class="btn-icon w-9 h-9 hover:!text-error" aria-label="Supprimer"><span class="material-symbols-outlined" aria-hidden="true">delete</span></button>
          </span>
        </div>
      </article>`).join('') || emptyState('reviews', 'Aucun avis', 'Ajoutez les avis de vos clients (avec leur accord).');
    TM.reveal($('[data-panel="categories"]'));
  }

  const sm = { el: $('#simple-modal'), form: $('#simple-form'), onSubmit: null };
  function openSimple(title, html, onSubmit) {
    $('#sm-title').textContent = title; $('#sm-body').innerHTML = html; sm.onSubmit = onSubmit;
    sm.el.showModal(); const first = $('input,textarea,select', sm.form); if (first) setTimeout(() => first.focus(), 50);
  }
  sm.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type="submit"]', sm.form); btn.disabled = true;
    try { await sm.onSubmit(new FormData(sm.form)); sm.el.close(); load(); } catch (err) { toast(err.message, false); } finally { btn.disabled = false; }
  });

  function categoryForm(c = {}) {
    openSimple(c.id ? 'Modifier la catégorie' : 'Nouvelle catégorie', `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
        <label class="flex flex-col gap-1.5"><span class="field-label">Nom 🇫🇷 *</span><input name="name" required value="${esc(c.name || '')}" class="field"></label>
        <label class="flex flex-col gap-1.5"><span class="field-label">Nom 🇬🇧</span><input name="nameEn" value="${esc(c.nameEn || '')}" class="field"></label>
        <label class="flex flex-col gap-1.5"><span class="field-label">Groupe (menu)</span><select name="group" class="field">${Object.entries(GROUPS).map(([k, l]) => `<option value="${k}" ${c.group === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="flex flex-col gap-1.5"><span class="field-label">Icône <a href="https://fonts.google.com/icons" target="_blank" rel="noopener" class="text-rouge-vif text-label-sm">(liste)</a></span>
          <span class="flex gap-2 items-center"><input name="icon" id="cat-icon" value="${esc(c.icon || 'directions_car')}" class="field"><span class="btn-icon shrink-0"><span id="cat-icon-preview" class="material-symbols-outlined" aria-hidden="true">${esc(c.icon || 'directions_car')}</span></span></span></label>
      </div>
      <label class="dropzone flex items-center gap-gutter-md text-left">
        <span id="cat-img-preview" class="w-28 aspect-[4/3] rounded-md overflow-hidden bg-surface-container-high shrink-0">${c.image ? `<img src="${esc(c.image)}" alt="" class="w-full h-full object-cover">` : ''}</span>
        <span><span class="block text-label-lg text-on-surface">Image de la catégorie</span><span class="block text-label-sm text-on-surface-variant">Cliquez pour choisir (15 Mo max.)</span></span>
        <input type="file" name="image" accept="image/jpeg,image/png,image/webp,image/avif" class="sr-only" id="cat-img">
      </label>
      ${c.image ? '<label class="flex items-center gap-2 text-label-sm text-on-surface-variant"><input type="checkbox" name="removeImage" value="true" class="check">Retirer l\'image actuelle</label>' : ''}`,
    async (fd) => {
      if (!fd.get('image') || !fd.get('image').size) fd.delete('image');
      await api(c.id ? '/api/admin/categories/' + c.id : '/api/admin/categories', { method: c.id ? 'PUT' : 'POST', body: fd });
      toast(c.id ? 'Catégorie mise à jour.' : 'Catégorie créée.');
    });
    $('#cat-icon').addEventListener('input', (e) => { $('#cat-icon-preview').textContent = e.target.value.trim() || 'help'; });
    $('#cat-img').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) $('#cat-img-preview').innerHTML = `<img src="${URL.createObjectURL(f)}" alt="" class="w-full h-full object-cover animate-pop">`; });
  }
  function testimonialForm(t = {}) {
    openSimple(t.id ? "Modifier l'avis" : 'Nouvel avis', `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
        <label class="flex flex-col gap-1.5"><span class="field-label">Nom du client *</span><input name="name" required value="${esc(t.name || '')}" class="field" placeholder="Ex. Claire M."></label>
        <label class="flex flex-col gap-1.5"><span class="field-label">Ville, pays</span><input name="location" value="${esc(t.location || '')}" class="field" placeholder="Ex. Lyon, France"></label>
      </div>
      <label class="flex flex-col gap-1.5"><span class="field-label">Avis 🇫🇷 *</span><textarea name="text" rows="4" required class="field">${esc(t.text || '')}</textarea></label>
      <label class="flex flex-col gap-1.5"><span class="field-label">Avis 🇬🇧 (traduction)</span><textarea name="textEn" rows="3" class="field">${esc(t.textEn || '')}</textarea></label>
      <label class="flex items-center gap-3 cursor-pointer"><input type="checkbox" name="published" value="true" class="sr-only" ${t.published ? 'checked' : ''}><span class="switch"></span><span class="text-label-lg text-on-surface">Publier sur le site</span></label>`,
    async (fd) => {
      const body = Object.fromEntries(fd.entries()); body.published = fd.get('published') === 'true';
      await api(t.id ? '/api/admin/testimonials/' + t.id : '/api/admin/testimonials', { method: t.id ? 'PUT' : 'POST', body: JSON.stringify(body) });
      toast(t.id ? 'Avis mis à jour.' : 'Avis ajouté.');
    });
  }
  $('#add-category').onclick = () => categoryForm();
  $('#add-testimonial').onclick = () => testimonialForm();
  $('[data-panel="categories"]').addEventListener('click', async (e) => {
    const c = e.target.closest('[data-cact]'); const t = e.target.closest('[data-tact]');
    if (c) {
      const cat = state.data.categories.find((x) => x.id === c.dataset.id);
      if (c.dataset.cact === 'edit') categoryForm(cat);
      if (c.dataset.cact === 'delete' && (await confirmDialog(`Supprimer la catégorie « ${cat.name} » ?`))) {
        try { await api('/api/admin/categories/' + cat.id, { method: 'DELETE' }); toast('Catégorie supprimée.'); load(); } catch (err) { toast(err.message, false); }
      }
    }
    if (t) {
      const tm = state.data.testimonials.find((x) => x.id === t.dataset.id);
      if (t.dataset.tact === 'edit') testimonialForm(tm);
      if (t.dataset.tact === 'delete' && (await confirmDialog(`Supprimer l'avis de ${tm.name} ?`))) {
        try { await api('/api/admin/testimonials/' + tm.id, { method: 'DELETE' }); toast('Avis supprimé.'); load(); } catch (err) { toast(err.message, false); }
      }
    }
  });
  $('[data-panel="categories"]').addEventListener('change', async (e) => {
    const id = e.target.dataset.tpub; if (!id) return;
    const tm = state.data.testimonials.find((x) => x.id === id);
    try { await api('/api/admin/testimonials/' + id, { method: 'PUT', body: JSON.stringify({ ...tm, published: e.target.checked }) }); toast(e.target.checked ? 'Avis publié sur le site.' : 'Avis masqué.'); load(); } catch (err) { toast(err.message, false); }
  });

  /* ------------------------------------------------------------------ */
  /* Contenu & réglages                                                  */
  /* ------------------------------------------------------------------ */
  const SETTINGS = [
    ['home', "Page d'accueil", [['heroTitle', 'Titre principal 🇫🇷'], ['heroTitleEn', 'Titre principal 🇬🇧'], ['heroSubtitle', 'Sous-titre 🇫🇷', 'textarea'], ['heroSubtitleEn', 'Sous-titre 🇬🇧', 'textarea']]],
    ['payments', 'Paiement & commandes', [['depositMin', 'Acompte minimum (%)', 'number'], ['depositMax', 'Acompte maximum (%)', 'number'], ['maxInstallments', 'Nombre maximum de mensualités', 'number'], ['', ''],
      ['paymentInstructions', 'Instructions de paiement 🇫🇷 (IBAN, moyens acceptés…) — affichées au client', 'textarea'], ['paymentInstructionsEn', 'Instructions de paiement 🇬🇧', 'textarea']]],
    ['contact_phone', 'Coordonnées', [['phone', 'Téléphone'], ['whatsapp', 'WhatsApp (format international, ex. 33612345678)'], ['email', 'E-mail'], ['address', 'Adresse'], ['hours', 'Horaires 🇫🇷'], ['hoursEn', 'Horaires 🇬🇧']]],
    ['share', 'Réseaux sociaux (laisser vide pour masquer)', [['instagram', 'Instagram (URL)'], ['facebook', 'Facebook (URL)'], ['tiktok', 'TikTok (URL)'], ['linkedin', 'LinkedIn (URL)']]],
    ['gavel', 'Informations légales', [['legalName', 'Raison sociale'], ['legalForm', 'Forme juridique et capital'], ['siret', 'SIRET'], ['vatNumber', 'N° TVA intracommunautaire'], ['director', 'Directeur de la publication'], ['host', 'Hébergeur (nom, adresse)']]],
  ];
  function renderContent() {
    const s = state.data.settings;
    const form = $('#settings-form');
    form.innerHTML = SETTINGS.map(([icon, title, fields], i) => `
      <fieldset class="card p-gutter-lg sm:p-gutter-xl flex flex-col gap-gutter-md" data-reveal="up" style="--i:${i}">
        <legend class="sr-only">${esc(title)}</legend>
        <h2 class="font-headline text-headline-sm text-on-surface flex items-center gap-2"><span class="w-9 h-9 rounded-lg bg-primary/10 text-rouge-vif inline-flex items-center justify-center"><span class="material-symbols-outlined text-title-md" aria-hidden="true">${icon}</span></span>${esc(title)}</h2>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">${fields.map(([k, label, type]) => {
          if (!k) return '<span class="hidden sm:block"></span>';
          const val = esc(s[k] ?? '');
          if (type === 'textarea') return `<label class="flex flex-col gap-1.5 sm:col-span-2 lg:col-span-1"><span class="field-label">${esc(label)}</span><textarea name="${k}" rows="4" class="field">${val}</textarea></label>`;
          return `<label class="flex flex-col gap-1.5"><span class="field-label">${esc(label)}</span><input name="${k}" ${type === 'number' ? 'type="number" min="1" class="field font-mono"' : 'class="field"'} value="${val}"></label>`;
        }).join('')}</div>
      </fieldset>`).join('') + `
      <div id="save-bar" class="sticky bottom-4 z-20 glass rounded-xl p-gutter-md flex items-center justify-between gap-gutter-md shadow-lift translate-y-24 opacity-0 pointer-events-none transition-all duration-500 ease-out">
        <span class="text-label-lg text-on-surface flex items-center gap-2"><span class="w-2 h-2 rounded-full bg-warning animate-pulse"></span>Modifications non enregistrées</span>
        <span class="flex gap-gutter-sm"><button type="button" id="settings-reset" class="btn-ghost btn-sm">Annuler</button><button type="submit" class="btn-primary btn-sm"><span class="material-symbols-outlined text-title-md" aria-hidden="true">save</span>Enregistrer</button></span>
      </div>`;
    TM.reveal(form);
  }
  const settingsForm = $('#settings-form');
  const saveBar = (on) => { const b = $('#save-bar'); if (b) { b.classList.toggle('translate-y-24', !on); b.classList.toggle('opacity-0', !on); b.classList.toggle('pointer-events-none', !on); } };
  settingsForm.addEventListener('input', () => saveBar(true));
  settingsForm.addEventListener('click', (e) => { if (e.target.closest('#settings-reset')) { renderContent(); } });
  settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      state.data.settings = await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify(Object.fromEntries(new FormData(settingsForm).entries())) });
      saveBar(false); toast('Contenu enregistré — le site est à jour ✓');
      renderContent();
    } catch (err) { toast(err.message, false); }
  });
  // Indicateur de solidité du mot de passe
  $('#pw-next').addEventListener('input', (e) => {
    const v = e.target.value;
    const score = [v.length >= 10, /[a-z]/.test(v) && /[A-Z]/.test(v), /\d/.test(v), /[^A-Za-z0-9]/.test(v), v.length >= 14].filter(Boolean).length;
    const lvl = [['0%', ''], ['20%', '#DC2626'], ['40%', '#F97316'], ['60%', '#F59E0B'], ['80%', '#22c55e'], ['100%', '#16A34A']][score];
    $('#pw-meter').style.width = lvl[0]; $('#pw-meter').style.background = lvl[1];
    $('#pw-hint').textContent = !v ? '10 caractères minimum, avec au moins une lettre et un chiffre.' : ['Trop faible', 'Faible', 'Moyen', 'Correct', 'Solide', 'Excellent'][score];
  });
  $('#logout-all').addEventListener('click', async () => {
    if (!(await confirmDialog('Déconnecter tous les autres appareils connectés à l\'administration ?', 'Déconnecter'))) return;
    try { await api('/api/admin/logout-all', { method: 'POST' }); toast('Tous les autres appareils ont été déconnectés 🔒'); } catch (err) { toast(err.message, false); }
  });
  $('#password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('/api/admin/password', { method: 'PUT', body: JSON.stringify({ current: f.current.value, next: f.next.value }) });
      f.reset(); $('#pw-meter').style.width = '0'; toast('Mot de passe modifié — les autres appareils sont déconnectés 🔒'); load();
    } catch (err) { toast(err.message, false); }
  });

  /* ------------------------------------------------------------------ */
  /* Divers & démarrage                                                  */
  /* ------------------------------------------------------------------ */
  $$('[data-logout]').forEach((b) => b.addEventListener('click', async () => {
    await fetch('/api/admin/logout', { method: 'POST' }).catch(() => {});
    location.href = '/admin/connexion';
  }));
  $('#refresh').onclick = async (e) => {
    const icon = e.currentTarget.querySelector('span');
    icon.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], { duration: 700, easing: 'cubic-bezier(.16,1,.3,1)' });
    try { await load(); toast('Données actualisées.'); } catch (err) { toast(err.message, false); }
  };
  // Actualisation automatique (nouvelles commandes, messages)
  setInterval(() => {
    if (document.visibilityState !== 'visible' || $$('dialog[open]').length) return;
    load(true).catch(() => {});
  }, 30000);

  setTab((location.hash || '#overview').slice(1));
  load().catch((err) => toast(err.message, false));
})();

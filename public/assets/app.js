/* THOMAS MOBILITY — scripts communs (site public) */
(function () {
  'use strict';

  const TM = (window.TM = {});
  const LANG = (TM.lang = window.TM_LANG || 'fr');
  const DICT = window.TM_I18N || {};
  const LOCALE = LANG === 'en' ? 'en-GB' : 'fr-FR';
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  TM.reduceMotion = reduceMotion;

  /* ------------------------------ Utilitaires ------------------------------ */
  TM.t = (key, vars) => {
    let s = DICT[key] ?? key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
    return s;
  };
  TM.esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });
  const clean = (s) => s.replace(/ | /g, ' ');
  TM.num = (n) => clean(nf.format(n || 0));
  TM.price = (n) => (LANG === 'en' ? '€' + TM.num(n) : TM.num(n) + ' €');
  TM.km = (n) => TM.num(n) + ' km';
  TM.date = (iso, withTime) => new Date(iso).toLocaleDateString(LOCALE, withTime
    ? { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { day: '2-digit', month: 'long', year: 'numeric' });
  TM.time = (iso) => new Date(iso).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  TM.plural = (n) => TM.t(n > 1 ? 'unit.vehicles' : 'unit.vehicle');

  TM.api = async (url, options = {}) => {
    const isForm = options.body instanceof FormData;
    const res = await fetch(url, { ...options, headers: isForm ? {} : { 'Content-Type': 'application/json' } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || TM.t('form.error'));
    return body;
  };
  let sitePromise = null;
  TM.site = () => (sitePromise = sitePromise || TM.api('/api/site'));

  // Libellés traduits
  TM.fuel = (k) => (k ? TM.t('fuel.' + k) : '');
  TM.trans = (k) => (k ? TM.t('trans.' + k) : '');
  TM.cond = (k) => TM.t('cond.' + k);
  TM.catName = (c) => (LANG === 'en' && c.nameEn) || c.name;
  TM.vCat = (v) => (LANG === 'en' ? v.categoryNameEn : v.categoryName) || v.categoryName;
  TM.vDesc = (v) => (LANG === 'en' && v.descriptionEn) || v.description || '';
  TM.vEquip = (v) => (LANG === 'en' && v.equipmentEn && v.equipmentEn.length ? v.equipmentEn : v.equipment) || [];
  TM.specLabel = (s) => (LANG === 'en' && s.labelEn) || s.label;
  TM.testimonialText = (t) => (LANG === 'en' && t.textEn) || t.text;

  /* --------------------------------- Toast --------------------------------- */
  let toastTimer;
  TM.toast = (msg, ok = true) => {
    const t = document.getElementById('toast');
    if (!t) return alert(msg);
    t.innerHTML = `<span class="inline-flex items-center gap-2"><span class="material-symbols-outlined ${ok ? 'text-success' : 'text-error'}" aria-hidden="true">${ok ? 'check_circle' : 'error'}</span>${TM.esc(msg)}</span>`;
    t.classList.remove('hidden');
    t.classList.remove('animate-slide-in-right'); void t.offsetWidth; t.classList.add('animate-slide-in-right');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), 3800);
  };

  /* ------------------------------ Commandes -------------------------------- */
  TM.getOrders = () => { try { return JSON.parse(localStorage.getItem('tm_orders') || '[]'); } catch (e) { return []; } };
  TM.saveOrder = (token) => {
    try { const list = TM.getOrders().filter((x) => x !== token); list.unshift(token); localStorage.setItem('tm_orders', JSON.stringify(list.slice(0, 30))); } catch (e) { /* ignore */ }
  };

  /* -------------------------------- Visuels -------------------------------- */
  TM.placeholder = (icon) => `
    <div class="w-full h-full flex items-center justify-center bg-gradient-to-br from-surface-container-high via-surface-container to-surface-container-low relative overflow-hidden">
      <div class="absolute inset-0 bg-grid opacity-70"></div>
      <span class="material-symbols-outlined text-[64px] text-outline relative" aria-hidden="true">${TM.esc(icon || 'directions_car')}</span>
    </div>`;

  TM.statusBadge = (v, extra = '') => {
    if (v.status === 'sold') return `<span class="badge-neutral ${extra}">${TM.t('status.sold')}</span>`;
    if (v.status === 'reserved') return `<span class="badge bg-warning text-on-warning ${extra}">${TM.t('status.reserved')}</span>`;
    return v.condition === 'new'
      ? `<span class="badge-red ${extra}">${TM.t('cond.new')}</span>`
      : `<span class="badge-neutral ${extra}">${TM.t('cond.used')}</span>`;
  };

  TM.vehicleCard = (v, i = 0) => {
    const url = '/vehicules/' + encodeURIComponent(v.slug);
    const videos = v.media.filter((m) => m.type === 'video').length;
    const photos = v.media.filter((m) => m.type === 'image').length;
    const img = v.cover
      ? `<img src="${TM.esc(v.cover)}" alt="${TM.esc(v.brand + ' ' + v.model)}" loading="lazy" class="w-full h-full object-cover transition-transform duration-slow ease-out group-hover:scale-110">`
      : TM.placeholder();
    const specs = [TM.km(v.mileage), TM.fuel(v.fuel), TM.trans(v.transmission)].filter(Boolean)
      .map((s) => `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface-container-high text-label-sm text-on-surface-variant tabular-nums">${TM.esc(s)}</span>`).join('');
    return `
      <article class="group card overflow-hidden flex flex-col h-full card-hover tilt" data-tilt data-reveal="up" style="--i:${i % 4}">
        <a href="${url}" class="relative block aspect-[16/10] bg-surface-container-high overflow-hidden" tabindex="-1" aria-hidden="true">
          ${img}
          <div class="absolute inset-0 bg-gradient-to-t from-ink/70 via-transparent to-transparent opacity-80"></div>
          <div class="absolute top-3 left-3 flex gap-2">${TM.statusBadge(v)}</div>
          ${photos + videos > 1 ? `<span class="absolute bottom-3 right-3 badge bg-ink/70 text-snow backdrop-blur"><span class="material-symbols-outlined text-[14px]" aria-hidden="true">photo_library</span>${photos}${videos ? ` · <span class="material-symbols-outlined text-[14px]" aria-hidden="true">play_circle</span>${videos}` : ''}</span>` : ''}
        </a>
        <div class="flex-1 p-gutter-lg flex flex-col gap-3">
          <div>
            <p class="text-label-sm text-on-surface-variant">${TM.esc(v.brand)} • <span class="tabular-nums">${TM.esc(v.year)}</span> • ${TM.esc(TM.vCat(v))}</p>
            <h3 class="text-title-lg text-on-surface mt-1 line-clamp-1"><a href="${url}" class="hover:text-rouge-vif transition-colors">${TM.esc(v.model)}</a></h3>
          </div>
          <div class="flex flex-wrap gap-1.5">${specs}</div>
        </div>
        <footer class="px-gutter-lg py-gutter-md border-t border-outline-variant flex items-center justify-between gap-gutter-sm">
          <span class="font-mono text-title-lg text-on-surface tabular-nums whitespace-nowrap">${TM.price(v.price)}</span>
          <a href="${url}" class="btn-primary btn-sm whitespace-nowrap">${TM.t('card.view')}<span class="material-symbols-outlined text-title-md transition-transform group-hover:translate-x-1" aria-hidden="true">arrow_forward</span></a>
        </footer>
      </article>`;
  };

  TM.skeletons = (n, cls = 'h-96') => Array.from({ length: n }, () => `<div class="skeleton ${cls}"></div>`).join('');

  /* --------------------------- Formulaires simples ------------------------- */
  TM.bindInquiryForm = (form, getExtra) => {
    if (!form) return;
    const ok = form.querySelector('[data-form-success]');
    const err = form.querySelector('[data-form-error]');
    const btn = form.querySelector('button[type="submit"]');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      ok.classList.add('hidden'); err.classList.add('hidden');
      const payload = Object.fromEntries(new FormData(form).entries());
      Object.assign(payload, getExtra ? getExtra() : {});
      btn.disabled = true;
      const label = btn.innerHTML; btn.innerHTML = `<span class="material-symbols-outlined animate-spin" aria-hidden="true">progress_activity</span>${TM.t('form.sending')}`;
      try {
        await TM.api('/api/inquiries', { method: 'POST', body: JSON.stringify(payload) });
        form.reset();
        ok.classList.remove('hidden'); ok.classList.add('animate-pop');
      } catch (ex) {
        err.textContent = ex.message; err.classList.remove('hidden');
      } finally { btn.disabled = false; btn.innerHTML = label; }
    });
  };

  /* ================================ Animations ============================= */
  // Apparition au défilement
  const io = 'IntersectionObserver' in window && !reduceMotion
    ? new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        const el = e.target;
        el.classList.add('is-visible'); io.unobserve(el);
        // Une fois apparu, on libère l'élément pour ses propres transitions (survol, inclinaison…)
        const delay = 950 + (Number(getComputedStyle(el).getPropertyValue('--i')) || 0) * 90;
        setTimeout(() => { el.removeAttribute('data-reveal'); el.classList.remove('is-visible'); }, delay);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' })
    : null;
  TM.reveal = (root = document) => {
    root.querySelectorAll('[data-stagger]').forEach((parent) => {
      [...parent.children].forEach((c, i) => { if (c.hasAttribute('data-reveal') && !c.style.getPropertyValue('--i')) c.style.setProperty('--i', i); });
    });
    root.querySelectorAll('[data-reveal]:not(.is-visible)').forEach((el) => (io ? io.observe(el) : el.classList.add('is-visible')));
    root.querySelectorAll('[data-count]:not([data-counted])').forEach((el) => (countIO ? countIO.observe(el) : (el.textContent = el.dataset.count + (el.dataset.suffix || ''))));
    if (!reduceMotion && window.matchMedia('(hover: hover)').matches) root.querySelectorAll('[data-tilt]:not([data-tilt-on])').forEach(bindTilt);
  };

  // Compteurs animés
  const countIO = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      const el = e.target; el.setAttribute('data-counted', '1'); countIO.unobserve(el);
      const target = Number(el.dataset.count) || 0; const suffix = el.dataset.suffix || '';
      if (reduceMotion) { el.textContent = TM.num(target) + suffix; return; }
      const start = performance.now(); const dur = 1600;
      const step = (now) => {
        const p = Math.min(1, (now - start) / dur); const eased = 1 - Math.pow(1 - p, 4);
        el.textContent = TM.num(Math.round(target * eased)) + suffix;
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }, { threshold: 0.5 }) : null;

  // Inclinaison 3D des cartes
  function bindTilt(card) {
    card.setAttribute('data-tilt-on', '1');
    card.addEventListener('pointermove', (e) => {
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5; const y = (e.clientY - r.top) / r.height - 0.5;
      card.style.transform = `perspective(900px) rotateX(${(-y * 6).toFixed(2)}deg) rotateY(${(x * 6).toFixed(2)}deg) translateY(-4px)`;
    });
    card.addEventListener('pointerleave', () => { card.style.transform = ''; });
  }

  // Halo qui suit la souris
  document.querySelectorAll('[data-glow]').forEach((el) => {
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', ((e.clientX - r.left) / r.width) * 100 + '%');
      el.style.setProperty('--my', ((e.clientY - r.top) / r.height) * 100 + '%');
    });
  });

  // Titre découpé mot par mot
  document.querySelectorAll('[data-split]').forEach((el) => {
    const words = el.textContent.trim().split(/\s+/);
    el.setAttribute('aria-label', el.textContent.trim());
    el.innerHTML = words.map((w, i) => `<span class="split-word" aria-hidden="true"><span style="--i:${i}">${TM.esc(w)}</span></span>`).join(' ');
  });

  // En-tête au défilement + barre de progression
  const header = document.querySelector('[data-header]');
  const progress = document.querySelector('[data-scroll-progress]');
  let ticking = false;
  const onScroll = () => {
    const y = window.scrollY;
    if (header) {
      header.classList.toggle('border-outline-variant', y > 10);
      header.classList.toggle('shadow-lift', y > 10);
      const inner = header.querySelector('[data-header-inner]');
      if (inner) { inner.classList.toggle('h-16', y > 60); inner.classList.toggle('h-20', y <= 60); }
    }
    if (progress) {
      const h = document.documentElement.scrollHeight - innerHeight;
      progress.style.setProperty('--progress', h > 0 ? (y / h).toFixed(4) : 0);
    }
    ticking = false;
  };
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  onScroll();

  document.querySelectorAll('[data-back-top]').forEach((b) => b.addEventListener('click', () => scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' })));

  /* ------------------------------ Thème ------------------------------------ */
  const themeIcon = () => document.querySelectorAll('[data-theme-icon]').forEach((i) => {
    const light = document.documentElement.classList.contains('light');
    i.textContent = light ? 'light_mode' : 'dark_mode';
  });
  themeIcon();
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => btn.addEventListener('click', (e) => {
    const apply = () => {
      const light = document.documentElement.classList.toggle('light');
      try { localStorage.setItem('tm_theme', light ? 'light' : 'dark'); } catch (err) { /* ignore */ }
      themeIcon();
      document.querySelectorAll('[data-theme-icon]').forEach((i) => { i.style.transform = 'rotate(360deg)'; setTimeout(() => { i.style.transform = ''; }, 700); });
    };
    if (!document.startViewTransition || reduceMotion) return apply();
    const x = e.clientX || innerWidth - 40; const y = e.clientY || 40;
    const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.startViewTransition(apply).ready.then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { duration: 650, easing: 'cubic-bezier(.16,1,.3,1)', pseudoElement: '::view-transition-new(root)' },
      );
    });
  }));

  /* ---------------------------- Menu mobile -------------------------------- */
  const toggle = document.querySelector('[data-menu-toggle]');
  const menu = document.getElementById('mobile-menu');
  if (toggle && menu) {
    const panel = menu.querySelector('nav'); const backdrop = menu.querySelector('[data-menu-backdrop]');
    const links = [...panel.children];
    const set = (open) => {
      menu.classList.toggle('pointer-events-none', !open);
      menu.setAttribute('aria-hidden', String(!open));
      backdrop.classList.toggle('opacity-0', !open);
      panel.classList.toggle('translate-x-full', !open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.querySelector('span').textContent = open ? 'close' : 'menu';
      document.body.style.overflow = open ? 'hidden' : '';
      links.forEach((l, i) => {
        l.style.transition = 'opacity .5s, transform .5s cubic-bezier(.16,1,.3,1)';
        l.style.transitionDelay = open ? 120 + i * 45 + 'ms' : '0ms';
        l.style.opacity = open ? '1' : '0';
        l.style.transform = open ? 'none' : 'translateX(24px)';
      });
    };
    set(false);
    toggle.style.position = 'relative'; toggle.style.zIndex = '70';
    toggle.addEventListener('click', () => set(menu.getAttribute('aria-hidden') === 'true'));
    backdrop.addEventListener('click', () => set(false));
    addEventListener('keydown', (e) => { if (e.key === 'Escape') set(false); });
  }

  /* ------------------------------ Divers ----------------------------------- */
  document.querySelectorAll('[data-social]').forEach((a) => {
    const href = a.getAttribute('href');
    if (!href || !/^https?:\/\//.test(href)) a.remove();
  });

  const banner = document.getElementById('cookie-banner');
  if (banner) {
    let choice = null;
    try { choice = localStorage.getItem('tm_cookies'); } catch (e) { /* ignore */ }
    if (!choice) setTimeout(() => { banner.classList.remove('hidden'); banner.classList.add('flex'); }, 1200);
    banner.querySelectorAll('[data-cookie]').forEach((b) => b.addEventListener('click', () => {
      try { localStorage.setItem('tm_cookies', b.dataset.cookie); } catch (e) { /* ignore */ }
      banner.classList.add('hidden'); banner.classList.remove('flex');
    }));
  }

  const footerCats = document.getElementById('footer-categories');
  if (footerCats) {
    TM.site().then(({ categories }) => {
      footerCats.innerHTML = categories.map((c) =>
        `<li><a href="/vehicules?cat=${encodeURIComponent(c.id)}" class="hover:text-rouge-vif transition-colors">${TM.esc(TM.catName(c))}</a></li>`).join('');
    }).catch(() => {});
  }

  // Pastille « nouveaux messages » sur l'icône Mes commandes
  const dot = document.querySelector('[data-orders-dot]');
  const tokens = TM.getOrders();
  if (dot && tokens.length && !location.pathname.startsWith('/commande/')) {
    TM.api('/api/orders/lookup', { method: 'POST', body: JSON.stringify({ tokens }) })
      .then((list) => { if (list.some((o) => o.unread > 0)) dot.classList.remove('hidden'); }).catch(() => {});
  }

  // FAQ / accordéons animés
  document.querySelectorAll('details[data-accordion]').forEach((d) => {
    const summary = d.querySelector('summary'); const body = d.querySelector('[data-accordion-body]');
    summary.addEventListener('click', (e) => {
      if (reduceMotion) return;
      e.preventDefault();
      if (d.open) {
        body.animate([{ height: body.scrollHeight + 'px', opacity: 1 }, { height: '0px', opacity: 0 }], { duration: 300, easing: 'ease-out' }).onfinish = () => { d.open = false; };
      } else {
        d.open = true;
        body.animate([{ height: '0px', opacity: 0 }, { height: body.scrollHeight + 'px', opacity: 1 }], { duration: 400, easing: 'cubic-bezier(.16,1,.3,1)' });
      }
    });
  });

  document.addEventListener('DOMContentLoaded', () => TM.reveal());
  if (document.readyState !== 'loading') TM.reveal();
})();

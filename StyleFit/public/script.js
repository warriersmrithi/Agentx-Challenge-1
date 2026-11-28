/**
 * StyleFit — Premium Fashion E-Commerce with AR Try-On
 * Shared JavaScript (script.js)
 *
 * Data now comes from the StyleFit server (see README.md): the product catalogue, accounts,
 * sessions, orders and payments live server-side. The browser only keeps the cart contents,
 * the theme preference and a promo code in localStorage — never credentials or tokens.
 */

/* ==========================================================================
   API client
   ========================================================================== */
class StyleFitApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data || {};
  }
}

function readCookie(name) {
  const match = document.cookie.split('; ').find(c => c.startsWith(name + '='));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : '';
}

function csrfToken() {
  return readCookie('__Host-sf_csrf') || readCookie('sf_csrf');
}

async function sfApi(path, { method = 'GET', body, form } = {}) {
  const opts = { method, credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (method !== 'GET') opts.headers['X-CSRF-Token'] = csrfToken();
  if (form) opts.body = form;
  else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch('/api' + path, opts);
  } catch (e) {
    throw new StyleFitApiError('Cannot reach the StyleFit server. Check your connection (or start it with "npm start").', 0, { code: 'network' });
  }
  let data = null;
  try { data = await res.json(); } catch (e) { /* non-JSON response */ }
  if (!res.ok) {
    if (res.status === 401 && data && data.code === 'session_expired') StyleFit.user = null;
    throw new StyleFitApiError((data && data.error) || `Request failed (${res.status}).`, res.status, data || {});
  }
  return data;
}

const StyleFit = { user: null, config: null, catalogError: null };

/* ==========================================================================
   Product catalogue (loaded from /api/products)
   STYLEFIT_PRODUCTS keeps its original name and shape so ar-tryon.js and the
   page code continue to work; it is filled in place once the server responds.
   ========================================================================== */
const STYLEFIT_PRODUCTS = [];

const StyleFitCatalogReady = sfApi('/products')
  .then(d => { STYLEFIT_PRODUCTS.splice(0, STYLEFIT_PRODUCTS.length, ...d.products); return STYLEFIT_PRODUCTS; })
  .catch(err => { StyleFit.catalogError = err; console.warn('Catalogue unavailable:', err.message); return STYLEFIT_PRODUCTS; });
window.StyleFitCatalogReady = StyleFitCatalogReady;

const StyleFitConfigReady = sfApi('/config')
  .then(c => (StyleFit.config = c))
  .catch(() => (StyleFit.config = null));

/* Helper to find product by ID (falls back to the first product, as before, for the AR studio) */
function getProductById(id) {
  if (!id) return STYLEFIT_PRODUCTS[0];
  const found = STYLEFIT_PRODUCTS.find(p => p.id === id);
  return found || STYLEFIT_PRODUCTS[0];
}

function findProduct(id) {
  return STYLEFIT_PRODUCTS.find(p => p.id === id) || null;
}

function formatMoney(amount) {
  return '$' + Number(amount || 0).toFixed(2);
}

/* ==========================================================================
   User Session (server-side; the browser only caches the profile in memory)
   ========================================================================== */
try { localStorage.removeItem('stylefit_current_user'); } catch (e) { /* storage blocked */ } // legacy insecure session key

const StyleFitAuthReady = sfApi('/auth/me')
  .then(d => { StyleFit.user = d.user; StyleFit.sessionExpired = d.sessionExpired; return d.user; })
  .catch(() => null);
window.StyleFitAuthReady = StyleFitAuthReady;

function getCurrentUser() {
  return StyleFit.user;
}

async function logoutUser() {
  try {
    await sfApi('/auth/logout', { method: 'POST' });
  } catch (err) {
    showToast('Sign-out could not reach the server. Please try again.');
    return;
  }
  StyleFit.user = null;
  try { if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect(); } catch (e) { /* GIS not loaded */ }
  try { sessionStorage.removeItem('stylefit_checkout_key'); } catch (e) { /* ignore */ }
  updateHeaderUserUI();
  showToast('You have signed out.');
  setTimeout(() => { window.location.href = 'index.html'; }, 700);
}

function getInitials(name) {
  if (!name) return 'SF';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function updateHeaderUserUI() {
  const user = getCurrentUser();
  const headerActions = document.querySelector('.header-actions');
  if (!headerActions) return;

  const existingUserPill = headerActions.querySelector('.user-nav-pill');
  const signInBtn = headerActions.querySelector('.btn-sign-in');

  if (user && user.name) {
    const firstName = user.name.split(' ')[0];
    if (signInBtn) signInBtn.style.display = 'none';

    let pill = existingUserPill;
    if (!pill) {
      pill = document.createElement('a');
      pill.className = 'user-nav-pill';
      const avatar = document.createElement('span');
      avatar.className = 'user-avatar-circle';
      const greeting = document.createElement('span');
      greeting.className = 'user-greeting-name';
      pill.append(avatar, greeting);
      const cartBtn = headerActions.querySelector('.cart-icon-btn');
      if (cartBtn) headerActions.insertBefore(pill, cartBtn);
      else headerActions.appendChild(pill);
    }
    pill.href = user.role === 'merchant' ? 'owner-dashboard.html' : 'profile.html';
    pill.title = `Signed in as ${user.name} (${user.email || ''})`;
    pill.querySelector('.user-avatar-circle').textContent = getInitials(user.name);
    pill.querySelector('.user-greeting-name').textContent = user.role === 'merchant' ? 'Merchant console' : `Hi, ${firstName}`;
  } else {
    if (existingUserPill) existingUserPill.remove();
    if (signInBtn) signInBtn.style.display = 'inline-flex';
  }
}

/** Only allow redirects to our own pages (prevents open redirects via ?next=). */
function safeNextPage(fallback) {
  const next = new URLSearchParams(window.location.search).get('next') || '';
  return /^[a-z0-9-]+\.html(\?[\w=&%.-]*)?$/i.test(next) ? next : fallback;
}

/* ==========================================================================
   Form helpers: inline validation messages and busy states
   ========================================================================== */
function clearFieldErrors(form) {
  if (!form) return;
  form.querySelectorAll('.field-error').forEach(el => el.remove());
  form.querySelectorAll('[aria-invalid="true"]').forEach(el => {
    el.removeAttribute('aria-invalid');
    el.classList.remove('is-invalid');
  });
}

function showFieldErrors(form, fields) {
  if (!form || !fields) return;
  let first = null;
  Object.entries(fields).forEach(([name, message]) => {
    if (!message) return;
    const input = form.querySelector(`[name="${CSS.escape(name)}"]`);
    if (!input) return;
    input.setAttribute('aria-invalid', 'true');
    input.classList.add('is-invalid');
    const err = document.createElement('p');
    err.className = 'field-error';
    err.id = `${input.id || name}-error`;
    err.textContent = message;
    input.setAttribute('aria-describedby', err.id);
    const anchor = input.closest('.password-container') || input.closest('.input-with-prefix') || input;
    anchor.insertAdjacentElement('afterend', err);
    if (!first) first = input;
  });
  if (first) first.focus();
}

function setFormStatus(el, type, message) {
  if (!el) return;
  el.textContent = message || '';
  el.className = `form-status${message ? ' visible' : ''}${type ? ' form-status-' + type : ''}`;
}

function setBusy(button, busy, busyLabel) {
  if (!button) return;
  if (busy) {
    button.dataset.label = button.dataset.label || button.innerHTML;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = busyLabel || 'Please wait...';
  } else {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    if (button.dataset.label) button.innerHTML = button.dataset.label;
  }
}

/* ==========================================================================
   DOM Ready Dispatcher (every init checks for its own page elements first)
   ========================================================================== */
/** Pages opened by double-clicking the HTML file cannot reach the server (sign-in, catalogue, merchant console). */
function initServerCheck() {
  if (window.location.protocol !== 'file:') return;
  document.body.prepend(el('div', { class: 'file-protocol-banner', role: 'alert' }, [
    'This page was opened as a file, so the shop, sign-in and merchant console cannot work. In the StyleFit folder run ',
    el('code', {}, 'npm install'), ' and ', el('code', {}, 'npm start'), ', then open ', el('code', {}, 'http://localhost:3000'), '.'
  ]));
}

document.addEventListener('DOMContentLoaded', () => {
  initServerCheck();
  initTheme();
  initMobileNav();
  initPasswordToggles();
  initChipsAndSwatches();
  initSettingsToggles();
  initSignupForm();
  initLoginForm();
  initGoogleSignIn();
  initForgotPasswordForm();
  initNewsletterForms();
  initToastButtons();
  updateCartBadge();

  StyleFitAuthReady.then(() => {
    updateHeaderUserUI();
    initProfilePage();
    initCustomerOrdersPage();
  });
  StyleFitCatalogReady.then(() => {
    initCatalogPage();
    hydrateProductCards();
    initProductDetailPage();
    initAddToCartButtons();
  });
  Promise.all([StyleFitAuthReady, StyleFitCatalogReady, StyleFitConfigReady]).then(() => {
    initCart();
    initCheckoutPage();
    initCheckoutResultPage();
    initDemoPaymentPage();
  });
});

/* ==========================================================================
   Theme Persistence & Initialization
   ========================================================================== */
function initTheme() {
  let savedTheme = null;
  try { savedTheme = localStorage.getItem('stylefit-theme'); } catch (e) { /* storage blocked */ }
  if (savedTheme === 'dark') {
    document.body.classList.add('dark-theme');
  }
  document.querySelectorAll('[data-theme-toggle]').forEach(btn => {
    const sync = () => {
      const dark = document.body.classList.contains('dark-theme');
      btn.setAttribute('aria-pressed', String(dark));
      const label = btn.querySelector('[data-theme-label]');
      if (label) label.textContent = dark ? 'Light mode' : 'Dark mode';
    };
    sync();
    btn.addEventListener('click', () => {
      const dark = !document.body.classList.contains('dark-theme');
      document.body.classList.toggle('dark-theme', dark);
      try { localStorage.setItem('stylefit-theme', dark ? 'dark' : 'light'); } catch (e) { /* ignore */ }
      sync();
    });
  });
}

/* ==========================================================================
   Mobile Navigation
   ========================================================================== */
function initMobileNav() {
  const toggleBtn = document.querySelector('.nav-toggle-btn');
  const navMenu = document.querySelector('.nav-menu');

  if (toggleBtn && navMenu) {
    toggleBtn.addEventListener('click', () => {
      navMenu.classList.toggle('open');
      const isOpen = navMenu.classList.contains('open');
      toggleBtn.setAttribute('aria-expanded', isOpen);
    });

    document.addEventListener('click', (e) => {
      if (!toggleBtn.contains(e.target) && !navMenu.contains(e.target) && navMenu.classList.contains('open')) {
        navMenu.classList.remove('open');
        toggleBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }
}

/* ==========================================================================
   Password Show / Hide Toggle
   ========================================================================== */
const EYE_OPEN_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
const EYE_CLOSED_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>';

function initPasswordToggles() {
  document.querySelectorAll('.pw-toggle').forEach(toggle => {
    toggle.addEventListener('click', (e) => {
      e.preventDefault();
      const container = toggle.closest('.password-container');
      const input = container && container.querySelector('input');
      if (!input) return;
      const isPassword = input.type === 'password';
      input.type = isPassword ? 'text' : 'password';
      toggle.innerHTML = isPassword ? EYE_CLOSED_SVG : EYE_OPEN_SVG;
      toggle.setAttribute('aria-label', isPassword ? 'Hide password' : 'Show password');
    });
  });
}

/* ==========================================================================
   Category Chips & Size Swatches Selection
   ========================================================================== */
function initChipsAndSwatches() {
  const chipContainer = document.querySelector('.chip-container');
  if (chipContainer) {
    chipContainer.addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      chipContainer.querySelectorAll('.chip').forEach(c => { c.classList.remove('active'); c.setAttribute('aria-pressed', 'false'); });
      chip.classList.add('active');
      chip.setAttribute('aria-pressed', 'true');
      filterCatalogProducts(chip.getAttribute('data-filter') || chip.textContent.trim().toLowerCase());
    });
  }

  // Delegated so it also works for size buttons rendered from product data.
  const sizeGroup = document.querySelector('.size-btn-group');
  if (sizeGroup) {
    sizeGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('.size-btn');
      if (!btn || btn.classList.contains('disabled') || btn.disabled) return;
      sizeGroup.querySelectorAll('.size-btn').forEach(b => { b.classList.remove('active'); b.setAttribute('aria-pressed', 'false'); });
      btn.classList.add('active');
      btn.setAttribute('aria-pressed', 'true');
      const selectedSizeDisplay = document.getElementById('selected-size-label');
      if (selectedSizeDisplay) selectedSizeDisplay.textContent = btn.textContent.trim();
    });
  }
}

function filterCatalogProducts(filter) {
  const sections = document.querySelectorAll('.catalog-section');
  const cards = document.querySelectorAll('.product-card[data-category]');
  if (!cards.length) return;
  const normalized = filter.toLowerCase().trim();

  if (normalized === 'all' || normalized === '') {
    cards.forEach(card => card.style.display = 'flex');
    sections.forEach(sec => sec.style.display = 'block');
    return;
  }

  cards.forEach(card => {
    const cat = (card.getAttribute('data-category') || '').toLowerCase();
    card.style.display = (cat.includes(normalized) || normalized.includes(cat)) ? 'flex' : 'none';
  });

  sections.forEach(sec => {
    const secCat = (sec.getAttribute('data-section-category') || '').toLowerCase();
    sec.style.display = (secCat.includes(normalized) || normalized.includes(secCat)) ? 'block' : 'none';
  });
}

/* ==========================================================================
   Product cards (shop catalogue + home page)
   ========================================================================== */
const CATEGORY_FILTERS = {
  'Dresses': { key: 'dresses', label: 'Dresses' },
  'Tops': { key: 'tops', label: 'Tops & Knits' },
  'Pants & Jeans': { key: 'pants', label: 'Pants & Jeans' },
  'Skirts': { key: 'skirts', label: 'Skirts' },
  'Outerwear': { key: 'outerwear', label: 'Outerwear' }
};

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (v == null || v === false) return;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'style') node.style.cssText = v;
    else node.setAttribute(k, v === true ? '' : v);
  });
  (Array.isArray(children) ? children : [children]).forEach(c => {
    if (c == null) return;
    node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  });
  return node;
}

function stockBadge(product, { long = false } = {}) {
  if (product.stock <= 0) return el('span', { class: 'stock-badge stock-out' }, [el('span', { class: 'dot' }), long ? ' Out of Stock' : ' Sold out']);
  if (product.stock <= 5) return el('span', { class: 'stock-badge stock-low' }, [el('span', { class: 'dot' }), long ? ` Low Stock: Only ${product.stock} items remaining!` : ` Only ${product.stock} left!`]);
  return el('span', { class: 'stock-badge stock-in' }, [el('span', { class: 'dot' }), long ? ` In Stock (${product.stock} items available)` : ` ${product.stock} in stock`]);
}

function priceNode(product, cls = 'product-price') {
  const node = el('span', { class: cls }, formatMoney(product.price));
  if (product.originalPrice) node.append(' ', el('span', { class: 'original' }, formatMoney(product.originalPrice)));
  return node;
}

function createProductCard(product) {
  const detailHref = `product.html?id=${encodeURIComponent(product.id)}`;
  const arHref = `ar.html?id=${encodeURIComponent(product.id)}`;
  const filter = CATEGORY_FILTERS[product.category];
  return el('article', { class: 'product-card', 'data-category': filter ? filter.key : product.category.toLowerCase(), 'data-product-id': product.id }, [
    el('div', { class: 'product-media' }, [
      el('span', { class: 'product-ar-badge' }, ['AR Ready']),
      el('img', { src: product.image, alt: product.name, loading: 'lazy' }),
      el('div', { class: 'product-quick-actions' }, [
        el('a', { href: arHref, class: 'btn btn-secondary btn-sm btn-full' }, 'Try In AR'),
        el('a', { href: detailHref, class: 'btn btn-dark btn-sm' }, 'Details')
      ])
    ]),
    el('div', { class: 'product-info' }, [
      el('div', { style: 'display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.35rem; gap: 0.5rem;' }, [
        el('span', { class: 'product-category' }, product.category),
        stockBadge(product)
      ]),
      el('h3', { class: 'product-title' }, el('a', { href: detailHref }, product.name)),
      el('p', { class: 'product-subtitle' }, product.subtitle || ''),
      el('div', { class: 'product-meta-row' }, [
        priceNode(product),
        el('a', { href: detailHref, class: 'btn btn-outline btn-sm' }, 'Details & Fit')
      ])
    ])
  ]);
}

/** Shop page (dashboard.html): builds every section from the live catalogue. */
function initCatalogPage() {
  const root = document.getElementById('catalog-root');
  if (!root) return;
  root.textContent = '';
  const chips = document.getElementById('catalog-chips');

  if (StyleFit.catalogError || !STYLEFIT_PRODUCTS.length) {
    root.appendChild(el('div', { class: 'container' }, el('div', { class: 'empty-state-card' }, [
      el('h2', {}, StyleFit.catalogError ? 'Catalogue unavailable' : 'No products yet'),
      el('p', {}, StyleFit.catalogError ? StyleFit.catalogError.message : 'New garments will appear here as soon as they are published.')
    ])));
    if (chips) chips.textContent = '';
    return;
  }

  if (chips) {
    chips.textContent = '';
    chips.appendChild(el('button', { class: 'chip active', 'data-filter': 'all', 'aria-pressed': 'true', type: 'button' }, `All Garments (${STYLEFIT_PRODUCTS.length})`));
  }
  let n = 0;
  Object.entries(CATEGORY_FILTERS).forEach(([category, filter]) => {
    const items = STYLEFIT_PRODUCTS.filter(p => p.category === category);
    if (!items.length) return;
    n += 1;
    if (chips) chips.appendChild(el('button', { class: 'chip', 'data-filter': filter.key, 'aria-pressed': 'false', type: 'button' }, `${filter.label} (${items.length})`));
    root.appendChild(el('section', { class: 'container catalog-section', 'data-section-category': filter.key, style: 'margin-bottom: 4rem;' }, [
      el('div', { style: 'border-bottom: 2px solid var(--card-border); padding-bottom: 0.75rem; margin-bottom: 2rem; display: flex; justify-content: space-between; align-items: baseline; gap: 1rem;' }, [
        el('h2', { style: 'font-family: var(--font-serif); font-size: 1.8rem;' }, `${n}. ${category}`),
        el('span', { style: 'color: var(--text-muted); font-size: 0.9rem;' }, `${items.length} Silhouette${items.length === 1 ? '' : 's'} Available`)
      ]),
      el('div', { class: 'product-grid' }, items.map(createProductCard))
    ]));
  });
}

/** Home page: keeps its curated cards but refreshes price/stock/name and hides removed products. */
function hydrateProductCards() {
  if (StyleFit.catalogError) return;
  document.querySelectorAll('.product-card:not([data-product-id])').forEach(card => {
    const link = card.querySelector('a[href*="product.html?id="]');
    if (!link) return;
    const id = new URL(link.getAttribute('href'), window.location.href).searchParams.get('id');
    const product = findProduct(id);
    if (!product) { card.remove(); return; }
    card.setAttribute('data-product-id', product.id);
    const title = card.querySelector('.product-title a');
    if (title) title.textContent = product.name;
    const subtitle = card.querySelector('.product-subtitle');
    if (subtitle) subtitle.textContent = product.subtitle || '';
    const img = card.querySelector('.product-media img');
    if (img) { img.src = product.image; img.alt = product.name; }
    const price = card.querySelector('.product-price');
    if (price) price.replaceWith(priceNode(product));
    const badge = card.querySelector('.stock-badge');
    if (badge) badge.replaceWith(stockBadge(product));
  });
}

/* ==========================================================================
   Dynamic Product Detail Page (product.html)
   ========================================================================== */
function initProductDetailPage() {
  const detailContainer = document.querySelector('.product-detail-grid');
  if (!detailContainer) return;

  const productId = new URLSearchParams(window.location.search).get('id');
  const product = productId ? findProduct(productId) : STYLEFIT_PRODUCTS[0];
  if (!product) {
    detailContainer.textContent = '';
    detailContainer.appendChild(el('div', { class: 'empty-state-card', style: 'grid-column: 1 / -1;' }, [
      el('h1', { style: 'font-family: var(--font-serif);' }, StyleFit.catalogError ? 'Catalogue unavailable' : 'Product not found'),
      el('p', {}, StyleFit.catalogError ? StyleFit.catalogError.message : 'This garment is no longer available.'),
      el('a', { href: 'dashboard.html', class: 'btn btn-primary' }, 'Browse the catalogue')
    ]));
    return;
  }

  document.title = `${product.name} — StyleFit`;
  const setText = (id, text) => { const n = document.getElementById(id); if (n) n.textContent = text; };
  setText('breadcrumb-product-name', product.name);
  setText('breadcrumb-category', product.category);
  setText('product-title-heading', product.name);
  setText('product-description-text', product.description);
  setText('product-fabric-text', product.fabric || '');

  const priceEl = document.getElementById('product-price-val');
  if (priceEl) {
    priceEl.textContent = formatMoney(product.price);
    if (product.originalPrice) {
      priceEl.append(' ', el('span', { class: 'original', style: 'font-size: 1.1rem; text-decoration: line-through; color: var(--text-muted); font-weight: 400; margin-left: 0.5rem;' }, formatMoney(product.originalPrice)));
    }
  }

  // Sizes from product data
  const sizeGroup = document.querySelector('.size-btn-group');
  const sizes = product.sizes && product.sizes.length ? product.sizes : ['M'];
  const preferred = sizes.includes(product.recommendedSize) ? product.recommendedSize : sizes[Math.floor((sizes.length - 1) / 2)];
  if (sizeGroup) {
    sizeGroup.textContent = '';
    sizes.forEach(s => sizeGroup.appendChild(el('button', { type: 'button', class: `size-btn${s === preferred ? ' active' : ''}`, 'aria-pressed': String(s === preferred) }, s)));
  }
  setText('selected-size-label', preferred);

  // Colours set by the merchant (informational; there is one stock count per product).
  const sizeWrap = document.querySelector('.size-selector-wrap');
  const oldColors = document.getElementById('product-colors');
  if (oldColors) oldColors.remove();
  if (sizeWrap && product.colors && product.colors.length) {
    sizeWrap.insertAdjacentElement('beforebegin', el('p', { id: 'product-colors', class: 'product-colors-line', style: 'font-size: 0.95rem; margin: 0.25rem 0 1rem;' },
      [product.colors.length > 1 ? 'Available colours: ' : 'Colour: ', el('strong', {}, product.colors.join(', '))]));
  }

  const stockContainer = document.getElementById('product-stock-container');
  const addToCartBtn = document.getElementById('btn-add-to-cart');
  if (stockContainer) {
    stockContainer.textContent = '';
    stockContainer.appendChild(stockBadge(product, { long: true }));
  }

  const mainImg = document.getElementById('product-main-img');
  if (mainImg) { mainImg.src = product.image; mainImg.alt = product.name; }

  const thumbStrip = document.querySelector('.product-thumb-strip');
  if (thumbStrip && product.gallery && product.gallery.length) {
    thumbStrip.textContent = '';
    product.gallery.forEach((gSrc, idx) => {
      const thumb = el('button', { type: 'button', class: `thumb-item ${idx === 0 ? 'active' : ''}`, 'aria-label': `View image ${idx + 1}` },
        el('img', { src: gSrc, alt: `${product.name} angle ${idx + 1}` }));
      thumb.addEventListener('click', () => {
        thumbStrip.querySelectorAll('.thumb-item').forEach(t => t.classList.remove('active'));
        thumb.classList.add('active');
        if (mainImg) mainImg.src = gSrc;
      });
      thumbStrip.appendChild(thumb);
    });
  }

  const arBtn = document.getElementById('btn-try-ar');
  if (arBtn) arBtn.href = `ar.html?id=${encodeURIComponent(product.id)}`;

  if (addToCartBtn) {
    if (product.stock <= 0) {
      addToCartBtn.disabled = true;
      addToCartBtn.classList.remove('btn-primary');
      addToCartBtn.classList.add('btn-secondary');
      addToCartBtn.textContent = 'Out of Stock';
      if (sizeGroup) sizeGroup.querySelectorAll('.size-btn').forEach(b => b.classList.add('disabled'));
      return;
    }
    addToCartBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const activeSize = (document.querySelector('.size-btn.active') || {}).textContent || preferred;
      addToCart(product.id, activeSize.trim(), 1);
    });
  }
}

/* ==========================================================================
   Cart storage (localStorage holds only {productId, size, qty}; prices are
   always re-read from the server)
   ========================================================================== */
const CART_KEY = 'stylefit_cart';
const PROMO_KEY = 'stylefit_promo';

function getCart() {
  try {
    const raw = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter(i => i && typeof i.productId === 'string' && typeof i.size === 'string' && Number.isInteger(i.qty) && i.qty > 0)
      .map(i => ({ productId: i.productId, size: i.size, qty: Math.min(i.qty, 20) }));
  } catch (e) { return []; }
}

function saveCart(items) {
  try { localStorage.setItem(CART_KEY, JSON.stringify(items)); } catch (e) { /* ignore */ }
  updateCartBadge();
}

function updateCartBadge() {
  const count = getCart().reduce((n, i) => n + i.qty, 0);
  document.querySelectorAll('.cart-badge').forEach(b => {
    b.textContent = count;
    b.style.display = count ? 'flex' : 'none';
  });
}

function addToCart(productId, size, qty = 1) {
  const product = findProduct(productId);
  if (!product) { showToast('This item is no longer available.'); return false; }
  if (product.sizes && product.sizes.length && !product.sizes.includes(size)) { showToast(`Size ${size} is not available.`); return false; }
  const cart = getCart();
  const inCartForProduct = cart.filter(i => i.productId === productId).reduce((n, i) => n + i.qty, 0);
  if (inCartForProduct + qty > product.stock) {
    showToast(product.stock <= 0 ? `${product.name} is out of stock.` : `Only ${product.stock} of ${product.name} available (you have ${inCartForProduct} in your cart).`);
    return false;
  }
  const line = cart.find(i => i.productId === productId && i.size === size);
  if (line) line.qty += qty; else cart.push({ productId, size, qty });
  saveCart(cart);
  showToast(`Added to Cart: ${product.name} (Size ${size})`);
  return true;
}

/** Buttons such as the fitting room's "Add Size M to Cart" (data-add-to-cart="<id>" data-size="M"). */
function initAddToCartButtons() {
  document.querySelectorAll('[data-add-to-cart]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      if (addToCart(btn.getAttribute('data-add-to-cart'), btn.getAttribute('data-size') || 'M', 1) && btn.hasAttribute('data-go-to-cart')) {
        setTimeout(() => { window.location.href = 'cart.html'; }, 700);
      }
    });
  });
}

function getPromo() {
  try { return localStorage.getItem(PROMO_KEY) || ''; } catch (e) { return ''; }
}

function setPromo(code) {
  try { if (code) localStorage.setItem(PROMO_KEY, code); else localStorage.removeItem(PROMO_KEY); } catch (e) { /* ignore */ }
}

async function quoteCart(items, promoCode) {
  try {
    return await sfApi('/checkout/quote', { method: 'POST', body: { items, promoCode: promoCode || null } });
  } catch (err) {
    if (err.data && err.data.fields && err.data.fields.promoCode && promoCode) {
      // Invalid stored promo code: quote again without it and surface the error.
      const q = await sfApi('/checkout/quote', { method: 'POST', body: { items, promoCode: null } });
      q.promoError = err.data.fields.promoCode;
      return q;
    }
    throw err;
  }
}

function renderSummary(totals, { prefix = 'summary' } = {}) {
  const set = (id, text) => { const n = document.getElementById(`${prefix}-${id}`); if (n) n.textContent = text; };
  set('subtotal', formatMoney(totals.subtotal));
  set('tax', formatMoney(totals.tax));
  set('shipping', totals.shipping === 0 ? 'FREE' : formatMoney(totals.shipping));
  set('total', formatMoney(totals.total));
  set('discount', `−${formatMoney(totals.discount)}`);
  const discountRow = document.getElementById(`${prefix}-discount-row`);
  if (discountRow) discountRow.hidden = !totals.discount;
}

/* ==========================================================================
   Cart page (cart.html)
   ========================================================================== */
function initCart() {
  const cartContainer = document.querySelector('.cart-items-container');
  if (!cartContainer) return;
  const summaryCard = document.querySelector('.order-summary-card');
  const emptyCartState = document.querySelector('.empty-cart-state');
  const status = document.getElementById('cart-status');
  const checkoutBtn = document.getElementById('btn-proceed-checkout');
  const promoInput = document.getElementById('cart-promo-code');
  const promoBtn = document.getElementById('btn-apply-promo');
  const promoStatus = document.getElementById('cart-promo-status');
  let lastQuote = null;

  if (promoInput) promoInput.value = getPromo();

  function showEmpty() {
    cartContainer.style.display = 'none';
    if (summaryCard) summaryCard.style.display = 'none';
    if (emptyCartState) emptyCartState.classList.add('visible');
  }

  async function refresh() {
    const cart = getCart();
    if (!cart.length) { showEmpty(); return; }
    setFormStatus(status, 'info', 'Checking current prices and stock...');
    try {
      lastQuote = await quoteCart(cart, getPromo());
    } catch (err) {
      setFormStatus(status, 'error', err.message);
      if (checkoutBtn) checkoutBtn.classList.add('is-disabled');
      return;
    }
    if (lastQuote.promoError) { setPromo(''); setFormStatus(promoStatus, 'error', lastQuote.promoError); }
    renderLines(cart, lastQuote);
    renderSummary(lastQuote.totals);
    const blocking = lastQuote.problems.length > 0;
    setFormStatus(status, blocking ? 'error' : '', blocking ? 'Some items need your attention before checkout.' : '');
    if (checkoutBtn) {
      checkoutBtn.classList.toggle('is-disabled', blocking);
      checkoutBtn.setAttribute('aria-disabled', String(blocking));
    }
  }

  function renderLines(cart, quote) {
    cartContainer.textContent = '';
    cart.forEach(item => {
      const line = quote.lines.find(l => l.productId === item.productId && l.size === item.size);
      const problem = quote.problems.find(p => p.productId === item.productId && (p.size === item.size || p.code === 'stock'));
      const product = findProduct(item.productId);
      const name = line ? line.name : (product ? product.name : item.productId);
      const article = el('article', { class: 'cart-item', 'data-product-id': item.productId, 'data-size': item.size }, [
        el('div', { class: 'cart-item-thumb' }, line || product ? el('img', { src: (line || product).image, alt: name }) : null),
        el('div', { class: 'cart-item-details' }, [
          el('h3', {}, el('a', { href: `product.html?id=${encodeURIComponent(item.productId)}` }, name)),
          el('p', {}, ['Size: ', el('strong', {}, item.size), line ? ` \u00a0|\u00a0 ${formatMoney(line.unitPrice)} each` : '']),
          el('div', { class: 'stepper' }, [
            el('button', { type: 'button', class: 'stepper-btn minus', 'aria-label': `Decrease quantity of ${name}`, disabled: item.qty <= 1 }, '\u2212'),
            el('span', { class: 'stepper-value', 'aria-live': 'polite' }, String(item.qty)),
            el('button', { type: 'button', class: 'stepper-btn plus', 'aria-label': `Increase quantity of ${name}`, disabled: !line || item.qty >= Math.min(20, line.stock) }, '+')
          ]),
          problem ? el('p', { class: 'field-error', role: 'alert' }, problem.message) : null
        ]),
        el('div', { class: 'cart-item-actions' }, [
          el('span', { class: 'cart-item-price', style: 'font-size: 1.3rem; font-weight: 700; color: var(--text-dark);' }, line ? formatMoney(line.lineTotal) : '—'),
          el('button', { type: 'button', class: 'btn-remove-item', title: 'Remove this item from your bag' }, 'Remove')
        ])
      ]);
      cartContainer.appendChild(article);
    });
  }

  cartContainer.addEventListener('click', (e) => {
    const itemEl = e.target.closest('.cart-item');
    if (!itemEl) return;
    const id = itemEl.getAttribute('data-product-id');
    const size = itemEl.getAttribute('data-size');
    const cart = getCart();
    const item = cart.find(i => i.productId === id && i.size === size);
    if (!item) return;

    const stepperBtn = e.target.closest('.stepper-btn');
    if (stepperBtn && !stepperBtn.disabled) {
      item.qty += stepperBtn.classList.contains('plus') ? 1 : -1;
      if (item.qty < 1) item.qty = 1;
      saveCart(cart);
      refresh();
      return;
    }
    if (e.target.closest('.btn-remove-item')) {
      saveCart(cart.filter(i => i !== item));
      showToast('Item removed from cart');
      refresh();
    }
  });

  if (promoBtn && promoInput) {
    promoBtn.addEventListener('click', async () => {
      const code = promoInput.value.trim().toUpperCase();
      setFormStatus(promoStatus, '', '');
      if (!code) { setPromo(''); refresh(); return; }
      setBusy(promoBtn, true, 'Checking...');
      try {
        await sfApi('/checkout/quote', { method: 'POST', body: { items: getCart(), promoCode: code } });
        setPromo(code);
        setFormStatus(promoStatus, 'success', `Promo code ${code} applied.`);
        await refresh();
      } catch (err) {
        setFormStatus(promoStatus, 'error', (err.data.fields && err.data.fields.promoCode) || err.message);
      } finally {
        setBusy(promoBtn, false);
      }
    });
  }

  if (checkoutBtn) {
    checkoutBtn.addEventListener('click', (e) => {
      if (checkoutBtn.classList.contains('is-disabled')) {
        e.preventDefault();
        showToast('Please resolve the highlighted cart items first.');
      }
    });
  }

  refresh();
}

/* ==========================================================================
   Checkout Page (checkout.html)
   ========================================================================== */
function checkoutKeyFor(cart, promo) {
  const hash = JSON.stringify([cart, promo || '']);
  try {
    const saved = JSON.parse(sessionStorage.getItem('stylefit_checkout_key') || 'null');
    if (saved && saved.hash === hash) return saved.key;
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const key = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    sessionStorage.setItem('stylefit_checkout_key', JSON.stringify({ hash, key }));
    return key;
  } catch (e) {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  }
}

function initCheckoutPage() {
  const form = document.getElementById('checkout-form');
  if (!form) return;
  const status = document.getElementById('checkout-status');
  const placeBtn = document.getElementById('btn-place-order');
  const itemsBox = document.getElementById('checkout-items');
  const gate = document.getElementById('checkout-signin-gate');
  const providerNote = document.getElementById('checkout-provider-note');
  const user = getCurrentUser();
  const params = new URLSearchParams(window.location.search);

  // Returning from the payment provider's cancel link: release the reservation.
  const cancelledId = params.get('cancelled');
  if (cancelledId && user) {
    sfApi(`/checkout/${encodeURIComponent(cancelledId)}/cancel`, { method: 'POST' })
      .then(r => setFormStatus(status, r.status === 'cancelled' ? 'info' : 'error', r.status === 'cancelled'
        ? 'Payment was cancelled. You have not been charged and your items are still in your cart.'
        : `This checkout is already ${r.status}.`))
      .catch(err => setFormStatus(status, 'error', err.message));
    try { sessionStorage.removeItem('stylefit_checkout_key'); } catch (e) { /* ignore */ }
  }

  const config = StyleFit.config;
  if (providerNote && config) {
    providerNote.textContent = '';
    if (config.paymentProvider === 'stripe') {
      providerNote.append(
        el('span', { class: `badge ${config.paymentMode === 'live' ? 'badge-success' : 'badge-warning'}` }, config.paymentMode === 'live' ? 'Secure payment' : 'Stripe TEST mode'),
        el('p', {}, 'After you place your order you will be redirected to Stripe\'s secure hosted checkout to pay. StyleFit never sees or stores your card details.'),
        config.paymentMode === 'test' ? el('p', { class: 'text-muted-sm' }, 'Test mode: no real money is charged. Use Stripe test cards such as 4242 4242 4242 4242.') : null
      );
    } else {
      providerNote.append(
        el('span', { class: 'badge badge-warning' }, 'Demo mode — no real payments'),
        el('p', {}, 'No payment provider is configured on this server. Placing an order opens a clearly labelled payment simulator: no card details are collected and no money is moved.')
      );
    }
  }

  if (!user || user.role !== 'customer') {
    if (gate) {
      gate.hidden = false;
      const msg = gate.querySelector('[data-gate-message]');
      if (msg && user && user.role === 'merchant') msg.textContent = 'You are signed in as a merchant. Sign out and use a customer account to place orders.';
    }
    if (placeBtn) placeBtn.disabled = true;
  } else {
    const [first, ...rest] = (user.name || '').split(/\s+/);
    const fill = (id, v) => { const n = document.getElementById(id); if (n && !n.value) n.value = v || ''; };
    fill('ship-first-name', first);
    fill('ship-last-name', rest.join(' '));
    fill('ship-email', user.email);
  }

  let quote = null;
  async function refresh() {
    const cart = getCart();
    if (!cart.length) {
      if (itemsBox) itemsBox.textContent = 'Your cart is empty.';
      if (placeBtn) placeBtn.disabled = true;
      renderSummary({ subtotal: 0, discount: 0, shipping: 0, tax: 0, total: 0 }, { prefix: 'checkout' });
      return;
    }
    try {
      quote = await quoteCart(cart, getPromo());
    } catch (err) {
      setFormStatus(status, 'error', err.message);
      if (placeBtn) placeBtn.disabled = true;
      return;
    }
    if (itemsBox) {
      itemsBox.textContent = '';
      quote.lines.forEach(l => itemsBox.appendChild(el('div', { class: 'checkout-line' }, [
        el('div', { class: 'checkout-line-thumb' }, el('img', { src: l.image, alt: l.name })),
        el('div', { style: 'flex-grow: 1;' }, [
          el('h4', { style: 'font-size: 0.95rem; font-weight: 600;' }, l.name),
          el('p', { style: 'font-size: 0.82rem; color: var(--text-muted);' }, `Size: ${l.size} \u2022 Qty: ${l.qty}`),
          el('strong', { style: 'font-size: 0.95rem;' }, formatMoney(l.lineTotal))
        ])
      ])));
      quote.problems.forEach(p => itemsBox.appendChild(el('p', { class: 'field-error' }, p.message)));
    }
    renderSummary(quote.totals, { prefix: 'checkout' });
    const label = document.getElementById('place-order-amount');
    if (label) label.textContent = formatMoney(quote.totals.total);
    if (placeBtn && user && user.role === 'customer') placeBtn.disabled = quote.problems.length > 0;
    if (quote.problems.length) setFormStatus(status, 'error', 'Some items changed. Please review your cart before paying.');
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    setFormStatus(status, '', '');
    if (!form.checkValidity()) { form.reportValidity(); return; }
    const cart = getCart();
    if (!cart.length) { setFormStatus(status, 'error', 'Your cart is empty.'); return; }
    const fd = new FormData(form);
    const shipping = Object.fromEntries(['firstName', 'lastName', 'email', 'phone', 'address', 'city', 'state', 'zip'].map(k => [k, String(fd.get(k) || '').trim()]));
    setBusy(placeBtn, true, 'Reserving your items...');
    try {
      const res = await sfApi('/checkout', { method: 'POST', body: { items: cart, shipping, promoCode: getPromo() || null, idempotencyKey: checkoutKeyFor(cart, getPromo()) } });
      setBusy(placeBtn, true, 'Redirecting to payment...');
      window.location.href = res.redirectUrl;
    } catch (err) {
      setBusy(placeBtn, false);
      if (err.status === 401) { setFormStatus(status, 'error', err.message); if (gate) gate.hidden = false; return; }
      if (err.data && err.data.fields) showFieldErrors(form, err.data.fields);
      setFormStatus(status, 'error', err.message);
      if (err.status === 409) { try { sessionStorage.removeItem('stylefit_checkout_key'); } catch (x) { /* ignore */ } refresh(); }
    }
  });

  refresh();
}

/* ==========================================================================
   Checkout result (checkout-success.html): only reports what the server confirmed
   ========================================================================== */
function initCheckoutResultPage() {
  const box = document.getElementById('checkout-result');
  if (!box) return;
  const id = new URLSearchParams(window.location.search).get('checkout');
  const title = document.getElementById('checkout-result-title');
  const message = document.getElementById('checkout-result-message');
  const list = document.getElementById('checkout-result-orders');
  if (!id || !getCurrentUser()) {
    title.textContent = 'Order not found';
    message.textContent = getCurrentUser() ? 'Missing checkout reference.' : 'Please sign in to view your order.';
    return;
  }
  let attempts = 0;
  async function poll() {
    attempts += 1;
    let data;
    try {
      data = await sfApi(`/checkout/${encodeURIComponent(id)}`);
    } catch (err) {
      title.textContent = 'We could not load your order';
      message.textContent = err.message;
      return;
    }
    const co = data.checkout;
    box.setAttribute('data-status', co.status);
    if (co.status === 'paid') {
      title.textContent = 'Payment confirmed — thank you!';
      message.textContent = co.mode === 'demo'
        ? 'DEMO: this payment was simulated. No money was charged.'
        : `Your payment of ${formatMoney(co.total)} was confirmed by the payment provider.`;
      saveCart([]);
      setPromo('');
      try { sessionStorage.removeItem('stylefit_checkout_key'); } catch (e) { /* ignore */ }
    } else if (co.status === 'open') {
      title.textContent = 'Waiting for payment confirmation...';
      message.textContent = 'We have not received confirmation from the payment provider yet. This page updates automatically.';
      if (attempts < 30) setTimeout(poll, 2000);
      else message.textContent = 'Confirmation is taking longer than usual. Check your Orders page in a few minutes; you will not be charged twice.';
    } else {
      title.textContent = co.status === 'failed' ? 'Payment failed' : co.status === 'expired' ? 'Checkout expired' : 'Checkout cancelled';
      message.textContent = 'No payment was taken. Your items were released and remain in your cart.';
    }
    list.textContent = '';
    data.orders.forEach(o => list.appendChild(el('li', {}, [el('strong', {}, o.id), ` — ${o.items.map(i => `${i.qty} × ${i.name} (${i.size})`).join(', ')} — ${formatMoney(o.total)}`])));
  }
  poll();
}

/* ==========================================================================
   Demo payment simulator (pay-demo.html) — only works when the server runs in demo mode
   ========================================================================== */
function initDemoPaymentPage() {
  const root = document.getElementById('demo-pay');
  if (!root) return;
  const id = new URLSearchParams(window.location.search).get('checkout');
  const status = document.getElementById('demo-pay-status');
  const summary = document.getElementById('demo-pay-summary');
  const buttons = root.querySelectorAll('[data-demo-outcome]');
  if (!StyleFit.config || StyleFit.config.paymentProvider !== 'demo') {
    setFormStatus(status, 'error', 'The demo payment simulator is disabled because a real payment provider is configured.');
    buttons.forEach(b => { b.disabled = true; });
    return;
  }
  if (!getCurrentUser()) { setFormStatus(status, 'error', 'Please sign in first.'); buttons.forEach(b => { b.disabled = true; }); return; }

  sfApi(`/checkout/${encodeURIComponent(id || '')}`).then(data => {
    summary.textContent = '';
    summary.append(el('p', {}, ['Amount: ', el('strong', {}, formatMoney(data.checkout.total)), ` (${data.checkout.currency.toUpperCase()})`]));
    data.orders.forEach(o => summary.append(el('p', { class: 'text-muted-sm' }, `${o.id}: ${o.items.map(i => `${i.qty} × ${i.name}`).join(', ')}`)));
    if (data.checkout.status !== 'open') {
      setFormStatus(status, 'info', `This checkout is already ${data.checkout.status}.`);
      buttons.forEach(b => { if (b.getAttribute('data-demo-outcome') !== 'back') b.disabled = true; });
    }
  }).catch(err => { setFormStatus(status, 'error', err.message); buttons.forEach(b => { b.disabled = true; }); });

  buttons.forEach(btn => btn.addEventListener('click', async () => {
    const outcome = btn.getAttribute('data-demo-outcome');
    buttons.forEach(b => { b.disabled = true; });
    try {
      if (outcome === 'cancel') {
        await sfApi(`/checkout/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
        window.location.href = 'cart.html';
        return;
      }
      await sfApi(`/payments/demo/${encodeURIComponent(id)}`, { method: 'POST', body: { outcome } });
      window.location.href = `checkout-success.html?checkout=${encodeURIComponent(id)}`;
    } catch (err) {
      setFormStatus(status, 'error', err.message);
      buttons.forEach(b => { b.disabled = false; });
    }
  }));
}

/* ==========================================================================
   Customer orders page (orders.html)
   ========================================================================== */
const ORDER_STATUS_LABEL = { pending: 'Awaiting payment', confirmed: 'Order confirmed', processing: 'Processing', shipped: 'In transit', delivered: 'Delivered', cancelled: 'Cancelled' };
const ORDER_STATUS_BADGE = { pending: 'badge-warning', confirmed: 'badge-info', processing: 'badge-info', shipped: 'badge-warning', delivered: 'badge-success', cancelled: 'badge-pink' };
const PAYMENT_STATUS_LABEL = { pending: 'Payment pending', paid: 'Paid', failed: 'Not paid', refund_pending: 'Refund pending', refunded: 'Refunded' };

function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d) ? '—' : d.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });
}

function initCustomerOrdersPage() {
  const root = document.getElementById('customer-orders');
  if (!root) return;
  const user = getCurrentUser();
  if (!user || user.role !== 'customer') {
    root.textContent = '';
    root.appendChild(el('div', { class: 'empty-state-card' }, [
      el('h2', {}, 'Sign in to see your orders'),
      el('p', {}, user ? 'Order history is available for customer accounts.' : 'Your orders and their live status appear here once you are signed in.'),
      user ? null : el('a', { href: 'login.html?next=orders.html', class: 'btn btn-primary' }, 'Sign In')
    ]));
    return;
  }
  sfApi('/orders').then(({ orders }) => {
    root.textContent = '';
    if (!orders.length) {
      root.appendChild(el('div', { class: 'empty-state-card' }, [
        el('h2', {}, 'No orders yet'),
        el('p', {}, 'When you place an order it will appear here with its payment and delivery status.'),
        el('a', { href: 'dashboard.html', class: 'btn btn-primary' }, 'Start Shopping')
      ]));
      return;
    }
    const active = orders.find(o => ['confirmed', 'processing', 'shipped'].includes(o.status));
    if (active) root.appendChild(renderOrderTracker(active));
    root.appendChild(el('h2', { style: 'font-family: var(--font-serif); font-size: 1.8rem; margin-bottom: 1.5rem;' }, 'Order History'));
    const list = el('div', { style: 'display: flex; flex-direction: column; gap: 1.5rem; margin-bottom: 4rem;' });
    orders.forEach(o => list.appendChild(renderCustomerOrderCard(o)));
    root.appendChild(list);
  }).catch(err => {
    root.textContent = '';
    root.appendChild(el('div', { class: 'empty-state-card' }, [el('h2', {}, 'Orders unavailable'), el('p', {}, err.message)]));
  });
}

function renderOrderTracker(order) {
  const steps = [['confirmed', 'Order Confirmed'], ['processing', 'Fitted & Prepared'], ['shipped', 'In Transit'], ['delivered', 'Delivered']];
  const idx = steps.findIndex(s => s[0] === order.status);
  return el('section', { class: 'order-tracker-card' }, [
    el('div', { style: 'display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 1rem; border-bottom: 1px solid var(--card-border); padding-bottom: 1.5rem;' }, [
      el('div', {}, [
        el('span', { class: `badge ${ORDER_STATUS_BADGE[order.status]}`, style: 'margin-bottom: 0.5rem;' }, `Active Order \u2022 ${ORDER_STATUS_LABEL[order.status]}`),
        el('h2', { style: 'font-family: var(--font-serif); font-size: 1.6rem;' }, `Order #${order.id}`),
        el('p', { style: 'font-size: 0.88rem; color: var(--text-muted); margin-top: 0.2rem;' }, `Placed on ${formatDate(order.createdAt)} \u2022 ${PAYMENT_STATUS_LABEL[order.paymentStatus]}${order.isDemo ? ' (demo payment)' : ''}`)
      ]),
      el('div', { style: 'text-align: right;' }, [
        el('div', { style: 'font-size: 0.85rem; color: var(--text-muted);' }, 'Order total'),
        el('strong', { style: 'font-size: 1.25rem; color: var(--accent-olive);' }, formatMoney(order.total))
      ])
    ]),
    el('div', { class: 'tracker-timeline' }, steps.map(([, label], i) => el('div', { class: `tracker-step${i < idx ? ' completed' : i === idx ? ' active' : ''}` }, [
      el('div', { class: 'step-node' }, i < idx ? '\u2713' : String(i + 1)),
      el('div', { class: 'step-title' }, label)
    ])))
  ]);
}

function renderCustomerOrderCard(o) {
  return el('article', { class: 'card' }, [
    el('div', { style: 'display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 1rem; border-bottom: 1px solid var(--card-border); padding-bottom: 1rem; margin-bottom: 1.2rem;' }, [
      el('div', {}, [
        el('div', { style: 'display: flex; gap: 0.4rem; flex-wrap: wrap; margin-bottom: 0.3rem;' }, [
          el('span', { class: `badge ${ORDER_STATUS_BADGE[o.status]}` }, ORDER_STATUS_LABEL[o.status]),
          el('span', { class: `badge ${o.paymentStatus === 'paid' ? 'badge-success' : o.paymentStatus === 'failed' ? 'badge-pink' : 'badge-olive'}` }, PAYMENT_STATUS_LABEL[o.paymentStatus]),
          o.isDemo ? el('span', { class: 'badge badge-warning' }, 'Demo') : null
        ]),
        el('h3', { style: 'font-size: 1.15rem; font-weight: 700;' }, `Order #${o.id}`),
        el('p', { style: 'font-size: 0.85rem; color: var(--text-muted);' }, `Placed on ${formatDate(o.createdAt)}`)
      ]),
      el('div', { style: 'text-align: right;' }, [
        el('div', { style: 'font-size: 1.25rem; font-weight: 700; color: var(--text-dark);' }, formatMoney(o.total)),
        el('span', { style: 'font-size: 0.8rem; color: var(--text-muted);' }, `${o.items.reduce((n, i) => n + i.qty, 0)} Garment(s)`)
      ])
    ]),
    el('div', { style: 'display: flex; flex-direction: column; gap: 0.9rem;' }, o.items.map(i => el('div', { style: 'display: flex; gap: 1.2rem; align-items: center;' }, [
      el('div', { style: 'width: 55px; height: 70px; border-radius: var(--radius-sm); overflow: hidden; background: var(--bg-deep-beige); flex-shrink: 0;' },
        i.image ? el('img', { src: i.image, alt: i.name, style: 'width: 100%; height: 100%; object-fit: cover;' }) : null),
      el('div', { style: 'flex-grow: 1;' }, [
        el('h4', { style: 'font-size: 0.95rem; font-weight: 600;' }, i.name),
        el('p', { style: 'font-size: 0.82rem; color: var(--text-muted);' }, `Size: ${i.size} \u2022 Qty: ${i.qty} \u2022 ${formatMoney(i.unitPrice)} each`)
      ]),
      el('a', { href: `product.html?id=${encodeURIComponent(i.productId)}`, class: 'btn btn-secondary btn-sm' }, 'Buy Again')
    ])))
  ]);
}

/* ==========================================================================
   Profile Page (profile.html) — requires a signed-in account
   ========================================================================== */
function initProfilePage() {
  const profileContainer = document.querySelector('.profile-header-card');
  if (!profileContainer) return;
  const user = getCurrentUser();
  if (!user) {
    window.location.replace('login.html?next=profile.html');
    return;
  }
  if (user.role === 'merchant') {
    window.location.replace('owner-dashboard.html');
    return;
  }

  const nameEl = document.getElementById('profile-user-name');
  if (nameEl) nameEl.textContent = user.name;
  const emailEl = document.getElementById('profile-user-email');
  if (emailEl) emailEl.textContent = `${user.email} \u2022 Member since ${user.memberSince || '2026'}${user.googleLinked ? ' \u2022 Google account linked' : ''}`;
  const avatarInitialEl = document.getElementById('profile-avatar-initials');
  if (avatarInitialEl) {
    avatarInitialEl.textContent = getInitials(user.name);
    if (user.picture) {
      const img = el('img', { src: user.picture, alt: '', referrerpolicy: 'no-referrer', style: 'width: 100%; height: 100%; object-fit: cover;' });
      img.addEventListener('error', () => img.remove());
      avatarInitialEl.textContent = '';
      avatarInitialEl.appendChild(img);
    }
  }
  const orderCount = document.getElementById('profile-order-count');
  if (orderCount) {
    sfApi('/orders').then(({ orders }) => {
      orderCount.textContent = String(orders.length);
      const note = document.getElementById('profile-order-note');
      if (note) {
        const active = orders.filter(o => ['confirmed', 'processing', 'shipped'].includes(o.status)).length;
        note.textContent = `${active} in progress`;
      }
    }).catch(() => { orderCount.textContent = '—'; });
  }

  const signOutBtn = document.getElementById('btn-sign-out');
  if (signOutBtn) {
    signOutBtn.addEventListener('click', (e) => {
      e.preventDefault();
      logoutUser();
    });
  }
}

/* ==========================================================================
   Sign Up Form with Live Password Strength & Match Validation (signup.html)
   ========================================================================== */
function initSignupForm() {
  const signupForm = document.getElementById('signup-form');
  const passwordInput = document.getElementById('signup-password');
  const confirmInput = document.getElementById('signup-confirm-password');
  const meterFill = document.getElementById('password-meter-fill');
  const strengthText = document.getElementById('password-strength-text');
  const matchFeedback = document.getElementById('password-match-feedback');

  if (!signupForm || !passwordInput) return;

  passwordInput.addEventListener('input', () => {
    const val = passwordInput.value;
    let score = 0;
    const ruleLength = val.length >= 8;
    const ruleNumber = /\d/.test(val);
    const ruleSpecial = /[A-Z!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(val);

    updateCriteria('rule-length', ruleLength);
    updateCriteria('rule-number', ruleNumber);
    updateCriteria('rule-special', ruleSpecial);

    if (ruleLength) score++;
    if (ruleNumber) score++;
    if (ruleSpecial) score++;

    if (val.length === 0) {
      if (meterFill) meterFill.style.width = '0%';
      if (strengthText) strengthText.textContent = '';
    } else if (score <= 1) {
      if (meterFill) { meterFill.style.width = '33%'; meterFill.className = 'password-meter-fill weak'; }
      if (strengthText) strengthText.innerHTML = '<span style="color: #D34B4B;">Weak</span> — Needs numbers & special characters';
    } else if (score === 2) {
      if (meterFill) { meterFill.style.width = '66%'; meterFill.className = 'password-meter-fill medium'; }
      if (strengthText) strengthText.innerHTML = '<span style="color: #D4A343;">Good</span> — Add a special character to maximize';
    } else {
      if (meterFill) { meterFill.style.width = '100%'; meterFill.className = 'password-meter-fill strong'; }
      if (strengthText) strengthText.innerHTML = '<span style="color: #4E7754;">Strong</span> — Optimal security level';
    }
    checkPasswordMatch();
  });

  function updateCriteria(id, isMet) {
    const node = document.getElementById(id);
    if (!node) return;
    node.classList.toggle('met', isMet);
    const icon = node.querySelector('.icon');
    if (icon) icon.textContent = isMet ? '✓' : '•';
  }

  function checkPasswordMatch() {
    if (!confirmInput || !matchFeedback) return false;
    const pVal = passwordInput.value;
    const cVal = confirmInput.value;
    if (cVal.length === 0) {
      matchFeedback.innerHTML = '';
      matchFeedback.className = 'password-match-feedback';
      return false;
    }
    if (pVal === cVal) {
      matchFeedback.innerHTML = '<span style="color: #4E7754; display: flex; align-items: center; gap: 0.35rem; font-weight: 600;"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg>Passwords match perfectly</span>';
      matchFeedback.className = 'password-match-feedback valid';
      return true;
    }
    matchFeedback.innerHTML = '<span style="color: #D34B4B; display: flex; align-items: center; gap: 0.35rem; font-weight: 600;"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>Passwords do not match yet</span>';
    matchFeedback.className = 'password-match-feedback invalid';
    return false;
  }

  if (confirmInput) confirmInput.addEventListener('input', checkPasswordMatch);

  const status = document.getElementById('signup-status');
  signupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFieldErrors(signupForm);
    setFormStatus(status, '', '');
    const submitBtn = signupForm.querySelector('[type="submit"]');
    const nameVal = (document.getElementById('signup-name') || {}).value || '';
    const emailVal = (document.getElementById('signup-email') || {}).value || '';
    const pVal = passwordInput.value;

    if (confirmInput && pVal !== confirmInput.value) {
      showFieldErrors(signupForm, { confirmPassword: 'Passwords do not match.' });
      return;
    }
    const terms = document.getElementById('signup-terms');
    if (terms && !terms.checked) { showFieldErrors(signupForm, { terms: 'Please accept the terms to continue.' }); return; }

    setBusy(submitBtn, true, 'Creating your account...');
    try {
      const { user } = await sfApi('/auth/signup', { method: 'POST', body: { name: nameVal.trim(), email: emailVal.trim(), password: pVal } });
      StyleFit.user = user;
      showToast(`Account created! Welcome to StyleFit, ${user.name.split(' ')[0]}.`);
      setTimeout(() => { window.location.href = safeNextPage('profile.html'); }, 800);
    } catch (err) {
      setBusy(submitBtn, false);
      showFieldErrors(signupForm, err.data.fields);
      setFormStatus(status, 'error', err.message);
    }
  });
}

/* ==========================================================================
   Customer Login (login.html) — verified by the server
   ========================================================================== */
function initLoginForm() {
  const loginForm = document.getElementById('login-form');
  if (!loginForm) return;
  const status = document.getElementById('login-status');
  StyleFitAuthReady.then(() => {
    if (StyleFit.sessionExpired) setFormStatus(status, 'info', 'Your session expired. Please sign in again.');
  });

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFieldErrors(loginForm);
    setFormStatus(status, '', '');
    const submitBtn = loginForm.querySelector('[type="submit"]');
    const email = (document.getElementById('login-email') || {}).value || '';
    const password = (document.getElementById('login-password') || {}).value || '';
    if (!email.trim() || !password) {
      showFieldErrors(loginForm, { email: email.trim() ? null : 'Enter your email.', password: password ? null : 'Enter your password.' });
      return;
    }
    setBusy(submitBtn, true, 'Signing in...');
    try {
      const { user } = await sfApi('/auth/login', { method: 'POST', body: { email: email.trim(), password } });
      StyleFit.user = user;
      showToast(`Welcome back, ${user.name.split(' ')[0]}!`);
      setTimeout(() => { window.location.href = safeNextPage('profile.html'); }, 600);
    } catch (err) {
      setBusy(submitBtn, false);
      setFormStatus(status, 'error', err.message);
      const pw = document.getElementById('login-password');
      if (pw) { pw.value = ''; pw.focus(); }
    }
  });
}

/* ==========================================================================
   Google Sign-In (Google Identity Services)
   The browser only receives Google's signed ID token; the server verifies its
   signature, audience, issuer, expiry and nonce before creating a session.
   ========================================================================== */
let gisScriptPromise = null;
function loadGoogleIdentityServices() {
  if (window.google && google.accounts && google.accounts.id) return Promise.resolve();
  if (!gisScriptPromise) {
    gisScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      const timer = setTimeout(() => reject(new Error('timeout')), 12000);
      script.onload = () => { clearTimeout(timer); (window.google && google.accounts && google.accounts.id) ? resolve() : reject(new Error('unavailable')); };
      script.onerror = () => { clearTimeout(timer); reject(new Error('blocked')); };
      document.head.appendChild(script);
    });
    gisScriptPromise.catch(() => { gisScriptPromise = null; });
  }
  return gisScriptPromise;
}

function initGoogleSignIn() {
  const block = document.querySelector('[data-google-signin]');
  if (!block) return;
  const slot = block.querySelector('[data-google-button]');
  const fallbackBtn = block.querySelector('[data-google-fallback]');
  const status = block.querySelector('[data-google-status]');
  const context = block.getAttribute('data-google-context') || 'signin';
  let configured = false;

  const notConfiguredMessage = 'Google sign-in is not configured on this server yet (missing GOOGLE_CLIENT_ID). Please use email and password for now.';

  if (fallbackBtn) {
    fallbackBtn.addEventListener('click', async () => {
      if (!configured) {
        await StyleFitConfigReady;
        const cfg = StyleFit.config;
        setFormStatus(status, 'error', !cfg ? 'Cannot reach the StyleFit server, so Google sign-in is unavailable.' : !cfg.googleClientId ? notConfiguredMessage : 'Google sign-in is still loading. Please try again in a moment.');
      }
    });
  }

  async function setup() {
    await StyleFitConfigReady;
    const cfg = StyleFit.config;
    if (!cfg || !cfg.googleClientId) return; // fallback button explains why
    configured = true;
    setFormStatus(status, 'info', 'Loading Google sign-in...');
    try {
      await loadGoogleIdentityServices();
    } catch (err) {
      configured = false;
      setFormStatus(status, 'error', 'Google sign-in is unavailable right now: Google\'s sign-in service could not be loaded (offline, blocked by a content blocker, or Google is unreachable).');
      return;
    }
    let nonce;
    try {
      nonce = (await sfApi('/auth/google/nonce', { method: 'POST' })).nonce;
    } catch (err) {
      configured = false;
      setFormStatus(status, 'error', err.message);
      return;
    }
    google.accounts.id.initialize({
      client_id: cfg.googleClientId,
      callback: handleCredential,
      nonce,
      context,
      ux_mode: 'popup',
      auto_select: false,
      cancel_on_tap_outside: true,
      itp_support: true,
      use_fedcm_for_prompt: true
    });
    if (slot) {
      slot.textContent = '';
      google.accounts.id.renderButton(slot, {
        type: 'standard', size: 'large', shape: 'pill', logo_alignment: 'left',
        theme: document.body.classList.contains('dark-theme') ? 'filled_black' : 'outline',
        text: context === 'signup' ? 'signup_with' : 'continue_with',
        width: Math.min(400, Math.max(220, Math.floor(slot.getBoundingClientRect().width || 320)))
      });
      slot.hidden = false;
      if (fallbackBtn) fallbackBtn.hidden = true;
    }
    setFormStatus(status, '', '');
    // One Tap / FedCM lets returning users pick an account already signed in to Google, when Google offers it.
    try {
      google.accounts.id.prompt((n) => {
        try {
          const reason = n.isNotDisplayed && n.isNotDisplayed() ? n.getNotDisplayedReason() : null;
          if (reason === 'invalid_client' || reason === 'missing_client_id') setFormStatus(status, 'error', 'Google rejected this site\'s client ID. Check GOOGLE_CLIENT_ID in the server configuration.');
          else if (reason === 'unregistered_origin') setFormStatus(status, 'error', `This address (${window.location.origin}) is not an authorised JavaScript origin for the Google client ID. Add it in Google Cloud Console.`);
        } catch (e) { /* FedCM no longer reports display moments */ }
      });
    } catch (e) { /* prompt unsupported: the button still works */ }
  }

  async function handleCredential(response) {
    if (!response || !response.credential) {
      setFormStatus(status, 'error', 'Google did not return a sign-in credential. Please try again.');
      return;
    }
    setFormStatus(status, 'info', 'Verifying your Google account...');
    try {
      const { user } = await sfApi('/auth/google', { method: 'POST', body: { credential: response.credential } });
      StyleFit.user = user;
      setFormStatus(status, 'success', `Signed in as ${user.email}.`);
      showToast(`Signed in with Google as ${user.name}`);
      setTimeout(() => { window.location.href = safeNextPage('profile.html'); }, 700);
    } catch (err) {
      setFormStatus(status, 'error', err.message);
      setup(); // fresh single-use nonce for the next attempt
    }
  }

  setup();
}

/* ==========================================================================
   Small page handlers that used to be inline onclick/onsubmit attributes
   (inline handlers are blocked by the Content-Security-Policy)
   ========================================================================== */
function initForgotPasswordForm() {
  const form = document.getElementById('forgot-password-form');
  if (!form) return;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    setFormStatus(document.getElementById('forgot-status'), 'info',
      'Password reset by email is not available yet because no email service is configured on this server. Please contact StyleFit support, or sign in with Google if your account uses Google.');
  });
}

function initNewsletterForms() {
  document.querySelectorAll('[data-newsletter-form]').forEach(form => {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      showToast('Newsletter sign-up is not connected yet, so your email was not stored.');
    });
  });
}

function initToastButtons() {
  document.querySelectorAll('[data-toast]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      showToast(btn.getAttribute('data-toast'));
    });
  });
}

/* ==========================================================================
   Settings Toggles & Preferences
   ========================================================================== */
function initSettingsToggles() {
  const toggles = document.querySelectorAll('.toggle-switch');
  const isDark = document.body.classList.contains('dark-theme');

  toggles.forEach(toggle => {
    if (toggle.getAttribute('data-setting') === 'dark-mode' && isDark) {
      toggle.classList.add('active');
      toggle.setAttribute('aria-checked', 'true');
    }

    const flip = () => {
      toggle.classList.toggle('active');
      const isChecked = toggle.classList.contains('active');
      toggle.setAttribute('aria-checked', isChecked);

      const settingType = toggle.getAttribute('data-setting');
      if (settingType === 'dark-mode') {
        document.body.classList.toggle('dark-theme', isChecked);
        try { localStorage.setItem('stylefit-theme', isChecked ? 'dark' : 'light'); } catch (e) { /* ignore */ }
        showToast(isChecked ? 'Dark Mode enabled' : 'Light Mode enabled');
      } else if (settingType === 'notifications') {
        showToast(isChecked ? 'Push notifications enabled' : 'Push notifications disabled');
      } else if (settingType === 'measurements') {
        showToast(isChecked ? 'AR 3D Measurements auto-saved' : 'Measurement sync disabled');
      }
    };
    toggle.addEventListener('click', flip);
    toggle.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(); }
    });
  });

  const saveSettingsBtn = document.getElementById('btn-save-settings');
  if (saveSettingsBtn) {
    saveSettingsBtn.addEventListener('click', (e) => {
      e.preventDefault();
      showToast('Preferences saved on this device.');
    });
  }
}

/* ==========================================================================
   Toast Notification Helper (text only — never interprets HTML)
   ========================================================================== */
function showToast(message) {
  let container = document.querySelector('.toast-container');
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    container.setAttribute('role', 'status');
    container.setAttribute('aria-live', 'polite');
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-pink-soft)"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>';
  const text = document.createElement('span');
  text.textContent = String(message);
  toast.appendChild(text);
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.transition = 'opacity 0.3s ease, transform 0.3s ease';
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

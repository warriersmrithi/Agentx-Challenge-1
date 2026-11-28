/**
 * StyleFit merchant console (owner-login.html + owner-dashboard.html).
 * Depends on script.js (sfApi, el, showToast, form helpers).
 *
 * The browser is not the security boundary: the server only serves the dashboard page to
 * merchant sessions and checks the merchant role and store ownership on every API call.
 */
(function () {
  'use strict';

  document.addEventListener('DOMContentLoaded', () => {
    initMerchantLogin();
    initMerchantDashboard();
  });

  /* ======================================================================
     Merchant login
     ====================================================================== */
  function initMerchantLogin() {
    const form = document.getElementById('merchant-login-form');
    if (!form) return;
    const status = document.getElementById('merchant-login-status');
    const reason = new URLSearchParams(window.location.search).get('reason');
    const reasons = {
      expired: 'Your merchant session expired. Please sign in again.',
      signin: 'Please sign in with a merchant account to open the dashboard.',
      forbidden: 'The account you are signed in with is not a merchant account.',
      signedout: 'You have signed out of the merchant console.'
    };
    if (reasons[reason]) setFormStatus(status, reason === 'signedout' ? 'success' : 'info', reasons[reason]);

    StyleFitAuthReady.then((user) => {
      if (user && user.role === 'merchant') window.location.replace('owner-dashboard.html');
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearFieldErrors(form);
      setFormStatus(status, '', '');
      const email = form.elements.email.value.trim();
      const password = form.elements.password.value;
      const errors = {};
      if (!email) errors.email = 'Enter your merchant email.';
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.email = 'Enter a valid email address.';
      if (!password) errors.password = 'Enter your password.';
      if (Object.keys(errors).length) { showFieldErrors(form, errors); return; }

      const btn = form.querySelector('[type="submit"]');
      setBusy(btn, true, 'Verifying...');
      try {
        await sfApi('/auth/merchant/login', { method: 'POST', body: { email, password } });
        window.location.href = 'owner-dashboard.html';
      } catch (err) {
        setBusy(btn, false);
        setFormStatus(status, 'error', err.message);
        form.elements.password.value = '';
        form.elements.password.focus();
      }
    });
  }

  /* ======================================================================
     Dashboard
     ====================================================================== */
  const state = { me: null, products: [], orders: [], summary: null, section: 'overview', stockFilter: '' };

  const SECTION_TEXT = {
    overview: ['Merchant Overview', 'Live figures from your store’s products, orders and confirmed payments'],
    products: ['Manage Products', 'Add, edit, publish and remove the garments in your shop'],
    inventory: ['Inventory & Pricing', 'Update selling prices and available quantities'],
    orders: ['Orders Feed', 'Orders containing your products, with payment and fulfilment status'],
    payments: ['Payments & Earnings', 'Transactions confirmed by the payment provider'],
    reports: ['Sales Reports', 'Sales from paid orders only, by day, product and category'],
    settings: ['Store Settings', 'Store details and catalogue preferences'],
    account: ['Account', 'Your merchant login, password and sessions']
  };
  const PRODUCT_STATUS_LABEL = { active: 'Active', draft: 'Draft', out_of_stock: 'Out of stock' };
  const PRODUCT_STATUS_BADGE = { active: 'badge-success', draft: 'badge-olive', out_of_stock: 'badge-pink' };
  const ORDER_LABEL = { pending: 'Pending', confirmed: 'Confirmed', processing: 'Processing', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled' };
  const ORDER_BADGE = { pending: 'badge-warning', confirmed: 'badge-info', processing: 'badge-info', shipped: 'badge-olive', delivered: 'badge-success', cancelled: 'badge-pink' };
  const PAY_LABEL = { pending: 'Pending', paid: 'Paid', failed: 'Failed', refund_pending: 'Refund pending', refunded: 'Refunded' };
  const PAY_BADGE = { pending: 'badge-warning', paid: 'badge-success', failed: 'badge-pink', refund_pending: 'badge-warning', refunded: 'badge-info' };
  const STOCK_LABEL = { in_stock: 'In stock', low_stock: 'Low stock', out_of_stock: 'Out of stock' };
  const STOCK_CLASS = { in_stock: 'stock-in', low_stock: 'stock-low', out_of_stock: 'stock-out' };
  const ACTION_LABEL = {
    'product.created': 'Product added', 'product.updated': 'Product updated', 'product.deleted': 'Product deleted',
    'order.created': 'New order placed', 'order.status': 'Order status changed', 'payment.paid': 'Payment confirmed',
    'payment.failed': 'Payment failed', 'payment.expired': 'Checkout expired', 'payment.cancelled': 'Checkout cancelled',
    'payment.refunded': 'Payment refunded', 'payment.refund_requested': 'Refund requested', 'payment.refund_failed': 'Refund failed',
    'merchant.login': 'Signed in', 'merchant.logout': 'Signed out', 'upload.created': 'Image uploaded', 'stock.conflict': 'Stock conflict on late payment',
    'store.updated': 'Store settings saved', 'merchant.password_changed': 'Password changed', 'merchant.logout_all': 'Signed out on all devices'
  };

  const $ = (id) => document.getElementById(id);
  const money = (n) => formatMoney(n);
  const dateTime = (iso) => { const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); };
  const badge = (cls, text) => el('span', { class: `badge ${cls}` }, text);
  const emptyRow = (cols, text) => el('tr', {}, el('td', { colspan: String(cols), class: 'table-empty' }, text));

  /** API wrapper: an expired or missing merchant session sends the user back to the login page. */
  async function mApi(path, opts) {
    try {
      return await sfApi(path, opts);
    } catch (err) {
      if (err.status === 401) {
        window.location.replace('owner-login.html?reason=expired');
        throw err;
      }
      if (err.status === 403 && err.data && err.data.code === 'forbidden') {
        window.location.replace('owner-login.html?reason=forbidden');
        throw err;
      }
      throw err;
    }
  }

  function initMerchantDashboard() {
    if (!document.body.classList.contains('merchant-console')) return;

    StyleFitAuthReady.then(async (user) => {
      if (!user || user.role !== 'merchant') {
        window.location.replace(`owner-login.html?reason=${user ? 'forbidden' : 'signin'}`);
        return;
      }
      $('merchant-user-email').textContent = user.email;
      $('merchant-avatar').textContent = getInitials(user.name);
      bindNavigation();
      bindProducts();
      bindInventory();
      bindOrders();
      bindPayments();
      bindReports();
      bindSettings();
      bindAccount();
      bindDialogs();
      $('btn-merchant-signout').addEventListener('click', signOut);
      document.querySelectorAll('[data-action="sign-out"]').forEach(b => b.addEventListener('click', signOut));
      // Detect server-side session expiry even when the merchant is idle on the page.
      setInterval(async () => {
        try {
          const me = await sfApi('/auth/me');
          if (!me.user || me.user.role !== 'merchant') window.location.replace('owner-login.html?reason=expired');
        } catch (e) { /* offline: try again later */ }
      }, 60e3);

      try {
        state.me = await mApi('/merchant/me');
      } catch (err) {
        setFormStatus($('merchant-global-status'), 'error', err.message);
        return;
      }
      $('merchant-store-name').textContent = state.me.store.name;
      fillOptions();
      fillSettings();
      fillAccount();
      showPaymentBanner();
      showSection((location.hash || '#overview').slice(1));
      await Promise.all([loadProducts(), loadSummary(), loadOrders()]);
    });
  }

  async function signOut() {
    try {
      await sfApi('/auth/logout', { method: 'POST' });
      window.location.replace('owner-login.html?reason=signedout');
    } catch (err) {
      showToast('Sign-out failed: ' + err.message);
    }
  }

  function fillOptions() {
    const o = state.me.options;
    const addOptions = (select, values, labels = {}) => values.forEach(v => select.appendChild(el('option', { value: v }, labels[v] || v)));
    addOptions($('product-filter-category'), o.categories);
    addOptions($('pf-category'), o.categories);
    addOptions($('pf-silhouette'), o.arSilhouettes);
    addOptions($('order-filter-status'), o.orderStatuses, ORDER_LABEL);
    addOptions($('order-filter-payment'), o.paymentStatuses, PAY_LABEL);
    addOptions($('payment-filter-status'), o.paymentStatuses, PAY_LABEL);
  }

  function showPaymentBanner() {
    const banner = $('payment-mode-banner');
    const p = state.me.payments;
    banner.textContent = '';
    if (p.provider === 'demo') {
      banner.append(el('strong', {}, 'Demo payment mode. '),
        'No payment provider is configured. Orders paid through the demo simulator are labelled DEMO and moved no real money. Configure Stripe (see README) to accept real payments.');
      banner.hidden = false;
    } else if (p.mode === 'test') {
      banner.append(el('strong', {}, 'Stripe test mode. '), 'Payments use Stripe test cards and no real money is charged.');
      banner.hidden = false;
    }
  }

  /* ---------------------------------------------------------------- Navigation */
  function bindNavigation() {
    document.querySelectorAll('[data-section-link]').forEach(link => {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        const section = link.getAttribute('data-section-link');
        history.replaceState(null, '', '#' + section);
        showSection(section);
      });
    });
    window.addEventListener('hashchange', () => showSection(location.hash.slice(1)));
    document.querySelectorAll('[data-action="new-product"]').forEach(b => b.addEventListener('click', () => openProductForm(null)));
  }

  function showSection(name) {
    if (!SECTION_TEXT[name]) name = 'overview';
    state.section = name;
    document.querySelectorAll('[data-section]').forEach(s => { s.hidden = s.getAttribute('data-section') !== name; });
    document.querySelectorAll('.admin-nav-link[data-section-link]').forEach(l => {
      const active = l.getAttribute('data-section-link') === name;
      l.classList.toggle('active', active);
      if (active) l.setAttribute('aria-current', 'page'); else l.removeAttribute('aria-current');
    });
    $('merchant-section-title').textContent = SECTION_TEXT[name][0];
    $('merchant-section-subtitle').textContent = SECTION_TEXT[name][1];
    if (name === 'payments') loadPayments();
    if (name === 'reports' && state.me) loadReports();
    if (name === 'orders' && state.me) loadOrders();
  }

  /* ---------------------------------------------------------------- Summary / overview */
  async function loadSummary() {
    try {
      state.summary = await mApi('/merchant/summary');
    } catch (err) {
      setFormStatus($('merchant-global-status'), 'error', `Could not load the summary: ${err.message}`);
      return;
    }
    const s = state.summary;
    const mode = state.me.payments.mode; // demo | test | live
    const primary = s.sales[mode] || { count: 0, amount: 0, itemRevenue: 0, itemCost: null };
    const modeTag = mode === 'live' ? '' : mode === 'test' ? ' (Stripe test mode)' : ' (DEMO, simulated)';
    const otherModes = Object.entries(s.sales).filter(([m]) => m !== mode).map(([m, v]) => `${m}: ${money(v.amount)} from ${v.count}`);

    $('stat-paid-orders').textContent = String(primary.count);
    const pending = s.orders.pending || 0;
    $('stat-orders-note').textContent = `${pending} awaiting payment${modeTag}`;
    $('stat-gross').textContent = money(primary.amount);
    $('stat-gross-note').textContent = `Confirmed payments${modeTag}${otherModes.length ? ` • other modes: ${otherModes.join(', ')}` : ''}`;
    $('stat-total-products').textContent = String(s.products.total);
    $('stat-total-products-note').textContent = `${s.products.units} units in stock`;
    $('stat-total-orders').textContent = String(s.totalOrders);
    $('stat-total-orders-note').textContent = `${(s.orders.cancelled || 0)} cancelled • all payment states`;
    $('stat-active-products').textContent = String(s.products.active);
    $('stat-products-note').textContent = `${s.products.draft} draft • ${s.products.markedOutOfStock} marked out of stock`;
    $('stat-stock-alerts').textContent = String(s.products.lowStock + s.products.outOfStock);
    $('stat-stock-note').textContent = `${s.products.lowStock} low (≤ ${s.products.lowStockThreshold}) • ${s.products.outOfStock} out of stock`;

    $('pay-stat-count').textContent = String(primary.count);
    $('pay-stat-count-note').textContent = mode === 'live' ? 'Live payments' : modeTag.trim();
    $('pay-stat-gross').textContent = money(primary.amount);
    $('pay-stat-gross-note').textContent = 'Incl. shipping & tax';
    const refunds = s.refunds[mode] || { count: 0, amount: 0 };
    $('pay-stat-refunds').textContent = money(refunds.amount);
    $('pay-stat-refunds-note').textContent = `${refunds.count} refunded order(s)`;
    if (primary.count && primary.itemCost != null) {
      const profit = primary.itemRevenue - primary.itemCost;
      $('pay-stat-margin').textContent = money(profit);
      $('pay-stat-margin-note').textContent = `${primary.itemRevenue ? Math.round((profit / primary.itemRevenue) * 100) : 0}% on item revenue (current cost prices)`;
    } else {
      $('pay-stat-margin').textContent = '—';
      $('pay-stat-margin-note').textContent = primary.count ? 'Add cost prices to all sold products to see margin' : 'No paid orders yet';
    }

    const list = $('overview-activity');
    list.textContent = '';
    if (!s.activity.length) list.appendChild(el('li', { class: 'table-empty' }, 'No activity yet.'));
    s.activity.forEach(a => list.appendChild(el('li', {}, [
      el('span', { class: 'activity-action' }, ACTION_LABEL[a.action] || a.action),
      a.entityId && a.entity !== 'user' ? el('span', { class: 'activity-entity' }, a.entityId) : null,
      el('time', { datetime: a.at }, dateTime(a.at))
    ])));
  }

  /* ---------------------------------------------------------------- Products */
  async function loadProducts() {
    try {
      const { products } = await mApi('/merchant/products');
      state.products = products;
    } catch (err) {
      $('products-body').replaceChildren(emptyRow(6, `Could not load products: ${err.message}`));
      $('inventory-body').replaceChildren(emptyRow(4, `Could not load inventory: ${err.message}`));
      return;
    }
    renderProducts();
    renderInventory();
  }

  function bindProducts() {
    ['product-search', 'product-filter-category', 'product-filter-status', 'product-filter-stock'].forEach(id => {
      $(id).addEventListener('input', renderProducts);
    });
    $('products-body').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-product-action]');
      if (!btn) return;
      const product = state.products.find(p => p.id === btn.getAttribute('data-product-id'));
      if (!product) return;
      if (btn.getAttribute('data-product-action') === 'edit') openProductForm(product);
      if (btn.getAttribute('data-product-action') === 'delete') deleteProduct(product);
    });
    bindProductForm();
  }

  function productThumb(p) {
    return el('div', { class: 'product-cell' }, [
      el('img', { src: p.image, alt: '', class: 'product-cell-img', loading: 'lazy' }),
      el('div', {}, [
        el('a', { href: `product.html?id=${encodeURIComponent(p.id)}`, class: 'product-cell-name', target: '_blank', rel: 'noopener' }, p.name),
        el('div', { class: 'product-cell-sku' }, p.id)
      ])
    ]);
  }

  function stockPill(p) {
    return el('span', { class: `stock-badge ${STOCK_CLASS[p.stockStatus]}` }, [el('span', { class: 'dot' }), ` ${p.stock} • ${STOCK_LABEL[p.stockStatus]}`]);
  }

  function renderProducts() {
    const body = $('products-body');
    const q = $('product-search').value.trim().toLowerCase();
    const cat = $('product-filter-category').value;
    const status = $('product-filter-status').value;
    const stock = $('product-filter-stock').value;
    const rows = state.products.filter(p =>
      (!q || p.name.toLowerCase().includes(q) || p.id.includes(q) || (p.description || '').toLowerCase().includes(q) || (p.colors || []).some(c => c.toLowerCase().includes(q))) &&
      (!cat || p.category === cat) && (!status || p.status === status) && (!stock || p.stockStatus === stock));
    body.textContent = '';
    $('products-count').textContent = state.products.length ? `Showing ${rows.length} of ${state.products.length} garments` : '';
    if (!state.products.length) {
      body.appendChild(el('tr', {}, el('td', { colspan: '6', class: 'table-empty' }, [
        'Your catalogue is empty. ', el('button', { type: 'button', class: 'btn btn-primary btn-sm', 'data-action': 'new-product' }, 'Add your first product')
      ])));
      body.querySelector('[data-action="new-product"]').addEventListener('click', () => openProductForm(null));
      return;
    }
    if (!rows.length) { body.appendChild(emptyRow(6, 'No products match these filters.')); return; }
    rows.forEach(p => body.appendChild(el('tr', {}, [
      el('td', { 'data-label': 'Product' }, productThumb(p)),
      el('td', { 'data-label': 'Category' }, p.category),
      el('td', { 'data-label': 'Price' }, [el('strong', {}, money(p.price)), p.originalPrice ? el('div', { class: 'text-muted-sm', style: 'text-decoration: line-through;' }, money(p.originalPrice)) : null]),
      el('td', { 'data-label': 'Stock' }, stockPill(p)),
      el('td', { 'data-label': 'Status' }, badge(PRODUCT_STATUS_BADGE[p.status], PRODUCT_STATUS_LABEL[p.status])),
      el('td', { 'data-label': 'Actions', class: 'cell-actions' }, [
        el('button', { type: 'button', class: 'btn btn-outline btn-sm', 'data-product-action': 'edit', 'data-product-id': p.id, 'aria-label': `Edit ${p.name}` }, 'Edit'),
        el('button', { type: 'button', class: 'btn btn-sm btn-danger-outline', 'data-product-action': 'delete', 'data-product-id': p.id, 'aria-label': `Delete ${p.name}` }, 'Delete')
      ])
    ])));
  }

  async function deleteProduct(product) {
    const ok = await confirmDialog(`Delete "${product.name}"?`, `It will be removed from the shop immediately. Existing orders keep their record, and the ID "${product.id}" stays reserved. This cannot be undone from the dashboard.`, 'Delete product');
    if (!ok) return;
    try {
      await mApi(`/merchant/products/${encodeURIComponent(product.id)}`, { method: 'DELETE' });
      showToast(`Deleted ${product.name}.`);
      await Promise.all([loadProducts(), loadSummary()]);
    } catch (err) {
      showToast(`Delete failed: ${err.message}`);
    }
  }

  /* ---------------------------------------------------------------- Product form */
  let editing = null;
  const MAX_UPLOAD = 5 * 1024 * 1024;

  function bindProductForm() {
    const form = $('product-form');
    $('pf-name').addEventListener('input', () => {
      if (editing || $('pf-id').dataset.touched) return;
      $('pf-id').value = $('pf-name').value.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 60);
    });
    $('pf-id').addEventListener('input', () => { $('pf-id').dataset.touched = '1'; });
    $('pf-image').addEventListener('input', () => updatePreview($('pf-image').value.trim()));
    $('pf-sizes').addEventListener('change', syncRecommendedOptions);
    $('pf-image-file').addEventListener('change', uploadImage);
    form.addEventListener('submit', saveProduct);
  }

  function syncRecommendedOptions() {
    const select = $('pf-recommended');
    const current = select.value;
    const sizes = [...document.querySelectorAll('#pf-sizes input:checked')].map(i => i.value);
    select.replaceChildren(el('option', { value: '' }, 'None'), ...sizes.map(s => el('option', { value: s }, s)));
    select.value = sizes.includes(current) ? current : '';
  }

  function updatePreview(url) {
    const box = $('pf-image-preview');
    box.textContent = '';
    if (url && (/^https:\/\//.test(url) || url.startsWith('/uploads/'))) {
      const img = el('img', { src: url, alt: 'Product image preview' });
      img.addEventListener('error', () => { box.textContent = ''; box.appendChild(el('span', {}, 'Image could not be loaded')); });
      box.appendChild(img);
    } else {
      box.appendChild(el('span', {}, 'No image'));
    }
  }

  function openProductForm(product) {
    editing = product;
    const form = $('product-form');
    form.reset();
    clearFieldErrors(form);
    form.querySelectorAll('.field-error').forEach(n => n.remove());
    setFormStatus($('product-form-status'), '', '');
    delete $('pf-id').dataset.touched;
    $('product-dialog-title').textContent = product ? `Edit ${product.name}` : 'Add New Garment';
    $('pf-id').readOnly = Boolean(product);
    const sizes = product ? product.sizes : ['XS', 'S', 'M', 'L', 'XL'];
    document.querySelectorAll('#pf-sizes input').forEach(i => { i.checked = sizes.includes(i.value); });
    // Keep any non-standard sizes already on the product (e.g. denim waist sizes).
    document.querySelectorAll('#pf-sizes label[data-extra]').forEach(n => n.remove());
    sizes.filter(s => !document.querySelector(`#pf-sizes input[value="${CSS.escape(s)}"]`)).forEach(s => {
      $('pf-sizes').appendChild(el('label', { 'data-extra': '' }, [el('input', { type: 'checkbox', name: 'sizes', value: s, checked: true }), ` ${s}`]));
    });
    syncRecommendedOptions();
    if (product) {
      const set = (id, v) => { $(id).value = v == null ? '' : v; };
      set('pf-name', product.name); set('pf-id', product.id); set('pf-subtitle', product.subtitle); set('pf-description', product.description);
      set('pf-fabric', product.fabric); set('pf-category', product.category); set('pf-status', product.status);
      set('pf-price', product.price.toFixed(2)); set('pf-original', product.originalPrice == null ? '' : product.originalPrice.toFixed(2));
      set('pf-cost', product.costPrice == null ? '' : product.costPrice.toFixed(2)); set('pf-stock', product.stock);
      set('pf-recommended', product.recommendedSize || ''); set('pf-image', product.image); set('pf-silhouette', product.arSilhouette || '');
      set('pf-arimage', product.arImage || ''); set('pf-gallery', (product.gallery || []).join('\n'));
      set('pf-colors', (product.colors || []).join(', '));
    } else {
      $('pf-status').value = state.me.store.defaultProductStatus || 'active';
      $('pf-stock').value = '0';
    }
    updatePreview($('pf-image').value);
    $('product-dialog').showModal();
    $('pf-name').focus();
  }

  async function uploadImage() {
    const input = $('pf-image-file');
    const file = input.files && input.files[0];
    const form = $('product-form');
    form.querySelectorAll('#pf-image-file ~ .field-error, #pf-image ~ .field-error').forEach(n => n.remove());
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      showFieldErrors(form, { image: 'Only JPEG, PNG or WebP images are accepted.' });
      input.value = '';
      return;
    }
    if (file.size > MAX_UPLOAD) {
      showFieldErrors(form, { image: 'Image is too large (max 5 MB).' });
      input.value = '';
      return;
    }
    const preview = $('pf-image-preview');
    preview.replaceChildren(el('span', {}, 'Uploading...'));
    const fd = new FormData();
    fd.append('image', file);
    try {
      const { url } = await mApi('/merchant/uploads', { method: 'POST', form: fd });
      $('pf-image').value = url;
      updatePreview(url);
      showToast('Image uploaded.');
    } catch (err) {
      updatePreview($('pf-image').value);
      showFieldErrors(form, { image: err.message });
    } finally {
      input.value = '';
    }
  }

  function validateProductForm(data) {
    const errors = {};
    const money = /^\d{1,7}(\.\d{1,2})?$/;
    if (!data.name || data.name.length < 2) errors.name = 'Product name is required (2-120 characters).';
    if (!editing && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(data.id || '')) errors.id = 'Use lowercase letters, numbers and single hyphens.';
    else if (!editing && state.products.some(p => p.id === data.id)) errors.id = 'You already have a product with this ID.';
    if (!data.description || data.description.length < 10) errors.description = 'Description must be at least 10 characters.';
    if (!data.category) errors.category = 'Choose a category.';
    if (!data.sizes.length) errors.sizes = 'Select at least one size.';
    if (!money.test(data.price)) errors.price = 'Enter a valid price such as 129 or 129.99 (no negative values).';
    else if (Number(data.price) < 0.5) errors.price = 'Selling price must be at least 0.50.';
    if (data.originalPrice && !money.test(data.originalPrice)) errors.originalPrice = 'Enter a valid compare-at price or leave it empty.';
    else if (data.originalPrice && money.test(data.price) && Number(data.originalPrice) <= Number(data.price)) errors.originalPrice = 'Compare-at price must be higher than the selling price.';
    if (data.costPrice && !money.test(data.costPrice)) errors.costPrice = 'Enter a valid, non-negative cost or leave it empty.';
    if (!/^\d{1,6}$/.test(data.stock)) errors.stock = 'Quantity must be a whole number of 0 or more.';
    if (data.colors.length > 12 || data.colors.some(c => c.length > 30)) errors.colors = 'Use up to 12 colours of 30 characters or fewer.';
    if (!data.image) errors.image = 'Upload an image or enter an https:// image URL.';
    else if (!/^https:\/\//.test(data.image) && !/^\/uploads\//.test(data.image)) errors.image = 'Image URLs must start with https://';
    if (data.arImage && !/^https:\/\//.test(data.arImage) && !/^\/uploads\//.test(data.arImage)) errors.arImage = 'AR image URL must start with https://';
    return errors;
  }

  function showProductErrors(form, fields) {
    const sizesErr = fields.sizes;
    const rest = Object.assign({}, fields);
    delete rest.sizes;
    showFieldErrors(form, rest);
    if (sizesErr) {
      $('pf-sizes').insertAdjacentElement('afterend', el('p', { class: 'field-error', id: 'pf-sizes-error' }, sizesErr));
    }
    const details = form.querySelector('.ar-details');
    if (fields.arImage || fields.arSilhouette || fields.gallery) details.open = true;
  }

  async function saveProduct(e) {
    e.preventDefault();
    const form = $('product-form');
    clearFieldErrors(form);
    form.querySelectorAll('.field-error').forEach(n => n.remove());
    const status = $('product-form-status');
    setFormStatus(status, '', '');
    const v = (name) => (form.elements[name] ? form.elements[name].value.trim() : '');
    const data = {
      id: v('id'), name: v('name'), subtitle: v('subtitle'), description: v('description'), fabric: v('fabric'),
      category: v('category'), status: v('status'), sizes: [...form.querySelectorAll('#pf-sizes input:checked')].map(i => i.value),
      price: v('price'), originalPrice: v('originalPrice'), costPrice: v('costPrice'), stock: v('stock'),
      recommendedSize: v('recommendedSize'), image: v('image'), arSilhouette: v('arSilhouette'), arImage: v('arImage'),
      gallery: v('gallery').split(/\n+/).map(s => s.trim()).filter(Boolean),
      colors: v('colors').split(',').map(s => s.trim()).filter(Boolean)
    };
    const errors = validateProductForm(data);
    if (Object.keys(errors).length) {
      showProductErrors(form, errors);
      setFormStatus(status, 'error', 'Please correct the highlighted fields.');
      return;
    }
    const btn = $('product-form-submit');
    setBusy(btn, true, 'Saving...');
    try {
      let saved;
      if (editing) {
        data.expectedUpdatedAt = editing.updatedAt;
        delete data.id;
        saved = (await mApi(`/merchant/products/${encodeURIComponent(editing.id)}`, { method: 'PUT', body: data })).product;
      } else {
        saved = (await mApi('/merchant/products', { method: 'POST', body: data })).product;
      }
      $('product-dialog').close();
      showToast(`${editing ? 'Saved changes to' : 'Added'} ${saved.name}${saved.status === 'draft' ? ' (draft, hidden from shop)' : saved.status === 'out_of_stock' ? ' (shown as out of stock)' : ' (live in the shop)'}.`);
      await Promise.all([loadProducts(), loadSummary()]);
    } catch (err) {
      if (err.data && err.data.fields) showProductErrors(form, err.data.fields);
      setFormStatus(status, 'error', err.status === 409 ? `${err.message}` : `Not saved: ${err.message}`);
    } finally {
      setBusy(btn, false);
    }
  }

  /* ---------------------------------------------------------------- Inventory */
  function bindInventory() {
    $('inventory-filter').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-stock-filter]');
      if (!chip) return;
      $('inventory-filter').querySelectorAll('.chip').forEach(c => { c.classList.toggle('active', c === chip); c.setAttribute('aria-pressed', String(c === chip)); });
      state.stockFilter = chip.getAttribute('data-stock-filter');
      renderInventory();
    });
    $('inventory-body').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-save-field]');
      if (btn) saveInventoryField(btn);
      const step = e.target.closest('[data-stock-step]');
      if (step) adjustStock(step);
    });
    $('inventory-body').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !e.target.matches('input[data-field]')) return;
      e.preventDefault();
      const btn = e.target.closest('.inline-edit').querySelector('[data-save-field]');
      if (btn) saveInventoryField(btn);
    });
  }

  function renderInventory() {
    const body = $('inventory-body');
    body.textContent = '';
    if (!state.products.length) { body.appendChild(emptyRow(4, 'No products yet. Add a product to start tracking inventory.')); return; }
    const rows = state.products.filter(p => !state.stockFilter || p.stockStatus === state.stockFilter);
    if (!rows.length) { body.appendChild(emptyRow(4, 'No products at this stock level.')); return; }
    if (state.me) $('inventory-threshold-note').textContent = `Low stock means ${state.me.store.lowStockThreshold} units or fewer (change it in Store Settings).`;
    rows.forEach(p => body.appendChild(el('tr', { 'data-product-id': p.id }, [
      el('td', { 'data-label': 'Product' }, [productThumb(p), p.status !== 'active' ? badge(PRODUCT_STATUS_BADGE[p.status], PRODUCT_STATUS_LABEL[p.status]) : null]),
      el('td', { 'data-label': 'Stock level' }, stockPill(p)),
      el('td', { 'data-label': 'Selling price ($)' }, inlineEditor(p, 'price', p.price.toFixed(2), 'decimal')),
      el('td', { 'data-label': 'Available quantity' }, inlineEditor(p, 'stock', String(p.stock), 'numeric'))
    ])));
  }

  function inlineEditor(p, field, value, mode) {
    const id = `inv-${field}-${p.id}`;
    const step = (delta) => el('button', { type: 'button', class: 'stepper-btn', 'data-stock-step': String(delta), 'data-product-id': p.id,
      'aria-label': `${delta > 0 ? 'Add one to' : 'Remove one from'} stock of ${p.name}`, disabled: delta < 0 && p.stock <= 0 ? true : null }, delta > 0 ? '+' : '−');
    return el('div', { class: 'inline-edit' }, [
      el('label', { for: id, class: 'visually-hidden' }, `${field === 'price' ? 'Selling price' : 'Available quantity'} for ${p.name}`),
      field === 'stock' ? step(-1) : null,
      el('input', { id, class: 'form-input', 'data-field': field, value, inputmode: mode, autocomplete: 'off', size: field === 'stock' ? '5' : '8' }),
      field === 'stock' ? step(1) : null,
      el('button', { type: 'button', class: 'btn btn-outline btn-sm', 'data-save-field': field, 'data-product-id': p.id }, 'Save')
    ]);
  }

  async function adjustStock(btn) {
    const product = state.products.find(p => p.id === btn.getAttribute('data-product-id'));
    const delta = Number(btn.getAttribute('data-stock-step'));
    const wrap = btn.closest('.inline-edit');
    wrap.querySelectorAll('.field-error').forEach(n => n.remove());
    if (!product || btn.disabled) return;
    wrap.querySelectorAll('button').forEach(b => { b.disabled = true; });
    try {
      const { product: saved } = await mApi(`/merchant/products/${encodeURIComponent(product.id)}/stock`, { method: 'POST', body: { delta } });
      Object.assign(product, saved);
      showToast(`${saved.name}: ${saved.stock} in stock`);
      renderInventory();
      renderProducts();
      loadSummary();
      const again = document.querySelector(`#inventory-body tr[data-product-id="${CSS.escape(product.id)}"] [data-stock-step="${delta}"]`);
      if (again && !again.disabled) again.focus();
    } catch (err) {
      wrap.querySelectorAll('button').forEach(b => { b.disabled = false; });
      wrap.appendChild(el('p', { class: 'field-error', role: 'alert' }, err.data && err.data.fields && err.data.fields.stock ? err.data.fields.stock : err.message));
    }
  }

  async function saveInventoryField(btn) {
    const field = btn.getAttribute('data-save-field');
    const product = state.products.find(p => p.id === btn.getAttribute('data-product-id'));
    const wrap = btn.closest('.inline-edit');
    const input = wrap.querySelector('input');
    wrap.querySelectorAll('.field-error').forEach(n => n.remove());
    input.classList.remove('is-invalid');
    const raw = input.value.trim();
    const fail = (msg) => {
      input.classList.add('is-invalid');
      input.setAttribute('aria-invalid', 'true');
      wrap.appendChild(el('p', { class: 'field-error', role: 'alert' }, msg));
    };
    if (field === 'price' && (!/^\d{1,7}(\.\d{1,2})?$/.test(raw) || Number(raw) < 0.5)) return fail('Enter a price of at least 0.50 (e.g. 129.99).');
    if (field === 'price' && product.originalPrice && Number(raw) >= product.originalPrice) return fail(`Must be below the compare-at price (${money(product.originalPrice)}).`);
    if (field === 'stock' && !/^\d{1,6}$/.test(raw)) return fail('Enter a whole number of 0 or more.');
    input.removeAttribute('aria-invalid');
    setBusy(btn, true, 'Saving');
    try {
      const { product: saved } = await mApi(`/merchant/products/${encodeURIComponent(product.id)}`, {
        method: 'PATCH', body: { [field]: raw, expectedUpdatedAt: product.updatedAt }
      });
      Object.assign(product, saved);
      showToast(field === 'price' ? `${saved.name}: price is now ${money(saved.price)}` : `${saved.name}: ${saved.stock} in stock`);
      renderInventory();
      renderProducts();
      loadSummary();
    } catch (err) {
      setBusy(btn, false);
      fail(err.data && err.data.fields && err.data.fields[field] ? err.data.fields[field] : err.message);
      if (err.status === 409) loadProducts();
    }
  }

  /* ---------------------------------------------------------------- Orders */
  let orderTimer = null;
  function bindOrders() {
    $('order-search').addEventListener('input', () => { clearTimeout(orderTimer); orderTimer = setTimeout(loadOrders, 250); });
    $('order-filter-status').addEventListener('change', loadOrders);
    $('order-filter-payment').addEventListener('change', loadOrders);
    const open = (e) => {
      const btn = e.target.closest('[data-order-id]');
      if (btn) openOrder(btn.getAttribute('data-order-id'));
    };
    $('orders-body').addEventListener('click', open);
    $('overview-orders-body').addEventListener('click', open);
    $('payments-body').addEventListener('click', open);
  }

  async function loadOrders() {
    const params = new URLSearchParams();
    if ($('order-search').value.trim()) params.set('q', $('order-search').value.trim());
    if ($('order-filter-status').value) params.set('status', $('order-filter-status').value);
    if ($('order-filter-payment').value) params.set('payment', $('order-filter-payment').value);
    const filtered = params.toString() !== '';
    try {
      const { orders } = await mApi(`/merchant/orders${filtered ? '?' + params : ''}`);
      if (!filtered) state.orders = orders;
      renderOrders(orders, filtered);
      if (!filtered) renderOverviewOrders(orders);
    } catch (err) {
      $('orders-body').replaceChildren(emptyRow(8, `Could not load orders: ${err.message}`));
    }
  }

  function orderBadges(o) {
    return [badge(PAY_BADGE[o.paymentStatus], PAY_LABEL[o.paymentStatus]), o.isDemo ? badge('badge-warning', 'Demo') : null];
  }

  function renderOverviewOrders(orders) {
    const body = $('overview-orders-body');
    body.textContent = '';
    if (!orders.length) { body.appendChild(emptyRow(5, 'No orders yet. Orders appear here when customers check out.')); return; }
    orders.slice(0, 6).forEach(o => body.appendChild(el('tr', {}, [
      el('td', { 'data-label': 'Order' }, el('button', { type: 'button', class: 'link-button', 'data-order-id': o.id }, o.id)),
      el('td', { 'data-label': 'Date' }, formatDate(o.createdAt)),
      el('td', { 'data-label': 'Total' }, el('strong', {}, money(o.total))),
      el('td', { 'data-label': 'Payment' }, orderBadges(o)),
      el('td', { 'data-label': 'Status' }, badge(ORDER_BADGE[o.status], ORDER_LABEL[o.status]))
    ])));
  }

  function renderOrders(orders, filtered) {
    const body = $('orders-body');
    body.textContent = '';
    if (!orders.length) {
      body.appendChild(emptyRow(8, filtered ? 'No orders match these filters.' : 'No orders yet. Orders appear here once customers check out.'));
      return;
    }
    orders.forEach(o => body.appendChild(el('tr', {}, [
      el('td', { 'data-label': 'Order' }, el('strong', {}, o.id)),
      el('td', { 'data-label': 'Date' }, dateTime(o.createdAt)),
      el('td', { 'data-label': 'Customer' }, [el('div', {}, o.customerRef), el('div', { class: 'text-muted-sm' }, `${o.customer.firstName} • ${o.customer.city}`)]),
      el('td', { 'data-label': 'Items' }, o.items.map(i => el('div', { class: 'text-muted-sm' }, `${i.qty} × ${i.name} (${i.size})`))),
      el('td', { 'data-label': 'Total' }, el('strong', {}, money(o.total))),
      el('td', { 'data-label': 'Payment' }, orderBadges(o)),
      el('td', { 'data-label': 'Status' }, badge(ORDER_BADGE[o.status], ORDER_LABEL[o.status])),
      el('td', { 'data-label': 'Actions', class: 'cell-actions' }, el('button', { type: 'button', class: 'btn btn-outline btn-sm', 'data-order-id': o.id }, 'Details'))
    ])));
  }

  async function openOrder(id) {
    const dialog = $('order-dialog');
    setFormStatus($('order-dialog-status'), '', '');
    $('order-dialog-title').textContent = `Order ${id}`;
    $('order-dialog-body').replaceChildren(el('p', { class: 'loading-line' }, 'Loading order...'));
    $('order-dialog-actions').textContent = '';
    if (!dialog.open) dialog.showModal();
    try {
      const { order } = await mApi(`/merchant/orders/${encodeURIComponent(id)}`);
      renderOrderDetail(order);
    } catch (err) {
      setFormStatus($('order-dialog-status'), 'error', err.message);
    }
  }

  function renderOrderDetail(o) {
    const pay = o.payment || {};
    const row = (label, value) => el('div', { class: 'summary-row' }, [el('span', {}, label), el('strong', {}, value)]);
    const body = $('order-dialog-body');
    body.replaceChildren(
      el('div', { class: 'order-detail-badges' }, [badge(ORDER_BADGE[o.status], ORDER_LABEL[o.status]), ...orderBadges(o)]),
      el('p', { class: 'text-muted-sm' }, `Placed ${dateTime(o.createdAt)} • Customer ${o.customerRef}`),
      el('h3', { class: 'detail-heading' }, 'Items'),
      el('ul', { class: 'detail-items' }, o.items.map(i => el('li', {}, [
        el('span', {}, `${i.qty} × ${i.name} (${i.size})`), el('span', {}, money(i.unitPrice * i.qty))
      ]))),
      row('Subtotal', money(o.subtotal)),
      o.discount ? row(`Discount${o.promoCode ? ` (${o.promoCode})` : ''}`, `−${money(o.discount)}`) : null,
      row('Shipping', o.shipping ? money(o.shipping) : 'Free'),
      row('Tax', money(o.tax)),
      el('div', { class: 'summary-row total' }, [el('span', {}, 'Total'), el('strong', {}, money(o.total))]),
      el('h3', { class: 'detail-heading' }, 'Ship to'),
      el('p', {}, [o.shipTo.name, el('br'), o.shipTo.address, el('br'), `${o.shipTo.city}, ${o.shipTo.state} ${o.shipTo.zip}`]),
      el('p', { class: 'text-muted-sm' }, `Contact: ${o.shipTo.email} • ${o.shipTo.phone}`),
      el('h3', { class: 'detail-heading' }, 'Payment'),
      el('p', {}, [
        `${pay.provider === 'demo' ? 'Demo simulator (no money moved)' : `Stripe ${pay.mode} mode`} • ${PAY_LABEL[pay.status] || '—'}`, el('br'),
        `Reference: ${pay.provider_ref || 'none yet'}`, el('br'),
        pay.paid_at ? `Paid ${dateTime(pay.paid_at)}` : 'Not paid', pay.refund_ref ? [el('br'), `Refund: ${pay.refund_ref}${pay.refunded_at ? ` (${dateTime(pay.refunded_at)})` : ''}`] : null,
        pay.failure_reason ? [el('br'), `Note: ${pay.failure_reason}`] : null
      ].flat()),
      el('h3', { class: 'detail-heading' }, 'History'),
      el('ul', { class: 'activity-list' }, o.history.map(h => el('li', {}, [
        el('span', { class: 'activity-action' }, ACTION_LABEL[h.action] || h.action),
        h.details && h.details.to ? el('span', { class: 'activity-entity' }, `${h.details.from} → ${h.details.to}`) : null,
        el('time', { datetime: h.at }, dateTime(h.at))
      ])))
    );

    const actions = $('order-dialog-actions');
    actions.textContent = '';
    const transitionLabel = { processing: 'Mark as processing', shipped: 'Mark as shipped', delivered: 'Mark as delivered', cancelled: 'Cancel order' };
    o.allowedTransitions.forEach(next => {
      const btn = el('button', { type: 'button', class: `btn btn-sm ${next === 'cancelled' ? 'btn-danger-outline' : 'btn-primary'}` }, transitionLabel[next] || next);
      btn.addEventListener('click', () => updateOrderStatus(o, next, btn));
      actions.appendChild(btn);
    });
    if (o.paymentStatus === 'paid') {
      const btn = el('button', { type: 'button', class: 'btn btn-sm btn-danger-outline' }, o.isDemo ? 'Refund (demo)' : 'Refund payment');
      btn.addEventListener('click', () => refundOrder(o, btn));
      actions.appendChild(btn);
    }
    if (!actions.children.length) actions.appendChild(el('p', { class: 'text-muted-sm' }, o.paymentStatus === 'pending' ? 'Waiting for the customer’s payment to be confirmed.' : 'No further actions for this order.'));
    const close = el('button', { type: 'button', class: 'btn btn-outline btn-sm' }, 'Close');
    close.addEventListener('click', () => $('order-dialog').close());
    actions.appendChild(close);
  }

  async function updateOrderStatus(order, next, btn) {
    if (next === 'cancelled') {
      const ok = await confirmDialog(`Cancel order ${order.id}?`, 'Reserved items go back into stock. This cannot be undone.', 'Cancel order');
      if (!ok) return;
    }
    setBusy(btn, true, 'Saving...');
    try {
      const { order: updated } = await mApi(`/merchant/orders/${encodeURIComponent(order.id)}`, { method: 'PATCH', body: { status: next } });
      renderOrderDetail(updated);
      setFormStatus($('order-dialog-status'), 'success', `Order is now ${ORDER_LABEL[updated.status].toLowerCase()}.`);
      loadOrders(); loadSummary(); if (next === 'cancelled') loadProducts();
    } catch (err) {
      setBusy(btn, false);
      setFormStatus($('order-dialog-status'), 'error', err.message);
    }
  }

  async function refundOrder(order, btn) {
    const ok = await confirmDialog(`Refund ${money(order.total)} for ${order.id}?`,
      order.isDemo ? 'This is a demo order: the refund is simulated and no money moves.' : 'The full amount is refunded to the customer through the payment provider.', 'Refund');
    if (!ok) return;
    setBusy(btn, true, 'Refunding...');
    try {
      const { order: updated } = await mApi(`/merchant/orders/${encodeURIComponent(order.id)}/refund`, { method: 'POST' });
      renderOrderDetail(updated);
      setFormStatus($('order-dialog-status'), 'success', updated.paymentStatus === 'refunded' ? 'Refund completed.' : 'Refund requested; waiting for the provider to confirm.');
      loadOrders(); loadSummary(); loadPayments();
    } catch (err) {
      setBusy(btn, false);
      setFormStatus($('order-dialog-status'), 'error', err.message);
    }
  }

  /* ---------------------------------------------------------------- Payments */
  let paymentTimer = null;
  function bindPayments() {
    $('payment-search').addEventListener('input', () => { clearTimeout(paymentTimer); paymentTimer = setTimeout(loadPayments, 250); });
    $('payment-filter-status').addEventListener('change', loadPayments);
  }

  async function loadPayments() {
    const params = new URLSearchParams();
    if ($('payment-search').value.trim()) params.set('q', $('payment-search').value.trim());
    if ($('payment-filter-status').value) params.set('status', $('payment-filter-status').value);
    const body = $('payments-body');
    try {
      const { payments } = await mApi(`/merchant/payments${params.toString() ? '?' + params : ''}`);
      body.textContent = '';
      if (!payments.length) { body.appendChild(emptyRow(7, params.toString() ? 'No payments match these filters.' : 'No payment records yet.')); return; }
      payments.forEach(p => body.appendChild(el('tr', {}, [
        el('td', { 'data-label': 'Reference' }, el('code', { class: 'ref-code' }, p.reference || '— (not paid)')),
        el('td', { 'data-label': 'Order' }, el('button', { type: 'button', class: 'link-button', 'data-order-id': p.orderId }, p.orderId)),
        el('td', { 'data-label': 'Amount' }, el('strong', {}, `${money(p.amount)} ${p.currency.toUpperCase()}`)),
        el('td', { 'data-label': 'Status' }, [badge(PAY_BADGE[p.status], PAY_LABEL[p.status]), p.failureReason ? el('div', { class: 'text-muted-sm' }, p.failureReason) : null]),
        el('td', { 'data-label': 'Paid' }, p.paidAt ? dateTime(p.paidAt) : '—'),
        el('td', { 'data-label': 'Refund' }, p.refundRef ? [el('code', { class: 'ref-code' }, p.refundRef), el('div', { class: 'text-muted-sm' }, p.refundedAt ? dateTime(p.refundedAt) : 'pending')] : '—'),
        el('td', { 'data-label': 'Mode' }, badge(p.mode === 'live' ? 'badge-success' : 'badge-warning', p.mode === 'demo' ? 'Demo' : p.mode === 'test' ? 'Test' : 'Live'))
      ])));
    } catch (err) {
      body.replaceChildren(emptyRow(7, `Could not load payments: ${err.message}`));
    }
  }

  /* ---------------------------------------------------------------- Sales reports */
  const MODE_LABEL = { demo: 'Demo (simulated) payments', test: 'Stripe test payments', live: 'Live payments' };
  function bindReports() {
    $('report-days').addEventListener('change', loadReports);
    $('report-mode').addEventListener('change', loadReports);
  }

  async function loadReports() {
    const status = $('report-status');
    const params = new URLSearchParams({ days: $('report-days').value });
    if ($('report-mode').value) params.set('mode', $('report-mode').value);
    setFormStatus(status, 'info', 'Loading report...');
    let r;
    try {
      r = await mApi(`/merchant/reports?${params}`);
    } catch (err) {
      setFormStatus(status, 'error', `Could not load the report: ${err.message}`);
      return;
    }
    setFormStatus(status, '', '');
    const modeSelect = $('report-mode');
    if (modeSelect.options.length !== r.availableModes.length) {
      modeSelect.replaceChildren(...r.availableModes.map(m => el('option', { value: m }, MODE_LABEL[m] || m)));
    }
    modeSelect.value = r.mode;
    const t = r.totals;
    const tag = r.mode === 'demo' ? ' • DEMO, no real money' : r.mode === 'test' ? ' • test mode' : '';
    $('rep-gross').textContent = money(t.gross);
    $('rep-gross-note').textContent = `Incl. ${money(t.shipping)} shipping, ${money(t.tax)} tax${tag}`;
    $('rep-orders').textContent = String(t.orders);
    $('rep-orders-note').textContent = t.orders ? `Average order ${money(t.averageOrder)}` : 'No paid orders in this period';
    $('rep-units').textContent = String(t.units);
    $('rep-units-note').textContent = `Item revenue ${money(t.itemRevenue)} after ${money(t.discounts)} discounts`;
    $('rep-refunds').textContent = money(t.refunds.amount);
    $('rep-refunds-note').textContent = `${t.refunds.count} refunded order(s)`;

    const chart = $('rep-daily');
    chart.textContent = '';
    if (!r.daily.length) {
      chart.appendChild(el('p', { class: 'table-empty' }, 'No paid orders in this period yet.'));
    } else {
      const max = Math.max(...r.daily.map(d => d.gross)) || 1;
      r.daily.forEach(d => chart.appendChild(el('div', { class: 'report-bar-row' }, [
        el('span', { class: 'report-bar-label' }, formatDate(d.day + 'T12:00:00Z')),
        el('span', { class: 'report-bar-track' }, el('span', { class: 'report-bar', style: `width: ${Math.max(2, Math.round((d.gross / max) * 100))}%` })),
        el('span', { class: 'report-bar-value' }, `${money(d.gross)} • ${d.orders} order${d.orders === 1 ? '' : 's'}`)
      ])));
    }
    const fill = (id, rows, label) => {
      const body = $(id);
      body.textContent = '';
      if (!rows.length) { body.appendChild(emptyRow(3, 'No sales in this period.')); return; }
      rows.forEach(x => body.appendChild(el('tr', {}, [
        el('td', { 'data-label': label }, x.name || x.category),
        el('td', { 'data-label': 'Units' }, String(x.units)),
        el('td', { 'data-label': 'Revenue' }, el('strong', {}, money(x.revenue)))
      ])));
    };
    fill('rep-top-body', r.topProducts, 'Product');
    fill('rep-cat-body', r.byCategory, 'Category');
  }

  /* ---------------------------------------------------------------- Store settings */
  function fillSettings() {
    const st = state.me.store;
    $('st-name').value = st.name;
    $('st-email').value = st.supportEmail || '';
    $('st-threshold').value = String(st.lowStockThreshold);
    $('st-default-status').value = st.defaultProductStatus;
    const p = state.me.payments;
    $('st-payments-note').textContent = p.provider === 'demo'
      ? 'Demo mode: no payment provider is configured, so checkout uses a labelled simulator and no money moves. Payment keys are set on the server (.env), never in the browser; see README.'
      : `Stripe (${p.mode} mode), configured on the server. Keys are never shown in the browser.`;
  }

  function bindSettings() {
    $('settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = $('settings-form');
      const status = $('settings-status');
      clearFieldErrors(form);
      form.querySelectorAll('.field-error').forEach(n => n.remove());
      const data = { name: $('st-name').value.trim(), supportEmail: $('st-email').value.trim(), lowStockThreshold: $('st-threshold').value.trim(), defaultProductStatus: $('st-default-status').value };
      const errors = {};
      if (data.name.length < 2) errors.name = 'Store name must be at least 2 characters.';
      if (data.supportEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.supportEmail)) errors.supportEmail = 'Enter a valid email address or leave it empty.';
      if (!/^\d{1,4}$/.test(data.lowStockThreshold) || Number(data.lowStockThreshold) > 1000) errors.lowStockThreshold = 'Enter a whole number from 0 to 1000.';
      if (Object.keys(errors).length) { showFieldErrors(form, errors); setFormStatus(status, 'error', 'Please correct the highlighted fields.'); return; }
      const btn = $('settings-submit');
      setBusy(btn, true, 'Saving...');
      try {
        const { store } = await mApi('/merchant/settings', { method: 'PUT', body: data });
        state.me.store = store;
        $('merchant-store-name').textContent = store.name;
        fillSettings();
        setFormStatus(status, 'success', 'Settings saved.');
        await Promise.all([loadProducts(), loadSummary()]);
      } catch (err) {
        if (err.data && err.data.fields) showFieldErrors(form, err.data.fields);
        setFormStatus(status, 'error', `Not saved: ${err.message}`);
      } finally {
        setBusy(btn, false);
      }
    });
  }

  /* ---------------------------------------------------------------- Account */
  function fillAccount() {
    $('acct-name').textContent = state.me.account.name;
    $('acct-email').textContent = state.me.account.email;
    $('pw-username').value = state.me.account.email;
    $('acct-session-note').textContent = `For security you are signed out after ${state.me.sessionIdleMinutes} minutes without activity.`;
  }

  function bindAccount() {
    $('btn-logout-all').addEventListener('click', async () => {
      const ok = await confirmDialog('Sign out on all devices?', 'Every browser signed in to this merchant account, including this one, will need to sign in again.', 'Sign out everywhere');
      if (!ok) return;
      try {
        await mApi('/merchant/account/logout-all', { method: 'POST' });
        window.location.replace('owner-login.html?reason=signedout');
      } catch (err) { showToast(`Could not sign out: ${err.message}`); }
    });
    $('password-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = $('password-form');
      const status = $('password-status');
      clearFieldErrors(form);
      form.querySelectorAll('.field-error').forEach(n => n.remove());
      const current = $('pw-current').value;
      const next = $('pw-new').value;
      const errors = {};
      if (!current) errors.currentPassword = 'Enter your current password.';
      if (next.length < 12 || !/\d/.test(next) || !/[A-Z!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(next)) errors.newPassword = 'Use at least 12 characters with a number and an uppercase letter or symbol.';
      if (next !== $('pw-confirm').value) errors.confirmPassword = 'The passwords do not match.';
      if (Object.keys(errors).length) { showFieldErrors(form, errors); setFormStatus(status, 'error', 'Please correct the highlighted fields.'); return; }
      const btn = $('password-submit');
      setBusy(btn, true, 'Updating...');
      try {
        await mApi('/merchant/account/password', { method: 'POST', body: { currentPassword: current, newPassword: next } });
        form.reset();
        $('pw-username').value = state.me.account.email;
        setFormStatus(status, 'success', 'Password changed. Other devices have been signed out.');
      } catch (err) {
        if (err.data && err.data.fields) showFieldErrors(form, err.data.fields);
        setFormStatus(status, 'error', `Not changed: ${err.message}`);
      } finally {
        setBusy(btn, false);
      }
    });
  }

  /* ---------------------------------------------------------------- Dialog helpers */
  function bindDialogs() {
    document.querySelectorAll('dialog [data-close-dialog]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
  }

  function confirmDialog(title, message, okLabel) {
    const dialog = $('confirm-dialog');
    $('confirm-title').textContent = title;
    $('confirm-message').textContent = message;
    $('confirm-ok').textContent = okLabel || 'Confirm';
    return new Promise((resolve) => {
      const done = (value) => {
        $('confirm-ok').removeEventListener('click', onOk);
        $('confirm-cancel').removeEventListener('click', onCancel);
        dialog.removeEventListener('cancel', onCancel);
        if (dialog.open) dialog.close();
        resolve(value);
      };
      const onOk = () => done(true);
      const onCancel = (e) => { if (e) e.preventDefault(); done(false); };
      $('confirm-ok').addEventListener('click', onOk);
      $('confirm-cancel').addEventListener('click', onCancel);
      dialog.addEventListener('cancel', onCancel);
      dialog.showModal();
      $('confirm-cancel').focus();
    });
  }
})();

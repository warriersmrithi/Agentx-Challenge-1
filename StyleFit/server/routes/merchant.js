'use strict';
/**
 * Merchant API. Every route requires a merchant session (checked server-side from the users
 * table) and every query is scoped to req.user.merchant_id, so a merchant can never read or
 * change another merchant's products, orders or payments.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const { transaction, audit } = require('../db');
const { hashPassword, verifyPassword, passwordProblems } = require('../auth');
const { toMerchantProduct } = require('../catalog');
const { validateProduct, ValidationError, PRODUCT_STATUSES, ORDER_STATUSES, PAYMENT_STATUSES, CATEGORIES, AR_SILHOUETTES, str, clean } = require('../validate');
const { STATUS_TRANSITIONS } = require('../orders');

const cents = (n) => n / 100;

/** Identifies JPEG/PNG/WebP from the file's bytes; the browser-supplied MIME type is not trusted. */
function sniffImage(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

const maskEmail = (e) => {
  const [local, domain] = String(e).split('@');
  return domain ? `${local.slice(0, 1)}${'*'.repeat(Math.max(2, Math.min(6, local.length - 1)))}@${domain}` : '***';
};
const maskPhone = (p) => { const d = String(p).replace(/\D/g, ''); return d.length > 4 ? `•••• ${d.slice(-4)}` : '••••'; };

function merchantRoutes({ db, config, auth, orders, payments, uploadDir }) {
  const router = express.Router();
  router.use(auth.requireMerchant);
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  const mid = (req) => req.user.merchant_id;
  const ownProduct = (req, id) => db.prepare(`SELECT p.*, m.low_stock_threshold FROM products p JOIN merchants m ON m.id = p.merchant_id
    WHERE p.id = ? AND p.merchant_id = ? AND p.deleted_at IS NULL`).get(String(id), mid(req));
  const storeRow = (req) => db.prepare('SELECT * FROM merchants WHERE id = ?').get(mid(req));
  const storeSettings = (m) => ({ id: m.id, name: m.store_name, supportEmail: m.support_email || '', lowStockThreshold: m.low_stock_threshold,
    defaultProductStatus: m.default_product_status });

  router.get('/me', (req, res) => {
    const store = storeRow(req);
    res.json({
      store: storeSettings(store),
      account: { name: req.user.name, email: req.user.email },
      options: { categories: CATEGORIES, arSilhouettes: AR_SILHOUETTES, productStatuses: PRODUCT_STATUSES, orderStatuses: ORDER_STATUSES, paymentStatuses: PAYMENT_STATUSES, transitions: STATUS_TRANSITIONS },
      payments: { provider: payments.name, mode: payments.mode },
      sessionIdleMinutes: config.session.merchantIdleMinutes
    });
  });

  /* ------------------------------------------------------------------ Products */
  router.get('/products', (req, res) => {
    const rows = db.prepare(`SELECT p.*, m.low_stock_threshold FROM products p JOIN merchants m ON m.id = p.merchant_id
      WHERE p.merchant_id = ? AND p.deleted_at IS NULL ORDER BY p.created_at DESC, p.rowid DESC`).all(mid(req));
    res.json({ products: rows.map(toMerchantProduct) });
  });

  router.post('/products', (req, res, next) => {
    try {
      const body = Object.assign({}, req.body || {});
      if (!str(body.status)) body.status = storeRow(req).default_product_status;
      const v = validateProduct(body);
      if (!v.sizes) v.sizes = ['XS', 'S', 'M', 'L', 'XL'];
      if (db.prepare('SELECT 1 FROM products WHERE id = ?').get(v.id)) {
        throw new ValidationError({ id: 'This product ID / SKU is already in use (IDs of deleted products stay reserved).' });
      }
      db.prepare(`INSERT INTO products (id, merchant_id, name, subtitle, description, fabric, category, sizes, price_cents, original_price_cents,
        cost_cents, stock, status, colors, image, gallery, recommended_size, ar_silhouette, ar_image) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(v.id, mid(req), v.name, v.subtitle || '', v.description, v.fabric || '', v.category, JSON.stringify(v.sizes), v.price_cents,
          v.original_price_cents ?? null, v.cost_cents ?? null, v.stock, v.status || 'active', JSON.stringify(v.colors || []), v.image, JSON.stringify(v.gallery || []),
          v.recommended_size ?? null, v.ar_silhouette ?? null, v.ar_image ?? null);
      audit(db, { actorUserId: req.user.id, merchantId: mid(req), action: 'product.created', entity: 'product', entityId: v.id,
        details: { price_cents: v.price_cents, stock: v.stock, status: v.status || 'active' } });
      res.status(201).json({ product: toMerchantProduct(ownProduct(req, v.id)) });
    } catch (err) { next(err); }
  });

  const COLUMN_FOR = { name: 'name', subtitle: 'subtitle', description: 'description', fabric: 'fabric', category: 'category', sizes: 'sizes',
    price_cents: 'price_cents', original_price_cents: 'original_price_cents', cost_cents: 'cost_cents', stock: 'stock', status: 'status', colors: 'colors',
    image: 'image', gallery: 'gallery', recommended_size: 'recommended_size', ar_silhouette: 'ar_silhouette', ar_image: 'ar_image' };

  function updateProduct(req, res, next, partial) {
    try {
      const body = Object.assign({}, req.body || {});
      delete body.id; // IDs are immutable: carts, orders and AR links refer to them.
      const v = validateProduct(body, { partial, withId: false });
      const result = transaction(db, () => {
        const before = ownProduct(req, req.params.id);
        if (!before) return null;
        if (body.expectedUpdatedAt && body.expectedUpdatedAt !== before.updated_at) {
          throw Object.assign(new Error('This product was changed elsewhere. Reload it and try again.'), { status: 409 });
        }
        const sets = [];
        const vals = [];
        for (const [k, col] of Object.entries(COLUMN_FOR)) {
          if (!(k in v)) continue;
          sets.push(`${col} = ?`);
          vals.push(k === 'sizes' || k === 'gallery' || k === 'colors' ? JSON.stringify(v[k]) : v[k]);
        }
        if (!sets.length) throw new ValidationError({}, 'Nothing to update.');
        if ('original_price_cents' in v === false && 'price_cents' in v && before.original_price_cents != null && before.original_price_cents <= v.price_cents) {
          throw new ValidationError({ price: 'Price must stay below the compare-at price, or clear the compare-at price first.' });
        }
        if ('recommended_size' in v === false && v.sizes && before.recommended_size && !v.sizes.includes(before.recommended_size)) {
          sets.push('recommended_size = ?'); vals.push(null);
        }
        db.prepare(`UPDATE products SET ${sets.join(', ')}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND merchant_id = ?`)
          .run(...vals, before.id, mid(req));
        const after = ownProduct(req, before.id);
        const changes = {};
        for (const col of ['name', 'price_cents', 'stock', 'status', 'category', 'cost_cents', 'original_price_cents', 'image']) {
          if (before[col] !== after[col]) changes[col] = { from: before[col], to: after[col] };
        }
        audit(db, { actorUserId: req.user.id, merchantId: mid(req), action: 'product.updated', entity: 'product', entityId: before.id, details: changes });
        return after;
      });
      if (!result) return res.status(404).json({ error: 'Product not found.' });
      res.json({ product: toMerchantProduct(result) });
    } catch (err) { next(err); }
  }

  router.put('/products/:id', (req, res, next) => updateProduct(req, res, next, false));
  router.patch('/products/:id', (req, res, next) => updateProduct(req, res, next, true));

  // Relative stock change (+/- buttons). Applied atomically so it can't race with checkout reservations.
  router.post('/products/:id/stock', (req, res, next) => {
    try {
      const delta = Number(req.body && req.body.delta);
      if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 10000) throw new ValidationError({ stock: 'Adjust by a whole number between -10000 and 10000.' });
      const p = ownProduct(req, req.params.id);
      if (!p) return res.status(404).json({ error: 'Product not found.' });
      const r = db.prepare(`UPDATE products SET stock = stock + ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ? AND merchant_id = ? AND deleted_at IS NULL AND stock + ? BETWEEN 0 AND 100000`).run(delta, p.id, mid(req), delta);
      if (!r.changes) {
        const now = ownProduct(req, p.id);
        throw new ValidationError({ stock: `Stock cannot go below 0 (currently ${now ? now.stock : p.stock}).` });
      }
      const after = ownProduct(req, p.id);
      audit(db, { actorUserId: req.user.id, merchantId: mid(req), action: 'product.updated', entity: 'product', entityId: p.id, details: { stock: { from: after.stock - delta, to: after.stock } } });
      res.json({ product: toMerchantProduct(after) });
    } catch (err) { next(err); }
  });

  router.delete('/products/:id', (req, res) => {
    const p = ownProduct(req, req.params.id);
    if (!p) return res.status(404).json({ error: 'Product not found.' });
    // Soft delete: past orders keep their snapshot and the ID stays reserved.
    db.prepare("UPDATE products SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), status = 'draft', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND merchant_id = ?").run(p.id, mid(req));
    audit(db, { actorUserId: req.user.id, merchantId: mid(req), action: 'product.deleted', entity: 'product', entityId: p.id, details: { name: p.name, stock: p.stock } });
    res.json({ ok: true });
  });

  /* ------------------------------------------------------------------ Image upload */
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.uploads.maxBytes, files: 1, fields: 0 } });
  router.post('/uploads', (req, res, next) => {
    upload.single('image')(req, res, (err) => {
      if (err) {
        const msg = err.code === 'LIMIT_FILE_SIZE' ? `Image is too large (max ${Math.round(config.uploads.maxBytes / 1024 / 1024)} MB).` : 'Upload failed. Send one image file in the "image" field.';
        return res.status(400).json({ error: msg, fields: { image: msg } });
      }
      if (!req.file) return res.status(400).json({ error: 'Choose an image to upload.', fields: { image: 'Choose an image to upload.' } });
      const ext = sniffImage(req.file.buffer);
      if (!ext) return res.status(400).json({ error: 'Only JPEG, PNG or WebP images are accepted.', fields: { image: 'Only JPEG, PNG or WebP images are accepted.' } });
      const name = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
      try {
        fs.mkdirSync(uploadDir, { recursive: true });
        fs.writeFileSync(path.join(uploadDir, name), req.file.buffer, { flag: 'wx' });
      } catch (e) { return next(e); }
      audit(db, { actorUserId: req.user.id, merchantId: mid(req), action: 'upload.created', entity: 'upload', entityId: name, details: { bytes: req.file.size } });
      res.status(201).json({ url: `/uploads/${name}` });
    });
  });

  /* ------------------------------------------------------------------ Orders */
  function serializeOrder(o, { detail = false } = {}) {
    // o.merchant_id was already checked against the session's merchant by the caller's query.
    const items = db.prepare('SELECT product_id, product_name, image, size, qty, unit_price_cents FROM order_items WHERE order_id = ? ORDER BY id').all(o.id);
    const out = {
      id: o.id, createdAt: o.created_at, updatedAt: o.updated_at, customerRef: o.customer_ref,
      customer: { firstName: o.ship_name.split(' ')[0], city: o.ship_city, state: o.ship_state },
      items: items.map(i => ({ productId: i.product_id, name: i.product_name, image: i.image, size: i.size, qty: i.qty, unitPrice: cents(i.unit_price_cents) })),
      subtotal: cents(o.subtotal_cents), discount: cents(o.discount_cents), shipping: cents(o.shipping_cents), tax: cents(o.tax_cents), total: cents(o.total_cents),
      currency: o.currency, promoCode: o.promo_code, status: o.status, paymentStatus: o.payment_status, isDemo: Boolean(o.is_demo),
      allowedTransitions: (STATUS_TRANSITIONS[o.status] || []).filter(s => statusAllowed(o, s) === null)
    };
    if (detail) {
      // Full shipping address is needed to fulfil the order; contact details stay masked.
      out.shipTo = { name: o.ship_name, address: o.ship_address, city: o.ship_city, state: o.ship_state, zip: o.ship_zip, email: maskEmail(o.ship_email), phone: maskPhone(o.ship_phone) };
      out.payment = db.prepare('SELECT provider, mode, provider_ref, amount_cents, currency, status, paid_at, refund_ref, refunded_at, failure_reason FROM payments WHERE order_id = ?').get(o.id) || null;
      if (out.payment) out.payment.amount = cents(out.payment.amount_cents);
      out.history = db.prepare("SELECT action, details, created_at FROM audit_log WHERE entity = 'order' AND entity_id = ? AND merchant_id = ? ORDER BY id").all(o.id, o.merchant_id)
        .map(h => ({ action: h.action, at: h.created_at, details: h.details ? JSON.parse(h.details) : null }));
    }
    return out;
  }

  /** Returns null when the transition is allowed, otherwise the reason. */
  function statusAllowed(order, next) {
    if (!(STATUS_TRANSITIONS[order.status] || []).includes(next)) return `Cannot change an order from ${order.status} to ${next}.`;
    if (['processing', 'shipped', 'delivered'].includes(next) && order.payment_status !== 'paid') return 'Only paid orders can be fulfilled.';
    if (next === 'cancelled' && ['paid', 'refund_pending'].includes(order.payment_status)) return 'Refund the payment before cancelling a paid order.';
    return null;
  }

  router.get('/orders', (req, res) => {
    const q = str(req.query.q).toLowerCase();
    const status = str(req.query.status);
    const paymentStatus = str(req.query.payment);
    const conds = ['o.merchant_id = ?'];
    const vals = [mid(req)];
    if (status && ORDER_STATUSES.includes(status)) { conds.push('o.status = ?'); vals.push(status); }
    if (paymentStatus && PAYMENT_STATUSES.includes(paymentStatus)) { conds.push('o.payment_status = ?'); vals.push(paymentStatus); }
    if (q) {
      conds.push("(lower(o.id) LIKE ? ESCAPE '\\' OR lower(o.customer_ref) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND lower(i.product_name) LIKE ? ESCAPE '\\'))");
      const like = '%' + q.replace(/[\\%_]/g, (m) => '\\' + m) + '%';
      vals.push(like, like, like);
    }
    const rows = db.prepare(`SELECT o.* FROM orders o WHERE ${conds.join(' AND ')} ORDER BY o.created_at DESC LIMIT 500`).all(...vals);
    res.json({ orders: rows.map(o => serializeOrder(o)) });
  });

  router.get('/orders/:id', (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id = ? AND merchant_id = ?').get(String(req.params.id), mid(req));
    if (!o) return res.status(404).json({ error: 'Order not found.' });
    res.json({ order: serializeOrder(o, { detail: true }) });
  });

  router.patch('/orders/:id', (req, res, next) => {
    try {
        const next_ = str(req.body.status);
      if (!ORDER_STATUSES.includes(next_)) throw new ValidationError({ status: 'Unknown order status.' });
      const updated = transaction(db, () => {
        const o = db.prepare('SELECT * FROM orders WHERE id = ? AND merchant_id = ?').get(String(req.params.id), mid(req));
        if (!o) return null;
        const reason = statusAllowed(o, next_);
        if (reason) throw Object.assign(new Error(reason), { status: 409 });
        db.prepare("UPDATE orders SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(next_, o.id);
        let restocked = false;
        if (next_ === 'cancelled') {
          restocked = orders.releaseStockForOrder(o.id);
          if (o.payment_status === 'pending') {
            db.prepare("UPDATE orders SET payment_status = 'failed' WHERE id = ?").run(o.id);
            db.prepare("UPDATE payments SET status = 'failed', failure_reason = 'Order cancelled by merchant before payment.' WHERE order_id = ?").run(o.id);
          }
          // If the customer's payment session is still open it expires on its own; a late payment
          // re-confirms the order and any stock shortfall is flagged in the audit log.
        }
        audit(db, { actorUserId: req.user.id, merchantId: mid(req), action: 'order.status', entity: 'order', entityId: o.id, details: { from: o.status, to: next_, restocked } });
        return db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id);
      });
      if (!updated) return res.status(404).json({ error: 'Order not found.' });
      res.json({ order: serializeOrder(updated, { detail: true }) });
    } catch (err) { next(err); }
  });

  router.post('/orders/:id/refund', async (req, res, next) => {
    try {
        const o = db.prepare('SELECT * FROM orders WHERE id = ? AND merchant_id = ?').get(String(req.params.id), mid(req));
      if (!o) return res.status(404).json({ error: 'Order not found.' });
      const pay = db.prepare('SELECT * FROM payments WHERE order_id = ?').get(o.id);
      if (!pay || pay.status !== 'paid') return res.status(409).json({ error: 'Only paid orders can be refunded.' });
      if (pay.provider !== payments.name) return res.status(409).json({ error: `This order was paid with the ${pay.provider} provider, which is not active now.` });
      if (pay.provider === 'stripe' && !pay.provider_ref) return res.status(409).json({ error: 'Missing payment reference for refund.' });
      let result;
      try {
        result = await payments.refund(pay);
      } catch (err) {
        console.error('[payments] Refund failed:', err.code || err.message);
        return res.status(502).json({ error: 'The payment provider rejected or could not process the refund. Nothing was changed.' });
      }
      db.prepare(`UPDATE payments SET status = ?, refund_ref = ?, refunded_at = CASE WHEN ? = 'refunded' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE NULL END,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(result.status, result.refundRef, result.status, pay.id);
      db.prepare("UPDATE orders SET payment_status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(result.status, o.id);
      audit(db, { actorUserId: req.user.id, merchantId: mid(req), action: result.status === 'refunded' ? 'payment.refunded' : 'payment.refund_requested', entity: 'order', entityId: o.id, details: { refund_ref: result.refundRef, provider: pay.provider } });
      res.json({ order: serializeOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id), { detail: true }) });
    } catch (err) { next(err); }
  });

  /* ------------------------------------------------------------------ Payments & summary */
  router.get('/payments', (req, res) => {
    const status = str(req.query.status);
    const q = str(req.query.q).toLowerCase();
    const conds = ['o.merchant_id = ?'];
    const vals = [mid(req)];
    if (status && PAYMENT_STATUSES.includes(status)) { conds.push('p.status = ?'); vals.push(status); }
    if (q) {
      conds.push("(lower(p.order_id) LIKE ? ESCAPE '\\' OR lower(COALESCE(p.provider_ref,'')) LIKE ? ESCAPE '\\')");
      const like = '%' + q.replace(/[\\%_]/g, (m) => '\\' + m) + '%';
      vals.push(like, like);
    }
    const rows = db.prepare(`SELECT p.* FROM payments p JOIN orders o ON o.id = p.order_id WHERE ${conds.join(' AND ')} ORDER BY p.created_at DESC LIMIT 500`).all(...vals);
    res.json({
      payments: rows.map(p => ({
        orderId: p.order_id, provider: p.provider, mode: p.mode, reference: p.provider_ref, amount: cents(p.amount_cents), currency: p.currency,
        status: p.status, paidAt: p.paid_at, refundRef: p.refund_ref, refundedAt: p.refunded_at, failureReason: p.failure_reason, createdAt: p.created_at
      }))
    });
  });

  router.get('/summary', (req, res) => {
    const m = mid(req);
    // Sales only count payments confirmed by the provider (or the labelled demo simulator), grouped by mode
    // so demo/test money is never mixed with live revenue.
    const byMode = db.prepare(`SELECT p.mode, COUNT(*) AS n, COALESCE(SUM(p.amount_cents),0) AS gross,
        COALESCE(SUM(o.subtotal_cents - o.discount_cents),0) AS item_revenue
      FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.merchant_id = ? AND p.status = 'paid' GROUP BY p.mode`).all(m);
    const costs = db.prepare(`SELECT p.mode, COALESCE(SUM(i.qty * pr.cost_cents),0) AS cost, COUNT(pr.cost_cents) AS known, COUNT(*) AS lines
      FROM payments p JOIN orders o ON o.id = p.order_id JOIN order_items i ON i.order_id = o.id LEFT JOIN products pr ON pr.id = i.product_id
      WHERE o.merchant_id = ? AND p.status = 'paid' GROUP BY p.mode`).all(m);
    const refunded = db.prepare(`SELECT p.mode, COUNT(*) AS n, COALESCE(SUM(p.amount_cents),0) AS amount FROM payments p JOIN orders o ON o.id = p.order_id
      WHERE o.merchant_id = ? AND p.status = 'refunded' GROUP BY p.mode`).all(m);
    const orderCounts = db.prepare('SELECT status, COUNT(*) AS n FROM orders WHERE merchant_id = ? GROUP BY status').all(m);
    const threshold = storeRow(req).low_stock_threshold;
    const products = db.prepare(`SELECT COUNT(*) AS total, SUM(status='active') AS active, SUM(status='draft') AS draft, SUM(status='out_of_stock') AS marked_out,
      SUM(status='out_of_stock' OR (status='active' AND stock = 0)) AS out_of_stock, SUM(status='active' AND stock > 0 AND stock <= ?) AS low_stock, COALESCE(SUM(stock),0) AS units
      FROM products WHERE merchant_id = ? AND deleted_at IS NULL`).get(threshold, m);
    const activity = db.prepare('SELECT action, entity, entity_id, created_at FROM audit_log WHERE merchant_id = ? ORDER BY id DESC LIMIT 12').all(m);
    const sales = {};
    for (const r of byMode) {
      const c = costs.find(x => x.mode === r.mode);
      sales[r.mode] = { count: r.n, amount: cents(r.gross), itemRevenue: cents(r.item_revenue),
        // Cost is only reported when every paid line has a cost price; otherwise a margin would be misleading.
        itemCost: c && c.known === c.lines ? cents(c.cost) : null };
    }
    res.json({
      sales,
      refunds: Object.fromEntries(refunded.map(r => [r.mode, { count: r.n, amount: cents(r.amount) }])),
      orders: Object.fromEntries(orderCounts.map(r => [r.status, r.n])),
      products: { total: products.total || 0, active: products.active || 0, draft: products.draft || 0, markedOutOfStock: products.marked_out || 0,
        outOfStock: products.out_of_stock || 0, lowStock: products.low_stock || 0, units: products.units || 0, lowStockThreshold: threshold },
      totalOrders: orderCounts.reduce((n, r) => n + r.n, 0),
      activity: activity.map(a => ({ action: a.action, entity: a.entity, entityId: a.entity_id, at: a.created_at }))
    });
  });


  /* ------------------------------------------------------------------ Sales reports */
  router.get('/reports', (req, res) => {
    const m = mid(req);
    const days = [7, 30, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const mode = ['demo', 'test', 'live'].includes(str(req.query.mode)) ? str(req.query.mode) : payments.mode;
    const since = new Date(Date.now() - days * 86400e3).toISOString();
    // Only payments with status 'paid' (confirmed by the provider or the labelled demo simulator) count as sales.
    const base = `FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.merchant_id = ? AND p.status = 'paid' AND p.mode = ? AND p.paid_at >= ?`;
    const totals = db.prepare(`SELECT COUNT(*) AS orders, COALESCE(SUM(p.amount_cents),0) AS gross, COALESCE(SUM(o.subtotal_cents - o.discount_cents),0) AS items,
      COALESCE(SUM(o.discount_cents),0) AS discounts, COALESCE(SUM(o.shipping_cents),0) AS shipping, COALESCE(SUM(o.tax_cents),0) AS tax ${base}`).get(m, mode, since);
    const units = db.prepare(`SELECT COALESCE(SUM(i.qty),0) AS units FROM order_items i WHERE i.order_id IN (SELECT o.id ${base})`).get(m, mode, since).units;
    const daily = db.prepare(`SELECT substr(p.paid_at, 1, 10) AS day, COUNT(*) AS orders, SUM(p.amount_cents) AS gross ${base} GROUP BY day ORDER BY day`).all(m, mode, since);
    const top = db.prepare(`SELECT i.product_id, MAX(i.product_name) AS name, SUM(i.qty) AS units, SUM(i.qty * i.unit_price_cents) AS revenue
      FROM order_items i WHERE i.order_id IN (SELECT o.id ${base}) GROUP BY i.product_id ORDER BY revenue DESC LIMIT 10`).all(m, mode, since);
    const byCategory = db.prepare(`SELECT COALESCE(pr.category, 'Removed products') AS category, SUM(i.qty) AS units, SUM(i.qty * i.unit_price_cents) AS revenue
      FROM order_items i LEFT JOIN products pr ON pr.id = i.product_id WHERE i.order_id IN (SELECT o.id ${base}) GROUP BY 1 ORDER BY revenue DESC`).all(m, mode, since);
    const refunds = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(p.amount_cents),0) AS amount FROM payments p JOIN orders o ON o.id = p.order_id
      WHERE o.merchant_id = ? AND p.status = 'refunded' AND p.mode = ? AND p.refunded_at >= ?`).get(m, mode, since);
    const modes = db.prepare(`SELECT DISTINCT p.mode FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.merchant_id = ? AND p.status IN ('paid','refunded','refund_pending')`).all(m).map(r => r.mode);
    res.json({
      days, mode, since, availableModes: [...new Set([payments.mode, ...modes])],
      totals: { orders: totals.orders, gross: cents(totals.gross), itemRevenue: cents(totals.items), discounts: cents(totals.discounts), shipping: cents(totals.shipping), tax: cents(totals.tax),
        units, averageOrder: totals.orders ? cents(Math.round(totals.gross / totals.orders)) : 0, refunds: { count: refunds.n, amount: cents(refunds.amount) } },
      daily: daily.map(d => ({ day: d.day, orders: d.orders, gross: cents(d.gross) })),
      topProducts: top.map(t => ({ productId: t.product_id, name: t.name, units: t.units, revenue: cents(t.revenue) })),
      byCategory: byCategory.map(c => ({ category: c.category, units: c.units, revenue: cents(c.revenue) }))
    });
  });

  /* ------------------------------------------------------------------ Store settings */
  router.get('/settings', (req, res) => res.json({ store: storeSettings(storeRow(req)) }));

  router.put('/settings', (req, res, next) => {
    try {
      const b = req.body || {};
      const errors = {};
      const name = clean(b.name);
      const supportEmail = str(b.supportEmail);
      const threshold = /^\d{1,4}$/.test(str(b.lowStockThreshold)) ? Number(str(b.lowStockThreshold)) : NaN;
      const defaultStatus = str(b.defaultProductStatus);
      if (name.length < 2 || name.length > 80) errors.name = 'Store name must be 2-80 characters.';
      if (supportEmail && (supportEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(supportEmail))) errors.supportEmail = 'Enter a valid email address or leave it empty.';
      if (!(threshold >= 0 && threshold <= 1000)) errors.lowStockThreshold = 'Enter a whole number from 0 to 1000.';
      if (!['active', 'draft'].includes(defaultStatus)) errors.defaultProductStatus = 'Choose Active or Draft.';
      if (Object.keys(errors).length) throw new ValidationError(errors);
      const before = storeRow(req);
      db.prepare('UPDATE merchants SET store_name = ?, support_email = ?, low_stock_threshold = ?, default_product_status = ? WHERE id = ?')
        .run(name, supportEmail || null, threshold, defaultStatus, mid(req));
      const after = storeRow(req);
      audit(db, { actorUserId: req.user.id, merchantId: mid(req), action: 'store.updated', entity: 'store', entityId: mid(req),
        details: { name: before.store_name !== after.store_name ? { from: before.store_name, to: after.store_name } : undefined, lowStockThreshold: after.low_stock_threshold, defaultProductStatus: after.default_product_status } });
      res.json({ store: storeSettings(after) });
    } catch (err) { next(err); }
  });

  /* ------------------------------------------------------------------ Account */
  router.post('/account/password', async (req, res, next) => {
    try {
      const current = String((req.body && req.body.currentPassword) || '');
      const next_ = String((req.body && req.body.newPassword) || '');
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
      const merchantId = mid(req);
      if (!(await verifyPassword(current, user.password_hash))) throw new ValidationError({ currentPassword: 'Current password is incorrect.' });
      const problems = passwordProblems(next_);
      if (next_.length < 12) problems.unshift('at least 12 characters');
      if (problems.length) throw new ValidationError({ newPassword: `New password needs ${[...new Set(problems)].join(', ')}.` });
      if (next_ === current) throw new ValidationError({ newPassword: 'Choose a password different from the current one.' });
      db.prepare('UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?').run(await hashPassword(next_), user.id);
      // Sign out every other device; this browser gets a fresh session.
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
      auth.startSession(req, res, user);
      audit(db, { actorUserId: user.id, merchantId, action: 'merchant.password_changed', entity: 'user', entityId: user.id });
      res.json({ ok: true });
    } catch (err) { next(err); }
  });

  router.post('/account/logout-all', (req, res) => {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.user.id);
    audit(db, { actorUserId: req.user.id, merchantId: mid(req), action: 'merchant.logout_all', entity: 'user', entityId: req.user.id });
    auth.destroySession(req, res);
    res.json({ ok: true });
  });

  return router;
}

module.exports = { merchantRoutes, sniffImage };

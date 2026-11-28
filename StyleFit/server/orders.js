'use strict';
/**
 * Pricing, stock reservation and order/payment state transitions.
 * All money is integer cents; all prices come from the database, never from the browser.
 */
const crypto = require('node:crypto');
const { transaction, audit } = require('./db');
const { ValidationError } = require('./validate');

class CheckoutError extends Error {
  constructor(message, status = 409, extra = {}) { super(message); this.status = status; Object.assign(this, extra); }
}

const newOrderId = () => 'SF-' + crypto.randomBytes(5).toString('hex').toUpperCase();
const newCheckoutId = () => 'co_' + crypto.randomBytes(12).toString('hex');

function createOrderService({ db, config }) {
  const pricing = config.pricing;

  function promoRate(code) {
    if (!code) return { code: null, rate: 0 };
    const normalized = String(code).trim().toUpperCase();
    if (!/^[A-Z0-9]{3,20}$/.test(normalized) || !(normalized in pricing.promoCodes)) {
      throw new ValidationError({ promoCode: 'That promo code is not valid.' }, 'That promo code is not valid.');
    }
    return { code: normalized, rate: pricing.promoCodes[normalized] };
  }

  function totalsFor(subtotalCents, rate) {
    const discount = Math.round(subtotalCents * rate);
    const discounted = subtotalCents - discount;
    const shipping = discounted === 0 || discounted >= pricing.freeShippingThresholdCents ? 0 : pricing.shippingCents;
    const tax = Math.round(discounted * pricing.taxRate);
    return { subtotal: subtotalCents, discount, shipping, tax, total: discounted + shipping + tax };
  }

  /**
   * Prices a cart against live product data. Returns line details plus problems
   * (missing product, inactive, size unavailable, quantity above stock).
   */
  function quote(items, promoCode) {
    const promo = promoRate(promoCode);
    const getProduct = db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL');
    const lines = [];
    const problems = [];
    for (const it of items) {
      const p = getProduct.get(it.productId);
      if (!p || p.status === 'draft') { problems.push({ productId: it.productId, size: it.size, code: 'unavailable', message: 'This item is no longer available.' }); continue; }
      if (p.status === 'out_of_stock') { problems.push({ productId: p.id, size: it.size, code: 'stock', available: 0, message: `${p.name} is out of stock.` }); continue; }
      const sizes = JSON.parse(p.sizes || '[]');
      if (!sizes.includes(it.size)) problems.push({ productId: p.id, size: it.size, code: 'size', message: `Size ${it.size} is not available for ${p.name}.` });
      const reservedSameProduct = items.filter(x => x.productId === p.id).reduce((n, x) => n + x.qty, 0);
      if (reservedSameProduct > p.stock) {
        problems.push({ productId: p.id, size: it.size, code: 'stock', available: p.stock,
          message: p.stock === 0 ? `${p.name} is out of stock.` : `Only ${p.stock} of ${p.name} available.` });
      }
      lines.push({ product: p, productId: p.id, size: it.size, qty: it.qty, unitCents: p.price_cents, lineCents: p.price_cents * it.qty });
    }
    // One order per merchant: each merchant only ever sees and fulfils its own items.
    const byMerchant = new Map();
    for (const l of lines) {
      if (!byMerchant.has(l.product.merchant_id)) byMerchant.set(l.product.merchant_id, []);
      byMerchant.get(l.product.merchant_id).push(l);
    }
    const groups = [...byMerchant.entries()].map(([merchantId, groupLines]) => ({
      merchantId, lines: groupLines, totals: totalsFor(groupLines.reduce((s, l) => s + l.lineCents, 0), promo.rate)
    }));
    const sum = (k) => groups.reduce((s, g) => s + g.totals[k], 0);
    return {
      promo, lines, problems, groups,
      totals: { subtotal: sum('subtotal'), discount: sum('discount'), shipping: sum('shipping'), tax: sum('tax'), total: sum('total') }
    };
  }

  /**
   * Creates (or returns, for a repeated idempotency key) a checkout with one order per merchant.
   * Stock is reserved atomically with a conditional UPDATE so concurrent checkouts cannot oversell.
   */
  function createCheckout({ user, items, shipping, promoCode, idempotencyKey, provider, mode }) {
    const existing = db.prepare('SELECT * FROM checkouts WHERE user_id = ? AND idempotency_key = ?').get(user.id, idempotencyKey);
    if (existing) return { checkout: existing, reused: true };

    return transaction(db, () => {
      const q = quote(items, promoCode);
      if (q.problems.length) throw new CheckoutError('Some items in your cart changed. Please review your cart.', 409, { problems: q.problems });

      const reserve = db.prepare("UPDATE products SET stock = stock - ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND stock >= ? AND status = 'active' AND deleted_at IS NULL");
      for (const l of q.lines) {
        if (reserve.run(l.qty, l.productId, l.qty).changes !== 1) {
          throw new CheckoutError(`${l.product.name} just sold out. Please review your cart.`, 409, { problems: [{ productId: l.productId, code: 'stock' }] });
        }
      }

      const checkoutId = newCheckoutId();
      const expiresAt = Date.now() + Math.max(config.payments.reservationMinutes, 31) * 60e3;
      db.prepare('INSERT INTO checkouts (id, user_id, idempotency_key, provider, mode, total_cents, currency, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(checkoutId, user.id, idempotencyKey, provider, mode, q.totals.total, config.payments.currency, expiresAt);

      const insertOrder = db.prepare(`INSERT INTO orders (id, checkout_id, merchant_id, customer_id, customer_ref, ship_name, ship_email, ship_phone,
        ship_address, ship_city, ship_state, ship_zip, subtotal_cents, discount_cents, shipping_cents, tax_cents, total_cents, currency, promo_code, is_demo)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const insertItem = db.prepare('INSERT INTO order_items (order_id, product_id, product_name, image, size, qty, unit_price_cents) VALUES (?, ?, ?, ?, ?, ?, ?)');
      const insertPayment = db.prepare('INSERT INTO payments (order_id, checkout_id, provider, mode, amount_cents, currency) VALUES (?, ?, ?, ?, ?, ?)');
      const customerRef = 'CUS-' + String(user.id).padStart(5, '0');
      const orderIds = [];
      for (const g of q.groups) {
        const orderId = newOrderId();
        orderIds.push(orderId);
        insertOrder.run(orderId, checkoutId, g.merchantId, user.id, customerRef,
          `${shipping.firstName} ${shipping.lastName}`, shipping.email, shipping.phone, shipping.address, shipping.city, shipping.state, shipping.zip,
          g.totals.subtotal, g.totals.discount, g.totals.shipping, g.totals.tax, g.totals.total, config.payments.currency, q.promo.code, provider === 'demo' ? 1 : 0);
        for (const l of g.lines) insertItem.run(orderId, l.productId, l.product.name, l.product.image, l.size, l.qty, l.unitCents);
        insertPayment.run(orderId, checkoutId, provider, mode, g.totals.total, config.payments.currency);
        audit(db, { actorUserId: user.id, merchantId: g.merchantId, action: 'order.created', entity: 'order', entityId: orderId,
          details: { total_cents: g.totals.total, items: g.lines.map(l => ({ id: l.productId, qty: l.qty })) } });
      }
      return { checkout: db.prepare('SELECT * FROM checkouts WHERE id = ?').get(checkoutId), orderIds, quote: q, reused: false };
    });
  }

  function linesForCheckout(checkoutId) {
    return db.prepare(`SELECT o.id AS order_id, o.total_cents, i.product_name, i.size, i.qty
      FROM orders o JOIN order_items i ON i.order_id = o.id WHERE o.checkout_id = ? ORDER BY o.id, i.id`).all(checkoutId);
  }

  function releaseStockForOrder(orderId) {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!order || order.stock_released) return false;
    const items = db.prepare('SELECT product_id, qty FROM order_items WHERE order_id = ?').all(orderId);
    const restock = db.prepare("UPDATE products SET stock = stock + ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?");
    for (const it of items) restock.run(it.qty, it.product_id);
    db.prepare('UPDATE orders SET stock_released = 1 WHERE id = ?').run(orderId);
    return true;
  }

  /** Payment confirmed by the provider (verified webhook) or by the demo simulator. Idempotent. */
  function markCheckoutPaid(checkoutId, { providerRef, amountCents, currency, actor = 'provider' }) {
    return transaction(db, () => {
      const co = db.prepare('SELECT * FROM checkouts WHERE id = ?').get(checkoutId);
      if (!co) throw new CheckoutError('Unknown checkout.', 404);
      if (co.status === 'paid') return { alreadyPaid: true };
      if (amountCents !== co.total_cents || String(currency).toLowerCase() !== co.currency) {
        audit(db, { action: 'payment.amount_mismatch', entity: 'checkout', entityId: checkoutId, details: { expected: co.total_cents, received: amountCents, currency } });
        throw new CheckoutError('Paid amount does not match the order total.', 400);
      }
      db.prepare("UPDATE checkouts SET status = 'paid' WHERE id = ?").run(checkoutId);
      const orders = db.prepare('SELECT * FROM orders WHERE checkout_id = ?').all(checkoutId);
      const reserve = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?');
      for (const o of orders) {
        if (o.stock_released) {
          // Reservation had already been released (e.g. late confirmation). Re-reserve; flag shortfalls for the merchant.
          for (const it of db.prepare('SELECT product_id, qty FROM order_items WHERE order_id = ?').all(o.id)) {
            if (reserve.run(it.qty, it.product_id, it.qty).changes !== 1) {
              audit(db, { merchantId: o.merchant_id, action: 'stock.conflict', entity: 'order', entityId: o.id, details: { product: it.product_id, qty: it.qty } });
            }
          }
          db.prepare('UPDATE orders SET stock_released = 0 WHERE id = ?').run(o.id);
        }
        db.prepare("UPDATE orders SET payment_status = 'paid', status = CASE WHEN status = 'pending' OR status = 'cancelled' THEN 'confirmed' ELSE status END, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(o.id);
        db.prepare("UPDATE payments SET status = 'paid', provider_ref = ?, paid_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE order_id = ?").run(providerRef, o.id);
        audit(db, { merchantId: o.merchant_id, action: 'payment.paid', entity: 'order', entityId: o.id, details: { provider_ref: providerRef, by: actor } });
      }
      return { alreadyPaid: false };
    });
  }

  /** Payment failed / session expired / customer cancelled: release reserved stock, keep the record. */
  function closeUnpaidCheckout(checkoutId, { status, reason }) {
    return transaction(db, () => {
      const co = db.prepare('SELECT * FROM checkouts WHERE id = ?').get(checkoutId);
      if (!co || co.status !== 'open') return false;
      db.prepare('UPDATE checkouts SET status = ? WHERE id = ?').run(status, checkoutId);
      for (const o of db.prepare('SELECT * FROM orders WHERE checkout_id = ?').all(checkoutId)) {
        releaseStockForOrder(o.id);
        db.prepare("UPDATE orders SET status = 'cancelled', payment_status = 'failed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(o.id);
        db.prepare("UPDATE payments SET status = 'failed', failure_reason = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE order_id = ?").run(reason, o.id);
        audit(db, { merchantId: o.merchant_id, action: `payment.${status}`, entity: 'order', entityId: o.id, details: { reason } });
      }
      return true;
    });
  }

  /** Releases reservations whose checkout window has passed (missed webhooks, abandoned demo payments). */
  function expireStaleCheckouts(graceMs = 0) {
    const stale = db.prepare("SELECT id, provider FROM checkouts WHERE status = 'open' AND expires_at < ?").all(Date.now() - graceMs);
    let n = 0;
    for (const c of stale) {
      // Stripe sessions are normally closed by the checkout.session.expired webhook; allow an hour of grace.
      if (c.provider === 'stripe' && db.prepare('SELECT expires_at FROM checkouts WHERE id = ?').get(c.id).expires_at > Date.now() - 60 * 60e3) continue;
      if (closeUnpaidCheckout(c.id, { status: 'expired', reason: 'Checkout expired before payment was confirmed.' })) n++;
    }
    return n;
  }

  return { quote, createCheckout, linesForCheckout, releaseStockForOrder, markCheckoutPaid, closeUnpaidCheckout, expireStaleCheckouts, CheckoutError };
}

/** Allowed merchant-driven order status changes. 'confirmed' is only ever set by a verified payment. */
const STATUS_TRANSITIONS = {
  pending: ['cancelled'],
  confirmed: ['processing', 'cancelled'],
  processing: ['shipped', 'cancelled'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: []
};

module.exports = { createOrderService, CheckoutError, STATUS_TRANSITIONS };

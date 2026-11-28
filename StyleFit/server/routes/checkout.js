'use strict';
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { validateCartItems, validateShipping, ValidationError, str } = require('../validate');
const { audit } = require('../db');

const cents = (n) => n / 100;

function serializeQuote(q) {
  return {
    lines: q.lines.map(l => ({
      productId: l.productId, size: l.size, qty: l.qty, name: l.product.name, image: l.product.image,
      category: l.product.category, unitPrice: cents(l.unitCents), lineTotal: cents(l.lineCents), stock: l.product.stock
    })),
    problems: q.problems,
    promoCode: q.promo.code,
    orderCount: q.groups.length,
    totals: Object.fromEntries(Object.entries(q.totals).map(([k, v]) => [k, cents(v)]))
  };
}

function serializeOrderForCustomer(db, o) {
  const items = db.prepare('SELECT product_id, product_name, image, size, qty, unit_price_cents FROM order_items WHERE order_id = ? ORDER BY id').all(o.id);
  const pay = db.prepare('SELECT provider, mode, status, paid_at, refunded_at FROM payments WHERE order_id = ?').get(o.id);
  return {
    id: o.id, checkoutId: o.checkout_id, createdAt: o.created_at, updatedAt: o.updated_at, status: o.status, paymentStatus: o.payment_status,
    isDemo: Boolean(o.is_demo),
    subtotal: cents(o.subtotal_cents), discount: cents(o.discount_cents), shipping: cents(o.shipping_cents), tax: cents(o.tax_cents), total: cents(o.total_cents),
    currency: o.currency, promoCode: o.promo_code,
    shipTo: { name: o.ship_name, city: o.ship_city, state: o.ship_state },
    items: items.map(i => ({ productId: i.product_id, name: i.product_name, image: i.image, size: i.size, qty: i.qty, unitPrice: cents(i.unit_price_cents) })),
    payment: pay ? { provider: pay.provider, mode: pay.mode, status: pay.status, paidAt: pay.paid_at, refundedAt: pay.refunded_at } : null
  };
}

function checkoutRoutes({ db, config, auth, orders, payments }) {
  const router = express.Router();
  const checkoutLimiter = rateLimit({ windowMs: 10 * 60e3, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: 'Too many checkout attempts. Please wait a few minutes.' } });

  /** Live prices and stock for the cart page. Anyone may ask; nothing is reserved. */
  router.post('/checkout/quote', (req, res, next) => {
    try {
      const items = validateCartItems(req.body.items);
      res.json(serializeQuote(orders.quote(items, str(req.body.promoCode) || null)));
    } catch (err) { next(err); }
  });

  router.post('/checkout', checkoutLimiter, auth.requireCustomer, async (req, res, next) => {
    try {
      const items = validateCartItems(req.body.items);
      const shipping = validateShipping(req.body.shipping);
      const idempotencyKey = str(req.body.idempotencyKey);
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(idempotencyKey)) throw new ValidationError({}, 'Missing checkout token. Please refresh the page.');

      const result = orders.createCheckout({
        user: req.user, items, shipping, promoCode: str(req.body.promoCode) || null, idempotencyKey,
        provider: payments.name, mode: payments.mode
      });
      let co = result.checkout;
      if (result.reused) {
        if (co.status !== 'open') return res.status(409).json({ error: `This checkout is already ${co.status}.`, checkoutId: co.id, status: co.status });
        if (co.provider_session_id) return res.json({ checkoutId: co.id, redirectUrl: co.provider_url, reused: true });
      }

      try {
        const session = await payments.createSession(co, orders.linesForCheckout(co.id), req.user);
        db.prepare('UPDATE checkouts SET provider_session_id = ?, provider_url = ? WHERE id = ?').run(session.sessionId, session.url, co.id);
        res.status(201).json({ checkoutId: co.id, redirectUrl: session.url, provider: payments.name, mode: payments.mode });
      } catch (err) {
        console.error('[payments] Could not create payment session:', err.type || err.code || err.message);
        orders.closeUnpaidCheckout(co.id, { status: 'failed', reason: 'Payment provider unavailable.' });
        res.status(502).json({ error: 'The payment provider could not be reached. You have not been charged. Please try again.' });
      }
    } catch (err) { next(err); }
  });

  function ownCheckout(req, res) {
    const co = db.prepare('SELECT * FROM checkouts WHERE id = ? AND user_id = ?').get(String(req.params.id), req.user.id);
    if (!co) { res.status(404).json({ error: 'Checkout not found.' }); return null; }
    return co;
  }

  router.get('/checkout/:id', auth.requireCustomer, (req, res) => {
    const co = ownCheckout(req, res);
    if (!co) return;
    res.set('Cache-Control', 'no-store');
    const list = db.prepare('SELECT * FROM orders WHERE checkout_id = ? ORDER BY id').all(co.id).map(o => serializeOrderForCustomer(db, o));
    res.json({ checkout: { id: co.id, status: co.status, provider: co.provider, mode: co.mode, total: cents(co.total_cents), currency: co.currency, expiresAt: co.expires_at }, orders: list });
  });

  /** Customer backed out (Stripe cancel_url or demo page): expire the provider session, then release stock. */
  router.post('/checkout/:id/cancel', auth.requireCustomer, async (req, res, next) => {
    try {
      const co = ownCheckout(req, res);
      if (!co) return;
      if (co.status !== 'open') return res.json({ status: co.status });
      if (co.provider === 'stripe' && co.provider_session_id) {
        const expired = await payments.expireSession(co.provider_session_id);
        if (!expired) return res.status(409).json({ error: 'This payment is already being processed. Check your orders page shortly.', status: co.status });
      }
      orders.closeUnpaidCheckout(co.id, { status: 'cancelled', reason: 'Customer cancelled checkout.' });
      res.json({ status: 'cancelled' });
    } catch (err) { next(err); }
  });

  /** DEMO ONLY: simulates the provider's confirmation. Refused unless PAYMENT_PROVIDER=demo outside production. */
  router.post('/payments/demo/:id', auth.requireCustomer, (req, res, next) => {
    try {
      if (payments.name !== 'demo' || !config.payments.demoAllowed) return res.status(404).json({ error: 'Not found.' });
      const co = ownCheckout(req, res);
      if (!co) return;
      if (co.provider !== 'demo') return res.status(400).json({ error: 'This checkout does not use the demo provider.' });
      if (co.status !== 'open') return res.status(409).json({ error: `This checkout is already ${co.status}.`, status: co.status });
      if (co.expires_at < Date.now()) {
        orders.closeUnpaidCheckout(co.id, { status: 'expired', reason: 'Checkout expired before payment.' });
        return res.status(409).json({ error: 'This checkout has expired. Your items were returned to stock.', status: 'expired' });
      }
      const outcome = str(req.body.outcome);
      if (outcome === 'success') {
        orders.markCheckoutPaid(co.id, { providerRef: 'demo_pay_' + co.id.slice(3, 15), amountCents: co.total_cents, currency: co.currency, actor: 'demo-simulator' });
        return res.json({ status: 'paid' });
      }
      if (outcome === 'failure') {
        orders.closeUnpaidCheckout(co.id, { status: 'failed', reason: 'Demo card declined (simulated).' });
        return res.json({ status: 'failed' });
      }
      res.status(400).json({ error: 'Unknown outcome.' });
    } catch (err) { next(err); }
  });

  router.get('/orders', auth.requireCustomer, (req, res) => {
    res.set('Cache-Control', 'no-store');
    const rows = db.prepare('SELECT * FROM orders WHERE customer_id = ? ORDER BY created_at DESC, id').all(req.user.id);
    res.json({ orders: rows.map(o => serializeOrderForCustomer(db, o)) });
  });

  return router;
}

/** Stripe webhook: must receive the raw body, so it is mounted before express.json(). */
function stripeWebhookRoute({ db, orders, payments }) {
  const router = express.Router();
  router.post('/payments/stripe/webhook', express.raw({ type: 'application/json', limit: '1mb' }), (req, res) => {
    if (payments.name !== 'stripe') return res.status(404).end();
    let event;
    try {
      event = payments.parseWebhook(req.body, req.get('stripe-signature'));
    } catch (err) {
      console.warn('[payments] Rejected webhook with invalid signature.');
      return res.status(400).json({ error: 'Invalid signature.' });
    }
    // Duplicate deliveries are acknowledged without being processed twice.
    const fresh = db.prepare('INSERT OR IGNORE INTO webhook_events (id, provider, type) VALUES (?, ?, ?)').run(event.id, 'stripe', event.type).changes === 1;
    if (!fresh) return res.json({ received: true, duplicate: true });

    try {
      handleStripeEvent({ db, orders }, event);
      res.json({ received: true });
    } catch (err) {
      // Let Stripe retry: forget the event id so the retry is processed.
      db.prepare('DELETE FROM webhook_events WHERE id = ?').run(event.id);
      console.error('[payments] Webhook handling failed:', event.type, err.message);
      res.status(500).json({ error: 'Webhook processing failed.' });
    }
  });
  return router;
}

function handleStripeEvent({ db, orders }, event) {
  const obj = event.data.object;
  const findCheckout = (session) => {
    const co = db.prepare('SELECT * FROM checkouts WHERE provider_session_id = ?').get(session.id);
    if (!co || (session.metadata && session.metadata.checkout_id && session.metadata.checkout_id !== co.id)) return null;
    return co;
  };
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const co = findCheckout(obj);
      if (!co) { console.warn('[payments] Webhook for unknown checkout session', obj.id); return; }
      if (obj.payment_status !== 'paid') return; // async methods: wait for async_payment_succeeded
      orders.markCheckoutPaid(co.id, { providerRef: obj.payment_intent, amountCents: obj.amount_total, currency: obj.currency, actor: 'stripe-webhook' });
      return;
    }
    case 'checkout.session.async_payment_failed': {
      const co = findCheckout(obj);
      if (co) orders.closeUnpaidCheckout(co.id, { status: 'failed', reason: 'Payment failed at provider.' });
      return;
    }
    case 'checkout.session.expired': {
      const co = findCheckout(obj);
      if (co) orders.closeUnpaidCheckout(co.id, { status: 'expired', reason: 'Payment session expired.' });
      return;
    }
    case 'charge.refunded': {
      const pi = obj.payment_intent;
      if (!pi || obj.amount_refunded < obj.amount) return; // partial refunds are not modelled
      for (const pay of db.prepare("SELECT * FROM payments WHERE provider = 'stripe' AND provider_ref = ?").all(pi)) {
        db.prepare("UPDATE payments SET status = 'refunded', refunded_at = COALESCE(refunded_at, strftime('%Y-%m-%dT%H:%M:%fZ','now')), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(pay.id);
        db.prepare("UPDATE orders SET payment_status = 'refunded', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(pay.order_id);
        audit(db, { action: 'payment.refunded', entity: 'order', entityId: pay.order_id, details: { by: 'stripe-webhook' } });
      }
      return;
    }
    case 'refund.failed':
    case 'refund.updated': {
      if (obj.status !== 'failed' && obj.status !== 'canceled') return;
      const pay = db.prepare("SELECT * FROM payments WHERE provider = 'stripe' AND refund_ref = ?").get(obj.id);
      if (pay && pay.status === 'refund_pending') {
        db.prepare("UPDATE payments SET status = 'paid', refund_ref = NULL WHERE id = ?").run(pay.id);
        db.prepare("UPDATE orders SET payment_status = 'paid' WHERE id = ?").run(pay.order_id);
        audit(db, { action: 'payment.refund_failed', entity: 'order', entityId: pay.order_id });
      }
      return;
    }
    default:
      return;
  }
}

module.exports = { checkoutRoutes, stripeWebhookRoute, serializeOrderForCustomer };

'use strict';
/**
 * Payment providers.
 *
 * stripe: Stripe Checkout (hosted page). Sessions are created server-side, payment is only
 *         confirmed from signature-verified webhooks, refunds go through the Stripe API.
 * demo:   No provider, no money. A clearly labelled simulator for local development; every
 *         record it produces is stored with mode "demo" and a "demo_" reference.
 */
const crypto = require('node:crypto');

function createPaymentProvider({ config, stripeClient }) {
  const p = config.payments;

  if (p.provider === 'demo') {
    return {
      name: 'demo',
      mode: 'demo',
      async createSession(checkout) {
        return { sessionId: 'demo_cs_' + crypto.randomBytes(8).toString('hex'), url: `/pay-demo.html?checkout=${encodeURIComponent(checkout.id)}` };
      },
      async expireSession() { return true; },
      async refund() { return { refundRef: 'demo_re_' + crypto.randomBytes(8).toString('hex'), status: 'refunded' }; },
      parseWebhook() { throw Object.assign(new Error('Webhooks are not used in demo mode.'), { status: 404 }); }
    };
  }

  const Stripe = require('stripe');
  const stripe = stripeClient || new Stripe(p.stripeSecretKey, { maxNetworkRetries: 2, appInfo: { name: 'StyleFit' } });

  return {
    name: 'stripe',
    mode: p.stripeMode,
    stripe,
    async createSession(checkout, lines, user) {
      // One line per order keeps the charged amount exactly equal to our server-computed totals
      // (including discount, shipping and tax) without mirroring the pricing rules in Stripe.
      const byOrder = new Map();
      for (const l of lines) {
        if (!byOrder.has(l.order_id)) byOrder.set(l.order_id, { total: l.total_cents, items: [] });
        byOrder.get(l.order_id).items.push(`${l.qty} x ${l.product_name} (${l.size})`);
      }
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        client_reference_id: checkout.id,
        customer_email: user.email,
        metadata: { checkout_id: checkout.id },
        payment_intent_data: { metadata: { checkout_id: checkout.id } },
        line_items: [...byOrder.entries()].map(([orderId, o]) => ({
          quantity: 1,
          price_data: {
            currency: checkout.currency,
            unit_amount: o.total,
            product_data: { name: `StyleFit order ${orderId}`, description: o.items.join(', ').slice(0, 500) + ' (incl. shipping & tax)' }
          }
        })),
        expires_at: Math.floor(checkout.expires_at / 1000),
        success_url: `${config.baseUrl}/checkout-success.html?checkout=${encodeURIComponent(checkout.id)}`,
        cancel_url: `${config.baseUrl}/checkout.html?cancelled=${encodeURIComponent(checkout.id)}`
      }, { idempotencyKey: `stylefit_checkout_${checkout.id}` });
      return { sessionId: session.id, url: session.url };
    },
    async expireSession(sessionId) {
      try {
        await stripe.checkout.sessions.expire(sessionId);
        return true;
      } catch (err) {
        // Already completed or expired: let the webhook state win.
        console.warn('[payments] Could not expire Stripe session:', err.code || err.message);
        return false;
      }
    },
    async refund(payment) {
      const refund = await stripe.refunds.create(
        { payment_intent: payment.provider_ref, amount: payment.amount_cents, metadata: { order_id: payment.order_id } },
        { idempotencyKey: `stylefit_refund_${payment.order_id}` }
      );
      return { refundRef: refund.id, status: refund.status === 'succeeded' ? 'refunded' : 'refund_pending' };
    },
    parseWebhook(rawBody, signature) {
      return stripe.webhooks.constructEvent(rawBody, signature, p.stripeWebhookSecret);
    }
  };
}

module.exports = { createPaymentProvider };

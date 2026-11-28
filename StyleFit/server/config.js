'use strict';
/**
 * Central configuration, read once from environment variables (.env in development).
 * Secrets only ever live here on the server; the browser receives the public subset
 * returned by publicConfig().
 */
const path = require('node:path');

function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';
  const port = parseInt(env.PORT || '3000', 10);
  const baseUrl = (env.BASE_URL || `http://localhost:${port}`).replace(/\/+$/, '');

  const stripeSecretKey = env.STRIPE_SECRET_KEY || '';
  const stripeKeyMode = stripeSecretKey.startsWith('sk_live_') || stripeSecretKey.startsWith('rk_live_') ? 'live'
    : stripeSecretKey.startsWith('sk_test_') || stripeSecretKey.startsWith('rk_test_') ? 'test' : null;

  let paymentProvider = (env.PAYMENT_PROVIDER || (stripeSecretKey ? 'stripe' : 'demo')).toLowerCase();

  const config = {
    nodeEnv,
    isProduction,
    port,
    baseUrl,
    allowedOrigins: [baseUrl, ...(env.EXTRA_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)],
    dataDir: path.resolve(env.DATA_DIR || path.join(__dirname, '..', 'data')),
    publicDir: path.join(__dirname, '..', 'public'),
    trustProxy: env.TRUST_PROXY === 'true' || env.TRUST_PROXY === '1',
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : isProduction || baseUrl.startsWith('https://'),

    google: {
      // Public OAuth client ID ("....apps.googleusercontent.com"). Never a client secret.
      clientId: (env.GOOGLE_CLIENT_ID || '').trim()
    },

    session: {
      customerIdleMinutes: parseInt(env.CUSTOMER_SESSION_IDLE_MINUTES || String(60 * 24 * 7), 10),
      customerAbsoluteHours: parseInt(env.CUSTOMER_SESSION_MAX_HOURS || String(24 * 30), 10),
      merchantIdleMinutes: parseInt(env.MERCHANT_SESSION_IDLE_MINUTES || '30', 10),
      merchantAbsoluteHours: parseInt(env.MERCHANT_SESSION_MAX_HOURS || '8', 10)
    },

    payments: {
      provider: paymentProvider, // 'stripe' | 'demo'
      currency: (env.CURRENCY || 'usd').toLowerCase(),
      stripeSecretKey,
      stripeKeyMode,
      stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
      stripeMode: (env.STRIPE_MODE || 'test').toLowerCase(),
      allowLivePayments: env.ALLOW_LIVE_PAYMENTS === 'true',
      // Demo payments never move money; they are refused in production.
      demoAllowed: !isProduction || env.ALLOW_DEMO_PAYMENTS_IN_PRODUCTION === 'true',
      reservationMinutes: parseInt(env.STOCK_RESERVATION_MINUTES || '30', 10)
    },

    uploads: {
      maxBytes: parseInt(env.MAX_UPLOAD_BYTES || String(5 * 1024 * 1024), 10)
    },

    pricing: {
      taxRate: 0.08,
      freeShippingThresholdCents: 15000,
      shippingCents: 1500,
      promoCodes: { SPRING30: 0.30 }
    }
  };

  config.problems = validateConfig(config);
  return config;
}

/** Returns fatal configuration errors (server refuses to start) — never silently "works". */
function validateConfig(config) {
  const problems = [];
  const p = config.payments;
  if (!['stripe', 'demo'].includes(p.provider)) problems.push(`PAYMENT_PROVIDER must be "stripe" or "demo" (got "${p.provider}").`);
  if (p.provider === 'stripe') {
    if (!p.stripeSecretKey) problems.push('PAYMENT_PROVIDER=stripe requires STRIPE_SECRET_KEY.');
    else if (!p.stripeKeyMode) problems.push('STRIPE_SECRET_KEY is not a recognised Stripe secret/restricted key.');
    if (!p.stripeWebhookSecret) problems.push('PAYMENT_PROVIDER=stripe requires STRIPE_WEBHOOK_SECRET (payments are only confirmed by verified webhooks).');
    if (!['test', 'live'].includes(p.stripeMode)) problems.push('STRIPE_MODE must be "test" or "live".');
    if (p.stripeKeyMode && p.stripeKeyMode !== p.stripeMode) problems.push(`STRIPE_MODE=${p.stripeMode} but STRIPE_SECRET_KEY is a ${p.stripeKeyMode} key. Test and live keys must not be mixed.`);
    if (p.stripeMode === 'live' && !p.allowLivePayments) problems.push('Live Stripe keys require ALLOW_LIVE_PAYMENTS=true as an explicit opt-in.');
    if (p.stripeMode === 'live' && !config.baseUrl.startsWith('https://')) problems.push('Live payments require BASE_URL to use https://.');
  }
  if (p.provider === 'demo' && !p.demoAllowed) problems.push('PAYMENT_PROVIDER=demo is disabled in production. Configure Stripe instead.');
  if (config.google.clientId && !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(config.google.clientId)) {
    problems.push('GOOGLE_CLIENT_ID does not look like an OAuth client ID ("<id>.apps.googleusercontent.com").');
  }
  return problems;
}

/** Values that are safe to expose to the browser. */
function publicConfig(config) {
  return {
    googleClientId: config.google.clientId || null,
    paymentProvider: config.payments.provider,
    paymentMode: config.payments.provider === 'stripe' ? config.payments.stripeMode : 'demo',
    currency: config.payments.currency,
    pricing: {
      taxRate: config.pricing.taxRate,
      freeShippingThreshold: config.pricing.freeShippingThresholdCents / 100,
      shipping: config.pricing.shippingCents / 100
    }
  };
}

module.exports = { loadConfig, publicConfig };

'use strict';
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const { createAuth } = require('./auth');
const { createOrderService } = require('./orders');
const { createPaymentProvider } = require('./payments');
const { authRoutes } = require('./routes/auth');
const { productRoutes } = require('./routes/products');
const { checkoutRoutes, stripeWebhookRoute } = require('./routes/checkout');
const { merchantRoutes } = require('./routes/merchant');
const { assistantRoutes } = require('./routes/assistant');
const { ValidationError } = require('./validate');

// Pages that only merchants may load. The data behind them is protected separately by the API.
const MERCHANT_PAGES = new Set(['/owner-dashboard.html']);

function createApp({ db, config, googleVerifier, stripeClient } = {}) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  const auth = createAuth({ db, config });
  const orders = createOrderService({ db, config });
  const payments = createPaymentProvider({ config, stripeClient });
  const uploadDir = path.join(config.dataDir, 'uploads');

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        // Google Identity Services + the MediaPipe pose model used by the AR studio (WebAssembly).
        'script-src': ["'self'", 'https://accounts.google.com/gsi/client', 'https://cdn.jsdelivr.net', 'https://unpkg.com', "'wasm-unsafe-eval'"],
        'script-src-attr': ["'none'"],
        'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://accounts.google.com/gsi/style'],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
        'img-src': ["'self'", 'data:', 'blob:', 'https:'],
        'media-src': ["'self'", 'blob:'],
        'connect-src': ["'self'", 'https://accounts.google.com/gsi/', 'https://cdn.jsdelivr.net', 'https://unpkg.com', 'https://storage.googleapis.com'],
        'frame-src': ['https://accounts.google.com/gsi/'],
        'worker-src': ["'self'", 'blob:'],
        'form-action': ["'self'"],
        'object-src': ["'none'"],
        'base-uri': ["'self'"],
        'frame-ancestors': ["'none'"],
        'upgrade-insecure-requests': config.cookieSecure ? [] : null
      }
    },
    // Google's sign-in popup needs to talk back to this window.
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-site' },
    // GIS validates the page origin from the Referer header; never send full paths cross-origin.
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    strictTransportSecurity: config.cookieSecure ? { maxAge: 15552000, includeSubDomains: true } : false
  }));
  app.use(cookieParser());

  // Raw-body webhook before JSON parsing and CSRF (it is authenticated by its signature instead).
  app.use('/api', stripeWebhookRoute({ db, orders, payments }));

  app.use('/api', express.json({ limit: '64kb' }));
  app.use(auth.sessionMiddleware);
  app.use('/api', auth.csrfProtection);

  app.use('/api', authRoutes({ db, config, auth, googleVerifier }));
  app.use('/api', productRoutes({ db }));
  app.use('/api', checkoutRoutes({ db, config, auth, orders, payments }));
  app.use('/api/merchant', merchantRoutes({ db, config, auth, orders, payments, uploadDir }));
  app.use('/api', assistantRoutes());
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  // Server-side gate for merchant pages: no session/role, no page.
  app.use((req, res, next) => {
    if (!MERCHANT_PAGES.has(req.path)) return next();
    if (req.user?.role === 'merchant') { res.set('Cache-Control', 'no-store'); return next(); }
    const reason = req.sessionExpired ? 'expired' : req.user ? 'forbidden' : 'signin';
    res.redirect(302, `/owner-login.html?reason=${reason}`);
  });

  app.use('/uploads', express.static(uploadDir, {
    dotfiles: 'deny', index: false, fallthrough: false, maxAge: '7d',
    setHeaders: (res) => { res.set('X-Content-Type-Options', 'nosniff'); res.set('Content-Security-Policy', "default-src 'none'; sandbox"); }
  }));
  app.use(express.static(config.publicDir, { dotfiles: 'deny', index: 'index.html', extensions: false }));

  app.use((req, res) => res.status(404).type('text/plain').send('Not found'));

  // Errors: validation details for 4xx, a generic message (no stack traces) for everything else.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message, fields: err.fields });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed request body.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message, ...(err.problems ? { problems: err.problems } : {}) });
    console.error('[server] Unhandled error:', err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err);
    res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
  });

  app.locals.orders = orders;
  app.locals.payments = payments;
  return app;
}

module.exports = { createApp };

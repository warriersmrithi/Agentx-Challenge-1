'use strict';
require('dotenv').config({ quiet: true });
const { loadConfig } = require('./config');
const { openDatabase } = require('./db');
const { createApp } = require('./app');
const { hashPassword } = require('./auth');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const config = loadConfig();
if (config.problems.length) {
  console.error('StyleFit cannot start because of configuration problems:\n - ' + config.problems.join('\n - '));
  process.exit(1);
}

const db = openDatabase(config.dataDir);
const app = createApp({ db, config });

/**
 * Local development convenience: if there is no merchant account yet, create one with a random
 * one-time password (never a hardcoded one), print it, and save it to data/FIRST-MERCHANT-LOGIN.txt.
 * Disabled in production, where merchants are created with `npm run create-merchant`.
 */
async function ensureFirstMerchant() {
  const n = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'merchant'").get().n;
  if (n || config.isProduction || process.env.AUTO_CREATE_MERCHANT === 'false') return null;
  const email = 'owner@stylefit.local';
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return null;
  const password = `Sf-${crypto.randomBytes(9).toString('base64url')}-7`;
  const storeId = db.prepare('SELECT MIN(id) AS id FROM merchants').get().id;
  db.prepare("INSERT INTO users (email, name, password_hash, role, merchant_id) VALUES (?, 'Store Owner', ?, 'merchant', ?)").run(email, await hashPassword(password), storeId);
  const file = path.join(config.dataDir, 'FIRST-MERCHANT-LOGIN.txt');
  fs.writeFileSync(file, `StyleFit merchant login (created ${new Date().toISOString()})\n\nURL:      ${config.baseUrl}/owner-login.html\nEmail:    ${email}\nPassword: ${password}\n\nChange this password in the dashboard (Account) or with: npm run create-merchant -- --email ${email} --name "Store Owner"\nDelete this file once you have saved the password.\n`, { mode: 0o600 });
  return { email, password, file };
}

let firstMerchant = null;
const merchantsReady = ensureFirstMerchant().then((r) => { firstMerchant = r; }).catch((err) => console.error('Could not create the first merchant:', err.message));
const server = app.listen(config.port, async () => {
  await merchantsReady;
  const merchants = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'merchant'").get().n;
  console.log(`StyleFit running at ${config.baseUrl} (${config.nodeEnv})`);
  console.log(`  Google sign-in: ${config.google.clientId ? 'configured' : 'NOT configured (set GOOGLE_CLIENT_ID)'}`);
  console.log(`  Payments: ${config.payments.provider === 'stripe' ? `Stripe ${config.payments.stripeMode.toUpperCase()} mode` : 'DEMO mode (no real payments)'}`);
  console.log(`  Shop:              ${config.baseUrl}/index.html`);
  console.log(`  Merchant console:  ${config.baseUrl}/owner-login.html`);
  if (firstMerchant) {
    console.log('\n  A first merchant account was created for local use:');
    console.log(`    Email:    ${firstMerchant.email}`);
    console.log(`    Password: ${firstMerchant.password}`);
    console.log(`    (also saved in ${firstMerchant.file}; change it under Account in the dashboard)\n`);
  } else if (!merchants) console.log('  No merchant account yet: run "npm run create-merchant" to create one.');
});

// Release stock held by checkouts that were never paid.
const sweeper = setInterval(() => {
  try {
    const n = app.locals.orders.expireStaleCheckouts();
    if (n) console.log(`[orders] Released stock for ${n} expired checkout(s).`);
  } catch (err) { console.error('[orders] Expiry sweep failed:', err.message); }
}, 60e3);
sweeper.unref();

function shutdown() {
  server.close(() => { db.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

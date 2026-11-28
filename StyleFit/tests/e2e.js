'use strict';
/**
 * Browser end-to-end checks with Playwright (Chromium).
 *
 *   npm run test:e2e            (needs `npm i -D playwright` or a global Playwright install)
 *
 * External services are replaced inside the browser so the run is deterministic and offline:
 *  - product images from images.unsplash.com are answered with a generated placeholder;
 *  - for the "Google configured" scenario, https://accounts.google.com/gsi/client is answered with a
 *    small TEST DOUBLE that returns a token our test server's stand-in verifier accepts. This exercises
 *    every StyleFit code path (button, nonce, server verification, session), but NOT Google itself.
 *  - one scenario loads the REAL Google script with a dummy client ID to check the official button renders
 *    under our Content-Security-Policy (only if accounts.google.com is reachable).
 */
const path = require('node:path');
const fs = require('node:fs');
const zlib = require('node:zlib');
const { startTestServer, addMerchant } = require('./helpers');

let chromium;
try { ({ chromium } = require('playwright')); } catch {
  try { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); } catch {
    console.error('Playwright is not installed. Run: npm i -D playwright && npx playwright install chromium');
    process.exit(1);
  }
}

const OUT = process.env.E2E_OUT || path.join(__dirname, '..', 'test-results');
fs.mkdirSync(OUT, { recursive: true });
const CLIENT_ID = 'e2e-test-client.apps.googleusercontent.com';
const MERCHANT = { email: 'owner@stylefit.test', password: 'Merchant-Pass-2026' };
const results = [];
const record = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
async function check(name, fn) {
  try { const d = await fn(); record(name, true, d || ''); } catch (err) { record(name, false, process.env.E2E_VERBOSE ? err.stack : err.message.split('\n')[0]); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

// Tiny valid PNG (solid colour) for image placeholders and uploads.
function makePng(w, h, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3).map((_, i) => [r, g, b][i % 3])]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
const PLACEHOLDER = makePng(40, 50, [200, 190, 170]);

const FAKE_GIS = `
/* TEST DOUBLE for Google Identity Services — used only by tests/e2e.js */
(function () {
  function b64url(s) { return btoa(unescape(encodeURIComponent(s))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, ''); }
  var cfg = null;
  window.google = { accounts: { id: {
    initialize: function (c) { cfg = c; window.__gisInitCount = (window.__gisInitCount || 0) + 1; },
    renderButton: function (el) {
      var b = document.createElement('button');
      b.type = 'button'; b.id = 'fake-gis-button'; b.textContent = 'Continue with Google (test double)';
      b.addEventListener('click', function () {
        var p = { iss: 'https://accounts.google.com', aud: cfg.client_id, sub: 'g-e2e-1', email: 'verified.shopper@gmail.com',
          email_verified: true, name: 'Verified Shopper', exp: Math.floor(Date.now() / 1000) + 600, nonce: cfg.nonce };
        cfg.callback({ credential: 'valid:' + b64url(JSON.stringify(p)), select_by: 'btn' });
      });
      el.appendChild(b);
    },
    prompt: function () {},
    disableAutoSelect: function () { window.__gisDisabled = true; }
  } } };
})();`;

async function fakeGoogleVerifier(token) {
  if (!token.startsWith('valid:')) throw new Error('Invalid token signature');
  return JSON.parse(Buffer.from(token.slice(6), 'base64url').toString());
}

async function newContext(browser, { gis = 'fake', viewport = { width: 1280, height: 900 } } = {}) {
  const ctx = await browser.newContext({ viewport, ignoreHTTPSErrors: true });
  await ctx.route(/images\.unsplash\.com/, r => r.fulfill({ status: 200, contentType: 'image/png', body: PLACEHOLDER }));
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  if (gis === 'fake') await ctx.route('https://accounts.google.com/gsi/client', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: FAKE_GIS }));
  return ctx;
}

/** Tracks console errors, page errors and failed same-origin requests for a page. */
function watch(page, base) {
  const problems = [];
  page.on('console', m => { if (m.type() === 'error') problems.push('console: ' + m.text()); });
  page.on('pageerror', e => problems.push('pageerror: ' + e.message));
  page.on('response', r => { if (r.url().startsWith(base) && r.status() >= 500) problems.push(`HTTP ${r.status()} ${r.url()}`); });
  return problems;
}
// Errors that are expected in this sandbox (CDNs for the AR pose model are not reachable) or by design (4xx shown to the user).
const benign = (p) => /Failed to load resource: the server responded with a status of 4\d\d|cdn\.jsdelivr|unpkg\.com|storage\.googleapis|net::ERR_|Pose model|MediaPipe|vision_bundle|ERR_TUNNEL|status of 409|status of 401/.test(p);

(async () => {
  // Use an outbound proxy if one is configured; Chromium always bypasses it for the local test server.
  const browser = await chromium.launch({ args: process.env.HTTPS_PROXY ? ['--proxy-server=' + process.env.HTTPS_PROXY] : [] });

  /* ---------------------------------------------------------------- 1. Google NOT configured */
  const plain = await startTestServer({ env: { MAX_UPLOAD_BYTES: String(5 * 1024 * 1024) } });
  {
    const ctx = await newContext(browser, { gis: 'none' });
    const page = await ctx.newPage();
    const problems = watch(page, plain.base);
    await check('1. Google login shows no fabricated accounts; missing config gives a clear message', async () => {
      await page.goto(plain.base + '/login.html');
      await page.click('[data-google-fallback]');
      const msg = await page.locator('[data-google-status]').textContent();
      assert(/not configured/i.test(msg), 'expected not-configured message, got: ' + msg);
      const html = await page.content();
      assert(!/sophia\.laurent@gmail|elena\.vance@gmail|google-account-row|google-custom-name/i.test(html), 'fake account list present');
      assert(!(await page.locator('#google-modal-backdrop').count()), 'fake modal present');
      const me = await page.evaluate(() => fetch('/api/auth/me').then(r => r.json()));
      assert(me.user === null, 'user must not be signed in');
      await page.screenshot({ path: path.join(OUT, '01-google-not-configured.png') });
      return msg.trim();
    });
    await check('   console clean on login page (Google not configured)', async () => {
      const bad = problems.filter(p => !benign(p));
      assert(!bad.length, bad.join(' | '));
    });
    await ctx.close();
  }
  await plain.close();

  /* ---------------------------------------------------------------- Main scenario (Google configured with test double) */
  const srv = await startTestServer({ env: { GOOGLE_CLIENT_ID: CLIENT_ID }, googleVerifier: fakeGoogleVerifier });
  await addMerchant(srv.db, MERCHANT);
  const base = srv.base;
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  const problems = watch(page, base);

  await check('2. Google sign-in uses the verified account returned by the server and shows its profile', async () => {
    await page.goto(base + '/login.html');
    await page.waitForSelector('#fake-gis-button');
    assert(await page.locator('[data-google-fallback]').isHidden(), 'fallback button should be hidden once GIS renders');
    await page.click('#fake-gis-button');
    await page.waitForURL(/profile\.html/);
    await page.waitForFunction(() => document.getElementById('profile-user-name').textContent.includes('Verified Shopper'));
    const email = await page.locator('#profile-user-email').textContent();
    assert(email.includes('verified.shopper@gmail.com'), email);
    assert(email.includes('Google account linked'), email);
    const stored = await page.evaluate(() => JSON.stringify(localStorage));
    assert(!/verified\.shopper|credential|token|session/i.test(stored), 'no auth data in localStorage: ' + stored);
    const cookies = await ctx.cookies();
    const sess = cookies.find(c => c.name === 'sf_session');
    assert(sess && sess.httpOnly, 'session cookie must be HttpOnly');
    await page.screenshot({ path: path.join(OUT, '02-profile-google.png') });
    return email.trim();
  });

  await check('3. A customer cannot open the merchant dashboard by URL or by editing browser storage', async () => {
    await page.evaluate(() => {
      localStorage.setItem('stylefit_current_user', JSON.stringify({ name: 'Hacker', role: 'merchant' }));
      localStorage.setItem('role', 'merchant');
      document.cookie = 'role=merchant; path=/';
    });
    const res = await page.goto(base + '/owner-dashboard.html');
    assert(/owner-login\.html\?reason=forbidden/.test(page.url()), 'expected redirect, at ' + page.url());
    assert(res.status() === 200);
    const api = await page.evaluate(() => fetch('/api/merchant/products').then(r => r.status));
    assert(api === 403, 'merchant API status ' + api);
    return 'redirected to ' + new URL(page.url()).pathname + ', API 403';
  });

  await check('4. Sign-out ends the server session and clears the header', async () => {
    await page.goto(base + '/profile.html');
    await page.waitForSelector('#btn-sign-out');
    await page.click('#btn-sign-out');
    await page.waitForURL(/index\.html/);
    const me = await page.evaluate(() => fetch('/api/auth/me').then(r => r.json()));
    assert(me.user === null, 'still signed in');
    assert(await page.locator('.btn-sign-in').isVisible(), 'Sign In button should be visible');
    assert(!(await page.locator('.user-nav-pill').count()), 'user pill should be gone');
    await page.goto(base + '/profile.html');
    await page.waitForURL(/login\.html\?next=profile\.html/);
    assert(!(await page.content()).includes('Sophia Laurent'), 'no sample profile shown when signed out');
  });

  /* ---------------------------------------------------------------- Merchant */
  const mctx = await newContext(browser);
  const mpage = await mctx.newPage();
  const mproblems = watch(mpage, base);
  const uploadPath = path.join(OUT, 'upload-test.png');
  fs.writeFileSync(uploadPath, makePng(120, 150, [110, 115, 80]));
  const badUploadPath = path.join(OUT, 'not-an-image.png');
  fs.writeFileSync(badUploadPath, 'this is not an image');

  await check('5. Merchant login rejects wrong credentials with a useful message, then accepts the right ones', async () => {
    await mpage.goto(base + '/owner-login.html');
    assert(!(await mpage.inputValue('#owner-email')), 'no prefilled merchant email');
    assert(!(await mpage.inputValue('#owner-password')), 'no prefilled password');
    await mpage.click('#merchant-login-form [type=submit]');
    assert(await mpage.locator('.field-error').count() >= 1, 'empty form should show field errors');
    await mpage.fill('#owner-email', MERCHANT.email);
    await mpage.fill('#owner-password', 'wrong-password');
    await mpage.click('#merchant-login-form [type=submit]');
    await mpage.waitForSelector('#merchant-login-status.visible');
    const msg = await mpage.locator('#merchant-login-status').textContent();
    assert(/Incorrect email or password/.test(msg), msg);
    await mpage.fill('#owner-password', MERCHANT.password);
    await mpage.click('#merchant-login-form [type=submit]');
    await mpage.waitForURL(/owner-dashboard\.html/);
    await mpage.waitForFunction(() => document.getElementById('merchant-store-name').textContent === 'StyleFit Atelier');
    await mpage.waitForFunction(() => document.getElementById('stat-active-products').textContent === '15');
    await mpage.screenshot({ path: path.join(OUT, '05-merchant-overview.png'), fullPage: true });
    return msg.trim();
  });

  await check('6. Product form rejects invalid price, quantity, image and missing fields', async () => {
    await mpage.click('[data-action="new-product"]');
    await mpage.waitForSelector('#product-dialog[open]');
    await mpage.click('#product-form-submit');
    const errs = await mpage.locator('#product-form .field-error').allTextContents();
    assert(errs.length >= 4, 'expected several errors, got ' + errs.length);
    await mpage.fill('#pf-name', 'E2E Wrap Blouse');
    await mpage.fill('#pf-description', 'A wrap blouse created by the end-to-end test.');
    await mpage.selectOption('#pf-category', 'Tops');
    await mpage.fill('#pf-price', '-20');
    await mpage.fill('#pf-stock', '2.5');
    await mpage.fill('#pf-image', 'http://insecure.example/x.jpg');
    await mpage.click('#product-form-submit');
    const errs2 = (await mpage.locator('#product-form .field-error').allTextContents()).join(' | ');
    assert(/price/i.test(errs2) && /whole number/i.test(errs2) && /https/i.test(errs2), errs2);
    await mpage.setInputFiles('#pf-image-file', badUploadPath);
    await mpage.waitForTimeout(300);
    const upErr = (await mpage.locator('#product-form .field-error').allTextContents()).join(' | ');
    assert(/JPEG, PNG or WebP/.test(upErr), 'bad upload not rejected: ' + upErr);
    assert(await mpage.locator('#product-dialog[open]').count() === 1, 'dialog should stay open');
    return errs2;
  });

  await check('7. Merchant adds a product with an uploaded image; it appears in the customer shop', async () => {
    await mpage.fill('#pf-price', '88.00');
    await mpage.fill('#pf-cost', '31.00');
    await mpage.fill('#pf-stock', '4');
    await mpage.fill('#pf-image', '');
    await mpage.setInputFiles('#pf-image-file', uploadPath);
    await mpage.waitForFunction(() => /^\/uploads\/[a-f0-9]{32}\.png$/.test(document.getElementById('pf-image').value));
    assert(await mpage.inputValue('#pf-id') === 'e2e-wrap-blouse', 'auto ID: ' + await mpage.inputValue('#pf-id'));
    await mpage.click('#product-form-submit');
    await mpage.waitForFunction(() => !document.getElementById('product-dialog').open);
    await mpage.click('[data-section-link="products"]');
    await mpage.waitForSelector('#products-body tr >> text=E2E Wrap Blouse');
    await mpage.screenshot({ path: path.join(OUT, '07-merchant-products.png'), fullPage: true });

    const shop = await ctx.newPage();
    await shop.goto(base + '/dashboard.html');
    await shop.waitForSelector('[data-product-id="e2e-wrap-blouse"]');
    const card = await shop.locator('[data-product-id="e2e-wrap-blouse"]').innerText();
    assert(card.includes('$88.00') && /4 in stock|Only 4 left/.test(card), card);
    await shop.click('.chip[data-filter="tops"]');
    assert(await shop.locator('[data-product-id="e2e-wrap-blouse"]').isVisible(), 'visible under Tops filter');
    await shop.goto(base + '/product.html?id=e2e-wrap-blouse');
    await shop.waitForFunction(() => document.getElementById('product-title-heading').textContent === 'E2E Wrap Blouse');
    const imgOk = await shop.waitForFunction(() => { const i = document.getElementById('product-main-img'); return i.complete && i.naturalWidth > 0 && i.src.includes('/uploads/'); }, null, { timeout: 10000 }).then(() => true, () => false);
    assert(imgOk, 'uploaded image should load on the product page');
    await shop.screenshot({ path: path.join(OUT, '07-shop-product-page.png') });
    await shop.close();
    return card.replace(/\s+/g, ' ').slice(0, 120);
  });

  await check('8. Merchant edits price and stock independently; shop shows the new values', async () => {
    await mpage.click('[data-section-link="inventory"]');
    const row = mpage.locator('#inventory-body tr[data-product-id="e2e-wrap-blouse"]');
    await row.locator('input[data-field="price"]').fill('-3');
    await row.locator('[data-save-field="price"]').click();
    assert(/at least 0\.50/.test(await row.locator('.field-error').textContent()), 'invalid inline price must be rejected');
    await row.locator('input[data-field="price"]').fill('72.50');
    await row.locator('[data-save-field="price"]').click();
    await mpage.waitForFunction(() => document.querySelector('#inventory-body tr[data-product-id="e2e-wrap-blouse"] input[data-field="price"]').value === '72.50' && !document.querySelector('#inventory-body tr[data-product-id="e2e-wrap-blouse"] .field-error'));
    await row.locator('input[data-field="stock"]').fill('2');
    await row.locator('[data-save-field="stock"]').click();
    await mpage.waitForFunction(() => document.querySelector('#inventory-body tr[data-product-id="e2e-wrap-blouse"] .stock-badge').textContent.includes('2'));
    const pub = await mpage.evaluate(() => fetch('/api/products/e2e-wrap-blouse').then(r => r.json()));
    assert(pub.product.price === 72.5 && pub.product.stock === 2, JSON.stringify(pub.product));
    await mpage.screenshot({ path: path.join(OUT, '08-inventory.png'), fullPage: true });
    return `price ${pub.product.price}, stock ${pub.product.stock}`;
  });

  /* ---------------------------------------------------------------- Customer cart & checkout */
  const cpage = await ctx.newPage();
  const cproblems = watch(cpage, base);
  await check('9. Cart and checkout use current prices and refuse quantities above stock', async () => {
    // Sign up a customer through the UI.
    await cpage.goto(base + '/signup.html');
    await cpage.fill('#signup-name', 'Morgan Buyer');
    await cpage.fill('#signup-email', 'morgan.buyer@example.com');
    await cpage.fill('#signup-password', 'weak');
    await cpage.fill('#signup-confirm-password', 'weak');
    await cpage.check('#signup-terms');
    await cpage.click('#btn-signup-submit');
    await cpage.waitForSelector('#signup-status.visible');
    assert(/Password needs/.test(await cpage.locator('#signup-status, .field-error').first().textContent() + await cpage.locator('#signup-form').innerText()), 'weak password should be rejected');
    await cpage.fill('#signup-password', 'Buyer-Pass-2026');
    await cpage.fill('#signup-confirm-password', 'Buyer-Pass-2026');
    await cpage.click('#btn-signup-submit');
    await cpage.waitForURL(/profile\.html/);

    await cpage.goto(base + '/product.html?id=e2e-wrap-blouse');
    await cpage.waitForFunction(() => document.querySelectorAll('.size-btn').length > 0);
    await cpage.click('.size-btn:has-text("M")');
    await cpage.click('#btn-add-to-cart');
    await cpage.click('#btn-add-to-cart');
    await cpage.click('#btn-add-to-cart'); // third exceeds stock of 2
    await cpage.waitForTimeout(200);
    const toasts = await cpage.locator('.toast').allTextContents();
    assert(toasts.some(t => /Only 2/.test(t)), 'stock limit toast missing: ' + toasts.join(' | '));
    assert(await cpage.locator('.cart-badge').first().textContent() === '2', 'badge should be 2');

    // Merchant changes the price while the item sits in the cart.
    await mpage.locator('#inventory-body tr[data-product-id="e2e-wrap-blouse"] input[data-field="price"]').fill('70.00');
    await mpage.locator('#inventory-body tr[data-product-id="e2e-wrap-blouse"] [data-save-field="price"]').click();
    await mpage.waitForFunction(() => !document.querySelector('#inventory-body tr[data-product-id="e2e-wrap-blouse"] [aria-busy]'));
    await mpage.waitForTimeout(300);

    await cpage.goto(base + '/cart.html');
    await cpage.waitForSelector('.cart-item[data-product-id="e2e-wrap-blouse"]');
    await cpage.waitForFunction(() => document.getElementById('summary-subtotal').textContent === '$140.00');
    const plusDisabled = await cpage.locator('.cart-item[data-product-id="e2e-wrap-blouse"] .stepper-btn.plus').isDisabled();
    assert(plusDisabled, 'plus button must be disabled at stock limit');
    await cpage.fill('#cart-promo-code', 'NOTREAL');
    await cpage.click('#btn-apply-promo');
    await cpage.waitForSelector('#cart-promo-status.form-status-error');
    await cpage.fill('#cart-promo-code', 'SPRING30');
    await cpage.click('#btn-apply-promo');
    await cpage.waitForFunction(() => document.getElementById('summary-discount').textContent.includes('42.00'));
    const total = await cpage.locator('#summary-total').textContent();
    await cpage.screenshot({ path: path.join(OUT, '09-cart.png'), fullPage: true });

    await cpage.click('#btn-proceed-checkout');
    await cpage.waitForURL(/checkout\.html/);
    await cpage.waitForFunction((t) => document.getElementById('checkout-total').textContent === t, total);
    const html = await cpage.content();
    assert(!/pay-card|pay-cvv|Card Number|Security Code/.test(html), 'card fields must not exist');
    assert(/Demo mode/i.test(await cpage.locator('#checkout-provider-note').innerText()), 'demo mode must be labelled');
    await cpage.screenshot({ path: path.join(OUT, '09-checkout.png'), fullPage: true });
    return `subtotal $140.00 at the merchant's new price, total ${total}`;
  });

  await check('10. Order stays unpaid until the (demo) payment is confirmed, then shows as paid', async () => {
    await cpage.fill('#ship-phone', '+1 555 010 2030');
    await cpage.fill('#ship-address', '12 Test Lane');
    await cpage.fill('#ship-city', 'Portland');
    await cpage.fill('#ship-state', 'OR');
    await cpage.fill('#ship-zip', '97201');
    await cpage.click('#btn-place-order');
    await cpage.waitForURL(/pay-demo\.html/);
    await cpage.waitForSelector('#demo-pay-summary >> text=Amount');
    assert(/DEMO PAYMENT SIMULATOR/.test(await cpage.locator('.demo-pay-banner').innerText()), 'demo banner');
    const pending = await cpage.evaluate(() => fetch('/api/orders').then(r => r.json()));
    assert(pending.orders[0].paymentStatus === 'pending', 'order must be pending before payment, got ' + pending.orders[0].paymentStatus);
    const stockNow = await cpage.evaluate(() => fetch('/api/products/e2e-wrap-blouse').then(r => r.json()).then(d => d.product.stock));
    assert(stockNow === 0, 'stock reserved, now ' + stockNow);
    await cpage.screenshot({ path: path.join(OUT, '10-demo-pay.png') });
    await cpage.click('[data-demo-outcome="success"]');
    await cpage.waitForURL(/checkout-success\.html/);
    await cpage.waitForFunction(() => /Payment confirmed/.test(document.getElementById('checkout-result-title').textContent));
    assert(/DEMO/.test(await cpage.locator('#checkout-result-message').textContent()), 'demo label on result');
    assert(await cpage.evaluate(() => JSON.parse(localStorage.getItem('stylefit_cart') || '[]').length) === 0, 'cart cleared after confirmed payment');
    await cpage.goto(base + '/orders.html');
    await cpage.waitForSelector('#customer-orders .card');
    const text = await cpage.locator('#customer-orders').innerText();
    assert(/\bPaid\b/i.test(text) && /\bDemo\b/i.test(text) && /E2E Wrap Blouse/i.test(text), text.slice(0, 200));
    await cpage.screenshot({ path: path.join(OUT, '10-customer-orders.png'), fullPage: true });
    // Sold-out product cannot be added.
    await cpage.goto(base + '/product.html?id=e2e-wrap-blouse');
    await cpage.waitForFunction(() => document.getElementById('btn-add-to-cart').disabled);
    return 'pending → paid (demo), stock 2 → 0, product now sold out';
  });

  await check('11. Merchant sees the order and payment record and can update the order status', async () => {
    await mpage.click('[data-section-link="orders"]');
    await mpage.waitForSelector('#orders-body tr >> text=E2E Wrap Blouse');
    const row = await mpage.locator('#orders-body tr').first().innerText();
    assert(/Paid/i.test(row) && /Demo/i.test(row) && /CUS-/i.test(row), row);
    assert(!/morgan\.buyer@example\.com/.test(row), 'email should not be listed');
    await mpage.locator('#orders-body button:has-text("Details")').first().click();
    await mpage.waitForSelector('#order-dialog-actions button:has-text("Mark as processing")');
    await mpage.click('#order-dialog-actions button:has-text("Mark as processing")');
    await mpage.waitForSelector('#order-dialog-status.form-status-success');
    const detail = await mpage.locator('#order-dialog-body').innerText();
    assert(/Order status changed/.test(detail) && /m\*+@example\.com/.test(detail), detail.slice(0, 300));
    await mpage.screenshot({ path: path.join(OUT, '11-order-detail.png') });
    await mpage.keyboard.press('Escape');
    await mpage.click('[data-section-link="payments"]');
    await mpage.waitForSelector('#payments-body tr >> text=demo_pay_');
    const pay = await mpage.locator('#payments-body tr').first().innerText();
    assert(/Paid/i.test(pay) && /Demo/i.test(pay), pay);
    const gross = await mpage.locator('#pay-stat-gross').textContent();
    await mpage.screenshot({ path: path.join(OUT, '11-payments.png'), fullPage: true });
    return `payments row: ${pay.replace(/\s+/g, ' ')}; gross ${gross}`;
  });

  await check('12. Delete requires confirmation and removes the product from the shop', async () => {
    await mpage.click('[data-section-link="products"]');
    await mpage.fill('#product-search', 'e2e');
    await mpage.click('button[aria-label="Delete E2E Wrap Blouse"]');
    await mpage.waitForSelector('#confirm-dialog[open]');
    await mpage.click('#confirm-cancel');
    assert(await mpage.locator('#products-body >> text=E2E Wrap Blouse').count() === 1, 'cancel must keep the product');
    await mpage.click('button[aria-label="Delete E2E Wrap Blouse"]');
    await mpage.click('#confirm-ok');
    await mpage.waitForSelector('#products-body >> text=No products match');
    const res = await mpage.evaluate(() => fetch('/api/products/e2e-wrap-blouse').then(r => r.status));
    assert(res === 404, 'public API ' + res);
    const shop = await ctx.newPage();
    await shop.goto(base + '/dashboard.html');
    await shop.waitForSelector('.product-card[data-product-id]');
    assert(!(await shop.locator('[data-product-id="e2e-wrap-blouse"]').count()), 'still in shop');
    await shop.close();
  });

  await check('12b. Stock +/- buttons, "Out of stock" status and colours reach the shop', async () => {
    await mpage.click('[data-section-link="overview"]');
    assert(await mpage.locator('.quick-actions [data-action="new-product"]').isVisible(), 'Add New Garment on overview');
    await mpage.waitForFunction(() => /^\d+$/.test(document.getElementById('stat-total-products').textContent));
    await mpage.click('.quick-actions [data-section-link="inventory"]');
    const row = '#inventory-body tr[data-product-id="ribbed-knit-tee"]';
    const before = Number(await mpage.inputValue(`${row} input[data-field="stock"]`));
    await mpage.click(`${row} [data-stock-step="1"]`);
    await mpage.waitForFunction(([sel, n]) => document.querySelector(sel + ' input[data-field="stock"]').value === String(n), [row, before + 1]);
    await mpage.click(`${row} [data-stock-step="-1"]`);
    await mpage.waitForFunction(([sel, n]) => document.querySelector(sel + ' input[data-field="stock"]').value === String(n), [row, before]);
    // Mark as out of stock and add colours through the edit form.
    await mpage.click('[data-section-link="products"]');
    await mpage.fill('#product-search', 'ribbed');
    await mpage.click('button[aria-label="Edit Ribbed Fine Knit Tee"]');
    await mpage.selectOption('#pf-status', 'out_of_stock');
    await mpage.fill('#pf-colors', 'Oat, Charcoal');
    await mpage.click('#product-form-submit');
    await mpage.waitForFunction(() => !document.getElementById('product-dialog').open);
    await mpage.waitForSelector('#products-body tr >> text=Out of stock');
    const shop = await ctx.newPage();
    await shop.goto(base + '/product.html?id=ribbed-knit-tee');
    await shop.waitForSelector('#product-colors');
    assert(/Oat, Charcoal/.test(await shop.locator('#product-colors').innerText()), 'colours on product page');
    await shop.waitForFunction(() => document.getElementById('btn-add-to-cart').disabled);
    await shop.screenshot({ path: path.join(OUT, '12b-out-of-stock-product.png') });
    // Restore.
    await mpage.click('button[aria-label="Edit Ribbed Fine Knit Tee"]');
    await mpage.selectOption('#pf-status', 'active');
    await mpage.click('#product-form-submit');
    await mpage.waitForFunction(() => !document.getElementById('product-dialog').open);
    await shop.goto(base + '/product.html?id=ribbed-knit-tee');
    await shop.waitForFunction(() => document.querySelectorAll('.size-btn').length > 0);
    assert(!(await shop.locator('#btn-add-to-cart').isDisabled()), 'buyable again');
    await shop.close();
    return `stock ${before} → ${before + 1} → ${before}; out-of-stock product cannot be added to cart`;
  });

  await check('12c. Sales report, store settings and account sections work', async () => {
    await mpage.click('[data-section-link="reports"]');
    await mpage.waitForFunction(() => document.getElementById('rep-orders').textContent !== '—');
    const orders = await mpage.locator('#rep-orders').textContent();
    assert(orders === '1', 'one paid demo order in report, got ' + orders);
    assert(/E2E Wrap Blouse/.test(await mpage.locator('#rep-top-body').innerText()), 'top products');
    assert(/DEMO/.test(await mpage.locator('#rep-gross-note').textContent()), 'demo labelled');
    await mpage.screenshot({ path: path.join(OUT, '12c-reports.png'), fullPage: true });

    await mpage.click('[data-section-link="settings"]');
    await mpage.fill('#st-name', 'X');
    await mpage.click('#settings-submit');
    await mpage.waitForSelector('#settings-status.form-status-error');
    await mpage.fill('#st-name', 'StyleFit Atelier Studio');
    await mpage.fill('#st-threshold', '8');
    await mpage.click('#settings-submit');
    await mpage.waitForSelector('#settings-status.form-status-success');
    assert(await mpage.locator('#merchant-store-name').textContent() === 'StyleFit Atelier Studio', 'store name in sidebar');
    await mpage.screenshot({ path: path.join(OUT, '12c-settings.png'), fullPage: true });

    await mpage.click('[data-section-link="account"]');
    assert(await mpage.locator('#acct-email').textContent() === MERCHANT.email, 'account email');
    await mpage.fill('#pw-current', 'wrong-password-1');
    await mpage.fill('#pw-new', 'New-Merchant-Pass-27');
    await mpage.fill('#pw-confirm', 'New-Merchant-Pass-27');
    await mpage.click('#password-submit');
    await mpage.waitForSelector('#password-status.form-status-error');
    await mpage.fill('#pw-current', MERCHANT.password);
    await mpage.fill('#pw-new', 'New-Merchant-Pass-27');
    await mpage.fill('#pw-confirm', 'New-Merchant-Pass-27');
    await mpage.click('#password-submit');
    await mpage.waitForSelector('#password-status.form-status-success');
    MERCHANT.password = 'New-Merchant-Pass-27';
    await mpage.screenshot({ path: path.join(OUT, '12c-account.png'), fullPage: true });
    return 'report shows 1 paid demo order; settings saved; password changed';
  });

  await check('13. Dark mode persists across navigation and styles the dashboard', async () => {
    await cpage.goto(base + '/settings.html');
    await cpage.click('.toggle-switch[data-setting="dark-mode"]');
    await cpage.goto(base + '/dashboard.html');
    assert(await cpage.evaluate(() => document.body.classList.contains('dark-theme')), 'shop not dark');
    // Merchant context: toggle from the sidebar and reload.
    await mpage.click('[data-theme-toggle]');
    await mpage.reload();
    await mpage.waitForFunction(() => document.getElementById('merchant-store-name').textContent === 'StyleFit Atelier Studio');
    const bg = await mpage.evaluate(() => getComputedStyle(document.querySelector('.admin-content')).backgroundColor);
    assert(bg === 'rgb(28, 26, 22)', 'dashboard background ' + bg);
    const card = await mpage.evaluate(() => getComputedStyle(document.querySelector('.stat-card')).backgroundColor);
    assert(card === 'rgb(36, 34, 29)', 'card background ' + card);
    await mpage.screenshot({ path: path.join(OUT, '13-dashboard-dark.png'), fullPage: true });
    await mpage.click('[data-section-link="products"]');
    await mpage.click('[data-action="new-product"]');
    await mpage.waitForSelector('#product-dialog[open]');
    const dlg = await mpage.evaluate(() => getComputedStyle(document.getElementById('product-dialog')).backgroundColor);
    assert(dlg === 'rgb(36, 34, 29)', 'dialog background ' + dlg);
    await mpage.screenshot({ path: path.join(OUT, '13-product-dialog-dark.png') });
    await mpage.keyboard.press('Escape');
    await mpage.click('[data-theme-toggle]');
    return `admin bg ${bg}`;
  });

  await check('14. Existing customer pages and the AR studio still load and work', async () => {
    const pages = ['index.html', 'dashboard.html', 'product.html?id=olive-silk-midi', 'cart.html', 'fittingroom.html', 'settings.html', 'forgot-password.html', 'login.html', 'signup.html', 'orders.html', 'profile.html', 'ar.html?id=classic-storm-trench'];
    const p = await ctx.newPage();
    const errs = watch(p, base);
    for (const u of pages) {
      const r = await p.goto(base + '/' + u);
      assert(r.status() === 200, `${u} → ${r.status()}`);
      await p.waitForLoadState('networkidle').catch(() => {});
    }
    // Home page cards were refreshed from live data.
    await p.goto(base + '/index.html');
    await p.waitForSelector('.product-card[data-product-id="olive-silk-midi"]');
    // AR studio builds its garment list from the live catalogue and selects the requested item.
    await p.goto(base + '/ar.html?id=classic-storm-trench');
    await p.waitForFunction(() => document.querySelectorAll('.ar-garment-btn').length >= 15);
    await p.waitForFunction(() => document.getElementById('ar-current-garment-name').textContent.includes('Trench'));
    await p.click('.ar-garment-btn[data-garment="ribbed-knit-tee"]');
    await p.waitForFunction(() => document.getElementById('ar-current-garment-name').textContent.includes('Ribbed'));
    await p.click('#btn-mode-upload').catch(() => {});
    await p.screenshot({ path: path.join(OUT, '14-ar-studio.png') });
    const csp = errs.filter(e => /Content Security Policy|Refused to/.test(e) && !/cdn\.jsdelivr|unpkg/.test(e));
    assert(!csp.length, csp.join(' | '));
    const bad = errs.filter(e => !benign(e));
    assert(!bad.length, bad.join(' | '));
    await p.close();
    return `${pages.length} pages OK; AR list has ${15} catalogue items`;
  });

  await check('15. Mobile layout (390px): no horizontal scrolling on new and changed pages', async () => {
    const mob = await newContext(browser, { viewport: { width: 390, height: 844 } });
    const mp = await mob.newPage();
    await mp.goto(base + '/owner-login.html');
    await mp.fill('#owner-email', MERCHANT.email);
    await mp.fill('#owner-password', MERCHANT.password);
    await mp.click('#merchant-login-form [type=submit]');
    await mp.waitForURL(/owner-dashboard/);
    const out = [];
    for (const section of ['overview', 'products', 'inventory', 'orders', 'payments', 'reports', 'settings', 'account']) {
      await mp.goto(base + '/owner-dashboard.html#' + section);
      await mp.waitForFunction(() => document.getElementById('merchant-store-name').textContent !== 'Loading...');
      await mp.waitForTimeout(400);
      const w = await mp.evaluate(() => document.documentElement.scrollWidth);
      out.push(`${section}:${w}`);
      assert(w <= 392, `dashboard #${section} scrollWidth ${w}`);
      if (['products', 'overview', 'inventory', 'reports'].includes(section)) await mp.screenshot({ path: path.join(OUT, `15-mobile-${section}.png`), fullPage: true });
    }
    for (const u of ['checkout.html', 'cart.html', 'pay-demo.html', 'checkout-success.html', 'owner-login.html', 'login.html']) {
      await mp.goto(base + '/' + u);
      await mp.waitForTimeout(300);
      const w = await mp.evaluate(() => document.documentElement.scrollWidth);
      out.push(`${u}:${w}`);
      assert(w <= 392, `${u} scrollWidth ${w}`);
    }
    await mp.goto(base + '/dashboard.html');
    await mp.waitForSelector('.product-card[data-product-id]');
    await mp.screenshot({ path: path.join(OUT, '15-mobile-shop.png') });
    await mob.close();
    return out.join(' ');
  });

  await check('   no unexpected console errors during customer + merchant flows', async () => {
    const all = [...problems, ...mproblems, ...cproblems].filter(p => !benign(p));
    assert(!all.length, all.join(' | '));
  });

  await ctx.close();
  await mctx.close();
  await srv.close();

  /* ---------------------------------------------------------------- Real Google script with dummy client ID */
  const real = await startTestServer({ env: { GOOGLE_CLIENT_ID: '000000000000-stylefitdummy.apps.googleusercontent.com' } });
  {
    const rctx = await browser.newContext({ ignoreHTTPSErrors: true });
    await rctx.route(/images\.unsplash\.com/, r => r.fulfill({ status: 200, contentType: 'image/png', body: PLACEHOLDER }));
    const rp = await rctx.newPage();
    const errs = watch(rp, real.base);
    await check('16. Real Google Identity Services script loads under our CSP and renders the official button', async () => {
      await rp.goto(real.base + '/login.html');
      const state = await rp.waitForFunction(() => {
        const slot = document.querySelector('[data-google-button]');
        const status = document.querySelector('[data-google-status]').textContent;
        if (slot && !slot.hidden && slot.querySelector('iframe, div[role=button]')) return 'button';
        if (/unavailable/i.test(status)) return 'unavailable:' + status;
        return false;
      }, null, { timeout: 20000 }).then(h => h.jsonValue()).catch(() => 'timeout');
      await rp.screenshot({ path: path.join(OUT, '16-real-gis.png') });
      const cspErrors = errs.filter(e => /Content Security Policy/.test(e) && /google/.test(e));
      assert(!cspErrors.length, cspErrors.join(' | '));
      if (state !== 'button') throw new Error('GIS did not render (network?): ' + state);
      return 'official Google button rendered (a dummy client ID cannot complete sign-in)';
    });
    await rctx.close();
  }
  await real.close();

  await browser.close();
  const failed = results.filter(r => !r.ok);
  fs.writeFileSync(path.join(OUT, 'e2e-results.json'), JSON.stringify(results, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${OUT}`);
  process.exit(failed.length ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });

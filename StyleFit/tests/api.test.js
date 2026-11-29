'use strict';
/**
 * API tests: authentication, role checks, product management, checkout, payments and webhooks.
 * Run with `npm test`. Uses an in-memory database; Google and Stripe are replaced by local
 * stand-ins (see the notes on each test), so no real credentials or network are needed.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Stripe = require('stripe');
const { startTestServer, addMerchant, Client, SHIPPING, PRODUCT } = require('./helpers');

const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const MERCHANT = { email: 'owner@stylefit.test', password: 'Merchant-Pass-2026' };

test('public catalogue contains the in-stock Hinglish target product', async () => {
  const srv = await startTestServer();
  try {
    const response = await new Client(srv.base).get('/api/products');
    assert.equal(response.status, 200);
    const item = response.data.products.find((product) => product.id === 'mehrin-wrap-dress-pink-xs');
    assert.ok(item, 'Mehrin pink dress is seeded into the shop catalogue');
    assert.equal(item.brand, 'Mehrin');
    assert.equal(item.category, 'Dresses');
    assert.deepEqual(item.colors, ['pink']);
    assert.deepEqual(item.sizes, ['XS']);
    assert.equal(item.price, 3399);
    assert.ok(item.stock > 0);
  } finally { await srv.close(); }
});

// Stand-in for google-auth-library's verifyIdToken: accepts tokens of the form
// "valid:<base64url JSON payload>" and rejects anything else, like a bad signature would be.
async function fakeGoogleVerifier(token) {
  if (!token.startsWith('valid:')) throw new Error('Invalid token signature');
  return JSON.parse(Buffer.from(token.slice(6), 'base64url').toString());
}
const googleToken = (claims) => 'valid:' + Buffer.from(JSON.stringify({
  iss: 'https://accounts.google.com', aud: CLIENT_ID, sub: '1234567890', email: 'real.user@gmail.com',
  email_verified: true, name: 'Real User', exp: Math.floor(Date.now() / 1000) + 600, ...claims
})).toString('base64url');

async function signUpCustomer(base, email = `c${crypto.randomBytes(4).toString('hex')}@example.com`) {
  const c = new Client(base);
  const r = await c.post('/api/auth/signup', { name: 'Casey Customer', email, password: 'Customer-Pass-1' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return c;
}

async function merchantClient(base, creds = MERCHANT) {
  const m = new Client(base);
  const r = await m.post('/api/auth/merchant/login', creds);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return m;
}

test('Google sign-in without configuration fails clearly and never fakes a login', async () => {
  const srv = await startTestServer();
  try {
    const c = new Client(srv.base);
    const cfg = await c.get('/api/config');
    assert.equal(cfg.data.googleClientId, null);
    const nonce = await c.post('/api/auth/google/nonce');
    assert.equal(nonce.status, 503);
    assert.equal(nonce.data.code, 'google_not_configured');
    const login = await c.post('/api/auth/google', { credential: googleToken({}) });
    assert.equal(login.status, 503);
    assert.equal((await c.get('/api/auth/me')).data.user, null);
  } finally { await srv.close(); }
});

test('Google sign-in only accepts verified tokens with the right audience, issuer, expiry and nonce', async () => {
  const srv = await startTestServer({ env: { GOOGLE_CLIENT_ID: CLIENT_ID }, googleVerifier: fakeGoogleVerifier });
  try {
    const c = new Client(srv.base);
    assert.equal((await c.get('/api/config')).data.googleClientId, CLIENT_ID);

    // A forged/unsigned token is rejected.
    let nonce = (await c.post('/api/auth/google/nonce')).data.nonce;
    let r = await c.post('/api/auth/google', { credential: 'forged.jwt.token' });
    assert.equal(r.status, 401);

    const attempt = async (claims) => {
      nonce = (await c.post('/api/auth/google/nonce')).data.nonce;
      return c.post('/api/auth/google', { credential: googleToken({ nonce, ...claims }) });
    };
    assert.equal((await attempt({ aud: 'someone-else.apps.googleusercontent.com' })).status, 401, 'wrong audience');
    assert.equal((await attempt({ iss: 'https://evil.example' })).status, 401, 'wrong issuer');
    assert.equal((await attempt({ exp: Math.floor(Date.now() / 1000) - 10 })).status, 401, 'expired');
    assert.equal((await attempt({ nonce: 'replayed-nonce' })).status, 401, 'nonce mismatch');
    assert.equal((await attempt({ email_verified: false })).status, 403, 'unverified email');
    assert.equal((await c.get('/api/auth/me')).data.user, null, 'no session after failures');

    // A token without first requesting a nonce is rejected (prevents replay of captured tokens).
    const c2 = new Client(srv.base);
    r = await c2.post('/api/auth/google', { credential: googleToken({ nonce: 'anything' }) });
    assert.equal(r.status, 401);

    r = await attempt({});
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.user.email, 'real.user@gmail.com', 'profile comes from the verified token');
    assert.equal(r.data.user.role, 'customer');
    const me = await c.get('/api/auth/me');
    assert.equal(me.data.user.email, 'real.user@gmail.com');
    assert.equal(me.data.user.googleLinked, true);

    // Nonce is single-use: replaying the same token fails.
    r = await c.post('/api/auth/google', { credential: googleToken({ nonce }) });
    assert.equal(r.status, 401);

    // Google cannot be used to enter a merchant account.
    await addMerchant(srv.db, MERCHANT);
    const c3 = new Client(srv.base);
    const n3 = (await c3.post('/api/auth/google/nonce')).data.nonce;
    r = await c3.post('/api/auth/google', { credential: googleToken({ nonce: n3, sub: '999', email: MERCHANT.email }) });
    assert.equal(r.status, 403);
  } finally { await srv.close(); }
});

test('sign-out invalidates the server session', async () => {
  const srv = await startTestServer();
  try {
    const c = await signUpCustomer(srv.base);
    const stolenCookie = c.cookieHeader();
    assert.ok((await c.get('/api/auth/me')).data.user);
    assert.equal((await c.post('/api/auth/logout')).status, 200);
    assert.equal((await c.get('/api/auth/me')).data.user, null);
    // Re-using the old cookie after logout does not work either.
    const res = await fetch(srv.base + '/api/auth/me', { headers: { cookie: stolenCookie } });
    assert.equal((await res.json()).user, null);
  } finally { await srv.close(); }
});

test('session cookies are HttpOnly + SameSite and no token reaches the response body', async () => {
  const srv = await startTestServer();
  try {
    const c = new Client(srv.base);
    await c.get('/api/auth/me');
    const res = await fetch(srv.base + '/api/auth/signup', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: c.cookieHeader(), 'x-csrf-token': c.csrf() },
      body: JSON.stringify({ name: 'Cookie Check', email: 'cookie@example.com', password: 'Customer-Pass-1' })
    });
    const session = res.headers.getSetCookie().find(s => /^sf_session=[^;]+/.test(s));
    assert.match(session, /HttpOnly/i);
    assert.match(session, /SameSite=Lax/i);
    const body = await res.text();
    assert.ok(!body.includes(session.split(';')[0].split('=')[1]));
    assert.ok(!/password/i.test(body));
  } finally { await srv.close(); }
});

test('CSRF token and origin are required for state-changing requests', async () => {
  const srv = await startTestServer();
  try {
    const c = new Client(srv.base);
    await c.get('/api/auth/me');
    let r = await c.post('/api/auth/signup', { name: 'No Token', email: 'nt@example.com', password: 'Customer-Pass-1' }, { headers: { 'x-csrf-token': '' } });
    assert.equal(r.status, 403);
    r = await c.post('/api/auth/signup', { name: 'Evil', email: 'evil@example.com', password: 'Customer-Pass-1' }, { headers: { 'x-csrf-token': c.csrf(), origin: 'https://evil.example' } });
    assert.equal(r.status, 403);
  } finally { await srv.close(); }
});

test('customers cannot reach merchant pages or APIs, whatever they put in cookies or storage', async () => {
  const srv = await startTestServer();
  try {
    await addMerchant(srv.db, MERCHANT);
    const anon = new Client(srv.base);
    let r = await anon.get('/owner-dashboard.html');
    assert.equal(r.status, 302);
    assert.match(r.headers.get('location'), /owner-login\.html\?reason=signin/);
    assert.equal((await anon.get('/api/merchant/products')).status, 401);

    const cust = await signUpCustomer(srv.base);
    r = await cust.get('/owner-dashboard.html');
    assert.equal(r.status, 302);
    assert.match(r.headers.get('location'), /reason=forbidden/);
    for (const [m, u] of [['GET', '/api/merchant/products'], ['POST', '/api/merchant/products'], ['GET', '/api/merchant/orders'], ['GET', '/api/merchant/payments'], ['GET', '/api/merchant/summary'], ['DELETE', '/api/merchant/products/olive-silk-midi']]) {
      assert.equal((await cust.req(m, u, m === 'POST' ? { body: PRODUCT } : {})).status, 403, `${m} ${u}`);
    }
    // Client-side tampering: a fake "role" cookie or legacy localStorage-style values change nothing.
    cust.cookies.set('role', 'merchant');
    cust.cookies.set('stylefit_current_user', encodeURIComponent(JSON.stringify({ role: 'merchant' })));
    assert.equal((await cust.get('/api/merchant/products')).status, 403);
    // Customer credentials do not work on the merchant login.
    const r2 = await new Client(srv.base).post('/api/auth/merchant/login', { email: 'nobody@example.com', password: 'Customer-Pass-1' });
    assert.equal(r2.status, 401);

    const m = await merchantClient(srv.base);
    r = await m.get('/owner-dashboard.html');
    assert.equal(r.status, 200);
  } finally { await srv.close(); }
});

test('merchant login validates credentials, locks after repeated failures, and sessions expire', async () => {
  const srv = await startTestServer();
  try {
    await addMerchant(srv.db, MERCHANT);
    const c = new Client(srv.base);
    for (let i = 0; i < 5; i++) {
      const r = await c.post('/api/auth/merchant/login', { email: MERCHANT.email, password: 'wrong-password-1' });
      assert.equal(r.status, 401);
      assert.equal(r.data.error, 'Incorrect email or password.');
    }
    const locked = await c.post('/api/auth/merchant/login', MERCHANT);
    assert.equal(locked.status, 429, 'locked even with the right password');
    srv.db.prepare('UPDATE users SET locked_until = NULL').run();

    const m = await merchantClient(srv.base);
    assert.equal((await m.get('/api/merchant/products')).status, 200);
    // Simulate 31 minutes of inactivity.
    srv.db.prepare('UPDATE sessions SET last_seen = ?').run(Date.now() - 31 * 60e3);
    const expired = await m.get('/api/merchant/products');
    assert.equal(expired.status, 401);
    assert.equal(expired.data.code, 'session_expired');
  } finally { await srv.close(); }
});

test('merchant can add, edit price/stock, and delete products; the shop reflects every change', async () => {
  const srv = await startTestServer();
  try {
    await addMerchant(srv.db, MERCHANT);
    const m = await merchantClient(srv.base);
    const shop = new Client(srv.base);

    let r = await m.post('/api/merchant/products', PRODUCT);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.product.price, 79.5);
    let pub = (await shop.get('/api/products')).data.products.find(p => p.id === PRODUCT.id);
    assert.ok(pub, 'new product visible in the shop');
    assert.equal(pub.costPrice, undefined, 'cost price is never exposed publicly');
    assert.deepEqual(pub.sizes, ['S', 'M', 'L']);
    assert.equal(pub.arSilhouette, 'slim-contour');

    r = await m.post('/api/merchant/products', PRODUCT);
    assert.equal(r.status, 400);
    assert.ok(r.data.fields.id, 'duplicate ID rejected');

    r = await m.patch(`/api/merchant/products/${PRODUCT.id}`, { price: '64.00' });
    assert.equal(r.status, 200);
    assert.equal(r.data.product.price, 64);
    assert.equal(r.data.product.stock, 3, 'stock unchanged by price edit');
    r = await m.patch(`/api/merchant/products/${PRODUCT.id}`, { stock: '12' });
    assert.equal(r.data.product.stock, 12);
    assert.equal(r.data.product.price, 64, 'price unchanged by stock edit');
    pub = (await shop.get(`/api/products/${PRODUCT.id}`)).data.product;
    assert.equal(pub.price, 64);
    assert.equal(pub.stock, 12);

    // Stale edit is rejected instead of silently overwriting.
    r = await m.patch(`/api/merchant/products/${PRODUCT.id}`, { stock: '1', expectedUpdatedAt: '2000-01-01T00:00:00.000Z' });
    assert.equal(r.status, 409);

    // Draft products disappear from the shop.
    await m.patch(`/api/merchant/products/${PRODUCT.id}`, { status: 'draft' });
    assert.equal((await shop.get(`/api/products/${PRODUCT.id}`)).status, 404);
    await m.patch(`/api/merchant/products/${PRODUCT.id}`, { status: 'active' });

    r = await m.del(`/api/merchant/products/${PRODUCT.id}`);
    assert.equal(r.status, 200);
    assert.equal((await shop.get(`/api/products/${PRODUCT.id}`)).status, 404);
    assert.ok(!(await m.get('/api/merchant/products')).data.products.some(p => p.id === PRODUCT.id));
    const q = await shop.post('/api/checkout/quote', { items: [{ productId: PRODUCT.id, size: 'M', qty: 1 }] });
    assert.equal(q.data.problems[0].code, 'unavailable', 'cart sees deleted product as unavailable');
    r = await m.post('/api/merchant/products', PRODUCT);
    assert.equal(r.status, 400, 'IDs of deleted products stay reserved');

    const audit = srv.db.prepare("SELECT action FROM audit_log WHERE entity = 'product' AND entity_id = ? ORDER BY id").all(PRODUCT.id).map(a => a.action);
    assert.deepEqual(audit.slice(0, 2), ['product.created', 'product.updated']);
    assert.ok(audit.includes('product.deleted'));
  } finally { await srv.close(); }
});

test('invalid product fields are rejected by the server', async () => {
  const srv = await startTestServer();
  try {
    await addMerchant(srv.db, MERCHANT);
    const m = await merchantClient(srv.base);
    const cases = [
      [{ price: '-5' }, 'price'], [{ price: 'abc' }, 'price'], [{ price: '12.345' }, 'price'], [{ price: '' }, 'price'],
      [{ stock: '-1' }, 'stock'], [{ stock: '2.5' }, 'stock'], [{ stock: '' }, 'stock'],
      [{ name: '' }, 'name'], [{ description: '' }, 'description'], [{ category: 'Shoes' }, 'category'],
      [{ image: '' }, 'image'], [{ image: 'http://insecure.example/x.jpg' }, 'image'], [{ image: 'javascript:alert(1)' }, 'image'],
      [{ id: 'Bad ID!' }, 'id'], [{ sizes: [] }, 'sizes'], [{ costPrice: '-1' }, 'costPrice'],
      [{ originalPrice: '10' }, 'originalPrice'], [{ arSilhouette: 'nope' }, 'arSilhouette'], [{ status: 'live' }, 'status']
    ];
    for (const [override, field] of cases) {
      const r = await m.post('/api/merchant/products', { ...PRODUCT, id: 'x-' + crypto.randomBytes(3).toString('hex'), ...override });
      assert.equal(r.status, 400, `${JSON.stringify(override)} should be rejected`);
      assert.ok(r.data.fields[field], `${field} error for ${JSON.stringify(override)}: ${JSON.stringify(r.data.fields)}`);
    }
    let r = await m.patch('/api/merchant/products/olive-silk-midi', { price: '-1' });
    assert.equal(r.status, 400);
    r = await m.patch('/api/merchant/products/olive-silk-midi', { stock: 'lots' });
    assert.equal(r.status, 400);
    assert.equal((await new Client(srv.base).get('/api/products/olive-silk-midi')).data.product.price, 185, 'failed update changed nothing');
  } finally { await srv.close(); }
});

test('image uploads accept real JPEG/PNG/WebP only, within the size limit', async () => {
  const srv = await startTestServer({ env: { MAX_UPLOAD_BYTES: String(200 * 1024) } });
  try {
    await addMerchant(srv.db, MERCHANT);
    const m = await merchantClient(srv.base);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), crypto.randomBytes(64)]);
    const up = (buf, name, type) => { const fd = new FormData(); fd.append('image', new Blob([buf], { type }), name); return m.req('POST', '/api/merchant/uploads', { form: fd }); };

    let r = await up(png, 'photo.png', 'image/png');
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.match(r.data.url, /^\/uploads\/[a-f0-9]{32}\.png$/);
    const served = await fetch(srv.base + r.data.url);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('x-content-type-options'), 'nosniff');

    r = await up(Buffer.from('<svg onload="alert(1)"></svg>'), 'evil.png', 'image/png');
    assert.equal(r.status, 400, 'content is sniffed, not trusted from the name/type');
    r = await up(Buffer.from('<html>hi</html>'), 'x.html', 'text/html');
    assert.equal(r.status, 400);
    r = await up(Buffer.concat([png, crypto.randomBytes(300 * 1024)]), 'big.png', 'image/png');
    assert.equal(r.status, 400);
    assert.match(r.data.error, /too large/);

    const cust = await signUpCustomer(srv.base);
    const fd = new FormData(); fd.append('image', new Blob([png], { type: 'image/png' }), 'a.png');
    assert.equal((await cust.req('POST', '/api/merchant/uploads', { form: fd })).status, 403);
  } finally { await srv.close(); }
});

test('merchants are isolated from each other', async () => {
  const srv = await startTestServer();
  try {
    await addMerchant(srv.db, MERCHANT);
    await addMerchant(srv.db, { email: 'other@boutique.test', password: 'Other-Merchant-99', storeName: 'Other Boutique' });
    const other = await merchantClient(srv.base, { email: 'other@boutique.test', password: 'Other-Merchant-99' });
    assert.equal((await other.get('/api/merchant/products')).data.products.length, 0);
    assert.equal((await other.patch('/api/merchant/products/olive-silk-midi', { price: '1.00' })).status, 404);
    assert.equal((await other.del('/api/merchant/products/olive-silk-midi')).status, 404);
    assert.equal((await other.put('/api/merchant/products/olive-silk-midi', { ...PRODUCT })).status, 404);

    // An order for merchant 1's product is invisible to merchant 2.
    const cust = await signUpCustomer(srv.base);
    const co = await cust.post('/api/checkout', { items: [{ productId: 'olive-silk-midi', size: 'M', qty: 1 }], shipping: SHIPPING, idempotencyKey: 'k'.repeat(20) });
    assert.equal(co.status, 201);
    const orderId = srv.db.prepare('SELECT id FROM orders').get().id;
    assert.equal((await other.get('/api/merchant/orders')).data.orders.length, 0);
    assert.equal((await other.get(`/api/merchant/orders/${orderId}`)).status, 404);
    assert.equal((await other.patch(`/api/merchant/orders/${orderId}`, { status: 'cancelled' })).status, 404);
    assert.equal((await other.get('/api/merchant/payments')).data.payments.length, 0);
    const owner = await merchantClient(srv.base);
    assert.equal((await owner.get('/api/merchant/orders')).data.orders.length, 1);
  } finally { await srv.close(); }
});

test('checkout uses server prices and stock, prevents overselling, and only marks orders paid after confirmation (demo mode)', async () => {
  const srv = await startTestServer();
  try {
    await addMerchant(srv.db, MERCHANT);
    const m = await merchantClient(srv.base);
    await m.post('/api/merchant/products', PRODUCT); // price 79.50, stock 3
    const cust = await signUpCustomer(srv.base);
    const shopper2 = await signUpCustomer(srv.base);

    // Quote uses the current price, not anything the browser sends.
    let q = await cust.post('/api/checkout/quote', { items: [{ productId: PRODUCT.id, size: 'M', qty: 2, price: 0.01 }] });
    assert.equal(q.data.lines[0].unitPrice, 79.5);
    assert.equal(q.data.totals.subtotal, 159);
    assert.equal(q.data.totals.shipping, 0);
    assert.equal(q.data.totals.tax, 12.72);
    assert.equal(q.data.totals.total, 171.72);
    q = await cust.post('/api/checkout/quote', { items: [{ productId: PRODUCT.id, size: 'M', qty: 2 }], promoCode: 'SPRING30' });
    assert.equal(q.data.totals.discount, 47.7);
    assert.equal((await cust.post('/api/checkout/quote', { items: [{ productId: PRODUCT.id, size: 'M', qty: 1 }], promoCode: 'FAKE99' })).status, 400);

    // Price change by the merchant is picked up immediately.
    await m.patch(`/api/merchant/products/${PRODUCT.id}`, { price: '90' });
    q = await cust.post('/api/checkout/quote', { items: [{ productId: PRODUCT.id, size: 'M', qty: 1 }] });
    assert.equal(q.data.lines[0].unitPrice, 90);

    // More than available stock is refused.
    q = await cust.post('/api/checkout/quote', { items: [{ productId: PRODUCT.id, size: 'M', qty: 4 }] });
    assert.equal(q.data.problems[0].code, 'stock');
    let r = await cust.post('/api/checkout', { items: [{ productId: PRODUCT.id, size: 'M', qty: 4 }], shipping: SHIPPING, idempotencyKey: 'a'.repeat(24) });
    assert.equal(r.status, 409);
    r = await cust.post('/api/checkout', { items: [{ productId: PRODUCT.id, size: 'XS', qty: 1 }], shipping: SHIPPING, idempotencyKey: 'b'.repeat(24) });
    assert.equal(r.status, 409, 'unavailable size refused');

    // Guests and merchants cannot check out.
    assert.equal((await new Client(srv.base).post('/api/checkout', { items: [{ productId: PRODUCT.id, size: 'M', qty: 1 }], shipping: SHIPPING, idempotencyKey: 'c'.repeat(24) })).status, 401);
    assert.equal((await m.post('/api/checkout', { items: [{ productId: PRODUCT.id, size: 'M', qty: 1 }], shipping: SHIPPING, idempotencyKey: 'c'.repeat(24) })).status, 403);

    // Shipping validation.
    r = await cust.post('/api/checkout', { items: [{ productId: PRODUCT.id, size: 'M', qty: 1 }], shipping: { ...SHIPPING, email: 'not-an-email', zip: '' }, idempotencyKey: 'd'.repeat(24) });
    assert.equal(r.status, 400);
    assert.ok(r.data.fields.email && r.data.fields.zip);

    // Successful checkout reserves stock but is NOT paid yet.
    const body = { items: [{ productId: PRODUCT.id, size: 'M', qty: 2 }], shipping: SHIPPING, idempotencyKey: 'e'.repeat(24) };
    r = await cust.post('/api/checkout', body);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const checkoutId = r.data.checkoutId;
    assert.match(r.data.redirectUrl, /^\/pay-demo\.html\?checkout=/);
    let status = await cust.get(`/api/checkout/${checkoutId}`);
    assert.equal(status.data.checkout.status, 'open');
    assert.equal(status.data.orders[0].paymentStatus, 'pending');
    assert.equal(status.data.orders[0].status, 'pending');
    assert.equal((await cust.get(`/api/products/${PRODUCT.id}`)).data.product.stock, 1, 'stock reserved');

    // Retrying the same submission (double click / network retry) does not create a second order.
    r = await cust.post('/api/checkout', body);
    assert.equal(r.data.checkoutId, checkoutId);
    assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM orders').get().n, 1);

    // Another shopper cannot take the reserved units.
    r = await shopper2.post('/api/checkout', { items: [{ productId: PRODUCT.id, size: 'M', qty: 2 }], shipping: SHIPPING, idempotencyKey: 'f'.repeat(24) });
    assert.equal(r.status, 409);
    // ...nor pay for someone else's checkout.
    assert.equal((await shopper2.post(`/api/payments/demo/${checkoutId}`, { outcome: 'success' })).status, 404);

    // Merchant sees a pending, unpaid order and cannot mark it fulfilled.
    const orderId = status.data.orders[0].id;
    let mo = await m.get(`/api/merchant/orders/${orderId}`);
    assert.equal(mo.data.order.paymentStatus, 'pending');
    assert.equal((await m.patch(`/api/merchant/orders/${orderId}`, { status: 'shipped' })).status, 409);
    assert.equal((await m.patch(`/api/merchant/orders/${orderId}`, { status: 'confirmed' })).status, 409, '"confirmed" only comes from payment');
    assert.equal((await m.post(`/api/merchant/orders/${orderId}/refund`)).status, 409);

    // Simulated payment confirmation.
    r = await cust.post(`/api/payments/demo/${checkoutId}`, { outcome: 'success' });
    assert.equal(r.status, 200);
    status = await cust.get(`/api/checkout/${checkoutId}`);
    assert.equal(status.data.checkout.status, 'paid');
    assert.equal(status.data.orders[0].paymentStatus, 'paid');
    assert.equal(status.data.orders[0].status, 'confirmed');
    assert.equal(status.data.orders[0].isDemo, true);
    assert.equal((await cust.post(`/api/payments/demo/${checkoutId}`, { outcome: 'success' })).status, 409, 'no double payment');

    const pays = (await m.get('/api/merchant/payments')).data.payments;
    assert.equal(pays.length, 1);
    assert.equal(pays[0].mode, 'demo');
    assert.match(pays[0].reference, /^demo_/);
    const summary = (await m.get('/api/merchant/summary')).data;
    assert.equal(summary.sales.demo.count, 1);
    assert.equal(summary.sales.demo.amount, 194.4);
    assert.equal(summary.sales.live, undefined, 'demo sales never count as live revenue');
    assert.equal(summary.sales.demo.itemCost, 60);

    // Fulfilment flow and refund.
    for (const next of ['processing', 'shipped']) assert.equal((await m.patch(`/api/merchant/orders/${orderId}`, { status: next })).status, 200);
    assert.equal((await m.patch(`/api/merchant/orders/${orderId}`, { status: 'pending' })).status, 409);
    mo = await m.post(`/api/merchant/orders/${orderId}/refund`);
    assert.equal(mo.status, 200);
    assert.equal(mo.data.order.paymentStatus, 'refunded');
    assert.match(mo.data.order.payment.refund_ref, /^demo_re_/);
    assert.equal((await m.post(`/api/merchant/orders/${orderId}/refund`)).status, 409, 'no double refund');
    const orders = (await cust.get('/api/orders')).data.orders;
    assert.equal(orders[0].paymentStatus, 'refunded');
    assert.equal(mo.data.order.shipTo.email.includes('shopper@example.com'), false, 'customer email masked for merchants');
  } finally { await srv.close(); }
});

test('failed, cancelled and expired payments release reserved stock', async () => {
  const srv = await startTestServer();
  try {
    const cust = await signUpCustomer(srv.base);
    const stock = async () => (await cust.get('/api/products/linen-tiered-sundress')).data.product.stock;
    const start = await stock(); // 3
    const checkout = async (key) => (await cust.post('/api/checkout', { items: [{ productId: 'linen-tiered-sundress', size: 'S', qty: 2 }], shipping: SHIPPING, idempotencyKey: key.repeat(20) })).data.checkoutId;

    let id = await checkout('g');
    assert.equal(await stock(), start - 2);
    await cust.post(`/api/payments/demo/${id}`, { outcome: 'failure' });
    assert.equal(await stock(), start);
    assert.equal((await cust.get(`/api/checkout/${id}`)).data.orders[0].paymentStatus, 'failed');

    id = await checkout('h');
    await cust.post(`/api/checkout/${id}/cancel`);
    assert.equal(await stock(), start);

    id = await checkout('i');
    srv.db.prepare('UPDATE checkouts SET expires_at = ? WHERE id = ?').run(Date.now() - 1000, id);
    assert.equal(srv.app.locals.orders.expireStaleCheckouts(), 1);
    assert.equal(await stock(), start);
    assert.equal((await cust.post(`/api/payments/demo/${id}`, { outcome: 'success' })).status, 409, 'expired checkout cannot be paid');
  } finally { await srv.close(); }
});

test('Stripe mode: sessions are created server-side and only signed webhooks confirm payment', async () => {
  // A local stand-in for the Stripe API client: records calls instead of contacting Stripe.
  // Webhook signatures are produced and verified with the real stripe library.
  const WHSEC = 'whsec_' + crypto.randomBytes(16).toString('hex');
  const realStripe = new Stripe('sk_test_dummy');
  const calls = [];
  const fakeStripe = {
    checkout: { sessions: {
      create: async (params, opts) => { calls.push({ params, opts }); return { id: 'cs_test_' + calls.length, url: 'https://checkout.stripe.com/c/pay/cs_test_' + calls.length }; },
      expire: async () => ({})
    } },
    refunds: { create: async (p) => ({ id: 're_test_1', status: 'pending', payment_intent: p.payment_intent }) },
    webhooks: realStripe.webhooks
  };
  const srv = await startTestServer({
    env: { PAYMENT_PROVIDER: 'stripe', STRIPE_SECRET_KEY: 'sk_test_' + 'x'.repeat(24), STRIPE_WEBHOOK_SECRET: WHSEC, STRIPE_MODE: 'test' },
    stripeClient: fakeStripe
  });
  const sendWebhook = async (event, secret = WHSEC) => {
    const payload = JSON.stringify(event);
    const header = realStripe.webhooks.generateTestHeaderString({ payload, secret });
    const res = await fetch(srv.base + '/api/payments/stripe/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': header }, body: payload });
    return { status: res.status, data: await res.json() };
  };
  try {
    assert.deepEqual(srv.config.problems, []);
    await addMerchant(srv.db, MERCHANT);
    const cust = await signUpCustomer(srv.base);
    const r = await cust.post('/api/checkout', { items: [{ productId: 'ribbed-knit-tee', size: 'M', qty: 1 }], shipping: SHIPPING, idempotencyKey: 'j'.repeat(24) });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.match(r.data.redirectUrl, /^https:\/\/checkout\.stripe\.com\//);
    assert.equal(calls.length, 1);
    const sent = calls[0].params;
    assert.equal(sent.line_items[0].price_data.unit_amount, 6800 + 1500 + 544, 'amount computed on the server');
    assert.equal(sent.metadata.checkout_id, r.data.checkoutId);
    assert.ok(calls[0].opts.idempotencyKey, 'Stripe idempotency key used');
    assert.equal((await cust.post(`/api/payments/demo/${r.data.checkoutId}`, { outcome: 'success' })).status, 404, 'demo simulator disabled when Stripe is configured');

    const session = { id: 'cs_test_1', object: 'checkout.session', payment_status: 'paid', amount_total: 8844, currency: 'usd', payment_intent: 'pi_test_123', metadata: { checkout_id: r.data.checkoutId } };
    const event = (id, type, obj) => ({ id, object: 'event', type, data: { object: obj } });

    // Bad signature → rejected, nothing changes.
    let w = await sendWebhook(event('evt_1', 'checkout.session.completed', session), 'whsec_wrong');
    assert.equal(w.status, 400);
    const forged = await fetch(srv.base + '/api/payments/stripe/webhook', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event('evt_1', 'checkout.session.completed', session)) });
    assert.equal(forged.status, 400);
    assert.equal((await cust.get(`/api/checkout/${r.data.checkoutId}`)).data.checkout.status, 'open');

    // Wrong amount → not marked paid.
    w = await sendWebhook(event('evt_2', 'checkout.session.completed', { ...session, amount_total: 100 }));
    assert.equal(w.status, 500);
    assert.equal((await cust.get(`/api/checkout/${r.data.checkoutId}`)).data.checkout.status, 'open');

    w = await sendWebhook(event('evt_3', 'checkout.session.completed', session));
    assert.equal(w.status, 200);
    const st = await cust.get(`/api/checkout/${r.data.checkoutId}`);
    assert.equal(st.data.checkout.status, 'paid');
    assert.equal(st.data.orders[0].paymentStatus, 'paid');
    assert.equal(st.data.orders[0].isDemo, false);

    // Duplicate delivery is acknowledged but not processed twice.
    w = await sendWebhook(event('evt_3', 'checkout.session.completed', session));
    assert.equal(w.data.duplicate, true);
    const m = await merchantClient(srv.base);
    const pays = (await m.get('/api/merchant/payments')).data.payments;
    assert.equal(pays.length, 1);
    assert.equal(pays[0].reference, 'pi_test_123');
    assert.equal(pays[0].mode, 'test');

    // Refund goes through the provider and is completed by the webhook.
    const orderId = st.data.orders[0].id;
    let ref = await m.post(`/api/merchant/orders/${orderId}/refund`);
    assert.equal(ref.data.order.paymentStatus, 'refund_pending');
    w = await sendWebhook(event('evt_4', 'charge.refunded', { id: 'ch_1', object: 'charge', payment_intent: 'pi_test_123', amount: 8844, amount_refunded: 8844 }));
    assert.equal(w.status, 200);
    ref = await m.get(`/api/merchant/orders/${orderId}`);
    assert.equal(ref.data.order.paymentStatus, 'refunded');

    // Expired session releases stock.
    const before = (await cust.get('/api/products/ribbed-knit-tee')).data.product.stock;
    const r2 = await cust.post('/api/checkout', { items: [{ productId: 'ribbed-knit-tee', size: 'M', qty: 2 }], shipping: SHIPPING, idempotencyKey: 'k'.repeat(24) });
    assert.equal((await cust.get('/api/products/ribbed-knit-tee')).data.product.stock, before - 2);
    w = await sendWebhook(event('evt_5', 'checkout.session.expired', { id: 'cs_test_2', object: 'checkout.session', payment_status: 'unpaid', metadata: { checkout_id: r2.data.checkoutId } }));
    assert.equal(w.status, 200);
    assert.equal((await cust.get('/api/products/ribbed-knit-tee')).data.product.stock, before);
  } finally { await srv.close(); }
});

test('configuration refuses unsafe payment setups', () => {
  const { loadConfig } = require('../server/config');
  const p = (env) => loadConfig({ NODE_ENV: 'development', ...env }).problems.join(' ');
  assert.match(p({ PAYMENT_PROVIDER: 'stripe' }), /STRIPE_SECRET_KEY/);
  assert.match(p({ STRIPE_SECRET_KEY: 'sk_test_abc', STRIPE_WEBHOOK_SECRET: 'whsec_x', STRIPE_MODE: 'live' }), /must not be mixed/);
  assert.match(p({ STRIPE_SECRET_KEY: 'sk_live_abc', STRIPE_WEBHOOK_SECRET: 'whsec_x', STRIPE_MODE: 'live', BASE_URL: 'https://shop.example' }), /ALLOW_LIVE_PAYMENTS/);
  assert.match(p({ STRIPE_SECRET_KEY: 'sk_test_abc' }), /STRIPE_WEBHOOK_SECRET/);
  assert.match(loadConfig({ NODE_ENV: 'production' }).problems.join(' '), /demo is disabled in production/);
  assert.match(p({ GOOGLE_CLIENT_ID: 'not-a-client-id' }), /GOOGLE_CLIENT_ID/);
  assert.equal(p({}), '');
});

test('security headers are set and secrets are not served', async () => {
  const srv = await startTestServer();
  try {
    const res = await fetch(srv.base + '/index.html');
    const csp = res.headers.get('content-security-policy');
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /script-src-attr 'none'/);
    assert.ok(!/script-src[^;]*'unsafe-inline'/.test(csp));
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
    for (const p of ['/.env', '/server/config.js', '/../server/config.js', '/package.json', '/data/stylefit.db']) {
      const r = await fetch(srv.base + p);
      assert.notEqual(r.status, 200, p);
    }
    const err = await fetch(srv.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad json' });
    const text = await err.text();
    assert.ok(!/at .*\.js:\d+/.test(text), 'no stack traces in responses');
  } finally { await srv.close(); }
});

test('products can be marked Out of stock, carry colours, and have stock adjusted with +/-', async () => {
  const srv = await startTestServer();
  try {
    await addMerchant(srv.db, MERCHANT);
    const m = await merchantClient(srv.base);
    let r = await m.post('/api/merchant/products', { ...PRODUCT, colors: 'Ivory, Sage , ivory2' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.deepEqual(r.data.product.colors, ['Ivory', 'Sage', 'ivory2']);
    assert.equal((await m.post('/api/merchant/products', { ...PRODUCT, id: 'bad-colour', colors: ['<script>'] })).status, 400);

    // +/- adjusts atomically and never goes below zero.
    r = await m.post(`/api/merchant/products/${PRODUCT.id}/stock`, { delta: 2 });
    assert.equal(r.data.product.stock, 5);
    r = await m.post(`/api/merchant/products/${PRODUCT.id}/stock`, { delta: -6 });
    assert.equal(r.status, 400);
    assert.match(r.data.fields.stock, /below 0/);
    assert.equal((await m.post(`/api/merchant/products/${PRODUCT.id}/stock`, { delta: 1.5 })).status, 400);
    assert.equal((await new Client(srv.base).post(`/api/merchant/products/${PRODUCT.id}/stock`, { delta: 1 })).status, 401);

    // "Out of stock" keeps the product visible but unbuyable, without losing the stored quantity.
    r = await m.patch(`/api/merchant/products/${PRODUCT.id}`, { status: 'out_of_stock' });
    assert.equal(r.status, 200);
    assert.equal(r.data.product.stock, 5);
    assert.equal(r.data.product.stockStatus, 'out_of_stock');
    const pub = (await new Client(srv.base).get(`/api/products/${PRODUCT.id}`)).data.product;
    assert.equal(pub.stock, 0);
    assert.equal(pub.stockStatus, 'out_of_stock');
    assert.deepEqual(pub.colors, ['Ivory', 'Sage', 'ivory2']);
    const cust = await signUpCustomer(srv.base);
    const q = await cust.post('/api/checkout/quote', { items: [{ productId: PRODUCT.id, size: 'M', qty: 1 }] });
    assert.equal(q.data.problems[0].code, 'stock');
    assert.equal((await cust.post('/api/checkout', { items: [{ productId: PRODUCT.id, size: 'M', qty: 1 }], shipping: SHIPPING, idempotencyKey: 'o'.repeat(24) })).status, 409);
    assert.equal((await m.patch(`/api/merchant/products/${PRODUCT.id}`, { status: 'archived' })).status, 400);

    // Back to active: purchasable again with the kept quantity.
    await m.patch(`/api/merchant/products/${PRODUCT.id}`, { status: 'active' });
    assert.equal((await new Client(srv.base).get(`/api/products/${PRODUCT.id}`)).data.product.stock, 5);
    const sum = (await m.get('/api/merchant/summary')).data;
    assert.equal(sum.products.total, 17);
    assert.equal(typeof sum.totalOrders, 'number');
  } finally { await srv.close(); }
});

test('store settings, sales reports and account controls work for the signed-in merchant only', async () => {
  const srv = await startTestServer();
  try {
    await addMerchant(srv.db, MERCHANT);
    const m = await merchantClient(srv.base);
    const cust = await signUpCustomer(srv.base);
    assert.equal((await cust.get('/api/merchant/settings')).status, 403);
    assert.equal((await cust.get('/api/merchant/reports')).status, 403);

    // Settings: validation, persistence, and the low-stock threshold drives stock status.
    let r = await m.put('/api/merchant/settings', { name: 'X', supportEmail: 'nope', lowStockThreshold: '-1', defaultProductStatus: 'live' });
    assert.equal(r.status, 400);
    assert.ok(r.data.fields.name && r.data.fields.supportEmail && r.data.fields.lowStockThreshold && r.data.fields.defaultProductStatus);
    r = await m.put('/api/merchant/settings', { name: 'Atelier North', supportEmail: 'help@atelier.test', lowStockThreshold: '10', defaultProductStatus: 'draft' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await m.get('/api/merchant/me')).data.store.name, 'Atelier North');
    r = await m.post('/api/merchant/products', { ...PRODUCT, status: '', stock: '8' });
    assert.equal(r.data.product.status, 'draft', 'default status from settings');
    assert.equal(r.data.product.stockStatus, 'low_stock', '8 <= threshold 10');

    // Reports count paid orders only.
    await m.patch(`/api/merchant/products/${PRODUCT.id}`, { status: 'active' });
    let rep = (await m.get('/api/merchant/reports?days=30')).data;
    assert.equal(rep.mode, 'demo');
    assert.equal(rep.totals.orders, 0);
    const co = await cust.post('/api/checkout', { items: [{ productId: PRODUCT.id, size: 'M', qty: 2 }], shipping: SHIPPING, idempotencyKey: 'r'.repeat(24) });
    assert.equal(co.status, 201, JSON.stringify(co.data));
    rep = (await m.get('/api/merchant/reports?days=30')).data;
    assert.equal(rep.totals.orders, 0, 'unpaid checkout is not a sale');
    assert.equal((await cust.post(`/api/payments/demo/${co.data.checkoutId}`, { outcome: 'success' })).status, 200);
    rep = (await m.get('/api/merchant/reports?days=7')).data;
    assert.equal(rep.totals.orders, 1);
    assert.equal(rep.totals.units, 2);
    assert.equal(rep.totals.itemRevenue, 159);
    assert.equal(rep.topProducts[0].productId, PRODUCT.id);
    assert.equal(rep.byCategory[0].category, 'Tops');
    assert.equal(rep.daily.length, 1);
    assert.equal((await m.get('/api/merchant/reports?days=30&mode=live')).data.totals.orders, 0, 'demo sales never appear as live');

    // Password change: wrong current password refused; weak password refused; success signs out other sessions.
    const other = await merchantClient(srv.base);
    assert.equal((await m.post('/api/merchant/account/password', { currentPassword: 'wrong', newPassword: 'Another-Pass-2027' })).status, 400);
    assert.equal((await m.post('/api/merchant/account/password', { currentPassword: MERCHANT.password, newPassword: 'short1A' })).status, 400);
    r = await m.post('/api/merchant/account/password', { currentPassword: MERCHANT.password, newPassword: 'Another-Pass-2027' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await m.get('/api/merchant/me')).status, 200, 'this browser stays signed in');
    assert.equal((await other.get('/api/merchant/me')).status, 401, 'other devices signed out');
    assert.equal((await new Client(srv.base).post('/api/auth/merchant/login', MERCHANT)).status, 401, 'old password no longer works');
    const fresh = await merchantClient(srv.base, { email: MERCHANT.email, password: 'Another-Pass-2027' });

    // Sign out everywhere.
    assert.equal((await fresh.post('/api/merchant/account/logout-all')).status, 200);
    assert.equal((await fresh.get('/api/merchant/me')).status, 401);
    assert.equal((await m.get('/api/merchant/me')).status, 401);
  } finally { await srv.close(); }
});

test('a database created by the previous version is upgraded in place', async () => {
  const os = require('node:os');
  const fs = require('node:fs');
  const path = require('node:path');
  const { DatabaseSync } = require('node:sqlite');
  const { openDatabase } = require('../server/db');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stylefit-migrate-'));
  try {
    // Minimal v2 schema: two-value status CHECK, no colours or store settings.
    const old = new DatabaseSync(path.join(dir, 'stylefit.db'));
    old.exec(`CREATE TABLE merchants (id INTEGER PRIMARY KEY AUTOINCREMENT, store_name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT 'x');
      CREATE TABLE products (id TEXT PRIMARY KEY, merchant_id INTEGER NOT NULL REFERENCES merchants(id), name TEXT NOT NULL, subtitle TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '', fabric TEXT NOT NULL DEFAULT '', category TEXT NOT NULL, sizes TEXT NOT NULL DEFAULT '[]',
        price_cents INTEGER NOT NULL CHECK (price_cents >= 0), original_price_cents INTEGER, cost_cents INTEGER, stock INTEGER NOT NULL CHECK (stock >= 0),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','draft')), image TEXT NOT NULL, gallery TEXT NOT NULL DEFAULT '[]',
        recommended_size TEXT, ar_silhouette TEXT, ar_image TEXT, deleted_at TEXT, created_at TEXT NOT NULL DEFAULT 'x', updated_at TEXT NOT NULL DEFAULT 'x');
      INSERT INTO merchants (store_name) VALUES ('Old Store');
      INSERT INTO products (id, merchant_id, name, category, price_cents, stock, image) VALUES ('kept-dress', 1, 'Kept Dress', 'Dresses', 9900, 4, 'https://example.com/a.jpg');`);
    old.close();
    const db = openDatabase(dir);
    const row = db.prepare("SELECT * FROM products WHERE id = 'kept-dress'").get();
    assert.equal(row.stock, 4);
    assert.equal(row.colors, '[]');
    assert.equal(row.brand, '');
    const match = db.prepare("SELECT * FROM products WHERE id = 'mehrin-wrap-dress-pink-xs'").get();
    assert.ok(match, 'existing shops are upgraded with the target item');
    assert.equal(match.brand, 'Mehrin');
    assert.equal(match.price_cents, 339900);
    assert.equal(match.stock, 6);
    assert.deepEqual(JSON.parse(match.sizes), ['XS']);
    assert.deepEqual(JSON.parse(match.colors), ['pink']);
    db.prepare("UPDATE products SET status = 'out_of_stock' WHERE id = 'kept-dress'").run();
    assert.equal(db.prepare('SELECT low_stock_threshold FROM merchants WHERE id = 1').get().low_stock_threshold, 5);
    db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('first start in development creates a merchant login with a random password', async () => {
  const os = require('node:os');
  const fs = require('node:fs');
  const path = require('node:path');
  const { spawn } = require('node:child_process');
  const run = (env) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server', 'index.js')],
      { env: { PATH: process.env.PATH, PORT: '0', ...env }, cwd: os.tmpdir() });
    let out = '';
    const stopChild = () => new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      child.once('exit', resolve);
      child.kill();
    });
    const timer = setTimeout(async () => { await stopChild(); reject(new Error('server did not start: ' + out)); }, 15000);
    let done = false;
    const onData = (d) => {
      out += d;
      if (!done && /Merchant console|cannot start/.test(out)) {
        done = true;
        setTimeout(async () => { await stopChild(); clearTimeout(timer); resolve(out); }, 300);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stylefit-first-'));
  try {
    const out = await run({ DATA_DIR: dir, NODE_ENV: 'development' });
    const pw = (out.match(/Password: (\S+)/) || [])[1];
    assert.ok(pw && pw.length >= 12, out);
    const file = fs.readFileSync(path.join(dir, 'FIRST-MERCHANT-LOGIN.txt'), 'utf8');
    assert.ok(file.includes(pw) && file.includes('owner@stylefit.local'));
    const out2 = await run({ DATA_DIR: dir, NODE_ENV: 'development' });
    assert.ok(!/Password:/.test(out2), 'only on the very first start');
    // A second fresh install gets a different password.
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'stylefit-first-'));
    const out3 = await run({ DATA_DIR: dir2, NODE_ENV: 'development' });
    assert.notEqual((out3.match(/Password: (\S+)/) || [])[1], pw);
    fs.rmSync(dir2, { recursive: true, force: true });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

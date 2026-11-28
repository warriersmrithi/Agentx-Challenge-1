'use strict';
/** Test helpers: an in-memory app instance and a tiny cookie-keeping HTTP client. */
const { loadConfig } = require('../server/config');
const { openDatabase } = require('../server/db');
const { createApp } = require('../server/app');
const { hashPassword } = require('../server/auth');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

async function startTestServer({ env = {}, googleVerifier, stripeClient } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stylefit-test-'));
  const config = loadConfig({ NODE_ENV: 'test', DATA_DIR: dataDir, PORT: '0', ...env });
  const db = openDatabase(dataDir, { memory: true });
  const app = createApp({ db, config, googleVerifier, stripeClient });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  config.allowedOrigins.push(base);
  return {
    base, db, config, app,
    close: () => new Promise((r) => { server.close(() => { db.close(); fs.rmSync(dataDir, { recursive: true, force: true }); r(); }); })
  };
}

async function addMerchant(db, { email, password, storeName }) {
  let merchantId = 1;
  if (storeName) merchantId = Number(db.prepare('INSERT INTO merchants (store_name) VALUES (?)').run(storeName).lastInsertRowid);
  db.prepare("INSERT INTO users (email, name, password_hash, role, merchant_id) VALUES (?, ?, ?, 'merchant', ?)")
    .run(email, 'Merchant ' + merchantId, await hashPassword(password), merchantId);
  return merchantId;
}

class Client {
  constructor(base) { this.base = base; this.cookies = new Map(); }
  cookieHeader() { return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '); }
  store(res) {
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split(';');
      const i = pair.indexOf('=');
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      const expired = attrs.some(a => /expires=Thu, 01 Jan 1970/i.test(a)) || value === '';
      if (expired) this.cookies.delete(name); else this.cookies.set(name, value);
    }
  }
  csrf() { return this.cookies.get('sf_csrf') || ''; }
  async req(method, url, { body, form, headers = {}, raw, redirect = 'manual' } = {}) {
    if (!this.cookies.has('sf_csrf') && method !== 'GET') await this.req('GET', '/api/auth/me');
    const h = { cookie: this.cookieHeader(), ...headers };
    if (method !== 'GET' && !('x-csrf-token' in headers)) h['x-csrf-token'] = this.csrf();
    let payload;
    if (form) payload = form;
    else if (raw !== undefined) payload = raw;
    else if (body !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(this.base + url, { method, headers: h, body: payload, redirect });
    this.store(res);
    let data = null;
    const text = await res.text();
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }
  get(url, o) { return this.req('GET', url, o); }
  post(url, body, o = {}) { return this.req('POST', url, { body, ...o }); }
  put(url, body, o = {}) { return this.req('PUT', url, { body, ...o }); }
  patch(url, body, o = {}) { return this.req('PATCH', url, { body, ...o }); }
  del(url, o) { return this.req('DELETE', url, o); }
}

const SHIPPING = { firstName: 'Test', lastName: 'Shopper', email: 'shopper@example.com', phone: '+1 555 123 4567', address: '1 Test Street', city: 'Testville', state: 'CA', zip: '94107' };

const PRODUCT = {
  id: 'test-linen-shirt', name: 'Test Linen Shirt', subtitle: 'Breathable', description: 'A test product used by the automated tests.',
  fabric: '100% linen', category: 'Tops', sizes: ['S', 'M', 'L'], price: '79.50', costPrice: '30', stock: '3', status: 'active',
  image: 'https://images.unsplash.com/photo-1521572267360-ee0c2909d518?w=800', arSilhouette: 'slim-contour'
};

module.exports = { startTestServer, addMerchant, Client, SHIPPING, PRODUCT };

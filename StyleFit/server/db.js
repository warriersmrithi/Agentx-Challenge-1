'use strict';
/**
 * SQLite storage using Node's built-in node:sqlite (no native build step).
 * Every query in the app goes through prepared statements with bound parameters.
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const seedProducts = require('./seed-products');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS merchants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_name TEXT NOT NULL,
  support_email TEXT,
  low_stock_threshold INTEGER NOT NULL DEFAULT 5,
  default_product_status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT,
  google_sub TEXT UNIQUE,
  picture TEXT,
  role TEXT NOT NULL CHECK (role IN ('customer','merchant')),
  merchant_id INTEGER REFERENCES merchants(id),
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (role = 'customer' OR merchant_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  role TEXT,
  google_nonce TEXT,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  merchant_id INTEGER NOT NULL REFERENCES merchants(id),
  name TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  fabric TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  brand TEXT NOT NULL DEFAULT '',
  sizes TEXT NOT NULL DEFAULT '["XS","S","M","L","XL"]',
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  original_price_cents INTEGER CHECK (original_price_cents IS NULL OR original_price_cents >= 0),
  cost_cents INTEGER CHECK (cost_cents IS NULL OR cost_cents >= 0),
  stock INTEGER NOT NULL CHECK (stock >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','draft','out_of_stock')),
  colors TEXT NOT NULL DEFAULT '[]',
  image TEXT NOT NULL,
  gallery TEXT NOT NULL DEFAULT '[]',
  recommended_size TEXT,
  ar_silhouette TEXT,
  ar_image TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_products_merchant ON products(merchant_id);

CREATE TABLE IF NOT EXISTS checkouts (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  idempotency_key TEXT NOT NULL,
  provider TEXT NOT NULL,
  mode TEXT NOT NULL,
  provider_session_id TEXT UNIQUE,
  provider_url TEXT,
  total_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','failed','expired','cancelled')),
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  checkout_id TEXT NOT NULL REFERENCES checkouts(id),
  merchant_id INTEGER NOT NULL REFERENCES merchants(id),
  customer_id INTEGER NOT NULL REFERENCES users(id),
  customer_ref TEXT NOT NULL,
  ship_name TEXT NOT NULL,
  ship_email TEXT NOT NULL,
  ship_phone TEXT NOT NULL,
  ship_address TEXT NOT NULL,
  ship_city TEXT NOT NULL,
  ship_state TEXT NOT NULL,
  ship_zip TEXT NOT NULL,
  subtotal_cents INTEGER NOT NULL,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  shipping_cents INTEGER NOT NULL,
  tax_cents INTEGER NOT NULL,
  total_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  promo_code TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','processing','shipped','delivered','cancelled')),
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending','paid','failed','refund_pending','refunded')),
  is_demo INTEGER NOT NULL DEFAULT 0,
  stock_released INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_orders_merchant ON orders(merchant_id);
CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_orders_checkout ON orders(checkout_id);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL REFERENCES orders(id),
  product_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  image TEXT,
  size TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price_cents INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
  checkout_id TEXT NOT NULL REFERENCES checkouts(id),
  provider TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('test','live','demo')),
  provider_ref TEXT,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','refund_pending','refunded')),
  paid_at TEXT,
  refund_ref TEXT,
  refunded_at TEXT,
  failure_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  type TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER,
  merchant_id INTEGER,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_merchant ON audit_log(merchant_id);
`;

function openDatabase(dataDir, { filename = 'stylefit.db', memory = false } = {}) {
  let db;
  if (memory) {
    db = new DatabaseSync(':memory:');
  } else {
    fs.mkdirSync(dataDir, { recursive: true });
    db = new DatabaseSync(path.join(dataDir, filename));
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  migrate(db);
  seed(db);
  return db;
}

/**
 * Upgrades databases created by earlier versions in place (new columns, the third product status).
 * Safe to run on every start.
 */
function migrate(db) {
  const cols = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  const merchantCols = cols('merchants');
  if (!merchantCols.includes('support_email')) db.exec('ALTER TABLE merchants ADD COLUMN support_email TEXT');
  if (!merchantCols.includes('low_stock_threshold')) db.exec('ALTER TABLE merchants ADD COLUMN low_stock_threshold INTEGER NOT NULL DEFAULT 5');
  if (!merchantCols.includes('default_product_status')) db.exec("ALTER TABLE merchants ADD COLUMN default_product_status TEXT NOT NULL DEFAULT 'active'");
  if (!cols('products').includes('colors')) db.exec("ALTER TABLE products ADD COLUMN colors TEXT NOT NULL DEFAULT '[]'");
  if (!cols('products').includes('brand')) db.exec("ALTER TABLE products ADD COLUMN brand TEXT NOT NULL DEFAULT ''");
  // v2 allowed only active/draft. SQLite cannot alter a CHECK constraint, so rebuild the table once.
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'products'").get();
  if (!sql.includes("'out_of_stock'")) {
    const newSql = sql.replace("CHECK (status IN ('active','draft'))", "CHECK (status IN ('active','draft','out_of_stock'))").replace(/CREATE TABLE "?products"?/, 'CREATE TABLE products_new');
    const names = cols('products').join(', ');
    db.exec('PRAGMA foreign_keys = OFF');
    transaction(db, () => {
      db.exec(newSql);
      db.exec(`INSERT INTO products_new (${names}) SELECT ${names} FROM products`);
      db.exec('DROP TABLE products');
      db.exec('ALTER TABLE products_new RENAME TO products');
      db.exec('CREATE INDEX IF NOT EXISTS idx_products_merchant ON products(merchant_id)');
    });
    db.exec('PRAGMA foreign_keys = ON');
  }
}

/** Runs fn inside a transaction; rolls back on any thrown error. */
function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function seed(db) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM merchants').get();
  let merchantId;
  if (n === 0) {
    transaction(db, () => {
      merchantId = Number(db.prepare('INSERT INTO merchants (store_name) VALUES (?)').run('StyleFit Atelier').lastInsertRowid);
      const insert = db.prepare(`INSERT INTO products
        (id, merchant_id, name, subtitle, description, fabric, category, brand, sizes, colors, price_cents, original_price_cents, stock, status, image, gallery, recommended_size, ar_silhouette)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`);
      for (const p of seedProducts) {
        insert.run(p.id, merchantId, p.name, p.subtitle, p.description, p.fabric, p.category, p.brand || '',
          JSON.stringify(p.sizes || ['XS', 'S', 'M', 'L', 'XL']), JSON.stringify(p.colors || []),
          Math.round(p.price * 100), p.originalPrice == null ? null : Math.round(p.originalPrice * 100),
          p.stock, p.image, JSON.stringify(p.gallery || []), p.recommendedSize || null, p.arSilhouette || null);
      }
    });
  }

  // Add the challenge's concrete Hinglish match to existing installations too.
  // The stable id makes this a one-time, safe insert; it won't overwrite shop data.
  const match = seedProducts.find((p) => p.id === 'mehrin-wrap-dress-pink-xs');
  if (!match || db.prepare('SELECT 1 FROM products WHERE id = ?').get(match.id)) return;
  if (merchantId == null) {
    const merchant = db.prepare('SELECT id FROM merchants ORDER BY id LIMIT 1').get();
    if (!merchant) return;
    merchantId = merchant.id;
  }
  transaction(db, () => {
    db.prepare(`INSERT INTO products
      (id, merchant_id, name, subtitle, description, fabric, category, brand, sizes, colors, price_cents, original_price_cents, stock, status, image, gallery, recommended_size, ar_silhouette)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`)
      .run(match.id, merchantId, match.name, match.subtitle, match.description, match.fabric, match.category, match.brand || '',
        JSON.stringify(match.sizes || ['XS', 'S', 'M', 'L', 'XL']), JSON.stringify(match.colors || []),
        Math.round(match.price * 100), match.originalPrice == null ? null : Math.round(match.originalPrice * 100),
        match.stock, match.image, JSON.stringify(match.gallery || []), match.recommendedSize || null, match.arSilhouette || null);
  });
}

function audit(db, { actorUserId = null, merchantId = null, action, entity, entityId = null, details = null }) {
  db.prepare('INSERT INTO audit_log (actor_user_id, merchant_id, action, entity, entity_id, details) VALUES (?, ?, ?, ?, ?, ?)')
    .run(actorUserId, merchantId, action, entity, entityId == null ? null : String(entityId), details ? JSON.stringify(details) : null);
}

module.exports = { openDatabase, transaction, audit };

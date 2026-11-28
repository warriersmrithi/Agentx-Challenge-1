'use strict';
/**
 * Creates (or resets the password of) a merchant account. Merchant accounts cannot be created
 * from the website: only someone with shell access to the server can grant merchant access.
 *
 *   npm run create-merchant -- --email owner@yourstore.com --name "Store Owner"
 *   npm run create-merchant -- --email owner@other.com --name "Other Owner" --new-store "Other Boutique"
 *
 * The password is prompted for (hidden). For automation, MERCHANT_PASSWORD may be set instead.
 * By default the account manages store #1 (which owns the original catalogue).
 */
require('dotenv').config({ quiet: true });
const readline = require('node:readline');
const { loadConfig } = require('../config');
const { openDatabase } = require('../db');
const { hashPassword, passwordProblems } = require('../auth');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

(async () => {
  const email = String(arg('email') || '').trim().toLowerCase();
  const name = String(arg('name') || '').trim();
  const newStore = arg('new-store');
  const storeId = arg('store-id') ? parseInt(arg('store-id'), 10) : null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !name) {
    console.error('Usage: npm run create-merchant -- --email <email> --name "<full name>" [--store-id <id> | --new-store "<store name>"]');
    process.exit(1);
  }
  const password = process.env.MERCHANT_PASSWORD || await promptHidden('Merchant password: ');
  const problems = passwordProblems(password);
  if (problems.length || password.length < 12) {
    console.error(`Merchant passwords need at least 12 characters, ${problems.filter(p => !p.startsWith('at least 8')).join(', ') || 'a number and a special character'}.`);
    process.exit(1);
  }

  const config = loadConfig();
  const db = openDatabase(config.dataDir);
  let merchantId;
  if (newStore) {
    merchantId = Number(db.prepare('INSERT INTO merchants (store_name) VALUES (?)').run(String(newStore).trim()).lastInsertRowid);
  } else {
    merchantId = storeId || db.prepare('SELECT MIN(id) AS id FROM merchants').get().id;
    if (!db.prepare('SELECT 1 FROM merchants WHERE id = ?').get(merchantId)) { console.error(`No store with id ${merchantId}.`); process.exit(1); }
  }

  const hash = await hashPassword(password);
  const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (existing && existing.role !== 'merchant') {
    console.error('That email belongs to a customer account. Use a different email for the merchant login.');
    process.exit(1);
  }
  if (existing) {
    db.prepare('UPDATE users SET name = ?, password_hash = ?, merchant_id = ?, failed_logins = 0, locked_until = NULL WHERE id = ?').run(name, hash, merchantId, existing.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
    console.log(`Updated merchant ${email} (store #${merchantId}); existing sessions were signed out.`);
  } else {
    db.prepare("INSERT INTO users (email, name, password_hash, role, merchant_id) VALUES (?, ?, ?, 'merchant', ?)").run(email, name, hash, merchantId);
    console.log(`Created merchant ${email} for store #${merchantId}.`);
  }
  db.close();
})();

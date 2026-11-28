'use strict';
const express = require('express');
const { toPublicProduct } = require('../catalog');

/** Public, read-only catalogue: active and sold-out products (drafts and deleted ones are hidden). */
function productRoutes({ db }) {
  const router = express.Router();

  router.get('/products', (req, res) => {
    const rows = db.prepare(`SELECT p.*, m.low_stock_threshold FROM products p JOIN merchants m ON m.id = p.merchant_id
      WHERE p.status IN ('active','out_of_stock') AND p.deleted_at IS NULL ORDER BY p.created_at, p.rowid`).all();
    res.set('Cache-Control', 'no-cache');
    res.json({ products: rows.map(toPublicProduct) });
  });

  router.get('/products/:id', (req, res) => {
    const row = db.prepare(`SELECT p.*, m.low_stock_threshold FROM products p JOIN merchants m ON m.id = p.merchant_id
      WHERE p.id = ? AND p.status IN ('active','out_of_stock') AND p.deleted_at IS NULL`).get(String(req.params.id));
    if (!row) return res.status(404).json({ error: 'Product not found.' });
    res.set('Cache-Control', 'no-cache');
    res.json({ product: toPublicProduct(row) });
  });

  return router;
}

module.exports = { productRoutes };

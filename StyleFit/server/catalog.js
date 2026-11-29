'use strict';
/** Product row <-> API shape. The API keeps the field names the storefront and AR code already use. */

/** A product marked "Out of stock" by the merchant is unavailable whatever its stored quantity. */
function stockStatus(stock, threshold = 5, status = 'active') {
  if (status === 'out_of_stock' || stock <= 0) return 'out_of_stock';
  if (stock <= threshold) return 'low_stock';
  return 'in_stock';
}

const threshold = (row) => (row.low_stock_threshold == null ? 5 : row.low_stock_threshold);

function toPublicProduct(row) {
  return {
    id: row.id,
    name: row.name,
    subtitle: row.subtitle,
    category: row.category,
    brand: row.brand || '',
    price: row.price_cents / 100,
    originalPrice: row.original_price_cents == null ? null : row.original_price_cents / 100,
    // Shoppers see 0 for a product marked out of stock, so the shop, cart and checkout all treat it as sold out.
    stock: row.status === 'out_of_stock' ? 0 : row.stock,
    stockStatus: stockStatus(row.stock, threshold(row), row.status),
    colors: JSON.parse(row.colors || '[]'),
    sizes: JSON.parse(row.sizes || '[]'),
    image: row.image,
    gallery: (() => { const g = JSON.parse(row.gallery || '[]'); return g.length ? g : [row.image]; })(),
    description: row.description,
    fabric: row.fabric,
    recommendedSize: row.recommended_size,
    arSilhouette: row.ar_silhouette,
    arImage: row.ar_image || undefined
  };
}

function toMerchantProduct(row) {
  return Object.assign(toPublicProduct(row), {
    gallery: JSON.parse(row.gallery || '[]'),
    stock: row.stock,
    costPrice: row.cost_cents == null ? null : row.cost_cents / 100,
    arImage: row.ar_image || null,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  });
}

module.exports = { stockStatus, toPublicProduct, toMerchantProduct };

'use strict';
/** Server-side validation for every user-submitted field. Never trust the browser's checks. */

const CATEGORIES = ['Dresses', 'Tops', 'Pants & Jeans', 'Skirts', 'Outerwear'];
// Silhouette keys understood by public/ar-tryon.js (garment length tuning for the AR overlay).
const AR_SILHOUETTES = ['drape-fluid', 'tiered-relaxed', 'tailored-wrap', 'slim-contour', 'boxy-drape', 'cozy-knit',
  'wide-leg', 'straight-denim', 'tapered-trouser', 'bias-midi', 'pleated-maxi', 'column-skirt',
  'trench-outer', 'cocoon-wrap', 'boxy-jacket'];
const DEFAULT_SIZES = ['XS', 'S', 'M', 'L', 'XL'];
const PRODUCT_STATUSES = ['active', 'draft', 'out_of_stock'];
const ORDER_STATUSES = ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'];
const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refund_pending', 'refunded'];
const PRODUCT_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_PRICE_CENTS = 10_000_000; // $100,000
const MAX_STOCK = 100_000;

class ValidationError extends Error {
  constructor(fields, message = 'Please correct the highlighted fields.') {
    super(message);
    this.status = 400;
    this.fields = fields;
  }
}

const str = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());
// Strip ASCII control characters (keeps tab/newline for descriptions).
const clean = (v) => str(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');

/** Parses a money amount ("12", "12.5", 12.50) to integer cents; null when invalid. */
function parseMoney(v) {
  if (typeof v === 'number') v = String(v);
  const s = str(v);
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  return parseInt(whole, 10) * 100 + parseInt((frac + '00').slice(0, 2), 10);
}

function parseIntStrict(v) {
  const s = str(v);
  if (!/^\d{1,9}$/.test(s)) return null;
  return parseInt(s, 10);
}

/** Accepts https URLs or images uploaded to this server (/uploads/<random>.<ext>). */
function isAllowedImageRef(v) {
  if (/^\/uploads\/[a-f0-9]{32}\.(jpg|png|webp)$/.test(v)) return true;
  if (v.length > 2000) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch { return false; }
}

/**
 * Validates a full product payload (create/replace) or a partial one (patch).
 * Returns column values ready for the database.
 */
function validateProduct(body, { partial = false, withId = !partial } = {}) {
  const errors = {};
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  const want = (k) => !partial || has(k);

  if (withId) {
    const id = str(body.id).toLowerCase();
    if (!id) errors.id = 'Product ID / SKU is required.';
    else if (id.length < 3 || id.length > 60 || !PRODUCT_ID_RE.test(id)) errors.id = 'Use 3-60 lowercase letters, numbers and single hyphens (e.g. "linen-wrap-dress").';
    else out.id = id;
  }

  if (want('name')) {
    const name = clean(body.name);
    if (!name) errors.name = 'Product name is required.';
    else if (name.length < 2 || name.length > 120) errors.name = 'Name must be 2-120 characters.';
    else out.name = name;
  }
  if (want('subtitle')) {
    const v = clean(body.subtitle);
    if (v.length > 160) errors.subtitle = 'Subtitle must be 160 characters or fewer.'; else out.subtitle = v;
  }
  if (want('description')) {
    const v = clean(body.description);
    if (!v) errors.description = 'Description is required.';
    else if (v.length < 10 || v.length > 3000) errors.description = 'Description must be 10-3000 characters.';
    else out.description = v;
  }
  if (want('fabric')) {
    const v = clean(body.fabric);
    if (v.length > 300) errors.fabric = 'Fabric & care must be 300 characters or fewer.'; else out.fabric = v;
  }
  if (want('category')) {
    const v = str(body.category);
    if (!CATEGORIES.includes(v)) errors.category = 'Choose one of the listed categories.'; else out.category = v;
  }
  if (want('sizes')) {
    const raw = Array.isArray(body.sizes) ? body.sizes : str(body.sizes).split(',');
    const sizes = [...new Set(raw.map(s => str(s).toUpperCase()).filter(Boolean))];
    if (!sizes.length) errors.sizes = 'Select at least one available size.';
    else if (sizes.length > 12 || sizes.some(s => !/^[A-Z0-9]{1,6}$/.test(s))) errors.sizes = 'Sizes must be short codes such as XS, M, XL or 28 (max 12).';
    else out.sizes = sizes;
  }
  if (want('price')) {
    const cents = parseMoney(body.price);
    if (cents == null) errors.price = 'Enter a valid price, e.g. 129 or 129.99 (no negative values).';
    else if (cents < 50) errors.price = 'Selling price must be at least 0.50.';
    else if (cents > MAX_PRICE_CENTS) errors.price = 'Selling price is too large.';
    else out.price_cents = cents;
  }
  if (want('originalPrice')) {
    if (body.originalPrice === null || str(body.originalPrice) === '') out.original_price_cents = null;
    else {
      const cents = parseMoney(body.originalPrice);
      if (cents == null || cents > MAX_PRICE_CENTS) errors.originalPrice = 'Enter a valid compare-at price or leave it empty.';
      else out.original_price_cents = cents;
    }
  }
  if (want('costPrice')) {
    if (body.costPrice === null || str(body.costPrice) === '') out.cost_cents = null;
    else {
      const cents = parseMoney(body.costPrice);
      if (cents == null || cents > MAX_PRICE_CENTS) errors.costPrice = 'Enter a valid, non-negative cost price or leave it empty.';
      else out.cost_cents = cents;
    }
  }
  if (want('stock')) {
    const n = parseIntStrict(body.stock);
    if (n == null) errors.stock = 'Stock must be a whole number of 0 or more.';
    else if (n > MAX_STOCK) errors.stock = `Stock cannot exceed ${MAX_STOCK.toLocaleString()}.`;
    else out.stock = n;
  }
  if (want('status')) {
    const v = str(body.status) || 'active';
    if (!PRODUCT_STATUSES.includes(v)) errors.status = 'Status must be Active, Draft or Out of stock.'; else out.status = v;
  }
  if (want('colors')) {
    const raw = Array.isArray(body.colors) ? body.colors : str(body.colors).split(',');
    const colors = [...new Set(raw.map(c => clean(c).replace(/\s+/g, ' ')).filter(Boolean))];
    if (colors.length > 12 || colors.some(c => c.length > 30 || !/^[\p{L}\p{N} '&\/-]+$/u.test(c))) {
      errors.colors = 'Colours must be up to 12 names of 30 characters or fewer, separated by commas.';
    } else out.colors = colors;
  }
  if (want('image')) {
    const v = str(body.image);
    if (!v) errors.image = 'Upload an image or provide an https:// image URL.';
    else if (!isAllowedImageRef(v)) errors.image = 'Image must be an uploaded file or an https:// URL.';
    else out.image = v;
  }
  if (want('gallery')) {
    const raw = Array.isArray(body.gallery) ? body.gallery : str(body.gallery).split(/\s*\n\s*/);
    const g = raw.map(str).filter(Boolean);
    if (g.length > 8 || g.some(u => !isAllowedImageRef(u))) errors.gallery = 'Gallery accepts up to 8 https:// or uploaded image URLs.';
    else out.gallery = g;
  }
  if (want('recommendedSize')) {
    const v = str(body.recommendedSize).toUpperCase();
    out.recommended_size = v || null;
  }
  if (want('arSilhouette')) {
    const v = str(body.arSilhouette);
    if (v && !AR_SILHOUETTES.includes(v)) errors.arSilhouette = 'Choose a listed AR silhouette or "Automatic".';
    else out.ar_silhouette = v || null;
  }
  if (want('arImage')) {
    const v = str(body.arImage);
    if (v && !isAllowedImageRef(v)) errors.arImage = 'AR image must be an uploaded file or an https:// URL.';
    else out.ar_image = v || null;
  }

  if (out.original_price_cents != null && out.price_cents != null && out.original_price_cents <= out.price_cents) {
    errors.originalPrice = 'Compare-at price must be higher than the selling price (or leave it empty).';
  }
  if (out.recommended_size && out.sizes && !out.sizes.includes(out.recommended_size)) {
    errors.recommendedSize = 'Recommended size must be one of the available sizes.';
  }

  if (Object.keys(errors).length) throw new ValidationError(errors);
  return out;
}

function validateShipping(body) {
  const s = body || {};
  const errors = {};
  const out = {};
  const field = (key, label, max, re) => {
    const v = clean(s[key]);
    if (!v) errors[key] = `${label} is required.`;
    else if (v.length > max) errors[key] = `${label} is too long.`;
    else if (re && !re.test(v)) errors[key] = `Enter a valid ${label.toLowerCase()}.`;
    else out[key] = v;
  };
  field('firstName', 'First name', 60);
  field('lastName', 'Last name', 60);
  field('email', 'Email address', 254, /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/);
  field('phone', 'Phone number', 30, /^[+()\d\s.-]{6,30}$/);
  field('address', 'Street address', 200);
  field('city', 'City', 80);
  field('state', 'State / province', 80);
  field('zip', 'ZIP / postal code', 20, /^[A-Za-z0-9 -]{2,20}$/);
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return out;
}

function validateCartItems(items) {
  if (!Array.isArray(items) || !items.length) throw new ValidationError({ items: 'Your cart is empty.' }, 'Your cart is empty.');
  if (items.length > 50) throw new ValidationError({ items: 'Too many different items in one order.' });
  const merged = new Map();
  for (const it of items) {
    const productId = str(it && it.productId).toLowerCase();
    const size = str(it && it.size).toUpperCase();
    const qty = parseIntStrict(it && it.qty);
    if (!PRODUCT_ID_RE.test(productId) || !/^[A-Z0-9]{1,6}$/.test(size) || !qty || qty > 20) {
      throw new ValidationError({ items: 'One of the cart items is invalid. Please refresh your cart.' }, 'One of the cart items is invalid.');
    }
    const key = `${productId}|${size}`;
    merged.set(key, { productId, size, qty: (merged.get(key)?.qty || 0) + qty });
  }
  return [...merged.values()];
}

module.exports = {
  CATEGORIES, AR_SILHOUETTES, DEFAULT_SIZES, PRODUCT_STATUSES, ORDER_STATUSES, PAYMENT_STATUSES, PRODUCT_ID_RE,
  ValidationError, validateProduct, validateShipping, validateCartItems, parseMoney, str, clean
};

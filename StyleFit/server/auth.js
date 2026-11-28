'use strict';
/**
 * Server-side sessions, password hashing and role checks.
 *
 * - Session IDs are 256-bit random tokens in an HttpOnly cookie; only their SHA-256 is stored.
 * - Roles are read from the users table on every request, never from the client.
 * - CSRF: double-submit token (cookie + X-CSRF-Token header) plus an Origin check.
 */
const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEYLEN = 64;
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, KEYLEN, SCRYPT_PARAMS);
  return `scrypt$${SCRYPT_PARAMS.N}$${SCRYPT_PARAMS.r}$${SCRYPT_PARAMS.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

// Used when the account does not exist so response timing doesn't reveal registered emails.
const DUMMY_HASH = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$' + Buffer.alloc(KEYLEN).toString('base64');

async function verifyPassword(password, stored) {
  const parts = String(stored || DUMMY_HASH).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(String(password).normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length,
    { N: Number(N), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 });
  return stored ? crypto.timingSafeEqual(key, expected) : false;
}

/** Password policy matching the signup page's live checklist. */
function passwordProblems(password) {
  const pw = String(password || '');
  const problems = [];
  if (pw.length < 8) problems.push('at least 8 characters');
  if (pw.length > 128) problems.push('no more than 128 characters');
  if (!/\d/.test(pw)) problems.push('a number');
  if (!/[A-Z!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(pw)) problems.push('an uppercase letter or special character');
  return problems;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

function createAuth({ db, config }) {
  const secure = config.cookieSecure;
  // The __Host- prefix forces Secure, Path=/ and no Domain, so it is only used over HTTPS.
  const SESSION_COOKIE = secure ? '__Host-sf_session' : 'sf_session';
  const CSRF_COOKIE = secure ? '__Host-sf_csrf' : 'sf_csrf';

  function limitsFor(role) {
    const s = config.session;
    return role === 'merchant'
      ? { idleMs: s.merchantIdleMinutes * 60e3, absoluteMs: s.merchantAbsoluteHours * 3600e3 }
      : { idleMs: s.customerIdleMinutes * 60e3, absoluteMs: s.customerAbsoluteHours * 3600e3 };
  }

  function setSessionCookie(res, token, maxAgeMs) {
    res.cookie(SESSION_COOKIE, token, { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: maxAgeMs });
  }

  function setCsrfCookie(res, token) {
    res.cookie(CSRF_COOKIE, token, { httpOnly: false, secure, sameSite: 'strict', path: '/' });
  }

  /** Issues a brand-new session (session fixation protection: old session is always destroyed). */
  function startSession(req, res, user) {
    destroySession(req, res);
    const token = randomToken();
    const now = Date.now();
    const { idleMs, absoluteMs } = limitsFor(user.role);
    db.prepare('INSERT INTO sessions (token_hash, user_id, role, created_at, last_seen, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(sha256(token), user.id, user.role, now, now, now + absoluteMs);
    setSessionCookie(res, token, Math.min(idleMs, absoluteMs));
    setCsrfCookie(res, randomToken(24));
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  }

  function destroySession(req, res) {
    const token = req.cookies?.[SESSION_COOKIE];
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
    res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure, sameSite: 'lax', path: '/' });
    req.user = null;
    req.sessionRow = null;
  }

  /** Short-lived anonymous session that only carries a Google sign-in nonce. */
  function issueGoogleNonce(req, res) {
    const nonce = randomToken(24);
    let token = req.cookies?.[SESSION_COOKIE];
    const row = token && db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(sha256(token));
    const now = Date.now();
    if (row && row.expires_at > now) {
      db.prepare('UPDATE sessions SET google_nonce = ? WHERE token_hash = ?').run(nonce, row.token_hash);
    } else {
      token = randomToken();
      db.prepare('INSERT INTO sessions (token_hash, user_id, role, google_nonce, created_at, last_seen, expires_at) VALUES (?, NULL, NULL, ?, ?, ?, ?)')
        .run(sha256(token), nonce, now, now, now + 10 * 60e3);
      setSessionCookie(res, token, 10 * 60e3);
    }
    return nonce;
  }

  function consumeGoogleNonce(req) {
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) return null;
    const row = db.prepare('SELECT google_nonce, expires_at FROM sessions WHERE token_hash = ?').get(sha256(token));
    if (!row || row.expires_at < Date.now() || !row.google_nonce) return null;
    db.prepare('UPDATE sessions SET google_nonce = NULL WHERE token_hash = ?').run(sha256(token));
    return row.google_nonce;
  }

  /** Loads req.user from the session cookie, enforcing idle and absolute expiry. */
  function sessionMiddleware(req, res, next) {
    req.user = null;
    req.sessionExpired = false;
    if (!req.cookies?.[CSRF_COOKIE]) setCsrfCookie(res, randomToken(24));
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) return next();
    const hash = sha256(token);
    const row = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(hash);
    if (!row) { res.clearCookie(SESSION_COOKIE, { path: '/' }); return next(); }
    if (!row.user_id) { req.sessionRow = row; return next(); } // anonymous (Google nonce) session

    const now = Date.now();
    const { idleMs } = limitsFor(row.role);
    const user = db.prepare('SELECT id, email, name, role, merchant_id, picture, google_sub, created_at FROM users WHERE id = ?').get(row.user_id);
    if (!user || user.role !== row.role || now > row.expires_at || now - row.last_seen > idleMs) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash);
      res.clearCookie(SESSION_COOKIE, { path: '/' });
      req.sessionExpired = true;
      return next();
    }
    if (now - row.last_seen > 30e3) {
      db.prepare('UPDATE sessions SET last_seen = ? WHERE token_hash = ?').run(now, hash);
      setSessionCookie(res, token, Math.min(idleMs, row.expires_at - now));
    }
    req.sessionRow = row;
    req.user = user;
    next();
  }

  /** Rejects state-changing requests that lack a matching CSRF token or come from a foreign origin. */
  function csrfProtection(req, res, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (origin && !config.allowedOrigins.includes(origin)) {
      return res.status(403).json({ error: 'Request origin not allowed.' });
    }
    const cookieToken = req.cookies?.[CSRF_COOKIE];
    const headerToken = req.get('x-csrf-token');
    if (!cookieToken || !headerToken || cookieToken.length !== headerToken.length ||
        !crypto.timingSafeEqual(Buffer.from(cookieToken), Buffer.from(headerToken))) {
      return res.status(403).json({ error: 'Security token missing or expired. Refresh the page and try again.', code: 'csrf' });
    }
    next();
  }

  function requireUser(req, res, next) {
    if (!req.user) return res.status(401).json({ error: req.sessionExpired ? 'Your session has expired. Please sign in again.' : 'Please sign in to continue.', code: req.sessionExpired ? 'session_expired' : 'unauthenticated' });
    next();
  }

  function requireRole(role) {
    return (req, res, next) => requireUser(req, res, () => {
      if (req.user.role !== role) return res.status(403).json({ error: role === 'merchant' ? 'Merchant access required.' : 'This action is only available to customer accounts.', code: 'forbidden' });
      next();
    });
  }

  async function checkPasswordLogin(email, password, role) {
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email || '').trim());
    const now = Date.now();
    if (user && user.locked_until && user.locked_until > now) {
      await verifyPassword(password, null);
      return { error: `Too many failed attempts. Try again in ${Math.ceil((user.locked_until - now) / 60e3)} minute(s).`, status: 429 };
    }
    const ok = await verifyPassword(password, user?.password_hash || null);
    if (!user || !ok || user.role !== role) {
      if (user && user.password_hash) {
        const failed = user.failed_logins + 1;
        db.prepare('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?')
          .run(failed >= MAX_FAILED_LOGINS ? 0 : failed, failed >= MAX_FAILED_LOGINS ? now + LOCK_MINUTES * 60e3 : null, user.id);
      }
      return { error: 'Incorrect email or password.', status: 401 };
    }
    db.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?').run(user.id);
    return { user };
  }

  return {
    SESSION_COOKIE, CSRF_COOKIE,
    startSession, destroySession, sessionMiddleware, csrfProtection,
    requireUser, requireCustomer: requireRole('customer'), requireMerchant: requireRole('merchant'),
    issueGoogleNonce, consumeGoogleNonce, checkPasswordLogin
  };
}

/** The user fields that are safe to return to the browser. */
function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id, name: user.name, email: user.email, role: user.role,
    picture: user.picture || null, googleLinked: Boolean(user.google_sub),
    memberSince: user.created_at ? new Date(user.created_at.replace(' ', 'T') + (user.created_at.endsWith('Z') ? '' : 'Z')).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : null
  };
}

module.exports = { createAuth, hashPassword, verifyPassword, passwordProblems, publicUser, randomToken, sha256 };

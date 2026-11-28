'use strict';
const express = require('express');
const { OAuth2Client } = require('google-auth-library');
const { rateLimit } = require('express-rate-limit');
const { hashPassword, passwordProblems, publicUser } = require('../auth');
const { publicConfig } = require('../config');
const { ValidationError, clean, str } = require('../validate');
const { audit } = require('../db');

const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

/**
 * Verifies a Google ID token with google-auth-library: signature against Google's
 * published keys, audience (our client ID), issuer and expiry. Returns the payload.
 */
function defaultGoogleVerifier(clientId) {
  const client = new OAuth2Client(clientId);
  return async (idToken) => {
    const ticket = await client.verifyIdToken({ idToken, audience: clientId });
    return ticket.getPayload();
  };
}

function authRoutes({ db, config, auth, googleVerifier }) {
  const router = express.Router();
  const verifyGoogle = config.google.clientId ? (googleVerifier || defaultGoogleVerifier(config.google.clientId)) : null;

  const loginLimiter = rateLimit({
    windowMs: 15 * 60e3, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: 'Too many sign-in attempts from this network. Please wait 15 minutes and try again.' }
  });
  const signupLimiter = rateLimit({
    windowMs: 60 * 60e3, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: 'Too many accounts created from this network. Please try again later.' }
  });

  router.get('/config', (req, res) => res.json(publicConfig(config)));

  router.get('/auth/me', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ user: publicUser(req.user), sessionExpired: Boolean(req.sessionExpired) });
  });

  router.post('/auth/signup', signupLimiter, async (req, res, next) => {
    try {
      const name = clean(req.body.name);
      const email = str(req.body.email).toLowerCase();
      const password = String(req.body.password || '');
      const errors = {};
      if (name.length < 2 || name.length > 80) errors.name = 'Enter your full name (2-80 characters).';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) errors.email = 'Enter a valid email address.';
      const pw = passwordProblems(password);
      if (pw.length) errors.password = `Password needs ${pw.join(', ')}.`;
      if (Object.keys(errors).length) throw new ValidationError(errors);
      if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
        return res.status(409).json({ error: 'An account with this email already exists. Sign in instead.', fields: { email: 'Already registered.' } });
      }
      const hash = await hashPassword(password);
      const { lastInsertRowid } = db.prepare("INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, 'customer')").run(email, name, hash);
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(lastInsertRowid);
      auth.startSession(req, res, user);
      res.status(201).json({ user: publicUser(user) });
    } catch (err) { next(err); }
  });

  async function passwordLogin(req, res, next, role) {
    try {
      const email = str(req.body.email);
      const password = String(req.body.password || '');
      if (!email || !password) throw new ValidationError({ email: email ? undefined : 'Email is required.', password: password ? undefined : 'Password is required.' }, 'Enter your email and password.');
      const result = await auth.checkPasswordLogin(email, password, role);
      if (result.error) return res.status(result.status).json({ error: result.error });
      auth.startSession(req, res, result.user);
      if (role === 'merchant') audit(db, { actorUserId: result.user.id, merchantId: result.user.merchant_id, action: 'merchant.login', entity: 'user', entityId: result.user.id });
      res.json({ user: publicUser(result.user) });
    } catch (err) { next(err); }
  }

  router.post('/auth/login', loginLimiter, (req, res, next) => passwordLogin(req, res, next, 'customer'));
  router.post('/auth/merchant/login', loginLimiter, (req, res, next) => passwordLogin(req, res, next, 'merchant'));

  router.post('/auth/logout', (req, res) => {
    if (req.user?.role === 'merchant') audit(db, { actorUserId: req.user.id, merchantId: req.user.merchant_id, action: 'merchant.logout', entity: 'user', entityId: req.user.id });
    auth.destroySession(req, res);
    res.json({ ok: true });
  });

  router.post('/auth/google/nonce', (req, res) => {
    if (!verifyGoogle) return res.status(503).json({ error: 'Google sign-in is not configured on this server.', code: 'google_not_configured' });
    res.set('Cache-Control', 'no-store');
    res.json({ nonce: auth.issueGoogleNonce(req, res) });
  });

  router.post('/auth/google', loginLimiter, async (req, res, next) => {
    try {
      if (!verifyGoogle) return res.status(503).json({ error: 'Google sign-in is not configured on this server.', code: 'google_not_configured' });
      const credential = str(req.body.credential);
      if (!credential || credential.length > 4096) return res.status(400).json({ error: 'Missing Google credential.' });

      let payload;
      try {
        payload = await verifyGoogle(credential);
      } catch (err) {
        console.warn('[auth] Google ID token rejected:', err.message);
        return res.status(401).json({ error: 'Google sign-in could not be verified. Please try again.', code: 'google_invalid_token' });
      }
      const expectedNonce = auth.consumeGoogleNonce(req);
      const problems = [];
      if (!payload || !GOOGLE_ISSUERS.includes(payload.iss)) problems.push('issuer');
      if (!payload || payload.aud !== config.google.clientId) problems.push('audience');
      if (!payload || !payload.exp || payload.exp * 1000 < Date.now()) problems.push('expired');
      if (!payload || !payload.sub) problems.push('subject');
      if (!expectedNonce || payload?.nonce !== expectedNonce) problems.push('nonce');
      if (problems.length) {
        console.warn('[auth] Google token claim check failed:', problems.join(','));
        return res.status(401).json({ error: 'Google sign-in could not be verified. Please try again.', code: 'google_invalid_token' });
      }
      if (!payload.email || payload.email_verified !== true) {
        return res.status(403).json({ error: 'Your Google account email is not verified, so it cannot be used to sign in.', code: 'google_email_unverified' });
      }

      const email = String(payload.email).toLowerCase();
      const name = clean(payload.name || email.split('@')[0]).slice(0, 80);
      const picture = typeof payload.picture === 'string' && payload.picture.startsWith('https://') ? payload.picture.slice(0, 1000) : null;

      let user = db.prepare('SELECT * FROM users WHERE google_sub = ?').get(payload.sub);
      if (!user) {
        const byEmail = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
        if (byEmail && byEmail.role !== 'customer') {
          return res.status(403).json({ error: 'This email belongs to a merchant account. Please use the merchant login.', code: 'merchant_account' });
        }
        if (byEmail) {
          if (byEmail.google_sub && byEmail.google_sub !== payload.sub) return res.status(409).json({ error: 'This email is linked to a different Google account.' });
          db.prepare('UPDATE users SET google_sub = ?, picture = COALESCE(?, picture) WHERE id = ?').run(payload.sub, picture, byEmail.id);
          user = db.prepare('SELECT * FROM users WHERE id = ?').get(byEmail.id);
        } else {
          const { lastInsertRowid } = db.prepare("INSERT INTO users (email, name, google_sub, picture, role) VALUES (?, ?, ?, ?, 'customer')")
            .run(email, name, payload.sub, picture);
          user = db.prepare('SELECT * FROM users WHERE id = ?').get(lastInsertRowid);
        }
      } else if (user.role !== 'customer') {
        return res.status(403).json({ error: 'Google sign-in is only available for customer accounts.', code: 'merchant_account' });
      } else if (picture && picture !== user.picture) {
        db.prepare('UPDATE users SET picture = ? WHERE id = ?').run(picture, user.id);
        user.picture = picture;
      }
      auth.startSession(req, res, user);
      res.json({ user: publicUser(user) });
    } catch (err) { next(err); }
  });

  return router;
}

module.exports = { authRoutes };

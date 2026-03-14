const crypto = require('crypto');
const { list } = require('./db');
const { SECURITY } = require('./config');

function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

function sign(value) {
  return crypto.createHmac('sha256', SECURITY.authSecret).update(value).digest('hex');
}

function createToken(user) {
  const payload = {
    id: user.id,
    email: user.email,
    role: user.role,
    name: user.name,
    iat: Date.now(),
    exp: Date.now() + SECURITY.tokenTtlSeconds * 1000
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${encoded}.${sign(encoded)}`;
}

function decodeToken(token) {
  if (!token || !token.includes('.')) return null;
  const [encoded, signature] = token.split('.');
  if (sign(encoded) !== signature) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookie(req, name) {
  const raw = req.headers.cookie || '';
  const parts = raw.split(';').map((p) => p.trim());
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx) === name) return decodeURIComponent(part.slice(idx + 1));
  }
  return null;
}

function getAuthPayload(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return decodeToken(auth.slice('Bearer '.length));
  return null;
}

function requireRole(req, roles = []) {
  const auth = getAuthPayload(req);
  if (!auth) return { ok: false, status: 401, error: 'Missing or invalid token' };
  if (roles.length && !roles.includes(auth.role)) {
    return { ok: false, status: 403, error: 'Forbidden' };
  }
  return { ok: true, auth };
}

function authenticate(email, password) {
  const user = list('users').find((u) => u.email === email && u.passwordHash === hashPassword(password));
  if (!user) return null;
  const token = createToken(user);
  return { user: { id: user.id, email: user.email, role: user.role, name: user.name }, token };
}

module.exports = { hashPassword, createToken, decodeToken, parseCookie, getAuthPayload, requireRole, authenticate };

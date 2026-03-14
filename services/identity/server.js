const { createServer, json, parseBody, parseUrl } = require('../../shared/http');
const { authenticate, requireRole } = require('../../shared/auth');
const { list } = require('../../shared/db');
const { SERVICES, SECURITY } = require('../../shared/config');
const { registerOpsRoutes, listen } = require('../../shared/service');
const { audit } = require('../../shared/auditClient');
const { emitEvent } = require('../../shared/eventClient');

function ensureDemoUsers() {
  const users = list('users');
  const seed = [
    { id: 'u_admin', name: 'Admin User', email: 'admin@example.com', role: 'admin', passwordHash: require('../../shared/auth').hashPassword('admin123') },
    { id: 'u_approver', name: 'Approver User', email: 'approver@example.com', role: 'approver', passwordHash: require('../../shared/auth').hashPassword('approver123') },
    { id: 'u_analyst', name: 'Analyst User', email: 'analyst@example.com', role: 'analyst', passwordHash: require('../../shared/auth').hashPassword('analyst123') }
  ];
  if (!users.length) {
    const { write } = require('../../shared/db');
    write('users', seed.map(u => ({ ...u, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })));
    return;
  }
  const existingEmails = new Set(users.map(u => u.email));
  const missing = seed.filter(u => !existingEmails.has(u.email));
  if (missing.length) {
    const { write } = require('../../shared/db');
    write('users', users.concat(missing.map(u => ({ ...u, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }))));
  }
}
ensureDemoUsers();

const server = createServer('identity', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('identity', req, res, url)) return;

  if (req.method === 'POST' && url.pathname === '/login') {
    const body = await parseBody(req);
    const auth = authenticate(body.email, body.password);
    if (!auth) return json(res, 401, { error: 'Invalid credentials', requestId: req.requestId }, { 'X-Request-Id': req.requestId });
    await audit('LOGIN', 'user', auth.user.id, auth.user.email, { role: auth.user.role }, req.requestId);
    await emitEvent('identity.login', { actor: auth.user.email, user: auth.user }, req.requestId);
    res.setHeader('Set-Cookie', `${SECURITY.cookieName}=${encodeURIComponent(auth.token)}; HttpOnly; Path=/; SameSite=Lax`);
    return json(res, 200, auth, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/logout') {
    res.setHeader('Set-Cookie', `${SECURITY.cookieName}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`);
    return json(res, 200, { ok: true }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/users') {
    const auth = requireRole(req, ['admin', 'approver', 'analyst']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error, requestId: req.requestId }, { 'X-Request-Id': req.requestId });
    return json(res, 200, { items: list('users').map((u) => ({ id: u.id, email: u.email, role: u.role, name: u.name })) }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/me') {
    const auth = requireRole(req, ['admin', 'approver', 'analyst']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error, requestId: req.requestId }, { 'X-Request-Id': req.requestId });
    return json(res, 200, auth.auth, { 'X-Request-Id': req.requestId });
  }
});
listen(server, SERVICES.identity.port, 'identity');

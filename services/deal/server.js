const { createServer, json, parseBody, parseUrl } = require('../../shared/http');
const { list, insert, update, getById } = require('../../shared/db');
const { requireRole } = require('../../shared/auth');
const { SERVICES } = require('../../shared/config');
const { registerOpsRoutes, listen } = require('../../shared/service');
const { audit } = require('../../shared/auditClient');
const { emitEvent } = require('../../shared/eventClient');

const server = createServer('deal', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('deal', req, res, url)) return;

  if (req.method === 'GET' && url.pathname === '/deals') {
    return json(res, 200, { items: list('deals') }, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/deals') {
    const auth = requireRole(req, ['admin', 'analyst']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const row = insert('deals', { ...body, proposedPrice: Number(body.proposedPrice || 0), expectedVolume: Number(body.expectedVolume || 0), status: 'pending', makerId: auth.auth.id, approverId: null });
    insert('approval_tasks', { entityType: 'deal', entityId: row.id, status: 'pending', assignedRole: 'approver' });
    await audit('CREATE_DEAL', 'deal', row.id, auth.auth.email, row, req.requestId);
    await emitEvent('deal.created', { actor: auth.auth.email, deal: row }, req.requestId);
    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname.startsWith('/deals/') && url.pathname.endsWith('/approve')) {
    const auth = requireRole(req, ['approver', 'admin']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const id = url.pathname.split('/')[2];
    const deal = getById('deals', id);
    if (!deal) return json(res, 404, { error: 'Deal not found' }, { 'X-Request-Id': req.requestId });
    const updated = update('deals', id, { status: 'approved', approverId: auth.auth.id });
    const task = list('approval_tasks').find((t) => t.entityType === 'deal' && t.entityId === id && t.status === 'pending');
    if (task) update('approval_tasks', task.id, { status: 'approved' });
    await audit('APPROVE_DEAL', 'deal', id, auth.auth.email, updated, req.requestId);
    await emitEvent('deal.approved', { actor: auth.auth.email, deal: updated }, req.requestId);
    return json(res, 200, updated, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'GET' && url.pathname === '/tasks') {
    return json(res, 200, { items: list('approval_tasks') }, { 'X-Request-Id': req.requestId });
  }
});

listen(server, SERVICES.deal.port, 'deal');

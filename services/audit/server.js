const { createServer, json, parseBody, parseUrl } = require('../../shared/http');
const { list, insert } = require('../../shared/db');
const { SERVICES } = require('../../shared/config');
const { registerOpsRoutes, listen } = require('../../shared/service');

const server = createServer('audit', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('audit', req, res, url)) return;

  if (req.method === 'GET' && url.pathname === '/logs') {
    return json(res, 200, { items: list('audit_logs').slice().reverse() }, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/logs') {
    const body = await parseBody(req);
    const row = insert('audit_logs', body);
    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }
});

listen(server, SERVICES.audit.port, 'audit');

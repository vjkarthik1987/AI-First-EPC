
const http = require('http');
const https = require('https');
const { URL } = require('url');
const { createServer, json, parseBody, parseUrl } = require('../../shared/http');
const { list, insert, update, getById } = require('../../shared/db');
const { requireRole } = require('../../shared/auth');
const { SERVICES } = require('../../shared/config');
const { registerOpsRoutes, listen } = require('../../shared/service');
const { withUid, ensureRequired, ensureUnique } = require('../../shared/validators');
const { audit } = require('../../shared/auditClient');
const { emitEvent } = require('../../shared/eventClient');

function authz(req, res) {
  const auth = requireRole(req, ['admin', 'analyst', 'approver']);
  if (!auth.ok) {
    json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    return null;
  }
  return auth.auth;
}
function pingUrl(target) {
  return new Promise((resolve) => {
    if (!target) return resolve({ status: 'not_found', code: 0, message: 'No endpoint supplied' });
    if (String(target).startsWith('kafka://') || String(target).startsWith('amqp://')) {
      return resolve({ status: 'connected', code: 200, message: 'Broker endpoint accepted' });
    }
    let u;
    try { u = new URL(target.startsWith('http') ? target : `http://${target}`); } catch { return resolve({ status: 'not_found', code: 0, message: 'Invalid URL' }); }
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request({ hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname || '/', method: 'GET', timeout: 4000 }, (res) => {
      resolve({ status: res.statusCode >= 200 && res.statusCode < 500 ? 'connected' : 'degraded', code: res.statusCode, message: `HTTP ${res.statusCode}` });
      res.resume();
    });
    req.on('timeout', () => { req.destroy(); resolve({ status: 'degraded', code: 0, message: 'Timeout' }); });
    req.on('error', (err) => resolve({ status: 'not_found', code: 0, message: err.message }));
    req.end();
  });
}

const server = createServer('integration', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('integration', req, res, url)) return;
  const auth = authz(req, res); if (!auth) return;

  if (req.method === 'GET' && url.pathname === '/connectors') return json(res, 200, { items: list('integration_connectors') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/apis') return json(res, 200, { items: list('api_products') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/runs') return json(res, 200, { items: list('integration_runs') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/pipelines') return json(res, 200, { items: list('integration_pipelines') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/mappings') return json(res, 200, { items: list('integration_mappings') }, { 'X-Request-Id': req.requestId });

  if (req.method === 'POST' && url.pathname === '/connectors/test') {
    const body = await parseBody(req);
    const connector = body.connectorId ? getById('integration_connectors', body.connectorId) : null;
    const endpoint = body.endpoint || connector?.endpoint;
    const outcome = await pingUrl(endpoint);
    const run = insert('integration_runs', withUid({ connectorId: connector?.id || 'adhoc', connectorName: connector?.name || 'Adhoc endpoint', status: outcome.status, recordsProcessed: 0, lagSeconds: 0, lastRunAt: new Date().toISOString(), message: outcome.message }, 'RUN'));
    if (connector) update('integration_connectors', connector.id, { status: outcome.status, lastTestAt: new Date().toISOString(), lastMessage: outcome.message });
    await audit('TEST_CONNECTOR', 'integration_connector', connector?.id || 'adhoc', auth.email, { endpoint, outcome }, req.requestId);
    await emitEvent('integration.connector.tested', { actor: auth.email, connectorId: connector?.id || null, endpoint, outcome }, req.requestId);
    return json(res, 200, { ...outcome, connectorName: connector?.name || 'Adhoc endpoint', runId: run.id }, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/apis/register') {
    if (!['admin','analyst'].includes(auth.role)) return json(res, 403, { error: 'Forbidden' }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    ensureRequired(body, ['name', 'version', 'audience', 'path']);
    ensureUnique('api_products', 'path', body.path);
    const row = insert('api_products', withUid({ name: body.name, version: body.version, audience: body.audience, path: body.path, status: body.status || 'beta', latencyMsP95: 120, throughputRps: 50 }, 'API'));
    await audit('REGISTER_API', 'api_product', row.id, auth.email, row, req.requestId);
    await emitEvent('integration.api.registered', { actor: auth.email, apiProductId: row.id }, req.requestId);
    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/pipelines') {
    if (!['admin','analyst'].includes(auth.role)) return json(res, 403, { error: 'Forbidden' }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    ensureRequired(body, ['name', 'sourceSystem', 'targetDomain']);
    const row = insert('integration_pipelines', withUid({ name: body.name, sourceSystem: body.sourceSystem, targetDomain: body.targetDomain, schedule: body.schedule || '0 * * * *', transport: body.transport || 'https', endpoint: body.endpoint || '', status: 'active' }, 'PIPE'));
    await audit('CREATE_PIPELINE', 'integration_pipeline', row.id, auth.email, row, req.requestId);
    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/mappings') {
    if (!['admin','analyst'].includes(auth.role)) return json(res, 403, { error: 'Forbidden' }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    ensureRequired(body, ['pipelineId', 'sourceField', 'targetField']);
    const row = insert('integration_mappings', withUid({ pipelineId: body.pipelineId, sourceField: body.sourceField, targetField: body.targetField, transformRule: body.transformRule || '', required: !!body.required }, 'MAP'));
    await audit('CREATE_MAPPING', 'integration_mapping', row.id, auth.email, row, req.requestId);
    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/ingest') {
    if (!['admin','analyst'].includes(auth.role)) return json(res, 403, { error: 'Forbidden' }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const row = insert('integration_runs', withUid({ connectorId: body.pipelineId || 'manual', connectorName: body.connectorName || body.sourceSystem || 'Pipeline ingest', status: 'processed', recordsProcessed: Number(body.recordsProcessed || 500), lagSeconds: Number(body.lagSeconds || 3), lastRunAt: new Date().toISOString(), message: `Batch ingest completed for ${body.targetDomain || 'unknown'}` }, 'RUN'));
    await audit('INGEST_PIPELINE', 'integration_run', row.id, auth.email, row, req.requestId);
    return json(res, 200, row, { 'X-Request-Id': req.requestId });
  }

  return json(res, 404, { error: 'Not found' }, { 'X-Request-Id': req.requestId });
});

listen(server, SERVICES.integration.port, 'integration');

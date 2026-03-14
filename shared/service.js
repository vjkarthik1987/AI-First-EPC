const metrics = require('./metrics');
const logger = require('./logger');
const { json, text } = require('./http');

function registerOpsRoutes(serviceName, req, res, url) {
  if (req.method === 'GET' && url.pathname === '/health') {
    json(res, 200, { status: 'ok', service: serviceName, time: new Date().toISOString(), metrics: metrics.snapshot(serviceName) }, { 'X-Request-Id': req.requestId });
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/ready') {
    json(res, 200, { status: 'ready', service: serviceName }, { 'X-Request-Id': req.requestId });
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/metrics') {
    text(res, 200, metrics.prometheus(serviceName), 'text/plain; version=0.0.4', { 'X-Request-Id': req.requestId });
    return true;
  }
  return false;
}

function listen(server, port, serviceName) {
  server.listen(port, () => logger.info(serviceName, `Service listening on ${port}`));
  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { registerOpsRoutes, listen };

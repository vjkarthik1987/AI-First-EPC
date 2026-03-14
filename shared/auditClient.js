const { requestJson } = require('./http');
const { SERVICES } = require('./config');

async function audit(action, entityType, entityId, actor, details = {}, requestId = null) {
  try {
    await requestJson({
      port: SERVICES.audit.port,
      path: '/logs',
      method: 'POST',
      body: { action, entityType, entityId, actor, details, requestId }
    });
  } catch {}
}

module.exports = { audit };

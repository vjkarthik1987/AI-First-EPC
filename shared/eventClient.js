const { requestJson } = require('./http');
const { SERVICES } = require('./config');

async function emitEvent(type, payload = {}, requestId = '') {
  try {
    await requestJson({
      port: SERVICES.queue.port,
      path: '/enqueue',
      method: 'POST',
      body: { topic: 'event-stream', type, payload, requestId }
    });
  } catch {
    // non-blocking
  }
}

module.exports = { emitEvent };

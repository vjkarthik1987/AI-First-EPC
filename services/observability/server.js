const { createServer, json, parseUrl, requestJson } = require('../../shared/http');
const { list } = require('../../shared/db');
const { SERVICES } = require('../../shared/config');
const { registerOpsRoutes, listen } = require('../../shared/service');

async function probe(service) {
  try {
    const health = await requestJson({ port: SERVICES[service].port, path: '/health' });
    const metrics = await requestJson({ port: SERVICES[service].port, path: '/metrics' });
    return { service, health: health.data, metrics: metrics.data };
  } catch (error) {
    return { service, health: { status: 'down', error: error.message }, metrics: '' };
  }
}

const server = createServer('observability', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('observability', req, res, url)) return;

  if (req.method === 'GET' && url.pathname === '/summary') {
    const services = Object.keys(SERVICES).filter((s) => s !== 'gateway' && s !== 'observability');
    const probes = await Promise.all(services.map(probe));
    const queue = await requestJson({ port: SERVICES.queue.port, path: '/stats' }).catch(()=>({data:{totals:{}}}));
    const fxProviders = await requestJson({ port: SERVICES.fx.port, path: '/providers' }).catch(()=>({data:{selectedProvider:'n/a'}}));
    const fxRates = list('fx_rates');
    const events = list('event_stream').slice().reverse().slice(0, 50);
    const logs = list('audit_logs').slice().reverse().slice(0, 50);
    const errors = probes.filter((p) => p.health.status !== 'ok').length;
    return json(res, 200, {
      generatedAt: new Date().toISOString(),
      services: probes,
      queue: queue.data,
      fx: {
        provider: fxProviders.data.selectedProvider,
        bases: fxRates.map(r => r.base),
        latestAsOf: fxRates[0]?.asOf || null,
        staleCount: fxRates.filter(r => r.stale).length,
        items: fxRates
      },
      events,
      auditLogs: logs,
      totals: {
        services: probes.length,
        degradedServices: errors,
        events: list('event_stream').length,
        audits: list('audit_logs').length,
        queueQueued: (queue.data.totals||{}).queued || 0,
        queueDead: (queue.data.totals||{}).dead || 0,
        fxBases: fxRates.length
      }
    }, { 'X-Request-Id': req.requestId });
  }
});

listen(server, SERVICES.observability.port, 'observability');


const { createServer, json, parseBody, parseUrl, requestJson } = require('../../shared/http');
const { list, insert } = require('../../shared/db');
const { requireRole } = require('../../shared/auth');
const { SERVICES } = require('../../shared/config');
const { registerOpsRoutes, listen } = require('../../shared/service');
const { audit } = require('../../shared/auditClient');
const { emitEvent } = require('../../shared/eventClient');

async function fxRate(from, to) {
  const response = await requestJson({ port: SERVICES.fx.port, path: `/convert?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&amount=1` }).catch(()=>({status:200,data:{rate:1}}));
  return Number(response.data?.rate || 1);
}

const server = createServer('simulation', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('simulation', req, res, url)) return;
  if (req.method === 'GET' && url.pathname === '/simulations') return json(res, 200, { items: list('simulations').slice().reverse() }, { 'X-Request-Id': req.requestId });
  if (req.method === 'POST' && url.pathname === '/run') {
    const auth = requireRole(req, ['admin', 'analyst', 'approver']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const rules = list('pricing_rules').filter((r) => r.productCode === body.productCode && r.status === 'approved');
    const baselineAvg = rules.length ? rules.reduce((sum, r) => sum + Number(r.value || 0), 0) / rules.length : 0;
    const scenarioType = body.scenarioType || 'price';
    const newPrice = Number(body.newValue);
    const volumeShiftPct = Number(body.volumeShiftPct || (newPrice < baselineAvg ? 4 : -2));
    const baselineMonthlyVolume = Number(body.baselineMonthlyVolume || 1000);
    const baselineRevenue = +(baselineAvg * baselineMonthlyVolume).toFixed(2);
    const projectedVolume = +(baselineMonthlyVolume * (1 + volumeShiftPct / 100)).toFixed(2);
    const projectedRevenue = +(newPrice * projectedVolume).toFixed(2);
    const marginPct = +(newPrice > 0 ? Math.max(30, Math.min(82, 70 + ((newPrice - baselineAvg) * 20))) : 65).toFixed(1);
    const projectedMargin = +(projectedRevenue * (marginPct / 100)).toFixed(2);
    const revenueDelta = +(projectedRevenue - baselineRevenue).toFixed(2);
    const revenueDeltaPct = baselineRevenue ? +((revenueDelta / baselineRevenue) * 100).toFixed(2) : 0;
    const churnRisk = newPrice > baselineAvg * 1.1 ? 'high' : newPrice > baselineAvg ? 'medium' : 'low';
    const retentionDeltaPct = +(newPrice < baselineAvg ? 2.8 : newPrice > baselineAvg ? -1.6 : 0).toFixed(1);
    const rate = await fxRate((body.fromCurrency || 'USD').toUpperCase(), (body.toCurrency || 'USD').toUpperCase());
    const fxImpact = rate > 50 || rate < 0.1 ? 'high' : rate > 5 || rate < 0.5 ? 'moderate' : 'low';
    const record = insert('simulations', {
      scenarioName: body.scenarioName || `Simulation for ${body.productCode}`,
      productCode: body.productCode,
      scenarioType,
      baselineValue: +baselineAvg.toFixed(4),
      newValue: newPrice,
      baselineMonthlyVolume,
      projectedVolume,
      baselineRevenue,
      projectedRevenue,
      projectedMargin,
      marginPct,
      revenueDelta,
      revenueDeltaPct,
      retentionDeltaPct,
      churnRisk,
      fxRate: rate,
      fxImpact,
      explanation: revenueDelta >= 0
        ? 'Projected revenue improves under the chosen scenario, with margin supported by revised pricing and volume assumptions.'
        : 'Projected revenue softens under the chosen scenario, likely requiring bundle support, deal optimization, or retention action.'
    });
    await audit('RUN_SIMULATION', 'simulation', record.id, auth.auth.email, record, req.requestId);
    await emitEvent('simulation.completed', { actor: auth.auth.email, simulation: record }, req.requestId);
    return json(res, 201, record, { 'X-Request-Id': req.requestId });
  }
});
listen(server, SERVICES.simulation.port, 'simulation');

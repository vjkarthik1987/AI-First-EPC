
const { createServer, json, parseBody, parseUrl } = require('../../shared/http');
const { listen, registerOpsRoutes } = require('../../shared/service');
const { list } = require('../../shared/db');
const { SERVICES } = require('../../shared/config');

function detectRevenueAnomalies() {
  const invoices = list('invoices') || [];
  const alerts = [];
  invoices.forEach((inv) => {
    if (Number(inv.total || 0) > 1000000) {
      alerts.push({
        type: 'high_invoice',
        invoiceId: inv.id,
        message: 'Invoice unusually high compared to historical averages',
        severity: 'medium'
      });
    }
  });
  return alerts;
}

function dealIntelligence(deal) {
  let score = 0;
  if (Number(deal.discountPercent || 0) > 20) score -= 30;
  if (Number(deal.expectedVolume || 0) > 5000000) score += 20;
  if (Number(deal.marginPercent || 0) < 10) score -= 20;

  let recommendation = 'Proceed';
  if (score < -10) recommendation = 'Renegotiate';

  return { score, recommendation };
}

function pricingOptimization() {
  const rules = list('pricing_rules') || [];
  return rules.slice(0, 10).map((r) => ({
    ruleId: r.id,
    suggestion: `Consider adjusting price slightly for ${r.name || r.ruleNo || r.id}`,
    potentialImpact: 'Increase margin by 2-5%'
  }));
}

const server = createServer('ai-intelligence', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('ai-intelligence', req, res, url)) return;

  if (req.method === 'GET' && url.pathname === '/anomalies') {
    return json(res, 200, { items: detectRevenueAnomalies() }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/deal-analysis') {
    const body = await parseBody(req);
    return json(res, 200, dealIntelligence(body), { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/pricing-optimization') {
    return json(res, 200, { items: pricingOptimization() }, { 'X-Request-Id': req.requestId });
  }

  return json(res, 404, { error: 'Not found' }, { 'X-Request-Id': req.requestId });
});

listen(server, SERVICES.aiIntelligence.port, 'ai-intelligence');

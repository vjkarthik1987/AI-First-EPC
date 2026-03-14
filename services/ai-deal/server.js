
const { createServer, json, parseBody, parseUrl } = require('../../shared/http');
const { listen, registerOpsRoutes } = require('../../shared/service');
const { list } = require('../../shared/db');
const { SERVICES } = require('../../shared/config');

function num(v, d = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

function evaluateDeal(deal) {
  const discountPercent = num(deal.discountPercent);
  const marginPercent = num(deal.marginPercent);
  const expectedVolume = num(deal.expectedVolume);
  let riskScore = 0;

  if (discountPercent > 25) riskScore += 40;
  else if (discountPercent > 15) riskScore += 20;

  if (marginPercent < 10) riskScore += 30;
  else if (marginPercent < 18) riskScore += 10;

  if (expectedVolume < 100000) riskScore += 10;
  if (expectedVolume > 5000000) riskScore -= 10;

  let recommendation = 'Approve';
  let confidence = 'medium';
  if (riskScore > 50) { recommendation = 'Reject or Renegotiate'; confidence = 'high'; }
  else if (riskScore > 25) { recommendation = 'Review'; confidence = 'medium'; }

  return {
    riskScore,
    recommendation,
    confidence,
    rationale: [
      discountPercent > 25 ? 'Discount is materially high' : discountPercent > 15 ? 'Discount is above normal guardrails' : 'Discount is within normal range',
      marginPercent < 10 ? 'Margin falls below acceptable floor' : marginPercent < 18 ? 'Margin is compressed' : 'Margin is healthy',
      expectedVolume < 100000 ? 'Volume is too low to offset the commercial concession' : expectedVolume > 5000000 ? 'High volume partially offsets risk' : 'Volume profile is neutral'
    ]
  };
}

function getCurrentRulePrice(rule) {
  const direct = Number(rule.value);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const bands = Array.isArray(rule.slabBands) && rule.slabBands.length ? rule.slabBands : (Array.isArray(rule.tierBands) ? rule.tierBands : []);
  const fromBands = bands.find(x => Number.isFinite(Number(x.rate)));
  if (fromBands) return Number(fromBands.rate);
  return num(rule.price, 0);
}

function optimalPrice(productCode) {
  const rules = (list('pricing_rules') || []).filter(r => r.productCode === productCode);
  if (!rules.length) {
    return { productCode, currentPrice: null, optimalPrice: null, expectedMarginGain: null, suggestion: 'No pricing rule found' };
  }

  const rule = rules.slice().sort((a,b)=> num(b.priority) - num(a.priority))[0];
  const currentPrice = getCurrentRulePrice(rule);
  const optimal = +(currentPrice * 1.03).toFixed(6);

  return {
    productCode,
    ruleId: rule.id,
    currentPrice,
    optimalPrice: optimal,
    expectedMarginGain: '~3%',
    suggestion: `Lift ${productCode} pricing modestly while staying close to current commercial posture`
  };
}

function optimalPrices() {
  const rules = list('pricing_rules') || [];
  const seen = new Set();
  return rules
    .filter(r => {
      const key = String(r.productCode || '');
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(r => optimalPrice(r.productCode));
}

function revenueControlTower() {
  const invoices = list('invoices') || [];
  const settlements = list('settlements') || [];
  const openDeals = (list('deals') || []).filter(x => x.status === 'pending').length;
  const totalRevenue = invoices.reduce((a,b)=>a + Number(b.total || 0), 0);
  const totalSettled = settlements.reduce((a,b)=>a + Number(b.settlementAmount || 0), 0);
  const variance = +(totalRevenue - totalSettled).toFixed(2);
  const alerts = [];
  if (variance > 500000) alerts.push('Settlement variance is materially high');
  if (openDeals > 3) alerts.push('High number of pending deals can impact throughput');
  return { totalRevenue, totalSettled, variance, openDeals, alerts };
}

const server = createServer('ai-deal', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('ai-deal', req, res, url)) return;

  if (req.method === 'POST' && url.pathname === '/evaluate-deal') {
    const body = await parseBody(req);
    return json(res, 200, evaluateDeal(body), { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/optimal-price') {
    const productCode = String(url.searchParams.get('productCode') || '').trim();
    return json(res, 200, optimalPrice(productCode), { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/optimal-prices') {
    return json(res, 200, { items: optimalPrices() }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/control-tower') {
    return json(res, 200, revenueControlTower(), { 'X-Request-Id': req.requestId });
  }

  return json(res, 404, { error: 'Not found' }, { 'X-Request-Id': req.requestId });
});

listen(server, SERVICES.aiDeal.port, 'ai-deal');

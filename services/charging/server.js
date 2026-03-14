const { createServer, json, parseBody, parseUrl, requestJson } = require('../../shared/http');
const { list, insert, getById, update } = require('../../shared/db');
const { requireRole } = require('../../shared/auth');
const { SERVICES, APP } = require('../../shared/config');
const { registerOpsRoutes, listen } = require('../../shared/service');
const { audit } = require('../../shared/auditClient');
const { emitEvent } = require('../../shared/eventClient');

async function resolveRate(customerId, productCode, amount, corridor='', channel='', eventType='') {
  const response = await requestJson({ port: SERVICES.pricing.port, path: '/resolve', method: 'POST', body: { customerId, productCode, amount, corridor, channel, eventType } });
  if (response.status >= 400) throw new Error(response.data.error || 'Unable to resolve price');
  return response.data;
}
async function convert(from, to, amount) {
  const response = await requestJson({ port: SERVICES.fx.port, path: `/convert?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&amount=${encodeURIComponent(amount)}` });
  if (response.status >= 400) throw new Error(response.data.error || 'Unable to convert currency');
  return response.data;
}
function calculateAmount(rule, amount) {
  if (rule.ruleType === 'percent') return +(amount * (Number(rule.value || 0) / 100)).toFixed(2);
  if (rule.ruleType === 'flat') return +Number(rule.value || 0).toFixed(2);
  if (rule.ruleType === 'monthly') return +Number(rule.value || 0).toFixed(2);
  return +Number(amount || 0).toFixed(2);
}
function activeBundleDiscount(customerId, productCode) {
  const customerDeals = list('deals').filter(d => d.customerId === customerId && d.status === 'approved').map(d => d.productCode);
  const bundles = list('bundles').filter(b => b.status === 'active' && b.productCodes.includes(productCode));
  return bundles.find(b => b.productCodes.some(code => customerDeals.includes(code))) || null;
}
function summarize() {
  const events = list('usage_events');
  const usage = list('usage_records');
  return {
    totals: {
      events: events.length,
      ingested: events.filter(x => x.status === 'ingested').length,
      enriched: events.filter(x => x.status === 'enriched').length,
      rated: events.filter(x => x.status === 'rated').length,
      rejected: events.filter(x => x.status === 'rejected').length,
      billedUsage: usage.filter(x => x.billingStatus === 'billed').length,
      rerated: usage.filter(x => Number(x.version || 1) > 1).length
    }
  };
}
async function ratePayload(body, auth, req, options = {}) {
  const customer = getById('customers', body.customerId);
  if (!customer) throw new Error('Customer not found');
  const product = list('products').find(p => p.code === body.productCode || p.id === body.productCode);
  if (!product) throw new Error('Product not found');
  const amount = Number(body.amount || 0);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Amount must be greater than zero');
  const sourceCurrency = (body.currency || APP.defaultCurrency).toUpperCase();
  const billingCurrency = (body.billingCurrency || customer.billingCurrency || APP.defaultCurrency).toUpperCase();
  const corridor = body.corridor || `${sourceCurrency}/${billingCurrency}`;
  const channel = body.channel || 'API';
  const eventType = body.eventType || 'usage';
  const event = options.event || insert('usage_events', {
    customerId: body.customerId,
    productCode: product.code,
    amount,
    units: Number(body.units || amount),
    currency: sourceCurrency,
    billingCurrency,
    corridor,
    channel,
    eventType,
    status: 'ingested',
    sourceSystem: body.sourceSystem || 'manual',
    payload: body
  });
  update('usage_events', event.id, { status: 'enriched', customerSegment: customer.segment, relationshipTier: customer.relationshipTier, productFamily: product.productFamily || product.type || 'general' });
  const { rule } = await resolveRate(body.customerId, product.code, amount, corridor, channel, eventType);
  const deal = list('deals').find((d) => d.customerId === body.customerId && d.productCode === product.code && d.status === 'approved');
  let ratedAmountOriginal = calculateAmount(rule, amount);
  let ratingSource = 'approved_rule';
  if (deal) { ratedAmountOriginal = Number(deal.proposedPrice); ratingSource = 'approved_deal'; }
  const bundle = activeBundleDiscount(body.customerId, product.code);
  let bundleDiscountPercent = 0;
  if (bundle) {
    bundleDiscountPercent = Number(bundle.bundleDiscountPercent || 0);
    ratedAmountOriginal = +(ratedAmountOriginal * (1 - bundleDiscountPercent / 100)).toFixed(2);
    ratingSource += '_bundle';
  }
  const converted = await convert((rule.currency || sourceCurrency).toUpperCase(), billingCurrency, ratedAmountOriginal).catch(() => ({ convertedAmount: ratedAmountOriginal, rate: 1, provider: 'seeded', asOf: new Date().toISOString() }));
  const version = Number(options.priorVersion || 0) + 1;
  const usage = insert('usage_records', {
    eventId: event.id,
    customerId: body.customerId,
    productCode: product.code,
    amount,
    units: Number(body.units || amount),
    currency: sourceCurrency,
    billedAmountOriginal: ratedAmountOriginal,
    ratedAmountOriginal,
    ratedAmount: Number(converted.convertedAmount || ratedAmountOriginal),
    billingCurrency,
    fxRate: Number(converted.rate || 1),
    fxProvider: converted.provider || 'seeded',
    fxTimestamp: converted.asOf || new Date().toISOString(),
    bundleDiscountPercent,
    ratingSource,
    ratingStage: 'finalized',
    billingStatus: 'unbilled',
    channel,
    eventType,
    corridor,
    version,
    status: 'rated'
  });
  update('usage_events', event.id, { status: 'rated', usageRecordId: usage.id, latestVersion: version });
  insert('rating_runs', {
    eventId: event.id,
    usageRecordId: usage.id,
    customerId: body.customerId,
    productCode: product.code,
    version,
    status: 'processed',
    actor: auth.auth.email,
    notes: options.reason || 'Standard rating pipeline',
    stages: ['ingest', 'enrich', 'resolve-price', 'apply-discounts', 'fx-convert', 'finalize']
  });
  await audit(options.action || 'RATE_USAGE', 'usage_record', usage.id, auth.auth.email, usage, req.requestId);
  await emitEvent(options.eventTypeName || 'charging.usage.rated', { actor: auth.auth.email, usage }, req.requestId);
  return usage;
}

const server = createServer('charging', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('charging', req, res, url)) return;
  if (req.method === 'GET' && url.pathname === '/usage') return json(res, 200, { items: list('usage_records') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/events') return json(res, 200, { items: list('usage_events') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/summary') return json(res, 200, summarize(), { 'X-Request-Id': req.requestId });
  if (req.method === 'POST' && url.pathname === '/ingest') {
    const auth = requireRole(req, ['admin', 'analyst']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    try {
      const usage = await ratePayload(body, auth, req, { action: 'INGEST_AND_RATE_USAGE', eventTypeName: 'charging.usage.ingested' });
      return json(res, 201, usage, { 'X-Request-Id': req.requestId });
    } catch (error) {
      const badEvent = insert('usage_events', { ...body, amount: Number(body.amount || 0), status: 'rejected', sourceSystem: body.sourceSystem || 'manual', rejectionReason: error.message });
      insert('dead_letters', { topic: 'usage_events', payload: body, reason: error.message, status: 'open' });
      await emitEvent('charging.usage.rejected', { actor: auth.auth.email, eventId: badEvent.id, reason: error.message }, req.requestId);
      return json(res, 400, { error: error.message, eventId: badEvent.id }, { 'X-Request-Id': req.requestId });
    }
  }
  if (req.method === 'POST' && url.pathname === '/rate') {
    const auth = requireRole(req, ['admin', 'analyst']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    try {
      const usage = await ratePayload(await parseBody(req), auth, req, { action: 'RATE_USAGE', eventTypeName: 'charging.usage.rated' });
      return json(res, 201, usage, { 'X-Request-Id': req.requestId });
    } catch (error) {
      return json(res, 400, { error: error.message }, { 'X-Request-Id': req.requestId });
    }
  }
  if (req.method === 'POST' && url.pathname === '/rerate-customer') {
    const auth = requireRole(req, ['admin', 'analyst']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const matches = list('usage_records').filter(x => x.customerId === body.customerId && x.billingStatus !== 'billed').slice(-50);
    const rerated = [];
    for (const prior of matches) {
      const evt = getById('usage_events', prior.eventId) || insert('usage_events', { customerId: prior.customerId, productCode: prior.productCode, amount: prior.amount, units: prior.units, currency: prior.currency, billingCurrency: prior.billingCurrency, corridor: prior.corridor, channel: prior.channel, eventType: prior.eventType, status: 'ingested', sourceSystem: 'rerate' });
      rerated.push(await ratePayload(prior, auth, req, { event: evt, priorVersion: prior.version || 1, reason: body.reason || 'Rerating requested', action: 'RERATE_USAGE', eventTypeName: 'charging.usage.rerated' }));
    }
    return json(res, 200, { count: rerated.length, items: rerated }, { 'X-Request-Id': req.requestId });
  }
  return json(res, 404, { error: 'Not found' }, { 'X-Request-Id': req.requestId });
});
listen(server, SERVICES.charging.port, 'charging');

const { createServer, json, parseBody, parseUrl } = require('../../shared/http');
const { list, insert, update, getById } = require('../../shared/db');
const { requireRole } = require('../../shared/auth');
const { SERVICES } = require('../../shared/config');
const { registerOpsRoutes, listen } = require('../../shared/service');
const { audit } = require('../../shared/auditClient');
const { emitEvent } = require('../../shared/eventClient');
const { ensureRequired, ensureUnique, withUid } = require('../../shared/validators');

function toNum(v, d = 0) { const n = Number(v); return Number.isFinite(n) ? n : d; }
function toUpper(v='') { return String(v || '').trim().toUpperCase(); }
function parseList(v) {
  if (Array.isArray(v)) return v.map(x => String(x).trim()).filter(Boolean);
  return String(v || '').split(',').map(x => x.trim()).filter(Boolean);
}
function parseBands(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v.map(normalizeBand).filter(Boolean);
  try {
    const parsed = JSON.parse(v);
    if (Array.isArray(parsed)) return parsed.map(normalizeBand).filter(Boolean);
  } catch {}
  return String(v).split(',').map(part => {
    const [upto, rate] = part.split(':');
    return normalizeBand({ upto, rate });
  }).filter(Boolean);
}
function normalizeBand(b) {
  if (!b) return null;
  const uptoRaw = b.upto ?? b.max ?? b.threshold ?? null;
  return {
    upto: uptoRaw === null || uptoRaw === '' || String(uptoRaw).toLowerCase() === 'inf' ? null : toNum(uptoRaw, 0),
    rate: toNum(b.rate ?? b.value ?? b.price ?? 0, 0),
    flat: toNum(b.flat ?? 0, 0),
    label: String(b.label || '').trim()
  };
}
function normalizeRule(body = {}, actor = null) {
  const activeDays = parseList(body.activeDays || body.daysOfWeek).map(x => x.slice(0,3).toLowerCase());
  const campaignId = body.campaignId || body.campaignCode || '';
  const base = withUid({
    ...body,
    ruleNo: toUpper(body.ruleNo),
    productCode: toUpper(body.productCode),
    segment: toUpper(body.segment),
    relationshipTier: String(body.relationshipTier || '').trim().toLowerCase(),
    channel: String(body.channel || '').trim().toLowerCase(),
    corridor: String(body.corridor || '').trim().toUpperCase(),
    eventType: String(body.eventType || '').trim().toLowerCase(),
    campaignId,
    campaignCode: campaignId,
    ruleType: String(body.ruleType || 'percent').trim().toLowerCase(),
    value: toNum(body.value, 0),
    minVolume: toNum(body.minVolume, 0),
    maxVolume: body.maxVolume === '' || body.maxVolume == null ? null : toNum(body.maxVolume, 0),
    priority: toNum(body.priority, 50),
    currency: String(body.currency || 'USD').trim().toUpperCase(),
    pricingModel: String(body.pricingModel || 'relationship').trim().toLowerCase(),
    region: String(body.region || 'global').trim(),
    activeDays,
    startHour: body.startHour === '' || body.startHour == null ? null : toNum(body.startHour, 0),
    endHour: body.endHour === '' || body.endHour == null ? null : toNum(body.endHour, 23),
    validFrom: body.validFrom || null,
    validTo: body.validTo || null,
    slabBands: parseBands(body.slabBands),
    tierBands: parseBands(body.tierBands),
    eventPrice: body.eventPrice === '' || body.eventPrice == null ? null : toNum(body.eventPrice, 0),
    campaignDiscountPercent: body.campaignDiscountPercent === '' || body.campaignDiscountPercent == null ? null : toNum(body.campaignDiscountPercent, 0),
    status: body.status || 'pending',
    releaseStage: body.releaseStage || 'draft',
    makerId: actor?.id || body.makerId || null,
    approverId: body.approverId || null
  }, 'RUL');
  return base;
}
function activePolicies() {
  return list('policy_rules').filter((p) => p.status !== 'retired');
}
function evaluatePolicies(rule) {
  const violations = [];
  for (const policy of activePolicies()) {
    if (policy.entityType && policy.entityType !== 'pricing_rule') continue;
    if (policy.scopeProductCode && policy.scopeProductCode !== rule.productCode) continue;
    const threshold = toNum(policy.threshold ?? policy.value ?? 0, 0);
    if (policy.kind === 'max_percent_value' && ['percent','slab','tiered'].includes(rule.ruleType) && toNum(rule.value,0) > threshold) violations.push({ policyId: policy.id, name: policy.name, message: `Percent value ${rule.value} exceeds allowed threshold ${threshold}` });
    if (policy.kind === 'max_flat_value' && ['flat','monthly','event'].includes(rule.ruleType) && toNum(rule.value,0) > threshold) violations.push({ policyId: policy.id, name: policy.name, message: `Flat value ${rule.value} exceeds allowed threshold ${threshold}` });
    if (policy.kind === 'min_priority' && toNum(rule.priority,0) < threshold) violations.push({ policyId: policy.id, name: policy.name, message: `Priority ${rule.priority} is below minimum ${threshold}` });
    if (policy.kind === 'max_discount_percent' && toNum(rule.campaignDiscountPercent,0) > threshold) violations.push({ policyId: policy.id, name: policy.name, message: `Campaign discount ${rule.campaignDiscountPercent}% exceeds allowed threshold ${threshold}%` });
  }
  return violations;
}
function createVersionSnapshot(rule, actor) {
  const prior = list('pricing_versions').filter(v => v.ruleId === rule.id).sort((a,b)=>toNum(b.versionNumber,0)-toNum(a.versionNumber,0))[0];
  const versionNumber = toNum(prior?.versionNumber, 0) + 1;
  return insert('pricing_versions', {
    ruleId: rule.id,
    productCode: rule.productCode,
    versionNumber,
    snapshot: rule,
    createdBy: actor,
    releaseStage: rule.releaseStage || 'uat',
    notes: `Version ${versionNumber} captured on approval`
  });
}
function latestVersion(ruleId) {
  return list('pricing_versions').filter(v => v.ruleId === ruleId).sort((a,b)=>toNum(b.versionNumber,0)-toNum(a.versionNumber,0))[0] || null;
}
function promoteRule(rule, actor, targetEnv) {
  const version = latestVersion(rule.id) || createVersionSnapshot(rule, actor);
  const release = insert('releases', {
    entityType: 'pricing_rule', entityId: rule.id, versionId: version.id, productCode: rule.productCode,
    sourceStage: rule.releaseStage || 'uat', targetStage: targetEnv, promotedBy: actor, status: 'promoted'
  });
  update('pricing_rules', rule.id, { releaseStage: targetEnv, promotedAt: new Date().toISOString() });
  return { version, release };
}
function generateRecommendation(body) {
  const productCode = toUpper(body.productCode);
  const candidates = list('pricing_rules').filter(r => r.productCode === productCode && r.status === 'approved');
  if (!candidates.length) return { productCode, recommendation: null, rationale: 'No approved rules found yet.' };
  const avg = candidates.reduce((s,r)=>s+toNum(r.value,0),0) / candidates.length;
  const recommended = Number((avg * 0.98).toFixed(4));
  return { productCode, recommendation: recommended, baselineAverage: Number(avg.toFixed(4)), rationale: `Recommendation anchors around approved average ${avg.toFixed(4)} while remaining slightly more competitive.` };
}
function campaignIsActive(campaign, timestampIso) {
  if (!campaign) return true;
  const ts = timestampIso ? new Date(timestampIso) : new Date();
  const start = campaign.startDate ? new Date(campaign.startDate) : null;
  const end = campaign.endDate ? new Date(campaign.endDate) : null;
  if (start && ts < start) return false;
  if (end && ts > end) return false;
  return campaign.status !== 'inactive';
}
function ruleMatches(rule, customer, body = {}) {
  if (rule.productCode !== toUpper(body.productCode)) return false;
  if (rule.status !== 'approved') return false;
  if (rule.segment && customer.segment && toUpper(rule.segment) !== toUpper(customer.segment)) return false;
  if (rule.relationshipTier && customer.relationshipTier && String(rule.relationshipTier).toLowerCase() !== String(customer.relationshipTier).toLowerCase()) return false;
  const region = String(body.region || body.country || customer.country || '').trim();
  if (rule.region && String(rule.region).toLowerCase() !== 'global' && String(rule.region).toLowerCase() !== String(region).toLowerCase()) return false;
  if (rule.channel && String(rule.channel).toLowerCase() !== String(body.channel || '').toLowerCase()) return false;
  if (rule.corridor && String(rule.corridor).toUpperCase() !== String(body.corridor || '').toUpperCase()) return false;
  if (rule.eventType && String(rule.eventType).toLowerCase() !== String(body.eventType || '').toLowerCase()) return false;
  const measure = toNum(body.amount || body.volume || body.quantity || 0, 0);
  if (toNum(rule.minVolume,0) > measure) return false;
  if (rule.maxVolume != null && measure > toNum(rule.maxVolume, 0)) return false;
  const ts = body.timestamp ? new Date(body.timestamp) : new Date();
  const day = ['sun','mon','tue','wed','thu','fri','sat'][ts.getUTCDay()];
  if (rule.activeDays && rule.activeDays.length && !rule.activeDays.includes(day)) return false;
  const hour = ts.getUTCHours();
  if (rule.startHour != null && hour < toNum(rule.startHour,0)) return false;
  if (rule.endHour != null && hour > toNum(rule.endHour,23)) return false;
  if (rule.validFrom && ts < new Date(rule.validFrom)) return false;
  if (rule.validTo && ts > new Date(rule.validTo)) return false;
  if (rule.campaignId || rule.campaignCode) {
    const campaign = list('pricing_campaigns').find(c => c.id === rule.campaignId || c.code === rule.campaignCode);
    const bodyCampaign = body.campaignId || body.campaignCode || null;
    if (bodyCampaign && ![rule.campaignId, rule.campaignCode].includes(bodyCampaign)) return false;
    if (!campaignIsActive(campaign, body.timestamp)) return false;
  }
  return true;
}
function scoreRule(rule, customer, body = {}) {
  let score = toNum(rule.priority, 0);
  if (rule.segment && toUpper(rule.segment) === toUpper(customer.segment)) score += 25;
  if (rule.relationshipTier && String(rule.relationshipTier).toLowerCase() === String(customer.relationshipTier).toLowerCase()) score += 25;
  if (rule.region && (String(rule.region).toLowerCase() === 'global' || String(rule.region).toLowerCase() === String(body.region || customer.country || '').toLowerCase())) score += 10;
  if (rule.corridor && body.corridor && toUpper(rule.corridor) === toUpper(body.corridor)) score += 20;
  if (rule.channel && body.channel && String(rule.channel).toLowerCase() === String(body.channel).toLowerCase()) score += 15;
  if (rule.eventType && body.eventType && String(rule.eventType).toLowerCase() === String(body.eventType).toLowerCase()) score += 15;
  if ((rule.activeDays || []).length) score += 10;
  if (rule.campaignId || rule.campaignCode) score += 10;
  if (rule.releaseStage === 'prod') score += 5;
  return score;
}
function matchRule(customer, body) {
  const ranked = list('pricing_rules')
    .filter(rule => ruleMatches(rule, customer, body))
    .map(rule => ({ rule, score: scoreRule(rule, customer, body) }))
    .sort((a,b)=>b.score-a.score);
  return ranked[0]?.rule || null;
}
function computeCharge(rule, amount, body = {}) {
  amount = toNum(amount, 0);
  if (!rule) return { computedValue: 0, billingBasis: 'none', breakdown: [] };
  if (rule.ruleType === 'percent') return { computedValue: Number((amount * toNum(rule.value,0) / 100).toFixed(2)), billingBasis: 'percent', breakdown: [{ label: `${rule.value}% of ${amount}`, amount: Number((amount * toNum(rule.value,0) / 100).toFixed(2)) }] };
  if (rule.ruleType === 'flat') return { computedValue: toNum(rule.value,0), billingBasis: 'flat', breakdown: [{ label: 'Flat price', amount: toNum(rule.value,0) }] };
  if (rule.ruleType === 'monthly') return { computedValue: toNum(rule.value,0), billingBasis: 'monthly', breakdown: [{ label: 'Monthly charge', amount: toNum(rule.value,0) }] };
  if (rule.ruleType === 'event') {
    const events = Math.max(1, toNum(body.eventCount || body.events || 1, 1));
    const price = toNum(rule.eventPrice != null ? rule.eventPrice : rule.value, 0);
    return { computedValue: Number((events * price).toFixed(2)), billingBasis: 'event', breakdown: [{ label: `${events} events × ${price}`, amount: Number((events * price).toFixed(2)) }] };
  }
  if (rule.ruleType === 'slab') {
    let remaining = amount; let previous = 0; let total = 0; const breakdown = [];
    for (const band of (rule.slabBands || []).sort((a,b)=>(a.upto ?? 1e18)-(b.upto ?? 1e18))) {
      const upper = band.upto == null ? amount : Math.min(amount, band.upto);
      const qty = Math.max(0, upper - previous);
      if (qty > 0) {
        const part = qty * toNum(band.rate,0) + toNum(band.flat,0);
        total += part;
        breakdown.push({ label: `${previous}-${band.upto ?? '∞'} @ ${band.rate}`, amount: Number(part.toFixed(2)) });
      }
      previous = band.upto == null ? amount : band.upto;
      remaining = Math.max(0, amount - previous);
      if (remaining <= 0) break;
    }
    return { computedValue: Number(total.toFixed(2)), billingBasis: 'slab', breakdown };
  }
  if (rule.ruleType === 'tiered') {
    const band = (rule.tierBands || []).sort((a,b)=>(a.upto ?? 1e18)-(b.upto ?? 1e18)).find(b => b.upto == null || amount <= b.upto) || (rule.tierBands || [])[0];
    const total = amount * toNum((band || {}).rate, 0) + toNum((band || {}).flat, 0);
    return { computedValue: Number(total.toFixed(2)), billingBasis: 'tiered', breakdown: [{ label: `Tier ${band?.label || band?.upto || 'default'} @ ${band?.rate || 0}`, amount: Number(total.toFixed(2)) }] };
  }
  return { computedValue: toNum(rule.value,0), billingBasis: rule.ruleType || 'flat', breakdown: [{ label: 'Default pricing', amount: toNum(rule.value,0) }] };
}

const server = createServer('pricing', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('pricing', req, res, url)) return;
  try {
    if (req.method === 'GET' && url.pathname === '/rules') return json(res, 200, { items: list('pricing_rules') }, { 'X-Request-Id': req.requestId });
    if (req.method === 'GET' && url.pathname === '/policies') return json(res, 200, { items: list('policy_rules') }, { 'X-Request-Id': req.requestId });
    if (req.method === 'GET' && url.pathname === '/versions') return json(res, 200, { items: list('pricing_versions') }, { 'X-Request-Id': req.requestId });
    if (req.method === 'GET' && url.pathname === '/releases') return json(res, 200, { items: list('releases') }, { 'X-Request-Id': req.requestId });
    if (req.method === 'GET' && url.pathname === '/campaigns') return json(res, 200, { items: list('pricing_campaigns') }, { 'X-Request-Id': req.requestId });

    if (req.method === 'POST' && url.pathname === '/policies') {
      const auth = requireRole(req, ['admin']);
      if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
      const body = await parseBody(req);
      const row = insert('policy_rules', { name: body.name, entityType: body.entityType || 'pricing_rule', kind: body.kind, threshold: toNum(body.threshold,0), scopeProductCode: body.scopeProductCode || null, severity: body.severity || 'high', status: 'active', owner: auth.auth.email });
      await audit('CREATE_POLICY_RULE', 'policy_rule', row.id, auth.auth.email, row, req.requestId);
      await emitEvent('policy.rule.created', { actor: auth.auth.email, policy: row }, req.requestId);
      return json(res, 201, row, { 'X-Request-Id': req.requestId });
    }

    if (req.method === 'POST' && url.pathname === '/campaigns') {
      const auth = requireRole(req, ['admin', 'analyst']);
      if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
      const body = await parseBody(req);
      ensureRequired(body, ['code', 'name']);
      ensureUnique('pricing_campaigns', 'code', body.code, v => String(v).trim().toUpperCase());
      const row = insert('pricing_campaigns', withUid({ code: toUpper(body.code), name: body.name, description: body.description || '', discountPercent: toNum(body.discountPercent, 0), startDate: body.startDate || null, endDate: body.endDate || null, scopeProductCode: body.scopeProductCode ? toUpper(body.scopeProductCode) : null, channel: String(body.channel || '').trim().toLowerCase(), status: body.status || 'active', owner: auth.auth.email }, 'CMP'));
      await audit('CREATE_PRICING_CAMPAIGN', 'pricing_campaign', row.id, auth.auth.email, row, req.requestId);
      await emitEvent('pricing.campaign.created', { actor: auth.auth.email, campaign: row }, req.requestId);
      return json(res, 201, row, { 'X-Request-Id': req.requestId });
    }

    if (req.method === 'POST' && url.pathname === '/rules') {
      const auth = requireRole(req, ['admin', 'analyst']);
      if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
      const body = await parseBody(req);
      ensureRequired(body, ['name', 'ruleNo', 'productCode', 'ruleType']);
      ensureUnique('pricing_rules', 'ruleNo', body.ruleNo, v => String(v).trim().toUpperCase());
      const rule = normalizeRule(body, auth.auth);
      const violations = evaluatePolicies(rule);
      const row = insert('pricing_rules', { ...rule, policyStatus: violations.length ? 'violations' : 'clear', policyViolations: violations });
      insert('approval_tasks', { entityType: 'pricing_rule', entityId: row.id, status: 'pending', assignedRole: 'approver', workflowName: 'Pricing Rule Approval v3' });
      await audit('CREATE_PRICING_RULE', 'pricing_rule', row.id, auth.auth.email, row, req.requestId);
      await emitEvent('pricing.rule.created', { actor: auth.auth.email, rule: row }, req.requestId);
      return json(res, 201, row, { 'X-Request-Id': req.requestId });
    }

    if (req.method === 'POST' && url.pathname.startsWith('/rules/') && url.pathname.endsWith('/approve')) {
      const auth = requireRole(req, ['approver', 'admin']);
      if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
      const id = url.pathname.split('/')[2];
      const rule = getById('pricing_rules', id);
      if (!rule) return json(res, 404, { error: 'Rule not found' }, { 'X-Request-Id': req.requestId });
      const violations = evaluatePolicies(rule);
      if (violations.length) return json(res, 409, { error: 'Rule violates active policies', violations }, { 'X-Request-Id': req.requestId });
      const updated = update('pricing_rules', id, { status: 'approved', approverId: auth.auth.id, releaseStage: 'uat', policyStatus: 'clear', policyViolations: [] });
      const task = list('approval_tasks').find((t) => t.entityType === 'pricing_rule' && t.entityId === id && t.status === 'pending');
      if (task) update('approval_tasks', task.id, { status: 'approved' });
      const version = createVersionSnapshot(updated, auth.auth.email);
      await audit('APPROVE_PRICING_RULE', 'pricing_rule', id, auth.auth.email, { updated, version }, req.requestId);
      await emitEvent('pricing.rule.approved', { actor: auth.auth.email, rule: updated, versionId: version.id }, req.requestId);
      return json(res, 200, { ...updated, versionId: version.id }, { 'X-Request-Id': req.requestId });
    }

    if (req.method === 'POST' && url.pathname.startsWith('/rules/') && url.pathname.endsWith('/reject')) {
      const auth = requireRole(req, ['approver', 'admin']);
      if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
      const id = url.pathname.split('/')[2];
      const rule = getById('pricing_rules', id);
      if (!rule) return json(res, 404, { error: 'Rule not found' }, { 'X-Request-Id': req.requestId });
      const updated = update('pricing_rules', id, { status: 'rejected', approverId: auth.auth.id });
      const task = list('approval_tasks').find((t) => t.entityType === 'pricing_rule' && t.entityId === id && t.status === 'pending');
      if (task) update('approval_tasks', task.id, { status: 'rejected' });
      await audit('REJECT_PRICING_RULE', 'pricing_rule', id, auth.auth.email, updated, req.requestId);
      await emitEvent('pricing.rule.rejected', { actor: auth.auth.email, rule: updated }, req.requestId);
      return json(res, 200, updated, { 'X-Request-Id': req.requestId });
    }

    if (req.method === 'POST' && url.pathname.startsWith('/rules/') && url.pathname.endsWith('/promote')) {
      const auth = requireRole(req, ['approver', 'admin']);
      if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
      const id = url.pathname.split('/')[2];
      const rule = getById('pricing_rules', id);
      if (!rule) return json(res, 404, { error: 'Rule not found' }, { 'X-Request-Id': req.requestId });
      if (rule.status !== 'approved') return json(res, 409, { error: 'Only approved rules can be promoted' }, { 'X-Request-Id': req.requestId });
      const body = await parseBody(req);
      const targetEnv = ['uat','prod'].includes(body.targetEnv) ? body.targetEnv : 'uat';
      const promoted = promoteRule(rule, auth.auth.email, targetEnv);
      await audit('PROMOTE_PRICING_RULE', 'pricing_rule', id, auth.auth.email, promoted, req.requestId);
      await emitEvent('pricing.rule.promoted', { actor: auth.auth.email, ruleId: id, targetEnv, versionId: promoted.version.id }, req.requestId);
      return json(res, 200, promoted, { 'X-Request-Id': req.requestId });
    }

    if (req.method === 'POST' && url.pathname === '/recommendations') {
      const auth = requireRole(req, ['admin', 'analyst', 'approver']);
      if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
      const body = await parseBody(req);
      return json(res, 200, generateRecommendation(body), { 'X-Request-Id': req.requestId });
    }

    if (req.method === 'POST' && (url.pathname === '/resolve' || url.pathname === '/quote')) {
      const body = await parseBody(req);
      const customer = getById('customers', body.customerId);
      if (!customer) return json(res, 404, { error: 'Customer not found' }, { 'X-Request-Id': req.requestId });
      const rule = matchRule(customer, body);
      if (!rule) return json(res, 404, { error: 'No approved pricing rule found' }, { 'X-Request-Id': req.requestId });
      const pricing = computeCharge(rule, body.amount || body.volume || 0, body);
      return json(res, 200, { customer, rule, pricing }, { 'X-Request-Id': req.requestId });
    }

    return json(res, 404, { error: 'Not found' }, { 'X-Request-Id': req.requestId });
  } catch (error) {
    return json(res, error.status || 400, { error: error.message || 'Pricing service error' }, { 'X-Request-Id': req.requestId });
  }
});

listen(server, SERVICES.pricing.port, 'pricing');

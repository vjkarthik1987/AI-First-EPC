
const { createServer, json, parseBody, parseUrl } = require('../../shared/http');
const { list, insert, getById, update } = require('../../shared/db');
const { requireRole } = require('../../shared/auth');
const { SERVICES } = require('../../shared/config');
const { registerOpsRoutes, listen } = require('../../shared/service');
const { audit } = require('../../shared/auditClient');
const { emitEvent } = require('../../shared/eventClient');

function parseTiers(raw, fallbackPercent = 20) {
  if (Array.isArray(raw) && raw.length) return raw.map((x) => ({ upTo: Number(x.upTo || 0), percent: Number(x.percent || 0) }));
  return [{ upTo: Number.MAX_SAFE_INTEGER, percent: Number(fallbackPercent || 20) }];
}
function computeTieredShare(amount, tiers) {
  let remaining = Number(amount || 0);
  let total = 0;
  let previousCap = 0;
  for (const tier of tiers) {
    const cap = Number(tier.upTo || 0);
    const pct = Number(tier.percent || 0);
    const tierCapacity = Math.max(cap - previousCap, 0);
    const applied = Math.min(remaining, tierCapacity);
    total += applied * (pct / 100);
    remaining -= applied;
    previousCap = cap;
    if (remaining <= 0) break;
  }
  if (remaining > 0 && tiers.length) {
    total += remaining * (Number(tiers[tiers.length - 1].percent || 0) / 100);
  }
  return +total.toFixed(2);
}
function ensurePartner(partnerId, partnerName, sharePercent) {
  if (partnerId) {
    const existing = getById('partners', partnerId);
    if (existing) return existing;
  }
  const byName = list('partners').find((x) => String(x.name).toLowerCase() === String(partnerName || '').toLowerCase());
  if (byName) return byName;
  return insert('partners', {
    code: `PTNR_${String(partnerName || 'Partner').toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`,
    name: partnerName || 'Partner Alpha',
    status: 'active',
    hierarchyLevel: 'partner',
    parentPartnerId: '',
    defaultSharePercent: Number(sharePercent || 20),
    shareTiers: [{ upTo: Number.MAX_SAFE_INTEGER, percent: Number(sharePercent || 20) }]
  });
}
function makeSettlement(invoice, partner, runId = '') {
  const tiers = parseTiers(partner.shareTiers, partner.defaultSharePercent);
  const settlementAmount = computeTieredShare(invoice.total, tiers);
  return insert('settlements', {
    runId,
    partnerId: partner.id,
    partnerName: partner.name,
    invoiceId: invoice.id,
    customerId: invoice.customerId,
    sharePercent: Number(partner.defaultSharePercent || (tiers[0] || {}).percent || 20),
    grossAmount: invoice.total,
    settlementAmount,
    currency: invoice.currency,
    status: 'generated'
  });
}
function buildStatement(run, partner, settlements) {
  const invoiceCount = settlements.length;
  const grossAmount = settlements.reduce((s, x) => s + Number(x.grossAmount || 0), 0);
  const settlementAmount = settlements.reduce((s, x) => s + Number(x.settlementAmount || 0), 0);
  const variance = +(grossAmount - settlementAmount).toFixed(2);
  return insert('partner_statements', {
    runId: run.id,
    partnerId: partner.id,
    partnerName: partner.name,
    periodStart: run.periodStart,
    periodEnd: run.periodEnd,
    invoiceCount,
    grossAmount: +grossAmount.toFixed(2),
    settlementAmount: +settlementAmount.toFixed(2),
    variance,
    currency: settlements[0] ? settlements[0].currency : 'USD',
    status: 'generated'
  });
}

const server = createServer('settlement', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('settlement', req, res, url)) return;

  if (req.method === 'GET' && url.pathname === '/settlements') {
    return json(res, 200, { items: list('settlements') }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/partners') {
    return json(res, 200, { items: list('partners') }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/partner-accounts') {
    return json(res, 200, { items: list('partner_accounts') }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/runs') {
    return json(res, 200, { items: list('settlement_runs') }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/statements') {
    return json(res, 200, { items: list('partner_statements') }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/reconciliation') {
    const items = list('settlements').map((s) => {
      const invoice = getById('invoices', s.invoiceId);
      return {
        settlementId: s.id,
        runId: s.runId || '',
        partnerName: s.partnerName,
        invoiceId: s.invoiceId,
        invoiceAmount: Number((invoice || {}).total || 0),
        settlementAmount: Number(s.settlementAmount || 0),
        variance: +((Number((invoice || {}).total || 0) - Number(s.settlementAmount || 0)).toFixed(2)),
        currency: s.currency,
        status: s.status
      };
    });
    return json(res, 200, { items }, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/partners') {
    const auth = requireRole(req, ['admin']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const row = insert('partners', {
      code: body.code,
      name: body.name,
      status: body.status || 'active',
      hierarchyLevel: body.hierarchyLevel || 'partner',
      parentPartnerId: body.parentPartnerId || '',
      defaultSharePercent: Number(body.defaultSharePercent || 20),
      shareTiers: body.shareTiers ? JSON.parse(body.shareTiers) : [{ upTo: 1000000, percent: Number(body.defaultSharePercent || 20) }, { upTo: 10000000, percent: 15 }, { upTo: Number.MAX_SAFE_INTEGER, percent: 10 }]
    });
    await audit('CREATE_PARTNER', 'partner', row.id, auth.auth.email, row, req.requestId);
    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/partner-accounts') {
    const auth = requireRole(req, ['admin']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const row = insert('partner_accounts', {
      partnerId: body.partnerId,
      accountName: body.accountName,
      bankName: body.bankName,
      accountNoMasked: body.accountNoMasked,
      payoutCurrency: body.payoutCurrency || 'USD',
      status: body.status || 'active'
    });
    await audit('CREATE_PARTNER_ACCOUNT', 'partner_account', row.id, auth.auth.email, row, req.requestId);
    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/generate') {
    const auth = requireRole(req, ['admin', 'analyst']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const invoice = getById('invoices', body.invoiceId);
    if (!invoice) return json(res, 404, { error: 'Invoice not found' }, { 'X-Request-Id': req.requestId });
    const partner = ensurePartner(body.partnerId, body.partnerName, body.sharePercent);
    const row = makeSettlement(invoice, partner, body.runId || '');
    await audit('GENERATE_SETTLEMENT', 'settlement', row.id, auth.auth.email, row, req.requestId);
    await emitEvent('settlement.generated', { actor: auth.auth.email, settlement: row }, req.requestId);
    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/runs/generate') {
    const auth = requireRole(req, ['admin', 'analyst']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const partner = ensurePartner(body.partnerId, body.partnerName, body.sharePercent);
    const invoices = list('invoices').filter((x) => ['generated', 'partially_paid', 'paid'].includes(x.status));
    const run = insert('settlement_runs', {
      partnerId: partner.id,
      partnerName: partner.name,
      periodStart: body.periodStart || '',
      periodEnd: body.periodEnd || '',
      invoiceIds: invoices.map((x) => x.id),
      status: 'generated'
    });
    const generated = invoices.map((invoice) => makeSettlement(invoice, partner, run.id));
    const statement = buildStatement(run, partner, generated);
    await audit('GENERATE_SETTLEMENT_RUN', 'settlement_run', run.id, auth.auth.email, { run, settlements: generated.length, statementId: statement.id }, req.requestId);
    await emitEvent('settlement.run.generated', { actor: auth.auth.email, runId: run.id, count: generated.length }, req.requestId);
    return json(res, 201, { run, settlements: generated, statement }, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/runs/reconcile') {
    const auth = requireRole(req, ['admin', 'analyst', 'approver']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const run = getById('settlement_runs', body.runId);
    if (!run) return json(res, 404, { error: 'Settlement run not found' }, { 'X-Request-Id': req.requestId });
    const settlements = list('settlements').filter((x) => x.runId === run.id);
    const items = settlements.map((s) => {
      const invoice = getById('invoices', s.invoiceId);
      return {
        settlementId: s.id,
        invoiceId: s.invoiceId,
        invoiceAmount: Number((invoice || {}).total || 0),
        settlementAmount: Number(s.settlementAmount || 0),
        variance: +((Number((invoice || {}).total || 0) - Number(s.settlementAmount || 0)).toFixed(2)),
        currency: s.currency
      };
    });
    const totalVariance = +items.reduce((sum, x) => sum + Number(x.variance || 0), 0).toFixed(2);
    const updated = update('settlement_runs', run.id, { status: 'reconciled', reconciledAt: new Date().toISOString(), totalVariance });
    await audit('RECONCILE_SETTLEMENT_RUN', 'settlement_run', run.id, auth.auth.email, { totalVariance, items: items.length }, req.requestId);
    await emitEvent('settlement.run.reconciled', { actor: auth.auth.email, runId: run.id, totalVariance }, req.requestId);
    return json(res, 200, { run: updated, items, totalVariance }, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/runs/approve') {
    const auth = requireRole(req, ['admin', 'approver']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const run = getById('settlement_runs', body.runId);
    if (!run) return json(res, 404, { error: 'Settlement run not found' }, { 'X-Request-Id': req.requestId });
    const updated = update('settlement_runs', run.id, { status: 'approved', approvedAt: new Date().toISOString(), approvedBy: auth.auth.email });
    await audit('APPROVE_SETTLEMENT_RUN', 'settlement_run', run.id, auth.auth.email, updated, req.requestId);
    return json(res, 200, updated, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/statements/mark-paid') {
    const auth = requireRole(req, ['admin', 'analyst']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const statement = getById('partner_statements', body.statementId);
    if (!statement) return json(res, 404, { error: 'Partner statement not found' }, { 'X-Request-Id': req.requestId });
    const updatedStatement = update('partner_statements', statement.id, { status: 'paid', paidAt: new Date().toISOString() });
    const relatedSettlements = list('settlements').filter((x) => x.runId === statement.runId);
    relatedSettlements.forEach((row) => update('settlements', row.id, { status: 'paid' }));
    const run = getById('settlement_runs', statement.runId);
    if (run) update('settlement_runs', run.id, { status: 'paid', paidAt: new Date().toISOString() });
    await audit('MARK_SETTLEMENT_PAID', 'partner_statement', statement.id, auth.auth.email, updatedStatement, req.requestId);
    return json(res, 200, updatedStatement, { 'X-Request-Id': req.requestId });
  }

  return json(res, 404, { error: 'Not found' }, { 'X-Request-Id': req.requestId });
});
listen(server, SERVICES.settlement.port, 'settlement');

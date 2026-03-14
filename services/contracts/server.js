
const { createServer, json, parseBody, parseUrl } = require('../../shared/http');
const { list, insert, getById } = require('../../shared/db');
const { requireRole } = require('../../shared/auth');
const { SERVICES } = require('../../shared/config');
const { registerOpsRoutes, listen } = require('../../shared/service');
const { withUid, ensureRequired } = require('../../shared/validators');
const { audit } = require('../../shared/auditClient');

function authz(req, res) {
  const auth = requireRole(req, ['admin', 'analyst', 'approver']);
  if (!auth.ok) {
    json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    return null;
  }
  return auth.auth;
}

function hydrate(contract) {
  return {
    ...contract,
    terms: list('contract_terms').filter(x => x.contractId === contract.id),
    commitments: list('contract_commitments').filter(x => x.contractId === contract.id),
    rebates: list('contract_rebates').filter(x => x.contractId === contract.id),
    penalties: list('contract_penalties').filter(x => x.contractId === contract.id),
    overrides: list('contract_price_overrides').filter(x => x.contractId === contract.id)
  };
}

const server = createServer('contracts', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('contracts', req, res, url)) return;
  const auth = authz(req, res); if (!auth) return;

  if (req.method === 'GET' && url.pathname === '/contracts') return json(res, 200, { items: list('contracts').map(hydrate) }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/renewal-watch') {
    const today = new Date();
    const items = list('contracts').map(x => {
      const renewalDate = x.renewalDate ? new Date(x.renewalDate) : null;
      const daysToRenewal = renewalDate ? Math.round((renewalDate - today) / 86400000) : null;
      return { id: x.id, title: x.title, customerId: x.customerId, renewalDate: x.renewalDate, daysToRenewal, risk: daysToRenewal !== null && daysToRenewal <= 60 ? 'high' : daysToRenewal !== null && daysToRenewal <= 120 ? 'medium' : 'low' };
    }).sort((a,b)=>(a.daysToRenewal??99999)-(b.daysToRenewal??99999));
    return json(res, 200, { items }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname.startsWith('/contracts/')) {
    const id = url.pathname.split('/')[2];
    const row = getById('contracts', id);
    if (!row) return json(res, 404, { error: 'Contract not found' }, { 'X-Request-Id': req.requestId });
    return json(res, 200, hydrate(row), { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/contracts') {
    const body = await parseBody(req); ensureRequired(body, ['tenantId','customerId','title']);
    const row = insert('contracts', withUid({ tenantId: body.tenantId, customerId: body.customerId, title: body.title, status: body.status || 'draft', lifecycleState: body.lifecycleState || 'draft', effectiveFrom: body.effectiveFrom || '', effectiveTo: body.effectiveTo || '', renewalDate: body.renewalDate || '', owner: auth.email, clauseSummary: body.clauseSummary || '' }, 'CT'));
    await audit('CREATE_CONTRACT', 'contract', row.id, auth.email, row, req.requestId);
    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }
  const collectionMap = {
    '/terms': ['contract_terms', ['contractId','termType','termValue']],
    '/commitments': ['contract_commitments', ['contractId','customerId','commitmentType','targetValue']],
    '/rebates': ['contract_rebates', ['contractId','customerId','thresholdValue','rebatePercent']],
    '/penalties': ['contract_penalties', ['contractId','customerId','penaltyType','penaltyAmount']],
    '/price-overrides': ['contract_price_overrides', ['contractId','customerId','productCode','overrideValue']]
  };
  if (req.method === 'POST' && collectionMap[url.pathname]) {
    const [collection, reqd] = collectionMap[url.pathname];
    const body = await parseBody(req); ensureRequired(body, reqd);
    const row = insert(collection, withUid({ ...body, status: body.status || 'active' }, 'CTX'));
    await audit('UPSERT_CONTRACT_ARTIFACT', collection, row.id, auth.email, row, req.requestId);
    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }

  return json(res, 404, { error: 'Not found' }, { 'X-Request-Id': req.requestId });
});

listen(server, SERVICES.contracts.port, 'contracts');

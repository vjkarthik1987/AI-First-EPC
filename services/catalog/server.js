const { createServer, json, parseBody, parseUrl } = require('../../shared/http');
const { list, insert, update, getById } = require('../../shared/db');
const { requireRole } = require('../../shared/auth');
const { SERVICES } = require('../../shared/config');
const { registerOpsRoutes, listen } = require('../../shared/service');
const { audit } = require('../../shared/auditClient');
const { emitEvent } = require('../../shared/eventClient');
const { ensureRequired, ensureUnique, withUid } = require('../../shared/validators');

function authz(req, roles) {
  const auth = requireRole(req, roles);
  return auth.ok ? auth.auth : null;
}

function enrichProduct(row = {}) {
  return {
    productFamily: row.productFamily || (getById('product_families', row.familyId || '') || {}).name || 'Enterprise',
    lifecycleState: row.lifecycleState || 'draft',
    billingModel: row.billingModel || 'transactional',
    channelPricingMode: row.channelPricingMode || 'standard',
    defaultVersion: row.defaultVersion || 'v1',
    ...row
  };
}

function rowsFor(collection, productId) {
  return list(collection).filter((x) => x.productId === productId);
}

const server = createServer('catalog', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('catalog', req, res, url)) return;

  if (req.method === 'GET' && url.pathname === '/products') {
    return json(res, 200, { items: list('products').map(enrichProduct) }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/customers') return json(res, 200, { items: list('customers') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/bundles') return json(res, 200, { items: list('bundles') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/tax-rules') return json(res, 200, { items: list('tax_rules') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/lovs') return json(res, 200, { items: list('lovs') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/product-families') return json(res, 200, { items: list('product_families') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/product-groups') return json(res, 200, { items: list('product_groups') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/product-variants') return json(res, 200, { items: list('product_variants') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/product-attributes') return json(res, 200, { items: list('product_attributes') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/product-eligibility') return json(res, 200, { items: list('product_eligibility') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/product-channels') return json(res, 200, { items: list('product_channels') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/product-versions') return json(res, 200, { items: list('product_versions') }, { 'X-Request-Id': req.requestId });

  if (req.method === 'GET' && url.pathname.startsWith('/products/')) {
    const productId = decodeURIComponent(url.pathname.split('/')[2] || '');
    const product = list('products').map(enrichProduct).find((x) => x.id === productId || x.code === productId);
    if (!product) return json(res, 404, { error: 'Product not found' }, { 'X-Request-Id': req.requestId });
    const detail = {
      ...product,
      family: getById('product_families', product.familyId || ''),
      group: getById('product_groups', product.groupId || ''),
      variants: rowsFor('product_variants', product.id),
      attributes: rowsFor('product_attributes', product.id),
      eligibility: rowsFor('product_eligibility', product.id),
      channels: rowsFor('product_channels', product.id),
      versions: rowsFor('product_versions', product.id)
    };
    return json(res, 200, detail, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/products') {
    const auth = authz(req, ['admin']);
    if (!auth) return json(res, 403, { error: 'Forbidden' }, { 'X-Request-Id': req.requestId });
    try {
      const body = await parseBody(req);
      ensureRequired(body, ['code', 'name']);
      ensureUnique('products', 'code', body.code);
      const row = insert('products', enrichProduct(withUid({
        code: String(body.code).trim().toUpperCase(),
        name: body.name,
        type: body.type || 'transactional',
        familyId: body.familyId || '',
        groupId: body.groupId || '',
        productFamily: body.productFamily || '',
        billingModel: body.billingModel || 'usage',
        lifecycleState: body.lifecycleState || 'draft',
        activationDate: body.activationDate || '',
        retirementDate: body.retirementDate || '',
        channelPricingMode: body.channelPricingMode || 'standard',
        defaultVersion: body.defaultVersion || 'v1',
        billingCurrency: body.billingCurrency || 'USD',
        description: body.description || '',
        status: body.status || 'active'
      }, 'PROD')));
      insert('product_versions', withUid({ productId: row.id, version: row.defaultVersion || 'v1', status: 'draft', createdBy: auth.email }, 'PVER'));
      await audit('CREATE_PRODUCT', 'product', row.id, auth.email, row, req.requestId);
      await emitEvent('catalog.product.created', { actor: auth.email, product: row }, req.requestId);
      return json(res, 201, row, { 'X-Request-Id': req.requestId });
    } catch (error) {
      return json(res, error.status || 400, { error: error.message }, { 'X-Request-Id': req.requestId });
    }
  }

  if (req.method === 'POST' && url.pathname === '/product-families') {
    const auth = authz(req, ['admin']);
    if (!auth) return json(res, 403, { error: 'Forbidden' }, { 'X-Request-Id': req.requestId });
    try {
      const body = await parseBody(req);
      ensureRequired(body, ['code', 'name']);
      ensureUnique('product_families', 'code', body.code);
      const row = insert('product_families', withUid({ code: String(body.code).trim().toUpperCase(), name: body.name, description: body.description || '', status: body.status || 'active' }, 'PF'));
      await audit('CREATE_PRODUCT_FAMILY', 'product_family', row.id, auth.email, row, req.requestId);
      await emitEvent('catalog.product_family.created', { actor: auth.email, family: row }, req.requestId);
      return json(res, 201, row, { 'X-Request-Id': req.requestId });
    } catch (error) { return json(res, error.status || 400, { error: error.message }, { 'X-Request-Id': req.requestId }); }
  }

  if (req.method === 'POST' && url.pathname === '/product-groups') {
    const auth = authz(req, ['admin']);
    if (!auth) return json(res, 403, { error: 'Forbidden' }, { 'X-Request-Id': req.requestId });
    try {
      const body = await parseBody(req);
      ensureRequired(body, ['familyId', 'code', 'name']);
      const row = insert('product_groups', withUid({ familyId: body.familyId, code: String(body.code).trim().toUpperCase(), name: body.name, description: body.description || '', status: body.status || 'active' }, 'PG'));
      await audit('CREATE_PRODUCT_GROUP', 'product_group', row.id, auth.email, row, req.requestId);
      await emitEvent('catalog.product_group.created', { actor: auth.email, group: row }, req.requestId);
      return json(res, 201, row, { 'X-Request-Id': req.requestId });
    } catch (error) { return json(res, error.status || 400, { error: error.message }, { 'X-Request-Id': req.requestId }); }
  }

  if (req.method === 'POST' && url.pathname === '/product-variants') {
    const auth = authz(req, ['admin']);
    if (!auth) return json(res, 403, { error: 'Forbidden' }, { 'X-Request-Id': req.requestId });
    try {
      const body = await parseBody(req);
      ensureRequired(body, ['productId', 'code', 'name']);
      const row = insert('product_variants', withUid({ productId: body.productId, code: String(body.code).trim().toUpperCase(), name: body.name, attributes: body.attributes || {}, status: body.status || 'active' }, 'PV'));
      await audit('CREATE_PRODUCT_VARIANT', 'product_variant', row.id, auth.email, row, req.requestId);
      return json(res, 201, row, { 'X-Request-Id': req.requestId });
    } catch (error) { return json(res, error.status || 400, { error: error.message }, { 'X-Request-Id': req.requestId }); }
  }

  if (req.method === 'POST' && url.pathname === '/product-attributes') {
    const auth = authz(req, ['admin']);
    if (!auth) return json(res, 403, { error: 'Forbidden' }, { 'X-Request-Id': req.requestId });
    try {
      const body = await parseBody(req);
      ensureRequired(body, ['productId', 'attributeName', 'valueType']);
      const allowedValues = Array.isArray(body.allowedValues) ? body.allowedValues : String(body.allowedValues || '').split(',').map((x) => x.trim()).filter(Boolean);
      const row = insert('product_attributes', withUid({ productId: body.productId, attributeName: body.attributeName, attributeType: body.attributeType || 'commercial', valueType: body.valueType, allowedValues, required: String(body.required || 'false') === 'true' || body.required === true, status: body.status || 'active' }, 'PA'));
      await audit('CREATE_PRODUCT_ATTRIBUTE', 'product_attribute', row.id, auth.email, row, req.requestId);
      return json(res, 201, row, { 'X-Request-Id': req.requestId });
    } catch (error) { return json(res, error.status || 400, { error: error.message }, { 'X-Request-Id': req.requestId }); }
  }

  if (req.method === 'POST' && url.pathname === '/product-eligibility') {
    const auth = authz(req, ['admin']);
    if (!auth) return json(res, 403, { error: 'Forbidden' }, { 'X-Request-Id': req.requestId });
    try {
      const body = await parseBody(req);
      ensureRequired(body, ['productId', 'ruleType', 'value']);
      const row = insert('product_eligibility', withUid({ productId: body.productId, ruleType: body.ruleType, condition: body.condition || 'equals', value: body.value, status: body.status || 'active' }, 'PE'));
      await audit('CREATE_PRODUCT_ELIGIBILITY', 'product_eligibility', row.id, auth.email, row, req.requestId);
      return json(res, 201, row, { 'X-Request-Id': req.requestId });
    } catch (error) { return json(res, error.status || 400, { error: error.message }, { 'X-Request-Id': req.requestId }); }
  }

  if (req.method === 'POST' && url.pathname === '/product-channels') {
    const auth = authz(req, ['admin']);
    if (!auth) return json(res, 403, { error: 'Forbidden' }, { 'X-Request-Id': req.requestId });
    try {
      const body = await parseBody(req);
      ensureRequired(body, ['productId', 'channel']);
      const row = insert('product_channels', withUid({ productId: body.productId, channel: body.channel, enabled: String(body.enabled || 'true') !== 'false', channelPricingModifier: Number(body.channelPricingModifier || 1), status: body.status || 'active' }, 'PC'));
      await audit('CREATE_PRODUCT_CHANNEL', 'product_channel', row.id, auth.email, row, req.requestId);
      return json(res, 201, row, { 'X-Request-Id': req.requestId });
    } catch (error) { return json(res, error.status || 400, { error: error.message }, { 'X-Request-Id': req.requestId }); }
  }

  if (req.method === 'POST' && url.pathname === '/product-versions') {
    const auth = authz(req, ['admin']);
    if (!auth) return json(res, 403, { error: 'Forbidden' }, { 'X-Request-Id': req.requestId });
    try {
      const body = await parseBody(req);
      ensureRequired(body, ['productId', 'version']);
      const row = insert('product_versions', withUid({ productId: body.productId, version: body.version, status: body.status || 'draft', createdBy: auth.email }, 'PVER'));
      const product = getById('products', body.productId);
      if (product && body.setDefault === 'true') update('products', product.id, { defaultVersion: body.version });
      await audit('CREATE_PRODUCT_VERSION', 'product_version', row.id, auth.email, row, req.requestId);
      return json(res, 201, row, { 'X-Request-Id': req.requestId });
    } catch (error) { return json(res, error.status || 400, { error: error.message }, { 'X-Request-Id': req.requestId }); }
  }

  if (req.method === 'POST' && url.pathname === '/products/lifecycle') {
    const auth = authz(req, ['admin']);
    if (!auth) return json(res, 403, { error: 'Forbidden' }, { 'X-Request-Id': req.requestId });
    try {
      const body = await parseBody(req);
      ensureRequired(body, ['productId', 'lifecycleState']);
      const updated = update('products', body.productId, {
        lifecycleState: body.lifecycleState,
        activationDate: body.lifecycleState === 'active' ? (body.activationDate || new Date().toISOString().slice(0,10)) : body.activationDate || '',
        retirementDate: body.lifecycleState === 'retired' ? (body.retirementDate || new Date().toISOString().slice(0,10)) : body.retirementDate || ''
      });
      if (!updated) return json(res, 404, { error: 'Product not found' }, { 'X-Request-Id': req.requestId });
      await audit('UPDATE_PRODUCT_LIFECYCLE', 'product', updated.id, auth.email, updated, req.requestId);
      return json(res, 200, updated, { 'X-Request-Id': req.requestId });
    } catch (error) { return json(res, error.status || 400, { error: error.message }, { 'X-Request-Id': req.requestId }); }
  }

  if (req.method === 'POST' && url.pathname === '/customers') {
    const auth = requireRole(req, ['admin', 'analyst']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const row = insert('customers', { ...body, status: body.status || 'active', annualValue: Number(body.annualValue || 0), billingCurrency: body.billingCurrency || 'USD' });
    await audit('CREATE_CUSTOMER', 'customer', row.id, auth.auth.email, row, req.requestId);
    await emitEvent('catalog.customer.created', { actor: auth.auth.email, customer: row }, req.requestId);
    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/bundles') {
    const auth = requireRole(req, ['admin']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const row = insert('bundles', {
      tenantId: body.tenantId || 'tnt1',
      code: body.code,
      name: body.name,
      productCodes: Array.isArray(body.productCodes) ? body.productCodes : String(body.productCodes || '').split(',').map(s => s.trim()).filter(Boolean),
      bundleDiscountPercent: Number(body.bundleDiscountPercent || 0),
      pricingMode: body.pricingMode || 'bundle-discount',
      status: body.status || 'active'
    });
    await audit('CREATE_BUNDLE', 'bundle', row.id, auth.auth.email, row, req.requestId);
    await emitEvent('catalog.bundle.created', { actor: auth.auth.email, bundle: row }, req.requestId);
    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/lovs') {
    const auth = requireRole(req, ['admin']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    try {
      const body = await parseBody(req);
      ensureRequired(body, ['domain', 'label', 'value']);
      const domain = String(body.domain).trim().toUpperCase();
      const value = String(body.value).trim().toUpperCase();
      const exists = list('lovs').find((x) => String(x.domain).toUpperCase() === domain && String(x.value).toUpperCase() === value);
      if (exists) { const err = new Error(`LOV value ${value} already exists in ${domain}`); err.status = 409; throw err; }
      const row = insert('lovs', withUid({ domain, label: body.label, value, sequence: Number(body.sequence || 0), status: body.status || 'active' }, 'LOV'));
      await audit('CREATE_LOV', 'lov', row.id, auth.auth.email, row, req.requestId);
      await emitEvent('config.lov.created', { actor: auth.auth.email, lov: row }, req.requestId);
      return json(res, 201, row, { 'X-Request-Id': req.requestId });
    } catch (error) { return json(res, error.status || 400, { error: error.message }, { 'X-Request-Id': req.requestId }); }
  }

  return json(res, 404, { error: 'Not found' }, { 'X-Request-Id': req.requestId });
});

listen(server, SERVICES.catalog.port, 'catalog');

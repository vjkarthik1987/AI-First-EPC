const { createServer, json, parseBody, parseUrl } = require('../../shared/http');
const { list, insert, getById, update } = require('../../shared/db');
const { requireRole } = require('../../shared/auth');
const { SERVICES, APP } = require('../../shared/config');
const { registerOpsRoutes, listen } = require('../../shared/service');
const { audit } = require('../../shared/auditClient');
const { emitEvent } = require('../../shared/eventClient');

function activeAdjustments(customerId, currency) {
  return list('invoice_adjustments').filter(a => a.customerId === customerId && a.status === 'active' && (!currency || a.currency === currency));
}
function findTax(customer) {
  return list('tax_rules').find(t => t.country === customer.country && t.status === 'active') || null;
}
function nextBillNumber(prefix='BR') { return `${prefix}-${Date.now()}`; }
function findCycle(id) { return list('billing_cycles').find(x => x.id === id) || null; }
function buildInvoiceForCustomer(customerId, opts = {}) {
  const customer = getById('customers', customerId);
  if (!customer) throw new Error('Customer not found');
  const invoiceCurrency = (opts.currency || customer.billingCurrency || APP.defaultCurrency).toUpperCase();
  const usage = list('usage_records').filter((u) => u.customerId === customerId && u.status === 'rated' && u.billingStatus !== 'billed' && (u.billingCurrency || invoiceCurrency) === invoiceCurrency && (!opts.periodStart || String(u.createdAt || '') >= opts.periodStart) && (!opts.periodEnd || String(u.createdAt || '') <= opts.periodEnd));
  if (!usage.length) throw new Error('No rated usage found for customer');
  const lineItems = usage.map((u) => ({ description: `${u.productCode} rated usage`, amount: Number(u.ratedAmount || 0), currency: u.billingCurrency || invoiceCurrency, usageRecordId: u.id }));
  const adjustments = activeAdjustments(customerId, invoiceCurrency).map(a => ({ description: a.reason, amount: Number(a.amount || 0), currency: a.currency, adjustmentId: a.id }));
  const allLines = [...lineItems, ...adjustments];
  const subtotal = +allLines.reduce((sum, item) => sum + Number(item.amount || 0), 0).toFixed(2);
  const tax = findTax(customer);
  const taxPercent = opts.taxPercent != null ? Number(opts.taxPercent) : Number(tax?.taxPercent || 0);
  const taxAmount = +(subtotal * (taxPercent / 100)).toFixed(2);
  const adjustmentAmount = +adjustments.reduce((sum, item) => sum + Number(item.amount || 0), 0).toFixed(2);
  const total = +(subtotal + taxAmount).toFixed(2);
  const invoice = insert('invoices', {
    invoiceNumber: nextBillNumber('INV'),
    customerId,
    cycleId: opts.cycleId || null,
    billRunId: opts.billRunId || null,
    billingPeriodStart: opts.periodStart || null,
    billingPeriodEnd: opts.periodEnd || null,
    invoiceType: opts.invoiceType || 'standard',
    templateName: opts.templateName || 'enterprise-standard',
    currency: invoiceCurrency,
    lineItems: allLines,
    subtotal,
    taxPercent,
    taxAmount,
    adjustmentAmount,
    total,
    balanceAmount: total,
    paidAmount: 0,
    status: 'generated'
  });
  for (const u of usage) update('usage_records', u.id, { billingStatus: 'billed', invoiceId: invoice.id });
  return invoice;
}
function allocatePaymentAcrossInvoices(payment) {
  let remaining = Number(payment.amount || 0);
  const invoices = list('invoices').filter(x => ['generated','partial'].includes(x.status) && x.customerId === payment.customerId).sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt)));
  const allocations = [];
  for (const inv of invoices) {
    if (remaining <= 0) break;
    const open = Number(inv.balanceAmount != null ? inv.balanceAmount : inv.total || 0);
    if (open <= 0) continue;
    const amount = +Math.min(open, remaining).toFixed(2);
    allocations.push(insert('payment_allocations', { paymentId: payment.id, invoiceId: inv.id, customerId: payment.customerId, amount, currency: payment.currency }));
    const newPaid = +(Number(inv.paidAmount || 0) + amount).toFixed(2);
    const newBal = +(Number(inv.total || 0) - newPaid).toFixed(2);
    update('invoices', inv.id, { paidAmount: newPaid, balanceAmount: newBal, status: newBal <= 0 ? 'paid' : 'partial' });
    remaining = +(remaining - amount).toFixed(2);
  }
  return allocations;
}

const server = createServer('billing', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('billing', req, res, url)) return;
  if (req.method === 'GET' && url.pathname === '/invoices') return json(res, 200, { items: list('invoices') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/adjustments') return json(res, 200, { items: list('invoice_adjustments') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/cycles') return json(res, 200, { items: list('billing_cycles') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/bill-runs') return json(res, 200, { items: list('bill_runs') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/payments') return json(res, 200, { items: list('payments') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/credit-notes') return json(res, 200, { items: list('credit_notes') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'GET' && url.pathname === '/allocations') return json(res, 200, { items: list('payment_allocations') }, { 'X-Request-Id': req.requestId });
  if (req.method === 'POST' && url.pathname === '/adjustments') {
    const auth = requireRole(req, ['admin', 'analyst']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const adjustment = insert('invoice_adjustments', { customerId: body.customerId, kind: body.kind || 'credit', amount: Number(body.amount || 0), currency: body.currency || APP.defaultCurrency, reason: body.reason || 'Manual adjustment', status: 'active' });
    await audit('CREATE_ADJUSTMENT', 'invoice_adjustment', adjustment.id, auth.auth.email, adjustment, req.requestId);
    await emitEvent('billing.adjustment.created', { actor: auth.auth.email, adjustment }, req.requestId);
    return json(res, 201, adjustment, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/cycles') {
    const auth = requireRole(req, ['admin', 'analyst']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const cycle = insert('billing_cycles', { code: body.code, name: body.name, frequency: body.frequency || 'monthly', periodStart: body.periodStart, periodEnd: body.periodEnd, invoiceDay: Number(body.invoiceDay || 1), status: 'active' });
    await audit('CREATE_BILLING_CYCLE', 'billing_cycle', cycle.id, auth.auth.email, cycle, req.requestId);
    return json(res, 201, cycle, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/generate') {
    const auth = requireRole(req, ['admin', 'analyst']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    try {
      const body = await parseBody(req);
      const invoice = buildInvoiceForCustomer(body.customerId, { taxPercent: body.taxPercent, currency: body.currency, periodStart: body.billingPeriodStart, periodEnd: body.billingPeriodEnd, cycleId: body.cycleId, templateName: body.templateName });
      await audit('GENERATE_INVOICE', 'invoice', invoice.id, auth.auth.email, invoice, req.requestId);
      await emitEvent('billing.invoice.generated', { actor: auth.auth.email, invoice }, req.requestId);
      return json(res, 201, invoice, { 'X-Request-Id': req.requestId });
    } catch (error) {
      return json(res, 400, { error: error.message }, { 'X-Request-Id': req.requestId });
    }
  }
  if (req.method === 'POST' && url.pathname === '/bill-runs/generate') {
    const auth = requireRole(req, ['admin', 'analyst']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const cycle = findCycle(body.cycleId);
    if (!cycle) return json(res, 404, { error: 'Billing cycle not found' }, { 'X-Request-Id': req.requestId });
    const run = insert('bill_runs', { code: nextBillNumber('RUN'), cycleId: cycle.id, periodStart: body.periodStart || cycle.periodStart, periodEnd: body.periodEnd || cycle.periodEnd, consolidated: !!body.consolidated, templateName: body.templateName || 'enterprise-standard', status: 'processing' });
    const customerIds = body.customerId ? [body.customerId] : [...new Set(list('usage_records').filter(u => u.status === 'rated' && u.billingStatus !== 'billed').map(u => u.customerId))];
    const invoices = [];
    for (const customerId of customerIds) {
      try { invoices.push(buildInvoiceForCustomer(customerId, { cycleId: cycle.id, billRunId: run.id, periodStart: run.periodStart, periodEnd: run.periodEnd, templateName: run.templateName, taxPercent: body.taxPercent })); }
      catch (e) {}
    }
    update('bill_runs', run.id, { status: 'completed', invoiceCount: invoices.length, totalAmount: invoices.reduce((s,x)=>s+Number(x.total||0),0) });
    await audit('GENERATE_BILL_RUN', 'bill_run', run.id, auth.auth.email, { run, invoiceCount: invoices.length }, req.requestId);
    await emitEvent('billing.billrun.completed', { actor: auth.auth.email, runId: run.id, invoiceCount: invoices.length }, req.requestId);
    return json(res, 201, { run: getById('bill_runs', run.id), invoices }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/credit-notes') {
    const auth = requireRole(req, ['admin', 'analyst']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const invoice = getById('invoices', body.invoiceId);
    if (!invoice) return json(res, 404, { error: 'Invoice not found' }, { 'X-Request-Id': req.requestId });
    const note = insert('credit_notes', { invoiceId: body.invoiceId, customerId: invoice.customerId, amount: Number(body.amount || 0), currency: body.currency || invoice.currency, reason: body.reason || 'Credit note', status: 'generated' });
    update('invoices', invoice.id, { total: +(Number(invoice.total || 0) - Number(note.amount || 0)).toFixed(2), balanceAmount: +(Number(invoice.balanceAmount != null ? invoice.balanceAmount : invoice.total || 0) - Number(note.amount || 0)).toFixed(2) });
    await emitEvent('billing.creditnote.created', { actor: auth.auth.email, noteId: note.id, invoiceId: invoice.id }, req.requestId);
    return json(res, 201, note, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/payments/allocate') {
    const auth = requireRole(req, ['admin', 'analyst']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    const payment = insert('payments', { customerId: body.customerId, amount: Number(body.amount || 0), currency: body.currency || APP.defaultCurrency, method: body.method || 'bank-transfer', reference: body.reference || nextBillNumber('PAY'), status: 'received' });
    const allocations = allocatePaymentAcrossInvoices(payment);
    await audit('ALLOCATE_PAYMENT', 'payment', payment.id, auth.auth.email, { payment, allocations }, req.requestId);
    await emitEvent('billing.payment.allocated', { actor: auth.auth.email, paymentId: payment.id, allocations: allocations.length }, req.requestId);
    return json(res, 201, { payment, allocations }, { 'X-Request-Id': req.requestId });
  }
  return json(res, 404, { error: 'Not found' }, { 'X-Request-Id': req.requestId });
});
listen(server, SERVICES.billing.port, 'billing');

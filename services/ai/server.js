
const https = require('https');
const { createServer, json, parseBody, parseUrl } = require('../../shared/http');
const { list, insert, getById } = require('../../shared/db');
const { requireRole } = require('../../shared/auth');
const { SERVICES } = require('../../shared/config');
const { registerOpsRoutes, listen } = require('../../shared/service');
const { emitEvent } = require('../../shared/eventClient');

function sum(items, fn) { return items.reduce((s, x) => s + Number(fn(x) || 0), 0); }
function idxBy(arr, key) { return Object.fromEntries(arr.map(x => [x[key], x])); }
function round(v, d = 2) { return Number(Number(v || 0).toFixed(d)); }
function toNum(v) { return Number(v || 0); }
function cap(s='') { return String(s).charAt(0).toUpperCase() + String(s).slice(1); }

function metricsModel() {
  const rules = list('pricing_rules');
  const approvedRules = rules.filter((r) => r.status === 'approved');
  const pendingRules = rules.filter((r) => r.status === 'pending');
  const deals = list('deals');
  const pendingDeals = deals.filter((d) => d.status === 'pending');
  const invoices = list('invoices');
  const settlements = list('settlements');
  const usage = list('usage_records');
  const contracts = list('contracts');
  const disputes = list('disputes');
  const notifications = list('notifications').filter((n) => !n.read);
  const adjustments = list('invoice_adjustments');
  const bundles = list('bundles');
  const fxRates = list('fx_rates');
  const versions = list('pricing_versions');
  const releases = list('releases');
  const customers = list('customers');
  const products = list('products');
  const totalInvoiced = sum(invoices, i => i.total);
  const totalRated = sum(usage, u => u.ratedAmount);
  const leakage = round(totalRated - totalInvoiced);
  const settlementTotal = sum(settlements, s => s.settlementAmount);
  const fxFresh = fxRates[0]?.asOf || 'n/a';
  return { rules, approvedRules, pendingRules, deals, pendingDeals, invoices, settlements, usage, contracts, disputes, notifications, adjustments, bundles, fxRates, versions, releases, customers, products, totalInvoiced, totalRated, leakage, settlementTotal, fxFresh };
}

function buildAnalytics() {
  const m = metricsModel();
  const productsByCode = idxBy(m.products, 'code');
  const customerProfitability = m.customers.map(c => {
    const inv = m.invoices.filter(i => i.customerId === c.id);
    const revenue = sum(inv, i => i.total);
    const rated = sum(m.usage.filter(u => u.customerId === c.id), u => u.ratedAmount);
    const settlements = sum(m.settlements.filter(s => s.customerId === c.id), s => s.settlementAmount);
    const adjustments = sum(m.adjustments.filter(a => (a.customerId || a.invoiceId && inv.some(i=>i.id===a.invoiceId))), a => a.amount);
    const serviceCost = revenue * 0.12 + settlements * 0.25;
    const margin = revenue - serviceCost - adjustments;
    return {
      id: c.id,
      name: c.name,
      segment: c.segment,
      tier: c.relationshipTier,
      revenue: round(revenue),
      rated: round(rated),
      settlements: round(settlements),
      margin: round(margin),
      marginPct: revenue ? round((margin / revenue) * 100, 1) : 0,
      leakage: round(rated - revenue)
    };
  }).sort((a,b)=>b.margin-a.margin);

  const productProfitabilityMap = {};
  for (const u of m.usage) {
    const p = productProfitabilityMap[u.productCode] || { code: u.productCode, product: productsByCode[u.productCode]?.name || u.productCode, rated: 0, revenue: 0, volume: 0, serviceCost: 0, margin: 0 };
    p.rated += Number(u.ratedAmount || 0);
    p.volume += Number(u.quantity || 1);
    p.serviceCost += Number(u.ratedAmount || 0) * 0.15;
    productProfitabilityMap[u.productCode] = p;
  }
  for (const inv of m.invoices) {
    const usages = m.usage.filter(u => u.customerId === inv.customerId);
    const groupedCodes = [...new Set(usages.map(u => u.productCode))];
    const share = groupedCodes.length ? Number(inv.total || 0) / groupedCodes.length : 0;
    for (const code of groupedCodes) {
      const p = productProfitabilityMap[code] || { code, product: productsByCode[code]?.name || code, rated: 0, revenue: 0, volume: 0, serviceCost: 0, margin: 0 };
      p.revenue += share;
      productProfitabilityMap[code] = p;
    }
  }
  const productProfitability = Object.values(productProfitabilityMap).map(p => ({
    ...p,
    revenue: round(p.revenue),
    rated: round(p.rated),
    serviceCost: round(p.serviceCost),
    margin: round(p.revenue - p.serviceCost),
    marginPct: p.revenue ? round(((p.revenue - p.serviceCost) / p.revenue) * 100, 1) : 0
  })).sort((a,b)=>b.margin-a.margin);

  const relationshipProfitability = Object.values(
    m.customers.reduce((acc, c) => {
      const key = `${c.segment}_${c.relationshipTier}`;
      acc[key] ||= { relationshipKey: key, segment: c.segment, tier: c.relationshipTier, customers: 0, revenue: 0, margin: 0, leakage: 0 };
      const cp = customerProfitability.find(x => x.id === c.id);
      acc[key].customers += 1;
      acc[key].revenue += cp?.revenue || 0;
      acc[key].margin += cp?.margin || 0;
      acc[key].leakage += cp?.leakage || 0;
      return acc;
    }, {})
  ).map(x => ({...x, revenue:round(x.revenue), margin:round(x.margin), leakage:round(x.leakage), marginPct:x.revenue?round((x.margin/x.revenue)*100,1):0}))
   .sort((a,b)=>b.revenue-a.revenue);

  const monthlyBase = m.invoices.length ? m.totalInvoiced / 6 : 0;
  const forecast = Array.from({length: 6}).map((_, i) => {
    const seasonality = [1.02, 1.01, 1.03, 1.05, 1.04, 1.06][i];
    const approvalDrag = 1 - Math.min((m.pendingRules.length + m.pendingDeals.length) * 0.01, 0.08);
    const fxTailwind = m.fxRates.length ? 1.01 : 0.99;
    const projectedRevenue = round(monthlyBase * seasonality * approvalDrag * fxTailwind);
    const projectedMargin = round(projectedRevenue * 0.68);
    return { monthOffset: i + 1, projectedRevenue, projectedMargin, projectedMarginPct: 68, confidence: i < 3 ? 'high' : 'medium' };
  });

  const topCustomer = customerProfitability[0];
  const weakestProduct = productProfitability.slice().sort((a,b)=>a.margin-b.margin)[0];
  const highestLeakage = customerProfitability.slice().sort((a,b)=>b.leakage-a.leakage)[0];
  return {
    summary: {
      totalRevenue: round(m.totalInvoiced),
      totalRated: round(m.totalRated),
      currentLeakage: round(m.leakage),
      avgMarginPct: customerProfitability.length ? round(customerProfitability.reduce((s,x)=>s+x.marginPct,0)/customerProfitability.length, 1) : 0,
      forecastRevenueNextQuarter: round(forecast.slice(0,3).reduce((s,x)=>s+x.projectedRevenue,0))
    },
    customerProfitability,
    productProfitability,
    relationshipProfitability,
    forecast,
    recommendations: [
      topCustomer ? `${topCustomer.name} is the strongest margin contributor at ${topCustomer.marginPct}% margin.` : 'No customer profitability available.',
      weakestProduct ? `${weakestProduct.product} is the weakest product by margin and should be re-priced or re-bundled.` : 'No product margin weakness detected.',
      highestLeakage && highestLeakage.leakage > 0 ? `${highestLeakage.name} shows the highest rated-vs-invoiced leakage at ${highestLeakage.leakage}.` : 'Leakage is currently under control.',
      m.pendingRules.length || m.pendingDeals.length ? `Clear ${m.pendingRules.length + m.pendingDeals.length} pending governance items to improve forecast confidence.` : 'Governance queue is clear, supporting stronger forecast confidence.'
    ]
  };
}

function insightCards() {
  const m = metricsModel();
  const analytics = buildAnalytics();
  const topRule = m.approvedRules.slice().sort((a,b)=>Number(b.priority||0)-Number(a.priority||0))[0];
  const reviewContract = m.contracts.find(c => c.status !== 'active');
  return {
    cards: [
      { title: 'Leakage Watch', value: String(m.leakage), tone: m.leakage > 0 ? 'warn' : 'good', detail: 'Rated revenue minus invoiced revenue.' },
      { title: 'Pending Approvals', value: String(m.pendingRules.length + m.pendingDeals.length), tone: (m.pendingRules.length + m.pendingDeals.length) > 0 ? 'warn' : 'good', detail: 'Rules and deals waiting in workflow.' },
      { title: 'Quarter Forecast', value: String(analytics.summary.forecastRevenueNextQuarter), tone: 'good', detail: 'Projected next-quarter revenue.' },
      { title: 'FX Freshness', value: String(m.fxFresh).slice(0,19), tone: 'good', detail: 'Latest observed FX snapshot.' }
    ],
    recommendations: [
      topRule ? `Highest-priority approved rule is ${topRule.name} for ${topRule.productCode}.` : 'No approved rules found yet.',
      analytics.recommendations[0],
      analytics.recommendations[1],
      reviewContract ? `Review contract ${reviewContract.title} before renewal.` : 'All current contracts are active.'
    ]
  };
}

function findEntity(type, id) {
  const map = { customer: 'customers', product: 'products', deal: 'deals', rule: 'pricing_rules', contract: 'contracts', dispute: 'disputes' };
  const table = map[type];
  if (!table) return null;
  const items = list(table);
  return items.find(x => String(x.id) === String(id) || String(x.code) === String(id) || String(x.ruleNo) === String(id));
}

function detectAnomalies() {
  const m = metricsModel();
  const analytics = buildAnalytics();
  const anomalies = [];
  for (const c of analytics.customerProfitability) {
    if (c.leakage > 5000) anomalies.push({
      id: `cust_leak_${c.id}`,
      severity: c.leakage > 20000 ? 'high' : 'medium',
      type: 'revenue_leakage',
      entityType: 'customer',
      entityId: c.id,
      title: `${c.name} leakage spike`,
      message: `${c.name} shows rated vs invoiced leakage of ${c.leakage}.`,
      recommendation: 'Review usage rating, invoice generation, and exception pricing before next billing cycle.'
    });
  }
  for (const p of analytics.productProfitability) {
    if (p.marginPct < 35) anomalies.push({
      id: `prod_margin_${p.code}`,
      severity: p.marginPct < 15 ? 'high' : 'medium',
      type: 'margin_deterioration',
      entityType: 'product',
      entityId: p.code,
      title: `${p.product} weak margin`,
      message: `${p.product} margin is only ${p.marginPct}%.`,
      recommendation: 'Review rule mix, bundle discounts, and service cost assumptions.'
    });
  }
  for (const rule of m.rules) {
    const peers = m.rules.filter(x => x.productCode === rule.productCode && x.ruleType === rule.ruleType && x.id !== rule.id);
    const peerAvg = peers.length ? peers.reduce((s,x)=>s+toNum(x.value),0)/peers.length : toNum(rule.value);
    const delta = peerAvg ? Math.abs(toNum(rule.value) - peerAvg) / peerAvg : 0;
    if (delta > 0.4) anomalies.push({
      id: `rule_outlier_${rule.id}`,
      severity: delta > 0.8 ? 'high' : 'medium',
      type: 'pricing_outlier',
      entityType: 'rule',
      entityId: rule.id,
      title: `${rule.name} value outlier`,
      message: `Rule value ${rule.value} deviates materially from comparable ${rule.productCode} rules.`,
      recommendation: 'Run overlap analysis and validate segment-tier rationale before promotion.'
    });
  }
  for (const deal of m.deals) {
    const rules = m.approvedRules.filter(r => r.productCode === deal.productCode);
    const floor = rules.length ? Math.min(...rules.map(r => toNum(r.value))) : toNum(deal.proposedPrice);
    if (toNum(deal.proposedPrice) < floor * 0.85) anomalies.push({
      id: `deal_discount_${deal.id}`,
      severity: 'high',
      type: 'deal_discount_risk',
      entityType: 'deal',
      entityId: deal.id,
      title: `${deal.id} discount stretch`,
      message: `Proposed price ${deal.proposedPrice} sits far below approved rule floors for ${deal.productCode}.`,
      recommendation: 'Route to negotiation intelligence and seek volume or tenure trade-offs.'
    });
  }
  return anomalies.sort((a,b)=>({high:3,medium:2,low:1}[b.severity]-{high:3,medium:2,low:1}[a.severity])).slice(0, 12);
}

function copilotSummary() {
  const m = metricsModel();
  const a = buildAnalytics();
  const anomalies = detectAnomalies();
  const highestLeak = a.customerProfitability.slice().sort((x,y)=>y.leakage-x.leakage)[0];
  const weakestProduct = a.productProfitability.slice().sort((x,y)=>x.margin-y.margin)[0];
  return {
    summary: `Revenue is ${a.summary.totalRevenue}, leakage is ${a.summary.currentLeakage}, and there are ${m.pendingRules.length + m.pendingDeals.length} pending governance items.`,
    riskLevel: anomalies.some(x=>x.severity==='high') ? 'high' : ((m.pendingRules.length + m.pendingDeals.length) > 2 ? 'medium' : 'low'),
    priorities: [
      highestLeak ? `Resolve leakage for ${highestLeak.name}.` : 'Leakage is under control.',
      weakestProduct ? `Re-price or rebundle ${weakestProduct.product}.` : 'No weak product detected.',
      `${m.pendingRules.length + m.pendingDeals.length} pending items are affecting forecast confidence.`,
      `${m.disputes.filter(x=>x.status!=='resolved').length} open disputes need follow-up.`
    ],
    nextBestActions: [
      'Clear the highest-value pending approval first.',
      'Investigate the top leakage customer and top weak-margin product.',
      'Run release-risk scoring before promoting any approved rule to PROD.',
      'Use deal negotiation intelligence for below-floor deal requests.'
    ]
  };
}

function draftRule(body = {}) {
  const text = String(body.prompt || '').trim();
  const products = list('products');
  const customers = list('customers');
  const matchProduct = products.find(p => text.toLowerCase().includes(String(p.code).toLowerCase()) || text.toLowerCase().includes(String(p.name).toLowerCase()));
  const segmentMatch = /corporate|retail|sme|bank/i.exec(text);
  const tierMatch = /gold|silver|platinum|bronze/i.exec(text);
  const valueMatch = /([0-9]+(?:\\.[0-9]+)?)\s*%/.exec(text) || /([0-9]+(?:\\.[0-9]+)?)/.exec(text);
  const volumeMatch = /(above|over|greater than)\s*([0-9]+(?:\\.[0-9]+)?)/i.exec(text);
  const kind = /flat|monthly/i.test(text) ? (/monthly/i.test(text) ? 'monthly' : 'flat') : 'percent';
  const value = valueMatch ? round(Number(valueMatch[1]) / (/%/.test(valueMatch[0]) ? 100 : 1), 4) : 0.30;
  const rules = list('pricing_rules');
  const overlaps = rules.filter(r => (!matchProduct || r.productCode === matchProduct.code) && (!segmentMatch || String(r.segment).toLowerCase() === segmentMatch[0].toLowerCase()) && (!tierMatch || String(r.relationshipTier).toLowerCase() === tierMatch[0].toLowerCase())).slice(0, 5);
  const policyRisk = value > 0.6 ? 'high' : value > 0.4 ? 'medium' : 'low';
  return {
    draft: {
      name: body.name || `${matchProduct?.code || 'GEN'} AI Draft Rule`,
      ruleNo: body.ruleNo || `AID-${Date.now().toString().slice(-6)}`,
      productCode: matchProduct?.code || products[0]?.code || 'FX_PAY',
      segment: segmentMatch ? segmentMatch[0].toUpperCase() : 'CORPORATE',
      relationshipTier: tierMatch ? tierMatch[0].toLowerCase() : 'gold',
      ruleType: kind,
      value,
      minVolume: volumeMatch ? Number(volumeMatch[2]) : 0,
      priority: 55
    },
    explanation: text ? `Drafted a ${kind} rule from natural language and mapped it to ${matchProduct?.code || 'the default product'} with ${segmentMatch?.[0] || 'CORPORATE'} / ${tierMatch?.[0] || 'gold'} targeting.` : 'Generated a default rule draft.',
    confidence: text ? 'medium' : 'low',
    policyRisk,
    overlaps: overlaps.map(r => ({ id: r.id, ruleNo: r.ruleNo, name: r.name, value: r.value, status: r.status }))
  };
}

function dealAnalysis(body = {}) {
  const deal = body.dealId ? getById('deals', body.dealId) : body;
  if (!deal) return { error: 'Deal not found' };
  const m = metricsModel();
  const productRules = m.approvedRules.filter(r => r.productCode === deal.productCode);
  const customer = m.customers.find(c => c.id === deal.customerId);
  const avgRule = productRules.length ? productRules.reduce((s,r)=>s+toNum(r.value),0)/productRules.length : toNum(deal.proposedPrice);
  const floorRule = productRules.length ? Math.min(...productRules.map(r=>toNum(r.value))) : toNum(deal.proposedPrice);
  const deltaPct = avgRule ? round(((toNum(deal.proposedPrice) - avgRule) / avgRule) * 100, 1) : 0;
  const projectedRevenue = round(toNum(deal.expectedVolume) * toNum(deal.proposedPrice));
  const projectedMarginPct = round(Math.max(8, 72 - Math.max(0, (floorRule - toNum(deal.proposedPrice)) * 100)), 1);
  return {
    dealId: deal.id,
    customer: customer?.name || deal.customerId,
    productCode: deal.productCode,
    pricePosition: deltaPct < -10 ? 'below-market' : deltaPct > 10 ? 'above-market' : 'in-line',
    approvalLikelihood: deltaPct < -20 ? 'low' : deltaPct < -10 ? 'medium' : 'high',
    projectedRevenue,
    projectedMarginPct,
    narrative: `This deal sits ${Math.abs(deltaPct)}% ${deltaPct < 0 ? 'below' : 'above'} the comparable approved-rule average for ${deal.productCode}.`,
    recommendedCounter: deltaPct < -10 ? `Counter near ${round(Math.max(floorRule, avgRule * 0.95), 4)} or ask for stronger volume/tenure commitment.` : 'Current proposal is commercially reasonable.',
    fallbackOptions: [
      `Volume-linked offer around ${round(Math.max(floorRule, avgRule * 0.97), 4)} with minimum commitment.`,
      `Shorter-term pilot at ${round(Math.max(floorRule, avgRule * 0.99), 4)} before full rollout.`,
      'Preserve price but offer operational credits or bundled services.'
    ]
  };
}

function contractReview(body = {}) {
  const contract = body.contractId ? getById('contracts', body.contractId) : body;
  if (!contract) return { error: 'Contract not found' };
  const text = `${contract.title || ''} ${contract.clauseSummary || ''}`.toLowerCase();
  const obligations = [];
  if (/rebate|discount|pricing/.test(text)) obligations.push('Commercial pricing dependency detected');
  if (/penalty|sla/.test(text)) obligations.push('Potential SLA or penalty exposure');
  if (/exclusive|renewal/.test(text)) obligations.push('Renewal or exclusivity wording detected');
  const renewalRisk = /renewal|review/.test(text) || contract.status !== 'active' ? 'medium' : 'low';
  return {
    contractId: contract.id,
    summary: contract.clauseSummary || 'No clause summary captured.',
    obligations,
    renewalRisk,
    pricingDependency: /pricing|rate|charge|fee/.test(text) ? 'present' : 'not_explicit',
    recommendation: renewalRisk === 'medium' ? 'Review renewal timing, linked pricing rules, and any penalty or rebate clauses.' : 'Contract is operationally stable.'
  };
}

function disputeDiagnosis(body = {}) {
  const dispute = body.disputeId ? getById('disputes', body.disputeId) : body;
  if (!dispute) return { error: 'Dispute not found' };
  const reason = String(dispute.reason || '').toLowerCase();
  let category = 'billing_general';
  if (/tax|gst|vat/.test(reason)) category = 'tax_mismatch';
  else if (/fx|currency|conversion/.test(reason)) category = 'fx_conversion';
  else if (/usage|duplicate|volume/.test(reason)) category = 'usage_rating';
  else if (/price|rule|discount|deal/.test(reason)) category = 'pricing_override';
  const rootCause = {
    tax_mismatch: 'Invoice tax setup may not match customer-country rule.',
    fx_conversion: 'FX snapshot or billing-currency conversion may have shifted.',
    usage_rating: 'Usage aggregation or rating may not align with expected billable volume.',
    pricing_override: 'An override deal or rule may not have been applied as expected.',
    billing_general: 'General invoice computation or adjustment mismatch.'
  }[category];
  return {
    disputeId: dispute.id,
    category,
    confidence: category === 'billing_general' ? 'medium' : 'high',
    likelyRootCause: rootCause,
    owner: /tax/.test(category) ? 'billing-ops' : /fx/.test(category) ? 'treasury-ops' : 'pricing-ops',
    nextActions: [
      'Compare invoice lines against usage, rules, and adjustments.',
      'Validate whether the approved deal or contract terms were applied.',
      'Prepare a customer-facing explanation before final resolution.'
    ],
    customerDraft: `We are reviewing the ${category.replace(/_/g, ' ')} concern and validating invoice computation, approved commercial terms, and supporting records.`
  };
}

function forecastExplanation() {
  const m = metricsModel();
  const a = buildAnalytics();
  const forecast = a.forecast;
  const first = forecast[0];
  const last = forecast[forecast.length - 1];
  return {
    narrative: `Next-quarter revenue is projected at ${a.summary.forecastRevenueNextQuarter}. Pending approvals, FX tailwinds, and current margin shape are the main forecast drivers.`,
    drivers: [
      `${m.pendingRules.length + m.pendingDeals.length} pending items are creating approval drag.`,
      `Current leakage stands at ${a.summary.currentLeakage}.`,
      `Average margin is ${a.summary.avgMarginPct}%.`,
      `FX freshness is ${String(m.fxFresh).slice(0,19)}.`
    ],
    upsideScenario: `If the highest-value pending items are cleared and top leakage is contained, month ${first.monthOffset} revenue can improve by 3% to 5%.`,
    downsideScenario: `If margin erosion continues in weak products, month ${last.monthOffset} margin can compress despite topline stability.`,
    actions: [
      'Approve commercially safe items faster.',
      'Re-price the weakest product.',
      'Investigate top leakage customer before next invoice run.'
    ]
  };
}

function releaseRisk(body = {}) {
  const rule = body.ruleId ? findEntity('rule', body.ruleId) : body;
  if (!rule) return { error: 'Rule not found' };
  const m = metricsModel();
  const overlaps = m.rules.filter(r => r.id !== rule.id && r.productCode === rule.productCode && String(r.segment || '') === String(rule.segment || '') && String(r.relationshipTier || '') === String(rule.relationshipTier || ''));
  const impactCustomers = m.customers.filter(c => String(c.segment||'') === String(rule.segment||'') && String(c.relationshipTier||'') === String(rule.relationshipTier||'')).slice(0, 8);
  let score = 20;
  if (rule.policyStatus === 'violations') score += 35;
  if (overlaps.length > 2) score += 20;
  if (impactCustomers.length > 3) score += 15;
  if (toNum(rule.value) > 0.6) score += 15;
  const riskLevel = score >= 70 ? 'high' : score >= 40 ? 'medium' : 'low';
  return {
    ruleId: rule.id,
    riskScore: score,
    riskLevel,
    overlapCount: overlaps.length,
    impactedCustomers: impactCustomers.map(c => ({ id: c.id, name: c.name })),
    explanation: `Promotion risk is ${riskLevel} because the rule touches ${impactCustomers.length} customers and has ${overlaps.length} comparable overlaps.`,
    rolloutAdvice: riskLevel === 'high' ? 'Promote to UAT first and validate impacted segments before PROD.' : 'Promotion path is manageable with standard checks.',
    rollbackNotes: 'Retain the previous version snapshot and monitor invoice deltas after release.'
  };
}

function watchlist() {
  const anomalies = detectAnomalies();
  const openDisputes = list('disputes').filter(x => x.status !== 'resolved').length;
  const pending = list('pricing_rules').filter(x => x.status === 'pending').length + list('deals').filter(x => x.status === 'pending').length;
  return {
    sections: [
      { title: 'Revenue leakage', items: anomalies.filter(x => x.type === 'revenue_leakage').slice(0, 3) },
      { title: 'Pricing and margin', items: anomalies.filter(x => /pricing|margin/.test(x.type)).slice(0, 4) },
      { title: 'Governance blockers', items: [{ title: 'Pending approvals', message: `${pending} items are waiting in workflow.`, severity: pending > 2 ? 'high' : 'medium' }] },
      { title: 'Disputes', items: [{ title: 'Open disputes', message: `${openDisputes} disputes remain unresolved.`, severity: openDisputes > 1 ? 'medium' : 'low' }] }
    ]
  };
}

function rootCause(body = {}) {
  const prompt = String(body.prompt || '').toLowerCase();
  const a = buildAnalytics();
  const m = metricsModel();
  const topLeak = a.customerProfitability.slice().sort((x,y)=>y.leakage-x.leakage)[0];
  const weakProd = a.productProfitability.slice().sort((x,y)=>x.margin-y.margin)[0];
  if (prompt.includes('invoice') || prompt.includes('billing')) {
    return {
      issue: 'invoice_total_variance',
      diagnosis: `Invoice totals are most likely being influenced by leakage (${a.summary.currentLeakage}), open disputes (${m.disputes.length}), and invoice adjustments (${m.adjustments.length}).`,
      causes: ['Usage-to-invoice mismatch', 'Pricing override not applied', 'Adjustment or tax effect'],
      fixFirst: topLeak ? `Validate billed amounts for ${topLeak.name}.` : 'Validate latest invoice line items.'
    };
  }
  if (prompt.includes('margin')) {
    return {
      issue: 'margin_deterioration',
      diagnosis: `${weakProd?.product || 'A product'} is the weakest current product by margin at ${weakProd?.marginPct || 0}%.`,
      causes: ['Excessive bundle discounting', 'Weak pricing floor', 'High service-cost assumptions'],
      fixFirst: weakProd ? `Review pricing for ${weakProd.product}.` : 'Review weakest product family.'
    };
  }
  return {
    issue: 'commercial_variance',
    diagnosis: `The strongest current root causes are leakage ${a.summary.currentLeakage}, ${m.pendingRules.length + m.pendingDeals.length} governance bottlenecks, and ${m.disputes.length} disputes.`,
    causes: ['Leakage', 'Governance lag', 'Commercial disputes'],
    fixFirst: 'Start with the highest-severity anomaly on the watchlist.'
  };
}

function fallbackRespond(prompt) {
  const p = (prompt || '').toLowerCase();
  const m = metricsModel();
  const a = buildAnalytics();
  const bestRule = m.approvedRules.slice().sort((a, b) => Number(a.value || 0) - Number(b.value || 0))[0];
  const highestDeal = m.deals.slice().sort((a, b) => Number(b.expectedVolume || 0) - Number(a.expectedVolume || 0))[0];
  if (p.includes('copilot') || p.includes('priority')) return `${copilotSummary().summary} Top priority: ${copilotSummary().priorities[0]}`;
  if (p.includes('forecast')) return `Projected next-quarter revenue is ${a.summary.forecastRevenueNextQuarter.toFixed(2)} with average margin ${a.summary.avgMarginPct.toFixed(1)}%.`;
  if (p.includes('customer profitability')) return `${a.customerProfitability[0]?.name || 'N/A'} is the strongest customer by margin at ${a.customerProfitability[0]?.marginPct || 0}% while highest leakage sits with ${a.customerProfitability.slice().sort((x,y)=>y.leakage-x.leakage)[0]?.name || 'N/A'}.`;
  if (p.includes('product profitability')) return `${a.productProfitability[0]?.product || 'N/A'} is the strongest product by margin, while ${a.productProfitability.slice().sort((x,y)=>x.margin-y.margin)[0]?.product || 'N/A'} needs attention.`;
  if (p.includes('best') && p.includes('pricing')) return `Best currently approved rule is ${bestRule?.name || 'N/A'} for ${bestRule?.productCode || 'N/A'} at ${bestRule?.value || 'N/A'} ${bestRule?.ruleType || ''}.`;
  if (p.includes('pending') && p.includes('deal')) return `There are ${m.pendingDeals.length} pending deals. Largest pipeline deal is ${highestDeal ? `${highestDeal.productCode} for volume ${highestDeal.expectedVolume}` : 'not available'}.`;
  if (p.includes('leakage') || p.includes('risk')) return `Rated usage is ${m.totalRated.toFixed(2)}, invoiced revenue is ${m.totalInvoiced.toFixed(2)}, so current watchlist leakage is ${m.leakage.toFixed(2)}. Risks include ${m.pendingRules.length} pending pricing rules, ${m.pendingDeals.length} pending deals, and ${m.notifications.length} unread alerts.`;
  if (p.includes('settlement') || p.includes('partner')) return `Partner settlement generated so far totals ${m.settlementTotal.toFixed(2)} across ${m.settlements.length} settlement records.`;
  if (p.includes('invoice') || p.includes('billing')) return `The platform has generated ${m.invoices.length} invoices totaling ${m.totalInvoiced.toFixed(2)}. There are ${m.disputes.length} active disputes and ${m.adjustments.length} invoice adjustments.`;
  if (p.includes('contract')) return `There are ${m.contracts.length} contracts in the workspace. ${m.contracts.filter(c => c.status !== 'active').length} need attention.`;
  if (p.includes('fx')) return `FX adapters are active with ${m.fxRates.length} base currency sets and latest snapshot at ${m.fxFresh}. Bundle count is ${m.bundles.length}.`;
  if (p.includes('release') || p.includes('promot')) return `There are ${m.versions.length} pricing versions and ${m.releases.length} promotions recorded across release stages.`;
  return `Summary: ${m.approvedRules.length} approved rules, ${m.pendingRules.length} pending rules, ${m.pendingDeals.length} pending deals, forecast next quarter ${a.summary.forecastRevenueNextQuarter.toFixed(2)}, average margin ${a.summary.avgMarginPct.toFixed(1)}%, settlements ${m.settlementTotal.toFixed(2)}, releases ${m.releases.length}.`;
}

function callOpenAI(prompt) {
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.AI_MODEL || 'gpt-4o-mini';
  if (!apiKey) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({
      model,
      messages: [
        { role: 'system', content: 'You are the revenue copilot for an AI-first enterprise pricing, billing, FX, workflow, profitability and forecasting platform. Answer crisply and operationally.' },
        { role: 'user', content: prompt }
      ],
      temperature: 0.2
    });
    const req = https.request({
      hostname: 'api.openai.com', path: '/v1/chat/completions', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), Authorization: `Bearer ${apiKey}` }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data || '{}');
          const content = parsed.choices?.[0]?.message?.content;
          if (!content) return reject(new Error(parsed.error?.message || 'No AI response received'));
          resolve(content.trim());
        } catch (error) { reject(error); }
      });
    });
    req.on('error', reject); req.write(payload); req.end();
  });
}

const server = createServer('ai', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('ai', req, res, url)) return;

  if (req.method === 'GET' && url.pathname === '/insights') {
    const auth = requireRole(req, ['admin', 'analyst', 'approver']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    return json(res, 200, insightCards(), { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/analytics') {
    const auth = requireRole(req, ['admin', 'analyst', 'approver']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    return json(res, 200, buildAnalytics(), { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/copilot-summary') {
    const auth = requireRole(req, ['admin', 'analyst', 'approver']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    return json(res, 200, copilotSummary(), { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/anomalies') {
    const auth = requireRole(req, ['admin', 'analyst', 'approver']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    return json(res, 200, { items: detectAnomalies() }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/draft-rule') {
    const auth = requireRole(req, ['admin', 'analyst', 'approver']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    return json(res, 200, draftRule(body), { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/deal-analysis') {
    const auth = requireRole(req, ['admin', 'analyst', 'approver']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    return json(res, 200, dealAnalysis(body), { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/contract-review') {
    const auth = requireRole(req, ['admin', 'analyst', 'approver']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    return json(res, 200, contractReview(body), { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/dispute-diagnosis') {
    const auth = requireRole(req, ['admin', 'analyst', 'approver']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    return json(res, 200, disputeDiagnosis(body), { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/forecast-explanation') {
    const auth = requireRole(req, ['admin', 'analyst', 'approver']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    return json(res, 200, forecastExplanation(), { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/release-risk') {
    const auth = requireRole(req, ['admin', 'analyst', 'approver']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    return json(res, 200, releaseRisk(body), { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/watchlist') {
    const auth = requireRole(req, ['admin', 'analyst', 'approver']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    return json(res, 200, watchlist(), { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/root-cause') {
    const auth = requireRole(req, ['admin', 'analyst', 'approver']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    return json(res, 200, rootCause(body), { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/ask') {
    const auth = requireRole(req, ['admin', 'analyst', 'approver']);
    if (!auth.ok) return json(res, auth.status, { error: auth.error }, { 'X-Request-Id': req.requestId });
    const body = await parseBody(req);
    let answer;
    try { answer = (await callOpenAI(body.prompt)) || fallbackRespond(body.prompt); }
    catch { answer = fallbackRespond(body.prompt); }
    const msg = insert('assistant_messages', { role: 'assistant', prompt: body.prompt, answer, actor: auth.auth.email, provider: process.env.OPENAI_API_KEY ? 'openai' : 'fallback' });
    await emitEvent('ai.assistant.responded', { actor: auth.auth.email, messageId: msg.id, provider: msg.provider }, req.requestId);
    return json(res, 200, { answer, provider: msg.provider }, { 'X-Request-Id': req.requestId });
  }
});
listen(server, SERVICES.ai.port, 'ai');

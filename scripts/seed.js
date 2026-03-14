const { hashPassword } = require('../shared/auth');
const { write, ensureDir } = require('../shared/db');
const { DATA_DIR } = require('../shared/config');

ensureDir(DATA_DIR);
const now = new Date().toISOString();
const withMeta = rows => rows.map(row => ({ createdAt: now, updatedAt: now, ...row }));

const users = withMeta([
  { id: 'u_admin', name: 'Admin User', email: 'admin@example.com', role: 'admin', passwordHash: hashPassword('admin123') },
  { id: 'u_approver', name: 'Approver User', email: 'approver@example.com', role: 'approver', passwordHash: hashPassword('approver123') },
  { id: 'u_analyst', name: 'Analyst User', email: 'analyst@example.com', role: 'analyst', passwordHash: hashPassword('analyst123') }
]);

const tenants = withMeta([
  { id: 'tnt1', code: 'BANK_GULF', name: 'Gulf Universal Bank', region: 'MEA', status: 'active', deploymentModel: 'private-cloud' },
  { id: 'tnt2', code: 'PAY_AXIS', name: 'PayAxis Fintech Group', region: 'APAC', status: 'active', deploymentModel: 'saas' },
  { id: 'tnt3', code: 'TRADE_HUB', name: 'TradeHub Holdings', region: 'Europe', status: 'active', deploymentModel: 'hybrid' }
]);

const customers = withMeta([
  { id: 'c1', tenantId: 'tnt1', name: 'Northwind Bank SME', segment: 'SME', relationshipTier: 'gold', country: 'UAE', billingCurrency: 'AED', status: 'active', annualValue: 1200000 },
  { id: 'c2', tenantId: 'tnt1', name: 'Aster Corporate Treasury', segment: 'CORPORATE', relationshipTier: 'platinum', country: 'India', billingCurrency: 'USD', status: 'active', annualValue: 8900000 },
  { id: 'c3', tenantId: 'tnt2', name: 'Velocity Payments', segment: 'FINTECH', relationshipTier: 'silver', country: 'Singapore', billingCurrency: 'SGD', status: 'active', annualValue: 2300000 },
  { id: 'c4', tenantId: 'tnt3', name: 'Harbor Trade Network', segment: 'CORPORATE', relationshipTier: 'gold', country: 'UK', billingCurrency: 'GBP', status: 'active', annualValue: 5400000 },
  { id: 'c5', tenantId: 'tnt1', name: 'Nova Merchant Services', segment: 'SME', relationshipTier: 'silver', country: 'KSA', billingCurrency: 'USD', status: 'active', annualValue: 740000 },
  { id: 'c6', tenantId: 'tnt2', name: 'Orchid Digital Wallet', segment: 'FINTECH', relationshipTier: 'gold', country: 'Malaysia', billingCurrency: 'USD', status: 'active', annualValue: 3100000 },
  { id: 'c7', tenantId: 'tnt3', name: 'Meridian Export Bank', segment: 'CORPORATE', relationshipTier: 'platinum', country: 'Germany', billingCurrency: 'EUR', status: 'active', annualValue: 12000000 },
  { id: 'c8', tenantId: 'tnt2', name: 'Streamline Checkout', segment: 'FINTECH', relationshipTier: 'gold', country: 'India', billingCurrency: 'INR', status: 'active', annualValue: 4700000 },
  { id: 'c9', tenantId: 'tnt1', name: 'Falcon Cash Hub', segment: 'SME', relationshipTier: 'gold', country: 'UAE', billingCurrency: 'AED', status: 'active', annualValue: 2100000 },
  { id: 'c10', tenantId: 'tnt2', name: 'Bluewave Treasury Stack', segment: 'CORPORATE', relationshipTier: 'gold', country: 'Singapore', billingCurrency: 'USD', status: 'active', annualValue: 6800000 }
]);

const products = withMeta([
  { id: 'p1', code: 'FX_PAY', name: 'Cross Border FX Payments', type: 'transactional', productFamily: 'Payments', billingModel: 'usage', status: 'active' },
  { id: 'p2', code: 'CASH_MGMT', name: 'Cash Management Suite', type: 'subscription', productFamily: 'Treasury', billingModel: 'monthly', status: 'active' },
  { id: 'p3', code: 'COLLECT', name: 'Collections & Receivables', type: 'usage', productFamily: 'Receivables', billingModel: 'usage', status: 'active' },
  { id: 'p4', code: 'TRADE_FIN', name: 'Trade Finance Pricing', type: 'transactional', productFamily: 'Trade', billingModel: 'usage', status: 'active' },
  { id: 'p5', code: 'API_BANK', name: 'Banking API Package', type: 'subscription', productFamily: 'Embedded Finance', billingModel: 'monthly', status: 'active' },
  { id: 'p6', code: 'MERCHANT_PLUS', name: 'Merchant Services Plus', type: 'hybrid', productFamily: 'Acquiring', billingModel: 'hybrid', status: 'active' },
  { id: 'p7', code: 'VIRTUAL_ACCT', name: 'Virtual Accounts', type: 'hybrid', productFamily: 'Cash Management', billingModel: 'usage', status: 'active' },
  { id: 'p8', code: 'CARD_SWITCH', name: 'Card Switch Processing', type: 'transactional', productFamily: 'Cards', billingModel: 'usage', status: 'active' },
  { id: 'p9', code: 'CORRIDOR_PLUS', name: 'FX Corridor Premium', type: 'transactional', productFamily: 'FX', billingModel: 'usage', status: 'active' },
  { id: 'p10', code: 'TREASURY_BUNDLE', name: 'Treasury Bundle Shell', type: 'bundle-shell', productFamily: 'Treasury', billingModel: 'bundle', status: 'active' }
]);

const bundles = withMeta([
  { id: 'b1', tenantId: 'tnt1', code: 'TREASURY_360', name: 'Treasury 360 Bundle', productCodes: ['FX_PAY', 'CASH_MGMT', 'VIRTUAL_ACCT'], bundleDiscountPercent: 8, pricingMode: 'bundle-discount', status: 'active' },
  { id: 'b2', tenantId: 'tnt2', code: 'FINTECH_SCALE', name: 'Fintech Scale Bundle', productCodes: ['API_BANK', 'CARD_SWITCH', 'COLLECT'], bundleDiscountPercent: 6, pricingMode: 'bundle-discount', status: 'active' },
  { id: 'b3', tenantId: 'tnt3', code: 'TRADE_PLUS', name: 'Trade Plus Bundle', productCodes: ['TRADE_FIN', 'FX_PAY'], bundleDiscountPercent: 4, pricingMode: 'bundle-discount', status: 'active' }
]);

const pricingRules = withMeta([
  { id: 'r1', ruleNo: 'RULE-101', name: 'FX SME Gold', productCode: 'FX_PAY', segment: 'SME', relationshipTier: 'gold', ruleType: 'percent', value: 0.45, currency: 'USD', pricingModel: 'relationship', minVolume: 0, region: 'MEA', priority: 80, status: 'approved', makerId: 'u_admin', approverId: 'u_approver' },
  { id: 'r2', ruleNo: 'RULE-102', name: 'FX Corporate Platinum', productCode: 'FX_PAY', segment: 'CORPORATE', relationshipTier: 'platinum', ruleType: 'percent', value: 0.28, currency: 'USD', pricingModel: 'relationship', minVolume: 1000000, region: 'global', priority: 120, status: 'approved', makerId: 'u_admin', approverId: 'u_approver' },
  { id: 'r3', ruleNo: 'RULE-103', name: 'Cash Mgmt SME Gold', productCode: 'CASH_MGMT', segment: 'SME', relationshipTier: 'gold', ruleType: 'monthly', value: 2500, currency: 'USD', pricingModel: 'subscription', minVolume: 0, region: 'MEA', priority: 70, status: 'approved', makerId: 'u_admin', approverId: 'u_approver' },
  { id: 'r4', ruleNo: 'RULE-104', name: 'Collections Fintech Silver', productCode: 'COLLECT', segment: 'FINTECH', relationshipTier: 'silver', ruleType: 'flat', value: 12, currency: 'USD', pricingModel: 'volume', minVolume: 0, region: 'APAC', priority: 60, status: 'pending', makerId: 'u_analyst', approverId: null },
  { id: 'r5', ruleNo: 'RULE-105', name: 'Trade Finance Corporate Gold', productCode: 'TRADE_FIN', segment: 'CORPORATE', relationshipTier: 'gold', ruleType: 'percent', value: 0.52, currency: 'USD', pricingModel: 'relationship', minVolume: 0, region: 'Europe', priority: 90, status: 'approved', makerId: 'u_admin', approverId: 'u_approver' },
  { id: 'r6', ruleNo: 'RULE-106', name: 'API Banking Fintech Gold', productCode: 'API_BANK', segment: 'FINTECH', relationshipTier: 'gold', ruleType: 'monthly', value: 4200, currency: 'USD', pricingModel: 'subscription', minVolume: 0, region: 'APAC', priority: 85, status: 'approved', makerId: 'u_admin', approverId: 'u_approver' },
  { id: 'r7', ruleNo: 'RULE-107', name: 'Merchant SME Silver', productCode: 'MERCHANT_PLUS', segment: 'SME', relationshipTier: 'silver', ruleType: 'flat', value: 18, currency: 'USD', pricingModel: 'flat', minVolume: 0, region: 'MEA', priority: 50, status: 'approved', makerId: 'u_admin', approverId: 'u_approver' },
  { id: 'r8', ruleNo: 'RULE-108', name: 'Virtual Accounts Corporate Platinum', productCode: 'VIRTUAL_ACCT', segment: 'CORPORATE', relationshipTier: 'platinum', ruleType: 'monthly', value: 5200, currency: 'USD', pricingModel: 'subscription', minVolume: 0, region: 'global', priority: 110, status: 'approved', makerId: 'u_admin', approverId: 'u_approver' },
  { id: 'r9', ruleNo: 'RULE-109', name: 'Card Switch Fintech Gold', productCode: 'CARD_SWITCH', segment: 'FINTECH', relationshipTier: 'gold', ruleType: 'percent', value: 0.11, currency: 'USD', pricingModel: 'usage', minVolume: 500000, region: 'APAC', priority: 95, status: 'pending', makerId: 'u_analyst', approverId: null },
  { id: 'r10', ruleNo: 'RULE-110', name: 'FX Corridor Premium APAC', productCode: 'CORRIDOR_PLUS', segment: 'CORPORATE', relationshipTier: 'gold', ruleType: 'percent', value: 0.32, currency: 'USD', pricingModel: 'corridor', corridor: 'USD/SGD', minVolume: 250000, region: 'APAC', priority: 100, status: 'approved', makerId: 'u_admin', approverId: 'u_approver' },
  { id: 'r11', ruleNo: 'RULE-111', name: 'Treasury Bundle Discount', productCode: 'TREASURY_BUNDLE', segment: 'CORPORATE', relationshipTier: 'gold', ruleType: 'flat', value: 0, currency: 'USD', pricingModel: 'bundle-shell', minVolume: 0, region: 'global', priority: 40, status: 'approved', makerId: 'u_admin', approverId: 'u_approver' }
]);

const taxRules = withMeta([
  { id: 'tx1', country: 'India', taxName: 'GST', taxPercent: 18, status: 'active' },
  { id: 'tx2', country: 'UAE', taxName: 'VAT', taxPercent: 5, status: 'active' },
  { id: 'tx3', country: 'UK', taxName: 'VAT', taxPercent: 20, status: 'active' },
  { id: 'tx4', country: 'Germany', taxName: 'VAT', taxPercent: 19, status: 'active' },
  { id: 'tx5', country: 'Singapore', taxName: 'GST', taxPercent: 9, status: 'active' },
  { id: 'tx6', country: 'Malaysia', taxName: 'SST', taxPercent: 8, status: 'active' },
  { id: 'tx7', country: 'KSA', taxName: 'VAT', taxPercent: 15, status: 'active' }
]);

const deals = withMeta([
  { id: 'd1', customerId: 'c2', productCode: 'FX_PAY', proposedPrice: 0.22, currency: 'USD', status: 'approved', makerId: 'u_admin', approverId: 'u_approver', notes: 'Strategic wallet share expansion', expectedVolume: 300000 },
  { id: 'd2', customerId: 'c3', productCode: 'COLLECT', proposedPrice: 10, currency: 'USD', status: 'pending', makerId: 'u_analyst', approverId: null, notes: 'Introductory fintech offer', expectedVolume: 60000 },
  { id: 'd3', customerId: 'c4', productCode: 'TRADE_FIN', proposedPrice: 0.41, currency: 'USD', status: 'pending', makerId: 'u_analyst', approverId: null, notes: 'Cross-sell deal pack', expectedVolume: 450000 },
  { id: 'd4', customerId: 'c6', productCode: 'API_BANK', proposedPrice: 3600, currency: 'USD', status: 'approved', makerId: 'u_admin', approverId: 'u_approver', notes: 'Scale-stage fintech package', expectedVolume: 24 },
  { id: 'd5', customerId: 'c7', productCode: 'VIRTUAL_ACCT', proposedPrice: 4700, currency: 'USD', status: 'pending', makerId: 'u_analyst', approverId: null, notes: 'Treasury stack consolidation', expectedVolume: 36 },
  { id: 'd6', customerId: 'c10', productCode: 'CORRIDOR_PLUS', proposedPrice: 0.29, currency: 'USD', status: 'approved', makerId: 'u_admin', approverId: 'u_approver', notes: 'Preferred APAC FX corridor deal', expectedVolume: 900000 }
]);

const usageRecords = withMeta([
  { id: 'ur1', customerId: 'c2', productCode: 'FX_PAY', amount: 250000, currency: 'USD', ratedAmount: 0.22, ratedAmountOriginal: 0.22, billingCurrency: 'USD', ratingSource: 'approved_deal', fxRate: 1, fxProvider: 'seeded', status: 'rated' },
  { id: 'ur2', customerId: 'c1', productCode: 'CASH_MGMT', amount: 1, currency: 'AED', ratedAmount: 9179.31, ratedAmountOriginal: 2500, billingCurrency: 'AED', ratingSource: 'approved_rule', fxRate: 3.6717, fxProvider: 'seeded', status: 'rated' },
  { id: 'ur3', customerId: 'c4', productCode: 'TRADE_FIN', amount: 310000, currency: 'GBP', ratedAmount: 1257.36, ratedAmountOriginal: 1612, billingCurrency: 'GBP', ratingSource: 'approved_rule', fxRate: 0.78, fxProvider: 'seeded', status: 'rated' },
  { id: 'ur4', customerId: 'c6', productCode: 'API_BANK', amount: 1, currency: 'USD', ratedAmount: 3600, ratedAmountOriginal: 3600, billingCurrency: 'USD', ratingSource: 'approved_deal', fxRate: 1, fxProvider: 'seeded', status: 'rated' },
  { id: 'ur5', customerId: 'c5', productCode: 'MERCHANT_PLUS', amount: 250, currency: 'USD', ratedAmount: 18, ratedAmountOriginal: 18, billingCurrency: 'USD', ratingSource: 'approved_rule', fxRate: 1, fxProvider: 'seeded', status: 'rated' },
  { id: 'ur6', customerId: 'c3', productCode: 'COLLECT', amount: 800, currency: 'SGD', ratedAmount: 16.08, ratedAmountOriginal: 12, billingCurrency: 'SGD', ratingSource: 'pending_rule_fallback', fxRate: 1.34, fxProvider: 'seeded', status: 'rated' },
  { id: 'ur7', customerId: 'c7', productCode: 'VIRTUAL_ACCT', amount: 1, currency: 'EUR', ratedAmount: 4784, ratedAmountOriginal: 5200, billingCurrency: 'EUR', ratingSource: 'approved_rule', fxRate: 0.92, fxProvider: 'seeded', status: 'rated' },
  { id: 'ur8', customerId: 'c8', productCode: 'CARD_SWITCH', amount: 900000, currency: 'INR', ratedAmount: 95098.38, ratedAmountOriginal: 1098, billingCurrency: 'INR', ratingSource: 'pending_rule_fallback', fxRate: 86.61, fxProvider: 'seeded', status: 'rated' },
  { id: 'ur9', customerId: 'c10', productCode: 'CORRIDOR_PLUS', amount: 850000, currency: 'USD', ratedAmount: 0.29, ratedAmountOriginal: 0.29, billingCurrency: 'USD', ratingSource: 'approved_deal', fxRate: 1, fxProvider: 'seeded', status: 'rated' }
]);

const invoiceAdjustments = withMeta([
  { id: 'adj1', customerId: 'c1', kind: 'credit', amount: -50, currency: 'AED', reason: 'Launch support credit', status: 'active' },
  { id: 'adj2', customerId: 'c6', kind: 'debit', amount: 120, currency: 'USD', reason: 'Premium support uplift', status: 'active' },
  { id: 'adj3', customerId: 'c7', kind: 'credit', amount: -180, currency: 'EUR', reason: 'Annual commitment rebate', status: 'active' }
]);

const invoices = withMeta([
  { id: 'i1', customerId: 'c2', currency: 'USD', lineItems: [{ description: 'FX_PAY rated usage', amount: 0.22, currency: 'USD' }], subtotal: 0.22, taxPercent: 18, taxAmount: 0.04, adjustmentAmount: 0, total: 0.26, status: 'generated' },
  { id: 'i2', customerId: 'c1', currency: 'AED', lineItems: [{ description: 'CASH_MGMT rated usage', amount: 9179.31, currency: 'AED' }, { description: 'Launch support credit', amount: -50, currency: 'AED' }], subtotal: 9129.31, taxPercent: 5, taxAmount: 456.47, adjustmentAmount: -50, total: 9585.78, status: 'generated' },
  { id: 'i3', customerId: 'c4', currency: 'GBP', lineItems: [{ description: 'TRADE_FIN rated usage', amount: 1257.36, currency: 'GBP' }], subtotal: 1257.36, taxPercent: 20, taxAmount: 251.47, adjustmentAmount: 0, total: 1508.83, status: 'generated' },
  { id: 'i4', customerId: 'c6', currency: 'USD', lineItems: [{ description: 'API_BANK rated usage', amount: 3600, currency: 'USD' }, { description: 'Premium support uplift', amount: 120, currency: 'USD' }], subtotal: 3720, taxPercent: 8, taxAmount: 297.6, adjustmentAmount: 120, total: 4017.6, status: 'generated' },
  { id: 'i5', customerId: 'c7', currency: 'EUR', lineItems: [{ description: 'VIRTUAL_ACCT rated usage', amount: 4784, currency: 'EUR' }, { description: 'Annual commitment rebate', amount: -180, currency: 'EUR' }], subtotal: 4604, taxPercent: 19, taxAmount: 874.76, adjustmentAmount: -180, total: 5478.76, status: 'generated' }
]);

const settlements = withMeta([
  { id: 's1', partnerName: 'Partner Alpha', invoiceId: 'i1', sharePercent: 20, grossAmount: 0.26, settlementAmount: 0.05, currency: 'USD', status: 'generated' },
  { id: 's2', partnerName: 'Trade Partner Beta', invoiceId: 'i3', sharePercent: 12, grossAmount: 1508.83, settlementAmount: 181.06, currency: 'GBP', status: 'generated' },
  { id: 's3', partnerName: 'API Alliance', invoiceId: 'i4', sharePercent: 15, grossAmount: 4017.6, settlementAmount: 602.64, currency: 'USD', status: 'generated' },
  { id: 's4', partnerName: 'Treasury Network', invoiceId: 'i5', sharePercent: 8, grossAmount: 5478.76, settlementAmount: 438.3, currency: 'EUR', status: 'generated' }
]);

const simulations = withMeta([
  { id: 'sim1', scenarioName: 'FX fee optimization', productCode: 'FX_PAY', baselineValue: 0.365, newValue: 0.34, expectedRevenueChangePct: -6.85, churnRisk: 'low', explanation: 'Slight reduction improves retention potential in competitive corridors.', fxImpact: 'moderate' },
  { id: 'sim2', scenarioName: 'Trade finance margin push', productCode: 'TRADE_FIN', baselineValue: 0.52, newValue: 0.58, expectedRevenueChangePct: 11.54, churnRisk: 'medium', explanation: 'Margin improves but approval friction may rise.', fxImpact: 'low' },
  { id: 'sim3', scenarioName: 'API package discount', productCode: 'API_BANK', baselineValue: 4200, newValue: 3900, expectedRevenueChangePct: -7.14, churnRisk: 'low', explanation: 'Competitive response move for fintech acquisition.', fxImpact: 'none' },
  { id: 'sim4', scenarioName: 'Virtual account premium positioning', productCode: 'VIRTUAL_ACCT', baselineValue: 5200, newValue: 5700, expectedRevenueChangePct: 9.62, churnRisk: 'medium', explanation: 'Better margin for premium cash visibility clients.', fxImpact: 'none' }
]);

const approvalTasks = withMeta([
  { id: 't1', entityType: 'pricing_rule', entityId: 'r4', status: 'pending', assignedRole: 'approver' },
  { id: 't2', entityType: 'deal', entityId: 'd2', status: 'pending', assignedRole: 'approver' },
  { id: 't3', entityType: 'deal', entityId: 'd3', status: 'pending', assignedRole: 'approver' },
  { id: 't4', entityType: 'pricing_rule', entityId: 'r9', status: 'pending', assignedRole: 'approver' },
  { id: 't5', entityType: 'deal', entityId: 'd5', status: 'pending', assignedRole: 'approver' }
]);

const contracts = withMeta([
  { id: 'ct1', tenantId: 'tnt1', customerId: 'c2', title: 'Aster Treasury Master Pricing Agreement', status: 'active', renewalDate: '2027-01-31', owner: 'admin@example.com', clauseSummary: 'FX and treasury pricing with annual review, partner settlement on cross-border corridors.' },
  { id: 'ct2', tenantId: 'tnt2', customerId: 'c6', title: 'Orchid Digital Wallet API Agreement', status: 'active', renewalDate: '2026-11-30', owner: 'analyst@example.com', clauseSummary: 'Monthly subscription, overage billing, onboarding credits, SLA linked penalties.' },
  { id: 'ct3', tenantId: 'tnt3', customerId: 'c7', title: 'Meridian Export Pricing Term Sheet', status: 'review', renewalDate: '2026-09-15', owner: 'approver@example.com', clauseSummary: 'Virtual account pricing, threshold discounts, maker-checker for exceptions.' }
]);

const disputes = withMeta([
  { id: 'dp1', invoiceId: 'i2', customerId: 'c1', severity: 'medium', status: 'open', reason: 'Tax amount clarification requested', owner: 'analyst@example.com' },
  { id: 'dp2', invoiceId: 'i4', customerId: 'c6', severity: 'low', status: 'watch', reason: 'Subscription proration question', owner: 'admin@example.com' }
]);

const notifications = withMeta([
  { id: 'n1', title: 'Approvals waiting', kind: 'approval', audience: 'approver', read: false, message: 'There are 5 pending pricing and deal approvals.' },
  { id: 'n2', title: 'Leakage watchlist updated', kind: 'risk', audience: 'admin', read: false, message: 'Pending-rule fallback events increased for Collections and Card Switch.' },
  { id: 'n3', title: 'Contract review due', kind: 'contract', audience: 'analyst', read: false, message: 'Meridian Export Pricing Term Sheet is in review and needs action.' },
  { id: 'n4', title: 'FX feed healthy', kind: 'fx', audience: 'all', read: false, message: 'FX polling adapters are configured and ready to refresh.' }
]);

const workflowDefinitions = withMeta([
  { id: 'wf1', name: 'Pricing Rule Approval', entityType: 'pricing_rule', steps: ['maker submission', 'approver review', 'approval decision', 'event publication'], status: 'active' },
  { id: 'wf2', name: 'Deal Approval', entityType: 'deal', steps: ['maker submission', 'commercial review', 'approver decision', 'audit + event'], status: 'active' },
  { id: 'wf3', name: 'Invoice Dispute Resolution', entityType: 'dispute', steps: ['raise dispute', 'assign owner', 'review evidence', 'close dispute'], status: 'active' },
  { id: 'wf4', name: 'FX Refresh Monitoring', entityType: 'fx', steps: ['poll provider', 'store snapshot', 'emit health event', 'surface observability'], status: 'active' }
]);

const auditLogs = withMeta([
  { id: 'a1', action: 'SEED_PLATFORM', entityType: 'system', entityId: 'seed', actor: 'bootstrap', requestId: 'seed-001', details: { note: 'Initial v14 data load' } },
  { id: 'a2', action: 'APPROVE_PRICING_RULE', entityType: 'pricing_rule', entityId: 'r1', actor: 'approver@example.com', requestId: 'seed-002', details: { value: 0.45 } },
  { id: 'a3', action: 'GENERATE_INVOICE', entityType: 'invoice', entityId: 'i4', actor: 'admin@example.com', requestId: 'seed-003', details: { total: 4017.6 } }
]);

const assistantMessages = withMeta([
  { id: 'm1', role: 'assistant', prompt: 'Where is leakage risk?', answer: 'Leakage is currently driven by pending approvals and rated-but-not-invoiced lag, especially on fallback-rated events.', actor: 'system' },
  { id: 'm2', role: 'assistant', prompt: 'Best pricing rule?', answer: 'FX Corporate Platinum is currently the sharpest approved price.', actor: 'system' },
  { id: 'm3', role: 'assistant', prompt: 'How does FX work?', answer: 'The FX adapter can poll provider APIs, store snapshots, convert charges into billing currency, and expose feed freshness in observability.', actor: 'system' },
  { id: 'm4', role: 'assistant', prompt: 'Who is most profitable?', answer: 'Aster Corporate Treasury and Meridian Export Bank are currently the strongest customers by margin.', actor: 'system' },
  { id: 'm5', role: 'assistant', prompt: 'What is the forecast?', answer: 'The next-quarter forecast is healthy, but governance clearance and leakage reduction will improve confidence.', actor: 'system' }
]);

const eventStream = withMeta([
  { id: 'e1', type: 'system.seed.completed', requestId: 'seed-001', payload: { entities: 16, status: 'ok' } },
  { id: 'e2', type: 'pricing.rule.approved', requestId: 'seed-002', payload: { ruleId: 'r1', actor: 'approver@example.com' } },
  { id: 'e3', type: 'billing.invoice.generated', requestId: 'seed-003', payload: { invoiceId: 'i4', actor: 'admin@example.com', total: 4017.6 } },
  { id: 'e4', type: 'fx.rates.refreshed', requestId: 'seed-004', payload: { provider: 'seeded', bases: ['USD','EUR','INR','AED'] } }
]);

const queueJobs = withMeta([
  { id: 'q1', topic: 'event-stream', type: 'observability.snapshot', payload: { service: 'gateway' }, requestId: 'seed-q1', status: 'processed', attempts: 0, maxAttempts: 3 },
  { id: 'q2', topic: 'event-stream', type: 'pricing.rule.pending', payload: { ruleId: 'r9' }, requestId: 'seed-q2', status: 'queued', attempts: 0, maxAttempts: 3 },
  { id: 'q3', topic: 'event-stream', type: 'fx.rates.refresh', payload: { provider: 'seeded' }, requestId: 'seed-q3', status: 'processed', attempts: 0, maxAttempts: 3 }
]);

const deadLetters = withMeta([]);
const fxRates = withMeta([
  { id: 'fx_usd', base: 'USD', provider: 'seeded', asOf: now, stale: false, rates: { EUR: 0.92, INR: 86.9, AED: 3.6725, GBP: 0.78, SGD: 1.34 } },
  { id: 'fx_eur', base: 'EUR', provider: 'seeded', asOf: now, stale: false, rates: { USD: 1.087, INR: 94.4, AED: 3.99, GBP: 0.85, SGD: 1.46 } },
  { id: 'fx_inr', base: 'INR', provider: 'seeded', asOf: now, stale: false, rates: { USD: 0.0115, EUR: 0.0106, AED: 0.0423, GBP: 0.0090, SGD: 0.0154 } },
  { id: 'fx_aed', base: 'AED', provider: 'seeded', asOf: now, stale: false, rates: { USD: 0.2723, EUR: 0.2506, INR: 23.66, GBP: 0.2125, SGD: 0.3647 } }
]);
const fxSnapshots = withMeta([{ id: 'fxs1', base: 'USD', provider: 'seeded', asOf: now, rates: { EUR: 0.92, INR: 86.9, AED: 3.6725, GBP: 0.78, SGD: 1.34 } }]);


const policyRules = withMeta([
  { id: 'pl1', name: 'FX percent ceiling', entityType: 'pricing_rule', kind: 'max_percent_value', threshold: 0.65, scopeProductCode: 'FX_PAY', severity: 'high', status: 'active', owner: 'admin@example.com' },
  { id: 'pl2', name: 'Monthly fee ceiling', entityType: 'pricing_rule', kind: 'max_flat_value', threshold: 6000, scopeProductCode: null, severity: 'medium', status: 'active', owner: 'admin@example.com' },
  { id: 'pl3', name: 'Priority floor', entityType: 'pricing_rule', kind: 'min_priority', threshold: 40, scopeProductCode: null, severity: 'medium', status: 'active', owner: 'admin@example.com' }
]);
const pricingVersions = withMeta([
  { id: 'pv1', ruleId: 'r1', productCode: 'FX_PAY', versionNumber: 1, snapshot: { id: 'r1', ruleNo: 'RULE-101', name: 'FX SME Gold', value: 0.45, ruleType: 'percent', status: 'approved' }, createdBy: 'approver@example.com', releaseStage: 'prod', notes: 'Initial production release' },
  { id: 'pv2', ruleId: 'r2', productCode: 'FX_PAY', versionNumber: 1, snapshot: { id: 'r2', ruleNo: 'RULE-102', name: 'FX Corporate Platinum', value: 0.28, ruleType: 'percent', status: 'approved' }, createdBy: 'approver@example.com', releaseStage: 'prod', notes: 'Initial production release' },
  { id: 'pv3', ruleId: 'r5', productCode: 'TRADE_FIN', versionNumber: 1, snapshot: { id: 'r5', ruleNo: 'RULE-105', name: 'Trade Finance Corporate Gold', value: 0.52, ruleType: 'percent', status: 'approved' }, createdBy: 'approver@example.com', releaseStage: 'uat', notes: 'Awaiting prod promotion' }
]);
const releases = withMeta([
  { id: 'rel1', entityType: 'pricing_rule', entityId: 'r1', versionId: 'pv1', productCode: 'FX_PAY', sourceStage: 'uat', targetStage: 'prod', promotedBy: 'approver@example.com', status: 'promoted' },
  { id: 'rel2', entityType: 'pricing_rule', entityId: 'r2', versionId: 'pv2', productCode: 'FX_PAY', sourceStage: 'uat', targetStage: 'prod', promotedBy: 'admin@example.com', status: 'promoted' },
  { id: 'rel3', entityType: 'pricing_rule', entityId: 'r5', versionId: 'pv3', productCode: 'TRADE_FIN', sourceStage: 'draft', targetStage: 'uat', promotedBy: 'approver@example.com', status: 'promoted' }
]);


const integrationConnectors = withMeta([
  { id: 'ic1', name: 'Temenos T24 Adapter', system: 'Temenos', category: 'core-banking', protocol: 'REST', status: 'connected', owner: 'platform-ops', syncMode: 'near-real-time', endpoint: 'http://localhost:3001/health' },
  { id: 'ic2', name: 'Finacle Fees Feed', system: 'Finacle', category: 'core-banking', protocol: 'SFTP', status: 'connected', owner: 'platform-ops', syncMode: 'hourly', endpoint: 'http://localhost:3002/health' },
  { id: 'ic3', name: 'Salesforce Opportunity Sync', system: 'Salesforce', category: 'crm', protocol: 'REST', status: 'degraded', owner: 'revops', syncMode: 'event-driven', endpoint: 'http://localhost:3999/not-found' },
  { id: 'ic4', name: 'SAP Invoice Push', system: 'SAP', category: 'erp', protocol: 'REST', status: 'connected', owner: 'finance-ops', syncMode: 'event-driven', endpoint: 'http://localhost:3007/health' },
  { id: 'ic5', name: 'SWIFT gpi Events', system: 'SWIFT', category: 'payments', protocol: 'MQ', status: 'connected', owner: 'payments-ops', syncMode: 'real-time', endpoint: 'http://localhost:3014/metrics' }
]);
const apiProducts = withMeta([
  { id: 'ap1', name: 'Pricing Decision API', version: 'v1', audience: 'internal', status: 'ga', latencyMsP95: 42, throughputRps: 1200, path: '/pricing/decide' },
  { id: 'ap2', name: 'Deal Pricing API', version: 'v1', audience: 'relationship-managers', status: 'beta', latencyMsP95: 65, throughputRps: 400, path: '/deals/price' },
  { id: 'ap3', name: 'FX Rates API', version: 'v1', audience: 'platform', status: 'ga', latencyMsP95: 28, throughputRps: 900, path: '/fx/rates' },
  { id: 'ap4', name: 'Invoice Generation API', version: 'v1', audience: 'finance', status: 'ga', latencyMsP95: 88, throughputRps: 160, path: '/billing/generate' }
]);
const integrationRuns = withMeta([
  { id: 'ir1', connectorId: 'ic1', connectorName: 'Temenos T24 Adapter', status: 'success', recordsProcessed: 1820, lastRunAt: now, lagSeconds: 14, message: 'Core banking sync healthy' },
  { id: 'ir2', connectorId: 'ic3', connectorName: 'Salesforce Opportunity Sync', status: 'warning', recordsProcessed: 245, lastRunAt: now, lagSeconds: 310, message: 'Webhook delay detected' },
  { id: 'ir3', connectorId: 'ic4', connectorName: 'SAP Invoice Push', status: 'success', recordsProcessed: 96, lastRunAt: now, lagSeconds: 22, message: 'Invoice push completed' }
]);

const lovs = withMeta([
  { id: 'lov1', domain: 'PRODUCT_TYPE', value: 'TRANSACTIONAL', label: 'Transactional', sequence: 10, status: 'active' },
  { id: 'lov2', domain: 'PRODUCT_TYPE', value: 'SUBSCRIPTION', label: 'Subscription', sequence: 20, status: 'active' },
  { id: 'lov3', domain: 'PRODUCT_TYPE', value: 'HYBRID', label: 'Hybrid', sequence: 30, status: 'active' },
  { id: 'lov4', domain: 'SEGMENT', value: 'SME', label: 'SME', sequence: 10, status: 'active' },
  { id: 'lov5', domain: 'SEGMENT', value: 'CORPORATE', label: 'Corporate', sequence: 20, status: 'active' },
  { id: 'lov6', domain: 'SEGMENT', value: 'FINTECH', label: 'Fintech', sequence: 30, status: 'active' },
  { id: 'lov7', domain: 'RELATIONSHIP_TIER', value: 'SILVER', label: 'Silver', sequence: 10, status: 'active' },
  { id: 'lov8', domain: 'RELATIONSHIP_TIER', value: 'GOLD', label: 'Gold', sequence: 20, status: 'active' },
  { id: 'lov9', domain: 'RELATIONSHIP_TIER', value: 'PLATINUM', label: 'Platinum', sequence: 30, status: 'active' },
  { id: 'lov10', domain: 'RULE_TYPE', value: 'PERCENT', label: 'Percent', sequence: 10, status: 'active' },
  { id: 'lov11', domain: 'RULE_TYPE', value: 'FLAT', label: 'Flat', sequence: 20, status: 'active' },
  { id: 'lov12', domain: 'RULE_TYPE', value: 'MONTHLY', label: 'Monthly', sequence: 30, status: 'active' }
]);

const collections = {
  users, tenants, customers, products, bundles,
  pricing_rules: pricingRules,
  tax_rules: taxRules,
  deals,
  usage_records: usageRecords,
  invoice_adjustments: invoiceAdjustments,
  invoices,
  settlements,
  audit_logs: auditLogs,
  simulations,
  approval_tasks: approvalTasks,
  assistant_messages: assistantMessages,
  event_stream: eventStream,
  contracts,
  disputes,
  notifications,
  workflow_definitions: workflowDefinitions,
  queue_jobs: queueJobs,
  dead_letters: deadLetters,
  fx_rates: fxRates,
  fx_snapshots: fxSnapshots,
  policy_rules: policyRules,
  pricing_versions: pricingVersions,
  releases,
  integration_connectors: integrationConnectors,
  api_products: apiProducts,
  integration_runs: integrationRuns,
  lovs
};
for (const [name, rows] of Object.entries(collections)) write(name, rows);
console.log(`Seed complete in ${DATA_DIR}`);

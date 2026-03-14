const path = require('path');
const { loadEnv } = require('./env');

loadEnv();

function toInt(value, fallback) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || './data');

const APP = {
  name: process.env.APP_NAME || 'AI-First EPC v13',
  env: process.env.APP_ENV || process.env.NODE_ENV || 'development',
  host: process.env.HOST || '0.0.0.0',
  orgName: process.env.ORG_NAME || 'SunTec Revenue Platform Demo',
  defaultCurrency: process.env.DEFAULT_CURRENCY || 'USD',
  defaultTimezone: process.env.DEFAULT_TIMEZONE || 'UTC',
  corsOrigin: process.env.CORS_ORIGIN || '*',
  requestTimeoutMs: toInt(process.env.REQUEST_TIMEOUT_MS, 20000)
};

const SECURITY = {
  authSecret: process.env.AUTH_SECRET || 'local_dev_only_change_me',
  tokenTtlSeconds: toInt(process.env.TOKEN_TTL_SECONDS, 60 * 60 * 12),
  cookieName: process.env.COOKIE_NAME || 'epc_token',
  rateLimitWindowMs: toInt(process.env.RATE_LIMIT_WINDOW_MS, 60_000),
  rateLimitMaxRequests: toInt(process.env.RATE_LIMIT_MAX_REQUESTS, 180)
};

const SERVICES = {
  gateway: { name: 'gateway', port: toInt(process.env.GATEWAY_PORT, 3000) },
  identity: { name: 'identity', port: toInt(process.env.IDENTITY_PORT, 3001) },
  catalog: { name: 'catalog', port: toInt(process.env.CATALOG_PORT, 3002) },
  pricing: { name: 'pricing', port: toInt(process.env.PRICING_PORT, 3003) },
  deal: { name: 'deal', port: toInt(process.env.DEAL_PORT, 3004) },
  charging: { name: 'charging', port: toInt(process.env.CHARGING_PORT, 3005) },
  billing: { name: 'billing', port: toInt(process.env.BILLING_PORT, 3006) },
  settlement: { name: 'settlement', port: toInt(process.env.SETTLEMENT_PORT, 3007) },
  simulation: { name: 'simulation', port: toInt(process.env.SIMULATION_PORT, 3008) },
  ai: { name: 'ai', port: toInt(process.env.AI_PORT, 3009) },
  fx: { name: 'fx', port: toInt(process.env.FX_PORT, 3014) },
  audit: { name: 'audit', port: toInt(process.env.AUDIT_PORT, 3010) },
  eventbus: { name: 'eventbus', port: toInt(process.env.EVENTBUS_PORT, 3011) },
  observability: { name: 'observability', port: toInt(process.env.OBSERVABILITY_PORT, 3012) },
  queue: { name: 'queue', port: toInt(process.env.QUEUE_PORT, 3013) },
  integration: { name: 'integration', port: toInt(process.env.INTEGRATION_PORT, 3015) },
  contracts: { name: 'contracts', port: toInt(process.env.CONTRACTS_PORT, 3016) },
  workflow: { name: 'workflow', port: toInt(process.env.WORKFLOW_PORT, 3018) },
  aiIntelligence: { name: 'aiIntelligence', port: toInt(process.env.AI_INTELLIGENCE_PORT, 3019) },
  aiDeal: { name: 'aiDeal', port: toInt(process.env.AI_DEAL_PORT, 3020) }
};

function validateConfig() {
  const warnings = [];
  if (!SECURITY.authSecret || SECURITY.authSecret === 'local_dev_only_change_me' || SECURITY.authSecret === 'change_me_to_a_long_random_secret') {
    warnings.push('AUTH_SECRET is using a default value. Change it before any serious deployment.');
  }
  const ports = Object.values(SERVICES).map((s) => s.port);
  const hasDuplicatePorts = new Set(ports).size !== ports.length;
  if (hasDuplicatePorts) warnings.push('Duplicate service ports detected.');
  return warnings;
}

module.exports = { ROOT, DATA_DIR, APP, SECURITY, SERVICES, validateConfig };

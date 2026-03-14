const path = require('path');
const { spawn } = require('child_process');
const { validateConfig } = require('../shared/config');
const logger = require('../shared/logger');

const services = [
  'services/audit/server.js',
  'services/queue/server.js',
  'services/eventbus/server.js',
  'services/observability/server.js',
  'services/identity/server.js',
  'services/catalog/server.js',
  'services/pricing/server.js',
  'services/deal/server.js',
  'services/charging/server.js',
  'services/billing/server.js',
  'services/settlement/server.js',
  'services/simulation/server.js',
  'services/ai/server.js',
  'services/fx/server.js',
  'services/integration/server.js',
  'services/contracts/server.js',
  'services/workflow/server.js',
  'services/ai-intelligence/server.js',
  'services/ai-deal/server.js',
  'services/gateway/server.js'
];

const warnings = validateConfig();
warnings.forEach((warning) => logger.warn('bootstrap', warning));

const children = [];
for (const file of services) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', file)], { stdio: 'inherit', env: process.env });
  children.push(child);
}
function shutdown() {
  for (const child of children) {
    try { child.kill('SIGINT'); } catch {}
  }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

const fs = require('fs');
const path = require('path');
const { validateConfig, DATA_DIR } = require('../shared/config');
const required = ['users.json','products.json','customers.json'];
const warnings = validateConfig();
for (const file of required) {
  const full = path.join(DATA_DIR, file);
  if (!fs.existsSync(full)) warnings.push(`Missing data file: ${file}`);
}
if (warnings.length) {
  console.log('Preflight warnings:');
  warnings.forEach(w => console.log('- ' + w));
  process.exitCode = 1;
} else {
  console.log('Preflight passed.');
}

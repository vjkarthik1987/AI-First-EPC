const fs = require('fs');
const path = require('path');
const { DATA_DIR, ROOT } = require('../shared/config');

const backupDir = path.join(ROOT, 'backups');
if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = path.join(backupDir, `data-backup-${stamp}.json`);

const data = {};
for (const file of fs.readdirSync(DATA_DIR)) {
  if (!file.endsWith('.json')) continue;
  data[file] = JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8') || '[]');
}
fs.writeFileSync(target, JSON.stringify(data, null, 2));
console.log(`Backup created: ${target}`);

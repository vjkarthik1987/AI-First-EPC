const { list } = require('./db');

function ensureRequired(body = {}, fields = []) {
  for (const field of fields) {
    const value = body[field];
    if (value === undefined || value === null || String(value).trim() === '') {
      const err = new Error(`${field} is required`);
      err.status = 400;
      throw err;
    }
  }
}

function ensureUnique(collection, field, value, transform = (v) => String(v).trim().toLowerCase()) {
  const target = transform(value);
  const exists = list(collection).some((row) => transform(row[field]) === target);
  if (exists) {
    const err = new Error(`${field} must be unique`);
    err.status = 409;
    throw err;
  }
}

function withUid(record = {}, prefix = 'UID') {
  return { ...record, uid: record.uid || `${prefix}_${Date.now()}` };
}

module.exports = { ensureRequired, ensureUnique, withUid };

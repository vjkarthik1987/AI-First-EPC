const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR } = require('./config');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function ensureCollectionFile(collection) {
  ensureDir(DATA_DIR);
  const filePath = path.join(DATA_DIR, `${collection}.json`);
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, JSON.stringify([], null, 2));
  }
  return filePath;
}

function read(collection) {
  const filePath = ensureCollectionFile(collection);
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8') || '[]');
  } catch {
    return [];
  }
}

function atomicWrite(filePath, contents) {
  const tempPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tempPath, contents);
  fs.renameSync(tempPath, filePath);
}

function write(collection, rows) {
  const filePath = ensureCollectionFile(collection);
  atomicWrite(filePath, JSON.stringify(rows, null, 2));
  return rows;
}

function list(collection, predicate = null) {
  const rows = read(collection);
  return predicate ? rows.filter(predicate) : rows;
}

function getById(collection, id) {
  return read(collection).find((row) => row.id === id) || null;
}

function insert(collection, record) {
  const rows = read(collection);
  const now = new Date().toISOString();
  const created = { id: crypto.randomUUID(), createdAt: now, updatedAt: now, ...record };
  rows.push(created);
  write(collection, rows);
  return created;
}

function update(collection, id, patch) {
  const rows = read(collection);
  const index = rows.findIndex((row) => row.id === id);
  if (index === -1) return null;
  rows[index] = { ...rows[index], ...patch, updatedAt: new Date().toISOString() };
  write(collection, rows);
  return rows[index];
}

function remove(collection, id) {
  const rows = read(collection);
  const next = rows.filter((row) => row.id !== id);
  write(collection, next);
  return next.length !== rows.length;
}

module.exports = { ensureDir, read, write, list, getById, insert, update, remove };

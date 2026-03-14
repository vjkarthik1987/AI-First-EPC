function timestamp() {
  return new Date().toISOString();
}

function log(level, service, message, meta = null) {
  const payload = [`[${timestamp()}]`, level.toUpperCase(), `[${service}]`, message];
  if (meta && Object.keys(meta).length) {
    payload.push(JSON.stringify(meta));
  }
  console.log(payload.join(' '));
}

module.exports = {
  info: (service, message, meta) => log('info', service, message, meta),
  warn: (service, message, meta) => log('warn', service, message, meta),
  error: (service, message, meta) => log('error', service, message, meta)
};

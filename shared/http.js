const http = require('http');
const crypto = require('crypto');
const { URL } = require('url');
const { APP } = require('./config');
const metrics = require('./metrics');
const logger = require('./logger');

function baseHeaders() {
  return {
    'Access-Control-Allow-Origin': APP.corsOrigin,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Request-Id',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Cache-Control': 'no-store'
  };
}

function json(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...baseHeaders(), ...extraHeaders });
  res.end(JSON.stringify(payload, null, 2));
}

function text(res, status, payload, contentType='text/plain; charset=utf-8', extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': contentType, ...baseHeaders(), ...extraHeaders });
  res.end(payload);
}

function parseBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        const form = {};
        for (const pair of data.split('&')) {
          const [key, value] = pair.split('=');
          if (!key) continue;
          form[decodeURIComponent(key)] = decodeURIComponent((value || '').replace(/\+/g, ' '));
        }
        resolve(Object.keys(form).length ? form : { raw: data });
      }
    });
  });
}

function parseUrl(req) {
  return new URL(req.url, `http://${req.headers.host || 'localhost'}`);
}

function createServer(serviceName, handler) {
  return http.createServer(async (req, res) => {
    const started = Date.now();
    req.requestId = req.headers['x-request-id'] || crypto.randomUUID();
    req.context = { serviceName, requestId: req.requestId };

    if (req.method === 'OPTIONS') {
      metrics.record(200, Date.now() - started);
      return json(res, 200, { ok: true, requestId: req.requestId }, { 'X-Request-Id': req.requestId });
    }

    const timer = setTimeout(() => {
      if (!res.headersSent) {
        metrics.recordError();
        logger.error(serviceName, 'Request timeout', { requestId: req.requestId, method: req.method, url: req.url });
        json(res, 504, { error: 'Request timed out', requestId: req.requestId }, { 'X-Request-Id': req.requestId });
      }
    }, APP.requestTimeoutMs);

    try {
      await handler(req, res);
      if (!res.writableEnded) {
        metrics.record(404, Date.now() - started);
        json(res, 404, { error: 'Not found', requestId: req.requestId }, { 'X-Request-Id': req.requestId });
      } else {
        metrics.record(res.statusCode || 200, Date.now() - started);
      }
    } catch (error) {
      metrics.recordError();
      logger.error(serviceName, error.message || 'Unhandled error', { requestId: req.requestId });
      if (!res.headersSent) {
        json(res, 500, { error: error.message || 'Internal server error', requestId: req.requestId }, { 'X-Request-Id': req.requestId });
      }
    } finally {
      clearTimeout(timer);
    }
  });
}

function requestJson({ hostname='localhost', port, path='/', method='GET', headers={}, body=null }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname,
        port,
        path,
        method,
        headers: { 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID(), ...headers },
        timeout: APP.requestTimeoutMs
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: data ? JSON.parse(data) : {} });
          } catch {
            resolve({ status: res.statusCode, data });
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Upstream request timeout')));
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

module.exports = { json, text, parseBody, parseUrl, createServer, requestJson };

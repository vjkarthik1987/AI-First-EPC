const https = require('https');
const { URL } = require('url');
const { createServer, json, parseUrl } = require('../../shared/http');
const { list, write, insert } = require('../../shared/db');
const { SERVICES, APP } = require('../../shared/config');
const { registerOpsRoutes, listen } = require('../../shared/service');
const { emitEvent } = require('../../shared/eventClient');

const DEFAULT_RATES = {
  USD: { EUR: 0.92, INR: 86.9, AED: 3.6725, GBP: 0.78, SGD: 1.34 },
  EUR: { USD: 1.087, INR: 94.4, AED: 3.99, GBP: 0.85, SGD: 1.46 },
  INR: { USD: 0.0115, EUR: 0.0106, AED: 0.0423, GBP: 0.0090, SGD: 0.0154 },
  AED: { USD: 0.2723, EUR: 0.2506, INR: 23.66, GBP: 0.2125, SGD: 0.3647 }
};
const providers = {
  frankfurter: { name: 'Frankfurter', needsKey: false },
  exchangerate_host: { name: 'ExchangeRate.host', needsKey: true },
  openexchangerates: { name: 'Open Exchange Rates', needsKey: true }
};
const pollMs = Math.max(15, Number(process.env.FX_POLL_SECONDS || 300)) * 1000;
const bases = (process.env.FX_BASE_CURRENCIES || 'USD,EUR,GBP,INR').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
const selectedProvider = (process.env.FX_PROVIDER || 'frankfurter').toLowerCase();

function ensureSeed() {
  const rows = list('fx_rates');
  if (!rows.length) {
    const seeded = Object.entries(DEFAULT_RATES).map(([base, rates]) => ({
      id: `fx_${base.toLowerCase()}`,
      base,
      provider: 'seeded',
      asOf: new Date().toISOString(),
      stale: false,
      rates
    }));
    write('fx_rates', seeded);
  }
  if (!list('fx_snapshots').length) write('fx_snapshots', []);
}
ensureSeed();


function getJson(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = https.get({
      protocol: target.protocol,
      hostname: target.hostname,
      path: `${target.pathname}${target.search}`,
      headers: { 'User-Agent': 'ai-first-epc-fx/1.0', 'Accept': 'application/json' },
      timeout: 12000
    }, res => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 3) {
        res.resume();
        return resolve(getJson(new URL(res.headers.location, url).toString(), redirects + 1));
      }
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 400) return reject(new Error(`FX provider returned ${res.statusCode}`));
        try { resolve(JSON.parse(data || '{}')); }
        catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('FX request timed out')));
    req.on('error', reject);
  });
}


async function fetchFrankfurter(base) {
  const data = await getJson(`https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(base)}`);
  if (!data || !data.rates) throw new Error('Frankfurter returned no rates');
  return { provider: 'frankfurter', base, asOf: data.date ? `${data.date}T00:00:00Z` : new Date().toISOString(), rates: data.rates };
}
async function fetchExchangeRateHost(base) {
  const key = process.env.EXCHANGERATE_HOST_KEY || '';
  if (!key) throw new Error('EXCHANGERATE_HOST_KEY missing');
  const data = await getJson(`https://api.exchangerate.host/live?access_key=${encodeURIComponent(key)}&source=${encodeURIComponent(base)}`);
  if (!data || data.success === false || !data.quotes) throw new Error(data?.error?.info || 'ExchangeRate.host returned no rates');
  const rates = {};
  for (const [pair, value] of Object.entries(data.quotes)) rates[pair.replace(base, '')] = value;
  return { provider: 'exchangerate_host', base, asOf: data.timestamp ? new Date(data.timestamp * 1000).toISOString() : new Date().toISOString(), rates };
}
async function fetchOpenExchangeRates(base) {
  const appId = process.env.OPENEXCHANGE_APP_ID || '';
  if (!appId) throw new Error('OPENEXCHANGE_APP_ID missing');
  const data = await getJson(`https://openexchangerates.org/api/latest.json?app_id=${encodeURIComponent(appId)}&base=${encodeURIComponent(base)}`);
  if (!data || !data.rates) throw new Error('Open Exchange Rates returned no rates');
  return { provider: 'openexchangerates', base, asOf: data.timestamp ? new Date(data.timestamp * 1000).toISOString() : new Date().toISOString(), rates: data.rates };
}

async function fetchRates(base) {
  if (selectedProvider === 'openexchangerates') return fetchOpenExchangeRates(base);
  if (selectedProvider === 'exchangerate_host') return fetchExchangeRateHost(base);
  return fetchFrankfurter(base);
}

function upsertRate(record) {
  const rows = list('fx_rates');
  const idx = rows.findIndex(r => r.base === record.base);
  const now = new Date().toISOString();
  const next = { id: idx === -1 ? `fx_${record.base.toLowerCase()}` : rows[idx].id, createdAt: idx === -1 ? now : rows[idx].createdAt, updatedAt: now, stale: false, ...record };
  if (idx === -1) rows.push(next); else rows[idx] = next;
  write('fx_rates', rows);
  insert('fx_snapshots', { base: record.base, provider: record.provider, asOf: record.asOf, rates: record.rates });
  return next;
}
function markStale(err) {
  const rows = list('fx_rates').map(r => ({ ...r, stale: true, lastError: err.message, updatedAt: new Date().toISOString() }));
  write('fx_rates', rows);
}
async function refreshAll(requestId = 'fx-poller') {
  try {
    const refreshed = [];
    for (const base of bases) refreshed.push(upsertRate(await fetchRates(base)));
    await emitEvent('fx.rates.refreshed', { provider: selectedProvider, bases, count: refreshed.length }, requestId);
    return { ok: true, items: refreshed };
  } catch (err) {
    markStale(err);
    await emitEvent('fx.rates.refresh_failed', { provider: selectedProvider, error: err.message }, requestId);
    return { ok: false, error: err.message, items: list('fx_rates') };
  }
}

function convert(from, to, amount) {
  const rates = list('fx_rates');
  const direct = rates.find(r => r.base === from);
  if (from === to) return { from, to, amount, convertedAmount: amount, rate: 1, provider: direct?.provider || 'seeded', asOf: direct?.asOf || new Date().toISOString() };
  if (direct?.rates?.[to]) return { from, to, amount, convertedAmount: +(amount * Number(direct.rates[to])).toFixed(6), rate: Number(direct.rates[to]), provider: direct.provider, asOf: direct.asOf };
  const inverse = rates.find(r => r.base === to);
  if (inverse?.rates?.[from]) {
    const rate = 1 / Number(inverse.rates[from]);
    return { from, to, amount, convertedAmount: +(amount * rate).toFixed(6), rate: +rate.toFixed(8), provider: inverse.provider, asOf: inverse.asOf };
  }
  const usd = rates.find(r => r.base === 'USD');
  if (usd?.rates?.[from] && usd?.rates?.[to]) {
    const rate = Number(usd.rates[to]) / Number(usd.rates[from]);
    return { from, to, amount, convertedAmount: +(amount * rate).toFixed(6), rate: +rate.toFixed(8), provider: usd.provider, asOf: usd.asOf };
  }
  throw new Error(`No FX path for ${from}/${to}`);
}

setTimeout(() => refreshAll(), 1200);
setInterval(() => refreshAll(), pollMs);

const server = createServer('fx', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('fx', req, res, url)) return;
  if (req.method === 'GET' && url.pathname === '/providers') {
    return json(res, 200, { selectedProvider, providers, pollSeconds: pollMs / 1000, bases }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/rates') {
    const base = (url.searchParams.get('base') || 'USD').toUpperCase();
    const row = list('fx_rates').find(r => r.base === base);
    return row ? json(res, 200, row, { 'X-Request-Id': req.requestId }) : json(res, 404, { error: 'Base currency not found' }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/convert') {
    try {
      const from = (url.searchParams.get('from') || 'USD').toUpperCase();
      const to = (url.searchParams.get('to') || APP.defaultCurrency).toUpperCase();
      const amount = Number(url.searchParams.get('amount') || 1);
      return json(res, 200, convert(from, to, amount), { 'X-Request-Id': req.requestId });
    } catch (err) {
      return json(res, 400, { error: err.message }, { 'X-Request-Id': req.requestId });
    }
  }
  if (req.method === 'POST' && url.pathname === '/refresh') {
    const out = await refreshAll(req.requestId);
    return json(res, out.ok ? 200 : 500, out, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/snapshots') {
    return json(res, 200, { items: list('fx_snapshots').slice().reverse().slice(0, 100) }, { 'X-Request-Id': req.requestId });
  }
  return json(res, 404, { error: 'Not found' }, { 'X-Request-Id': req.requestId });
});

listen(server, SERVICES.fx.port, 'fx');

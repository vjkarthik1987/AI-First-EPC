const { createServer, json, parseBody, parseUrl } = require('../../shared/http');
const { list, insert, update, write, ensureDir } = require('../../shared/db');
const { DATA_DIR, SERVICES } = require('../../shared/config');
const { registerOpsRoutes, listen } = require('../../shared/service');
const fs = require('fs');
const path = require('path');

ensureDir(DATA_DIR);
for (const name of ['queue_jobs','dead_letters']) {
  const file = path.join(DATA_DIR, `${name}.json`);
  if (!fs.existsSync(file)) fs.writeFileSync(file, '[]');
}

let processing = false;

function pendingJobs() {
  return list('queue_jobs').filter(j => j.status === 'queued' || j.status === 'retry').sort((a,b)=>new Date(a.createdAt)-new Date(b.createdAt));
}

function appendEvent(job) {
  const events = list('event_stream');
  events.push({
    id: job.id,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    type: job.type || 'system.event',
    payload: job.payload || {},
    requestId: job.requestId || ''
  });
  write('event_stream', events);
}

async function processOne(job) {
  update('queue_jobs', job.id, { status: 'processing', startedAt: new Date().toISOString() });
  try {
    if ((job.topic || 'event-stream') === 'event-stream') appendEvent(job);
    update('queue_jobs', job.id, { status: 'processed', processedAt: new Date().toISOString() });
  } catch (error) {
    const attempts = (job.attempts || 0) + 1;
    const next = { attempts, lastError: error.message, updatedAt: new Date().toISOString() };
    if (attempts >= (job.maxAttempts || 3)) {
      update('queue_jobs', job.id, { ...next, status: 'dead', deadAt: new Date().toISOString() });
      insert('dead_letters', { originalJobId: job.id, topic: job.topic, type: job.type, payload: job.payload, requestId: job.requestId, error: error.message });
    } else {
      update('queue_jobs', job.id, { ...next, status: 'retry' });
    }
  }
}

async function drain() {
  if (processing) return;
  processing = true;
  try {
    const jobs = pendingJobs().slice(0, 25);
    for (const job of jobs) await processOne(job);
  } finally {
    processing = false;
  }
}
setInterval(drain, 1000);

const server = createServer('queue', async (req,res)=>{
  const url = parseUrl(req);
  if (registerOpsRoutes('queue', req, res, url)) return;

  if (req.method === 'POST' && url.pathname === '/enqueue') {
    const body = await parseBody(req);
    const job = insert('queue_jobs', {
      topic: body.topic || 'event-stream',
      type: body.type || 'system.event',
      payload: body.payload || {},
      requestId: body.requestId || req.requestId,
      status: 'queued',
      attempts: 0,
      maxAttempts: Number(body.maxAttempts || 3)
    });
    setImmediate(drain);
    return json(res, 201, job, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'GET' && url.pathname === '/jobs') {
    return json(res, 200, { items: list('queue_jobs').slice().reverse().slice(0, 500) }, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'GET' && url.pathname === '/stats') {
    const jobs = list('queue_jobs');
    const dead = list('dead_letters');
    return json(res, 200, {
      totals: {
        queued: jobs.filter(j => j.status === 'queued').length,
        processing: jobs.filter(j => j.status === 'processing').length,
        retry: jobs.filter(j => j.status === 'retry').length,
        processed: jobs.filter(j => j.status === 'processed').length,
        dead: jobs.filter(j => j.status === 'dead').length,
        deadLetters: dead.length
      }
    }, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname.startsWith('/jobs/') && url.pathname.endsWith('/retry')) {
    const id = url.pathname.split('/')[2];
    const job = update('queue_jobs', id, { status: 'retry', attempts: 0, lastError: '' });
    if (!job) return json(res, 404, { error: 'Job not found' }, { 'X-Request-Id': req.requestId });
    setImmediate(drain);
    return json(res, 200, job, { 'X-Request-Id': req.requestId });
  }

  return json(res, 404, { error: 'Not found' }, { 'X-Request-Id': req.requestId });
});

listen(server, SERVICES.queue.port, 'queue');

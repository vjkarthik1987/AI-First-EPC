const { createServer, json, parseBody, parseUrl, text } = require('../../shared/http');
const { list, insert } = require('../../shared/db');
const { SERVICES } = require('../../shared/config');
const { registerOpsRoutes, listen } = require('../../shared/service');

const clients = new Set();

function send(client, event) {
  client.write(`data: ${JSON.stringify(event)}\n\n`);
}

const server = createServer('eventbus', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('eventbus', req, res, url)) return;

  if (req.method === 'GET' && url.pathname === '/events') {
    return json(res, 200, { items: list('event_stream').slice().reverse().slice(0, 200) }, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/events') {
    const body = await parseBody(req);
    const event = insert('event_stream', {
      type: body.type || 'system.event',
      payload: body.payload || {},
      requestId: body.requestId || req.requestId
    });
    for (const client of clients) send(client, event);
    return json(res, 201, event, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'GET' && url.pathname === '/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'X-Request-Id': req.requestId
    });
    res.write(`data: ${JSON.stringify({ type: 'stream.connected', at: new Date().toISOString() })}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  return text(res, 404, 'Not found', 'text/plain', { 'X-Request-Id': req.requestId });
});

listen(server, SERVICES.eventbus.port, 'eventbus');

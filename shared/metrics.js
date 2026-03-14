const state = {
  startedAt: Date.now(),
  requestsTotal: 0,
  responsesByStatus: {},
  errorsTotal: 0
};

function record(statusCode, durationMs) {
  state.requestsTotal += 1;
  state.responsesByStatus[statusCode] = (state.responsesByStatus[statusCode] || 0) + 1;
  state.lastDurationMs = durationMs;
}

function recordError() {
  state.errorsTotal += 1;
}

function snapshot(service) {
  return {
    service,
    uptimeSeconds: Math.floor((Date.now() - state.startedAt) / 1000),
    requestsTotal: state.requestsTotal,
    errorsTotal: state.errorsTotal,
    lastDurationMs: state.lastDurationMs || 0,
    responsesByStatus: state.responsesByStatus
  };
}

function prometheus(service) {
  const snap = snapshot(service);
  const rows = [
    `service_uptime_seconds{service="${service}"} ${snap.uptimeSeconds}`,
    `service_requests_total{service="${service}"} ${snap.requestsTotal}`,
    `service_errors_total{service="${service}"} ${snap.errorsTotal}`,
    `service_last_duration_ms{service="${service}"} ${snap.lastDurationMs}`
  ];
  for (const [status, count] of Object.entries(snap.responsesByStatus)) {
    rows.push(`service_responses_total{service="${service}",status="${status}"} ${count}`);
  }
  return rows.join('\n') + '\n';
}

module.exports = { record, recordError, snapshot, prometheus };

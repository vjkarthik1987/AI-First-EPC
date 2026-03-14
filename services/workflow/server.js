
const { createServer, json, parseBody, parseUrl } = require('../../shared/http');
const { listen, registerOpsRoutes } = require('../../shared/service');
const { list, insert, update, getById } = require('../../shared/db');
const { SERVICES } = require('../../shared/config');

function nowIso() {
  return new Date().toISOString();
}

function resolveApprovalMatrix(entityType, amount) {
  const rows = list('approval_matrices')
    .filter((x) => x.entityType === entityType && x.status === 'active')
    .sort((a, b) => Number(a.minValue || 0) - Number(b.minValue || 0));
  return rows.find((x) => Number(amount || 0) >= Number(x.minValue || 0) && Number(amount || 0) <= Number(x.maxValue || Number.MAX_SAFE_INTEGER))
    || rows[rows.length - 1]
    || null;
}

function buildSteps(definition, context) {
  const steps = (definition.steps || []).map((s, idx) => ({
    id: `${definition.id}_step_${idx + 1}`,
    name: s.name,
    type: s.type || 'approval',
    assignedRole: s.assignedRole || '',
    status: idx === 0 ? 'pending' : 'queued',
    dueHours: Number(s.dueHours || 24),
    dueAt: new Date(Date.now() + Number(s.dueHours || 24) * 60 * 60 * 1000).toISOString(),
    condition: s.condition || '',
    notes: s.notes || ''
  }));

  const matrix = context && context.entityType ? resolveApprovalMatrix(context.entityType, context.amount) : null;
  if (matrix && steps.length) {
    steps[0].assignedRole = matrix.approverRole || steps[0].assignedRole;
  }
  return steps;
}

function calcSlaStatus(step) {
  if (!step || !step.dueAt) return 'n/a';
  const now = Date.now();
  const dueAt = new Date(step.dueAt).getTime();
  if (step.status === 'approved' || step.status === 'completed') return 'met';
  if (now > dueAt) return 'breached';
  return 'on_track';
}

function escalateInstance(instance) {
  const escalations = list('escalation_rules').filter((x) => x.entityType === instance.entityType && x.status === 'active');
  const current = (instance.steps || []).find((s) => s.status === 'pending');
  if (!current) return instance;

  const overdueHours = (Date.now() - new Date(current.dueAt).getTime()) / (1000 * 60 * 60);
  const rule = escalations.find((x) => overdueHours >= Number(x.afterHours || 999999));
  if (!rule) return instance;

  current.escalated = true;
  current.escalatedToRole = rule.escalateToRole;
  current.notes = [current.notes, `Escalated to ${rule.escalateToRole} after ${rule.afterHours}h`].filter(Boolean).join(' | ');
  update('workflow_instances', instance.id, { steps: instance.steps });
  return instance;
}

const server = createServer('workflow', async (req, res) => {
  const url = parseUrl(req);
  if (registerOpsRoutes('workflow', req, res, url)) return;

  if (req.method === 'GET' && url.pathname === '/definitions') {
    return json(res, 200, { items: list('workflow_definitions') }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/matrices') {
    return json(res, 200, { items: list('approval_matrices') }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/escalations') {
    return json(res, 200, { items: list('escalation_rules') }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/slas') {
    return json(res, 200, { items: list('sla_rules') }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'GET' && url.pathname === '/instances') {
    const items = list('workflow_instances').map((x) => ({
      ...x,
      currentStep: (x.steps || []).find((s) => s.status === 'pending') || null,
      completedSteps: (x.steps || []).filter((s) => s.status === 'approved' || s.status === 'completed').length,
      totalSteps: (x.steps || []).length
    }));
    return json(res, 200, { items }, { 'X-Request-Id': req.requestId });
  }

  if (req.method === 'POST' && url.pathname === '/definitions') {
    const body = await parseBody(req);
    const row = insert('workflow_definitions', {
      name: body.name,
      triggerEvent: body.triggerEvent,
      entityType: body.entityType,
      status: body.status || 'active',
      steps: body.steps || [],
      createdAt: nowIso()
    });
    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/matrices') {
    const body = await parseBody(req);
    const row = insert('approval_matrices', {
      name: body.name,
      entityType: body.entityType,
      minValue: Number(body.minValue || 0),
      maxValue: Number(body.maxValue || 999999999),
      approverRole: body.approverRole,
      status: body.status || 'active'
    });
    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/escalations') {
    const body = await parseBody(req);
    const row = insert('escalation_rules', {
      name: body.name,
      entityType: body.entityType,
      afterHours: Number(body.afterHours || 48),
      escalateToRole: body.escalateToRole,
      status: body.status || 'active'
    });
    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/slas') {
    const body = await parseBody(req);
    const row = insert('sla_rules', {
      name: body.name,
      entityType: body.entityType,
      targetHours: Number(body.targetHours || 24),
      status: body.status || 'active'
    });
    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/start') {
    const body = await parseBody(req);
    const definition = list('workflow_definitions').find((w) =>
      w.status === 'active' &&
      w.triggerEvent === body.triggerEvent &&
      w.entityType === body.entityType
    );
    if (!definition) return json(res, 404, { error: 'No active workflow definition found' }, { 'X-Request-Id': req.requestId });

    const steps = buildSteps(definition, {
      entityType: body.entityType,
      amount: body.amount || 0
    });

    const row = insert('workflow_instances', {
      workflowDefinitionId: definition.id,
      entityType: body.entityType,
      entityId: body.entityId,
      triggerEvent: body.triggerEvent,
      startedBy: body.startedBy || 'system',
      status: 'in_progress',
      steps,
      createdAt: nowIso()
    });

    return json(res, 201, row, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/approve-step') {
    const body = await parseBody(req);
    const instance = getById('workflow_instances', body.instanceId);
    if (!instance) return json(res, 404, { error: 'Workflow instance not found' }, { 'X-Request-Id': req.requestId });

    const steps = instance.steps || [];
    const index = steps.findIndex((s) => s.id === body.stepId);
    if (index === -1) return json(res, 404, { error: 'Step not found' }, { 'X-Request-Id': req.requestId });

    steps[index].status = 'approved';
    steps[index].approvedBy = body.approvedBy || 'approver@example.com';
    steps[index].approvedAt = nowIso();

    const next = steps[index + 1];
    if (next && next.status === 'queued') next.status = 'pending';

    const complete = steps.every((s) => s.status === 'approved' || s.status === 'completed');
    const updated = update('workflow_instances', instance.id, {
      steps,
      status: complete ? 'completed' : 'in_progress',
      completedAt: complete ? nowIso() : instance.completedAt || ''
    });
    return json(res, 200, updated, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/tick-escalations') {
    const items = list('workflow_instances').map(escalateInstance);
    return json(res, 200, { items }, { 'X-Request-Id': req.requestId });
  }
  if (req.method === 'POST' && url.pathname === '/sla-dashboard') {
    const items = list('workflow_instances').map((x) => {
      const current = (x.steps || []).find((s) => s.status === 'pending') || null;
      return {
        instanceId: x.id,
        entityType: x.entityType,
        entityId: x.entityId,
        status: x.status,
        currentStep: current ? current.name : '',
        assignedRole: current ? (current.escalatedToRole || current.assignedRole) : '',
        slaStatus: current ? calcSlaStatus(current) : 'met',
        dueAt: current ? current.dueAt : ''
      };
    });
    return json(res, 200, { items }, { 'X-Request-Id': req.requestId });
  }

  return json(res, 404, { error: 'Not found' }, { 'X-Request-Id': req.requestId });
});

listen(server, SERVICES.workflow.port, 'workflow');

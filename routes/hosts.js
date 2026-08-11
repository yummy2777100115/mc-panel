const { hostSchema, hostUpdateSchema } = require('../security/validation');
const { sendError } = require('../middleware/errors');

function parseHostId(req, res) {
  const hostId = Number(req.params.id);
  if (!Number.isInteger(hostId) || hostId < 1) {
    sendError(res, 400, 'INVALID_HOST_ID', 'Invalid host identifier');
    return null;
  }
  return hostId;
}

function publicHost(host) {
  return {
    id: host.id,
    name: host.name,
    address: host.address,
    port: host.port,
    username: host.username,
    keyConfigured: Boolean(host.keyPath),
  };
}

function parseHostInput(req, res, schema = hostSchema) {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    sendError(res, 400, 'INVALID_HOST', 'Invalid host configuration');
    return null;
  }
  return parsed.data;
}

function registerHostRoutes(app, { storage, sshService, auditService }) {
  app.get('/api/hosts', (req, res) => {
    res.json({ hosts: storage.hosts.list().map(publicHost) });
  });

  app.post('/api/hosts', (req, res) => {
    const input = parseHostInput(req, res);
    if (!input) return undefined;
    const host = storage.hosts.create(input);
    auditService.record({
      adminId: req.session.adminId,
      hostId: host.id,
      action: 'host.create',
      outcome: 'success',
      detail: { target: host.name },
    });
    return res.status(201).json({ host: publicHost(host) });
  });

  app.put('/api/hosts/:id', (req, res) => {
    const hostId = parseHostId(req, res);
    if (!hostId) return undefined;
    const existingHost = storage.hosts.findById(hostId);
    if (!existingHost) return sendError(res, 404, 'HOST_NOT_FOUND', 'Host not found');
    const input = parseHostInput(req, res, hostUpdateSchema);
    if (!input) return undefined;
    const host = storage.hosts.update(hostId, {
      ...input,
      keyPath: input.keyPath ?? existingHost.keyPath,
    });
    auditService.record({
      adminId: req.session.adminId,
      hostId: host.id,
      action: 'host.update',
      outcome: 'success',
      detail: { target: host.name },
    });
    return res.json({ host: publicHost(host) });
  });

  app.delete('/api/hosts/:id', (req, res) => {
    const hostId = parseHostId(req, res);
    if (!hostId) return undefined;
    const host = storage.hosts.findById(hostId);
    if (!host || !storage.hosts.delete(hostId)) {
      return sendError(res, 404, 'HOST_NOT_FOUND', 'Host not found');
    }
    auditService.record({
      adminId: req.session.adminId,
      hostId,
      action: 'host.delete',
      outcome: 'success',
      detail: { target: host.name },
    });
    return res.status(204).end();
  });

  app.post('/api/hosts/:id/check', async (req, res, next) => {
    try {
      const hostId = parseHostId(req, res);
      if (!hostId) return undefined;
      const host = storage.hosts.findById(hostId);
      if (!host) return sendError(res, 404, 'HOST_NOT_FOUND', 'Host not found');

      const result = await sshService.execute(host, 'printf READY');
      if (result.code !== 0 || result.stdout !== 'READY') {
        auditService.record({
          adminId: req.session.adminId,
          hostId: host.id,
          action: 'host.check',
          outcome: 'failure',
          detail: { target: host.name, errorCode: 'SSH_CHECK_FAILED' },
        });
        return sendError(res, 502, 'SSH_CHECK_FAILED', 'SSH connection check failed');
      }
      auditService.record({
        adminId: req.session.adminId,
        hostId: host.id,
        action: 'host.check',
        outcome: 'success',
        detail: { target: host.name },
      });
      return res.json({ ok: true, status: 'connected' });
    } catch (error) {
      if (error.code?.startsWith('SSH_')) {
        return sendError(res, 502, error.code, error.message);
      }
      return next(error);
    }
  });
}

module.exports = { registerHostRoutes };

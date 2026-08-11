const { collectMetrics } = require('../services/monitor');
const { buildDashboard, DAY_MS } = require('../services/dashboard');
const { sendError } = require('../middleware/errors');

function findHost(req, res, storage) {
  const hostId = Number(req.params.hostId);
  if (!Number.isInteger(hostId) || hostId < 1) {
    sendError(res, 400, 'INVALID_HOST_ID', 'Invalid host identifier');
    return null;
  }
  const host = storage.hosts.findById(hostId);
  if (!host) {
    sendError(res, 404, 'HOST_NOT_FOUND', 'Host not found');
    return null;
  }
  return host;
}

function sendOperationError(error, res, next) {
  if (error.code === 'MINECRAFT_ACTION_UNSUPPORTED' || error.code === 'MINECRAFT_INPUT_INVALID') {
    return sendError(res, 400, error.code, error.message);
  }
  if (error.code?.startsWith('SSH_') || error.code?.startsWith('METRICS_')) {
    return sendError(res, 502, error.code, error.message);
  }
  return next(error);
}

function registerOperationsRoutes(app, {
  storage,
  sshService,
  minecraft,
  clock,
  auditService,
}) {
  const minecraftStartsInProgress = new Set();

  app.get('/api/hosts/:hostId/metrics', async (req, res, next) => {
    try {
      const host = findHost(req, res, storage);
      if (!host) return undefined;
      const metrics = await collectMetrics(sshService, host, { clock });
      return res.json({ metrics });
    } catch (error) {
      return sendOperationError(error, res, next);
    }
  });

  app.get('/api/hosts/:hostId/apps/minecraft/status', async (req, res, next) => {
    try {
      const host = findHost(req, res, storage);
      if (!host) return undefined;
      const result = await sshService.execute(host, minecraft.statusCommand);
      return res.json({ online: result.code === 0 && result.stdout === 'ONLINE' });
    } catch (error) {
      return sendOperationError(error, res, next);
    }
  });

  app.get('/api/hosts/:hostId/apps/minecraft/logs', async (req, res, next) => {
    try {
      const host = findHost(req, res, storage);
      if (!host) return undefined;
      const result = await sshService.execute(host, minecraft.logCommand);
      if (result.code !== 0) {
        return sendError(res, 502, 'MINECRAFT_LOG_FAILED', 'Unable to read Minecraft log');
      }
      return res.json({ log: result.stdout });
    } catch (error) {
      return sendOperationError(error, res, next);
    }
  });

  app.post('/api/hosts/:hostId/apps/minecraft/actions', async (req, res, next) => {
    let host;
    let operation;
    let startLockHeld = false;
    try {
      host = findHost(req, res, storage);
      if (!host) return undefined;
      operation = minecraft.action(req.body.action, req.body);
      if (operation.auditDetail === 'start') {
        if (minecraftStartsInProgress.has(host.id)) {
          auditService.record({
            adminId: req.session.adminId,
            hostId: host.id,
            action: 'minecraft.action',
            outcome: 'failure',
            detail: { action: operation.auditDetail, errorCode: 'MINECRAFT_START_IN_PROGRESS' },
          });
          return sendError(res, 409, 'MINECRAFT_START_IN_PROGRESS', 'Minecraft is starting');
        }
        minecraftStartsInProgress.add(host.id);
        startLockHeld = true;
        const status = await sshService.execute(host, minecraft.statusCommand);
        if (status.code === 0 && status.stdout === 'ONLINE') {
          auditService.record({
            adminId: req.session.adminId,
            hostId: host.id,
            action: 'minecraft.action',
            outcome: 'failure',
            detail: { action: operation.auditDetail, errorCode: 'MINECRAFT_ALREADY_RUNNING' },
          });
          return sendError(res, 409, 'MINECRAFT_ALREADY_RUNNING', 'Minecraft is already running');
        }
      }
      const result = await sshService.execute(host, operation.command);
      if (result.code !== 0) {
        auditService.record({
          adminId: req.session.adminId,
          hostId: host.id,
          action: 'minecraft.action',
          outcome: 'failure',
          detail: { action: operation.auditDetail, errorCode: 'MINECRAFT_ACTION_FAILED' },
        });
        return sendError(res, 502, 'MINECRAFT_ACTION_FAILED', 'Minecraft action failed');
      }
      auditService.record({
        adminId: req.session.adminId,
        hostId: host.id,
        action: 'minecraft.action',
        outcome: 'success',
        detail: { action: operation.auditDetail },
      });
      return res.json({
        ok: true,
        action: operation.auditDetail,
        output: result.stdout,
      });
    } catch (error) {
      if (host) {
        auditService.record({
          adminId: req.session.adminId,
          hostId: host.id,
          action: 'minecraft.action',
          outcome: 'failure',
          detail: {
            action: operation?.auditDetail || req.body.action,
            errorCode: error.code || 'INTERNAL_ERROR',
          },
        });
      }
      return sendOperationError(error, res, next);
    } finally {
      if (startLockHeld && host) minecraftStartsInProgress.delete(host.id);
    }
  });

  app.get('/api/hosts/:hostId/dashboard', async (req, res, next) => {
    try {
      if (req.query.window !== '24h') {
        return sendError(
          res,
          400,
          'INVALID_DASHBOARD_WINDOW',
          'Dashboard window must be 24h',
        );
      }
      const host = findHost(req, res, storage);
      if (!host) return undefined;
      const dashboard = await buildDashboard({
        storage,
        sshService,
        minecraft,
        host,
        clock,
        windowMs: DAY_MS,
      });
      return res.json(dashboard);
    } catch (error) {
      return sendOperationError(error, res, next);
    }
  });
}

module.exports = { registerOperationsRoutes };

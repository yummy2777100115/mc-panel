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

function handleBackupError(error, res, next) {
  if (error.code === 'BACKUP_NAME_INVALID') {
    return sendError(res, 400, error.code, error.message);
  }
  if (error.code?.startsWith('BACKUP_') || error.code?.startsWith('SSH_')) {
    return sendError(res, 502, error.code, error.message);
  }
  return next(error);
}

function registerBackupRoutes(app, {
  storage,
  backupService,
  auditService,
}) {
  app.post('/api/hosts/:hostId/apps/minecraft/backups', async (req, res, next) => {
    const host = findHost(req, res, storage);
    if (!host) return undefined;
    try {
      const filename = await backupService.create(host);
      auditService.record({
        adminId: req.session.adminId,
        hostId: host.id,
        action: 'backup.create',
        outcome: 'success',
        detail: { filename },
      });
      return res.status(201).json({ ok: true, filename });
    } catch (error) {
      auditService.record({
        adminId: req.session.adminId,
        hostId: host.id,
        action: 'backup.create',
        outcome: 'failure',
        detail: { errorCode: error.code || 'INTERNAL_ERROR' },
      });
      return handleBackupError(error, res, next);
    }
  });

  app.get('/api/hosts/:hostId/apps/minecraft/backups', async (req, res, next) => {
    try {
      const host = findHost(req, res, storage);
      if (!host) return undefined;
      return res.json({ backups: await backupService.list(host) });
    } catch (error) {
      return handleBackupError(error, res, next);
    }
  });

  app.get('/api/hosts/:hostId/apps/minecraft/backups/:filename', async (req, res, next) => {
    const host = findHost(req, res, storage);
    if (!host) return undefined;
    try {
      const remote = await backupService.openReadStream(host, req.params.filename);
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Content-Disposition', `attachment; filename="${req.params.filename}"`);
      remote.stream.on('error', (error) => {
        remote.close();
        if (!res.headersSent) next(error);
        else res.destroy(error);
      });
      remote.stream.on('end', () => remote.close());
      auditService.record({
        adminId: req.session.adminId,
        hostId: host.id,
        action: 'backup.download',
        outcome: 'success',
        detail: { filename: req.params.filename },
      });
      return remote.stream.pipe(res);
    } catch (error) {
      return handleBackupError(error, res, next);
    }
  });
}

module.exports = { registerBackupRoutes };

const { z } = require('zod');
const { hashPassword, verifyPassword } = require('../security/passwords');
const { requireAuth } = require('../middleware/auth');
const { sendError } = require('../middleware/errors');

const credentialsSchema = z.object({
  username: z.string().regex(/^[A-Za-z0-9_-]{3,32}$/),
  password: z.string().min(8).max(128),
}).strict();

function parseCredentials(req, res) {
  const parsed = credentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    sendError(res, 400, 'INVALID_INPUT', 'Invalid username or password format');
    return null;
  }
  return parsed.data;
}

function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => (error ? reject(error) : resolve()));
  });
}

function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((error) => (error ? reject(error) : resolve()));
  });
}

function registerAuthRoutes(app, { storage, loginLimiter, auditService }) {
  app.get('/api/setup', (req, res) => {
    res.json({ required: storage.admins.count() === 0 });
  });

  app.post('/api/setup', async (req, res, next) => {
    try {
      if (storage.admins.count() > 0) {
        return sendError(res, 409, 'SETUP_COMPLETE', 'Administrator already configured');
      }
      const credentials = parseCredentials(req, res);
      if (!credentials) return undefined;

      const passwordHash = await hashPassword(credentials.password);
      const admin = storage.admins.create({
        username: credentials.username,
        passwordHash,
      });
      auditService.record({
        adminId: admin.id,
        action: 'auth.setup',
        outcome: 'success',
        detail: { target: admin.username },
      });
      return res.status(201).json({ ok: true, username: admin.username });
    } catch (error) {
      if (error.code === 'SETUP_COMPLETE') {
        return sendError(res, 409, 'SETUP_COMPLETE', 'Administrator already configured');
      }
      return next(error);
    }
  });

  app.post('/api/login', loginLimiter, async (req, res, next) => {
    try {
      const credentials = parseCredentials(req, res);
      if (!credentials) return undefined;

      const admin = storage.admins.findByUsername(credentials.username);
      const valid = admin
        ? await verifyPassword(credentials.password, admin.passwordHash)
        : false;
      if (!valid) {
        auditService.record({
          adminId: admin?.id || null,
          action: 'auth.login',
          outcome: 'failure',
          detail: { target: credentials.username, errorCode: 'INVALID_CREDENTIALS' },
        });
        return sendError(res, 401, 'INVALID_CREDENTIALS', 'Invalid credentials');
      }

      await regenerateSession(req);
      req.session.adminId = admin.id;
      req.session.username = admin.username;
      await saveSession(req);
      auditService.record({
        adminId: admin.id,
        action: 'auth.login',
        outcome: 'success',
        detail: { target: admin.username },
      });
      return res.json({ ok: true, username: admin.username });
    } catch (error) {
      return next(error);
    }
  });

  app.post('/api/logout', requireAuth, (req, res, next) => {
    auditService.record({
      adminId: req.session.adminId,
      action: 'auth.logout',
      outcome: 'success',
      detail: { target: req.session.username },
    });
    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie('connect.sid');
      return res.json({ ok: true });
    });
  });

  app.get('/api/session', requireAuth, (req, res) => {
    res.json({ ok: true, username: req.session.username });
  });
}

module.exports = { registerAuthRoutes };

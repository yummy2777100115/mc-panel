const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { openDatabase } = require('./storage/database');
const { SqliteSessionStore } = require('./storage/session-store');
const { requireAuth } = require('./middleware/auth');
const { registerAuthRoutes } = require('./routes/auth');
const { registerHostRoutes } = require('./routes/hosts');
const { SshService } = require('./services/ssh');
const { createMinecraftAdapter } = require('./apps/minecraft');
const { registerOperationsRoutes } = require('./routes/api');
const runtimeConfig = require('./config');
const { AuditService } = require('./services/audit');
const { BackupService } = require('./services/backups');
const { registerAuditRoutes } = require('./routes/audits');
const { registerBackupRoutes } = require('./routes/backups');
const { requireSameOrigin } = require('./middleware/same-origin');
const { createMetricSampler } = require('./services/metric-sampler');

const SECRET_FILE = path.join(__dirname, '.session_secret');

function resolveSessionSecret(providedSecret, { production = false } = {}) {
  if (providedSecret) {
    if (providedSecret.length < 32) {
      throw new Error('SESSION_SECRET must be at least 32 characters');
    }
    return providedSecret;
  }

  if (production) {
    throw new Error('SESSION_SECRET must be at least 32 characters in production');
  }

  try {
    const storedSecret = fs.readFileSync(SECRET_FILE, 'utf8').trim();
    if (storedSecret) return storedSecret;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const generatedSecret = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(SECRET_FILE, generatedSecret);
  return generatedSecret;
}

function createApp(overrides = {}) {
  const app = express();
  const production = overrides.production ?? process.env.NODE_ENV === 'production';
  const databaseFilename = overrides.databaseFilename
    || process.env.DATABASE_FILE
    || path.join(__dirname, 'data', 'panel.db');
  const sessionSecret = resolveSessionSecret(
    overrides.sessionSecret || process.env.SESSION_SECRET,
    { production },
  );
  const storage = openDatabase(databaseFilename);
  const sshService = overrides.sshService || new SshService();
  const clock = overrides.clock || (() => new Date());
  const minecraft = createMinecraftAdapter(overrides.minecraftConfig || {
    mcPath: runtimeConfig.mcPath,
    startScript: runtimeConfig.startScript,
    screen: runtimeConfig.screen,
    forgeVer: runtimeConfig.forgeVer,
    logLines: runtimeConfig.logLines,
  });
  const auditService = new AuditService({ storage, clock });
  const backupService = new BackupService({
    sshService,
    mcPath: overrides.minecraftConfig?.mcPath || runtimeConfig.mcPath,
    backupDir: overrides.backupDir || runtimeConfig.backupDir,
    clock,
  });
  const metricSampler = overrides.metricSampler || createMetricSampler({
    storage,
    sshService,
    collector: overrides.metricCollector,
    clock,
  });
  const secureCookies = overrides.secureCookies
    ?? production;

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: null,
      },
    },
  }));
  app.use(express.json({ limit: '32kb' }));
  app.use('/api', requireSameOrigin);
  app.use('/api', rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: overrides.apiRateLimit ?? 300,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        error: { code: 'API_RATE_LIMITED', message: 'Too many API requests' },
      });
    },
  }));
  app.use(session({
    store: new SqliteSessionStore({ client: storage.db }),
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      maxAge: 24 * 60 * 60 * 1000,
      httpOnly: true,
      sameSite: 'strict',
      secure: secureCookies,
    },
  }));
  app.use(express.static(path.join(__dirname, 'public')));

  app.locals.storage = storage;
  app.locals.startServices = () => metricSampler.start();
  app.locals.close = () => {
    metricSampler.stop();
    storage.close();
  };

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, service: 'mc-panel' });
  });

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    handler: (req, res) => {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many login attempts' },
      });
    },
  });
  registerAuthRoutes(app, { storage, loginLimiter, auditService });

  app.use('/api', requireAuth);
  registerHostRoutes(app, { storage, sshService, auditService });
  registerOperationsRoutes(app, {
    storage,
    sshService,
    minecraft,
    clock,
    auditService,
  });
  registerBackupRoutes(app, { storage, backupService, auditService });
  registerAuditRoutes(app, { storage });

  app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    console.error('[request-error]', error);
    return res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred' },
    });
  });

  return app;
}

module.exports = { createApp };

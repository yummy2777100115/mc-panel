const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

function ensureParentDirectory(filename) {
  if (filename === ':memory:') return;
  fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
}

function openDatabase(filename) {
  ensureParentDirectory(filename);
  const db = new Database(filename);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS hosts (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      port INTEGER NOT NULL,
      username TEXT NOT NULL,
      key_path TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_events (
      id INTEGER PRIMARY KEY,
      admin_id INTEGER,
      host_id INTEGER,
      action TEXT NOT NULL,
      outcome TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS metric_samples (
      id INTEGER PRIMARY KEY,
      host_id INTEGER NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('success', 'failure')),
      cpu_percent REAL,
      memory_used_mb INTEGER,
      memory_total_mb INTEGER,
      disk_percent REAL,
      load_1 REAL,
      uptime_seconds INTEGER,
      error_code TEXT,
      collected_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_metric_samples_host_time
      ON metric_samples(host_id, collected_at);
    CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
  `);

  const countAdmins = db.prepare('SELECT COUNT(*) AS count FROM admins');
  const insertAdmin = db.prepare(`
    INSERT INTO admins (username, password_hash, created_at)
    VALUES (@username, @passwordHash, @createdAt)
  `);
  const findAdminByUsername = db.prepare(`
    SELECT id, username, password_hash AS passwordHash, created_at AS createdAt
    FROM admins
    WHERE username = ?
  `);
  const insertHost = db.prepare(`
    INSERT INTO hosts (name, address, port, username, key_path, created_at, updated_at)
    VALUES (@name, @address, @port, @username, @keyPath, @createdAt, @updatedAt)
  `);
  const selectHostById = db.prepare(`
    SELECT id, name, address, port, username, key_path AS keyPath,
      created_at AS createdAt, updated_at AS updatedAt
    FROM hosts WHERE id = ?
  `);
  const selectHosts = db.prepare(`
    SELECT id, name, address, port, username, key_path AS keyPath,
      created_at AS createdAt, updated_at AS updatedAt
    FROM hosts ORDER BY id
  `);
  const updateHost = db.prepare(`
    UPDATE hosts
    SET name = @name, address = @address, port = @port, username = @username,
      key_path = @keyPath, updated_at = @updatedAt
    WHERE id = @id
  `);
  const deleteHost = db.prepare('DELETE FROM hosts WHERE id = ?');
  const insertAudit = db.prepare(`
    INSERT INTO audit_events (admin_id, host_id, action, outcome, detail, created_at)
    VALUES (@adminId, @hostId, @action, @outcome, @detail, @createdAt)
  `);
  const selectAudits = db.prepare(`
    SELECT id, admin_id AS adminId, host_id AS hostId, action, outcome, detail, created_at AS createdAt
    FROM audit_events ORDER BY id DESC LIMIT ?
  `);
  const selectAuditsForHost = db.prepare(`
    SELECT id, admin_id AS adminId, host_id AS hostId, action, outcome, detail, created_at AS createdAt
    FROM audit_events
    WHERE host_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `);
  const insertMetricSuccess = db.prepare(`
    INSERT INTO metric_samples (
      host_id, status, cpu_percent, memory_used_mb, memory_total_mb,
      disk_percent, load_1, uptime_seconds, error_code, collected_at
    ) VALUES (
      @hostId, 'success', @cpuPercent, @memoryUsedMb, @memoryTotalMb,
      @diskUsedPercent, @load1, @uptimeSeconds, NULL, @collectedAt
    )
  `);
  const insertMetricFailure = db.prepare(`
    INSERT INTO metric_samples (
      host_id, status, cpu_percent, memory_used_mb, memory_total_mb,
      disk_percent, load_1, uptime_seconds, error_code, collected_at
    ) VALUES (
      @hostId, 'failure', NULL, NULL, NULL, NULL, NULL, NULL, @errorCode, @collectedAt
    )
  `);
  const selectMetricById = db.prepare(`
    SELECT id, host_id AS hostId, status, cpu_percent AS cpuPercent,
      memory_used_mb AS memoryUsedMb, memory_total_mb AS memoryTotalMb,
      disk_percent AS diskUsedPercent, load_1 AS load1, uptime_seconds AS uptimeSeconds,
      error_code AS errorCode, collected_at AS collectedAt
    FROM metric_samples WHERE id = ?
  `);
  const selectMetricsSince = db.prepare(`
    SELECT id, host_id AS hostId, status, cpu_percent AS cpuPercent,
      memory_used_mb AS memoryUsedMb, memory_total_mb AS memoryTotalMb,
      disk_percent AS diskUsedPercent, load_1 AS load1, uptime_seconds AS uptimeSeconds,
      error_code AS errorCode, collected_at AS collectedAt
    FROM metric_samples
    WHERE host_id = ? AND collected_at >= ?
    ORDER BY collected_at, id
  `);
  const selectLatestMetricSuccess = db.prepare(`
    SELECT id, host_id AS hostId, status, cpu_percent AS cpuPercent,
      memory_used_mb AS memoryUsedMb, memory_total_mb AS memoryTotalMb,
      disk_percent AS diskUsedPercent, load_1 AS load1, uptime_seconds AS uptimeSeconds,
      error_code AS errorCode, collected_at AS collectedAt
    FROM metric_samples
    WHERE host_id = ? AND status = 'success'
    ORDER BY collected_at DESC, id DESC
    LIMIT 1
  `);
  const pruneMetricSamples = db.prepare('DELETE FROM metric_samples WHERE collected_at < ?');
  const createOnlyAdmin = db.transaction(({ username, passwordHash }) => {
    if (countAdmins.get().count > 0) {
      const error = new Error('Administrator already configured');
      error.code = 'SETUP_COMPLETE';
      throw error;
    }
    const createdAt = new Date().toISOString();
    const result = insertAdmin.run({ username, passwordHash, createdAt });
    return { id: Number(result.lastInsertRowid), username, createdAt };
  });

  return {
    db,
    admins: {
      count() {
        return countAdmins.get().count;
      },
      create({ username, passwordHash }) {
        return createOnlyAdmin({ username, passwordHash });
      },
      findByUsername(username) {
        return findAdminByUsername.get(username) || null;
      },
    },
    hosts: {
      create(input) {
        const createdAt = new Date().toISOString();
        const result = insertHost.run({ ...input, createdAt, updatedAt: createdAt });
        return selectHostById.get(Number(result.lastInsertRowid));
      },
      list() {
        return selectHosts.all();
      },
      findById(id) {
        return selectHostById.get(id) || null;
      },
      update(id, input) {
        const result = updateHost.run({ ...input, id, updatedAt: new Date().toISOString() });
        return result.changes ? selectHostById.get(id) : null;
      },
      delete(id) {
        return deleteHost.run(id).changes > 0;
      },
    },
    audits: {
      create(event) {
        const result = insertAudit.run({ ...event, detail: JSON.stringify(event.detail) });
        return { id: Number(result.lastInsertRowid), ...event };
      },
      list(limit) {
        return selectAudits.all(limit).map((event) => ({
          ...event,
          detail: JSON.parse(event.detail),
        }));
      },
      listForHost(hostId, limit) {
        return selectAuditsForHost.all(hostId, limit).map((event) => ({
          ...event,
          detail: JSON.parse(event.detail),
        }));
      },
    },
    metrics: {
      createSuccess(hostId, metrics) {
        const result = insertMetricSuccess.run({ hostId, ...metrics });
        return selectMetricById.get(Number(result.lastInsertRowid));
      },
      createFailure(hostId, errorCode, collectedAt) {
        const result = insertMetricFailure.run({ hostId, errorCode, collectedAt });
        return selectMetricById.get(Number(result.lastInsertRowid));
      },
      listSince(hostId, sinceAt) {
        return selectMetricsSince.all(hostId, sinceAt);
      },
      latestSuccess(hostId) {
        return selectLatestMetricSuccess.get(hostId) || null;
      },
      prune(before) {
        return pruneMetricSamples.run(before).changes;
      },
    },
    close() {
      db.close();
    },
  };
}

module.exports = { openDatabase };

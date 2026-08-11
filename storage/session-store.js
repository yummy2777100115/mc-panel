const session = require('express-session');

const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

class SqliteSessionStore extends session.Store {
  constructor({ client }) {
    super();
    this.client = client;
    this.readStatement = client.prepare(
      'SELECT data, expires_at AS expiresAt FROM sessions WHERE sid = ?',
    );
    this.writeStatement = client.prepare(`
      INSERT INTO sessions (sid, data, expires_at)
      VALUES (?, ?, ?)
      ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at
    `);
    this.destroyStatement = client.prepare('DELETE FROM sessions WHERE sid = ?');
    this.cleanupStatement = client.prepare('DELETE FROM sessions WHERE expires_at <= ?');
  }

  get(sid, callback) {
    try {
      const row = this.readStatement.get(sid);
      if (!row || row.expiresAt <= Date.now()) {
        if (row) this.destroyStatement.run(sid);
        return callback(null, null);
      }
      return callback(null, JSON.parse(row.data));
    } catch (error) {
      return callback(error);
    }
  }

  set(sid, value, callback = () => {}) {
    try {
      const expiresAt = value.cookie?.expires
        ? new Date(value.cookie.expires).getTime()
        : Date.now() + DEFAULT_TTL_MS;
      this.writeStatement.run(sid, JSON.stringify(value), expiresAt);
      this.cleanupStatement.run(Date.now());
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  destroy(sid, callback = () => {}) {
    try {
      this.destroyStatement.run(sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  touch(sid, value, callback = () => {}) {
    this.set(sid, value, callback);
  }
}

module.exports = { SqliteSessionStore };

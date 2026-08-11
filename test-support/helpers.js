const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../app');

const ADMIN = {
  username: 'admin',
  password: 'Correct-Horse-2026!',
};

function createTestContext(overrides = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-panel-test-'));
  const app = createApp({
    databaseFilename: path.join(directory, 'panel.db'),
    sessionSecret: 'test-session-secret-that-is-long-enough-for-tests',
    secureCookies: false,
    ...overrides,
  });

  return {
    app,
    close() {
      app.locals.close?.();
      fs.rmSync(directory, { recursive: true, force: true });
    },
  };
}

async function setupAdmin(client) {
  return client.post('/api/setup').send(ADMIN);
}

async function authenticate(client) {
  await setupAdmin(client);
  const response = await client.post('/api/login').send(ADMIN);
  assert.equal(response.status, 200);
  return client;
}

module.exports = { ADMIN, authenticate, createTestContext, setupAdmin };

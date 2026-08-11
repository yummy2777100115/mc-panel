const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../app');

test('GET /api/health returns service status without a session', async () => {
  const app = createApp({
    databaseFilename: ':memory:',
    sessionSecret: 'test-session-secret-that-is-long-enough-for-tests',
    secureCookies: false,
  });
  const response = await request(app).get('/api/health');

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { ok: true, service: 'mc-panel' });
  app.locals.close();
});

test('HTTP responses include a restrictive content security policy', async () => {
  const app = createApp({
    databaseFilename: ':memory:',
    sessionSecret: 'test-session-secret-that-is-long-enough-for-tests',
    secureCookies: false,
  });
  const response = await request(app).get('/');

  assert.match(response.headers['content-security-policy'], /default-src 'self'/);
  assert.match(response.headers['content-security-policy'], /script-src 'self'/);
  assert.match(response.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal(response.headers['x-powered-by'], undefined);
  app.locals.close();
});

test('production startup requires a strong explicit session secret', () => {
  assert.throws(
    () => createApp({ databaseFilename: ':memory:', production: true }),
    /SESSION_SECRET must be at least 32 characters/,
  );
});

test('the API applies a general request rate limit', async () => {
  const app = createApp({
    databaseFilename: ':memory:',
    sessionSecret: 'test-session-secret-that-is-long-enough-for-tests',
    secureCookies: false,
    apiRateLimit: 2,
  });

  await request(app).get('/api/health');
  await request(app).get('/api/health');
  const limited = await request(app).get('/api/health');

  assert.equal(limited.status, 429);
  assert.equal(limited.body.error.code, 'API_RATE_LIMITED');
  app.locals.close();
});

test('application lifecycle starts and stops background services explicitly', async () => {
  const calls = [];
  const app = createApp({
    databaseFilename: ':memory:',
    sessionSecret: 'test-session-secret-that-is-long-enough-for-tests',
    secureCookies: false,
    metricSampler: {
      async start() { calls.push('start'); },
      stop() { calls.push('stop'); },
    },
  });

  await app.locals.startServices();
  app.locals.close();

  assert.deepEqual(calls, ['start', 'stop']);
});

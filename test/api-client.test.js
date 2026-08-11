const test = require('node:test');
const assert = require('node:assert/strict');
const { createApiClient } = require('../public/api');

test('API client sends JSON with same-origin credentials', async () => {
  let received;
  const api = createApiClient(async (url, options) => {
    received = { url, options };
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      async json() { return { ok: true }; },
    };
  });

  const result = await api.post('/api/login', { username: 'admin', password: 'secret' });

  assert.deepEqual(result, { ok: true });
  assert.equal(received.url, '/api/login');
  assert.equal(received.options.credentials, 'same-origin');
  assert.equal(received.options.headers['Content-Type'], 'application/json');
  assert.equal(received.options.body, JSON.stringify({ username: 'admin', password: 'secret' }));
});

test('API client exposes safe structured API errors', async () => {
  const api = createApiClient(async () => ({
    ok: false,
    status: 401,
    headers: { get: () => 'application/json' },
    async json() {
      return { error: { code: 'AUTH_REQUIRED', message: 'Authentication required' } };
    },
  }));

  await assert.rejects(
    api.get('/api/session'),
    (error) => error.status === 401
      && error.code === 'AUTH_REQUIRED'
      && error.message === 'Authentication required',
  );
});

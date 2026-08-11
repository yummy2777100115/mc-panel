const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { ADMIN, createTestContext, setupAdmin } = require('../test-support/helpers');

test('management API rejects an unauthenticated request', async (t) => {
  const context = createTestContext();
  t.after(() => context.close());

  const response = await request(context.app).get('/api/session');

  assert.equal(response.status, 401);
  assert.deepEqual(response.body, {
    error: { code: 'AUTH_REQUIRED', message: 'Authentication required' },
  });
});

test('initialization creates one administrator and cannot run twice', async (t) => {
  const context = createTestContext();
  t.after(() => context.close());
  const client = request(context.app);

  const first = await setupAdmin(client);
  const second = await client.post('/api/setup').send({
    username: 'other-admin',
    password: 'Another-Strong-2026!',
  });

  assert.equal(first.status, 201);
  assert.deepEqual(first.body, { ok: true, username: ADMIN.username });
  assert.equal(second.status, 409);
  assert.equal(second.body.error.code, 'SETUP_COMPLETE');
});

test('initialization accepts an eight-character password', async (t) => {
  const context = createTestContext();
  t.after(() => context.close());

  const response = await request(context.app).post('/api/setup').send({
    username: 'admin',
    password: '12345678',
  });

  assert.equal(response.status, 201);
});

test('initialization rejects a seven-character password', async (t) => {
  const context = createTestContext();
  t.after(() => context.close());

  const response = await request(context.app).post('/api/setup').send({
    username: 'admin',
    password: '1234567',
  });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'INVALID_INPUT');
});

test('concurrent initialization requests can create only one administrator', async (t) => {
  const context = createTestContext();
  t.after(() => context.close());

  const responses = await Promise.all([
    request(context.app).post('/api/setup').send(ADMIN),
    request(context.app).post('/api/setup').send({
      username: 'other-admin',
      password: 'Another-Strong-2026!',
    }),
  ]);

  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
  assert.equal(context.app.locals.storage.admins.count(), 1);
});

test('state-changing API requests reject cross-site browser origins', async (t) => {
  const context = createTestContext();
  t.after(() => context.close());

  const response = await request(context.app)
    .post('/api/setup')
    .set('Origin', 'https://attacker.example')
    .set('Sec-Fetch-Site', 'cross-site')
    .send(ADMIN);

  assert.equal(response.status, 403);
  assert.equal(response.body.error.code, 'CROSS_SITE_REQUEST');
  assert.equal(context.app.locals.storage.admins.count(), 0);
});

test('setup status changes after the first administrator is created', async (t) => {
  const context = createTestContext();
  t.after(() => context.close());
  const client = request(context.app);

  const before = await client.get('/api/setup');
  await setupAdmin(client);
  const after = await client.get('/api/setup');

  assert.deepEqual(before.body, { required: true });
  assert.deepEqual(after.body, { required: false });
});

test('login creates an authenticated session without exposing credentials', async (t) => {
  const context = createTestContext();
  t.after(() => context.close());
  const agent = request.agent(context.app);
  await setupAdmin(agent);

  const login = await agent.post('/api/login').send(ADMIN);
  const session = await agent.get('/api/session');

  assert.equal(login.status, 200);
  assert.deepEqual(login.body, { ok: true, username: ADMIN.username });
  assert.equal(JSON.stringify(login.body).includes('password'), false);
  assert.match(login.headers['set-cookie'][0], /^connect\.sid=/);
  assert.equal(session.status, 200);
  assert.deepEqual(session.body, { ok: true, username: ADMIN.username });
});

test('login rejects an invalid password with a generic response', async (t) => {
  const context = createTestContext();
  t.after(() => context.close());
  const client = request(context.app);
  await setupAdmin(client);

  const response = await client.post('/api/login').send({
    username: ADMIN.username,
    password: 'Wrong-Password-2026!',
  });

  assert.equal(response.status, 401);
  assert.deepEqual(response.body, {
    error: { code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' },
  });
});

test('login is rate limited after five failed attempts', async (t) => {
  const context = createTestContext();
  t.after(() => context.close());
  const client = request(context.app);
  await setupAdmin(client);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await client.post('/api/login').send({
      username: ADMIN.username,
      password: 'Wrong-Password-2026!',
    });
    assert.equal(response.status, 401);
  }

  const limited = await client.post('/api/login').send(ADMIN);
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error.code, 'RATE_LIMITED');
});

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { authenticate, createTestContext } = require('../test-support/helpers');
const { VALID_HOST } = require('../test-support/fixtures');

test('authenticated administrator can create and list a host without exposing its key path', async (t) => {
  const context = createTestContext();
  t.after(() => context.close());
  const agent = request.agent(context.app);
  await authenticate(agent);

  const created = await agent.post('/api/hosts').send(VALID_HOST);
  const listed = await agent.get('/api/hosts');

  assert.equal(created.status, 201);
  assert.deepEqual(created.body.host, {
    id: 1,
    name: VALID_HOST.name,
    address: VALID_HOST.address,
    port: VALID_HOST.port,
    username: VALID_HOST.username,
    keyConfigured: true,
  });
  assert.equal(JSON.stringify(created.body).includes('keyPath'), false);
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body.hosts, [created.body.host]);
});

test('host creation rejects shell metacharacters in key paths', async (t) => {
  const context = createTestContext();
  t.after(() => context.close());
  const agent = request.agent(context.app);
  await authenticate(agent);

  const response = await agent.post('/api/hosts').send({
    ...VALID_HOST,
    keyPath: '/keys/id_ed25519;touch /tmp/pwned',
  });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'INVALID_HOST');
});

test('host records never accept password fields', async (t) => {
  const context = createTestContext();
  t.after(() => context.close());
  const agent = request.agent(context.app);
  await authenticate(agent);

  const response = await agent.post('/api/hosts').send({
    ...VALID_HOST,
    password: 'do-not-store-this',
  });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'INVALID_HOST');
});

test('host connection check returns the controlled SSH result', async (t) => {
  const context = createTestContext({
    sshService: {
      async execute() {
        return { stdout: 'READY', stderr: '', code: 0 };
      },
    },
  });
  t.after(() => context.close());
  const agent = request.agent(context.app);
  await authenticate(agent);
  const created = await agent.post('/api/hosts').send(VALID_HOST);
  assert.equal(created.status, 201);

  const response = await agent.post(`/api/hosts/${created.body.host.id}/check`);

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { ok: true, status: 'connected' });
});

test('host update validates input and delete removes the host', async (t) => {
  const context = createTestContext();
  t.after(() => context.close());
  const agent = request.agent(context.app);
  await authenticate(agent);
  const created = await agent.post('/api/hosts').send(VALID_HOST);
  assert.equal(created.status, 201);
  const hostId = created.body.host.id;

  const updated = await agent.put(`/api/hosts/${hostId}`).send({
    ...VALID_HOST,
    name: 'Production Demo',
  });
  const removed = await agent.delete(`/api/hosts/${hostId}`);
  const listed = await agent.get('/api/hosts');

  assert.equal(updated.status, 200);
  assert.equal(updated.body.host.name, 'Production Demo');
  assert.equal(removed.status, 204);
  assert.deepEqual(listed.body.hosts, []);
});

test('host update keeps the configured SSH key path when it is omitted', async (t) => {
  const context = createTestContext();
  t.after(() => context.close());
  const agent = request.agent(context.app);
  await authenticate(agent);
  const created = await agent.post('/api/hosts').send(VALID_HOST);
  const hostId = created.body.host.id;

  const { keyPath, ...safeUpdate } = {
    ...VALID_HOST,
    name: 'Renamed Without Key Exposure',
  };
  const updated = await agent.put(`/api/hosts/${hostId}`).send(safeUpdate);

  assert.equal(updated.status, 200);
  assert.equal(updated.body.host.name, 'Renamed Without Key Exposure');
  assert.equal(context.app.locals.storage.hosts.findById(hostId).keyPath, keyPath);
});

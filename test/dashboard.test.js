const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { openDatabase } = require('../storage/database');
const { buildDashboard, DAY_MS } = require('../services/dashboard');
const { authenticate, createTestContext } = require('../test-support/helpers');
const { VALID_HOST } = require('../test-support/fixtures');

const fixedClock = () => new Date('2026-08-11T00:00:00.000Z');
const minecraft = { statusCommand: 'minecraft-status' };

const healthySsh = {
  async execute(host, command) {
    if (command === minecraft.statusCommand) {
      return { stdout: 'ONLINE', stderr: '', code: 0 };
    }
    return {
      stdout: 'nginx=active\nmc-panel=active',
      stderr: '',
      code: 0,
    };
  },
};

function sampleAt(collectedAt, cpuPercent = 12.4) {
  return {
    cpuPercent,
    memoryUsedMb: 2048,
    memoryTotalMb: 4096,
    diskUsedPercent: 36,
    load1: 0.41,
    uptimeSeconds: 82400,
    collectedAt,
  };
}

function seededStorage() {
  const storage = openDatabase(':memory:');
  const host = storage.hosts.create(VALID_HOST);
  return { storage, host };
}

test('dashboard returns current metrics, 24 hour series and fresh service state', async () => {
  const { storage, host } = seededStorage();
  storage.metrics.createSuccess(host.id, sampleAt('2026-08-09T23:59:00.000Z', 5));
  storage.metrics.createSuccess(host.id, sampleAt('2026-08-10T12:00:00.000Z', 10));
  storage.metrics.createSuccess(host.id, sampleAt('2026-08-11T00:00:00.000Z', 20));

  const result = await buildDashboard({
    storage,
    host,
    sshService: healthySsh,
    minecraft,
    clock: fixedClock,
    windowMs: DAY_MS,
  });

  assert.equal(result.series.length, 2);
  assert.equal(result.current.cpuPercent, 20);
  assert.equal(result.current.collectedAt, '2026-08-11T00:00:00.000Z');
  assert.equal(result.freshness, 'fresh');
  assert.equal(result.services.find((item) => item.id === 'ssh').state, 'running');
  assert.equal(result.services.find((item) => item.id === 'nginx').state, 'running');
  assert.equal(result.services.find((item) => item.id === 'minecraft').state, 'running');
  assert.deepEqual(result.host, {
    id: host.id,
    name: host.name,
    address: host.address,
    port: host.port,
    username: host.username,
  });
  storage.close();
});

test('dashboard keeps failures as null breakpoints and exposes only safe codes', async () => {
  const { storage, host } = seededStorage();
  storage.metrics.createSuccess(host.id, sampleAt('2026-08-10T23:50:00.000Z'));
  storage.metrics.createFailure(
    host.id,
    'SSH_CONNECTION_FAILED',
    '2026-08-10T23:55:00.000Z',
  );

  const result = await buildDashboard({
    storage,
    host,
    sshService: healthySsh,
    minecraft,
    clock: fixedClock,
    windowMs: DAY_MS,
  });

  assert.equal(result.series[1].status, 'failure');
  assert.equal(result.series[1].cpuPercent, null);
  assert.equal(result.series[1].errorCode, 'SSH_CONNECTION_FAILED');
  assert.equal(result.recentEvents[0].kind, 'metric-failure');
  assert.equal(result.recentEvents[0].code, 'SSH_CONNECTION_FAILED');
  assert.equal(JSON.stringify(result).includes('private connection detail'), false);
  storage.close();
});

test('dashboard distinguishes stale and empty metric histories', async () => {
  const { storage, host } = seededStorage();
  storage.metrics.createSuccess(host.id, sampleAt('2026-08-10T20:00:00.000Z'));

  const stale = await buildDashboard({
    storage,
    host,
    sshService: healthySsh,
    minecraft,
    clock: fixedClock,
    windowMs: DAY_MS,
  });
  const emptyHost = storage.hosts.create({
    ...VALID_HOST,
    name: 'Empty host',
    address: 'empty.example.com',
  });
  const empty = await buildDashboard({
    storage,
    host: emptyHost,
    sshService: healthySsh,
    minecraft,
    clock: fixedClock,
    windowMs: DAY_MS,
  });

  assert.equal(stale.freshness, 'stale');
  assert.equal(empty.freshness, 'empty');
  assert.equal(empty.current, null);
  storage.close();
});

test('dashboard preserves stored metrics when live service checks fail', async () => {
  const { storage, host } = seededStorage();
  storage.metrics.createSuccess(host.id, sampleAt('2026-08-11T00:00:00.000Z'));
  const result = await buildDashboard({
    storage,
    host,
    sshService: {
      async execute() {
        throw Object.assign(new Error('private SSH details'), { code: 'SSH_CONNECTION_FAILED' });
      },
    },
    minecraft,
    clock: fixedClock,
    windowMs: DAY_MS,
  });

  assert.equal(result.current.cpuPercent, 12.4);
  assert.equal(result.services.every((item) => item.state === 'unknown'), true);
  assert.equal(JSON.stringify(result).includes('private SSH details'), false);
  storage.close();
});

test('dashboard endpoint rejects unknown windows and unauthenticated access', async (t) => {
  const context = createTestContext({ sshService: healthySsh, clock: fixedClock });
  t.after(() => context.close());
  const agent = request.agent(context.app);

  assert.equal((await agent.get('/api/hosts/1/dashboard?window=24h')).status, 401);
  await authenticate(agent);
  const host = (await agent.post('/api/hosts').send(VALID_HOST)).body.host;
  const response = await agent.get(`/api/hosts/${host.id}/dashboard?window=7d`);

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'INVALID_DASHBOARD_WINDOW');
});

test('dashboard endpoint returns a safe aggregate without SSH key paths', async (t) => {
  const context = createTestContext({ sshService: healthySsh, clock: fixedClock });
  t.after(() => context.close());
  const agent = request.agent(context.app);
  await authenticate(agent);
  const host = (await agent.post('/api/hosts').send(VALID_HOST)).body.host;
  context.app.locals.storage.metrics.createSuccess(
    host.id,
    sampleAt('2026-08-11T00:00:00.000Z'),
  );

  const response = await agent.get(`/api/hosts/${host.id}/dashboard?window=24h`);
  const serialized = JSON.stringify(response.body);

  assert.equal(response.status, 200);
  assert.equal(response.body.freshness, 'fresh');
  assert.equal(response.body.series.length, 1);
  assert.doesNotMatch(serialized, /keyPath|panel_ssh_key|private connection detail/);
});

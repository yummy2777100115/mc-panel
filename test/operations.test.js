const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { authenticate, createTestContext } = require('../test-support/helpers');
const { RAW_METRICS, VALID_HOST } = require('../test-support/fixtures');

function createOperationsContext() {
  return createTestContext({
    sshService: {
      async execute(host, command) {
        if (command.includes("printf 'cpu='")) {
          return { stdout: RAW_METRICS, stderr: '', code: 0 };
        }
        return { stdout: 'OK', stderr: '', code: 0 };
      },
    },
    clock: () => new Date('2026-08-11T00:00:00.000Z'),
    minecraftConfig: {
      mcPath: '/opt/mcserver',
      screen: 'mcserver',
      forgeVer: '1.20.1-47.3.0',
      logLines: 60,
    },
  });
}

async function createHost(agent) {
  const response = await agent.post('/api/hosts').send(VALID_HOST);
  assert.equal(response.status, 201);
  return response.body.host;
}

test('metrics endpoint returns normalized host metrics', async (t) => {
  const context = createOperationsContext();
  t.after(() => context.close());
  const agent = request.agent(context.app);
  await authenticate(agent);
  const host = await createHost(agent);

  const response = await agent.get(`/api/hosts/${host.id}/metrics`);

  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /^application\/json/);
  assert.equal(response.body.metrics.cpuPercent, 12.4);
  assert.equal(response.body.metrics.collectedAt, '2026-08-11T00:00:00.000Z');
});

test('Minecraft action endpoint rejects arbitrary commands', async (t) => {
  const context = createOperationsContext();
  t.after(() => context.close());
  const agent = request.agent(context.app);
  await authenticate(agent);
  const host = await createHost(agent);

  const response = await agent
    .post(`/api/hosts/${host.id}/apps/minecraft/actions`)
    .send({ action: 'cmd', command: 'rm -rf /' });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'MINECRAFT_ACTION_UNSUPPORTED');
});

test('Minecraft action endpoint rejects a missing JSON body safely', async (t) => {
  const context = createOperationsContext();
  t.after(() => context.close());
  const agent = request.agent(context.app);
  await authenticate(agent);
  const host = await createHost(agent);

  const response = await agent.post(`/api/hosts/${host.id}/apps/minecraft/actions`);

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'MINECRAFT_ACTION_UNSUPPORTED');
});

test('Minecraft action endpoint executes a validated operation', async (t) => {
  const context = createOperationsContext();
  t.after(() => context.close());
  const agent = request.agent(context.app);
  await authenticate(agent);
  const host = await createHost(agent);

  const response = await agent
    .post(`/api/hosts/${host.id}/apps/minecraft/actions`)
    .send({ action: 'weather', weather: 'clear' });

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { ok: true, action: 'weather', output: 'OK' });
});

test('Minecraft start endpoint refuses a second running instance', async (t) => {
  let online = false;
  let startCount = 0;
  const context = createTestContext({
    sshService: {
      async execute(host, command) {
        if (command.includes("pgrep -f 'java.*nogui'")) {
          return { stdout: online ? 'ONLINE' : 'OFFLINE', stderr: '', code: 0 };
        }
        if (command.includes('screen -dmS')) {
          startCount += 1;
          online = true;
        }
        return { stdout: '', stderr: '', code: 0 };
      },
    },
    minecraftConfig: {
      mcPath: '/opt/mcserver',
      screen: 'mcserver',
      forgeVer: '1.20.1-47.3.0',
      logLines: 60,
    },
  });
  t.after(() => context.close());
  const agent = request.agent(context.app);
  await authenticate(agent);
  const host = await createHost(agent);

  const first = await agent
    .post(`/api/hosts/${host.id}/apps/minecraft/actions`)
    .send({ action: 'start' });
  const second = await agent
    .post(`/api/hosts/${host.id}/apps/minecraft/actions`)
    .send({ action: 'start' });

  assert.equal(first.status, 200);
  assert.equal(second.status, 409);
  assert.equal(second.body.error.code, 'MINECRAFT_ALREADY_RUNNING');
  assert.equal(startCount, 1);
});

test('Minecraft start endpoint serializes concurrent start requests', async (t) => {
  let startCount = 0;
  let signalFirstStart;
  let releaseFirstStart;
  const firstStartEntered = new Promise((resolve) => { signalFirstStart = resolve; });
  const firstStartBlocked = new Promise((resolve) => { releaseFirstStart = resolve; });
  const context = createTestContext({
    sshService: {
      async execute(host, command) {
        if (command.includes("pgrep -f 'java.*nogui'")) {
          return { stdout: 'OFFLINE', stderr: '', code: 0 };
        }
        if (command.includes('screen -dmS')) {
          startCount += 1;
          if (startCount === 1) {
            signalFirstStart();
            await firstStartBlocked;
          }
        }
        return { stdout: '', stderr: '', code: 0 };
      },
    },
    minecraftConfig: {
      mcPath: '/opt/mcserver',
      screen: 'mcserver',
      forgeVer: '1.20.1-47.3.0',
      logLines: 60,
    },
  });
  t.after(() => context.close());
  const agent = request.agent(context.app);
  await authenticate(agent);
  const host = await createHost(agent);

  const firstResponsePromise = agent
    .post(`/api/hosts/${host.id}/apps/minecraft/actions`)
    .send({ action: 'start' })
    .then((response) => response);
  await firstStartEntered;
  const secondResponsePromise = agent
    .post(`/api/hosts/${host.id}/apps/minecraft/actions`)
    .send({ action: 'start' })
    .then((response) => response);
  const second = await secondResponsePromise;
  releaseFirstStart();

  const first = await firstResponsePromise;

  assert.equal(first.status, 200);
  assert.equal(second.status, 409);
  assert.equal(second.body.error.code, 'MINECRAFT_START_IN_PROGRESS');
  assert.equal(startCount, 1);
});

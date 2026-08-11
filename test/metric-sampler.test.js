const test = require('node:test');
const assert = require('node:assert/strict');
const { createMetricSampler } = require('../services/metric-sampler');

const sample = {
  cpuPercent: 12.4,
  memoryUsedMb: 2048,
  memoryTotalMb: 4096,
  diskUsedPercent: 36,
  load1: 0.41,
  uptimeSeconds: 82400,
  collectedAt: '2026-08-11T00:00:00.000Z',
};

function fakeStorage(hosts = []) {
  const events = [];
  return {
    events,
    hosts: { list: () => hosts },
    metrics: {
      createSuccess(hostId, metrics) {
        events.push(['success', hostId, metrics]);
      },
      createFailure(hostId, code, collectedAt) {
        events.push(['failure', hostId, code, collectedAt]);
      },
      prune(before) {
        events.push(['prune', before]);
      },
    },
  };
}

function fakeTimers() {
  let callback = null;
  let cleared = false;
  return {
    setInterval(next) {
      callback = next;
      return 42;
    },
    clearInterval(timerId) {
      assert.equal(timerId, 42);
      callback = null;
      cleared = true;
    },
    async trigger() {
      return callback ? callback() : false;
    },
    wasCleared() {
      return cleared;
    },
  };
}

test('sampler stores each host result and prunes seven-day retention', async () => {
  const storage = fakeStorage([{ id: 1 }, { id: 2 }]);
  const sampler = createMetricSampler({
    storage,
    sshService: {},
    clock: () => new Date('2026-08-11T00:00:00.000Z'),
    collector: async (ssh, host) => {
      if (host.id === 2) {
        throw Object.assign(new Error('private connection detail'), {
          code: 'SSH_CONNECTION_FAILED',
        });
      }
      return sample;
    },
    logger: { error() {} },
  });

  assert.equal(await sampler.runOnce(), true);
  assert.deepEqual(storage.events[0], ['success', 1, sample]);
  assert.deepEqual(storage.events[1], [
    'failure',
    2,
    'SSH_CONNECTION_FAILED',
    '2026-08-11T00:00:00.000Z',
  ]);
  assert.deepEqual(storage.events[2], ['prune', '2026-08-04T00:00:00.000Z']);
});

test('sampler replaces unsafe failure details with a stable error code', async () => {
  const storage = fakeStorage([{ id: 1 }]);
  const sampler = createMetricSampler({
    storage,
    sshService: {},
    clock: () => new Date('2026-08-11T00:00:00.000Z'),
    collector: async () => {
      throw Object.assign(new Error('secret path /run/secrets/panel'), { code: 'bad code!' });
    },
    logger: { error() {} },
  });

  await sampler.runOnce();

  assert.deepEqual(storage.events[0], [
    'failure',
    1,
    'METRICS_COLLECTION_FAILED',
    '2026-08-11T00:00:00.000Z',
  ]);
  assert.equal(JSON.stringify(storage.events).includes('/run/secrets/panel'), false);
});

test('sampler skips an interval while the previous run is active', async () => {
  let release;
  let calls = 0;
  const blocked = new Promise((resolve) => { release = resolve; });
  const sampler = createMetricSampler({
    storage: fakeStorage([{ id: 1 }]),
    sshService: {},
    collector: async () => {
      calls += 1;
      await blocked;
      return sample;
    },
    logger: { error() {} },
  });

  const first = sampler.runOnce();
  assert.equal(await sampler.runOnce(), false);
  assert.equal(calls, 1);
  release();
  await first;
});

test('sampler starts immediately and stop prevents future scheduled work', async () => {
  const timers = fakeTimers();
  let calls = 0;
  const sampler = createMetricSampler({
    storage: fakeStorage([{ id: 1 }]),
    sshService: {},
    timers,
    collector: async () => {
      calls += 1;
      return sample;
    },
    logger: { error() {} },
  });

  await sampler.start();
  sampler.stop();
  await timers.trigger();

  assert.equal(calls, 1);
  assert.equal(timers.wasCleared(), true);
  assert.equal(sampler.isRunning(), false);
});

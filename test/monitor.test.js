const test = require('node:test');
const assert = require('node:assert/strict');
const { collectMetrics, parseMetrics } = require('../services/monitor');
const { RAW_METRICS } = require('../test-support/fixtures');

test('monitor parser normalizes Ubuntu metrics', () => {
  assert.deepEqual(parseMetrics(RAW_METRICS, new Date('2026-08-11T00:00:00.000Z')), {
    cpuPercent: 12.4,
    memoryUsedMb: 2048,
    memoryTotalMb: 4096,
    diskUsedPercent: 36,
    load1: 0.41,
    uptimeSeconds: 82400,
    collectedAt: '2026-08-11T00:00:00.000Z',
  });
});

test('monitor parser rejects missing or non-numeric metrics', () => {
  assert.throws(
    () => parseMetrics('cpu=unknown\nmemory=1 2', new Date()),
    (error) => error.code === 'METRICS_INVALID',
  );
});

test('metric collection returns parsed output from the controlled SSH command', async () => {
  const sshService = {
    async execute() {
      return { stdout: RAW_METRICS, stderr: '', code: 0 };
    },
  };

  const metrics = await collectMetrics(sshService, { id: 1 }, {
    clock: () => new Date('2026-08-11T00:00:00.000Z'),
  });

  assert.equal(metrics.diskUsedPercent, 36);
  assert.equal(metrics.collectedAt, '2026-08-11T00:00:00.000Z');
});

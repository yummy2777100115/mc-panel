const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../storage/database');
const { VALID_HOST } = require('../test-support/fixtures');

function sampleAt(collectedAt) {
  return {
    cpuPercent: 12.4,
    memoryUsedMb: 2048,
    memoryTotalMb: 4096,
    diskUsedPercent: 36,
    load1: 0.41,
    uptimeSeconds: 82400,
    collectedAt,
  };
}

test('metric samples store successes, failures and query in time order', () => {
  const storage = openDatabase(':memory:');
  const host = storage.hosts.create(VALID_HOST);

  storage.metrics.createSuccess(host.id, sampleAt('2026-08-11T00:05:00.000Z'));
  storage.metrics.createFailure(
    host.id,
    'SSH_CONNECTION_FAILED',
    '2026-08-11T00:10:00.000Z',
  );
  const rows = storage.metrics.listSince(host.id, '2026-08-11T00:00:00.000Z');

  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    id: 1,
    hostId: host.id,
    status: 'success',
    ...sampleAt('2026-08-11T00:05:00.000Z'),
    errorCode: null,
  });
  assert.deepEqual(rows[1], {
    id: 2,
    hostId: host.id,
    status: 'failure',
    cpuPercent: null,
    memoryUsedMb: null,
    memoryTotalMb: null,
    diskUsedPercent: null,
    load1: null,
    uptimeSeconds: null,
    errorCode: 'SSH_CONNECTION_FAILED',
    collectedAt: '2026-08-11T00:10:00.000Z',
  });
  assert.equal(storage.metrics.latestSuccess(host.id).id, 1);
  storage.close();
});

test('metric retention and host cascade remove only targeted samples', () => {
  const storage = openDatabase(':memory:');
  const first = storage.hosts.create({ ...VALID_HOST, name: 'first' });
  const second = storage.hosts.create({
    ...VALID_HOST,
    name: 'second',
    address: 'second.example.com',
  });

  storage.metrics.createSuccess(first.id, sampleAt('2026-08-03T23:59:59.000Z'));
  storage.metrics.createSuccess(first.id, sampleAt('2026-08-04T00:00:00.000Z'));
  storage.metrics.createSuccess(second.id, sampleAt('2026-08-11T00:00:00.000Z'));

  assert.equal(storage.metrics.prune('2026-08-04T00:00:00.000Z'), 1);
  assert.equal(storage.metrics.listSince(first.id, '1970-01-01T00:00:00.000Z').length, 1);
  storage.hosts.delete(first.id);
  assert.equal(storage.metrics.listSince(first.id, '1970-01-01T00:00:00.000Z').length, 0);
  assert.equal(storage.metrics.listSince(second.id, '1970-01-01T00:00:00.000Z').length, 1);
  storage.close();
});

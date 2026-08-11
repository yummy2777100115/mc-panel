const test = require('node:test');
const assert = require('node:assert/strict');
const charts = require('../public/charts');

test('chart segments preserve failure gaps instead of drawing zeros', () => {
  const segments = charts.buildSegments([
    { status: 'success', cpuPercent: 20 },
    { status: 'failure', cpuPercent: null },
    { status: 'success', cpuPercent: 40 },
  ], 'cpuPercent', 100, 40);

  assert.equal(segments.length, 2);
  assert.equal(segments[0], '0,32');
  assert.equal(segments[1], '100,24');
  assert.doesNotMatch(segments.join(' '), /NaN/);
  assert.doesNotMatch(segments.join(' '), /50,40/);
});

test('memory chart derives a percentage without mutating samples', () => {
  const samples = [
    {
      status: 'success',
      memoryUsedMb: 1024,
      memoryTotalMb: 4096,
    },
    {
      status: 'success',
      memoryUsedMb: 3072,
      memoryTotalMb: 4096,
    },
  ];

  const segments = charts.buildSegments(samples, 'memoryPercent', 120, 80);

  assert.deepEqual(segments, ['0,60 120,20']);
  assert.equal(samples[0].memoryPercent, undefined);
});

test('load chart uses an observed domain with a minimum ceiling of one', () => {
  const low = charts.buildSegments([
    { status: 'success', load1: 0.25 },
    { status: 'success', load1: 0.5 },
  ], 'load1', 100, 40);
  const high = charts.buildSegments([
    { status: 'success', load1: 2 },
    { status: 'success', load1: 4 },
  ], 'load1', 100, 40);

  assert.deepEqual(low, ['0,30 100,20']);
  assert.deepEqual(high, ['0,20 100,0']);
});

test('empty and invalid chart data returns no paths', () => {
  assert.deepEqual(charts.buildSegments([], 'cpuPercent', 100, 40), []);
  assert.deepEqual(charts.buildSegments([
    { status: 'success', cpuPercent: null },
  ], 'cpuPercent', 100, 40), []);
  assert.deepEqual(charts.buildSegments([
    { status: 'success', memoryUsedMb: 10, memoryTotalMb: 0 },
  ], 'memoryPercent', 100, 40), []);
});

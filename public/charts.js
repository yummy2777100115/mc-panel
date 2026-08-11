(function chartsModule(root, factory) {
  const exported = factory();
  if (typeof module === 'object' && module.exports) module.exports = exported;
  else root.YummyOpsCharts = exported;
}(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  const PERCENT_METRICS = new Set(['cpuPercent', 'memoryPercent', 'diskUsedPercent']);

  function metricValue(sample, metricKey) {
    if (!sample || sample.status !== 'success') return null;
    if (metricKey === 'memoryPercent') {
      const used = Number(sample.memoryUsedMb);
      const total = Number(sample.memoryTotalMb);
      if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return null;
      return (used / total) * 100;
    }
    const raw = sample[metricKey];
    if (raw === null || raw === undefined || raw === '') return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  function metricDomain(samples, metricKey) {
    if (PERCENT_METRICS.has(metricKey)) return 100;
    const values = samples
      .map((sample) => metricValue(sample, metricKey))
      .filter((value) => value !== null);
    return Math.max(1, ...values);
  }

  function cleanNumber(value) {
    return Number(value.toFixed(2)).toString();
  }

  function buildSegments(samples, metricKey, width, height) {
    if (!Array.isArray(samples) || samples.length === 0) return [];
    const safeWidth = Number(width);
    const safeHeight = Number(height);
    if (!Number.isFinite(safeWidth) || !Number.isFinite(safeHeight)) return [];
    const domain = metricDomain(samples, metricKey);
    const segments = [];
    let current = [];

    samples.forEach((sample, index) => {
      const value = metricValue(sample, metricKey);
      if (value === null) {
        if (current.length) segments.push(current.join(' '));
        current = [];
        return;
      }
      const x = samples.length === 1 ? 0 : (index / (samples.length - 1)) * safeWidth;
      const normalized = Math.min(Math.max(value / domain, 0), 1);
      const y = safeHeight - normalized * safeHeight;
      current.push(`${cleanNumber(x)},${cleanNumber(y)}`);
    });

    if (current.length) segments.push(current.join(' '));
    return segments;
  }

  return { buildSegments, metricDomain, metricValue };
}));

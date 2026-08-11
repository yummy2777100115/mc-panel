const DAY_MS = 24 * 60 * 60 * 1000;
const FRESH_MS = 10 * 60 * 1000;

const SYSTEM_SERVICES_COMMAND = [
  'nginx=$(systemctl is-active nginx 2>/dev/null || true)',
  'panel=$(systemctl is-active mc-panel 2>/dev/null || true)',
  `printf 'nginx=%s\\nmc-panel=%s\\n' "\${nginx:-unknown}" "\${panel:-unknown}"`,
].join('; ');

function parseServiceOutput(output) {
  return Object.fromEntries(
    String(output).split(/\r?\n/).filter(Boolean).map((line) => {
      const separator = line.indexOf('=');
      return [line.slice(0, separator), line.slice(separator + 1).trim()];
    }),
  );
}

function systemdState(value) {
  if (value === 'active') return 'running';
  if (value === 'inactive') return 'stopped';
  if (value === 'failed') return 'error';
  return 'unknown';
}

function service(id, label, state, checkedAt) {
  return { id, label, state, checkedAt };
}

function unknownServices(checkedAt) {
  return [
    service('ssh', 'SSH', 'unknown', checkedAt),
    service('nginx', 'Nginx', 'unknown', checkedAt),
    service('panel', 'Yummy Ops', 'unknown', checkedAt),
    service('minecraft', 'Minecraft', 'unknown', checkedAt),
  ];
}

async function collectServiceStates({ sshService, host, minecraft, checkedAt }) {
  try {
    const systemResult = await sshService.execute(host, SYSTEM_SERVICES_COMMAND);
    if (systemResult.code !== 0) return unknownServices(checkedAt);
    const system = parseServiceOutput(systemResult.stdout);
    let minecraftState = 'unknown';
    try {
      const minecraftResult = await sshService.execute(host, minecraft.statusCommand);
      if (minecraftResult.code === 0) {
        minecraftState = minecraftResult.stdout === 'ONLINE' ? 'running' : 'stopped';
      }
    } catch {
      minecraftState = 'unknown';
    }
    return [
      service('ssh', 'SSH', 'running', checkedAt),
      service('nginx', 'Nginx', systemdState(system.nginx), checkedAt),
      service('panel', 'Yummy Ops', systemdState(system['mc-panel']), checkedAt),
      service('minecraft', 'Minecraft', minecraftState, checkedAt),
    ];
  } catch {
    return unknownServices(checkedAt);
  }
}

function computeFreshness(current, now) {
  if (!current) return 'empty';
  return now.getTime() - Date.parse(current.collectedAt) <= FRESH_MS ? 'fresh' : 'stale';
}

function recentEvents(storage, hostId, series) {
  const failures = series
    .filter((sample) => sample.status === 'failure')
    .map((sample) => ({
      id: `metric-${sample.id}`,
      kind: 'metric-failure',
      title: '指标采集失败',
      code: sample.errorCode,
      outcome: 'failure',
      createdAt: sample.collectedAt,
    }));
  const audits = storage.audits.listForHost(hostId, 20).map((event) => ({
    id: `audit-${event.id}`,
    kind: 'audit',
    action: event.action,
    outcome: event.outcome,
    detail: event.detail,
    createdAt: event.createdAt,
  }));
  return [...failures, ...audits]
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
    .slice(0, 10);
}

async function buildDashboard({
  storage,
  sshService,
  minecraft,
  host,
  clock = () => new Date(),
  windowMs = DAY_MS,
}) {
  const now = clock();
  const sinceAt = new Date(now.getTime() - windowMs).toISOString();
  const current = storage.metrics.latestSuccess(host.id);
  const series = storage.metrics.listSince(host.id, sinceAt);
  const checkedAt = now.toISOString();
  const services = await collectServiceStates({
    sshService,
    host,
    minecraft,
    checkedAt,
  });

  return {
    host: {
      id: host.id,
      name: host.name,
      address: host.address,
      port: host.port,
      username: host.username,
    },
    current,
    freshness: computeFreshness(current, now),
    series,
    services,
    recentEvents: recentEvents(storage, host.id, series),
  };
}

module.exports = {
  buildDashboard,
  collectServiceStates,
  computeFreshness,
  DAY_MS,
  FRESH_MS,
  SYSTEM_SERVICES_COMMAND,
};

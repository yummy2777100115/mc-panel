const METRICS_COMMAND = [
  "printf 'cpu='; top -bn1 | awk '/Cpu\\(s\\)/ {print 100-$8; exit}'",
  "printf 'memory='; free -m | awk '/^Mem:/ {print $3, $2}'",
  "printf 'disk='; df -P / | awk 'NR==2 {gsub(\"%\",\"\",$5); print $5}'",
  "printf 'load='; awk '{print $1}' /proc/loadavg",
  "printf 'uptime='; cut -d. -f1 /proc/uptime",
].join('; ');

class MetricsError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MetricsError';
    this.code = code;
  }
}

function parseMetrics(output, collectedAt = new Date()) {
  const values = Object.fromEntries(
    String(output).split(/\r?\n/).filter(Boolean).map((line) => {
      const separator = line.indexOf('=');
      return [line.slice(0, separator), line.slice(separator + 1).trim()];
    }),
  );
  const memory = values.memory?.split(/\s+/).map(Number) || [];
  const result = {
    cpuPercent: Number(values.cpu),
    memoryUsedMb: memory[0],
    memoryTotalMb: memory[1],
    diskUsedPercent: Number(values.disk),
    load1: Number(values.load),
    uptimeSeconds: Number(values.uptime),
    collectedAt: collectedAt.toISOString(),
  };

  const numericValues = Object.values(result).slice(0, 6);
  if (numericValues.some((value) => !Number.isFinite(value))) {
    throw new MetricsError('METRICS_INVALID', 'Host returned invalid metrics');
  }
  return result;
}

async function collectMetrics(sshService, host, { clock = () => new Date() } = {}) {
  const result = await sshService.execute(host, METRICS_COMMAND);
  if (result.code !== 0) {
    throw new MetricsError('METRICS_COMMAND_FAILED', 'Host metric collection failed');
  }
  return parseMetrics(result.stdout, clock());
}

module.exports = { collectMetrics, METRICS_COMMAND, MetricsError, parseMetrics };

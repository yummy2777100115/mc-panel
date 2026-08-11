const { collectMetrics } = require('./monitor');

const FIVE_MINUTES_MS = 5 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function safeErrorCode(error) {
  const code = error?.code || '';
  return /^[A-Z0-9_]{3,64}$/.test(code) ? code : 'METRICS_COLLECTION_FAILED';
}

function createMetricSampler({
  storage,
  sshService,
  collector = collectMetrics,
  clock = () => new Date(),
  intervalMs = FIVE_MINUTES_MS,
  retentionMs = SEVEN_DAYS_MS,
  timers = { setInterval, clearInterval },
  logger = console,
}) {
  let running = false;
  let timerId = null;

  async function runOnce() {
    if (running) return false;
    running = true;
    try {
      for (const host of storage.hosts.list()) {
        try {
          const metrics = await collector(sshService, host, { clock });
          storage.metrics.createSuccess(host.id, metrics);
        } catch (error) {
          const errorCode = safeErrorCode(error);
          storage.metrics.createFailure(host.id, errorCode, clock().toISOString());
          logger.error?.('[metric-sampler]', { hostId: host.id, errorCode });
        }
      }
      const cutoff = new Date(clock().getTime() - retentionMs).toISOString();
      storage.metrics.prune(cutoff);
      return true;
    } finally {
      running = false;
    }
  }

  async function start() {
    if (timerId !== null) return false;
    timerId = timers.setInterval(() => {
      runOnce().catch((error) => {
        logger.error?.('[metric-sampler-cycle]', {
          errorCode: safeErrorCode(error),
        });
      });
    }, intervalMs);
    await runOnce();
    return true;
  }

  function stop() {
    if (timerId === null) return false;
    timers.clearInterval(timerId);
    timerId = null;
    return true;
  }

  return {
    start,
    stop,
    runOnce,
    isRunning() {
      return running || timerId !== null;
    },
  };
}

module.exports = {
  createMetricSampler,
  FIVE_MINUTES_MS,
  SEVEN_DAYS_MS,
  safeErrorCode,
};

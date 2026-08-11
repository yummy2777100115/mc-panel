# Yummy Ops 24 小时监控与简洁首页 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为 Yummy Ops 增加每 5 分钟后台采样、SQLite 7 天指标留存、24 小时 Dashboard API，并将首页重做为简洁、低科技感、桌面与手机同等完整的通用 Linux 运维总览。

**Architecture:** 在现有 `collectMetrics` 与 SSH 固定命令边界上增加独立 `MetricSampler`，将成功和失败样本写入 SQLite。新的 Dashboard 服务聚合当前值、24 小时序列、固定服务状态和审计事件；Vue 页面只调用一个聚合接口，并用项目内置 SVG 工具绘制趋势图。

**Tech Stack:** Node.js 22、Express 4、better-sqlite3、Vue 3 全局构建、原生 SVG/CSS、Node test runner、Supertest。

## Global Constraints

- 后台每 5 分钟采集一次，进程启动后立即采集，保留 7 天数据。
- 最近 10 分钟有成功样本为 `fresh`，更旧为 `stale`，从未成功为 `empty`。
- 失败样本的指标字段必须为 `NULL`，前端趋势必须显示断点，不得渲染成零值。
- Dashboard API 第一版只接受 `window=24h`，单次只返回一台主机约 288 个点。
- 服务状态命令必须由服务端固定持有，浏览器不能提交服务名或 Shell。
- 页面不引入外部字体、图表库、图片服务或新的运行时依赖。
- 首页使用浅灰/米白、深灰正文和低饱和蓝绿色；禁止霓虹、发光、玻璃拟态和大面积渐变。
- 首页完全无图，通过排版、留白、轻边框与低饱和状态色形成自然层级。
- 1440×900 和 390×844 视口均不得产生水平滚动。

---

### Task 1: 指标样本存储

**Files:**
- Modify: `storage/database.js`
- Create: `test/metric-storage.test.js`

**Interfaces:**
- Produces: `storage.metrics.createSuccess(hostId, metrics)`、`createFailure(hostId, errorCode, collectedAt)`、`listSince(hostId, sinceAt)`、`latestSuccess(hostId)`、`prune(before)`。
- Sample shape: `{ id, hostId, status, cpuPercent, memoryUsedMb, memoryTotalMb, diskUsedPercent, load1, uptimeSeconds, errorCode, collectedAt }`。

- [ ] **Step 1: Write the failing storage tests**

```js
test('metric samples store successes, failures and query in time order', () => {
  const storage = openDatabase(':memory:');
  const host = storage.hosts.create(VALID_HOST);
  storage.metrics.createSuccess(host.id, sampleAt('2026-08-11T00:05:00.000Z'));
  storage.metrics.createFailure(host.id, 'SSH_CONNECTION_FAILED', '2026-08-11T00:10:00.000Z');
  const rows = storage.metrics.listSince(host.id, '2026-08-11T00:00:00.000Z');
  assert.equal(rows.length, 2);
  assert.equal(rows[1].cpuPercent, null);
  assert.equal(rows[1].errorCode, 'SSH_CONNECTION_FAILED');
  storage.close();
});

test('metric retention and host cascade remove only targeted samples', () => {
  const storage = openDatabase(':memory:');
  const first = storage.hosts.create({ ...VALID_HOST, name: 'first' });
  const second = storage.hosts.create({ ...VALID_HOST, name: 'second', address: 'second.example.com' });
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
```

- [ ] **Step 2: Run test to verify RED**

Run: `node --test --test-reporter=spec test/metric-storage.test.js`

Expected: FAIL because `storage.metrics` does not exist.

- [ ] **Step 3: Add the table, index and repository methods**

```sql
CREATE TABLE IF NOT EXISTS metric_samples (
  id INTEGER PRIMARY KEY,
  host_id INTEGER NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('success', 'failure')),
  cpu_percent REAL,
  memory_used_mb INTEGER,
  memory_total_mb INTEGER,
  disk_percent REAL,
  load_1 REAL,
  uptime_seconds INTEGER,
  error_code TEXT,
  collected_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_metric_samples_host_time
  ON metric_samples(host_id, collected_at);
```

Use prepared statements only. Map snake_case database columns to the camelCase interface above. `createSuccess` fills all numeric fields and a `NULL` error; `createFailure` fills only `hostId`, `status`, `errorCode`, and `collectedAt`.

- [ ] **Step 4: Run targeted tests to verify GREEN**

Run: `node --test --test-reporter=spec test/metric-storage.test.js test/hosts.test.js`

Expected: all targeted tests PASS.

- [ ] **Step 5: Commit checkpoint**

```bash
git add storage/database.js test/metric-storage.test.js
git commit -m "feat: store host metric samples"
```

---

### Task 2: 后台指标采样器

**Files:**
- Create: `services/metric-sampler.js`
- Create: `test/metric-sampler.test.js`
- Modify: `app.js`
- Modify: `server.js`
- Modify: `test-support/helpers.js`

**Interfaces:**
- Consumes: Task 1 `storage.metrics` repository and existing `collectMetrics(sshService, host, { clock })`.
- Produces: `createMetricSampler({ storage, sshService, collector, clock, intervalMs, retentionMs, timers, logger })` returning `{ start(), stop(), runOnce(), isRunning() }`.
- Produces: `app.locals.startServices()` and async-safe `app.locals.close()` lifecycle hooks.

- [ ] **Step 1: Write failing sampler lifecycle tests**

```js
test('sampler runs immediately, stores each host and prunes retention', async () => {
  const events = [];
  const storage = {
    hosts: { list: () => [{ id: 1 }, { id: 2 }] },
    metrics: {
      createSuccess: (hostId, metrics) => events.push(['success', hostId, metrics]),
      createFailure: (hostId, code, at) => events.push(['failure', hostId, code, at]),
      prune: (before) => events.push(['prune', before]),
    },
  };
  const sampler = createMetricSampler({
    storage,
    sshService: {},
    clock: () => new Date('2026-08-11T00:00:00.000Z'),
    collector: async (ssh, host) => {
      if (host.id === 2) {
        throw Object.assign(new Error('private connection detail'), { code: 'SSH_CONNECTION_FAILED' });
      }
      return { cpuPercent: 12, collectedAt: '2026-08-11T00:00:00.000Z' };
    },
  });
  assert.equal(await sampler.runOnce(), true);
  assert.deepEqual(events[0].slice(0, 2), ['success', 1]);
  assert.deepEqual(events[1], ['failure', 2, 'SSH_CONNECTION_FAILED', '2026-08-11T00:00:00.000Z']);
  assert.deepEqual(events[2], ['prune', '2026-08-04T00:00:00.000Z']);
});

test('sampler skips an interval while the previous run is active', async () => {
  let release;
  let calls = 0;
  const blocked = new Promise((resolve) => { release = resolve; });
  const sampler = createMetricSampler({
    storage: fakeStorage([{ id: 1 }]),
    sshService: {},
    collector: async () => { calls += 1; await blocked; return sample; },
  });
  const first = sampler.runOnce();
  assert.equal(await sampler.runOnce(), false);
  assert.equal(calls, 1);
  release();
  await first;
});

test('stop clears the timer and prevents future scheduled work', async () => {
  const timers = fakeTimers();
  let calls = 0;
  const sampler = createMetricSampler({
    storage: fakeStorage([{ id: 1 }]),
    sshService: {},
    timers,
    collector: async () => { calls += 1; return sample; },
  });
  await sampler.start();
  sampler.stop();
  await timers.trigger();
  assert.equal(calls, 1);
  assert.equal(timers.wasCleared(), true);
});
```

- [ ] **Step 2: Run test to verify RED**

Run: `node --test --test-reporter=spec test/metric-sampler.test.js`

Expected: FAIL because `services/metric-sampler.js` is missing.

- [ ] **Step 3: Implement the minimal sampler**

```js
function safeErrorCode(error) {
  return /^[A-Z0-9_]{3,64}$/.test(error?.code || '') ? error.code : 'METRICS_COLLECTION_FAILED';
}

async function runOnce() {
  if (running) return false;
  running = true;
  try {
    for (const host of storage.hosts.list()) {
      try {
        storage.metrics.createSuccess(host.id, await collector(sshService, host, { clock }));
      } catch (error) {
        storage.metrics.createFailure(host.id, safeErrorCode(error), clock().toISOString());
      }
    }
    storage.metrics.prune(new Date(clock().getTime() - retentionMs).toISOString());
    return true;
  } finally {
    running = false;
  }
}
```

`start()` calls `runOnce()` without blocking HTTP startup and installs one interval. `server.js` calls `app.locals.startServices()` after creating the app. Tests that only call `createApp()` do not automatically start background work.

- [ ] **Step 4: Run sampler and lifecycle tests to verify GREEN**

Run: `node --test --test-reporter=spec test/metric-sampler.test.js test/app.test.js`

Expected: all targeted tests PASS and the process exits without leaked timers.

- [ ] **Step 5: Commit checkpoint**

```bash
git add services/metric-sampler.js test/metric-sampler.test.js app.js server.js test-support/helpers.js
git commit -m "feat: sample host metrics in background"
```

---

### Task 3: Dashboard 聚合服务与 API

**Files:**
- Create: `services/dashboard.js`
- Create: `test/dashboard.test.js`
- Modify: `routes/api.js`
- Modify: `storage/database.js`
- Modify: `test/operations.test.js`

**Interfaces:**
- Consumes: `storage.metrics.listSince/latestSuccess`、`storage.audits.listForHost`、`sshService.execute`、`minecraft.statusCommand`。
- Produces: `buildDashboard({ storage, sshService, minecraft, host, clock, windowMs })`.
- Produces: authenticated `GET /api/hosts/:hostId/dashboard?window=24h`.
- Response: `{ host, current, freshness, series, services, recentEvents }` with no `keyPath`.

- [ ] **Step 1: Write failing aggregation and endpoint tests**

```js
test('dashboard returns current metrics, 24 hour series and fresh state', async () => {
  const { storage, host } = seededStorage();
  storage.metrics.createSuccess(host.id, sampleAt('2026-08-09T23:59:00.000Z'));
  storage.metrics.createSuccess(host.id, sampleAt('2026-08-10T12:00:00.000Z'));
  storage.metrics.createSuccess(host.id, sampleAt('2026-08-11T00:00:00.000Z'));
  const result = await buildDashboard({
    storage, host, sshService: healthySsh, minecraft, clock: fixedClock, windowMs: DAY,
  });
  assert.equal(result.series.length, 2);
  assert.equal(result.current.collectedAt, '2026-08-11T00:00:00.000Z');
  assert.equal(result.freshness, 'fresh');
  assert.equal(result.services.find((item) => item.id === 'nginx').state, 'running');
  storage.close();
});

test('dashboard keeps failures as null metric breakpoints and exposes safe codes', async () => {
  const { storage, host } = seededStorage();
  storage.metrics.createFailure(host.id, 'SSH_CONNECTION_FAILED', '2026-08-10T23:55:00.000Z');
  const result = await buildDashboard({
    storage, host, sshService: healthySsh, minecraft, clock: fixedClock, windowMs: DAY,
  });
  assert.equal(result.series[0].cpuPercent, null);
  assert.equal(result.series[0].errorCode, 'SSH_CONNECTION_FAILED');
  assert.equal(result.recentEvents[0].code, 'SSH_CONNECTION_FAILED');
  storage.close();
});

test('dashboard endpoint rejects unknown windows and unauthenticated access', async () => {
  const context = createTestContext({ sshService: healthySsh });
  const agent = request.agent(context.app);
  assert.equal((await agent.get('/api/hosts/1/dashboard?window=24h')).status, 401);
  await authenticate(agent);
  const host = (await agent.post('/api/hosts').send(VALID_HOST)).body.host;
  const response = await agent.get(`/api/hosts/${host.id}/dashboard?window=7d`);
  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'INVALID_DASHBOARD_WINDOW');
  context.close();
});

test('dashboard response never exposes SSH key path or raw SSH errors', async () => {
  const context = createTestContext({ sshService: healthySsh });
  const agent = request.agent(context.app);
  await authenticate(agent);
  const host = (await agent.post('/api/hosts').send(VALID_HOST)).body.host;
  context.app.locals.storage.metrics.createFailure(
    host.id, 'SSH_CONNECTION_FAILED', '2026-08-10T23:55:00.000Z',
  );
  const response = await agent.get(`/api/hosts/${host.id}/dashboard?window=24h`);
  const serialized = JSON.stringify(response.body);
  assert.doesNotMatch(serialized, /panel_ssh_key|private connection detail/);
  context.close();
});
```

- [ ] **Step 2: Run tests to verify RED**

Run: `node --test --test-reporter=spec test/dashboard.test.js test/operations.test.js`

Expected: FAIL with a 404 endpoint or missing dashboard module.

- [ ] **Step 3: Implement fixed service checks and dashboard aggregation**

Use one code-owned systemd command for `nginx` and `mc-panel`; reuse `minecraft.statusCommand` for Minecraft. Map status values to `running`, `stopped`, `error`, or `unknown`. A successful SSH command marks SSH as `running`; a thrown SSH error makes all service checks `unknown` and does not discard stored metrics.

```js
const freshness = current == null
  ? 'empty'
  : clock().getTime() - Date.parse(current.collectedAt) <= 10 * 60 * 1000
    ? 'fresh'
    : 'stale';
```

Return only `{ id, name, address, port, username }` for the selected host. Merge metric failures and host-specific audit events, sort descending, and limit to 10 recent events.

- [ ] **Step 4: Run API tests to verify GREEN**

Run: `node --test --test-reporter=spec test/dashboard.test.js test/operations.test.js test/audits.test.js`

Expected: all targeted tests PASS.

- [ ] **Step 5: Commit checkpoint**

```bash
git add services/dashboard.js routes/api.js storage/database.js test/dashboard.test.js test/operations.test.js
git commit -m "feat: add host dashboard API"
```

---

### Task 4: 轻量 SVG 趋势工具与前端数据流

**Files:**
- Create: `public/charts.js`
- Create: `test/charts.test.js`
- Modify: `public/index.html`
- Modify: `public/app.js`
- Modify: `public/api.js`

**Interfaces:**
- Consumes: Dashboard API Task 3 response.
- Produces: `window.YummyOpsCharts.buildSegments(samples, metricKey, width, height)` and `formatAxisRange(samples, metricKey)`.
- Produces: Vue state `dashboard`, `dashboardLoading`, `dashboardError`, `trendMetric`, `trendOptions`, `chartSegments`.

- [ ] **Step 1: Write failing pure chart tests**

```js
test('chart segments preserve failure gaps instead of drawing zeros', () => {
  const segments = charts.buildSegments([
    { status: 'success', cpuPercent: 20 },
    { status: 'failure', cpuPercent: null },
    { status: 'success', cpuPercent: 40 },
  ], 'cpuPercent', 100, 40);
  assert.equal(segments.length, 2);
  assert.doesNotMatch(segments.flat().join(' '), /NaN/);
});
```

- [ ] **Step 2: Run chart tests to verify RED**

Run: `node --test --test-reporter=spec test/charts.test.js`

Expected: FAIL because `public/charts.js` is missing.

- [ ] **Step 3: Implement pure normalization and load one dashboard request**

The chart helper splits samples whenever `status !== 'success'` or the selected value is non-finite. Memory uses `(memoryUsedMb / memoryTotalMb) * 100`; CPU and disk use percent; load uses its observed maximum with a minimum domain of `1`.

Replace the overview's separate metrics/status requests with:

```js
dashboard.value = await api.get(`/api/hosts/${selectedHostId.value}/dashboard?window=24h`);
mcStatus.online = dashboard.value.services.some(
  (service) => service.id === 'minecraft' && service.state === 'running',
);
```

On refresh failure, preserve the previous successful `dashboard` value and set a non-blocking error message.

- [ ] **Step 4: Build the Vue render function and verify tests**

Run: `npm run build:template`

Run: `node --test --test-reporter=spec test/charts.test.js test/api-client.test.js test/ui.test.js`

Expected: all targeted tests PASS and `public/render.js` is regenerated.

- [ ] **Step 5: Commit checkpoint**

```bash
git add public/charts.js public/index.html public/app.js public/render.js test/charts.test.js
git commit -m "feat: connect dashboard trends to the UI"
```

---

### Task 5: 无图简洁首页与响应式布局

**Files:**
- Modify: `public/index.html`
- Modify: `public/style.css`
- Modify: `public/app.js`
- Modify: `test/ui.test.js`
- Modify: `docs/screenshots/desktop-dashboard.png`
- Modify: `docs/screenshots/mobile-dashboard.png`

**Interfaces:**
- Consumes: Task 4 Vue state and chart segments.
- Produces: accessible desktop/mobile dashboard with summary cards, main trend, services, events and host information.

- [ ] **Step 1: Write failing UI contract tests**

```js
test('dashboard uses the restrained Chinese-first monitoring layout', () => {
  const index = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.match(index, /主机运行概览/);
  assert.match(index, /aria-label="24 小时资源趋势"/);
  assert.match(index, /服务状态/);
  assert.match(index, /最近事件/);
  assert.doesNotMatch(index, /server-room-hero|background-image/);
  assert.doesNotMatch(index, /LIVE INFRASTRUCTURE|CONTROL ROOM/);
  assert.doesNotMatch(index, /https?:\/\/[^"']+\.(?:png|jpe?g|webp|woff2?)/i);
});
```

- [ ] **Step 2: Run UI tests to verify RED**

Run: `node --test --test-reporter=spec test/ui.test.js`

Expected: FAIL on the new dashboard copy and structure.

- [ ] **Step 3: Establish an image-free visual hierarchy**

Use a warm off-white surface, a short muted-teal accent line, restrained serif display type, and a compact freshness card. Do not add photos, illustrations, background images, neon effects, decorative grids, or external visual assets.

- [ ] **Step 4: Rebuild the dashboard template**

Desktop order: title/host/freshness/refresh → four compact metric cards → one selectable trend chart → service states → recent events → host information. Mobile order is the same, with cards in a 2×2 grid and all later sections in one column.

Use Chinese primary labels. Keep the visual direction restrained: warm gray canvas, off-white cards, charcoal text, muted teal action color, soft one-pixel borders and small-radius corners. Use text/icon/color together for state. Respect `prefers-reduced-motion`.

- [ ] **Step 5: Rebuild template and verify DOM contracts**

Run: `npm run build:template`

Run: `node --test --test-reporter=spec test/ui.test.js test/charts.test.js`

Expected: targeted tests PASS.

- [ ] **Step 6: Run real browser responsive QA**

Start locally with an isolated temporary database, create a test admin/host, seed samples through the repository, and inspect 1440×900 plus 390×844. Verify no horizontal scroll, all controls are reachable, failures create chart gaps, and stale/empty/error states use explicit text.

Replace `docs/screenshots/desktop-dashboard.png` and `docs/screenshots/mobile-dashboard.png` with sanitized screenshots from the local test data environment.

- [ ] **Step 7: Commit checkpoint**

```bash
git add public/index.html public/style.css public/app.js public/render.js test/ui.test.js docs/screenshots
git commit -m "feat: redesign the monitoring dashboard"
```

---

### Task 6: 产品文案与真实部署说明

**Files:**
- Modify: `README.md`
- Modify: `docs/README.en.md`
- Modify: `docs/architecture.md`
- Modify: `docs/deployment-ubuntu-24.04.md`
- Modify: `docs/screenshots/README.md`
- Modify: `deploy/nginx-mc-panel.conf`
- Modify: `Caddyfile`
- Modify: `test/deployment.test.js`

**Interfaces:**
- Consumes: generic production baseline `/opt/mc-panel`、Nginx + systemd、loopback `127.0.0.1:5000`; the real hostname stays outside Git.
- Produces: one consistent product narrative and documented alternative Docker/Caddy deployment.

- [ ] **Step 1: Write failing deployment/documentation assertions**

```js
test('live deployment documentation matches the production host', () => {
  const readme = read('README.md');
  const guide = read('docs/deployment-ubuntu-24.04.md');
  const nginx = read('deploy/nginx-mc-panel.conf');
  assert.match(readme, /https:\/\/panel\.example\.com/);
  assert.match(readme, /Minecraft 应用适配器/);
  assert.match(guide, /\/opt\/mc-panel/);
  assert.match(guide, /systemd \+ Nginx/);
  assert.match(nginx, /server_name panel\.example\.com;/);
});
```

- [ ] **Step 2: Run tests to verify RED**

Run: `node --test --test-reporter=spec test/deployment.test.js`

Expected: FAIL because the current documentation still hardcodes a private hostname and presents Docker/Caddy as the active production path.

- [ ] **Step 3: Align docs and configurations**

Make systemd + Nginx the documented live deployment. Keep Docker + Caddy as a supported alternative in a separate clearly labelled section. Update the architecture diagram to show a reverse-proxy abstraction with the live implementation named. Update the online-demo section, screenshots and feature list to describe the monitoring dashboard accurately.

- [ ] **Step 4: Verify documentation contracts**

Run: `node --test --test-reporter=spec test/deployment.test.js test/ui.test.js`

Expected: all targeted tests PASS.

- [ ] **Step 5: Commit checkpoint**

```bash
git add README.md docs Caddyfile deploy/nginx-mc-panel.conf test/deployment.test.js
git commit -m "docs: align product and production deployment"
```

---

### Task 7: 完整验证与 TDD 证据

**Files:**
- Create: `docs/testing/2026-08-11-monitoring-dashboard.tdd.md`
- Modify: `docs/ai-development-log.md`

**Interfaces:**
- Consumes: all prior tasks and their RED/GREEN outputs.
- Produces: reproducible evidence map and release-ready verification result.

- [ ] **Step 1: Run static/template checks**

Run: `npm run check`

Expected: exit 0 with a current `public/render.js`.

- [ ] **Step 2: Run the full test and security verification**

Run: `npm run verify`

Expected: all tests PASS, syntax checks PASS, and production dependency audit reports 0 vulnerabilities.

- [ ] **Step 3: Verify coverage using Node's native coverage**

Run: `node --test --experimental-test-coverage test/*.test.js`

Expected: aggregate line coverage at least 80%; record exact output and any justified gaps.

- [ ] **Step 4: Review the implementation against every spec section**

Check storage, sampler, API, UI states, security, performance, desktop/mobile, release and rollback requirements. Record each guarantee, command, result and evidence in `docs/testing/2026-08-11-monitoring-dashboard.tdd.md` without inventing results.

- [ ] **Step 5: Review repository changes**

Run: `git diff --check`

Run: `git status --short`

Run: `git log --oneline main..HEAD`

Expected: no whitespace errors, only intentional files changed, and all checkpoint commits are reachable from the feature branch.

- [ ] **Step 6: Commit final evidence**

```bash
git add docs/testing/2026-08-11-monitoring-dashboard.tdd.md docs/ai-development-log.md
git commit -m "docs: record monitoring dashboard verification"
```

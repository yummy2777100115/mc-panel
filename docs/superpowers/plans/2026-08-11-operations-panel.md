# Operations Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将现有 MC Panel 升级为安全、可测试、可在 Ubuntu 24.04 公开演示的通用服务器运维面板，并以 Minecraft 作为第一个应用模块。

**Architecture:** Vue 3 单页界面调用分层 Express API；SQLite 保存管理员、主机元数据、会话和审计日志；SSH 连接器只执行应用适配器提供的固定命令。生产环境由 Docker Compose 运行，应用仅监听内部 5000 端口，Caddy 负责域名和 HTTPS。

**Tech Stack:** Node.js 22、Express 4、Vue 3、Element Plus、SQLite、Zod、bcryptjs、ssh2、node:test、Supertest、Docker Compose、Caddy。

## Global Constraints

- 所有 `/api` 业务接口默认要求管理员登录，仅初始化、登录和健康检查公开。
- 浏览器、数据库、日志和 Session 均不得保存 SSH 明文密码。
- 不提供任意 Web 终端；应用操作必须映射到固定命令及经过验证的参数。
- 服务器路径必须为绝对路径并通过字符白名单；备份文件名必须由服务端生成。
- 生产环境使用非 root 用户，5000 端口不得发布到公网，仅开放 80/443。
- 每项行为修改必须先有能正确失败的自动化测试，再写最小实现。
- 不改动与本项目目标无关的文件，不在仓库中提交密钥、密码、数据库或运行日志。

---

## File Structure

```text
server.js                     仅启动 HTTP 服务
app.js                        创建并配置 Express 应用
config.js                     解析和校验环境变量
middleware/auth.js            API 会话鉴权
middleware/errors.js          统一错误响应
storage/database.js           SQLite 连接、迁移和仓储接口
storage/session-store.js      基于 SQLite 的 Express Session Store
security/passwords.js         密码哈希与校验
security/validation.js        主机、路径、文件名和动作参数校验
services/ssh.js               SSH 连接与固定命令执行
services/monitor.js           服务器指标采集
services/audit.js             审计事件写入
apps/minecraft.js             Minecraft 操作白名单和命令定义
routes/auth.js                初始化、登录、退出、当前会话
routes/hosts.js               主机管理与连接检查
routes/api.js                 监控、Minecraft、日志与备份 API
public/                       Vue 管理界面
test/                         node:test 与 Supertest 测试
Dockerfile                    生产镜像
compose.yaml                  应用与 Caddy
Caddyfile                     域名和 HTTPS 反向代理
```

### Task 1: Test Harness and App Factory

**Files:**
- Create: `app.js`
- Create: `test/helpers.js`
- Create: `test/app.test.js`
- Modify: `server.js`
- Modify: `package.json`

**Interfaces:**
- Produces: `createApp(overrides = {}) -> Express.Application`
- Produces: `createTestApp(overrides = {}) -> Express.Application`

- [ ] **Step 1: Add the test command and Supertest**

```json
{
  "scripts": {
    "start": "node server.js",
    "test": "node --test --test-reporter=spec",
    "check": "node --check server.js && node --check app.js"
  },
  "devDependencies": {
    "supertest": "^7.1.4"
  }
}
```

- [ ] **Step 2: Write a failing health-check test**

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../app');

test('GET /api/health returns service status without a session', async () => {
  const response = await request(createApp()).get('/api/health');
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { ok: true, service: 'mc-panel' });
});
```

- [ ] **Step 3: Run the test and confirm RED**

Run: `npm test -- test/app.test.js`

Expected: FAIL because `../app` does not exist.

- [ ] **Step 4: Extract the app factory and implement the health route**

```js
function createApp() {
  const app = express();
  app.use(express.json({ limit: '32kb' }));
  app.get('/api/health', (req, res) => {
    res.json({ ok: true, service: 'mc-panel' });
  });
  return app;
}

module.exports = { createApp };
```

`server.js` must call `createApp().listen(...)` and contain no middleware or route registration.

- [ ] **Step 5: Run tests and commit**

Run: `npm test`

Expected: PASS.

```bash
git add app.js server.js package.json package-lock.json test
git commit -m "test: add app factory and HTTP harness"
```

### Task 2: Persistent Storage and Administrator Authentication

**Files:**
- Create: `storage/database.js`
- Create: `storage/session-store.js`
- Create: `security/passwords.js`
- Create: `middleware/auth.js`
- Rewrite: `routes/auth.js`
- Create: `test/auth.test.js`
- Modify: `app.js`
- Modify: `package.json`

**Interfaces:**
- Produces: `openDatabase(filename) -> { db, admins, hosts, audits }`
- Produces: `SqliteSessionStore` implementing `get`, `set`, `destroy`, and expired-session cleanup
- Produces: `hashPassword(password) -> Promise<string>`
- Produces: `verifyPassword(password, hash) -> Promise<boolean>`
- Produces: `requireAuth(req, res, next)` returning HTTP 401 when `req.session.adminId` is absent

- [ ] **Step 1: Add storage and security dependencies**

Add `better-sqlite3`, `bcryptjs`, `helmet`, `express-rate-limit`, and `zod`; run `npm install` to update the lock file. Implement the Session Store locally so sessions use the same SQLite connection without adding an unmaintained store dependency.

- [ ] **Step 2: Write failing authentication tests**

```js
test('management API rejects an unauthenticated request', async () => {
  const response = await request(app).get('/api/session');
  assert.equal(response.status, 401);
});

test('initialization creates one administrator and cannot run twice', async () => {
  const first = await request(app).post('/api/setup').send({
    username: 'admin', password: 'Correct-Horse-2026!'
  });
  const second = await request(app).post('/api/setup').send({
    username: 'other', password: 'Another-Strong-2026!'
  });
  assert.equal(first.status, 201);
  assert.equal(second.status, 409);
});

test('login rotates the session and never returns a password', async () => {
  const agent = request.agent(app);
  await setupAdmin(agent);
  const response = await agent.post('/api/login').send({
    username: 'admin', password: 'Correct-Horse-2026!'
  });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { ok: true, username: 'admin' });
  assert.equal(JSON.stringify(response.body).includes('password'), false);
});
```

- [ ] **Step 3: Run the authentication tests and confirm RED**

Run: `npm test -- test/auth.test.js`

Expected: FAIL because setup, persistent administrators, and authorization do not exist.

- [ ] **Step 4: Implement schema and authentication**

Create tables with exact responsibilities:

```sql
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS hosts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  port INTEGER NOT NULL,
  username TEXT NOT NULL,
  key_path TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY,
  admin_id INTEGER,
  host_id INTEGER,
  action TEXT NOT NULL,
  outcome TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
```

Validate usernames as `^[A-Za-z0-9_-]{3,32}$` and passwords as 12-128 characters. Hash passwords with bcrypt cost 12. Regenerate the Session ID after successful login. Apply the authentication middleware before all protected routers.

- [ ] **Step 5: Add security middleware and verify GREEN**

Use Helmet, a 32 KB JSON body limit, strict cookies, and a login limiter of five failures per 15 minutes. Production cookies must use `secure: true`; tests and local development use `secure: false`.

Run: `npm test`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add app.js routes/auth.js storage security middleware package.json package-lock.json test/auth.test.js
git commit -m "feat: add secure administrator authentication"
```

### Task 3: Validated Hosts and SSH Key Connections

**Files:**
- Create: `security/validation.js`
- Create: `services/ssh.js`
- Create: `routes/hosts.js`
- Create: `test/hosts.test.js`
- Modify: `app.js`

**Interfaces:**
- Produces: `hostSchema.parse(input)` with `{ name, address, port, username, keyPath }`
- Produces: `validateAbsoluteLinuxPath(value) -> string`
- Produces: `SshService.execute(host, commandSpec) -> Promise<{ stdout, stderr, code }>`
- Produces: REST endpoints `/api/hosts` and `/api/hosts/:id/check`

- [ ] **Step 1: Write failing validation and authorization tests**

```js
test('host creation rejects shell metacharacters in key paths', async () => {
  const response = await authenticatedAgent.post('/api/hosts').send({
    name: 'demo', address: '127.0.0.1', port: 22,
    username: 'deploy', keyPath: '/keys/id_ed25519;touch /tmp/pwned'
  });
  assert.equal(response.status, 400);
});

test('host records never accept or return passwords', async () => {
  const response = await authenticatedAgent.post('/api/hosts').send({
    name: 'demo', address: '127.0.0.1', port: 22,
    username: 'deploy', keyPath: '/run/secrets/panel_ssh_key', password: 'secret'
  });
  assert.equal(response.status, 400);
});
```

- [ ] **Step 2: Run tests and confirm RED**

Run: `npm test -- test/hosts.test.js`

Expected: FAIL because the host API and schemas do not exist.

- [ ] **Step 3: Implement schemas and host repository**

Accept addresses as valid IPv4, IPv6, or DNS hostnames; ports as integers 1-65535; usernames as `^[a-z_][a-z0-9_-]{0,31}$`; and key paths as absolute Linux paths matching `^/[A-Za-z0-9._/-]+$`. Reject unknown object keys with Zod `.strict()`.

- [ ] **Step 4: Implement SSH service without shell construction**

`SshService.execute` must receive a server-owned command string only. It reads the private key from `keyPath`, sets an eight-second connection timeout and ten-second command timeout, limits combined output to 256 KB, closes connections on every path, and maps errors to `SSH_TIMEOUT`, `SSH_AUTH_FAILED`, or `SSH_COMMAND_FAILED`.

- [ ] **Step 5: Verify GREEN and commit**

Run: `npm test`

Expected: PASS.

```bash
git add app.js routes/hosts.js security/validation.js services/ssh.js storage/database.js test/hosts.test.js
git commit -m "feat: add validated SSH host management"
```

### Task 4: Monitoring and Minecraft Command Whitelist

**Files:**
- Create: `services/monitor.js`
- Create: `apps/minecraft.js`
- Rewrite: `routes/api.js`
- Create: `test/minecraft.test.js`
- Create: `test/monitor.test.js`

**Interfaces:**
- Produces: `collectMetrics(sshService, host) -> Promise<Metrics>`
- Produces: `minecraftCommand(action, options) -> { command, auditDetail }`
- Produces: `/api/hosts/:hostId/metrics`
- Produces: `/api/hosts/:hostId/apps/minecraft/actions`

- [ ] **Step 1: Write failing whitelist tests**

```js
test('unknown Minecraft actions are rejected', () => {
  assert.throws(() => minecraftCommand('shell', { value: 'rm -rf /' }), /unsupported action/i);
});

test('player operations reject invalid player names', () => {
  assert.throws(() => minecraftCommand('op', { player: 'Steve;id' }), /invalid player/i);
});

test('status parsing splits on whitespace', () => {
  assert.deepEqual(parseProcessStats('1234 4.2 7.1'), {
    pid: 1234, memoryPercent: 4.2, cpuPercent: 7.1
  });
});
```

- [ ] **Step 2: Run tests and confirm RED**

Run: `npm test -- test/minecraft.test.js test/monitor.test.js`

Expected: FAIL because whitelist builders and metric parsing do not exist.

- [ ] **Step 3: Implement fixed application operations**

Support only `start`, `stop`, `restart`, `save`, `say`, `op`, `deop`, `whitelist-add`, `whitelist-remove`, `weather`, `time`, and `difficulty`. Validate player names as `^[A-Za-z0-9_]{1,16}$`; announcements as printable text up to 120 characters with newlines removed; and enum arguments against explicit arrays. Escape each permitted argument with a single POSIX-shell quoting helper covered by tests.

- [ ] **Step 4: Implement monitoring**

Collect metrics with a fixed command returning machine-readable fields. Normalize the response to:

```js
{
  cpuPercent: 12.4,
  memoryUsedMb: 2048,
  memoryTotalMb: 4096,
  diskUsedPercent: 36,
  load1: 0.41,
  uptimeSeconds: 82400,
  collectedAt: '2026-08-11T00:00:00.000Z'
}
```

- [ ] **Step 5: Verify GREEN and commit**

Run: `npm test`

Expected: PASS.

```bash
git add apps services/monitor.js routes/api.js test/minecraft.test.js test/monitor.test.js
git commit -m "feat: add monitored Minecraft application controls"
```

### Task 5: Safe Backups and Audit Trail

**Files:**
- Create: `services/audit.js`
- Create: `services/backups.js`
- Create: `routes/audits.js`
- Create: `test/backups.test.js`
- Create: `test/audits.test.js`
- Modify: `routes/api.js`

**Interfaces:**
- Produces: `createBackupName(clock) -> mc-YYYYMMDD-HHmmss.tar.gz`
- Produces: `assertBackupName(filename) -> string`
- Produces: `recordAudit({ adminId, hostId, action, outcome, detail })`
- Produces: `/api/hosts/:hostId/apps/minecraft/backups`
- Produces: `/api/audits`

- [ ] **Step 1: Write failing traversal and audit-redaction tests**

```js
test('backup download rejects traversal and non-managed filenames', async () => {
  const response = await authenticatedAgent
    .get('/api/hosts/1/apps/minecraft/backups/%2e%2e%2fetc%2fpasswd');
  assert.equal(response.status, 400);
});

test('audit detail redacts credential fields', () => {
  const detail = sanitizeAuditDetail({ action: 'connect', password: 'secret', key: 'private' });
  assert.deepEqual(detail, { action: 'connect' });
});
```

- [ ] **Step 2: Run tests and confirm RED**

Run: `npm test -- test/backups.test.js test/audits.test.js`

Expected: FAIL because the secure backup and audit services do not exist.

- [ ] **Step 3: Implement server-owned backup operations**

Generate backup filenames exclusively on the server. Accept downloads only when names match `^mc-\d{8}-\d{6}\.tar\.gz$`. Resolve the backup directory from the stored Minecraft configuration, and ensure every resolved path remains inside that directory before local or SFTP streaming.

- [ ] **Step 4: Implement audit writes for every state change**

Record successful and failed login, host creation/update/delete, connection check, Minecraft action, and backup creation/download. Audit detail must allow only scalar `action`, `target`, `errorCode`, and `filename` fields.

- [ ] **Step 5: Verify GREEN and commit**

Run: `npm test`

Expected: PASS.

```bash
git add services/backups.js services/audit.js routes/api.js routes/audits.js test/backups.test.js test/audits.test.js
git commit -m "feat: secure backups and record audit events"
```

### Task 6: Production-Quality Vue Interface

**Files:**
- Rewrite: `public/index.html`
- Rewrite: `public/app.js`
- Rewrite: `public/style.css`
- Create: `test/ui-assets.test.js`

**Interfaces:**
- Consumes: authentication, hosts, metrics, Minecraft, backup, and audit APIs from Tasks 2-5
- Produces: responsive pages `overview`, `hosts`, `applications`, `backups`, and `audit`

- [ ] **Step 1: Write failing UI asset tests**

```js
test('production UI contains the five primary navigation destinations', () => {
  const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  for (const route of ['overview', 'hosts', 'applications', 'backups', 'audit']) {
    assert.match(source, new RegExp(`name:\\s*["']${route}["']`));
  }
});

test('browser storage never persists passwords or SSH credentials', () => {
  const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  assert.doesNotMatch(source, /localStorage|sessionStorage/);
});
```

- [ ] **Step 2: Run tests and confirm RED**

Run: `npm test -- test/ui-assets.test.js`

Expected: FAIL because the current UI has no product navigation and stores login data in local storage.

- [ ] **Step 3: Implement the responsive interface**

Use a dark operations theme with a fixed desktop sidebar and mobile drawer. The overview displays host health cards, aggregate resource use, latest audit events, and clear empty/error/loading states. Destructive actions require a confirmation dialog and disable while a request is active. Never render raw HTML from API data.

- [ ] **Step 4: Verify UI behavior**

Run: `npm test`

Run: `npm start`, then manually verify login, mobile width 390 px, desktop width 1440 px, loading states, failed SSH state, action confirmation, backup download, logout, and browser refresh.

Expected: all automated tests pass and the manual checklist has no broken layout or console errors.

- [ ] **Step 5: Commit**

```bash
git add public test/ui-assets.test.js
git commit -m "feat: build responsive operations dashboard"
```

### Task 7: Container Deployment and HTTPS

**Files:**
- Create: `Dockerfile`
- Create: `.dockerignore`
- Create: `compose.yaml`
- Create: `Caddyfile`
- Create: `.env.example`
- Modify: `.gitignore`
- Create: `test/deployment.test.js`

**Interfaces:**
- Produces: `docker compose up -d --build`
- Produces: HTTPS endpoint using the deployer's private domain; public examples use `https://panel.example.com`

- [ ] **Step 1: Write failing deployment-policy tests**

```js
test('compose does not publish application port 5000', () => {
  const compose = fs.readFileSync(path.join(__dirname, '../compose.yaml'), 'utf8');
  assert.doesNotMatch(compose, /5000:5000/);
  assert.match(compose, /expose:\s*\r?\n\s*- ["']?5000/);
});

test('Caddy terminates HTTPS for the production domain', () => {
  const caddy = fs.readFileSync(path.join(__dirname, '../Caddyfile'), 'utf8');
  assert.match(caddy, /^\{\$PANEL_DOMAIN\}\s*\{/m);
  assert.match(caddy, /reverse_proxy\s+app:5000/);
});
```

- [ ] **Step 2: Run tests and confirm RED**

Run: `npm test -- test/deployment.test.js`

Expected: FAIL because deployment files do not exist.

- [ ] **Step 3: Build a non-root production image**

Use `node:22-bookworm-slim`, `npm ci --omit=dev`, an unprivileged application user, `/data` for SQLite, `/run/secrets/panel_ssh_key` for the SSH key, `NODE_ENV=production`, a health check against `/api/health`, and a read-only root filesystem where compatible.

- [ ] **Step 4: Configure Compose and Caddy**

Only Caddy publishes `80:80` and `443:443`. The app uses `expose: ["5000"]`; persist `/data`; mount the SSH private key read-only; set `SESSION_SECRET` from the server environment; and configure restart policies and health dependencies.

- [ ] **Step 5: Verify build and commit**

Run: `docker compose config`

Run: `docker build -t mc-panel:test .`

Run: `npm test`

Expected: configuration validates, image builds, and tests pass.

```bash
git add Dockerfile .dockerignore compose.yaml Caddyfile .env.example .gitignore test/deployment.test.js
git commit -m "build: add secure container deployment"
```

### Task 8: Portfolio Documentation and Release Verification

**Files:**
- Create: `README.md`
- Create: `docs/README.en.md`
- Create: `docs/architecture.md`
- Create: `docs/ai-development-log.md`
- Create: `docs/deployment-ubuntu-24.04.md`
- Create: `docs/screenshots/README.md`
- Modify: `package.json`

**Interfaces:**
- Produces: a five-minute reviewer path from problem statement to live demo, architecture, security, tests, deployment, and AI collaboration evidence

- [ ] **Step 1: Add a release verification script**

```json
{
  "scripts": {
    "verify": "npm run check && npm test && npm audit --omit=dev"
  }
}
```

- [ ] **Step 2: Write the Chinese and English project narratives**

README sections must be exactly: project outcome, live demo, screenshots, features, architecture, security decisions, local run, tests, Ubuntu deployment, AI collaboration, roadmap, and license. The AI log must distinguish human decisions from AI-assisted implementation and include commands/tests as evidence rather than claiming autonomous authorship.

- [ ] **Step 3: Document production deployment**

The Ubuntu guide must include creating a non-root `panel` user, installing Docker, adding the SSH public key, cloning the repository, creating server-only secrets, starting Compose, checking health, opening only 80/443, closing 5000, rotating credentials, backup/restore, and rollback to the previous image.

- [ ] **Step 4: Run the full verification gate**

Run: `npm run verify`

Run: `docker compose config`

Run: `git diff --check`

Expected: all commands exit 0 and no secret, database, private key, `.env`, or runtime log is tracked by Git.

- [ ] **Step 5: Deploy and capture evidence after explicit approval**

After the user has installed the generated SSH public key and confirmed DNS, connect with the non-root account, deploy with Compose, confirm HTTPS and authentication, verify that public port 5000 is closed, then capture redacted desktop and mobile screenshots. Do not push, publish, or modify the server before that explicit approval.

- [ ] **Step 6: Commit documentation**

```bash
git add README.md docs package.json package-lock.json
git commit -m "docs: present operations panel portfolio project"
```

## Plan Self-Review

- Spec coverage: authentication, hosts, monitoring, Minecraft, backups, audit, UI, tests, Docker, HTTPS, Ubuntu deployment, README, screenshots, and AI collaboration are each assigned to a task.
- Security boundary: no browser-stored SSH password, no arbitrary terminal, no user-owned shell command, no public application port.
- Interface consistency: host IDs and command service outputs are shared consistently from Tasks 3 through 5; UI consumes only documented protected endpoints.
- Deployment boundary: server mutation remains gated on explicit user approval and an SSH key; local implementation can complete independently.

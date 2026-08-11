const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');

function read(filename) {
  return fs.readFileSync(path.join(root, filename), 'utf8');
}

test('production image runs as a non-root user and has a health check', () => {
  const dockerfile = read('Dockerfile');

  assert.match(dockerfile, /^FROM node:22\.\d+\.\d+-bookworm-slim AS runtime$/m);
  assert.match(dockerfile, /^USER panel$/m);
  assert.match(dockerfile, /^HEALTHCHECK /m);
  assert.match(dockerfile, /\/api\/health/);
  assert.doesNotMatch(dockerfile, /(?:PASSWORD|SECRET|PRIVATE_KEY)=/);
});

test('compose publishes only Caddy and keeps application port internal', () => {
  const compose = read('compose.yaml');

  assert.doesNotMatch(compose, /5000:5000/);
  assert.match(compose, /expose:\s*\r?\n\s*- ["']?5000/);
  assert.match(compose, /- ["']80:80["']/);
  assert.match(compose, /- ["']443:443["']/);
  assert.match(compose, /read_only:\s*true/);
  assert.match(compose, /no-new-privileges:true/);
  assert.match(compose, /panel_ssh_key:\s*\r?\n\s*file:/);
  assert.match(compose, /panel-data:\/data/);
});

test('production host binding can be restricted to the loopback interface', () => {
  const script = [
    "process.env.HOST = '127.0.0.1';",
    "process.stdout.write(require('./config').host);",
  ].join('');
  const host = execFileSync(process.execPath, ['-e', script], {
    cwd: root,
    encoding: 'utf8',
  });

  assert.equal(host, '127.0.0.1');
});

test('systemd and Nginx deployment keeps the app non-root behind HTTPS', () => {
  const service = read('deploy/mc-panel.service');
  const nginx = read('deploy/nginx-mc-panel.conf');

  assert.match(service, /^User=panel$/m);
  assert.match(service, /^Group=panel$/m);
  assert.match(service, /^EnvironmentFile=\/etc\/mc-panel\.env$/m);
  assert.match(service, /^NoNewPrivileges=true$/m);
  assert.match(service, /^ProtectSystem=strict$/m);
  assert.match(nginx, /proxy_pass http:\/\/127\.0\.0\.1:5000;/);
  assert.match(nginx, /proxy_set_header X-Forwarded-Proto \$scheme;/);
  assert.match(nginx, /^\s*listen 443 ssl http2;$/m);
  assert.doesNotMatch(nginx, /^\s*http2 on;$/m);
});

test('public deployment files contain only generic host examples', () => {
  const readme = read('README.md');
  const guide = read('docs/deployment-ubuntu-24.04.md');
  const nginx = read('deploy/nginx-mc-panel.conf');
  const combined = [readme, guide, nginx, read('Caddyfile'), read('.env.example')].join('\n');

  assert.match(combined, /panel\.example\.com/);
  assert.match(readme, /Minecraft 应用适配器/);
  assert.match(guide, /\/opt\/mc-panel/);
  assert.match(guide, /systemd \+ Nginx/);
  assert.match(nginx, /server_name panel\.example\.com;/);
});

test('Caddy reads the public hostname from deployment environment', () => {
  const caddy = read('Caddyfile');
  const compose = read('compose.yaml');

  assert.match(caddy, /^\{\$PANEL_DOMAIN\}\s*\{/m);
  assert.match(caddy, /reverse_proxy\s+app:5000/);
  assert.match(compose, /PANEL_DOMAIN:\s*\$\{PANEL_DOMAIN:\?Set PANEL_DOMAIN in \.env\}/);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const { createApp } = require('../app');

test('GET / serves the operations product shell', async () => {
  const app = createApp({
    databaseFilename: ':memory:',
    sessionSecret: 'test-session-secret-that-is-long-enough-for-tests',
    secureCookies: false,
  });

  const response = await request(app).get('/');

  assert.equal(response.status, 200);
  assert.match(response.text, /<title>Yummy Ops<\/title>/);
  assert.match(response.text, /aria-label="主导航"/);
  assert.match(response.text, /主机运行概览/);
  assert.match(response.text, /aria-label="24 小时资源趋势"/);
  assert.match(response.text, /服务状态/);
  assert.match(response.text, /最近事件/);
  assert.match(response.text, /minlength="8"[^>]*placeholder="至少 8 位"/);
  assert.doesNotMatch(response.text, /LIVE INFRASTRUCTURE|CONTROL ROOM/);
  app.locals.close();
});

test('UI uses a precompiled render function without requiring unsafe eval', () => {
  const root = path.join(__dirname, '..');
  const index = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  const appSource = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const renderSource = fs.readFileSync(path.join(root, 'public/render.js'), 'utf8');

  assert.match(index, /<script src="\/render\.js"><\/script>\s*<script src="\/app\.js">/);
  assert.match(appSource, /render:\s*window\.YummyOpsRender/);
  assert.match(renderSource, /window\.YummyOpsRender/);
  assert.doesNotMatch(renderSource, /new Function|eval\(/);
});

test('overview loads one dashboard aggregate and the local chart helper', () => {
  const root = path.join(__dirname, '..');
  const index = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  const appSource = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');

  assert.match(
    index,
    /<script src="\/charts\.js"><\/script>\s*<script src="\/render\.js"><\/script>/,
  );
  assert.match(appSource, /dashboard\?window=24h/);
  assert.match(appSource, /dashboardError/);
  assert.doesNotMatch(appSource, /\/metrics`/);
});

test('dashboard uses restrained image-free visuals and explicit states', () => {
  const root = path.join(__dirname, '..');
  const index = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  const appSource = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const style = fs.readFileSync(path.join(root, 'public/style.css'), 'utf8');
  const heroPath = path.join(root, 'public/assets/server-room-hero.webp');

  assert.doesNotMatch(index, /server-room-hero|background-image/);
  assert.match(index, /数据正常/);
  assert.match(index, /数据延迟/);
  assert.match(index, /正在收集首份数据/);
  assert.match(appSource, /运行中/);
  assert.match(appSource, /已停止/);
  assert.match(appSource, /异常/);
  assert.match(appSource, /未知/);
  assert.doesNotMatch(index, /https?:\/\/[^"']+\.(?:png|jpe?g|webp|woff2?)/i);
  assert.match(style, /--canvas:\s*#f[0-9a-f]{5}/i);
  assert.match(style, /@media\s*\(max-width:\s*760px\)/);
  assert.match(style, /\.metrics-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*1fr\)/s);
  assert.equal(fs.existsSync(heroPath), false);
});

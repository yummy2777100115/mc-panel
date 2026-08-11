const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { authenticate, createTestContext } = require('../test-support/helpers');
const { VALID_HOST } = require('../test-support/fixtures');
const { sanitizeAuditDetail } = require('../services/audit');

test('audit detail keeps only approved scalar fields', () => {
  const detail = sanitizeAuditDetail({
    action: 'connect',
    target: 'demo',
    filename: 'mc-20260811-070809.tar.gz',
    password: 'secret',
    key: 'private-key',
    command: 'sensitive command',
    nested: { token: 'secret' },
  });

  assert.deepEqual(detail, {
    action: 'connect',
    target: 'demo',
    filename: 'mc-20260811-070809.tar.gz',
  });
});

test('host creation records a redacted audit event', async (t) => {
  const context = createTestContext({
    clock: () => new Date('2026-08-11T07:08:09.000Z'),
  });
  t.after(() => context.close());
  const agent = request.agent(context.app);
  await authenticate(agent);

  await agent.post('/api/hosts').send(VALID_HOST);
  const response = await agent.get('/api/audits');

  assert.equal(response.status, 200);
  const event = response.body.events.find((item) => item.action === 'host.create');
  assert.equal(event.outcome, 'success');
  assert.deepEqual(event.detail, { target: VALID_HOST.name });
  assert.equal(JSON.stringify(event).includes('keyPath'), false);
});

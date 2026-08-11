const test = require('node:test');
const assert = require('node:assert/strict');
const { createMinecraftAdapter } = require('../apps/minecraft');

const adapterConfig = {
  mcPath: '/opt/mcserver',
  screen: 'mcserver',
  forgeVer: '1.20.1-47.3.0',
  logLines: 60,
};

test('Minecraft adapter rejects unknown actions', () => {
  const adapter = createMinecraftAdapter(adapterConfig);

  assert.throws(
    () => adapter.action('shell', { value: 'rm -rf /' }),
    (error) => error.code === 'MINECRAFT_ACTION_UNSUPPORTED',
  );
});

test('Minecraft adapter rejects invalid player names', () => {
  const adapter = createMinecraftAdapter(adapterConfig);

  assert.throws(
    () => adapter.action('op', { player: 'Steve;id' }),
    (error) => error.code === 'MINECRAFT_INPUT_INVALID',
  );
});

test('Minecraft adapter safely quotes an announcement', () => {
  const adapter = createMinecraftAdapter(adapterConfig);

  const operation = adapter.action('say', { message: "We're online" });

  assert.equal(operation.auditDetail, 'say');
  assert.equal(
    operation.command,
    "screen -S 'mcserver' -X stuff 'say We'\\''re online\n'",
  );
});

test('Minecraft start command holds an exclusive lock for the Java process lifetime', () => {
  const adapter = createMinecraftAdapter(adapterConfig);

  const operation = adapter.action('start', {});

  assert.equal(
    operation.command,
    "cd -- '/opt/mcserver' && screen -dmS 'mcserver' flock -n -E 73 '/opt/mcserver/.mc-panel-java.lock' java @user_jvm_args.txt @libraries/net/minecraftforge/forge/1.20.1-47.3.0/unix_args.txt nogui",
  );
});

test('Minecraft start command can launch a validated server script', () => {
  const adapter = createMinecraftAdapter({
    ...adapterConfig,
    mcPath: '/opt/pixelmon',
    startScript: 'run.sh',
  });

  const operation = adapter.action('start', {});

  assert.equal(
    operation.command,
    "cd -- '/opt/pixelmon' && screen -dmS 'mcserver' flock -n -E 73 '/opt/pixelmon/.mc-panel-java.lock' './run.sh'",
  );
});

test('Minecraft adapter rejects a start script path traversal', () => {
  assert.throws(
    () => createMinecraftAdapter({ ...adapterConfig, startScript: '../run.sh' }),
    /Invalid Minecraft start script/,
  );
});

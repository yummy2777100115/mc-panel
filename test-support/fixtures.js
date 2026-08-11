const VALID_HOST = {
  name: 'Ubuntu Demo',
  address: 'server.example.com',
  port: 22,
  username: 'panel',
  keyPath: '/run/secrets/panel_ssh_key',
};

const RAW_METRICS = [
  'cpu=12.4',
  'memory=2048 4096',
  'disk=36',
  'load=0.41',
  'uptime=82400',
].join('\n');

module.exports = { RAW_METRICS, VALID_HOST };

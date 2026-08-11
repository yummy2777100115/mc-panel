const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { SshService } = require('../services/ssh');

const HOST = {
  address: 'server.example.com',
  port: 22,
  username: 'panel',
  keyPath: '/run/secrets/panel_ssh_key',
};

class SuccessfulClient extends EventEmitter {
  connect() {
    process.nextTick(() => this.emit('ready'));
  }

  exec(command, callback) {
    const stream = new EventEmitter();
    stream.stderr = new EventEmitter();
    stream.destroy = () => {};
    callback(null, stream);
    process.nextTick(() => {
      stream.emit('data', Buffer.from(command === 'printf READY' ? 'READY' : 'WRONG'));
      stream.emit('close', 0);
    });
  }

  end() {}
}

class AuthenticationFailureClient extends EventEmitter {
  connect() {
    const error = new Error('authentication failed');
    error.level = 'client-authentication';
    process.nextTick(() => this.emit('error', error));
  }

  end() {}
}

class ExcessiveOutputClient extends SuccessfulClient {
  exec(command, callback) {
    const stream = new EventEmitter();
    stream.stderr = new EventEmitter();
    stream.destroy = () => {};
    callback(null, stream);
    process.nextTick(() => stream.emit('data', Buffer.alloc(256 * 1024 + 1, 'x')));
  }
}

class SftpClient extends EventEmitter {
  connect() {
    process.nextTick(() => this.emit('ready'));
  }

  sftp(callback) {
    callback(null, {
      createReadStream() {
        return Readable.from(Buffer.from('backup-data'));
      },
    });
  }

  end() {}
}

test('SSH service returns bounded command output', async () => {
  const service = new SshService({
    ClientClass: SuccessfulClient,
    readFile: () => Buffer.from('private-key'),
  });

  const result = await service.execute(HOST, 'printf READY');

  assert.deepEqual(result, { stdout: 'READY', stderr: '', code: 0 });
});

test('SSH service maps authentication failures to a safe code', async () => {
  const service = new SshService({
    ClientClass: AuthenticationFailureClient,
    readFile: () => Buffer.from('private-key'),
  });

  await assert.rejects(
    service.execute(HOST, 'printf READY'),
    (error) => error.code === 'SSH_AUTH_FAILED' && error.message === 'SSH authentication failed',
  );
});

test('SSH service rejects output above 256 KB', async () => {
  const service = new SshService({
    ClientClass: ExcessiveOutputClient,
    readFile: () => Buffer.from('private-key'),
  });

  await assert.rejects(
    service.execute(HOST, 'printf READY'),
    (error) => error.code === 'SSH_OUTPUT_LIMIT',
  );
});

test('SSH service opens a remote file stream through SFTP', async () => {
  const service = new SshService({
    ClientClass: SftpClient,
    readFile: () => Buffer.from('private-key'),
  });

  const remote = await service.openReadStream(HOST, '/opt/backups/mc-20260811-070809.tar.gz');
  const chunks = [];
  for await (const chunk of remote.stream) chunks.push(chunk);
  remote.close();

  assert.equal(Buffer.concat(chunks).toString('utf8'), 'backup-data');
});

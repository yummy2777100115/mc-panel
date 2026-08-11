const fs = require('node:fs');
const { Client } = require('ssh2');

const MAX_OUTPUT_BYTES = 256 * 1024;

class SshServiceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SshServiceError';
    this.code = code;
  }
}

function mapConnectionError(error) {
  if (error.level === 'client-authentication') {
    return new SshServiceError('SSH_AUTH_FAILED', 'SSH authentication failed');
  }
  if (error.code === 'ETIMEDOUT') {
    return new SshServiceError('SSH_TIMEOUT', 'SSH connection timed out');
  }
  return new SshServiceError('SSH_CONNECTION_FAILED', 'SSH connection failed');
}

class SshService {
  constructor({ ClientClass = Client, readFile = fs.readFileSync } = {}) {
    this.ClientClass = ClientClass;
    this.readFile = readFile;
  }

  execute(host, command) {
    if (typeof command !== 'string' || command.length === 0) {
      return Promise.reject(new SshServiceError('SSH_COMMAND_INVALID', 'SSH command is invalid'));
    }

    return new Promise((resolve, reject) => {
      const client = new this.ClientClass();
      let settled = false;
      let commandTimer;

      const finish = (error, result) => {
        if (settled) return;
        settled = true;
        clearTimeout(commandTimer);
        client.end();
        if (error) reject(error);
        else resolve(result);
      };

      client.on('ready', () => {
        client.exec(command, (error, stream) => {
          if (error) {
            finish(new SshServiceError('SSH_COMMAND_FAILED', 'SSH command failed'));
            return;
          }

          let stdout = '';
          let stderr = '';
          let outputBytes = 0;

          const appendOutput = (target, chunk) => {
            outputBytes += chunk.length;
            if (outputBytes > MAX_OUTPUT_BYTES) {
              stream.destroy();
              finish(new SshServiceError('SSH_OUTPUT_LIMIT', 'SSH output exceeded limit'));
              return target;
            }
            return target + chunk.toString('utf8');
          };

          stream.on('data', (chunk) => {
            stdout = appendOutput(stdout, chunk);
          });
          stream.stderr.on('data', (chunk) => {
            stderr = appendOutput(stderr, chunk);
          });
          stream.on('close', (code = 0) => {
            finish(null, { stdout: stdout.trim(), stderr: stderr.trim(), code });
          });

          commandTimer = setTimeout(() => {
            stream.destroy();
            finish(new SshServiceError('SSH_TIMEOUT', 'SSH command timed out'));
          }, 10_000);
        });
      });

      client.on('error', (error) => finish(mapConnectionError(error)));

      let privateKey;
      try {
        privateKey = this.readFile(host.keyPath);
      } catch (error) {
        finish(new SshServiceError('SSH_KEY_UNAVAILABLE', 'SSH key is unavailable'));
        return;
      }

      client.connect({
        host: host.address,
        port: host.port,
        username: host.username,
        privateKey,
        readyTimeout: 8_000,
      });
    });
  }

  openReadStream(host, remotePath) {
    return new Promise((resolve, reject) => {
      const client = new this.ClientClass();
      let settled = false;
      const timer = setTimeout(() => {
        finish(new SshServiceError('SSH_TIMEOUT', 'SSH connection timed out'));
      }, 8_000);

      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) {
          client.end();
          reject(error);
        } else {
          resolve(value);
        }
      };

      client.on('ready', () => {
        client.sftp((error, sftp) => {
          if (error) {
            finish(new SshServiceError('SSH_SFTP_FAILED', 'Unable to open SFTP session'));
            return;
          }
          const stream = sftp.createReadStream(remotePath);
          finish(null, { stream, close: () => client.end() });
        });
      });
      client.on('error', (error) => finish(mapConnectionError(error)));

      let privateKey;
      try {
        privateKey = this.readFile(host.keyPath);
      } catch (error) {
        finish(new SshServiceError('SSH_KEY_UNAVAILABLE', 'SSH key is unavailable'));
        return;
      }

      client.connect({
        host: host.address,
        port: host.port,
        username: host.username,
        privateKey,
        readyTimeout: 8_000,
      });
    });
  }
}

module.exports = { SshService, SshServiceError };

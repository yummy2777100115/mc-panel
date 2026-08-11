const path = require('node:path');
const { shellQuote } = require('../apps/minecraft');
const { validateAbsoluteLinuxPath } = require('../security/validation');

class BackupError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BackupError';
    this.code = code;
  }
}

function createBackupName(clock = () => new Date()) {
  const timestamp = clock().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  return `mc-${timestamp}.tar.gz`;
}

function assertBackupName(filename) {
  if (typeof filename !== 'string' || !/^mc-\d{8}-\d{6}\.tar\.gz$/.test(filename)) {
    throw new BackupError('BACKUP_NAME_INVALID', 'Invalid backup filename');
  }
  return filename;
}

function parseBackupList(output) {
  if (!output.trim()) return [];
  return output.split(/\r?\n/).map((line) => {
    const [filename, rawSize] = line.split('\t');
    assertBackupName(filename);
    const sizeBytes = Number(rawSize);
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
      throw new BackupError('BACKUP_LIST_INVALID', 'Invalid backup listing');
    }
    return { filename, sizeBytes };
  });
}

class BackupService {
  constructor({ sshService, mcPath, backupDir, clock = () => new Date() }) {
    this.sshService = sshService;
    this.mcPath = validateAbsoluteLinuxPath(mcPath);
    this.backupDir = validateAbsoluteLinuxPath(backupDir);
    this.clock = clock;
  }

  async create(host) {
    const filename = createBackupName(this.clock);
    const remotePath = path.posix.join(this.backupDir, filename);
    const command = [
      `mkdir -p -- ${shellQuote(this.backupDir)}`,
      `tar -czf ${shellQuote(remotePath)} -C ${shellQuote(this.mcPath)} --exclude=libraries --exclude=logs --exclude='*.zip' .`,
      "printf DONE",
    ].join(' && ');
    const result = await this.sshService.execute(host, command);
    if (result.code !== 0 || result.stdout !== 'DONE') {
      throw new BackupError('BACKUP_CREATE_FAILED', 'Backup creation failed');
    }
    return filename;
  }

  async list(host) {
    const command = `find ${shellQuote(this.backupDir)} -maxdepth 1 -type f -name 'mc-*.tar.gz' -printf '%f\\t%s\\n' | sort -r`;
    const result = await this.sshService.execute(host, command);
    if (result.code !== 0) {
      throw new BackupError('BACKUP_LIST_FAILED', 'Backup listing failed');
    }
    return parseBackupList(result.stdout);
  }

  openReadStream(host, filename) {
    const safeName = assertBackupName(filename);
    const remotePath = path.posix.join(this.backupDir, safeName);
    if (path.posix.dirname(remotePath) !== this.backupDir) {
      throw new BackupError('BACKUP_NAME_INVALID', 'Invalid backup filename');
    }
    return this.sshService.openReadStream(host, remotePath);
  }
}

module.exports = {
  assertBackupName,
  BackupError,
  BackupService,
  createBackupName,
  parseBackupList,
};

module.exports = {
  port:      parseInt(process.env.PORT)      || 5000,
  mcPath:    process.env.MC_PATH             || '/opt/mcserver',
  forgeVer:  process.env.FORGE_VER           || '1.20.1-47.3.0',
  backupDir: process.env.BACKUP_DIR          || '/opt/backups',
  screen:    process.env.SCREEN_NAME         || 'mcserver',
  logLines:  parseInt(process.env.LOG_LINES)  || 50,
  logMax:    parseInt(process.env.LOG_MAX)    || 500,
  sshPort:   parseInt(process.env.SSH_PORT)   || 22,
  sshUser:   process.env.SSH_USER            || 'root',
};
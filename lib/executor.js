const { exec } = require("child_process");
const { Client } = require("ssh2");
const config = require("../config");

function sanitizeCmd(cmd) {
  return cmd.replace(/'/g, "'\\''").replace(/[;&|`$(){}#~<>?*\[\]]/g, "");
}

function isSelf(host) {
  return !host || host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

function localExec(cmd, timeout, cb) {
  exec(cmd, { timeout: timeout || 10000 }, (err, stdout, stderr) => {
    if (err) return cb(err.message || 'exec error');
    cb(null, (stdout + stderr).trim());
  });
}

function screenStuff(text) {
  return 'screen -S ' + config.screen + " -X stuff $'" + text + "\\n'";
}

function sshExec(req, cmd, cb) {
  const { host, port, user, pass } = req.session;
  if (isSelf(host)) return localExec(cmd, 10000, cb);
  if (!host || !pass) return cb('Not logged in');
  const c = new Client();
  c.on('ready', () => c.exec(cmd, { timeout: 10000 }, (e, s) => {
    if (e) { c.end(); return cb(e.message); }
    let o = '';
    s.on('data', d => o += d.toString());
    s.stderr.on('data', d => o += d.toString());
    s.on('close', () => { c.end(); cb(null, o.trim()); });
  }));
  c.on('error', e => cb(e.message));
  c.connect({ host, port: port || config.sshPort, username: user || config.sshUser, password: pass, readyTimeout: 8000 });
}

module.exports = { sanitizeCmd, isSelf, localExec, screenStuff, sshExec };
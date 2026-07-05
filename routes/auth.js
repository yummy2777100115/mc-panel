const { Client } = require('ssh2');
const { sanitizeCmd, isSelf, localExec } = require('../lib/executor');
const config = require('../config');

module.exports = function (app) {
  app.post('/api/login', (req, res) => {
    const { host, port, user, pass, mcpath } = req.body;
    const mcp = mcpath || config.mcPath;
    if (isSelf(host)) {
      localExec("test -d " + sanitizeCmd(mcp) + " && echo OK || echo NF", 5000, (err, out) => {
        if (err || out.trim() !== 'OK') return res.json({ ok: false, msg: 'MC path not found: ' + mcp });
        req.session.host = host || '';
        req.session.port = port || config.sshPort;
        req.session.user = user || config.sshUser;
        req.session.pass = pass || '';
        req.session.mcpath = mcp;
        res.json({ ok: true });
      });
      return;
    }
    if (!host || !pass) return res.json({ ok: false, msg: 'Host and password required' });
    const c = new Client();
    c.on("ready", () => c.exec("test -d " + sanitizeCmd(mcp) + " && echo OK || echo NF", (e, s) => {
      if (e) { c.end(); return res.json({ ok: false, msg: e.message }); }
      let o = '';
      s.on('data', d => o += d.toString());
      s.on('close', () => {
        c.end();
        if (o.trim() !== 'OK') return res.json({ ok: false, msg: 'MC path not found' });
        req.session.host = host;
        req.session.port = port || config.sshPort;
        req.session.user = user || config.sshUser;
        req.session.pass = pass;
        req.session.mcpath = mcp;
        res.json({ ok: true });
      });
    }));
    c.on('error', e => res.json({ ok: false, msg: 'SSH: ' + e.message }));
    c.connect({ host, port: port || config.sshPort, username: user || config.sshUser, password: pass, readyTimeout: 8000 });
  });

  app.post('/api/logout', (req, res) => {
    req.session.destroy();
    res.json({ ok: true });
  });

  app.get('/api/session', (req, res) => {
    res.json({
      ok: !!(req.session.host || req.session.mcpath),
      host: req.session.host || '',
      mcpath: req.session.mcpath || ''
    });
  });
};
const { sanitizeCmd, screenStuff, sshExec, isSelf } = require('../lib/executor');
const config = require('../config');
const path = require('path');
const fs = require('fs');

module.exports = function (app) {
  app.get('/api/status', (req, res) => {
    const mcp = req.session.mcpath || config.mcPath;
    sshExec(req, "ps aux | grep 'java.*nogui' | grep -v grep | awk '{print $2,$4,$3}'", (e, ps) => {
      if (e || !ps) return res.json({ online: false });
      const p = ps.split(/s+/);
      sshExec(req, "free -m | awk '/Mem:/{print $3\"/\"$2}'", (e2, mem) => {
        sshExec(req, 'uptime -p', (e3, ut) => {
          sshExec(req, "grep -c 'joined the game' " + mcp + "/logs/latest.log 2>/dev/null || echo 0", (e4, pl) => {
            res.json({
              online: true,
              pid: p[0] || '?',
              mem_percent: (p[1] || '?') + '%',
              cpu_percent: (p[2] || '?') + '%',
              system_mem: mem || '--',
              uptime_raw: ut || '--',
              players: parseInt(pl || '0')
            });
          });
        });
      });
    });
  });

  app.post('/api/action', (req, res) => {
    const { action, cmd } = req.body;
    const mcp = req.session.mcpath || config.mcPath;
    let sc;
    if (action === 'start')
      sc = "pkill -f 'java.*nogui' 2>/dev/null; sleep 2; cd " + mcp + " && screen -dmS " + config.screen + " java @user_jvm_args.txt @libraries/net/minecraftforge/forge/" + config.forgeVer + "/unix_args.txt nogui";
    else if (action === 'stop')
      sc = screenStuff("'stop");
    else if (action === 'restart')
      sc = screenStuff("'stop") + "; sleep 10; cd " + mcp + " && screen -dmS " + config.screen + " java @user_jvm_args.txt @libraries/net/minecraftforge/forge/" + config.forgeVer + "/unix_args.txt nogui";
    else if (action === 'cmd' && cmd && cmd.length < 200)
      sc = screenStuff("'" + sanitizeCmd(cmd));
    else if (action === 'backup')
      sc = "mkdir -p " + config.backupDir + "; tar -czf " + config.backupDir + "/mc_$(date +%Y%m%d_%H%M%S).tar.gz -C " + mcp + " --exclude=libraries --exclude=logs --exclude='*.zip' . && echo DONE";
    else return res.json({ error: 'unknown action' });
    sshExec(req, sc, (e, o) => {
      console.log('[action] ' + action + ' -> ' + (e || (o || 'done')));
      res.json({ result: e || (o || 'done') });
    });
  });

  app.get('/api/log', (req, res) => {
    const lines = Math.min(Math.max(parseInt(req.query.lines) || config.logLines, 10), config.logMax);
    sshExec(req, 'tail -' + lines + ' ' + (req.session.mcpath || config.mcPath) + '/logs/latest.log 2>/dev/null',
      (e, o) => res.json({ log: o || 'No output' }));
  });

  app.get('/api/backups', (req, res) => {
    sshExec(req, "ls -lh " + config.backupDir + "/*.tar.gz 2>/dev/null | awk '{print $5,$NF}' | sed 's|" + config.backupDir + "/||'", (e, o) => {
      if (e || !o) return res.json([]);
      res.json(o.split("\n").filter(Boolean).map(l => {
        const parts = l.trim().split(/s+/);
        return { size: parts[0] || "-", name: parts.slice(1).join(" ") };
      }));
    });
  });

  app.get('/api/backup/download/:filename', (req, res) => {
    const { host, pass } = req.session;
    const safeName = req.params.filename.replace(/\.\./g, '').replace(/[\/\\]/g, '');
    const filePath = config.backupDir + '/' + safeName;
    if (isSelf(host)) {
      if (!fs.existsSync(filePath)) return res.status(404).send('Not found');
      res.setHeader("Content-Disposition", 'attachment; filename="' + safeName + '"');
      res.setHeader('Content-Type', 'application/gzip');
      return fs.createReadStream(filePath).pipe(res);
    }
    if (!host || !pass) return res.status(401).send('Not logged in');
    const { Client } = require('ssh2');
    const c = new Client();
    c.on('ready', () => c.sftp((e, sftp) => {
      if (e) { c.end(); return res.status(500).send(e.message); }
      const st = sftp.createReadStream(filePath);
      st.on('error', e => { c.end(); res.status(500).send(e.message); });
      res.setHeader("Content-Disposition", 'attachment; filename="' + safeName + '"');
      res.setHeader('Content-Type', 'application/gzip');
      st.pipe(res);
      st.on('end', () => c.end());
    }));
    c.on('error', e => res.status(500).send(e.message));
    const { port, user } = req.session;
    c.connect({ host, port: port || config.sshPort, username: user || config.sshUser, password: pass, readyTimeout: 8000 });
  });
};
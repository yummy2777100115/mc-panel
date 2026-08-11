# Ubuntu 24.04 生产部署

推荐生产基线：部署者自己的 HTTPS 域名、代码目录 `/opt/mc-panel`、`systemd + Nginx`，Node 应用只监听 `127.0.0.1:5000`。本文统一使用 `panel.example.com`；真实域名只写入服务器本机配置，不提交 Git。

> 不要把密码、私钥、`.env`、数据库或服务器截图提交到仓库。曾公开过的密码必须先更换；SSH 日常登录使用密钥。

## 1. DNS 与端口

为自己的面板域名添加 A 记录，指向服务器公网 IP。下面先把真实域名放入当前终端变量；不要写回仓库：

```bash
PANEL_DOMAIN='panel.example.com' # 部署时替换为自己的真实域名
```

云安全组只开放：

- TCP 22：尽量限制为自己的出口 IP。
- TCP 80、443：允许公网访问。
- TCP 5000：关闭公网访问。

部署前确认解析结果：

```bash
dig +short A "$PANEL_DOMAIN"
```

## 2. 运行账号与目录

```bash
sudo adduser --system --group --home /var/lib/mc-panel panel
sudo install -d -m 0750 -o panel -g panel /opt/mc-panel
sudo install -d -m 0750 -o panel -g panel /var/lib/mc-panel
sudo install -d -m 0750 -o panel -g panel /etc/mc-panel
```

项目已存在时，先备份数据库并记录当前版本：

```bash
cd /opt/mc-panel
git rev-parse HEAD
sudo systemctl stop mc-panel
sudo cp -a /var/lib/mc-panel/panel.db "/var/lib/mc-panel/panel.db.before-update" 2>/dev/null || true
```

将已验证的仓库内容同步到 `/opt/mc-panel` 后安装生产依赖：

```bash
sudo chown -R panel:panel /opt/mc-panel
cd /opt/mc-panel
sudo -u panel npm ci --omit=dev
```

不要覆盖服务器上的 `/etc/mc-panel.env`、`/etc/mc-panel/` 私钥或 `/var/lib/mc-panel/` 数据。

## 3. 面板专用 SSH 密钥

面板只使用专用密钥连接受管主机，不保存 SSH 密码。不要复用个人登录密钥，也不要授权给 root。

```bash
sudo -u panel ssh-keygen -t ed25519 -N '' -C 'yummy-ops-panel' -f /etc/mc-panel/panel_ssh_key
sudo chown panel:panel /etc/mc-panel/panel_ssh_key /etc/mc-panel/panel_ssh_key.pub
sudo chmod 0400 /etc/mc-panel/panel_ssh_key
sudo chmod 0444 /etc/mc-panel/panel_ssh_key.pub
sudo cat /etc/mc-panel/panel_ssh_key.pub
```

把公钥加入受管主机的低权限运维账号。面板新增主机时，私钥路径填写 `/etc/mc-panel/panel_ssh_key`。

## 4. 生产环境变量

生成随机会话密钥：

```bash
openssl rand -hex 32
```

创建 `/etc/mc-panel.env`，把占位值替换为刚生成的随机值：

```text
NODE_ENV=production
HOST=127.0.0.1
PORT=5000
DATABASE_FILE=/var/lib/mc-panel/panel.db
SESSION_SECRET=<64_HEX_CHARACTERS>
MC_PATH=/opt/mcserver
BACKUP_DIR=/opt/backups
MC_START_SCRIPT=start.sh
SCREEN_NAME=mcserver
```

```bash
sudo chown root:panel /etc/mc-panel.env
sudo chmod 0640 /etc/mc-panel.env
```

同一台机器只允许一个 Minecraft 进程；应用适配器已有进程锁，但服务器上的启动脚本仍应保持单实例。

## 5. 安装 systemd 服务

仓库内的服务文件以 `panel` 用户运行，并启用 `NoNewPrivileges`、`ProtectSystem`、私有临时目录等限制：

```bash
cd /opt/mc-panel
sudo install -m 0644 deploy/mc-panel.service /etc/systemd/system/mc-panel.service
sudo systemctl daemon-reload
sudo systemctl enable --now mc-panel
sudo systemctl status mc-panel --no-pager
sudo journalctl -u mc-panel -n 100 --no-pager
curl -fsS http://127.0.0.1:5000/api/health
```

健康检查应返回：

```json
{"ok":true,"service":"mc-panel"}
```

如果服务无法写数据库，检查 `DATABASE_FILE` 是否位于 `/var/lib/mc-panel`，以及目录所有者是否为 `panel:panel`。

## 6. 配置 Nginx 与 HTTPS

```bash
sudo apt update
sudo apt install -y nginx certbot python3-certbot-nginx
# 安装配置前，把示例域名替换为当前终端中的真实域名
sudo sed "s/panel\.example\.com/$PANEL_DOMAIN/g" /opt/mc-panel/deploy/nginx-mc-panel.conf | sudo tee /etc/nginx/sites-available/mc-panel >/dev/null
sudo ln -sfn /etc/nginx/sites-available/mc-panel /etc/nginx/sites-enabled/mc-panel
sudo nginx -t
sudo certbot --nginx -d "$PANEL_DOMAIN"
sudo systemctl reload nginx
```

仓库配置把 HTTPS 请求代理到 `127.0.0.1:5000`，不会把应用端口发布到公网。验收：

```bash
curl -fsS "https://$PANEL_DOMAIN/api/health"
curl -I "https://$PANEL_DOMAIN/"
sudo ss -lntp
```

`ss` 中 Node 只能监听 `127.0.0.1:5000`；Nginx 监听公网 80/443。

## 7. 更新流程

先在本地执行 `npm run verify`。服务器更新时保留旧版本和数据库备份，避免直接覆盖运行中的文件：

```bash
cd /opt/mc-panel
git rev-parse HEAD
sudo systemctl stop mc-panel
sudo cp -a /var/lib/mc-panel/panel.db "/var/lib/mc-panel/panel.db.$(date -u +%Y%m%d-%H%M%S).bak"
sudo -u panel git pull --ff-only
sudo -u panel npm ci --omit=dev
sudo systemctl start mc-panel
curl -fsS http://127.0.0.1:5000/api/health
curl -fsS "https://$PANEL_DOMAIN/api/health"
```

确认登录、24 小时趋势、服务检查、Minecraft 固定操作和审计记录正常后才算发布完成。

## 8. 回滚

```bash
cd /opt/mc-panel
sudo systemctl stop mc-panel
sudo -u panel git checkout <KNOWN_GOOD_COMMIT>
sudo -u panel npm ci --omit=dev
sudo systemctl start mc-panel
curl -fsS http://127.0.0.1:5000/api/health
```

如果新版本改变了数据库结构，先停止服务，再恢复与旧代码匹配的数据库备份。不要使用 `git reset --hard`，也不要删除 `/var/lib/mc-panel`。

## 9. Docker + Caddy 备选方案

仓库仍保留 `compose.yaml`、`Dockerfile` 和 `Caddyfile`，适合希望完全容器化的独立环境；它不是当前服务器的主部署方式。使用前必须准备只读 SSH secret、随机 `SESSION_SECRET` 和持久卷，并保证 Compose 只发布 80/443、不发布 5000。

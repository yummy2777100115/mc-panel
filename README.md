# Yummy Ops

一个面向 Ubuntu 主机的轻量运维控制台。它把原本只能控制 Minecraft 的脚本面板，重构成了有身份认证、主机管理、指标采集、固定操作白名单、备份与审计链路的完整 Web 产品。

> 公开仓库只提供通用部署模板，不包含真实域名、IP、账号或服务器配置。示例域名统一使用 `panel.example.com`。

## 项目成果

- 从单页脚本升级为分层 Express 应用，关键行为有自动化测试保护。
- 将 SSH 明文密码和任意命令执行移出产品边界，只允许服务端密钥与固定操作。
- 用 SQLite 持久化管理员、会话、受管主机、审计事件和 7 天指标历史。
- 每 5 分钟采集一次状态，在无图、低饱和的自然风总览中展示当前指标与 24 小时趋势。
- 线上使用非 root 的 systemd 服务与 Nginx HTTPS；Docker/Caddy 作为可选部署方案保留。

## 部署示例

- 示例地址：`https://panel.example.com`
- 上线验收以 `/api/health`、HTTPS 证书、登录和指标采集均正常为准。
- 真实域名和账号只保存在部署环境；首次访问由管理员在页面内初始化。

## 截图

| 桌面端 | 移动端 |
| --- | --- |
| ![Yummy Ops 桌面端总览](docs/screenshots/desktop-dashboard.png) | ![Yummy Ops 移动端总览](docs/screenshots/mobile-dashboard.png) |

截图使用本地空数据环境，不包含服务器地址、SSH 路径、账号或其他私密信息。

## 功能

- 管理员首次初始化、登录限流、SQLite 会话与安全 Cookie。
- Ubuntu 主机新增、编辑、删除与 SSH 连通性检查。
- CPU、内存、磁盘、负载和运行时间采集，5 分钟采样、7 天留存与 24 小时断点趋势。
- Minecraft 应用适配器：启动、停止、重启、保存、公告、玩家权限、白名单、天气、时间和难度操作。
- 服务端生成备份名、备份列表与受控下载。
- 登录、主机变更、应用操作和备份行为审计。
- 桌面侧栏、移动底部导航、加载/空/错误状态和危险操作确认。

## 架构

```mermaid
flowchart LR
  Browser["浏览器 / Vue 3"] -->|HTTPS| Proxy["Nginx 反向代理"]
  Proxy -->|127.0.0.1:5000| API["Express / systemd"]
  API --> DB["SQLite：账号/会话/主机/审计/指标"]
  API --> Guard["Zod 校验 + 操作白名单"]
  Guard --> SSH["ssh2 密钥连接器"]
  SSH --> Ubuntu["Ubuntu / Minecraft 主机"]
```

前端只提交业务动作；后端把动作映射为由代码持有的固定命令。浏览器无法提交任意 Shell，也拿不到 SSH 私钥路径。详细说明见 [架构文档](docs/architecture.md)。

## 安全决策

- 不保存 SSH 密码，不接受密码字段，不提供 Web 终端。
- 主机地址、端口、Linux 用户、绝对路径、玩家名和枚举参数全部白名单校验。
- SSH 输出上限 256 KB，并设置连接与命令超时。
- 备份名由服务端生成，下载同时校验文件名格式与目录边界。
- bcrypt cost 12；登录失败 15 分钟内最多 5 次；会话 ID 登录后轮换。
- Helmet/Nginx 共同提供安全响应头，CSP 禁止外部脚本和框架嵌入。
- systemd 以 `panel` 用户运行并启用沙箱限制；5000 只绑定回环地址，不对公网开放。
- 审计详情只允许有限标量字段，拒绝密码、密钥和任意对象写入。

## 本地运行

要求 Node.js 22+。

```bash
npm ci
npm start
```

打开 `http://127.0.0.1:5000`，首次访问创建管理员。开发环境数据库写入 `data/panel.db`，该目录已被 Git 忽略。

## 测试

```bash
npm test
npm run check
npm audit --omit=dev --registry=https://registry.npmjs.org
```

测试覆盖认证、限流、会话、主机校验、SSH 错误映射、指标解析、Minecraft 白名单、备份路径穿越、审计脱敏、浏览器 API 客户端、UI 外壳和部署策略。发布前统一执行：

```bash
npm run verify
```

## Ubuntu 部署

推荐生产方案是 `systemd + Nginx`：代码位于 `/opt/mc-panel`，Node 进程以 `panel` 用户运行，Nginx 使用部署者自己的域名提供 HTTPS。完整命令、密钥权限、备份和回滚步骤见 [Ubuntu 24.04 部署手册](docs/deployment-ubuntu-24.04.md)。

```bash
sudo install -m 0644 deploy/mc-panel.service /etc/systemd/system/mc-panel.service
sudo install -m 0644 deploy/nginx-mc-panel.conf /etc/nginx/sites-available/mc-panel
sudo systemctl daemon-reload
sudo systemctl enable --now mc-panel nginx
```

## AI 协作

项目采用“人决定目标与边界，AI 辅助检索、实现和验证”的方式完成。关键行为遵循先写失败测试、再实现、最后完整回归；视觉部分使用真实浏览器复核，而不是只判断代码能否编译。过程、命令和决策记录在 [AI 开发日志](docs/ai-development-log.md)，不把 AI 辅助包装成虚假的独立人工开发经历。

## 路线图

- 接入更多应用适配器（Docker 服务、网站、数据库），继续保持固定操作边界。
- 增加阈值告警、通知渠道与可观测性导出。
- 增加多角色权限、操作审批和短期凭据。
- 在 CI 中完成 Linux 镜像构建、依赖审计和端到端浏览器测试。

## 许可证

[MIT](LICENSE)

# Yummy Ops

一个面向 Ubuntu 主机和 Minecraft 模组服的轻量运维控制台。

它不是把终端搬进网页，而是把常用运维能力收敛为可验证、可审计的业务操作：管理员可以查看主机状态、执行固定服务动作、管理玩家与备份，同时避免向浏览器暴露 SSH 密码、私钥路径和任意 Shell 权限。

| 项目定位 | 说明 |
| --- | --- |
| 使用场景 | 个人服务器、小型团队、Minecraft 模组服 |
| 核心能力 | 主机监控、服务控制、玩家管理、备份、审计 |
| 技术栈 | Node.js 22、Express、Vue 3、SQLite、ssh2 |
| 工程质量 | 74 项自动化测试，行覆盖率 94.04%，生产依赖 0 个已知漏洞 |
| 安全边界 | SSH 密钥认证、操作白名单、参数校验、会话保护 |

> 公开仓库只包含通用代码和部署模板，不包含真实域名、IP、账号、密钥或服务器配置。

## 为什么做这个项目

管理一台小型 Ubuntu 服务器，通常只有两个选择：使用功能繁重的通用面板，或者反复登录 SSH 执行命令。前者复杂，后者不适合把有限的管理能力交给其他人使用。

Yummy Ops 选择了中间路线：保留真正高频的管理动作，并为每个动作设置清晰的输入和权限边界。浏览器只提交“重启服务”“创建备份”这类业务意图，后端负责校验并映射成固定命令，因此不会退化成危险的 Web Shell。

## 我完成了什么

- 将原有单页 Minecraft 脚本面板重构为分层 Express 应用，拆分路由、服务、数据访问和基础设施连接器。
- 设计管理员初始化、登录限流、安全 Cookie、SQLite 会话和退出登录完整链路。
- 完成受管主机的增删改查、SSH 连通性检查和密钥认证连接器。
- 实现 CPU、内存、磁盘、负载和运行时间采集，以及 5 分钟采样、7 天留存和 24 小时趋势展示。
- 将 Minecraft 启停、公告、玩家权限、白名单、世界设置和备份收敛为固定操作白名单。
- 增加输入校验、审计脱敏、备份路径保护、SSH 超时与输出限制等安全措施。
- 建立自动化测试、静态检查、依赖审计和 Ubuntu 24.04 部署模板。
- 重做响应式界面，使用无图、低饱和、信息优先的自然风格，覆盖桌面和移动端。

## 核心功能

### 主机监控

- 展示 CPU、内存、磁盘、系统负载和运行时间。
- 每 5 分钟采样一次，保存最近 7 天历史。
- 总览页展示当前状态和最近 24 小时趋势，并正确处理数据断点。

### Minecraft 应用适配器

- 启动、停止、重启、保存和公告。
- 玩家 OP、白名单与踢出操作。
- 天气、时间和难度设置。
- 服务端生成备份名称、列出备份并受控下载。

### 账号与审计

- 首次访问创建管理员，后续进入登录流程。
- 登录失败限流、会话轮换和安全 Cookie。
- 记录登录、主机变更、服务操作和备份行为。
- 审计内容只接受有限标量字段，避免敏感信息进入日志。

## 系统架构

```mermaid
flowchart LR
  Browser["浏览器 / Vue 3"] -->|HTTPS| Proxy["Nginx"]
  Proxy -->|127.0.0.1:5000| API["Express 应用"]
  API --> DB["SQLite"]
  API --> Guard["Zod 校验 + 操作白名单"]
  Guard --> SSH["ssh2 密钥连接器"]
  SSH --> Host["Ubuntu / Minecraft 主机"]
```

前端只提交业务动作。后端完成身份校验、参数验证、动作映射和审计，再通过 SSH 密钥连接目标主机。详细设计见 [架构文档](docs/architecture.md)。

## 安全设计

- 不保存 SSH 密码，不接受密码字段，不提供 Web 终端。
- 主机地址、端口、Linux 用户、绝对路径、玩家名和枚举参数均经过白名单校验。
- SSH 连接和命令均有超时，输出上限为 256 KB。
- 备份名称由服务端生成，下载同时校验文件名格式和目录边界。
- 管理员密码使用 bcrypt cost 12；登录失败在 15 分钟内最多尝试 5 次。
- 登录成功后轮换会话 ID；生产环境使用安全 Cookie 和同源校验。
- Helmet 与 Nginx 提供安全响应头，CSP 禁止外部脚本和框架嵌入。
- systemd 以非 root 用户运行，应用端口只绑定回环地址。

## 快速开始

环境要求：Node.js 22+。

```bash
git clone https://github.com/yummy2777100115/mc-panel.git
cd mc-panel
npm ci
npm start
```

打开 `http://127.0.0.1:5000`，按页面提示创建首个管理员。开发数据库位于 `data/panel.db`，`data/` 已加入 Git 忽略列表。

## 测试与验证

```bash
npm test
npm run check
npm audit --omit=dev --registry=https://registry.npmjs.org
```

发布前可运行统一验证命令：

```bash
npm run verify
```

测试覆盖认证、限流、会话、主机校验、SSH 错误映射、指标解析、Minecraft 操作白名单、备份路径穿越、审计脱敏、前端 API 客户端、页面结构和部署策略。最近一次完整验证记录见 [测试说明](docs/testing/2026-08-11-monitoring-dashboard.tdd.md)。

## Ubuntu 24.04 部署

推荐使用 `systemd + Nginx`：Node 进程由非 root 用户运行，Nginx 负责 HTTPS 和反向代理，5000 端口不直接暴露公网。

```bash
sudo install -m 0644 deploy/mc-panel.service /etc/systemd/system/mc-panel.service
sudo install -m 0644 deploy/nginx-mc-panel.conf /etc/nginx/sites-available/mc-panel
sudo systemctl daemon-reload
sudo systemctl enable --now mc-panel nginx
```

域名、证书、SSH 密钥权限、数据库备份和回滚步骤见 [Ubuntu 24.04 部署手册](docs/deployment-ubuntu-24.04.md)。仓库中的域名均为占位示例，部署时由使用者替换。

## 项目说明

- [项目介绍与面试讲解](docs/project-introduction.md)
- [系统架构](docs/architecture.md)
- [Ubuntu 24.04 部署手册](docs/deployment-ubuntu-24.04.md)
- [AI 辅助开发记录](docs/ai-development-log.md)

项目采用“人负责目标、取舍和验收，AI 辅助检索、实现与验证”的协作方式。开发过程保留了测试和决策记录，不把 AI 辅助包装成虚假的独立人工经历。

## 后续计划

- 增加 Docker 服务、网站和数据库等应用适配器，同时保持固定操作边界。
- 增加阈值告警、通知渠道和可观测性数据导出。
- 增加多角色权限、操作审批和短期凭据。
- 接入持续集成，自动执行测试、依赖审计和浏览器端到端验证。

## License

[MIT](LICENSE)

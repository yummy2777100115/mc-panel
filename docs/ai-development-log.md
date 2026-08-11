# AI 辅助开发记录

## 协作边界

人的决定：把项目定位为通用 Linux 运维控制台、以 Minecraft 为第一个适配器；选择安全优先的第二种重构方案；决定使用 Ubuntu 24.04 和 systemd/Nginx 部署，并要求新版总览完全无图、自然简洁。公开仓库不记录真实域名或服务器信息。

AI 辅助：代码审查、威胁面梳理、规格和实施计划、测试用例、实现、浏览器验收、部署配置与文档整理。AI 没有独立获得线上权限，也没有在未确认时推送代码或修改服务器。

## 证据化流程

每个行为变化按 RED → GREEN → 回归执行：

- 认证：`test/auth.test.js` → `routes/auth.js`、`storage/session-store.js`。
- 主机与 SSH：`test/hosts.test.js`、`test/ssh.test.js` → `routes/hosts.js`、`services/ssh.js`。
- Minecraft 与备份：`test/minecraft.test.js`、`test/backups.test.js` → `apps/minecraft.js`、`services/backups.js`。
- 连续监控：`test/metric-storage.test.js`、`test/metric-sampler.test.js`、`test/dashboard.test.js` → 指标存储、采样器和聚合服务。
- 无图总览：`test/charts.test.js`、`test/ui.test.js` → 原生 SVG 趋势与响应式 Vue 页面。
- 通用发布：`test/deployment.test.js` → systemd/Nginx 与 Docker/Caddy 两套不含私有标识的模板。

关键验证命令：

```bash
node --test test/auth.test.js
node --test test/hosts.test.js
node --test test/minecraft.test.js test/monitor.test.js
node --test test/backups.test.js test/audits.test.js
npm test
npm audit --omit=dev --registry=https://registry.npmjs.org
node --test --experimental-test-coverage test/*.test.js
git diff --check
```

浏览器验收使用真实本地页面完成：

- 1440×900：初始化、登录、桌面侧栏、总览、主机管理和添加主机弹窗。
- 390×844：内容单列、移动底部导航、弹窗可用性和页面滚动。
- 控制台错误/警告检查为空。

## AI 建议被采纳的关键点

- 删除浏览器保存的 SSH 密码，改为服务端只读密钥。
- 删除任意命令入口，采用应用动作白名单。
- 把 Express 启动和应用工厂分离，让 HTTP 行为可测试。
- 用 SQLite 保存 Session，避免内存会话在重启后失效。
- 给备份名、路径、输出大小、SSH 时间和审计详情加硬边界。
- 用每 5 分钟采样、7 天留存和失败断点构成轻量趋势，不引入重型时序数据库。
- 当前服务器只把应用绑定到 `127.0.0.1:5000`，由 Nginx 统一负责 TLS；Docker/Caddy 保留为备选。

## 人工复核发现的问题

视觉验收过程中发现页面进入动画会短暂降低截图对比度，复核时等待动画结束；主机编辑流程也发现了“前端不知道旧私钥路径”的边界，最终改为编辑时允许省略路径并由服务端保留旧值，同时增加回归测试。监控总览预览时又复核了长主机名与四列卡片宽度，最终缩短标题区并加入自然的纯色层级；用户取消背景图后，图片文件和引用均被移除，并增加无图契约测试。

## 未夸大的部分

- 当前主部署改为 systemd/Nginx，Docker 镜像仍属于备选方案，镜像实构建需要在采用该方案时单独记录。
- 本地验证不等于线上发布；README 使用生产地址，但最终上线状态仍以服务器健康检查和浏览器烟雾测试为准。
- 线上截图、端口扫描和恢复演练只有在得到部署授权并完成服务器验证后才能补充。

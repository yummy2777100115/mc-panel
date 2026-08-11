# 监控总览验证记录（2026-08-11）

## 范围

本轮把 Yummy Ops 从“按需查看当前状态”升级为轻量连续监控：每 5 分钟采样、SQLite 保留 7 天、聚合最近 24 小时趋势，并重做完全无图、低饱和、中文优先的总览界面。

## RED → GREEN 证据

| 行为 | 失败测试 | 实现证据 |
| --- | --- | --- |
| 指标样本存储与留存 | `test/metric-storage.test.js` | `storage/database.js` |
| 后台采样与生命周期 | `test/metric-sampler.test.js` | `services/metric-sampler.js`、`app.js` |
| Dashboard 聚合与安全响应 | `test/dashboard.test.js` | `services/dashboard.js`、`routes/api.js` |
| 失败断点趋势图 | `test/charts.test.js` | `public/charts.js` |
| 前端聚合数据流与无图 UI | `test/ui.test.js` | `public/app.js`、`public/index.html`、`public/style.css` |
| 通用部署与去标识化 | `test/deployment.test.js` | `deploy/`、`Caddyfile`、`compose.yaml` |

每项行为都先运行对应失败测试，再完成最小实现、针对性测试和全量回归。公开发布分支使用单一压缩提交，避免把本地部署标识和中间开发历史带入 GitHub。

## 自动化验证

```bash
npm run verify
```

结果：模板一致性和 JavaScript 语法检查通过；74 项测试全部通过；生产依赖审计为 `0 vulnerabilities`。首次在受限沙箱中执行审计因网络 `EACCES` 失败，获准联网后重新执行完整命令并以退出码 0 通过，该失败不是代码或依赖漏洞。

```bash
node --test --experimental-test-coverage test/*.test.js
```

结果：74 项测试全部通过；总体行覆盖率 94.04%，分支覆盖率 82.88%，函数覆盖率 93.18%。行覆盖率超过计划中的 80% 门槛。

## 浏览器复核

使用隔离数据库启动 `127.0.0.1:5055` 本地预览，创建脱敏管理员和主机，并写入 289 个五分钟样本（其中一个失败样本用于验证趋势断点）。实际浏览器确认：

- 总览一次聚合请求展示当前指标、24 小时趋势、服务状态、事件与主机信息。
- 页面没有背景图片、外部图片、霓虹、发光或装饰性网格；暖白、炭灰和低饱和墨绿形成自然层级。
- 1280 像素窗口中 `innerWidth=1280`、文档 `scrollWidth=1265`，无水平溢出；四列指标宽度约 231 像素。
- 长主机名可换行，标题区约 181 像素高；状态信息与指标卡均保持可读。
- 数据正常、延迟、空数据和失败均有文字，不仅依赖颜色。

移动端由 760 像素断点、2×2 指标网格、单列详情和固定底部导航覆盖，并有 DOM/CSS 契约测试；生产发布后仍需在真实手机视口完成最终烟雾验收。

## 安全保证

- Dashboard 响应不返回 SSH 私钥路径、原始 SSH 异常或远程命令。
- 服务检查和 Minecraft 操作只使用后端固定命令，浏览器不能提交 Shell。
- 失败样本只保存稳定错误码，指标列保持 `NULL`，前端绘制断点而不是虚假零值。
- 采样器防止重入，单台主机失败不影响其他主机，并在关闭时清理定时器。
- 生产文档要求 `panel` 非 root 用户、systemd 沙箱、Nginx HTTPS 和 `127.0.0.1:5000` 回环监听。
- 公开配置只使用 `panel.example.com` 或 `PANEL_DOMAIN` 环境变量，不保存真实域名、IP、主机名、账号或凭据。

## 发布与回滚

本记录证明功能分支达到本地发布门槛，不代表新版本已部署到服务器。部署前应记录线上提交并备份 `/var/lib/mc-panel/panel.db`；部署后验证 HTTPS 健康检查、登录、首份采样、趋势、服务状态和固定 Minecraft 操作。指标表通过幂等初始化创建，回滚旧代码时可保留；如需恢复数据库，必须先停止服务并使用部署前备份。

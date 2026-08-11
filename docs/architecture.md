# 架构与安全边界

## 系统目标

Yummy Ops 解决的是“小型服务器有管理需求，但不值得部署重型平台”的场景。面板负责汇总状态和触发高频操作，SSH 仍是底层通道，但浏览器不能把任意文本变成远程命令。

## 组件

```mermaid
flowchart TB
  subgraph Public["公网边界"]
    Browser["Vue 3 单页界面"]
    Nginx["Nginx / TLS / 反向代理"]
  end

  subgraph Server["Ubuntu 24.04 主机"]
    Systemd["systemd / panel 用户 / 沙箱"]
    Express["Express API / 会话鉴权 / 限流 / 采样器"]
    SQLite[("SQLite / WAL")]
    Validator["Zod + 应用操作白名单"]
    SSH["ssh2 / SFTP / 超时与输出上限"]
  end

  subgraph Managed["受管主机"]
    Linux["Ubuntu 指标"]
    Minecraft["Minecraft screen 进程"]
    Backups["受管备份目录"]
  end

  Browser -->|HTTPS| Nginx
  Nginx -->|HTTP 127.0.0.1:5000| Systemd --> Express
  Express <--> SQLite
  Express --> Validator --> SSH
  SSH --> Linux
  SSH --> Minecraft
  SSH --> Backups
```

## 请求链路

1. Nginx 终止 TLS，只把请求转发到回环地址 `127.0.0.1:5000`。
2. Express 对除初始化、登录和健康检查之外的 `/api` 请求执行会话鉴权。
3. Zod 拒绝未知字段，并校验主机、用户、路径、玩家名和枚举值。
4. 应用适配器把已验证动作映射到代码内固定命令；客户端不能提交 Shell。
5. SSH 服务使用只读挂载的专用私钥，限制连接时间、执行时间与返回体积。
6. 后台采样器每 5 分钟通过同一固定 SSH 指标命令采集一次；成功和失败样本保留 7 天。
7. 状态变更写入审计表；详情经过字段白名单和标量限制。

## 数据模型

| 表 | 责任 | 不保存的内容 |
| --- | --- | --- |
| `admins` | 管理员名、bcrypt 哈希、创建时间 | 明文密码 |
| `sessions` | 服务端 Session 与过期时间 | 浏览器长期令牌 |
| `hosts` | 名称、地址、端口、用户、服务端私钥路径 | SSH 密码、私钥内容 |
| `audit_events` | 操作、结果、有限详情、时间 | 密码、密钥、任意嵌套对象 |
| `metric_samples` | CPU、内存、磁盘、负载、运行时间、采集状态 | 原始 SSH 输出、异常详情 |

SQLite 使用 WAL 与外键约束。生产数据库位于 `/var/lib/mc-panel/panel.db`，不随 `/opt/mc-panel` 代码更新而覆盖。

## 命令安全模型

允许的 Minecraft 动作由 `apps/minecraft.js` 明确定义。玩家名只允许 1–16 位字母、数字和下划线；公告长度和可打印字符受限；天气、时间、难度来自固定枚举。所有允许携带的文本参数通过单引号 POSIX 转义器处理，并有独立测试。

这不是“过滤危险字符后执行任意命令”，而是“用户只能选择已经存在的动作”。两者的安全边界完全不同。

## 部署边界

- Nginx 发布 TCP 80/443；Node 仅绑定 `127.0.0.1:5000`。
- `mc-panel.service` 以 `panel` 用户运行，启用 `NoNewPrivileges`、`ProtectSystem=strict`、私有临时目录等限制。
- SQLite 仅写 `/var/lib/mc-panel`；SSH 私钥位于 `/etc/mc-panel` 并仅允许 `panel` 读取。
- Docker Compose + Caddy 配置仍保留为备选，备选方案同样不发布应用 5000 端口。

## 已知取舍

- 当前是单管理员、单实例架构，SQLite 适合小型部署，不面向水平扩展。
- 指标是 SQLite 中的轻量 7 天历史，不是长期时序数据库；首页固定展示最近 24 小时。
- SSH 命令仍依赖受管主机的 Linux 工具与 Minecraft `screen` 约定。
- systemd + Nginx 适合当前单机作品集服务器；更大规模应使用集中密钥管理、队列和编排平台。

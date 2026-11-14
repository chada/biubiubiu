# biubiubiu

[English](../../README.md) · **简体中文** · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md)

> *biu~ biu~ biu~* —— 轻量、运行在 Cloudflare 上的自建 Web Push 推送服务。

**网站:** [biubiubiu.app/zh](https://biubiubiu.app/zh/)

无论是自动化脚本、定时任务、CI/CD 流水线还是 AI 智能体，只需一行 HTTP 请求，通知就能“嗖”地直达你的手机、平板或电脑。biubiubiu 完全构建于 Cloudflare Workers 与 D1 之上：零服务器维护成本，无需安装任何原生 App —— 将网页应用（PWA）添加到主屏幕并开启通知即可开始使用。

## 功能特性

- **一行极简发送** —— `curl https://push.example.com/<deviceKey>/Hello` 即刻送达。
- **全平台通达** —— iOS 16.4+（主屏幕 PWA 应用）、Android 以及主流桌面浏览器全面支持。
- **设备专属密钥** —— 每台设备生成独立的专属密钥（支持随时轮换与吊销），配合全局主密钥统筹管理。
- **灵活定向推送** —— 支持全量广播、按分组筛选，或精准推送到指定的一台/多台设备。
- **内置消息中心** —— 服务端持久化归档，支持 Markdown 格式渲染、分组检索、未读角标与 TTL 自动过期。
- **就地覆盖更新** —— 指定相同 `id` 即可原地更新已有通知（非常适合展示构建进度与状态流转）。
- **开发者事件** —— 附加来源、业务严重程度与结构化上下文；聚合重复事件但保留每次记录，可用静默规则停止推送而保留收件箱记录。详见[事件说明](../events.md)（英文）。
- **Webhook 模板** —— 加上 `?template=github` 即可让 GitHub、Grafana、Alertmanager 的 Webhook 直接推送到你的服务器；凡是能发到 Slack 或 Discord 的工具也能直接接入，任意 JSON 还可以用 `{{占位符}}` 自行映射。内置 ntfy 支持的工具同样可以直接发布到这里。
- **确认前反复提醒** —— 给 critical 通知加上 `retry`，它会每隔几分钟再推送一次，直到有人打开（见[重复提醒](../api.md#re-alerts)）。
- **定时预约推送** —— 传入 `scheduledAt` 参数预排消息，由每分钟运行的 Cloudflare Cron 自动投递。
- **端到端隐私加密** —— AES-CBC 载荷在终端本地解密，服务端全程仅存储密文。
- **为 AI 智能体而生** —— 通过 `POST /mcp` 原生支持 Model Context Protocol，另有 [Agent Skill](../../skills/biubiubiu-notify/SKILL.md) 和 Claude Code 钩子：智能体完成任务或需要你时会通知你，你还能在手机上允许、拒绝或回答 Claude Code 的提示（见 [AI 智能体](../agents.md)）。
- **向你提问** —— 智能体调用 `ask_human` 推送带回答按钮（或文字回复框）的问题，你一作答它就立刻拿到结果，无需回到终端。支持通知按钮的平台可直接选择，iOS 则点击通知进入应用回答。高风险选项可要求通行密钥，经 Face ID 或 Touch ID 确认后才算数；未回答或超时不代表批准（见 [API 文档](../api.md#questions)）。
- **可选的多用户账号** —— 与家人或团队共用一台服务器：邀请制、邮箱 + 密码登录、每人只看到自己的设备与收件箱，并可创建个人发送令牌（需 Workers 付费计划，见[部署](../deployment.md#user-accounts-workers-paid)）。
- **可靠投递保障** —— 支持失败自动重试、失效订阅自动清理、订阅自愈机制以及详尽的设备投递日志。

## 一键部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chada/biubiubiu)

按钮会把本仓库复制到你的 GitHub 或 GitLab 账号，自动创建 D1 数据库、执行迁移并部署 Worker。你只需填写管理员密码 `MASTER_KEY`（例如 `openssl rand -base64 32`），VAPID 密钥会在首次使用时自动生成。之后打开 Worker 地址、开启通知并登录 `/admin` 即可。自定义域名与手动部署请参阅[部署文档](../deployment.md)（英文）。

## 快速开始

需要 Node.js 22.22 或更高版本。

```bash
npm install
npm run setup                    # 生成 .dev.vars，写入主密钥和 VAPID 密钥
npm run db:migrate:local
npm run dev                      # http://localhost:5173
```

打开应用并启用通知，然后在「设置」（或空的收件箱）中复制本设备的密钥。管理后台位于 `/admin`。准备上线？请参阅[部署文档](../deployment.md)（英文）。

## 发送通知

```bash
# 快速 GET：/:deviceKey/:body 或 /:deviceKey/:title/:body
curl "https://push.example.com/<deviceKey>/构建完成/所有测试通过"

# JSON，发送给所有设备（需要带 send 权限的 API 令牌）
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"https://example.com/releases/v2.3.1"}'
```

请把 `push.example.com` 换成你自己的域名。所有端点和参数详见 [API 文档](../api.md)（英文）。

## AI 智能体

给编程智能体装上通知技能，它在完成、失败或需要你时就会通知你：

```bash
npx skills add chada/biubiubiu --skill biubiubiu-notify
```

再配合 `/mcp` 上的 MCP 服务器，即可使用 `send_notification` 和 `ask_human` 工具，以及定时发送、列出和搜索消息与设备的工具。凭据、MCP 配置和 Claude Code 钩子见 [AI 智能体](../agents.md)（英文）。

## 兼容 Bark API

biubiubiu 沿用了 [Bark](https://github.com/Finb/Bark) 的 URL 与 JSON API 风格，现有的 Bark
客户端、快捷指令和脚本只需换成你的服务器地址和 biubiubiu 设备密钥即可使用。支持的参数与
Web Push 的限制见 [Bark 兼容端点](../api.md#bark-compatible-endpoints)（英文）。

## 文档（英文）

- [API 文档](../api.md) —— 认证、端点、MCP、加密
- [部署](../deployment.md) —— 本地开发、密钥、D1、自定义域名、更新
- [更新日志](../../CHANGELOG.md) —— 每个版本的变更（[发布页](https://github.com/chada/biubiubiu/releases)）
- [AI 智能体](../agents.md) —— MCP 配置、通知技能、Claude Code 钩子
- [开发者事件](../events.md) —— 元数据、重复聚合、静默规则与 MCP 搜索
- [平台说明](../platforms.md) —— iOS 设置与 Web Push 限制

## 技术栈

React 19 · React Router 8 · shadcn/ui · Tailwind CSS 4 · Hono · Cloudflare
Workers · Cloudflare D1 · 基于 VAPID 的 Web Push（`@pushforge/builder`）

## 致谢

biubiubiu 的灵感来自 [Finb/Bark](https://github.com/Finb/Bark)，并以此向它致敬。感谢
[@Finb](https://github.com/Finb) 和 Bark 的贡献者们带来如此简洁而美好的创意。

## 许可证

[MIT](../../LICENSE)

# biubiubiu

[English](../../README.md) · **简体中文** · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md)

[![CI](https://github.com/chada/biubiubiu/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/chada/biubiubiu/actions/workflows/ci.yml)
[![最新版本](https://img.shields.io/github/v/release/chada/biubiubiu)](https://github.com/chada/biubiubiu/releases/latest)
[![MIT 许可证](https://img.shields.io/badge/license-MIT-blue)](../../LICENSE)

> *biu~ biu~ biu~* —— 轻量、运行在 Cloudflare Workers 与 D1 上的自建 Web Push 服务。

**网站:** [biubiubiu.app/zh](https://biubiubiu.app/zh/)

只需一次 HTTP 请求即可从脚本、定时任务、CI/CD 或 AI 智能体发送通知到手机、平板或桌面——零服务器运维、零原生 App 安装。将 PWA 添加到主屏幕并允许通知即可使用。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../site/src/video/hero-zh-dark.jpg">
  <img src="../../site/src/video/hero-zh-light.jpg" alt="AI 智能体发起部署确认，手机上显示待回答的问题。">
</picture>

## 功能特性

- **一行发送** —— `curl https://push.example.com/<deviceKey>/Hello`。
- **全平台** —— iOS 16.4+（主屏幕 PWA）、Android 及现代桌面浏览器。
- **设备密钥与精准定向** —— 可吊销设备密钥、全局主密钥、全量广播、设备分组或指定设备列表。
- **消息中心** —— 服务端归档、Markdown 渲染、分组筛选、未读角标、TTL 过期与 `id` 原地覆盖更新。
- **开发者事件** —— 来源/严重程度/上下文元数据、重复聚合与静默规则（[事件说明](../events.md)）。
- **Webhook 与 ntfy** —— `?template=github|alertmanager|grafana|slack|discord|custom` 配合 `{{占位符}}`，并兼容 ntfy 发布。
- **定时与反复提醒** —— `scheduledAt` 定时投递；critical 通知可通过 `retry` 持续提醒直到打开（[重复提醒](../api.md#re-alerts)）。
- **端到端加密** —— AES-CBC 载荷在终端本地解密。
- **AI 智能体与 `ask_human`** —— 原生 `POST /mcp`、[Agent Skill](../../skills/biubiubiu-notify/SKILL.md)、Claude Code 钩子与支持通行密钥确认的交互式提问（[AI 智能体](../agents.md)、[提问](../api.md#questions)）。
- **可选多用户账号** —— 邀请制、邮箱密码登录、独立收件箱与个人发送令牌（需 Workers 付费版，见[部署](../deployment.md#user-accounts-workers-paid)）。
- **可靠投递** —— 自动重试、失效订阅清理、端点自愈与投递日志。

## 部署到 Cloudflare

- **快速部署** — 打开[官网部署向导](https://biubiubiu.app/deploy/?lang=zh)，选择个人模式（默认，支持免费套餐）或多用户模式（需要 Workers Paid）。授权后保存生成的 `MASTER_KEY`，再确认部署。
- **自行部署** — 想定制代码、同步上游或提交 PR？[Fork 仓库](https://github.com/chada/biubiubiu/fork)并克隆到本机，安装 Node.js 24.22+，再[部署到 Cloudflare](../deployment.md#manually)。

[安装、升级和故障恢复](../web-installer.md) · [参与贡献](../../CONTRIBUTING.md)

## 本地开发 (Node.js >= 24.22)

```bash
npm install && npm run setup && npm run db:migrate:local && npm run dev
```

打开 `http://localhost:5173`，开启通知，在设置中复制设备密钥，后台位于 `/admin`。

## 发送通知

```bash
curl "https://push.example.com/<deviceKey>/构建完成/所有测试通过"
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"https://example.com/releases/v2.3.1"}'
```

## AI 智能体与 Bark 兼容

- Agent Skill：`npx skills add chada/biubiubiu --skill biubiubiu-notify` · MCP 端点：`/mcp`（[AI 智能体](../agents.md)）。
- 兼容 [Bark](https://github.com/Finb/Bark) URL 与 `/push` 接口（[Bark 兼容端点](../api.md#bark-compatible-endpoints)）。

## 文档

[中文文档](https://biubiubiu.app/zh/docs/) · [快速开始](https://biubiubiu.app/zh/docs/start/) · [故障排查](https://biubiubiu.app/zh/docs/troubleshooting/)

仓库中的英文参考资料

- [API 文档](../api.md) · [部署](../deployment.md) · [AI 智能体](../agents.md) · [开发者事件](../events.md) · [平台说明](../platforms.md) · [隐私说明](../privacy.md) · [更新日志](../../CHANGELOG.md)

## 技术栈与许可证

React 19 · React Router 8 · shadcn/ui · Tailwind CSS 4 · Hono · Cloudflare Workers & D1 · Web Push (`@pushforge/builder`) · [MIT](../../LICENSE)

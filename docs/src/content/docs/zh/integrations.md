---
title: 集成目录
description: 按服务查找 Webhook、脚本、AI 智能体和兼容发送接口。
---

从你正在用的工具出发，选择它已经支持的发送方式。每个 Webhook 模板都有一个测试请求，可以先在自己的设备上确认效果。

## 服务与工具

| 服务 | 接入方式 |
| --- | --- |
| [GitHub](/zh/docs/integrations/github/) | 仓库 Webhook，接收提交、议题、拉取请求和发布等事件。 |
| [GitHub Actions](/zh/docs/ci/) | 在工作流中按条件发送，附上运行记录链接。 |
| [Grafana](/zh/docs/integrations/grafana/) | Webhook 联系点，接收告警并跳转到面板。 |
| [Prometheus Alertmanager](/zh/docs/integrations/alertmanager/) | 用同一条通知显示告警和恢复状态。 |
| [Slack 消息格式](/zh/docs/integrations/slack/) | 解析发送工具生成的文本、附件和 Block Kit 内容。 |
| [Discord 消息格式](/zh/docs/integrations/discord/) | 解析发送工具生成的正文和嵌入卡片。 |
| [自定义 Webhook](/zh/docs/integrations/custom/) | 用占位符把其他工具发来的 JSON 转换成通知。 |

Slack 和 Discord 模板适用于允许自定义目标地址的发送工具。biubiubiu 只接收工具主动发来的内容，不会读取聊天频道。

## AI 智能体

| 工具 | 接入方式 |
| --- | --- |
| [Claude Code](/zh/docs/agents/#claude-code-钩子) | 通过钩子接收任务完成通知，在手机上回答问题。 |
| [MCP 客户端](/zh/docs/agents/#mcp-服务器) | 通过 `/mcp` 发送通知、定时提醒或调用 `ask_human`。 |
| [支持 Agent Skill 的工具](/zh/docs/agents/#智能体技能) | 安装 `biubiubiu-notify`，让智能体按需发送和更新通知。 |

## 沿用工具已有的发送格式

如果工具已经支持下列格式，可以沿用熟悉的配置，按需选择接收通知的服务。

| 已有格式 | 连接到自己的 biubiubiu 实例时 |
| --- | --- |
| [Bark 请求](/zh/docs/api/#bark-兼容端点) | 使用实例地址和设备密钥，支持 URL 路径和 `POST /push`。Web Push 无法控制自定义铃声、音量和来电提醒。 |
| [ntfy 发布](/zh/docs/api/#ntfy-风格的发布) | 服务器填实例地址，主题填设备密钥。仅支持发布，设备通过 Web Push 接收通知。 |

以下工具可以通过同一个 ntfy 发布接口接入。请先确认你使用的版本允许自定义服务器和主题。

- **监控与变更提醒** · Uptime Kuma、changedetection.io
- **家庭与容器自动化** · Home Assistant、Watchtower
- **媒体管理** · Sonarr 等 `*arr` 工具
- **通知转发** · Apprise

设备密钥可用于向对应设备发送通知。请保管好包含密钥的地址和主题，避免写入公开日志。

## 脚本、定时任务和 CI

打开 `/admin` 下的 **API 令牌**，创建一个具有 `send` 权限的令牌。将其保存到密钥管理器或 CI 的机密变量中，并通过环境变量 `BIUBIUBIU_TOKEN` 提供给发送程序。将示例域名替换为自己的实例网址。

```bash
curl --fail-with-body https://push.example.com/api/send \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"生产环境部署完成","group":"deploys","toGroup":"on-call"}'
```

运行前先创建设备分组 `on-call`，并加入接收设备。`group` 用于在收件箱中归类消息。事件元数据、重复事件归组和静默规则见[开发者事件](/zh/docs/events/)。

也可以[从脚本向手机提问](/zh/docs/questions/)，等待回答后继续执行。

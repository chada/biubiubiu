---
title: Integration directory
description: Find webhook templates, scripts, AI tools and compatible publishing formats by service.
---

Start with a tool you already use and choose a format it can send. Each webhook guide includes a test request for your own device.

## Services and tools

| Service | How it connects |
| --- | --- |
| [GitHub](/docs/integrations/github/) | Receive pushes, issues, pull requests and releases via repository webhooks. |
| [GitHub Actions](/docs/ci/) | Send from a conditional workflow step with a link to the run. |
| [Grafana](/docs/integrations/grafana/) | Receive alerts from a webhook contact point and open the panel. |
| [Prometheus Alertmanager](/docs/integrations/alertmanager/) | Update a firing notification when the alert resolves. |
| [Slack payloads](/docs/integrations/slack/) | Read text, attachments and Block Kit content from a sending tool. |
| [Discord payloads](/docs/integrations/discord/) | Read message content and embeds from a sending tool. |
| [Custom webhook](/docs/integrations/custom/) | Map JSON fields to a notification using placeholders. |

Slack and Discord templates accept payloads from tools that allow a custom destination URL. biubiubiu only receives what the sender posts and does not read chat channels.

## AI agents

| Tool | How it connects |
| --- | --- |
| [Claude Code](/docs/agents/#claude-code-hooks) | Use hooks to get completion alerts and answer questions on your phone. |
| [MCP clients](/docs/agents/#mcp-server) | Send notifications, schedule reminders or call `ask_human` over `/mcp`. |
| [Agent Skill clients](/docs/agents/#agent-skill) | Install `biubiubiu-notify` to send and update notifications. |

## Use an existing sending format

Keep the format your tool already supports and choose where to receive notifications.

| Format | When sending to your biubiubiu instance |
| --- | --- |
| [Bark requests](/docs/api/#bark-compatible-endpoints) | Use the instance URL and device key with a URL path or `POST /push`. Custom sounds, volume and call alerts have no effect over Web Push. |
| [ntfy publishing](/docs/api/#ntfy-style-publishing) | Set the server to your instance URL and the topic to the device key. Publishing only. Devices receive notifications through Web Push. |

These tools can use the same ntfy publishing interface when their version supports a custom server and topic.

- **Monitoring and change alerts** · Uptime Kuma, changedetection.io
- **Home and container automation** · Home Assistant, Watchtower
- **Media management** · Sonarr and other `*arr` apps
- **Notification forwarding** · Apprise

A device key permits sending to its device. Keep URLs and topics containing keys out of public logs.

## Scripts, cron, and CI

Create an API token with the `send` scope in **API tokens** under `/admin`. Store it in your secret manager or CI secret store, expose it as `BIUBIUBIU_TOKEN`, and replace the example host with your instance.

```bash
curl --fail-with-body https://push.example.com/api/send \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"Production deploy finished","group":"deploys","toGroup":"on-call"}'
```

Create the `on-call` device group and add recipients before running this example. The `group` value labels the message in the inbox. See [Developer events](/docs/events/) for event metadata, repeat grouping, and silences.

You can also [ask a question from a script](/docs/questions/) and wait for a reply.

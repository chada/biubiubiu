---
title: 开发者事件
description: 发送和查询带结构化上下文的事件，并静默频繁触发的事件。
---

事件是普通的 biubiubiu 消息，可以携带可选的结构化上下文（由 `0016_event_metadata.sql` 引入）。

## 发送事件

```bash
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <SEND_TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Build failed","body":"Checkout test failed","source":"github-actions","severity":"error","fingerprint":"checkout-test","group":"my-app","data":{"run":42,"branch":"main"}}'
```

| 字段 | 含义 | 限制 |
| --- | --- | --- |
| `source` | 发送方或应用的标签，不用于验证身份 | 去掉首尾空白后最多 100 个 Unicode 码点 |
| `severity` | `info`、`success`、`warning`、`error`、`critical` | 必须精确匹配小写值，独立于通知的 `level` |
| `fingerprint` | 用于归组重复事件的键 | 去掉首尾空白后最多 200 个 Unicode 码点 |
| `data` | 结构化 JSON 对象，仅归档，查询时以 JSON 字符串返回 | UTF-8 编码后最多 16 KiB，嵌套最多 64 层 |

## 重复事件和替换消息

- 当 `fingerprint`、所有者命名空间和 `source` 都相同时，系统会保留每次事件，并可将它们折叠为一条摘要（`aggregation: {count, first_seen, last_seen}`）。提问和加密消息始终单独显示。
- 使用相同的 `id` 会就地替换上一条通知及其归档记录。

## 查询事件

`GET /api/messages`（`read` 权限）和 `GET /api/me/messages`（`Authorization: Device <deviceSecret>`，多用户模式还需设备所有者登录）接受以下参数。

- `source`、`severity`、`fingerprint`（精确匹配）、`silenced=true|false`、`grouped=true|false`、`occurrencesOf=<messageId>`
- `group`、`q`（在标题、副标题、正文、`source`、`fingerprint` 和 `data` 中进行不区分大小写的子字符串搜索，`%` 和 `_` 按字面匹配，查询达到 3 个字符时使用 FTS5 trigram 索引加速）、`since`（包含起始毫秒）、`until`（不包含结束毫秒）、`limit`、`cursor`、`before`
- `/api/me/messages` 还接受 `open=1`，返回未回答且未过期的提问，包括仅接受文本回复的提问。

具有 `read` 权限的 MCP 工具包括 `search_messages`、`get_message`、`get_message_group` 和 `list_messages`。

## 静默频繁触发的事件

管理员可在**管理后台 → 设置**中或通过 `/api/silences` 管理实例级规则。支持 `GET`、`POST`（返回 `201`）和 `DELETE /:id`，最多 100 条规则。

```json
{"field":"fingerprint","value":"checkout-test","source":"github-actions"}
```

`field` 可设为 `source`、`fingerprint` 或 `severity`，去掉首尾空白后区分大小写并精确匹配。可以用可选的 `source` 字段进一步筛选。命中的事件会跳过推送（包括定时推送和后续重复提醒）、强制归档，并以 `silence:<ruleId>` 为原因记录 `skipped`。收件人仍可在收件箱看到事件。提问和加密消息会绕过静默规则，但仍受设备的分组静音设置影响。

## 隐私和限制

系统会递归检查 `data` 的键名，匹配 `password`、`password_confirmation`、`secret`、`token`、`access_token`、`refresh_token`、`api_key`、`authorization`、`cookie`、`set-cookie` 或 `private_key` 时，将对应的值替换为 `[REDACTED]`。匹配不区分大小写，并将 `-` 与 `_` 视为等同。自由文本字段保持原样。设置 `ciphertext` 时，系统会丢弃明文事件元数据。

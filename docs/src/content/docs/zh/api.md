---
title: API 参考
description: biubiubiu API 的身份验证、推送接口、用户账号、MCP 和端到端加密参考。
---

动手试试[用 HTTP 发送问题并查询回答](/zh/docs/questions/)，或[把 Webhook 映射为通知](/zh/docs/ci/#把自己的-json-映射成通知)。

示例使用 `https://push.example.com`，请替换为你的域名。

## 身份验证

| 凭据 | 来源 | 用途 |
| --- | --- | --- |
| **API 令牌** | 管理后台（**API 令牌**）或 `POST /api/admin/tokens` | 供脚本、CI 和 MCP 客户端使用，受权限范围限制 |
| **主密钥** | Worker 的 `MASTER_KEY` 密钥 | 首次管理员登录和创建令牌，拥有完整的 `admin` 权限 |
| **管理员会话** | `bb_admin` Cookie（`POST /api/admin/session`） | 仅限浏览器管理后台 |
| **设备密钥** | 订阅时签发 | 仅可向指定设备发送消息（URL 路径或 `/push` 的 `device_key`） |
| **设备凭据** | 订阅时仅签发一次，以哈希形式存储 | 重新绑定端点（`POST /api/subscribe`）及访问设备收件箱（`/api/me/*`，`Authorization: Device <secret>`） |
| **账号会话** | 账号模式下的 `bb.session_token` Cookie | 应用有效期 90 天，管理后台有效期 12 小时。参见[用户账号](#用户账号) |
| **个人令牌** | 账号模式下的设置 → 账号 → 发送令牌 | 仅有 `send` 权限，仅限该成员的设备 |

通过 `Authorization: Bearer <token>` 或 `X-API-Key: <token>` 传递 API 令牌或 `MASTER_KEY`。设备密钥无法用于重新注册或接管设备。

### API 令牌和权限范围

格式为 `bb_` 加 43 个 base64url 字符。服务端仅存储 SHA-256 哈希，令牌明文只在创建时显示一次。`last_used_at` 每分钟最多更新一次。

| 权限范围 | 允许的操作 |
| --- | --- |
| `send` | `POST /api/send`、`POST /api/schedule`、`GET /api/questions/:id`、Bark `POST /push`（`device_keys`），以及 MCP 工具 `send_notification`、`schedule_notification`、`ask_human`、`get_answer` |
| `read` | 对消息、设备、日志、定时任务和统计数据发起 `GET` 请求，以及调用 MCP 工具 `list_devices`、`list_messages`、`list_scheduled`、`search_messages`、`get_message`、`get_message_group` |
| `admin` | 上述所有操作，以及修改设备、设备分组、消息、静默规则和定时任务，立即批准设备并管理令牌 |

凭据缺失或无效时返回 `401`，缺少所需权限时返回 `403`。

```bash
curl -X POST https://push.example.com/api/admin/tokens \
  -H "Authorization: Bearer <MASTER_KEY>" -H "Content-Type: application/json" \
  -d '{"name":"ci","scopes":["send"]}'
```

| 端点（`admin`） | 说明 |
| --- | --- |
| `GET /api/admin/tokens` | 列出令牌（`id`、`name`、`scopes`、`createdAt`、`lastUsedAt`、`revokedAt`） |
| `POST /api/admin/tokens` | 接收 `{"name", "scopes": ["send"\|"read"\|"admin"]}`，仅在此时返回明文 `token` |
| `DELETE /api/admin/tokens/:id` | 立即吊销令牌 |

### 管理员会话

使用 `MASTER_KEY` 换取无状态、有效期为 12 小时的 HMAC Cookie（`bb_admin`），其属性为 `HttpOnly; Secure; SameSite=Strict`。轮换 `MASTER_KEY` 会使所有会话失效。会话为 `/api/*` 授予 `admin` 权限，但不涵盖 `/api/me/*`、Bark 或 MCP。使用 Cookie 且采用非安全 HTTP 方法的请求必须有匹配的 `Origin` 或 `Sec-Fetch-Site: same-origin`，否则返回 `403`。Bearer 请求不受影响。

| 端点 | 说明 |
| --- | --- |
| `POST /api/admin/session` | 接收 `{"masterKey"}` 并设置 `bb_admin` |
| `GET /api/admin/session` | 返回 `{"authenticated": true \| false}` |
| `DELETE /api/admin/session` | 退出登录 |

## 速率限制

由 Workers Rate Limiting 提供支持，各边缘位置采用最终一致性。参见[部署](/zh/docs/deployment/#速率限制)。

- **发送（`429`）**：每分钟 60 次请求（`RATE_LIMIT_PER_MINUTE`）。`/api/send`、`/api/schedule`、使用 `device_keys` 的 `/push`、MCP 发送工具和[重复提醒](#重复提醒)按凭据哈希计数，Bark 设备路由按设备密钥计数。
- **身份验证失败（`429`）**：每个客户端 IP（`CF-Connecting-IP`）每分钟 10 次请求，合计统计无效的主密钥、令牌、Cookie、设备凭据、未知的 Bark 设备密钥以及 `/api/subscribe` 上的无效凭据。

## CORS

只有 `POST /api/send`、`POST /api/schedule`、`GET /api/vapid-key`、`GET /api/version` 和 `GET /api/questions/*` 会发送 CORS 响应头（允许 `*` 且不允许携带凭据，或使用 `CORS_ORIGINS` 允许列表）。管理员、设备、会话、令牌和 Bark 路由均不发送 CORS 响应头。

## Bark 兼容端点

可在 [Bark](https://github.com/Finb/Bark) 客户端中使用你的域名和设备密钥。

```bash
curl "https://push.example.com/<deviceKey>/Title/Body?group=vip&url=https://example.com"
curl -X POST "https://push.example.com/<deviceKey>" -H "Content-Type: application/json" -d '{"title":"Title","body":"Body"}'
curl -X POST "https://push.example.com/push" -H "Content-Type: application/json" -d '{"device_key":"<deviceKey>","title":"Title","body":"Body"}'
```

- 路径：`/:key/:body`、`/:key/:title/:body`、`/:key/:title/:subtitle/:body`、`POST /push`（`device_key`，或使用具备相应权限的 Bearer 令牌传入 `device_keys`）。
- 参数：`title`、`subtitle`、`body`、`markdown`、`url`、`group`、`icon`、`image`、`badge`、`level`（`active`、`timeSensitive`、`passive`、`critical`）、`copy`、`action`、`sound`\*、`call`\*、`volume`\*、`ciphertext`、`iv`、`isArchive`（`1`、`true`、`0`、`false`，默认归档）、`ttl`、`id`、`delete`、`retry`、`expire`（参见[重复提醒](#重复提醒)）、`device_key`、`device_keys`。
- 响应：`{"code":200,"message":"success","timestamp":…,"data":{…}}`。标题、副标题和正文均为空时默认为 `Empty Message`。
- \*受 Web Push 限制，接口接受但忽略 `sound`、`call`、`volume`。参见[平台说明](/zh/docs/platforms/)。

## Webhook 模板

在 `POST /:deviceKey`（URL 中带设备密钥）或 `POST /api/send`（使用 `send` 令牌，查询参数传入 `toGroup`、`userId` 或 `deviceKeys=a,b`）后追加 `?template=<name>`。

| 模板 | 输入 | 说明 |
| --- | --- | --- |
| `github` | `X-GitHub-Event`（`push`、`create`、`delete`、`pull_request`、`issues`、`issue_comment`、`release`、`workflow_run`、`workflow_job`、`star`、`ping`，其余事件生成摘要） | 接收 JSON 或表单 `payload`。同一 PR、议题、发布、运行或作业使用相同 `id` 更新原消息。失败用 `timeSensitive`，标签变动、编辑、进行中或成功的作业用 `passive`。分组为 `github` |
| `alertmanager` | Alertmanager Webhook | 输出 `[FIRING:N] alertname` 和告警摘要。触发时用 `timeSensitive`，恢复时通过相同 `id` 替换触发消息。分组为 `alerts` |
| `grafana` | Grafana Webhook | 与 `alertmanager` 一致，使用 Grafana 标题和面板或仪表板链接 |
| `slack` | Slack 的 `text`、`attachments`、Block Kit `blocks` | 用首个页眉或附件标题作为消息标题，将 mrkdwn 转为 Markdown。红色或 `danger` 用 `timeSensitive`。分组为 `slack` |
| `discord` | Discord 的 `content` 和 `embeds`（JSON 或 multipart `payload_json`） | 用首个嵌入项的标题作为消息标题，红色用 `timeSensitive`。分组为 `discord` |
| `custom` | 任意 JSON 对象 | 使用查询参数中的占位符，默认使用格式化后的 JSON 作为正文。分组为 `webhook` |

查询字符串中的消息参数（`title`、`body`、`group`、`level`、`url`、`id` 等）会覆盖模板输出，并展开 `{{dot.path}}` 占位符。例如 `?template=custom&title={{name}}&body={{text}}`。Webhook 请求体中的字段无法直接设置消息参数。

## ntfy 风格的发布

将 [ntfy](https://ntfy.sh) 集成（`*arr`、Watchtower、Uptime Kuma、Home Assistant、Apprise）指向你的 URL，并将主题设为设备密钥。仅支持发布。

```bash
curl -H "Title: Backup" -H "Priority: high" -H "Tags: warning" -d "nightly backup failed" "https://push.example.com/<deviceKey>"
curl -X POST https://push.example.com/ -H "Content-Type: application/json" -d '{"topic":"<deviceKey>","title":"Backup","message":"failed","priority":4,"tags":["warning"]}'
```

映射规则如下。

- 请求正文或 `Message` 映射到 `body`，为空时使用 `"triggered"`。`Title` 或 `X-Title` 经 RFC 2047 解码后映射到 `title`。
- `Priority` 为 1–2 或 `min`–`low` 时映射到 `passive`，3 对应 `active`，4 对应 `timeSensitive`，5 或 `urgent` 对应 `critical`。
- `Tags` 中的表情符号加在标题前。`Click` 或 `view` 操作映射到 `url`，`Icon` 和 `Attach` 分别映射到 `icon` 和 `image`。
- `Markdown: yes` 或 `text/markdown` 启用 Markdown。Bark 查询参数（`group`、`level`、`id`、`ttl`、`retry`、`expire`）同样适用。

## JSON API

下表列出了各接口的权限要求。示例未指定接收目标，使用实例级令牌会向全部启用设备发送。只想测试单台设备时，请在 JSON 中添加 `"deviceKeys":["<deviceKey>"]`。

```bash
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"https://example.com/releases/v2.3.1"}'
```

| 端点 | 权限范围 | 说明 |
| --- | --- | --- |
| `POST /api/send` · `POST /api/schedule` | `send` | 立即发送或排期，详见[发送目标和时间](#发送目标和时间)。需要提供 `title`、`subtitle`、`body`、`markdown` 或 `ciphertext`，也可使用 `delete:true, id`。另外支持[事件元数据](/zh/docs/events/) |
| `GET /api/questions/:id`（`?wait=0..60`） | `send` | 读取或长轮询问题状态（`choices`、`answer`、`answeredAt`、`answeredBy`、`deadlineAt`、`expired`、`verified`）。仅提问者或 `admin` 令牌可读取，否则返回 `404` |
| `GET /api/scheduled`（`?status=&limit=&cursor=`）· `DELETE /api/scheduled/:id` | `read` · `admin` | 列出定时推送（最新的在前）或取消 `pending` 任务 |
| `GET /api/devices` | `read` | 列出设备（`groups`、`group`、`approval: active\|pending\|disabled`，以及旧版的 `pending`、`disabled`） |
| `PATCH /api/devices/:id` · `DELETE /api/devices/:id` · `POST /api/devices/:id/rotate-key` | `admin` | 更新设备（`name`、`groups`、`mutedGroups`、`disabled`）、删除设备或轮换 `deviceKey` |
| `POST /api/devices/bulk` | `admin` | 对最多 500 个 `ids` 批量执行 `approve`、`disable`、`delete`、`addToGroup` 加 `group`，返回 `{changed, missing}` |
| `GET/POST /api/groups` · `PATCH/DELETE /api/groups/:id` | `admin` | 管理设备分组（`{id, name, isDefault, deviceCount, createdAt}`） |
| `GET /api/messages` · `GET /api/messages/:id` | `read` | 列出或读取归档消息（`?group=&q=&since=&until=&limit=&cursor=`，另支持[事件筛选条件](/zh/docs/events/)） |
| `POST /api/messages/:id/read` · `POST /api/messages/read-all` · `DELETE /api/messages/:id` | `admin` | 标记为已读或删除 |
| `GET/POST /api/silences` · `DELETE /api/silences/:id` | `admin` | 管理整个实例的事件静默规则 |
| `GET /api/logs`（`?status=&device=&since=&until=&limit=&cursor=`） | `read` | 投递日志（`limit` 最大为 500，默认 100） |
| `GET /api/admin/stats` | `read` | 设备数量、24 小时投递统计和 `questionClosures` 汇总 |
| `GET /api/vapid-key` · `POST /api/subscribe` · `GET /api/version` | 公开 | VAPID 密钥、设备注册和 `{version, commit}` |

### 发送目标和时间

- `deviceKeys`（非空数组）、`toGroup`（设备分组名称）、`userId`（设备注册时的用户标识，与账号 `ownerId` 不同）按此优先级取第一个有效目标，不会取交集。`group` 只负责消息分类。
- 普通通知省略目标时会广播，空目标会被拒绝。提问请使用个人令牌或明确指定一台设备。向设备组或多台设备提问需显式设置 `allowMultiple: true`（MCP 使用 `allow_multiple: true`），第一条有效回答生效。不能用 `userId` 选择审批人。
- `scheduledAt` 接受带时区的 ISO 8601 时间、Unix 秒或毫秒。`/api/send` 只会将超过当前时间一秒的请求排入队列，时间无效时可能立即发送。必须定时的请求请使用 `/api/schedule`，已过去的时间会在下次 Cron 检查时处理。
- 即时响应中的 `total`、`sent`、`failed`、`skipped` 分别是匹配、推送服务接受、失败和跳过的设备数。排期成功会返回 `scheduled: true` 和任务 `id`，可用它取消待发送任务。

### 设备 API

仅接受 `Authorization: Device <deviceSecret>`，API 令牌、主密钥及管理员会话均不适用。任何通过设备身份验证的请求都会更新 `lastSeenAt`，每小时最多更新一次。不活跃的设备会在 `DEVICE_INACTIVE_DAYS` 天后清理（默认 30 天，`0` 表示禁用清理）。

| 端点 | 说明 |
| --- | --- |
| `GET /api/me` · `PATCH /api/me` | 获取或修改本设备的元数据。`PATCH` 只允许更新 `name` 和 `mutedGroups` |
| `PUT /api/me/subscription` | 传入 `{ previousHash, endpoint, keys: { p256dh, auth } }` 修复本设备的订阅。`previousHash` 使用 `GET /api/me` 返回的顶层 `subscriptionHash`，即对 UTF-8 编码的 `JSON.stringify([endpoint, p256dh, auth])` 计算 SHA-256 并转为十六进制。自动恢复时添加 `recovery: true`，要求设备审批状态为 `active`。成功返回 204，快照过期、端点冲突或恢复目标状态非 `active` 时返回 409。重试前请重新检查 |
| `POST /api/me/seen` | 心跳（`204`，Service Worker 每小时最多调用一次） |
| `GET /api/me/messages`（`?group=&limit=&cursor=&open=&facets=`）· `GET /api/me/summary` | 获取本设备可见的收件箱内容，或仅获取摘要。`open=1` 仅列出未回答的问题，`facets=0` 跳过 `groups` 和 `unread` |
| `GET /api/me/messages/:id` · `POST .../read` · `POST .../unread` · `POST /api/me/messages/read-all` · `DELETE /api/me/messages/:id` | 读取详情、修改本设备的已读状态或在本设备隐藏消息 |
| `POST /api/me/messages/:id/answer` · `POST .../answer/challenge` | 回答问题（`{choice}` 或 `{text}`，可附带 WebAuthn `assertion`）。只接受第一个答案（重复返回 `409`，过期返回 `410`） |

待批准和已禁用设备的收件箱为空。可通过 `approval`（`active`、`pending`、`disabled`）区分状态。

多用户模式下，`/api/me/summary`、`/api/me/messages` 及其子路径还要求设备所有者的应用登录会话。收到 `401 sign_in_required` 时请登录，收到 `403 claim_required` 时请核对设备归属。`GET /api/me` 仅需设备凭据。

### 提问

发送消息时可提供 `choices`（2–4 个选项标签，支持数组或逗号分隔字符串）、`"allowText": true`（文本回答最多 1000 字符），或同时提供两者。`answerWithin` 支持 60–604800 秒，默认 24 小时。问题得到回答或到期后，系统在 D1 中设置 `closed_at`，并为其他符合条件的接收者将持久化的 `question_closures` 任务加入队列。任务发送被动的 `question-closed` 通知，使用 `q-<messageId>` 标签和 120 字符的预览，排除已作答的设备，并且不增加收件箱条目、未读数量或发送日志。接收者必须在同一身份下同时拥有可见的 `sent` 收件箱记录，以及当前订阅的 `sent` 或 `realert` 投递回执。

#### 高风险回答（通行密钥）

通过 `requirePasskey`（`true` 或需保护的选项列表）要求验证通行密钥。提交受保护的回答时，先调用 `POST /api/me/messages/:id/answer/challenge`，再获得 WebAuthn 断言，最后调用 `POST /api/me/messages/:id/answer`（缺少验证时返回 `403 passkey_required`）。如果目标设备的所有者中无人注册通行密钥，则返回 `409 passkey_not_enrolled`。`GET /api/questions/:id` 会报告 `verified: true`。

管理后台使用 `GET /api/admin/passkeys` 列出通行密钥，使用 `DELETE /api/admin/passkeys/:id` 删除。注册时依次调用 `POST /api/admin/passkeys/register/options` 和 `POST /api/admin/passkeys/register`。不能用 API 令牌注册，多用户模式下须用管理员账号登录。

### 问题关闭诊断

`GET /api/admin/stats` 包含 `questionClosures`。它按 `states`（`pending`、`leased`、`retry`、`delivered`、`permanent_failed`、`canceled`）和 `reasons`（`accepted`、`transport`、`provider_5xx`、`rate_limited`、`provider_4xx`、`subscription_gone`、`configuration`、`ineligible`、`no_recipients`、`attempts_exhausted`、`age_exhausted`、`retry_after_expiry`）统计保留的记录，并提供 `due`、`oldestDueAgeSeconds`、`maxAttempts: 8`、`maxAgeSeconds: 86400`、`leaseSeconds: 120` 和 `retentionSeconds: 604800`。参见[部署](/zh/docs/deployment/#问题关闭任务恢复)。

### 重复提醒

当 `level: "critical"` 时，结合 `retry`（至少 60 秒）和 `expire`（默认 3600 秒，最多 10800 秒，且受 `ttl` 约束），每分钟运行的 Cron 会使用同一通知 `id` 重新推送。此类投递记为 `realert`，但对错过首次推送的设备记为 `sent`。打开或点击、回答、标为已读、隐藏、删除、替换通知，或到达问题截止时间，都会停止重复提醒。重复提醒计入发送者的[发送限额](#速率限制)，对静音分组仍保持静音。消息始终归档。

### 投递行为

- **负载上限**：Web Push 上限约为 4 KB，因此 JSON 限制为 3000 字节。必要时先移除 `copy`，再按 Unicode 码点依次截断 `body`、`subtitle`、`title`。归档中保留全文。超限的加密负载在归档或加入调度队列前返回 `413`。
- **重试与清理**：5xx 或网络错误重试一次。`429` 在 `Retry-After ≤ 2s` 时重试一次。`404` 或 `410` 会删除设备，`403` 会记录 `VAPID rejected`。定时推送状态有 `pending`、`sending`（超过 10 分钟未完成转为 `failed`）、`sent`、`failed`、`canceled`。
- **保留期限**：每小时运行的 Cron 会清理超过 `RETENTION_DAYS` 的已完成定时推送以及不属于收件箱或失去关联的日志（默认 30 天，`0` 表示全部保留）。

### 设备分组

新设备加入 `default`（ID 为 1）。`/api/subscribe` 会忽略客户端发送的 `group` 和 `tags`。`toGroup` 按名称指定分组。`GET/POST /api/groups`、`PATCH/DELETE /api/groups/:id` 管理分组，其中 `default` 可重命名但无法删除。`PATCH /api/devices/:id` 设置 `groups: [...]`，也支持旧版的 `group`。响应包含排序后的 `groups` 和 `group: groups[0] ?? ""`。

### 设备注册

账号模式下，更新已有注册需要设备凭据或安装 Cookie，以及原所有者的登录会话。启用推送需要有效的所有者会话。未激活时，客户端根据 `GET /api/me` 的 `needsActivation` 调用认领接口。切换账号时，确认后撤销原有效注册，取消浏览器订阅，再使用新订阅和 `expectedAccountId` 注册。旧凭据随撤销失效。审批通知只提示打开应用，查看和回答需要原收件账号和设备身份。

`POST /api/subscribe` 接收 `{endpoint, keys:{p256dh,auth}, userId?, name?, platform?, deviceSecret?, expectedAccountId?}`，通过 `endpoint`、`deviceSecret` 或 `bb.install` Cookie 匹配设备，`deviceKey` 和 `userId` 不参与匹配。新设备满足任一条件即可自动获批：用户已登录应用、实例首台设备、已设置 `OPEN_REGISTRATION=true`，或提供了有效的 `admin` 凭据。其他新设备进入 `pending` 状态。无效凭据计入 `AUTH_LIMITER`。返回 `{success, id, deviceKey, group, userId, approval, pending, deviceSecret?}`。

## 用户账号

仅在 `AUTH_MODE=accounts` 时启用，参见[部署](/zh/docs/deployment/#用户账号workers-paid)。关闭时，除 `GET /api/account/mode` 外均返回 `404`。这些接口受 `ACCOUNT_LIMITER`、`AUTH_LIMITER` 和同源 CSRF 检查保护。

- **Better Auth（`/api/auth/*`）**：`sign-in/email`、`get-session`、`sign-out`、`change-password`、`list-sessions`、`revoke-session(s)`、`revoke-other-sessions`。
- **账号**：`GET /api/account/mode`、`POST /api/account/bootstrap`（`masterKey`、`email`、`name`、`password`）、`POST /api/account/admin-session`、`POST /api/account/invite/{lookup,redeem}`、`POST /api/account/password-reset{/request,/lookup,}`（密码须为 10–256 字符，令牌通过 URL 片段传递，重置操作具有原子性）。
- **自助管理设备和令牌**：`GET /api/account/devices`、`POST /api/account/devices/claim`（需要 `Authorization: Device <secret>` 和 `expectedAccountId`、`expectedDeviceId`、`expectedClaimVersion`，撤销旧注册时传 `releaseForReplacement: true`，不匹配时返回 `409`）、`PATCH/DELETE /api/account/devices/:id`、`GET/POST/DELETE /api/account/tokens`（个人 `send` 令牌只允许向所有者的设备发送消息）、`GET/POST/DELETE /api/account/passkeys*`。
- **管理员**：`GET/PATCH/DELETE /api/admin/users*`、`POST/DELETE /api/admin/invites*`、`POST /api/admin/users/:id/reset`。`GET /api/devices` 额外返回 `owner`，不支持修改所有者。

## MCP

通过 `POST /mcp` 使用 Streamable HTTP，并携带 Bearer 令牌（`Authorization: Bearer <token>`）。

- `send` 权限：`send_notification`、`schedule_notification`、`ask_human`（默认选项为 `Deny` 和 `Approve`，`wait_seconds` 默认 120、最大 300，`deadline_seconds` 默认 3600，另支持 `allow_text` 和 `require_passkey`）、`get_answer`。
- `read` 权限：`list_scheduled`、`list_devices`、`list_messages`、`search_messages`、`get_message`、`get_message_group`。

## 端到端加密

在接收设备的**设置 → 加密密钥**中保存共享密钥。下例使用 AES-128-CBC，需要 16 字节的 UTF-8 密钥。将相同的密钥文本设为 `BIUBIUBIU_KEY`，设备密钥设为 `DEVICE_KEY`，并替换域名。命令需要 OpenSSL 和 xxd。每条消息都生成新的 16 字节 IV，以 32 位十六进制字符串发送。只有密文使用 Base64 编码。

```bash
iv=$(openssl rand -hex 16)
ciphertext=$(printf '%s' '{"body":"secret"}' |
  openssl enc -aes-128-cbc -K "$(printf '%s' "${BIUBIUBIU_KEY:?}" | xxd -p -c 32)" -iv "$iv" -a -A)
curl --fail-with-body https://push.example.com/push \
  --data-urlencode "device_key=${DEVICE_KEY:?}" \
  --data-urlencode "ciphertext=$ciphertext" --data-urlencode "iv=$iv"
```

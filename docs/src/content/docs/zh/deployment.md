---
title: 部署
description: 在 Cloudflare 上部署、配置、升级和维护 biubiubiu。
---

## 部署到 Cloudflare

两种方式都使用你自己的 Cloudflare 账号，在 Workers 和 D1 上运行 biubiubiu。

- **标准安装** — [打开网页安装器](/deploy/?lang=zh)。无需 Git 账号或本地 Node.js。
- **自定义代码或参与贡献** — 使用 Git 和 Node.js 24.22+（24.x），[从 GitHub 派生仓库手动部署](#手动部署)。安装器处于私有状态或不可用时，也可使用此方式。

### 网页安装器

在 **Workers & Pages** 中启用 workers.dev。在[安装器](/deploy/?lang=zh)中输入账号 ID，选择**个人模式**（默认）或**多用户模式**（需要 Workers Paid），对该账号授权，并在确认前保存生成的 `MASTER_KEY`。打开已发布的 URL，访问 `/admin` 登录。

要更新通过安装器创建的实例，请先备份 D1，再选择 **升级已有实例**。升级会保留原登录模式、主密钥和数据库。参见[安装与恢复](/zh/docs/web-installer/)。

### 手动部署

在 GitHub 上[派生 biubiubiu 仓库](https://github.com/chada/biubiubiu/fork)，以保留与上游仓库的关联。派生操作本身不会部署应用。将以下命令中的 `YOUR-USERNAME` 替换为你的用户名，然后克隆派生仓库。若已有本地副本，可从 `npm ci` 开始。

```bash
git clone https://github.com/YOUR-USERNAME/biubiubiu.git
cd biubiubiu
npm ci
npx cf login
npx cf d1 create --name biubiubiu-db
```

创建已被 Git 忽略的 `cloudflare.local.json`，填写 Worker 名称和上一条命令返回的 D1 UUID。

```json
{
  "name": "my-push",
  "databaseId": "00000000-0000-4000-8000-000000000067"
}
```

生成新的 `MASTER_KEY`，并将其保存在密码管理器中。以 `MASTER_KEY=...` 的格式写入私有且已被 Git 忽略的 `.env.deploy` 文件。开发环境请使用不同的密钥。

```bash
npm run deploy -- --secrets-file .env.deploy
```

打开 cf 输出的 URL，访问 `/admin` 登录。部署脚本会构建 Worker、应用待执行的 D1 迁移，然后发布预构建产物。更新时可运行 `npm run deploy`，沿用现有机密变量。

### 配置

`cloudflare.config.ts` 定义应用的配置。`cloudflare.local.json` 可选设置包括 `domains`（自定义主机名数组）、`compatibilityDate`、`vars`（字符串值）和 `email`（启用邮件绑定）。更改设置后请重启开发服务器。

在 CI 中，可将 JSON 内容赋给 `BIUBIUBIU_SETTINGS`，同时提供 `CLOUDFLARE_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID`。

先运行 `npm run build`，再运行 `npx cf deploy --prebuilt --dry-run`，即可检查构建产物，且不会执行迁移或上传代码。网站使用独立的 `site/cloudflare.config.ts`。网站安装器设置 `BIUBIUBIU_GENERIC=1`，以排除私有配置。

### 版本与更新

在 **设置** 中查看当前运行的版本，或运行 `curl https://push.example.com/api/version`。

查阅[变更日志](https://github.com/chada/biubiubiu/blob/main/CHANGELOG.md)并选择一个[发布版本](https://github.com/chada/biubiubiu/releases)。升级前，在 Cloudflare D1 控制台中导出数据库，验证备份并妥善保管。备份可能包含消息、订阅和签名密钥。参见[隐私](/zh/docs/privacy/)。

检出选定版本，运行 `npm ci`，然后运行 `npm run deploy` 进行部署。

### 升级说明

- **`0021_registration_lifecycle.sql`** 请备份 D1，先应用迁移，再立即部署配套 Worker 和客户端。账号模式下，所有已有注册暂停推送，直到原所有者打开新版应用并登录。建议升级前验证邮件或管理员重置渠道。设备不能原地换主。删除账号会清除注册，管理员禁用记录保留但清除凭据。
- **`0020_delivery_security.sql`** 增加令牌过期、通知替换范围、投递额度、设备换主时的密钥轮换和审批审计。请先备份 D1，并将迁移与 Worker 一起升级。旧定时任务和重复提醒没有收件人身份快照，升级后不会投递，仍需要的任务请重新创建。设备收件箱只显示匹配当前身份的记录，换主、重置设备凭证或停用后重新启用都会改变身份。D1 中的 `approval_audit` 不记录答案正文，保留期由 `RETENTION_DAYS` 控制。使用自定义推送服务时，在 `PUSH_ALLOWED_HOSTS` 中用逗号分隔受信任的 HTTPS 主机名，不允许重定向。
- **`0019_perf_indexes_fts.sql`** 新增 `messages_fts`（FTS5 trigram 分词、触发器和历史数据回填）及部分索引 `idx_push_logs_inbox`。
- **`0018_question_closure_outbox.sql`** 新增 `question_closures`、`devices.notification_version` 和 `devices.notification_identity`、`push_logs` 快照列，以及问题关闭触发器。运行 `drizzle-kit generate` 时请保留这些触发器和 `0017` 的触发器。这次迁移不会回填历史上已关闭的问题。请先备份，再在同一次升级中应用迁移并部署相应版本的 Worker。
- **`0017`** 新增 `devices.claim_version` 及其触发器。认领或转移设备时，必须提供已确认的 `expectedAccountId`、`expectedDeviceId` 和 `expectedClaimVersion`，否则返回 `409`。
- **`0007`** 将 `groups` 改为由管理员管理的多对多分组关系。`default` 的 ID 始终为 1。回退需要备份。
- **`0006`** 新增 Better Auth 所需的表和 `invites` 表，由 Drizzle Kit 根据 `workers/db/schema.ts` 生成。
- **`0002`–`0005`** 新增设备密钥、收件箱、`api_tokens` 和 `settings`。

## 本地开发

需要 Node.js 24.22+（24.x）。

```bash
npm install
npm run setup        # 如果 .dev.vars 不存在，写入 MASTER_KEY 和 VAPID 密钥
npm run db:migrate:local
npm run dev          # http://localhost:5173
npm test             # Vitest（Workers 运行时、D1 和客户端）
```

## 机密变量

| 变量 | 是否必需 | 说明 |
| --- | --- | --- |
| `MASTER_KEY` | 是 | 用于管理员初始化、登录管理面板和创建令牌。轮换会使所有会话失效。 |
| `VAPID_PUBLIC_KEY` | 否 | Base64url 编码的未压缩 P-256 公钥。参见 [VAPID 密钥](#vapid-密钥)。 |
| `VAPID_PRIVATE_KEY` | 否 | Base64url 编码的原始 32 字节标量或 JWK JSON 字符串。 |
| `ADMIN_CONTACT` | 建议设置 | VAPID 请求中发送的联系地址，如 `mailto:you@example.com`。默认值为 `mailto:admin@example.com`。 |
| `OPEN_REGISTRATION` | 否 | 设置为 `true` 时自动批准所有新设备。 |
| `RETENTION_DAYS` | 否 | 非收件箱日志和已结束的定时任务记录的保留天数。默认值为 `30`，设为 `0` 时永久保留。 |
| `DEVICE_INACTIVE_DAYS` | 否 | 清理指定天数内没有活动的设备。默认值为 `30`，设为 `0` 时禁用清理。 |
| `CORS_ORIGINS` | 否 | 以逗号分隔的允许来源，用于公开的 send、vapid、version 和 questions 端点。默认值为 `*`。 |
| `AUTH_MODE` | 否 | 设为 `accounts` 时启用[用户账号](#用户账号workers-paid)（需要 Workers Paid）。未设置时使用主密钥模式。 |
| `PASSWORD_ITERATIONS` | 否 | 账号模式下生成新密码哈希时的 PBKDF2 迭代次数。默认值和上限均为 `100000`。 |
| `EMAIL_FROM` | 否 | 账号模式下邮件发送域名中的发件地址，需要 `EMAIL` 绑定。 |

运行 `npm run setup` 可在本地创建 `.dev.vars`。重复运行不会改动已有文件。为生产环境单独生成密钥，例如运行 `openssl rand -base64 32`，并将密钥保存在密码管理器中。

### VAPID 密钥

开发环境和生产环境应使用不同的密钥。`test/fixtures.ts` 中的密钥是公开的测试数据，切勿用于真实订阅。

如果未设置 `VAPID_PUBLIC_KEY` 和 `VAPID_PRIVATE_KEY`，Worker 会在首次使用时生成一对 P-256 密钥，并将其保存到 D1 的 `settings` 中。同时设置两个机密变量会覆盖 D1 中的配置，例如可使用 `npx web-push generate-vapid-keys` 生成密钥。更换正在使用的 VAPID 密钥后，所有设备都需要重新订阅。

## API 令牌

使用 `MASTER_KEY` 登录 `/admin`，然后在 **API 令牌** 页面创建具有指定权限（`send`、`read`、`admin`）的令牌。参见 [API 参考](/zh/docs/api/)。

## 速率限制

`cloudflare.config.ts` 配置了四个 [Workers 速率限制](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)绑定，使用的 `namespace` 为 `4101`–`4104`。如果与账号内的现有配置冲突，请调整这些编号。

| 绑定 | 限额 | 限流键 | 适用范围 |
| --- | --- | --- | --- |
| `AUTH_LIMITER` | 10 次 / 60 秒 | `CF-Connecting-IP` | 凭据验证失败 |
| `SEND_LIMITER` | 60 次 / 60 秒（`RATE_LIMIT_PER_MINUTE`） | 凭据的 SHA-256 哈希或 Bark 设备密钥 | 发送请求，`workers/auth.ts` 中的常量必须与配置一致 |
| `ACCOUNT_LIMITER` | 10 次 / 60 秒 | 客户端 IP + 邮箱的 SHA-256 哈希 | 账号模式下的登录、密码修改、初始化、邀请和密码重置 |
| `RECOVERY_LIMITER` | 3 次 / 60 秒 | 邮箱的 SHA-256 哈希 | 账号模式下的密码重置请求 |

## 收到回答时唤醒等待请求

`cloudflare.config.ts` 绑定了以 SQLite 为后端的 `QuestionWaiter` Durable Object（`QUESTION_WAITER`，免费套餐可用）。收到回答后会立即唤醒 `ask_human`、`get_answer` 和 `GET /api/questions/:id?wait=` 的等待请求，并以 30 秒后再次读取作为保障。缺少该绑定时，每 1.5 秒轮询一次 D1。

## 设备审批

新设备默认为 **待审批**，需要在 **设备** 页面批准。以下情况会自动批准。

- 在多用户模式下，用户登录应用后注册新设备。
- 订阅时提供了有效的管理员凭据。
- 设备是服务器上的第一台设备。
- 已设置 `OPEN_REGISTRATION=true`。

## 用户账号（Workers Paid）

设置 `AUTH_MODE=accounts` 后，多个用户可以共用同一服务器。账号模式支持邀请、邮箱和密码登录、每位用户自己的设备与收件箱，以及个人 `send` 令牌。发送推送始终无需登录。

新建实例时，可在[网页安装器](/zh/docs/web-installer/)中选择**多用户模式**，直接从第 3 步开始。手动部署请从第 1 步开始。

1. 确认 `cloudflare.config.ts` 中包含 `ACCOUNT_LIMITER` 和 `RECOVERY_LIMITER`。
2. 在 `cloudflare.local.json` 或 Worker 控制台的变量设置中加入 `"vars": { "AUTH_MODE": "accounts" }` 对应的配置。只选择一处配置，然后运行 `npm run deploy`。
3. 打开 `/admin`，输入一次 `MASTER_KEY`，并创建首位管理员。现有设备都会分配给该管理员。
4. 在 **用户** 页面邀请成员。邀请链接有效期为 48 小时，并附有 `XXXX-XXXX` 格式的邀请码。在 iOS 上，请在主屏幕 PWA 内打开 `/join` 并输入邀请码。

### 密码哈希与付费套餐

进行 100,000 次 PBKDF2-SHA256 迭代，每次登录约消耗 20 毫秒 CPU 时间，整个登录流程约消耗 25 毫秒，超过 Workers Free 的 10 毫秒 CPU 上限。因此，**账号模式需要 Workers Paid**。主密钥模式兼容免费套餐。`PASSWORD_ITERATIONS` 只影响新生成的哈希，现有哈希各自记录了迭代次数。

### 会话与主密钥

应用会话有效期为 90 天，采用滑动续期。管理面板会话有效期为 12 小时，与应用会话相互独立。`MASTER_KEY` 仍可用于 Bearer 身份验证和恢复登录（**改用 MASTER_KEY**）。轮换 `MASTER_KEY` 会使所有账号退出登录。

### 重置密码

选择 **忘记密码？** 后，系统会向已登录的设备推送有效期为 30 分钟的重置提示，打开应用后验证账号及设备凭据。若配置了邮件，也会通过邮件发送重置链接。管理员可以在 **用户 → 重置密码** 中生成有效期为 24 小时的重置链接或代码。重置密码会撤销该账号的所有会话。

### 邮件（可选）

未配置邮件时，仍可通过链接或代码完成邀请和密码重置。要启用 [Cloudflare Email Service](https://developers.cloudflare.com/email-service/)（需要 Workers Paid），请完成以下步骤。

1. 在 Cloudflare Email Service 中为你的域名启用邮件发送并验证 DNS。
2. 在 `cloudflare.local.json` 中设置 `"email": true`，并在 `vars` 下添加 `"EMAIL_FROM": "push@example.com"`。
3. 运行 `npm run deploy`，然后确认 `GET /api/account/mode` 返回 `"emailEnabled": true`。

将 `AUTH_MODE` 设为 `master` 或取消设置，即可禁用账号模式并保留数据。

## Cron 触发器

| 调度表达式 | 任务 |
| --- | --- |
| `* * * * *` | 发送到期的定时推送和重复提醒，将未回答的超时问题标记为过期，并处理或重试 `question_closures`。 |
| `17 * * * *` | 每小时清理过期的消息、日志、定时推送和验证挑战，以及非活跃设备与过期的账号和邀请。 |

### 已安装的应用停止接收推送时

重新打开应用前，记录操作系统、浏览器、上次成功收到通知的时间、设备审批状态、最后活动时间及投递状态码。打开应用可能会刷新活动时间，并修复已轮换的订阅。报告中请勿包含推送载荷、订阅 URL、密钥和凭据。

- **设备已消失。** 推送服务返回 404 或 410 时，系统会删除与失败请求相匹配的订阅版本。旧版本订阅的延迟失败不会删除替换后的订阅。默认情况下，每小时的清理任务也会删除 30 天没有活动的设备（由 `DEVICE_INACTIVE_DAYS` 控制）。判断设备是否被清理任务删除前，请核对配置的天数和相关时间戳。设备被删除后需要重新注册，也可能需要重新审批。
- **最后活动时间。** 设备注册和通过身份验证的设备请求均计为活动。收到推送时，Service Worker 会尝试发送心跳，每小时最多一次。这需要联网并能从 IndexedDB 读取设备凭据。Service Worker 不会定时唤醒来发送心跳。清理任务使用最后活动时间，旧记录缺少该时间时，依次使用更新时间和创建时间。
- **设备仍然存在。** 检查设备是否待审批或已禁用、推送的目标设置，以及分组是否已静音。推送服务返回 2xx 仅表示已受理。请检查操作系统的通知设置和专注模式。如果返回 403，请检查 VAPID 配置。如果返回 429 或 5xx，可能遇到限流或服务故障。
- **恢复。** 联网后打开已安装的应用。应用启动或返回前台时，会对照服务器检查当前浏览器订阅，并修复发生变化的地址或密钥。这能补救遗漏的[订阅变更事件](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/pushsubscriptionchange_event)或失败的后台同步。如果浏览器丢失了订阅但仍有通知权限，应用会尝试用已保存的凭据为同一台活跃设备恢复订阅。服务器必须确认设备并提供订阅哈希。发生并发更新时，只有当前设备、审批状态和订阅都匹配才算恢复成功。应用处于前台且在线时，临时故障最多会重试三次，分别等待 5、30 和 120 秒。应用返回前台或恢复联网时，会继续执行已到期的重试。应用关闭期间无法自动恢复。如果自动恢复失败，请使用 **启用通知**。如果通知权限已被阻止，请先在设置中恢复权限。在 [iOS 和 iPadOS 16.4+](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) 上，请打开主屏幕中的应用，并轻点按钮请求权限。

故障发生后，可以在 **设置 → 最近一次推送诊断** 中查看本地记录的最新结果和时间。缺少订阅表示浏览器端没有订阅。凭据被拒绝表示设备 API 返回了 401。订阅失败有时需要用户手动触发操作，同步失败则表示应用无法与服务器同步订阅。自动恢复成功只能确认订阅已恢复有效状态，无法确定之前丢失订阅的原因。

### 问题关闭任务恢复

问题关闭任务使用 D1 租约，具体参数由 `question-outbox.ts` 中的常量定义。

- **执行限制。** 每次运行最多处理 50 个任务，同时最多发出 6 个请求，单个请求在 20 秒后中止。每个任务最多可被领取 8 次，有效期最长为 24 小时（`maxAgeSeconds: 86400`），租约为 120 秒。重试等待时间为 `30s * 2^(attempt-1)`，上限为 1 小时，并遵循 `Retry-After`。终态记录保留 7 天，每次运行最多清理 200 条。
- **监控。** 查看 `GET /api/admin/stats` 返回的 `questionClosures`。`transport`、`provider_5xx` 和 `rate_limited` 会自动重试。`configuration` 表示 VAPID 配置存在问题。`provider_4xx`、`subscription_gone`、`ineligible`、`no_recipients`、`attempts_exhausted`、`age_exhausted` 和 `retry_after_expiry` 都是终态，请勿盲目重放，需要时发送新问题。
- 结构化日志会输出非零的 `question_closures` 计数或 `question_closure_processor` 事件，其中不包含机密信息、端点或推送载荷。

---
title: API リファレンス
description: biubiubiu の HTTP API の認証情報、権限、リクエストパラメーター、レスポンスを説明します。
---
[HTTP で質問を送る](/ja/docs/questions/)か、[Webhook を通知に変換する](/ja/docs/integrations/custom/)ところから始められます。

例では `https://push.example.com` を使用しています。ご自身のドメインに置き換えてください。

## 認証

| 認証情報 | 取得元 | 用途 |
| --- | --- | --- |
| **API トークン** | 管理画面の **API トークン**、または `POST /api/admin/tokens` | スクリプト、CI、MCP クライアント。操作はスコープで制限 |
| **マスターキー** | Worker の `MASTER_KEY` シークレット | 初回の管理者ログインとトークンの作成。すべての `admin` 権限を持つ |
| **管理者セッション** | `bb_admin` Cookie（`POST /api/admin/session`） | ブラウザーの管理画面専用 |
| **デバイスキー** | 購読時に発行 | 対象のデバイス 1 台への送信専用。URL のパスまたは `/push` の `device_key` に指定 |
| **デバイスシークレット** | 購読時に 1 回だけ発行し、ハッシュを保存 | エンドポイントの再登録（`POST /api/subscribe`）とデバイスの受信箱（`/api/me/*`、`Authorization: Device <secret>`） |
| **アカウントセッション** | マルチユーザーモードの `bb.session_token` Cookie | アプリで 90 日、管理画面で 12 時間。[ユーザーアカウント](#ユーザーアカウント)を参照 |
| **個人用トークン** | マルチユーザーモードの **設定 → アカウント → 送信トークン** | `send` 専用で、対象は本人のデバイスに限定 |

API トークンや `MASTER_KEY` は、`Authorization: Bearer <token>` または `X-API-Key: <token>` として渡します。デバイスキーでデバイスの再登録や乗っ取りはできません。

### API トークンとスコープ

形式は `bb_` に続く 43 文字の base64url 文字列です。保存されるのは SHA-256 ハッシュのみで、トークンの平文が表示されるのは作成時の 1 回だけです。`last_used_at` の更新は 1 分に最大 1 回です。

| スコープ | 許可される操作 |
| --- | --- |
| `send` | `POST /api/send`、`POST /api/schedule`、`GET /api/questions/:id`、Bark の `POST /push`（`device_keys`）、MCP の `send_notification`、`schedule_notification`、`ask_human`、`get_answer` |
| `read` | メッセージ、デバイス、ログ、予約送信、統計情報の `GET` と、MCP の `list_devices`、`list_messages`、`list_scheduled`、`search_messages`、`get_message`、`get_message_group` |
| `admin` | 上記に加え、デバイス、グループ、メッセージ、ミュートルール、予約送信の変更、デバイスの即時承認、トークン管理 |

認証情報がないか無効な場合は `401`、必要なスコープがない場合は `403` を返します。

```bash
curl -X POST https://push.example.com/api/admin/tokens \
  -H "Authorization: Bearer <MASTER_KEY>" -H "Content-Type: application/json" \
  -d '{"name":"ci","scopes":["send"]}'
```

| エンドポイント（`admin`） | 説明 |
| --- | --- |
| `GET /api/admin/tokens` | トークンを一覧表示（`id`、`name`、`scopes`、`createdAt`、`lastUsedAt`、`revokedAt`） |
| `POST /api/admin/tokens` | `{"name", "scopes": ["send"\|"read"\|"admin"]}` を受け取り、このときだけ平文の `token` を返す |
| `DELETE /api/admin/tokens/:id` | トークンを即時に取り消す |

### 管理者セッション

`MASTER_KEY` と引き換えに、ステートレスで 12 時間有効な HMAC Cookie（`bb_admin`）を発行します。属性は `HttpOnly; Secure; SameSite=Strict` です。`MASTER_KEY` を変更するとすべてのセッションが無効になります。`/api/*` に対する `admin` 権限を付与しますが、`/api/me/*`、Bark、MCP は対象外です。Cookie を使用して安全でない HTTP メソッドでリクエストする場合は、一致する `Origin` または `Sec-Fetch-Site: same-origin` が必要です。条件を満たさない場合は `403` を返します。Bearer 認証にはこの制約は適用されません。

| エンドポイント | 説明 |
| --- | --- |
| `POST /api/admin/session` | `{"masterKey"}` を受け取り `bb_admin` を設定 |
| `GET /api/admin/session` | `{"authenticated": true \| false}` を返す |
| `DELETE /api/admin/session` | サインアウト |

## レート制限

Workers Rate Limiting を使用し、エッジロケーションごとに結果整合性が適用されます。[デプロイ](/ja/docs/deployment/#レート制限)を参照してください。

- **送信**（`429`）は 1 分に 60 リクエスト（`RATE_LIMIT_PER_MINUTE`）です。`/api/send`、`/api/schedule`、`device_keys` を指定した `/push`、MCP の送信ツール、[再通知](#再通知)は認証情報のハッシュ単位、Bark のデバイスルートはデバイスキー単位でカウントします。
- **認証の失敗**（`429`）はクライアント IP（`CF-Connecting-IP`）単位で 1 分に 10 リクエストです。無効なマスターキー、トークン、Cookie、デバイスシークレット、未知の Bark デバイスキー、`/api/subscribe` での無効な認証情報を合計します。

## CORS

CORS ヘッダーを返すのは、`POST /api/send`、`POST /api/schedule`、`GET /api/vapid-key`、`GET /api/version`、`GET /api/questions/*` のみです。認証情報の送信なしで `*` を許可するか、`CORS_ORIGINS` の許可リストを使用します。管理者、デバイス、セッション、トークン、Bark のルートは CORS ヘッダーを返しません。

## Bark 互換エンドポイント

[Bark](https://github.com/Finb/Bark) クライアントで、ご自身のドメインとデバイスキーを使用できます。

```bash
curl "https://push.example.com/<deviceKey>/Title/Body?group=vip&url=https://example.com"
curl -X POST "https://push.example.com/<deviceKey>" -H "Content-Type: application/json" -d '{"title":"Title","body":"Body"}'
curl -X POST "https://push.example.com/push" -H "Content-Type: application/json" -d '{"device_key":"<deviceKey>","title":"Title","body":"Body"}'
```

- パスは `/:key/:body`、`/:key/:title/:body`、`/:key/:title/:subtitle/:body`、`POST /push`（`device_key`、または適切なスコープの Bearer トークン付きで `device_keys`）です。
- パラメーターは `title`、`subtitle`、`body`、`markdown`、`url`、`group`、`icon`、`image`、`badge`、`level`（`active` / `timeSensitive` / `passive` / `critical`）、`copy`、`action`、`sound`\*、`call`\*、`volume`\*、`ciphertext`、`iv`、`isArchive`（`1` / `true` / `0` / `false`、デフォルトではアーカイブ）、`ttl`、`id`、`delete`、`retry`、`expire`（[再通知](#再通知)）、`device_key`、`device_keys` です。
- レスポンスは `{"code":200,"message":"success","timestamp":…,"data":{…}}` です。タイトル、サブタイトル、本文がすべて空の場合は `Empty Message` になります。
- \* Web Push の制約により、`sound`、`call`、`volume` を指定しても反映されません。[プラットフォーム別の注意事項](/ja/docs/platforms/)を参照してください。

## Webhook テンプレート

`POST /:deviceKey`（URL にデバイスキーを含む）か、`POST /api/send`（`send` トークンと、クエリの `toGroup`、`userId`、`deviceKeys=a,b` のいずれかを使用）に `?template=<name>` を追加します。

| テンプレート | 入力 | 説明 |
| --- | --- | --- |
| `github` | `X-GitHub-Event`（`push`、`create`、`delete`、`pull_request`、`issues`、`issue_comment`、`release`、`workflow_run`、`workflow_job`、`star`、`ping`、その他は要約） | JSON またはフォームの `payload` を受け取ります。同じ PR、Issue、リリース、実行、ジョブは同じ `id` で上書きされます。失敗は `timeSensitive`、ラベル変更、編集、進行中、成功したジョブは `passive`。グループは `github` |
| `alertmanager` | Alertmanager の Webhook | `[FIRING:N] alertname` とアラートの要約。発報は `timeSensitive`、解決時は同じ `id` の発報通知を置換。グループは `alerts` |
| `grafana` | Grafana の Webhook | `alertmanager` と同様で、Grafana のタイトルとパネルまたはダッシュボードへのリンクを使用 |
| `slack` | Slack の `text`、`attachments`、Block Kit の `blocks` | 最初のヘッダーまたは添付のタイトルを通知のタイトルに使用し、mrkdwn を Markdown に変換。赤色または `danger` は `timeSensitive`。グループは `slack` |
| `discord` | Discord の `content` と `embeds`（JSON または multipart の `payload_json`） | 最初の埋め込みのタイトルを通知のタイトルに使用。赤色は `timeSensitive`。グループは `discord` |
| `custom` | 任意の JSON オブジェクト | クエリのプレースホルダーを使用し、指定がない場合は整形した JSON を本文に使用。グループは `webhook` |

クエリのメッセージパラメーター（`title`、`body`、`group`、`level`、`url`、`id` など）はテンプレートの出力より優先され、`{{dot.path}}` のプレースホルダーが展開されます（例 `?template=custom&title={{name}}&body={{text}}`）。Webhook リクエストの本文にあるフィールドからメッセージパラメーターが直接設定されることはありません。

## ntfy 形式の送信

[ntfy](https://ntfy.sh) 連携（`*arr`、Watchtower、Uptime Kuma、Home Assistant、Apprise）では、ご自身の URL を指定し、トピックにデバイスキーを設定します。送信のみが対象です。

```bash
curl -H "Title: Backup" -H "Priority: high" -H "Tags: warning" -d "nightly backup failed" "https://push.example.com/<deviceKey>"
curl -X POST https://push.example.com/ -H "Content-Type: application/json" -d '{"topic":"<deviceKey>","title":"Backup","message":"failed","priority":4,"tags":["warning"]}'
```

- リクエスト本文または `Message` は `body` になります。空の場合は `"triggered"` です。`Title` / `X-Title` は RFC 2047 に従ってデコードのうえ `title` になります。
- `Priority` の 1–2 または `min`–`low` は `passive`、3 は `active`、4 は `timeSensitive`、5 または `urgent` は `critical` になります。
- `Tags` の絵文字はタイトルの先頭に追加されます。`Click` / `view` アクションは `url`、`Icon` / `Attach` はそれぞれ `icon` / `image` になります。
- `Markdown: yes` または `text/markdown` で Markdown を有効にします。Bark のクエリパラメーター（`group`、`level`、`id`、`ttl`、`retry`、`expire`）も使用できます。

## JSON API

必要なスコープは表を参照してください。以下の例では送信先を省略しているため、インスタンスのトークンで実行すると、有効なすべてのデバイスに送信します。1 台だけでテストするには JSON に `"deviceKeys":["<deviceKey>"]` を追加します。

```bash
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"https://example.com/releases/v2.3.1"}'
```

| エンドポイント | スコープ | 説明 |
| --- | --- | --- |
| `POST /api/send` · `POST /api/schedule` | `send` | 即時配信または予約送信。詳細は[送信先とタイミング](#送信先とタイミング)を参照。`title`、`subtitle`、`body`、`markdown`、`ciphertext` のいずれか、または `delete:true, id` が必要。[イベントメタデータ](/ja/docs/events/)も指定可能 |
| `GET /api/questions/:id`（`?wait=0..60`） | `send` | 質問の状態を読み取るかロングポーリングする（`choices`、`answer`、`answeredAt`、`answeredBy`、`deadlineAt`、`expired`、`verified`）。質問者か `admin` トークンのみ取得可能。それ以外は `404` |
| `GET /api/scheduled`（`?status=&limit=&cursor=`）· `DELETE /api/scheduled/:id` | `read` · `admin` | 予約送信を新しい順に一覧表示、または `pending` のタスクをキャンセル |
| `GET /api/devices` | `read` | デバイスを一覧表示（`groups`、`group`、`approval: active\|pending\|disabled`、従来の `pending` / `disabled`） |
| `PATCH /api/devices/:id` · `DELETE /api/devices/:id` · `POST /api/devices/:id/rotate-key` | `admin` | デバイスを更新（`name`、`groups`、`mutedGroups`、`disabled`、`ownerId`）、削除、または `deviceKey` を再発行 |
| `POST /api/devices/bulk` | `admin` | 最大 500 件の `ids` に `approve`、`disable`、`delete`、`addToGroup` と `group`、または `setOwner` と `ownerId` を適用し、`{changed, missing}` を返す |
| `GET/POST /api/groups` · `PATCH/DELETE /api/groups/:id` | `admin` | デバイスグループを管理（`{id, name, isDefault, deviceCount, createdAt}`） |
| `GET /api/messages` · `GET /api/messages/:id` | `read` | アーカイブ済みメッセージの一覧と詳細（`?group=&q=&since=&until=&limit=&cursor=` と[イベントのフィルター](/ja/docs/events/)） |
| `POST /api/messages/:id/read` · `POST /api/messages/read-all` · `DELETE /api/messages/:id` | `admin` | 既読にする、または削除 |
| `GET/POST /api/silences` · `DELETE /api/silences/:id` | `admin` | インスタンス全体のイベントミュートルールを管理 |
| `GET /api/logs`（`?status=&device=&since=&until=&limit=&cursor=`） | `read` | 配信履歴（`limit` は最大 500、デフォルトは 100） |
| `GET /api/admin/stats` | `read` | デバイス数、直近 24 時間の配信統計、`questionClosures` の集計 |
| `GET /api/vapid-key` · `POST /api/subscribe` · `GET /api/version` | 公開 | VAPID キー、デバイス登録、`{version, commit}` |

### 送信先とタイミング

- 指定された送信先のうち、空でない `deviceKeys` 配列、デバイスグループ名の `toGroup`、`userId` の順で、最初に該当するものを使用します。`userId` はデバイス登録用のラベルで、アカウントの `ownerId` とは別です。複数の指定で絞り込みは行われません。`group` はメッセージの分類にのみ使います。
- 通常通知は宛先を省略すると一斉送信されます。空の宛先は無効です。質問には個人用トークンまたは単一のデバイスキーを使用してください。グループや複数のキーには `allowMultiple: true`（MCP では `allow_multiple: true`）が必要です。最初の有効な回答が採用されます。
- `scheduledAt` には、タイムゾーン付きの ISO 8601 タイムスタンプ、Unix 時間の秒、またはミリ秒を指定します。`/api/send` は現在から 1 秒より後の時刻だけを予約します。無効な時刻を指定すると即時に送信される場合があります。時刻指定を必須にするには `/api/schedule` を使用します。過去の時刻は次回の Cron チェックで処理されます。
- 即時送信のレスポンスは、一致したデバイス数を `total`、プッシュサービスが受理した件数を `sent`、失敗件数を `failed`、スキップ件数を `skipped` に格納します。予約した場合は `scheduled: true` とタスクの `id` を返します。`id` は保留中のタスクのキャンセルに使えます。

### デバイス API

`Authorization: Device <deviceSecret>` で認証します。API トークン、マスターキー、管理者セッションは利用できません。認証済みのデバイスリクエストにより `lastSeenAt` が 1 時間に最大 1 回更新されます。`DEVICE_INACTIVE_DAYS` 日間使用されていないデバイスは削除されます（デフォルトは 30 日、`0` で無効）。

| エンドポイント | 説明 |
| --- | --- |
| `GET /api/me` · `PATCH /api/me` | 自分のデバイスのメタデータを読み取りまたは変更。`PATCH` で変更できるのは `name` と `mutedGroups` のみ |
| `PUT /api/me/subscription` | `{ previousHash, endpoint, keys: { p256dh, auth } }` でこのデバイスの購読を修復します。`previousHash` には `GET /api/me` のトップレベルの `subscriptionHash`（UTF-8 の `JSON.stringify([endpoint, p256dh, auth])` の SHA-256 を 16 進数で表現）を使用します。自動復旧では `recovery: true` を加え、承認状態が `active` の場合に限定します。成功は 204、スナップショットが古い、エンドポイントが競合する、または復旧対象が `active` でない場合は 409。再試行前に現在の状態を確認します |
| `POST /api/me/seen` | ハートビート（`204` を返し、Service Worker が 1 時間に最大 1 回呼び出す） |
| `GET /api/me/messages`（`?group=&limit=&cursor=&open=&facets=`）· `GET /api/me/summary` | デバイスで表示できる受信箱、またはサマリーのみを取得します。`open=1` は未回答の質問に絞り、`facets=0` は `groups` と `unread` を省略します |
| `GET /api/me/messages/:id` · `POST .../read` · `POST .../unread` · `POST /api/me/messages/read-all` · `DELETE /api/me/messages/:id` | メッセージの詳細取得、デバイスごとの既読状態の変更、そのデバイスでの非表示 |
| `POST /api/me/messages/:id/answer` · `POST .../answer/challenge` | 質問に回答（`{choice}` または `{text}` に、必要に応じて WebAuthn の `assertion` を追加）。最初の回答のみ受理（重複は `409`、期限切れは `410`） |

承認待ちや無効化されたデバイスの受信箱は空です。`approval`（`active`、`pending`、`disabled`）で状態を区別できます。

マルチユーザーモードの `/api/me/summary`、`/api/me/messages` とそのサブパスには、デバイス所有者のアプリセッションも必要です。`401 sign_in_required` が返った場合はサインインし、`403 claim_required` が返った場合はデバイスの所有者を確認してください。`GET /api/me` はデバイスシークレットだけで使用できます。

### 質問

送信時に `choices`（2–4 個のラベルを配列またはカンマ区切りで指定）、`"allowText": true`（自由記述は最大 1,000 文字）、またはその両方を指定します。`answerWithin` は 60–604800 秒で、デフォルトは 24 時間です。回答が送られるか期限が来ると、D1 に `closed_at` が設定され、回答したデバイスを除く条件を満たした受信者向けに、永続化された `question_closures` タスクがキューに登録されます。タスクは `q-<messageId>` タグと 120 文字のプレビューを付けて `question-closed` を `passive` で通知します。受信箱の項目、未読数、送信ログは追加しません。対象になるには、同じ ID の下で、受信箱に表示可能な `sent` レコードと、現在の購読に対応する `sent` または `realert` の配信記録の両方が必要です。

#### 高リスクの回答（パスキー）

`requirePasskey` に `true` またはパスキーで保護する選択肢のリストを設定します。該当する回答では、`POST /api/me/messages/:id/answer/challenge` でチャレンジを取得し、WebAuthn のアサーションを作成して、`POST /api/me/messages/:id/answer` に送ります。パスキーによる検証がない場合は `403 passkey_required` を返します。送信対象のデバイスの所有者にパスキーを登録した人が一人もいなければ、`409 passkey_not_enrolled` になります。`GET /api/questions/:id` は `verified: true` を返します。

管理画面は `GET /api/admin/passkeys` でパスキーを一覧表示し、`DELETE /api/admin/passkeys/:id` で個別に削除します。登録は `POST /api/admin/passkeys/register/options` に続いて `POST /api/admin/passkeys/register` を呼び出します。API トークンでは登録できません。マルチユーザーモードでは管理者アカウントでサインインします。

### 締め切り処理の診断

`GET /api/admin/stats` の `questionClosures` には、保存中のレコード数が `states`（`pending`、`leased`、`retry`、`delivered`、`permanent_failed`、`canceled`）と `reasons`（`accepted`、`transport`、`provider_5xx`、`rate_limited`、`provider_4xx`、`subscription_gone`、`configuration`、`ineligible`、`no_recipients`、`attempts_exhausted`、`age_exhausted`、`retry_after_expiry`）別に含まれます。`due`、`oldestDueAgeSeconds`、`maxAttempts: 8`、`maxAgeSeconds: 86400`、`leaseSeconds: 120`、`retentionSeconds: 604800` も含まれます。[デプロイ](/ja/docs/deployment/#質問締め切り処理の復旧)を参照してください。

### 再通知

`level: "critical"` で `retry`（60 秒以上）と `expire`（デフォルト 3600 秒、最大 10800 秒、かつ `ttl` 以下）を指定すると、1 分ごとの Cron が同じ通知 `id` で再送します。配信履歴では `realert` になり、初回のプッシュが届かなかったデバイスでは `sent` になります。通知を開くかタップする、回答する、既読にする、非表示にする、削除する、置き換える、または質問が期限に達するまで、再通知を続けます。再通知は送信者の[送信上限](#レート制限)に含まれ、ミュート済みのグループは引き続き通知されません。メッセージは必ずアーカイブされます。

### 配信時の動作

- **ペイロードの上限**。Web Push の上限が約 4 KB なので、JSON を 3000 バイトに制限します。必要に応じて `copy` を除き、`body`、`subtitle`、`title` の順に Unicode コードポイント単位で切り詰めます。全文はアーカイブに残ります。暗号化済みペイロードが上限を超える場合は、アーカイブや予約の前に `413` を返します。
- **再試行とクリーンアップ**。5xx またはネットワークエラーは 1 回、429 は `Retry-After ≤ 2s` の場合に 1 回だけ再試行します。404 または 410 でデバイスを削除し、403 は `VAPID rejected` と記録します。予約送信の状態は `pending`、`sending`（10 分を超えると `failed`）、`sent`、`failed`、`canceled` です。
- **保持期間**。1 時間ごとの Cron は、`RETENTION_DAYS` より古い処理済みの予約送信と、受信箱に紐付かないか関連先が失われたログを削除します（デフォルト 30 日、`0` で無期限）。

### デバイスグループ

新規デバイスは `default`（ID は 1）に所属します。`/api/subscribe` にクライアントが送る `group` / `tags` は無視されます。`toGroup` はグループ名で対象を指定します。`GET/POST /api/groups` と `PATCH/DELETE /api/groups/:id` でグループを管理します。`default` は名前を変更できますが、削除はできません。`PATCH /api/devices/:id` で `groups: [...]` または従来の `group` を設定します。レスポンスには並べ替え済みの `groups` と `group: groups[0] ?? ""` が含まれます。

### デバイス登録

`POST /api/subscribe` は `{endpoint, keys:{p256dh,auth}, userId?, name?, platform?, deviceSecret?}` を受け付け、`endpoint`、`deviceSecret`、`bb.install` Cookie のいずれかで既存デバイスを照合します。`deviceKey` と `userId` は照合には使われません。アプリでログイン済み、最初のデバイス、`OPEN_REGISTRATION=true`、有効な `admin` 認証情報のいずれかに該当すると、新規デバイスを即時承認します。それ以外は `pending` になり、無効な認証情報は `AUTH_LIMITER` にカウントされます。レスポンスは `{success, id, deviceKey, group, userId, approval, pending, deviceSecret?}` です。

## ユーザーアカウント

`AUTH_MODE=accounts` の場合にのみ有効です。[デプロイ](/ja/docs/deployment/#ユーザーアカウントworkers-paid)を参照してください。無効の場合は `GET /api/account/mode` を除いて `404` を返します。`ACCOUNT_LIMITER`、`AUTH_LIMITER`、同一オリジンを確認する CSRF 対策が適用されます。

- **Better Auth（`/api/auth/*`）**では、`sign-in/email`、`get-session`、`sign-out`、`change-password`、`list-sessions`、`revoke-session(s)`、`revoke-other-sessions` を使用できます。
- **アカウント**の操作は、`GET /api/account/mode`、`POST /api/account/bootstrap`（`masterKey`、`email`、`name`、`password`）、`POST /api/account/admin-session`、`POST /api/account/invite/{lookup,redeem}`、`POST /api/account/password-reset{/request,/lookup,}` です。パスワードは 10–256 文字です。リセットトークンは URL フラグメントに含まれ、パスワードの変更処理はアトミックに行われます。
- **デバイスとトークンのセルフサービス管理**には、`GET /api/account/devices`、`POST /api/account/devices/claim`（`Authorization: Device <secret>` と `expectedAccountId`、`expectedDeviceId`、`expectedClaimVersion` が必須。`transfer: true` は任意で、不一致の場合は `409`）、`PATCH/DELETE /api/account/devices/:id`、`GET/POST/DELETE /api/account/tokens`（本人のデバイスに限定した個人用 `send` トークン）、`GET/POST/DELETE /api/account/passkeys*` を使用します。
- **管理者**は `GET/PATCH/DELETE /api/admin/users*`、`POST/DELETE /api/admin/invites*`、`POST /api/admin/users/:id/reset` を使用できます。`GET /api/devices` に `owner` が追加され、`PATCH /api/devices/:id` に `ownerId` を指定できます。

## MCP

`POST /mcp` で Streamable HTTP を使用し、Bearer トークン（`Authorization: Bearer <token>`）を渡します。

- `send` スコープでは `send_notification`、`schedule_notification`、`ask_human`（デフォルトの選択肢は `Deny` / `Approve`。`wait_seconds` はデフォルト 120、最大 300、`deadline_seconds` はデフォルト 3600。`allow_text` と `require_passkey` も指定可能）、`get_answer` を使用できます。
- `read` スコープでは `list_scheduled`、`list_devices`、`list_messages`、`search_messages`、`get_message`、`get_message_group` を使用できます。

## エンドツーエンド暗号化

受信側デバイスの **設定 → 暗号化キー** に共有キーを保存します。この AES-128-CBC の例では UTF-8 で 16 バイトのキーが必要です。`BIUBIUBIU_KEY` に同じテキストを、`DEVICE_KEY` に受信デバイスのキーを設定し、例のホストをご自身のものに置き換えます。スクリプトは OpenSSL と xxd を使用します。メッセージごとに新しい 16 バイトの IV を生成し、32 文字の 16 進数で送信します。Base64 で符号化するのは暗号文のみです。

```bash
iv=$(openssl rand -hex 16)
ciphertext=$(printf '%s' '{"body":"secret"}' |
  openssl enc -aes-128-cbc -K "$(printf '%s' "${BIUBIUBIU_KEY:?}" | xxd -p -c 32)" -iv "$iv" -a -A)
curl --fail-with-body https://push.example.com/push \
  --data-urlencode "device_key=${DEVICE_KEY:?}" \
  --data-urlencode "ciphertext=$ciphertext" --data-urlencode "iv=$iv"
```

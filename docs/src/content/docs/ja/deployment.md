---
title: デプロイ
description: Cloudflare CLI でデプロイし、シークレット、ユーザーアカウント、インスタンスの設定を管理します。
---
## Cloudflare にデプロイする

どちらの方法でも、ご自身の Cloudflare アカウントの Workers と D1 で biubiubiu を運用します。

- **標準のセットアップ**には、[ウェブインストーラーを開きます](/deploy/?lang=ja)。Git アカウントやローカル環境の Node.js は不要です。
- **コードの変更やコントリビューション**を行う場合は、Git と Node.js 24.22 以上（24.x）を使って [GitHub のフォークからデプロイ](#手動デプロイ)します。インストーラーが非公開や利用不可の場合にも使えます。

### ウェブインストーラー

**Workers & Pages** で workers.dev を有効にします。[インストーラー](/deploy/?lang=ja)にアカウント ID を入力し、**個人モード**（デフォルト）または **マルチユーザーモード**（Workers Paid）を選びます。そのアカウントで認可を行い、確定の前に生成された `MASTER_KEY` を保存します。公開された URL を開き、`/admin` でログインします。

インストーラーで作成したインスタンスを更新するには、D1 をバックアップしたうえで **既存のサービスを更新** を選びます。既存のモード、マスターキー、データベースは引き継がれます。[セットアップと復旧の手順](/ja/docs/web-installer/)を参照してください。

### 手動デプロイ

GitHub で [biubiubiu をフォーク](https://github.com/chada/biubiubiu/fork)すると、上流リポジトリとの関連が維持されます。フォークしたら、以下の `YOUR-USERNAME` を置き換えてクローンします。すでにチェックアウト済みの場合は、`npm ci` から始めます。

```bash
git clone https://github.com/YOUR-USERNAME/biubiubiu.git
cd biubiubiu
npm ci
npx cf login
npx cf d1 create --name biubiubiu-db
```

Worker 名と直前のコマンドで取得した D1 の UUID を指定し、Git の追跡対象外となる `cloudflare.local.json` を作成します。

```json
{
  "name": "my-push",
  "databaseId": "00000000-0000-4000-8000-000000000067"
}
```

新しい `MASTER_KEY` をパスワード管理ツールに保存します。アクセスを制限した Git の追跡対象外の `.env.deploy` ファイルに `MASTER_KEY=...` として記入します。開発環境には別のキーを使用してください。

```bash
npm run deploy -- --secrets-file .env.deploy
```

cf が表示した URL を開き、`/admin` でログインします。デプロイスクリプトは Worker をビルドし、未適用の D1 マイグレーションを適用してから、ビルド済みの成果物を公開します。既存のシークレットを引き継いで更新するには、`npm run deploy` を実行します。

### 設定

アプリは `cloudflare.config.ts` で定義します。`cloudflare.local.json` の任意項目には、`domains`（カスタムホスト名の配列）、`compatibilityDate`、`vars`（文字列値）、`email`（メールバインディングの有効化）があります。設定を編集したら開発サーバーを再起動します。CI ではファイルに書き込む代わりに、`BIUBIUBIU_SETTINGS` に JSON の内容を設定し、`CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` も指定します。

`npm run build` に続いて `npx cf deploy --prebuilt --dry-run` を実行すると、マイグレーションの適用やコードのアップロードを行わずにビルドを確認できます。ウェブサイトには専用の `site/cloudflare.config.ts` があります。サイトのインストーラーは、非公開の設定を除外するために `BIUBIUBIU_GENERIC=1` を使用します。

### バージョンと更新

実行中のバージョンは **設定**、または `curl https://push.example.com/api/version` で確認できます。[変更履歴](https://github.com/chada/biubiubiu/blob/main/CHANGELOG.md)を確認し、[リリース](https://github.com/chada/biubiubiu/releases)を選択します。アップグレード前に Cloudflare D1 ダッシュボードからデータベースをエクスポートし、バックアップを検証して非公開で保管します。メッセージ、購読情報、署名キーが含まれる場合があります。[プライバシー](/ja/docs/privacy/)を参照してください。リリースをチェックアウトし、`npm ci` を実行してから `npm run deploy` でデプロイします。

### アップグレード時の注意事項

- **`0019_perf_indexes_fts.sql`** は `messages_fts`（FTS5 の trigram、トリガー、既存データの補完）と部分インデックス `idx_push_logs_inbox` を追加します。
- `0021` の適用後、サインインした状態でアプリを開くと通知が再開します。サインアウト時やセッション期限切れ時には配信が停止します。承認依頼はアプリで確認してください。
- **`0018_question_closure_outbox.sql`** は `question_closures`、`devices.notification_version` / `notification_identity`、`push_logs` のスナップショット列、締め切り用トリガーを追加します。`drizzle-kit generate` の実行時には、このトリガーと `0017` のトリガーを保持してください。過去の締め切り済み質問は補完されません。バックアップ、マイグレーションの適用、対応する Worker のデプロイを一連の作業として行います。
- **`0017`** は `devices.claim_version` とトリガーを追加します。デバイスの登録先の確定や移管では、確認済みの `expectedAccountId`、`expectedDeviceId`、`expectedClaimVersion` が必要です。条件を満たさない場合は `409` を返します。
- **`0007`** は `groups` を管理者が管理する多対多の所属関係に変更します。`default` の ID は常に 1 です。バックアップなしで元に戻すことはできません。
- **`0006`** は Better Auth と `invites` のテーブルを追加します（Drizzle Kit が `workers/db/schema.ts` から生成）。
- **`0002`–`0005`** はデバイスのシークレット、受信箱、`api_tokens`、`settings` を追加します。

## ローカル開発

Node.js 24.22 以上（24.x）が必要です。

```bash
npm install
npm run setup        # writes .dev.vars (MASTER_KEY + VAPID keys) if missing
npm run db:migrate:local
npm run dev          # http://localhost:5173
npm test             # Vitest (Workers runtime + D1 + client)
```

## シークレット

| 名前 | 必須 | 説明 |
| --- | --- | --- |
| `MASTER_KEY` | はい | 初期設定用の管理者キー（管理画面へのログインとトークンの作成）。変更するとすべてのセッションが無効になります |
| `VAPID_PUBLIC_KEY` | いいえ | base64url で符号化した非圧縮 P-256 公開鍵（[VAPID キー](#vapid-キー)） |
| `VAPID_PRIVATE_KEY` | いいえ | base64url で符号化した 32 バイトの生のスカラー、または JWK の JSON 文字列 |
| `ADMIN_CONTACT` | 推奨 | VAPID リクエストで送る `mailto:you@example.com`（デフォルトは `mailto:admin@example.com`） |
| `OPEN_REGISTRATION` | いいえ | `true` ですべての新規デバイスを自動承認します |
| `RETENTION_DAYS` | いいえ | 受信箱に紐付かないログと、処理済みの予約送信を保持する日数（デフォルトは `30`、`0` で無期限） |
| `DEVICE_INACTIVE_DAYS` | いいえ | 指定日数にわたって使われていないデバイスを削除します（デフォルトは `30`、`0` で無効） |
| `CORS_ORIGINS` | いいえ | 公開 send、vapid、version、questions エンドポイントで許可するオリジンをカンマ区切りで指定します（デフォルトは `*`） |
| `AUTH_MODE` | いいえ | `accounts` で[ユーザーアカウント](#ユーザーアカウントworkers-paid)を有効化します（Workers Paid）。未設定時は個人モードです |
| `PASSWORD_ITERATIONS` | いいえ | マルチユーザーモードで新規ハッシュに使う PBKDF2 の反復回数（デフォルトと上限は `100000`） |
| `EMAIL_FROM` | いいえ | マルチユーザーモードで、Email Sending ドメインに属する送信元アドレス（`EMAIL` バインディングが必要） |

`npm run setup` を実行するとローカルに `.dev.vars` が作成されます。既存のファイルは再実行しても上書きされません。本番用のキーは別に生成し（例 `openssl rand -base64 32`）、パスワード管理ツールに保存します。

### VAPID キー

開発用と本番用のキーは分けてください。`test/fixtures.ts` のキーは公開されたテストデータなので、実際の購読には使用できません。

`VAPID_PUBLIC_KEY` と `VAPID_PRIVATE_KEY` が未設定の場合、Worker は初回使用時に P-256 のキーペアを生成して D1 の `settings` に保存します。両方のシークレットを設定すると（例 `npx web-push generate-vapid-keys` で生成）、D1 に保存された値より優先されます。稼働中に VAPID キーを変更すると、すべてのデバイスで再購読が必要になります。

## API トークン

`MASTER_KEY` は `/admin` にログインし、**API トークン**でスコープ付きトークン（`send`、`read`、`admin`）を作成する場合にのみ使用します。[API リファレンス](/ja/docs/api/#api-トークンとスコープ)を参照してください。

## レート制限

`cloudflare.config.ts` は [Workers Rate Limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) のバインディングを 4 つ設定します。`namespace` は `4101`–`4104` を使います。アカウント内で重複する場合は調整してください。

| バインディング | 上限 | キー | 対象 |
| --- | --- | --- | --- |
| `AUTH_LIMITER` | 60 秒に 10 回 | `CF-Connecting-IP` | 認証情報のチェックに失敗したリクエスト |
| `SEND_LIMITER` | 60 秒に 60 回（`RATE_LIMIT_PER_MINUTE`） | 認証情報の SHA-256 または Bark デバイスキー | 送信（`workers/auth.ts` の定数と一致させる必要があります） |
| `ACCOUNT_LIMITER` | 60 秒に 10 回 | クライアント IP とメールアドレスの SHA-256 | マルチユーザーモードのサインイン、パスワード変更、初期設定、招待、リセット |
| `RECOVERY_LIMITER` | 60 秒に 3 回 | メールアドレスの SHA-256 | マルチユーザーモードのパスワードリセットリクエスト |

## 回答待ちリクエストの再開

`cloudflare.config.ts` は、SQLite を使用する Durable Object `QuestionWaiter`（`QUESTION_WAITER`、無料プランに含まれます）をバインドします。これにより `ask_human`、`get_answer`、`GET /api/questions/:id?wait=` は回答が届くと待機を直ちに解除し、念のため 30 秒で再読み取りも行います。バインディングがなければ、1.5 秒間隔で D1 をポーリングします。

## デバイスの承認

新しいデバイスは、次の条件のいずれかに該当しない限り、**デバイス**で承認されるまで**承認待ち**になります。

- マルチユーザーモードでアプリにログインした状態で登録した
- 有効な管理者の認証情報を使って購読した
- サーバーの最初のデバイスである
- `OPEN_REGISTRATION=true` が設定されている

## ユーザーアカウント（Workers Paid）

サーバーを複数のユーザーで共有するには、インストーラーで **マルチユーザーモード** を選ぶか、手動で `AUTH_MODE=accounts` を設定します。招待、メールアドレスとパスワードによるサインイン、ユーザーごとのデバイスと受信箱、個人用の `send` トークンを利用できます。送信自体にログインは不要です。

新規インスタンスを[ウェブインストーラー](/ja/docs/web-installer/)で作成する場合は **マルチユーザーモード** を選び、手順 3 に進みます。手動デプロイの場合は手順 1 から始めます。

1. `cloudflare.config.ts` に `ACCOUNT_LIMITER` と `RECOVERY_LIMITER` があることを確認します。
2. `cloudflare.local.json` または Worker ダッシュボードの変数のどちらか一方に `"vars": { "AUTH_MODE": "accounts" }` に相当する設定を追加し、`npm run deploy` を実行します。
3. `/admin` を開き、`MASTER_KEY` を一度入力して最初の管理者を作成します。既存のデバイスはすべてその管理者に割り当てられます。
4. **ユーザー**からメンバーを招待します。招待リンクと `XXXX-XXXX` 形式のコードは 48 時間有効です。iOS ではホーム画面に追加した PWA 内で `/join` を開き、コードを入力します。

### パスワードのハッシュ化と有料プラン

PBKDF2-SHA256 を 100,000 回反復すると、1 回のサインインのハッシュ処理だけで CPU 時間を約 20 ms（処理全体で約 25 ms）消費し、Workers Free の 10 ms の上限を超えます。そのため、**マルチユーザーモードには Workers Paid が必要です**。個人モードは無料プランで利用できます。`PASSWORD_ITERATIONS` は新しいハッシュにのみ適用されます。既存のハッシュには作成時の反復回数が記録されています。

### セッションとマスターキー

アプリのセッションは 90 日間有効で、利用に応じて延長されます。管理画面のセッションはアプリのセッションとは別で、有効期間は 12 時間です。`MASTER_KEY` は引き続き Bearer 認証と復旧時のサインイン（**マスターキーを使う**）に利用できます。`MASTER_KEY` を変更すると、すべてのアカウントがサインアウトされます。

### パスワードのリセット

サインイン中の端末で通知を開くか、メールを設定している場合はメール内のリンクを使用してください。有効期間は30分です。管理者は **ユーザー → パスワードをリセット** から、24 時間有効なリセットを発行できます。リセットするとすべてのセッションが取り消されます。

### メール（任意）

メール送信を有効にしなくても、招待とリセットはリンクやコードで利用できます。[Cloudflare Email Service](https://developers.cloudflare.com/email-service/)（Workers Paid）を有効にする手順は次のとおりです。

1. Cloudflare Email Service でドメインの送信を有効にし、DNS を検証します。
2. `cloudflare.local.json` に `"email": true` を設定し、`vars` に `"EMAIL_FROM": "push@example.com"` を追加します。
3. `npm run deploy` を実行し、`GET /api/account/mode` で `"emailEnabled": true` を確認します。

`AUTH_MODE=master` に設定するか、`AUTH_MODE` を未設定にすると、データを削除せずにマルチユーザーモードを無効にできます。

## Cron トリガー

| スケジュール | 処理内容 |
| --- | --- |
| `* * * * *` | 時刻に達した予約送信と再通知を配信し、未回答の質問を締め切り、`question_closures` の処理と再試行を行います |
| `17 * * * *` | 1 時間ごとに期限切れのメッセージ、ログ、予約送信、チャレンジ、利用されていないデバイス、期限切れのアカウントと招待を整理します |

### インストール済みのアプリでプッシュ通知が届かなくなった場合

アプリを開き直す前に、OS、ブラウザー、最後に通知が届いた時刻、デバイスの承認状態、最終利用時刻、配信ステータスコードを控えます。アプリを開くと、利用時刻が更新され、変更された購読が修復される場合があります。報告にはペイロード、購読 URL、キー、認証情報を含めないでください。

- **デバイスが消えている場合**。配信プロバイダーが 404 または 410 を返すと、該当バージョンの購読が削除されます。旧バージョンへの遅れて届いたエラーで、新しい購読が削除されることはありません。1 時間ごとのクリーンアップでは、デフォルトで 30 日間利用のないデバイスも削除します（`DEVICE_INACTIVE_DAYS`）。クリーンアップが原因かどうかは、設定した日数とタイムスタンプから確認します。削除されたデバイスは再登録が必要で、再承認が必要になる場合もあります。
- **最終利用時刻**。デバイスの登録と認証済みのデバイスリクエストは利用として扱われます。Service Worker は、プッシュを受信すると最大 1 時間に 1 回、ハートビートの送信を試みます。IndexedDB のデバイス認証情報とネットワーク接続が必要です。定期的に起動する仕組みはありません。クリーンアップは最終利用時刻を使い、値がない古いレコードでは更新時刻、次に作成時刻を使います。
- **デバイスが残っている場合**。承認待ちや無効化の状態、送信先、ミュート済みグループを確認します。プロバイダーの 2xx はリクエストを受理したことだけを示します。OS の通知設定や集中モードも確認してください。403 の場合は VAPID 設定を確認し、429 や 5xx の場合はレート制限やサービス障害の可能性を調べます。
- **復旧**。インターネットに接続してインストール済みのアプリを開きます。アプリは起動時やフォアグラウンドに戻ったときに、ブラウザーの現在の購読をサーバーと照合し、変わったアドレスやキーを修復します。これにより、[購読変更イベント](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/pushsubscriptionchange_event)を取りこぼした場合や、バックグラウンド同期が失敗した場合にも対応します。ブラウザーから購読情報が失われても通知権限が残っていれば、保存済み認証情報を使い、同じ有効なデバイスの購読を復元します。サーバーがデバイスを確認し、購読のハッシュを提供する必要があります。他の更新が並行して行われた場合は、現在のデバイス、承認状態、購読内容が一致した時点で復旧とみなされます。一時的なエラーは、アプリを表示中でオンラインの場合に 5 秒、30 秒、120 秒後の最大 3 回再試行します。フォアグラウンドに戻るか再接続すると、再試行予定時刻を過ぎた処理が再開されます。アプリを閉じたままでは復旧できません。自動復旧に失敗したら **通知を有効にする** を選びます。通知をブロックしている場合は、先に設定で権限を戻します。[iOS / iPadOS 16.4 以降](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)では、ホーム画面のアプリを使い、ボタンをタップして権限をリクエストします。

障害発生後は **設定 → 前回のプッシュ診断** で、デバイス上の最新の結果と時刻を確認します。購読がない場合はブラウザー側で購読が失われています。認証情報の拒否は、デバイス API が 401 を返したことを示します。購読の失敗はユーザーによる操作が必要な場合があり、同期の失敗はサーバーと状態を照合できなかったことを示します。過去の購読消失の原因は、自動復旧が成功しても別途調査が必要です。

### 質問締め切り処理の復旧

締め切りタスクは D1 のリースを利用します。各値は `question-outbox.ts` の定数で定義されます。

- **処理上限**は 1 回あたり 50 タスク、同時 fetch は 6 件（20 秒で中断）、タスクの取得は最大 8 回、経過時間は最大 24 時間（`maxAgeSeconds: 86400`）、リースは 120 秒です。バックオフは `30s * 2^(attempt-1)`、上限は 1 時間で、`Retry-After` も考慮します。完了状態のレコードは 7 日間保持し、1 回あたり最大 200 件を削除します。
- **監視**には `GET /api/admin/stats` の `questionClosures` を使います。`transport`、`provider_5xx`、`rate_limited` は自動再試行され、`configuration` は VAPID 設定の問題を示します。`provider_4xx`、`subscription_gone`、`ineligible`、`no_recipients`、`attempts_exhausted`、`age_exhausted`、`retry_after_expiry` は再試行されません。無条件で再実行せず、必要であれば新しい質問を送ってください。
- 構造化ログには、件数がゼロでなければ `question_closures` の件数、または `question_closure_processor` が記録されます。シークレット、エンドポイント、ペイロードは含まれません。

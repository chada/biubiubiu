# biubiubiu

[English](../../README.md) · [简体中文](README.zh.md) · **日本語** · [한국어](README.ko.md) · [Español](README.es.md)

> *biu~ biu~ biu~* — Cloudflare 上で動く、軽量でシンプルなセルフホスト型 Web Push サービス。

**ウェブサイト:** [biubiubiu.app/ja](https://biubiubiu.app/ja/)

スクリプト、cron ジョブ、CI/CD パイプライン、AI エージェントから HTTP リクエストを 1 本送るだけで、通知が瞬時にスマホ・タブレット・PC へ届きます。biubiubiu は Cloudflare Workers と D1 だけで完結して動作します。サーバーの保守・運用も、ネイティブアプリのインストールも不要。Web アプリ（PWA）をホーム画面に追加して通知を許可するだけで、すぐに使い始められます。

## 機能

- **1 行で手軽に送信** — `curl https://push.example.com/<deviceKey>/Hello` だけで即座に送信。
- **全プラットフォーム対応** — iOS 16.4+（ホーム画面 PWA アプリ）、Android、主要デスクトップブラウザ。
- **デバイス別の個別キー** — 各デバイスに失効可能な独立キーを発行。マスターキーで全体を一元管理。
- **柔軟な宛先指定** — 全体配信、グループ指定、または特定デバイスへの個別・複数配信に対応。
- **メッセージセンター** — すべてのプッシュをサーバー側に保存。Markdown 描画、グループ絞り込み、未読バッジ、TTL 有効期限に対応。
- **その場で上書き更新** — 同じ `id` を指定すれば既存の通知を直接更新（ビルド進捗やステータス追跡に最適）。
- **開発者イベント** — 発生元、重大度、構造化されたコンテキストを付与。繰り返し発生するイベントは 1 件ごとの記録を残したままグループ化し、うるさいイベントは受信箱に残したまま通知だけを止められます（[開発者イベント](../events.md)（英語）参照）。
- **Webhook テンプレート** — `?template=github` を付けるだけで GitHub・Grafana・Alertmanager の Webhook をそのままサーバーへ。Slack や Discord に投稿できるツールもそのまま受け付け、任意の JSON は `{{プレースホルダー}}` でマッピングできます。ntfy 対応のツールからも直接発行できます。
- **確認されるまで再通知** — critical の通知に `retry` を付けると、誰かが開くまで数分おきに再送します（[再通知](../api.md#re-alerts)参照）。
- **予約プッシュ配信** — `scheduledAt` を指定してキューに追加すれば、毎分実行される cron トリガーが自動配信。
- **エンドツーエンド暗号化** — AES-CBC ペイロードを端末側で復号。サーバー側には暗号文のみを保存。
- **AI エージェント向け** — `POST /mcp` による Model Context Protocol のネイティブ対応に加え、[エージェントスキル](../../skills/biubiubiu-notify/SKILL.md)と Claude Code フックを用意。エージェントは作業の完了時やあなたの判断が必要なときに通知し、Claude Code の確認にはスマホから許可・拒否・回答できます（[AI エージェント](../agents.md)参照）。
- **人間に質問** — エージェントの `ask_human` 呼び出しで回答ボタン（または自由入力の返信欄）付きの質問を送信。回答はすぐにエージェントへ届き、ターミナルに戻る必要はありません。対応環境では通知のボタンから、それ以外（iOS を含む）ではアプリでメッセージを開いて回答します。危険な選択肢はパスキー必須にでき、Face ID や Touch ID で確認したときだけ有効になります（[API リファレンス](../api.md#questions)参照）。
- **オプションのユーザーアカウント** — 家族やチームで 1 台のサーバーを共有：招待制、メールアドレス＋パスワードでのサインイン、各自のデバイスと受信箱、個人用送信トークン（Workers 有料プランが必要。[デプロイ](../deployment.md#user-accounts-workers-paid)を参照）。
- **信頼性の高い配信基盤** — 自動リトライ、失効した購読の自動整理、購読の自己修復、デバイス別配信ログを完備。

## ワンクリックでデプロイ

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chada/biubiubiu)

ボタンを押すと、このリポジトリがあなたの GitHub / GitLab アカウントにコピーされ、D1 データベースの作成、マイグレーション、Worker のデプロイまで自動で行われます。入力が必要なのは管理者パスワード `MASTER_KEY`（例: `openssl rand -base64 32`）だけで、VAPID キーは初回利用時に自動生成されます。あとは Worker の URL を開いて通知を許可し、`/admin` にサインインしてください。カスタムドメインや手動セットアップは[デプロイ](../deployment.md)（英語）を参照してください。

## クイックスタート

Node.js 22.22 以降が必要です。

```bash
npm install
npm run setup                    # マスターキーと VAPID キーを .dev.vars に書き出す
npm run db:migrate:local
npm run dev                      # http://localhost:5173
```

アプリを開いて通知を有効にし、「設定」（または空の受信箱）からこのデバイスのキーをコピーします。管理画面は `/admin` にあります。
本番公開の手順は[デプロイ](../deployment.md)（英語）を参照してください。

## 通知を送る

```bash
# クイック GET: /:deviceKey/:body または /:deviceKey/:title/:body
curl "https://push.example.com/<deviceKey>/ビルド完了/全テスト成功"

# JSON で全デバイスへ（send スコープの API トークン）
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"https://example.com/releases/v2.3.1"}'
```

`push.example.com` はご自身のドメインに置き換えてください。すべてのエンドポイントとパラメータは
[API リファレンス](../api.md)（英語）にあります。

## AI エージェント

コーディングエージェントに通知スキルを追加すると、完了時・失敗時・あなたの判断が必要なときに通知が届きます。

```bash
npx skills add chada/biubiubiu --skill biubiubiu-notify
```

`/mcp` の MCP サーバーと組み合わせれば、`send_notification` と `ask_human` に加えて、予約送信やメッセージ・デバイスの一覧と検索のツールも使えます。認証情報、MCP の設定、Claude Code フックは [AI エージェント](../agents.md)（英語）を参照してください。

## Bark API 互換

biubiubiu は [Bark](https://github.com/Finb/Bark) の URL / JSON API スタイルに準拠しているため、
既存の Bark クライアント、ショートカット、スクリプトはサーバーのアドレスと biubiubiu の
デバイスキーを差し替えるだけで使えます。対応パラメータと Web Push の制限については
[Bark 互換エンドポイント](../api.md#bark-compatible-endpoints)（英語）を参照してください。

## ドキュメント（英語）

- [API リファレンス](../api.md) — 認証、エンドポイント、MCP、暗号化
- [デプロイ](../deployment.md) — ローカル開発、シークレット、D1、カスタムドメイン、アップデート
- [変更履歴](../../CHANGELOG.md) — 各リリースの変更点（[リリース一覧](https://github.com/chada/biubiubiu/releases)）
- [AI エージェント](../agents.md) — MCP の設定、通知スキル、Claude Code フック
- [開発者イベント](../events.md) — メタデータ、繰り返しのグループ化、サイレンス、MCP 検索
- [プラットフォームの注意点](../platforms.md) — iOS の設定と Web Push の制限

## 技術スタック

React 19 · React Router 8 · shadcn/ui · Tailwind CSS 4 · Hono · Cloudflare
Workers · Cloudflare D1 · VAPID による Web Push（`@pushforge/builder`）

## 謝辞

biubiubiu は [Finb/Bark](https://github.com/Finb/Bark) に着想を得た、Bark へのトリビュートです。
シンプルで素敵なアイデアを生み出した [@Finb](https://github.com/Finb) と Bark の
コントリビューターの皆さんに感謝します。

## ライセンス

[MIT](../../LICENSE)

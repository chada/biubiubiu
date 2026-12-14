# biubiubiu

[English](../../README.md) · [简体中文](README.zh.md) · **日本語** · [한국어](README.ko.md) · [Español](README.es.md)

[![CI](https://github.com/chada/biubiubiu/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/chada/biubiubiu/actions/workflows/ci.yml)
[![最新リリース](https://img.shields.io/github/v/release/chada/biubiubiu)](https://github.com/chada/biubiubiu/releases/latest)
[![MIT ライセンス](https://img.shields.io/badge/license-MIT-blue)](../../LICENSE)

> *biu~ biu~ biu~* — Cloudflare Workers と D1 で動く軽量セルフホスト Web Push サービス。

**ウェブサイト:** [biubiubiu.app/ja](https://biubiubiu.app/ja/)

スクリプト・cron・CI/CD・AI エージェントから HTTP リクエスト 1 本で通知を配信。サーバー保守やネイティブアプリは不要で、PWA をホーム画面に追加して通知を許可するだけで使えます。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../site/src/video/hero-ja-dark.jpg">
  <img src="../../site/src/video/hero-ja-light.jpg" alt="AI エージェントがデプロイの承認を求め、スマートフォンに質問が届く画面。">
</picture>

## 機能

- **1 行送信** — `curl https://push.example.com/<deviceKey>/Hello`。
- **全プラットフォーム** — iOS 16.4+（ホーム画面 PWA）、Android、主要デスクトップブラウザ。
- **デバイスキーと宛先制御** — 失効可能な個別キー、マスターキー、一斉送信・グループ・デバイス指定。
- **メッセージセンター** — サーバー保存、Markdown、グループ絞り込み、未読バッジ、TTL、`id` 上書き更新。
- **開発者イベント** — ソース/重大度/構造化データ、繰り返し集約、サイレンスルール（[開発者イベント](../events.md)）。
- **Webhook と ntfy** — `?template=github|alertmanager|grafana|slack|discord|custom` と `{{プレースホルダー}}`、ntfy 互換送信。
- **予約配信と再通知** — `scheduledAt` による予約配信、`retry` による未読時の再通知（[再通知](../api.md#re-alerts)）。
- **エンドツーエンド暗号化** — AES-CBC ペイロードを端末側で復号。
- **AI エージェントと `ask_human`** — `POST /mcp`、[エージェントスキル](../../skills/biubiubiu-notify/SKILL.md)、Claude Code フック、パスキー確認付き質問応答（[AI エージェント](../agents.md)、[質問](../api.md#questions)）。
- **ユーザーアカウント（任意）** — 招待制、ログイン、個人受信箱と個人送信トークン（Workers 有料プラン。[デプロイ](../deployment.md#user-accounts-workers-paid)）。
- **高信頼配信** — リトライ、失効購読の削除、自己修復、配信ログ。

## Cloudflare にデプロイ

- [ウェブ版インストーラー](https://biubiubiu.app/deploy/?lang=ja)で個人モード（既定、無料プラン対応）またはマルチユーザーモード（Workers Paid が必要）を選びます。確定前に生成された `MASTER_KEY` を保存してください。
- カスタマイズや開発への参加には [リポジトリをフォーク](https://github.com/chada/biubiubiu/fork) し、手元にクローンして Node.js 24.22 以上で [デプロイ手順](../deployment.md#manually) に従ってください。

[導入と復旧](../web-installer.md) · [開発に参加](../../CONTRIBUTING.md)

## ローカル開発 (Node.js >= 24.22)

```bash
npm install && npm run setup && npm run db:migrate:local && npm run dev
```

`http://localhost:5173` で通知を有効化し、設定画面からデバイスキーをコピーしてください。管理画面は `/admin` です。

## 通知を送る

```bash
curl "https://push.example.com/<deviceKey>/ビルド完了/全テスト成功"
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"https://example.com/releases/v2.3.1"}'
```

## AI エージェントと Bark 互換

- スキル: `npx skills add chada/biubiubiu --skill biubiubiu-notify` · MCP: `/mcp`（[AI エージェント](../agents.md)）。
- [Bark](https://github.com/Finb/Bark) 互換 URL / `/push` API（[API リファレンス](../api.md#bark-compatible-endpoints)）。

## ドキュメント

[日本語ドキュメント](https://biubiubiu.app/ja/docs/) · [クイックスタート](https://biubiubiu.app/ja/docs/start/) · [外部連携](https://biubiubiu.app/ja/docs/integrations/) · [トラブルシューティング](https://biubiubiu.app/ja/docs/troubleshooting/)

リポジトリ内の英語ドキュメント

- [API リファレンス](../api.md) · [デプロイ](../deployment.md) · [AI エージェント](../agents.md) · [開発者イベント](../events.md) · [プラットフォーム](../platforms.md) · [プライバシー](../privacy.md) · [変更履歴](../../CHANGELOG.md)

## 技術スタックとライセンス

React 19 · React Router 8 · shadcn/ui · Tailwind CSS 4 · Hono · Cloudflare Workers & D1 · Web Push (`@pushforge/builder`) · [MIT](../../LICENSE)

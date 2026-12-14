---
title: 連携サービス一覧
description: Webhook テンプレート、スクリプト、AI ツール、互換のある送信形式をサービスごとに探せます。
---

普段使っているツールが送信できる形式を選びます。それぞれの Webhook ガイドに、自分のデバイスに送るテストリクエストが載っています。

## サービスとツール

| サービス | 連携方法 |
| --- | --- |
| [GitHub](/ja/docs/integrations/github/) | リポジトリの Webhook からプッシュ、Issue、プルリクエスト、リリースのイベントを受け取ります。 |
| [GitHub Actions](/ja/docs/ci/) | 条件付きのワークフローステップから実行へのリンクを添えて送信します。 |
| [Grafana](/ja/docs/integrations/grafana/) | Webhook のコンタクトポイントからアラートを受け取り、通知からパネルを開けます。 |
| [Prometheus Alertmanager](/ja/docs/integrations/alertmanager/) | アラートの解消時に発報時の通知を更新します。 |
| [Slack 形式](/ja/docs/integrations/slack/) | 送信元ツールのテキスト、添付、Block Kit を通知に反映します。 |
| [Discord 形式](/ja/docs/integrations/discord/) | 送信元ツールのメッセージ本文と埋め込みを通知に反映します。 |
| [カスタム Webhook](/ja/docs/integrations/custom/) | プレースホルダーを使って JSON のフィールドを通知に割り当てます。 |

Slack と Discord のテンプレートは、送信先 URL を指定できるツールからのペイロードに対応します。biubiubiu が受け取るのは送信元から POST されたデータだけです。

## AI エージェント

| ツール | 連携方法 |
| --- | --- |
| [Claude Code](/ja/docs/agents/#claude-code-のフック) | フックで作業完了の通知を受け取り、スマートフォンから質問に答えます。 |
| [MCP クライアント](/ja/docs/agents/#mcp-サーバー) | `/mcp` を通じて通知の送信、リマインダーの予約、`ask_human` の呼び出しを行います。 |
| [エージェントスキル対応クライアント](/ja/docs/agents/#エージェントスキル) | `biubiubiu-notify` をインストールして、通知の送信と更新を行います。 |

## ツールが対応する送信形式を使う

ツールが対応している形式を使い、通知の宛先を指定します。

| 形式 | biubiubiu インスタンスへの送信方法 |
| --- | --- |
| [Bark 形式](/ja/docs/api/#bark-互換エンドポイント) | インスタンス URL とデバイスキーを使い、互換 URL パスまたは `POST /push` で送信します。Web Push では通知音、音量、着信アラートの指定は反映されません。 |
| [ntfy の送信形式](/ja/docs/api/#ntfy-形式の送信) | サーバーにインスタンス URL、トピックにデバイスキーを指定します。ntfy 互換なのは発行側のみで、デバイスへの配信には Web Push を使います。 |

以下のツールでは、利用中のバージョンでサーバーとトピックを指定できる場合、ntfy 形式で送信できます。

- **監視と変更の通知** · Uptime Kuma、changedetection.io
- **ホームオートメーションとコンテナの自動化** · Home Assistant、Watchtower
- **メディア管理** · Sonarr などの `*arr` アプリ
- **通知の転送** · Apprise

デバイスキーを知っている人は、そのデバイスに送信できます。キーを含む URL やトピックが公開ログに出ないようにしてください。

## スクリプト、cron、CI

`/admin` の **API トークン**で、`send` スコープのトークンを作成します。シークレット管理ツールや CI のシークレットに保存し、環境変数 `BIUBIUBIU_TOKEN` で渡します。例のホスト名は自分のインスタンスに置き換えてください。

```bash
curl --fail-with-body https://push.example.com/api/send \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"Production deploy finished","group":"deploys","toGroup":"on-call"}'
```

実行前にデバイスグループ `on-call` を作成し、受信するデバイスを追加します。`group` は受信箱のカテゴリを指定します。メタデータ、繰り返しの集約、抑制ルールは[開発者向けイベント](/ja/docs/events/)を参照してください。

[スクリプトから質問を送信](/ja/docs/questions/)して、回答を待つこともできます。

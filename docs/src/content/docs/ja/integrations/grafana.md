---
title: Grafana
description: アラートの概要を受け取り、通知から Grafana のパネルを開きます。
---

Grafana の Webhook コンタクトポイントに次の URL を設定し、既定のアラート JSON を使います。対象の通知がそのコンタクトポイントに送られるように設定してください。

```text
https://push.example.com/<deviceKey>?template=grafana
```

ホスト名を自分のインスタンスに、`<deviceKey>` を[受信デバイスのキー](/ja/docs/devices/)に置き換えます。この URL があれば対象デバイスに通知を送信できるため、URL 全体を秘密にしてください。

## テスト通知を送信する

環境変数 `DEVICE_KEY` にデバイスキーを設定し、ホスト名を置き換えてから実行します。

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=grafana" \
  -H 'Content-Type: application/json' \
  -d '{"title":"Disk full","status":"firing","groupKey":"disk-demo","alerts":[{"annotations":{"summary":"Disk usage 95%"},"panelURL":"https://example.com/panel"}]}'
```

`alerts` カテゴリに **Disk full** というタイトルと **Disk usage 95%** という本文が表示されます。パネルの URL はサンプルです。

最初のアラートに含まれる `panelURL`、`dashboardURL`、`generatorURL` の順でリンクを選び、いずれもなければトップレベルの `externalURL` を使います。解消時も同じ `groupKey` を維持すると、既存の通知が更新されます。

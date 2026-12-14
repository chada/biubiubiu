---
title: Prometheus Alertmanager
description: グループ化されたアラートを受け取り、解消時に元の通知を更新します。
---

次の URL を Alertmanager のレシーバーの Webhook URL に設定し、対象のアラートがそのレシーバーに届くようにします。復旧時にも通知を更新する場合は、レシーバーで解消通知を有効にしてください。

```text
https://push.example.com/<deviceKey>?template=alertmanager
```

ホスト名を自分のインスタンスに、`<deviceKey>` を[受信デバイスのキー](/ja/docs/devices/)に置き換えます。この URL があれば対象デバイスに通知を送信できるため、URL 全体を秘密にしてください。

## テスト通知を送信する

環境変数 `DEVICE_KEY` にデバイスキーを設定し、ホスト名を置き換えてから実行します。

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=alertmanager" \
  -H 'Content-Type: application/json' \
  -d '{"status":"firing","groupKey":"api-demo","groupLabels":{"alertname":"HighLatency"},"alerts":[{"status":"firing","annotations":{"summary":"API p99 above 2s"}}]}'
```

**[FIRING:1] HighLatency** というタイトルと **API p99 above 2s** という本文が表示されます。2 か所の `firing` を `resolved` に変えて再度送信すると **[RESOLVED:1] HighLatency** が表示されます。

`groupKey` を固定すると通知 ID も一定になり、解消時に元の通知を置き換えられます。`alerts` カテゴリでは 1 件の通知あたり最大 5 件の要約を表示し、残りがあれば件数を表示します。

---
title: カスタム Webhook
description: JSON オブジェクトのフィールドを通知のタイトルや本文に割り当てます。
---

任意の URL に JSON オブジェクトを POST できるツールでは `template=custom` を使います。次の例は `{{job.name}}` をタイトル、`{{job.status}}` を本文に割り当てます。波括弧は URL エンコード済みです。

```text
https://push.example.com/<deviceKey>?template=custom&title=%7B%7Bjob.name%7D%7D&body=%7B%7Bjob.status%7D%7D
```

ホスト名を自分のインスタンスに、`<deviceKey>` を[受信デバイスのキー](/ja/docs/devices/)に置き換えます。この URL があれば対象デバイスに通知を送信できるため、URL 全体を秘密にしてください。

## テスト通知を送信する

環境変数 `DEVICE_KEY` にデバイスキーを設定し、ホスト名を置き換えてから実行します。

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=custom&title=%7B%7Bjob.name%7D%7D&body=%7B%7Bjob.status%7D%7D" \
  -H 'Content-Type: application/json' \
  -d '{"job":{"name":"backup","status":"failed"}}'
```

既定の `webhook` カテゴリに、タイトル **backup**、本文 **failed** の通知が表示されます。

`{{alerts.0.labels.job}}` のようなドット区切りのパスで、入れ子のフィールドや配列の要素を参照できます。値がなければ空文字になります。`body` を省略すると既定で JSON オブジェクト全体が表示されるため、送信前に機密情報が含まれていないか確認してください。

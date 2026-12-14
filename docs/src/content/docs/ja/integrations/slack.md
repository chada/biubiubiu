---
title: Slack 形式
description: 外部のツールから Slack 形式のテキスト、添付、対応する Block Kit の内容を受け取ります。
---

Slack 形式のペイロードを生成し、送信先を指定できるツールで、次の URL を設定します。ツールが biubiubiu に直接 POST します。このエンドポイントでワークスペースを読み取ったり、チャンネルを同期したりすることはありません。

```text
https://push.example.com/<deviceKey>?template=slack
```

ホスト名を自分のインスタンスに、`<deviceKey>` を[受信デバイスのキー](/ja/docs/devices/)に置き換えます。この URL があれば対象デバイスに通知を送信できるため、URL 全体を秘密にしてください。

## テスト通知を送信する

環境変数 `DEVICE_KEY` にデバイスキーを設定し、ホスト名を置き換えてから実行します。

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=slack" \
  -H 'Content-Type: application/json' \
  -d '{"attachments":[{"title":"Build failed","text":"Check the test log","color":"danger"}]}'
```

`slack` カテゴリに **Build failed** というタイトルと **Check the test log** という本文が表示されます。色が `danger` の場合、通知レベルは `timeSensitive` になります。

テンプレートはブロックからヘッダー、セクション、コンテキストを取り出し、一般的な mrkdwn 書式を変換します。対話ボタンは通知の操作には変換されません。Slack の固定宛先しか指定できないツールでは、汎用の Webhook 設定があるか確認してください。

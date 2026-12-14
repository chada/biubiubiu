---
title: Discord 形式
description: 外部のツールから受け取った Discord 形式のメッセージや埋め込みを通知に変換します。
---

Webhook の送信先 URL を指定できるツールで Discord 形式を選びます。メッセージはインスタンスに直接送られます。このエンドポイントから Discord のサーバーに接続したり、チャンネルを購読したりすることはありません。

```text
https://push.example.com/<deviceKey>?template=discord
```

ホスト名を自分のインスタンスに、`<deviceKey>` を[受信デバイスのキー](/ja/docs/devices/)に置き換えます。この URL があれば対象デバイスに通知を送信できるため、URL 全体を秘密にしてください。

## テスト通知を送信する

環境変数 `DEVICE_KEY` にデバイスキーを設定し、ホスト名を置き換えてから実行します。

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=discord" \
  -H 'Content-Type: application/json' \
  -d '{"content":"All tests passed","embeds":[{"title":"Build 42","fields":[{"name":"Branch","value":"main"}]}]}'
```

`discord` カテゴリに **Build 42** というタイトル、**All tests passed** という本文、ブランチ名 **main** が表示されます。

JSON を送るか、マルチパートフォームの `payload_json` にペイロードを入れます。テンプレートは埋め込みからタイトル、リンク、画像、フィールドを取り出します。本文だけを送る場合は `username` を代わりのタイトルに使えます。

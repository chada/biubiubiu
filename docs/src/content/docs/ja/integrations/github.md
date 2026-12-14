---
title: GitHub
description: コミット、Issue、プルリクエスト、リリース、ワークフローのイベントを受信します。
---

リポジトリの Webhook に次の URL を設定します。形式は JSON にして、必要なイベントを選びます。プロキシを経由する場合は `X-GitHub-Event` ヘッダーを維持してください。

```text
https://push.example.com/<deviceKey>?template=github
```

ホスト名を自分のインスタンスに、`<deviceKey>` を[受信デバイスのキー](/ja/docs/devices/)に置き換えます。この URL があれば対象デバイスに通知を送信できるため、URL 全体を秘密にしてください。

## テスト通知を送信する

環境変数 `DEVICE_KEY` にデバイスキーを設定し、ホスト名を置き換えてから実行します。

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=github" \
  -H 'X-GitHub-Event: ping' \
  -H 'Content-Type: application/json' \
  -d '{"repository":{"full_name":"demo/app"},"zen":"Ready."}'
```

`github` カテゴリに **demo/app** というタイトルと `Webhook connected. Ready.` という本文が表示されます。

プッシュ通知には最大 5 件のコミットの概要が並びます。同じプルリクエスト、Issue、リリース、実行への更新には同じ通知 ID が使われます。特定のジョブの失敗を通知するには、条件付きの [GitHub Actions ステップ](/ja/docs/ci/)を使い、同じイベントの二重通知を避けます。

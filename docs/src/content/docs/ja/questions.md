---
title: スクリプトから質問を送る
description: 選択肢をスマートフォンに送り、最初の回答、回答期限、パスキーの検証状態を HTTP で取得します。
---

たとえば、プレビュー用スクリプトを一時停止し、どのレイアウトを確認するか質問できます。MCP クライアントから使う場合は [`ask_human`](/ja/docs/agents/) を利用します。

## 選択肢を送信する

[管理画面](/ja/docs/console/)でデバイスグループ `reviewers` を作り、まずは自分のテスト用デバイス 1 台だけを入れます。条件を満たす宛先なら誰でも回答できます。**最初の有効な回答が採用されます。**

Bash と `curl`、`jq` を使います。`BIUBIUBIU_URL` にインスタンスの URL（例 `https://push.example.com`）、`BIUBIUBIU_TOKEN` に `send` スコープの API トークンを設定します。以下の 2 つのコードを順に 1 つの Bash スクリプトに保存して実行します。

```bash
set -euo pipefail
: "${BIUBIUBIU_URL:?}" "${BIUBIUBIU_TOKEN:?}"
response=$(curl -fsS "${BIUBIUBIU_URL%/}/api/send" \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"title":"Preview ready","body":"Which layout should we review?",
       "choices":["Compact","Wide"],"answerWithin":600,"toGroup":"reviewers","allowMultiple":true}')
message_id=$(jq -er 'select(.sent > 0) | .messageId' <<<"$response")
echo "$message_id"
```

プッシュサービスが少なくとも 1 件の配信を受理した場合に限り、スクリプトがレスポンスの `messageId` を出力します。何も表示されない場合は、グループの所属、デバイスの状態、配信履歴を確認します。通知の `id` を自分で指定した場合も、回答の取得にはこの `messageId` を使います。

## スマートフォンで回答し、結果を読む

通知をタップして **Compact** または **Wide** を選びます。次のリクエストを先に実行し、レスポンスを待つ間に回答することもできます。

```bash
curl -fsS "${BIUBIUBIU_URL%/}/api/questions/$message_id?wait=30" \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" |
  jq '.question | {answered, answer, expired, verified, deadlineAt}'
```

| レスポンス | 次の操作 |
| --- | --- |
| `answered: true` | `answer` を読みます。値の例は `"Wide"` です。 |
| `answered: false` かつ `expired: false` | 質問は再送せず、同じ ID で再度問い合わせます。 |
| `expired: true` で回答なし | 待機を終了し、未回答として処理します。 |
| HTTP `404` | ID を確認し、質問に使用したトークンで再試行します。別の通常の送信トークンでは回答を読めません。 |

`wait=30` はこの HTTP リクエストの待機時間を 30 秒（最大 60 秒）に設定します。`answerWithin=600` は宛先が回答できる時間を 10 分に設定します。個々の問い合わせは、質問の受付中でも終了することがあります。

## 自由入力またはパスキーを使う

- `"allowText": true` を指定すると、`choices` の有無にかかわらず最大 1,000 文字の自由入力を受け付けます。
- マルチユーザーモードでは個人の設定で、マスターキーモードでは管理画面の**設定 → パスキー**でパスキーを登録します。`"requirePasskey": true` はすべての回答、`"requirePasskey": ["Wide"]` は指定した選択肢を保護します。
- 保護された回答では回答の値と `verified: true` を確認します。エラー、タイムアウト、未回答は承認として扱わないでください。

詳細は [API リファレンス](/ja/docs/api/#質問)の質問に関する項目を参照してください。

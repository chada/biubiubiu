---
title: 開発者向けイベント
description: 繰り返し発生するイベントをまとめ、重要度を記録し、不要なアラートを抑制します。
---

イベントは、任意の構造化データを付加できる通常の biubiubiu メッセージです（`0016_event_metadata.sql`）。

## イベントを送信する

```bash
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <SEND_TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Build failed","body":"Checkout test failed","source":"github-actions","severity":"error","fingerprint":"checkout-test","group":"my-app","data":{"run":42,"branch":"main"}}'
```

| フィールド | 意味 | 制約 |
| --- | --- | --- |
| `source` | 送信元やアプリのラベル。認証や権限の判定には使いません。 | 前後の空白を除いて最大 100 コードポイント |
| `severity` | `info`、`success`、`warning`、`error`、`critical` | 小文字の完全一致。通知の `level` とは別の項目です。 |
| `fingerprint` | 繰り返しをまとめるための識別子 | 前後の空白を除いて最大 200 コードポイント |
| `data` | 構造化された JSON オブジェクト。アーカイブのみに保存し、JSON 文字列として返します。 | UTF-8 で最大 16 KiB、ネストは最大 64 階層 |

## 繰り返しの集約と通知の置き換え

- 所有者の名前空間と `source` が同じで、`fingerprint` が一致する場合、各イベントを保存したまま一覧で 1 行にまとめられます（`aggregation: {count, first_seen, last_seen}`）。質問や暗号化メッセージは集約の対象外です。
- 同じ `id` で送ると、前の通知とアーカイブの行が置き換わります。

## イベントを取得する

`GET /api/messages`（`read` スコープ）と `GET /api/me/messages`（デバイスシークレット。マルチユーザーモードでは所有者のアプリセッションも必要）で以下を指定できます。

- `source`、`severity`、`fingerprint` は完全一致です。`silenced=true|false`、`grouped=true|false`、`occurrencesOf=<messageId>` も使えます。
- `group`、`q`、`since`（この時刻を含む、ミリ秒）、`until`（この時刻を含まない、ミリ秒）、`limit`、`cursor`、`before` を指定できます。`q` はタイトル、サブタイトル、本文、`source`、`fingerprint`、`data` を大文字と小文字を区別せず部分一致で検索します。`%` と `_` は文字として扱い、3 文字以上の検索は FTS5 のトライグラムで高速化します。
- `/api/me/messages` の `open=1` は、自由入力のみの質問も含め、未回答で期限内の質問を取得します。

MCP では `read` スコープで `search_messages`、`get_message`、`get_message_group`、`list_messages` を利用できます。

## イベントを抑制する

管理者は**管理画面 → 設定**または `/api/silences`（`GET`、`POST` → `201`、`DELETE /:id`）でインスタンス全体の抑制ルールを最大 100 件まで管理できます。

```json
{"field":"fingerprint","value":"checkout-test","source":"github-actions"}
```

`field` は `source`、`fingerprint`、`severity` のいずれかです。前後の空白を除いた上で、大文字と小文字を区別して完全一致を判定します。任意で `source` で絞り込めます。条件に合ったイベントは、予約送信や以後の再通知も含めプッシュされず、アーカイブには保存されます。配信履歴には `silence:<ruleId>` とともに `skipped` が記録され、対象の受信箱にはイベントが表示されます。質問や暗号化されたメッセージにはイベント抑制が適用されません。デバイスのカテゴリ別ミュートは引き続き有効です。

## プライバシーと制約

`data` 内で `password`、`password_confirmation`、`secret`、`token`、`access_token`、`refresh_token`、`api_key`、`authorization`、`cookie`、`set-cookie`、`private_key` に一致するキーの値は、ネスト内も含めて `[REDACTED]` に置き換えられます。照合では大文字と小文字を区別せず、`-` と `_` を同じものとして扱います。自由入力の項目にはマスキングは行われません。`ciphertext` を指定すると、平文のイベントメタデータは破棄されます。

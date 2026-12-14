---
title: GitHub Actions の失敗を通知する
description: CI の失敗を当番のデバイスに通知し、実行へのリンクを添え、リポジトリ、ジョブ、ブランチごとに繰り返しをまとめます。
---

失敗した実行へのリンクを付けてアラートを送信します。標準の GitHub イベントだけで十分な場合は、後述の Webhook を利用できます。

## 宛先を準備する

1. [管理画面](/ja/docs/console/)でデバイスグループ `on-call` を作り、テスト用デバイスを追加します。そのデバイスでカテゴリ `ci` がミュートされていないか確認します。
2. このリポジトリ専用の API トークンを `send` スコープで作成します。
3. リポジトリの Actions 設定に、インスタンスの URL（例 `https://push.example.com`）を変数 `BIUBIUBIU_URL`、トークンをシークレット `BIUBIUBIU_TOKEN` として保存します。信頼できるワークフローだけにトークンを渡します。グループの指定によってインスタンス全体で使えるトークンの権限が制限されることはありません。

## 失敗時に送信する

監視するジョブの `steps` 一覧の末尾に、次のステップを追加します。他の `- name` 項目と同じ深さに揃えます。ランナーには Bash、curl、jq が必要です。この条件では `push` イベントで失敗した場合のみ実行され、プルリクエストや成功したジョブでは実行されません。

```yaml
- name: Notify on failure
  if: failure() && github.event_name == 'push'
  shell: bash
  env:
    PUSH_URL: ${{ vars.BIUBIUBIU_URL }}
    PUSH_TOKEN: ${{ secrets.BIUBIUBIU_TOKEN }}
  run: |
    set -euo pipefail
    : "${PUSH_URL:?}" "${PUSH_TOKEN:?}"
    jq -n \
      --arg repo "$GITHUB_REPOSITORY" \
      --arg job "$GITHUB_JOB" \
      --arg ref "$GITHUB_REF_NAME" \
      --arg url "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID" \
      '{title: ($repo + " · CI failed"), body: ($job + " · " + $ref),
        url: $url, source: "github-actions", severity: "error",
        fingerprint: ([$repo, $job, $ref] | join(":")),
        group: "ci", toGroup: "on-call"}' |
      curl -fsS --max-time 15 "${PUSH_URL%/}/api/send" \
        -H "Authorization: Bearer $PUSH_TOKEN" \
        -H 'Content-Type: application/json' --data-binary @- |
      jq -e '{sent, failed, skipped} | ., (.sent > 0)'
```

テスト用ブランチで、通知ステップの直前に `run: exit 1` を一時的に追加します。プッシュして通知から正しい実行が開くことを確認したら、テストステップを削除します。ログの `sent` はプッシュサービスが受理した件数です。0 件の場合はグループの所属、ミュート、[配信履歴](/ja/docs/console/)を確認します。

| フィールド | 動作 |
| --- | --- |
| `toGroup` | `on-call` のデバイスを対象にします。インスタンス全体で使えるトークンで宛先をすべて省略すると、全デバイスに送信される場合があります。 |
| `group` | メッセージを `ci` に分類し、受信箱の絞り込みやデバイスごとのミュートに使います。 |
| `source` と `fingerprint` | 同じ所有者の名前空間内で、リポジトリ、ジョブ、ブランチが同じ失敗をまとめ、個々の記録は保持します。複数のワークフローでジョブ名が同じ場合は、ワークフロー名も含めます。 |
| `severity` | イベントの重要度を示します。通知の動作は別の `level` フィールドで指定します。 |

## GitHub Webhook を使う

詳しい手順は [GitHub Webhook の設定と接続テスト](/ja/docs/integrations/github/)を参照してください。

GitHub の通常のプッシュ、Issue、プルリクエスト、ワークフローイベントを受け取るには、`https://push.example.com/<deviceKey>?template=github` へ JSON を POST するよう設定します。必要なイベントだけを購読します。テンプレートは `X-GitHub-Event` を読み取り、同じ実行の以前の更新を置き換えられます。同じ失敗を両方の方法から通知する必要はありません。

URL を知っている人は誰でもそのデバイスに送信できるため、秘密にしてください。カスタムヘッダーを設定できる送信元では Bearer トークンも利用できます。

## カスタム JSON を通知に変換する

この例では `{{job.name}}` をタイトル、`{{job.status}}` を本文に割り当てています。波括弧は URL エンコード済みです。ホスト名を置き換えてトークンの環境変数を設定すると、タイトルが **backup**、本文が **failed** の通知が届きます。

```bash
curl -fsS 'https://push.example.com/api/send?template=custom&toGroup=on-call&group=ci&title=%7B%7Bjob.name%7D%7D&body=%7B%7Bjob.status%7D%7D' \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"job":{"name":"backup","status":"failed"}}'
```

テンプレートを指定したリクエストでは、クエリパラメーターで宛先を選び、JSON 本文の値でプレースホルダーを埋めます。値がない場合は空文字になります。[API リファレンス](/ja/docs/api/#webhook-テンプレート)の Webhook テンプレートと[開発者向けイベント](/ja/docs/events/)を参照してください。

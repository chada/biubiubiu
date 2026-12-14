---
title: ウェブインストーラー
description: ブラウザーで biubiubiu インスタンスを作成、更新、復旧します。
---
信頼できるデバイスで[インストーラーを開いてください](/deploy/?lang=ja)。workers.dev 上の個人用インスタンスは無料プランで運用できます。アクセスが制限されている場合やコードを変更したい場合は、[GitHub のフォークからデプロイ](/ja/docs/deployment/#手動デプロイ)できます。

ヘッダーで English、简体中文、日本語、한국어、Español を選べます。言語を変更しても、現在の手順と入力内容は保持されます。認可前であれば、完了済みの手順に戻ってデプロイ先を変更できます。認可後に別のアカウントを選ぶには、**最初からやり直す**を使用します。

## ログイン方式を選ぶ

新規作成では、Cloudflare のアカウント ID を入力するときに**ログイン方式**を選びます。どちらの方式でも、生成された `MASTER_KEY` を保存してください。

| 方式 | 用途 | 初回ログイン |
| --- | --- | --- |
| **個人モード**（デフォルト） | 1 人で 1 台以上のデバイスを使用する場合。無料プランで利用できます。 | `/admin` でマスターキーを入力します。 |
| **マルチユーザーモード** | アカウント、受信箱、個人用の送信トークンをユーザーごとに分ける場合。Workers Paid が必要です。 | **管理画面を開く**を選び、`/admin` でマスターキーを入力して最初の管理者を作成します。 |

**マルチユーザーモード**を選ぶ前に、デプロイ先のアカウントのプランを確認してください。インストーラーはプランの確認や購入を行いません。管理画面のボタンは `/admin` を開き、アドレスをコピーする操作ではデバイスから開くインスタンスのルート URL がコピーされます。

## インストール

1. Cloudflare にログインし、必要に応じて **Workers & Pages** で workers.dev のサブドメインを設定します。デプロイ先の[アカウント ID](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/) をコピーします。
2. **新規作成**を選び、ID を貼り付けてログイン方式を選択し、生成された Worker 名を控えます。同じアカウントで認可します。Workers Scripts と D1 への書き込み権限は、認可したアカウントの他のリソースにも影響し得ます。同意内容を確認してください。専用アカウントを使えば影響範囲を絞れます。使用量と割り当てはご自身のアカウントで管理します。
3. アカウント、ログイン方式、Worker、データベースを確認します。確定の前に、生成されたマスターキーをパスワード管理ツールに保存します。紛失した場合は Worker の設定で `MASTER_KEY` シークレットを置き換えます。既存のキーや Cloudflare API トークンをインストーラーに貼り付けないでください。
4. タブは開いたままにします。Cloudflare が公開リクエストを受理し DNS に反映されたら、URL を開きます。前述の手順で初回ログインを済ませ、デバイスで通知を有効にして配信を確認します。デバイスへの配信と Cron の実行は公開後に個別に確認します。試行後は [OAuth アクセス権を確認または取り消す](https://dash.cloudflare.com/?to=/profile/access-management/authorization)ことができます。

## インスタンスのモードを確認する

インスタンスの `/api/account/mode`（例 `https://push.example.com/api/account/mode`）を開きます。マスターキーは不要で、設定の読み取りだけを行うエンドポイントです。

- `"mode": "master"` は個人モードです。
- `"mode": "accounts"` はマルチユーザーモードです。`hasUsers` が false の場合は、`/admin` を開き、元のマスターキーで最初の管理者を作成します。`emailEnabled` が false の場合も、リンクやコードで招待できます。

ログイン方式の選択欄がなければ、**新規作成**を選んだことと、インストーラーのバージョンを確認してください。古いインストーラーは個人モードのインスタンスのみ作成できる場合があります。

## 更新と復旧

更新時は現在のログイン方式を引き継ぎます。インストーラーで作成したインスタンスは、`AUTH_MODE` が未設定、または `master` なら個人モード、`accounts` ならマルチユーザーモードのままです。更新中の方式変更はできません。初回デプロイが Worker のアップロード後に止まった場合は、更新後に元のマスターキーでセットアップを完了します。

Cloudflare ダッシュボードで `AUTH_MODE` を変更した場合は、デプロイの完了を待ち、ログイン方式を確認してから更新を開始してください。更新中に変更すると、設定が上書きされることがあります。

ウェブサイトの各リリースには、そのコミット時点の汎用アプリが含まれます。表示されたバージョンとコミットの短縮 ID を、取り込みたい変更と照合してください。利用者のインスタンスは自動更新されません。D1 をバックアップし、UTC 時刻、現在の Worker バージョン、スケジュールを控えます。次に **既存のサービスを更新**を選び、既存 Worker の名前を入力します。認可後にバックアップを確認します。デプロイは 1 回ずつ行い、毎回認可してください。インストーラーは識別マーカー、シークレットのバインディング、D1 の ID と名前、マイグレーションの履歴を検証します。既存の D1（生成済み VAPID キーを含む）と `MASTER_KEY` を引き継ぎ、保留中のマイグレーションを適用し、アプリとスケジュールを置き換えて workers.dev を有効にします。独自の追加バインディングや無効なモード値がある場合、または Git を使って導入した場合は、[手動デプロイ](/ja/docs/deployment/#手動デプロイ)を使用します。コードや設定に直接加えた変更は、更新で上書きされることがあります。

リクエストが失敗しても、リソースが変更されている可能性があります。サービスをまたぐトランザクションや自動削除はありません。

- **認可、ドメイン、インスタンスの識別に関するエラー**では、アカウント、付与された権限、workers.dev の登録、インスタンス名を確認します。キャンセルした場合、コードの期限が切れた場合、サイトのビルドが変わった場合は、最初からやり直します。
- **アップロード、割り当て、接続のエラー**では、先に Workers & Pages と D1 を確認します。未使用の新しいデータベースだけが残っているなら、名前と内容を確認してから手動で削除します。新規作成には新しい名前が割り当てられます。Worker がすでに存在する場合は、バインディングを確認してから **既存のサービスを更新**を使用します。
- **マイグレーションの失敗**では、データベースを確認し、D1 コンソールで `SELECT * FROM d1_migrations ORDER BY id` を実行します。各ファイルと対応する履歴の追加はまとめて送信されます。再試行前にスキーマを確認します。ファイルが一部だけ適用された場合や履歴に差異がある場合は、そこで停止します。必要に応じてエクスポートまたは [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) から復元します。復元時には、その時点より新しい書き込みが失われる場合があります。
- **Worker のアップロード後にスケジュール設定や公開に失敗した場合**は、Cron トリガーと workers.dev の設定を確認してから更新を再試行します。互換性のないリリースを取り消す場合は、Durable Object のマイグレーションを含む [Worker のロールバックの制約](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)を確認します。互換性のあるデータベースを別に復元し、スケジュールとドメインを再確認します。

## サイト管理者向けの有効化手順

必要な設定がない状態では、インストーラーは利用できません。ウェブページに Cloudflare API トークンや OAuth シークレットを埋め込まないでください。

1. 管理者、または OAuth Client Write 権限を持つメンバーとして、[Manage Account → OAuth clients](https://dash.cloudflare.com/?to=/:account/oauth-clients) を開きます。名前、ロゴ、クライアント URL `https://biubiubiu.app`、完全一致のリダイレクト URI `https://biubiubiu.app/deploy/callback`、PKCE 付きの認可コード、トークン認証 **none** を指定して[非公開クライアントを作成](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/)します。コードの交換はサイトの Worker がサーバー側で行うため、CORS の許可は不要です。
2. 必要な **Workers Scripts Write**（[アップロード](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/update/)、[アセット](https://developers.cloudflare.com/workers/static-assets/direct-upload/)、[サブドメイン](https://developers.cloudflare.com/api/workers/subdomains/methods/get/)、[Cron](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/schedules/methods/update/)）と **D1 Write**（[作成](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/create/)、[クエリ](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/)）のみを選びます。実際のスコープ ID 2 つをクライアントか[スコープ一覧](https://developers.cloudflare.com/api/resources/iam/subresources/oauth_scopes/methods/list/)からコピーします。ダッシュボードの **Workers → Edit** は Workers Editor（`workers-scripts.edit`）を選択します。必要な権限を選べない場合は、OAuth Client Write 権限で [Update OAuth Client](https://developers.cloudflare.com/api/iam/oauth-clients/methods/update/) を使い、次に示す 2 つのスコープを設定します。アカウントの一覧取得、DNS、ゾーン、Git、ユーザープロフィール、オフラインアクセスの権限は不要です。
3. **biubiubiu-site** の **Settings → Variables and Secrets** で、`WIZARD_OAUTH` というテキストシークレットを JSON `{"client":"<client ID>","scopes":["workers-scripts.write","d1.write"]}` で設定します。公開可能な設定をリポジトリとは別に管理できます。このバインディングを削除すると新規リクエストを無効化できます。`/deploy/*` はアクセス解析、キャッシュ、リクエスト本文のキャプチャ、URL クエリのログ収集から除外します。コールバック URL には一時的にワンタイムコードが含まれます。
4. 公開前に非公開で動作を検証します。Cron トリガー 2 つと D1 データベース 1 つを追加できる隔離されたアカウントを使います。数 MB のパッケージ、マイグレーションごとに 1 回のクエリ、必要に応じてファイルごとに 1 回のアップロードを見込み、サイトの CPU、メモリー、サブリクエスト枠を確保します。キャンセル、新規作成、実際のプッシュ配信と予約送信、既存データを含む更新、認可の取り消し、復旧をテストしてください。アップロードしたモジュールの依存関係、D1 トリガー、静的アセットの Content-Type を確認します。確認後はテスト用のリソースを削除します。
5. `cloudflare_oauth_client_publisher=` を含め、指定された DNS TXT の値をそのまま使ってクライアントのドメイン検証を完了します。非公開でのテストとレビューが成功したら、クライアントメニューから公開します。**この公開範囲の変更は元に戻せません。** 公開後、`WIZARD_OAUTH` の JSON に `"visibility":"public"` を追加して非公開テストの案内を消します。別のアカウントから認可を確認します。

## ローカルでの検証

リポジトリのルートで `npm ci`、`npm ci --prefix docs`、`npm run site:prepare` の順に実行します。これにより汎用設定を使ってビルドし、公開パッケージを組み立て、模擬 HTTP レスポンスとローカル SQLite 上の実際のマイグレーションでハンドラーを検証します。`npm run site:dev` で利用不可の状態を確認できます。インストールのリクエストは本番サイトのオリジンからのみ受理されます。実際の OAuth や Cloudflare との互換性は、本番環境で別途検証します。

サイトのワークフローはデプロイ用の認証情報がなくてもビルドします。アプリのパッケージには Worker モジュール、公開アセット、SQL、および許可リストで指定されたランタイム設定が含まれます。アプリを変更する前に、新規バインディング、アセットの種類、Durable Object のマイグレーションを確認してください。インストーラーが実装する Durable Object のマイグレーションは `QuestionWaiter` の v1 のみです。

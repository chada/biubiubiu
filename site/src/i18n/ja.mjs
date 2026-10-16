export default {
  meta: {
    title: 'biubiubiu: Cloudflare で動くセルフホスト型 Web Push',
    description:
      'スクリプト、cron ジョブ、CI、AI エージェントから HTTP リクエスト 1 本でプッシュ通知を送信。Cloudflare Workers と D1 でセルフホストでき、Bark 互換、AI エージェント向けの MCP サーバーも内蔵。',
  },
  nav: { features: '機能', agents: 'AI エージェント', bark: 'Bark', docs: 'ドキュメント', github: 'GitHub' },
  hero: {
    badge: 'オープンソース · MIT · Cloudflare で動作',
    title: 'あらゆる場所から、<span class="accent">スマホへ直接プッシュ。</span>',
    lede:
      'biubiubiu は Cloudflare Workers と D1 で動く、軽量なセルフホスト型 Web Push サーバーです。スクリプト、cron ジョブ、CI、AI エージェントから HTTP リクエストを 1 本送るだけでスマホに通知が届きます。サーバーの保守も、ネイティブアプリのインストールも不要です。',
    deploy: 'Cloudflare にデプロイ',
    github: 'GitHub で見る',
    note: '約 1 分でデプロイ完了。無料プランでも利用できます。',
  },
  mock: {
    now: '今',
    ago: '12 分前',
    q_title: 'v2.3.1 をデプロイしますか？',
    q_body: 'ステージングは正常です。142 件のテストが成功。本番に出しますか？',
    q_choices: ['リリース', '保留'],
    n_title: 'Claude の作業が完了',
    n_body: 'biubiubiu での作業が終わりました。あなたの番です。',
    date: '10月16日 金曜日',
  },
  send: {
    eyebrow: '1 行で送信',
    title: 'HTTP リクエストを送れるなら、あなたに届けられる。',
    lede:
      'ちょっとした通知なら URL にデバイスキーを入れるだけ。JSON API ではトークン、デバイスグループ、Markdown、予約配信、エンドツーエンド暗号化、回答ボタン付きの質問が使えます。',
    c1: 'デバイスキーで手軽に GET',
    c2: 'API トークンで全デバイスに JSON を送信',
    c3: '質問を送って回答を待つ',
  },
  features: {
    eyebrow: '機能',
    title: '小さなサーバーに、必要なものはすべて。',
    items: [
      { t: '全プラットフォーム対応', d: 'iOS 16.4+（ホーム画面の Web アプリ）、Android、主要デスクトップブラウザ。アプリストアは不要です。' },
      { t: 'デバイス別のキー', d: 'デバイスごとに失効可能なキーを発行。スクリプト用のスコープ付き API トークンと、全体を管理するマスターキー。' },
      { t: '柔軟な宛先指定', d: '全体配信、デバイスグループ指定、特定デバイスへの個別送信に対応。' },
      { t: 'メッセージセンター', d: 'すべてのプッシュを保存。Markdown 描画、カテゴリ絞り込み、未読バッジ、TTL 有効期限に対応。' },
      { t: 'その場で上書き更新', d: '同じ <code>id</code> を使えば、通知を積み重ねずに既存の通知を更新。ビルド進捗の表示に最適です。' },
      { t: '予約配信', d: '<code>scheduledAt</code> を指定してキューに追加すると、毎分実行される cron が時間どおりに配信します。' },
      { t: 'エンドツーエンド暗号化', d: 'Bark 互換の AES-CBC ペイロードを端末側で復号。サーバーが見るのは暗号文だけです。' },
      { t: '信頼性の高い配信', d: '自動リトライ、失効した購読の整理、購読の自己修復、デバイス別の配信ログ。' },
    ],
  },
  agents: {
    eyebrow: 'AI エージェントのために',
    title: 'ターミナルから離れても大丈夫。エージェントが呼んでくれます。',
    lede:
      'コーディングエージェントは、あなたが席を外している間に作業を終えたり、失敗したり、行き詰まったりします。biubiubiu はエージェントがあなたに連絡する手段と、あなたが答える手段を提供します。',
    mcp_t: 'MCP サーバー',
    mcp_d: '<code>/mcp</code> の Streamable HTTP で、あらゆる MCP クライアントに <code>send_notification</code> ツールを提供。Claude Code にはコマンド 1 つで追加できます。',
    ask_d: 'エージェントが回答ボタン付きの質問を送って待機。ロック画面でボタンをタップすると、ツール呼び出しがその回答を返します。',
    hooks_t: 'スキルとフック',
    hooks_d: 'Agent Skill がいつ通知すべきかをエージェントに教え、Claude Code のフックは停止や権限確認のたびに通知します。',
    cta: 'エージェントを設定する',
  },
  bark: {
    eyebrow: 'Bark 互換',
    title: 'Bark をお使いですか？ショートカットはそのまま使えます。',
    body:
      'biubiubiu は <a href="https://github.com/Finb/Bark">Bark</a> の URL と JSON API のスタイルに準拠しています。サーバーのアドレスと biubiubiu のデバイスキーに差し替えるだけで、既存のクライアント、iOS ショートカット、スクリプトがそのまま動き、Android やデスクトップでも使えるようになります。',
    tribute: 'biubiubiu は Bark に着想を得た、Bark へのオマージュです。@Finb と Bark のコントリビューターの皆さんに感謝します。',
    link: 'Bark 互換エンドポイント',
  },
  accounts: {
    eyebrow: 'オプション',
    title: '家族やチームで 1 台のサーバーを共有。',
    body: 'アカウントモードを有効にすると、各自がメールアドレスとパスワードでサインインし、次のものを利用できます。',
    items: ['招待制で参加者を管理', '自分専用のデバイスと受信箱', 'スクリプト用の個人送信トークン', 'プッシュまたはメールでのパスワードリセット'],
    note: 'アカウントモードには Workers 有料プランが必要です。既定のマスターキーモードは無料プランで動作します。',
    link: 'アカウントの仕組み',
  },
  shots: {
    eyebrow: 'アプリ',
    title: 'ホーム画面に置ける受信箱。',
    items: [
      { img: 'inbox', alt: 'カテゴリで絞り込める 5 件のメッセージが並ぶ biubiubiu の受信箱', cap: 'カテゴリ絞り込みと未読バッジ付きの受信箱' },
      { img: 'question', alt: 'Ship it、Hold、Roll back のボタンが付いたエージェントからの質問', cap: 'エージェントからの質問にワンタップで回答' },
      { img: 'markdown', alt: '箇条書きを含む Markdown で表示された CI のメッセージ', cap: 'Markdown のメッセージを id でその場で更新' },
    ],
  },
  deploy: {
    eyebrow: 'はじめる',
    title: '3 ステップで自分のプッシュサーバーを。',
    steps: [
      { t: 'デプロイ', d: 'ボタンを押すと、リポジトリを GitHub / GitLab にコピーし、D1 データベースの作成、マイグレーション、Worker のデプロイまで行います。' },
      { t: 'マスターキーを設定', d: '管理者パスワード <code>MASTER_KEY</code> を入力します（例: <code>openssl rand -base64 32</code>）。VAPID キーは自動生成されます。' },
      { t: 'スマホで開く', d: 'アプリをホーム画面に追加し、通知を許可して、デバイスキーをコピー。最初の biu を送ってみましょう。' },
    ],
    manual: 'コマンドラインで行いたい場合は<a href="{deployment}">手動デプロイ</a>を参照してください。',
  },
  docs: {
    eyebrow: 'ドキュメント',
    title: 'ドキュメントを読む。',
    items: [
      { key: 'api', t: 'API リファレンス', d: '認証、すべてのエンドポイントとパラメーター、MCP、暗号化。' },
      { key: 'deployment', t: 'デプロイ', d: 'ローカル開発、シークレット、D1、カスタムドメイン、アカウントモード。' },
      { key: 'agents', t: 'AI エージェント', d: 'MCP の設定、通知スキル、Claude Code のフック。' },
      { key: 'platforms', t: 'プラットフォーム別の注意点', d: 'iOS での設定と Web Push の制限。' },
    ],
    readme: '日本語の README を読む',
    note: '詳細なドキュメントは英語です。',
  },
  theme: { label: 'テーマ', system: 'システム', light: 'ライト', dark: 'ダーク' },
  footer: {
    license: 'MIT ライセンス',
    language: '言語',
    copy: 'コピー',
    copied: 'コピーしました',
  },
};

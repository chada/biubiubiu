---
title: AI エージェントで biubiubiu を使う
description: MCP クライアントを接続し、エージェントスキルを導入して、スマートフォンで質問に回答します。
---
すべての例で `https://push.example.com` を使用しています。ご自身のドメインに置き換えてください。

## 認証情報

`send` スコープの API トークンを作成し、`~/.config/biubiubiu/env` に保存します。管理画面の **API トークン**、またはマルチユーザーモードではアプリの **設定 → アカウント → 送信トークン** を使用します。デスクトップの GUI エージェントは `~/.zshrc` を読み込みません。

```bash
mkdir -p ~/.config/biubiubiu
cat > ~/.config/biubiubiu/env <<'EOF'
export BIUBIUBIU_URL="https://push.example.com"
export BIUBIUBIU_TOKEN="bb_…"
EOF
chmod 600 ~/.config/biubiubiu/env
```

*従来の `BIUBIU_URL` / `BIUBIU_TOKEN` から移行する場合は、`perl -pi.bak -e 's/\bBIUBIU_/BIUBIUBIU_/g' ~/.config/biubiubiu/env ~/.claude/hooks/biubiubiu.sh` を実行します。*

## MCP サーバー

エンドポイントは `/mcp` です（Streamable HTTP、[API リファレンス](/ja/docs/api/#mcp)）。デバイスやメッセージを一覧表示または検索するには、`read` スコープを持つインスタンスの API トークンを使用します。個人用の送信トークンにこのスコープは付与できません。

```bash
source ~/.config/biubiubiu/env
claude mcp add --transport http biubiubiu "${BIUBIUBIU_URL%/}/mcp" \
  --header "Authorization: Bearer $BIUBIUBIU_TOKEN"
```

### スマートフォンに質問を送る

通常通知は宛先を省略すると一斉送信されます。空の宛先は無効です。質問には個人用トークンまたは単一のデバイスキーを使用してください。グループや複数のキーには `allowMultiple: true`（MCP では `allow_multiple: true`）が必要です。最初の有効な回答が採用されます。

`ask_human` は選択肢をプッシュ通知で送り、回答を待ちます。`allow_text` を指定すると自由記述が使え、`get_answer` で引き続き回答を待てます。iOS では通知をタップし、アプリ内で回答します。破壊的な操作の承認に Face ID または Touch ID を必須にするには、`require_passkey` に対象の選択肢の一覧または `true` を指定します。パスキーはマルチユーザーモードではアプリの **設定 → パスキー**、個人モードでは管理画面の **設定 → パスキー** から登録します。期限切れや未回答の質問が承認扱いになることはありません。

## エージェントスキル

[`skills/biubiubiu-notify`](https://github.com/chada/biubiubiu/blob/main/skills/biubiubiu-notify/SKILL.md) は、エージェントが通知を送るべき場面と送信方法、`id` を使って既存のステータス通知を更新する方法を定義します。

```bash
npx skills add chada/biubiubiu --skill biubiubiu-notify      # project
npx skills add chada/biubiubiu --skill biubiubiu-notify -g   # global
# or copy manually:
cp -r skills/biubiubiu-notify ~/.claude/skills/
```

## Claude Code のフック

以下を `~/.claude/hooks/biubiubiu.sh` として保存し、`chmod +x` で実行可能にしてください。`jq` と `curl` が必要です。`Stop` と `Notification` で通知し、同一セッションでは `id: "claude-$session"` を再利用します。

```bash
#!/usr/bin/env bash
[ -f "$HOME/.config/biubiubiu/env" ] && . "$HOME/.config/biubiubiu/env"
[ -n "$BIUBIUBIU_URL" ] && [ -n "$BIUBIUBIU_TOKEN" ] || exit 0

input=$(cat)
event=$(jq -r '.hook_event_name' <<<"$input")
cwd=$(jq -r '.cwd' <<<"$input")
project=$(basename "$cwd")
session=$(jq -r '.session_id' <<<"$input")
transcript=$(jq -r '.transcript_path // empty' <<<"$input")
branch=$(git -C "$cwd" branch --show-current 2>/dev/null)
where=$project${branch:+ ($branch)}

prompt=""
if [ -f "$transcript" ]; then
  prompt=$(jq -rs '[.[] | select(.type=="user" and (.isMeta|not) and (.isSidechain|not))
    | .message.content
    | if type=="string" then . else (map(select(.type=="text").text) | join("\n")) end
    | select(length > 0 and (startswith("<") | not))] | last // ""' "$transcript" 2>/dev/null)
fi
squash() { jq -Rrs --argjson n "$1" 'gsub("\\s+"; " ") | ltrimstr(" ") | rtrimstr(" ")
  | if length > $n then .[:$n] + "…" else . end'; }
prompt=$(squash 80 <<<"$prompt")
plain() { sed -E 's/!?\[([^]]*)\]\([^)]*\)/\1/g; s/[`*]//g; s/^[[:space:]]*(#+|>|[-+]) //' | squash 240; }

markdown=""
case "$event" in
  Stop)
    reply=$(jq -r '.last_assistant_message // empty' <<<"$input")
    if [ -z "$reply" ] && [ -f "$transcript" ]; then
      reply=$(jq -rs '[.[] | select(.type=="assistant" and (.isSidechain|not))
        | .message.content[]? | select(.type=="text").text] | last // ""' "$transcript" 2>/dev/null)
    fi
    title="✅ Claude finished · $where"
    body=$(plain <<<"$reply")
    [ -n "$body" ] || body="Done in $project. Your turn."
    markdown=$reply
    level="active" ;;
  Notification)
    [ "$(jq -r '.notification_type // empty' <<<"$input")" = permission_prompt ] &&
      [ -n "$(ls "${TMPDIR:-/tmp}/biubiubiu-claude/$session" 2>/dev/null)" ] && exit 0
    title="🙋 Claude needs you · $where"
    body=$(jq -r '.message // "Waiting for your input."' <<<"$input")
    level="timeSensitive" ;;
  *) exit 0 ;;
esac

jq -n --arg title "$title" --arg subtitle "${prompt:+↳ $prompt}" --arg body "$body" \
  --arg markdown "$markdown" --arg group "$project" --arg id "claude-$session" --arg level "$level" \
  '{title: $title, body: $body, group: $group, id: $id, level: $level}
   + (if $subtitle != "" then {subtitle: $subtitle} else {} end)
   + (if $markdown != "" then {markdown: $markdown} else {} end)' |
  curl -sS --max-time 5 -o /dev/null -X POST "$BIUBIUBIU_URL/api/send" \
    -H "Authorization: Bearer $BIUBIUBIU_TOKEN" -H "Content-Type: application/json" --data-binary @- || true
exit 0
```

`~/.claude/settings.json` に登録します。

```json
{
  "hooks": {
    "Stop": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu.sh" }] }],
    "Notification": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu.sh" }] }]
  }
}
```

テストするには `echo '{"hook_event_name":"Stop","cwd":"'"$PWD"'","session_id":"test"}' | ~/.claude/hooks/biubiubiu.sh` を実行します。

## スマートフォンから Claude Code に回答する

[`hooks/claude-code/biubiubiu-approve.sh`](https://github.com/chada/biubiubiu/blob/main/hooks/claude-code/biubiubiu-approve.sh) は、`PermissionRequest`、`AskUserQuestion`、`ExitPlanMode` を `BIUBIUBIU_ASK_AFTER` 秒後（デフォルトは `10`）にスマートフォンへ[質問](/ja/docs/api/#質問)として転送します。端末とスマートフォンのうち、先に回答した方が採用され、もう一方の質問が取り下げられます。

```bash
curl -fsSL https://raw.githubusercontent.com/chada/biubiubiu/main/hooks/claude-code/biubiubiu-approve.sh -o ~/.claude/hooks/biubiubiu-approve.sh
chmod +x ~/.claude/hooks/biubiubiu-approve.sh
```

`~/.claude/settings.json` に登録します。

```json
{
  "hooks": {
    "PermissionRequest": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "timeout": 1900 }] }],
    "PostToolUse": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "async": true }] }],
    "PostToolUseFailure": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "async": true }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "async": true }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "async": true }] }],
    "SessionEnd": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "async": true }] }]
  }
}
```

`~/.config/biubiubiu/env` に次の環境変数を任意で設定できます。

| 変数 | デフォルト | 効果 |
| --- | --- | --- |
| `BIUBIUBIU_ASK_AFTER` | `10` | プッシュ通知を送るまでの秒数（`0` は即時） |
| `BIUBIUBIU_ASK_TIMEOUT` | `1800` | 質問の有効期間（秒）。フックの `timeout` はこれより大きく設定します |
| `BIUBIUBIU_ASK_PASSKEY` | 未設定 | `1` を指定すると **許可** と **常に許可** にパスキーが必要になります。**拒否** は引き続き 1 タップで行えます |

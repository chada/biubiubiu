# Using biubiubiu with AI agents

[← Back to README](../README.md)

- [Credentials](#credentials) · [MCP server](#mcp-server) · [Agent skill](#agent-skill) · [Claude Code hooks](#claude-code-hooks) · [Answering Claude Code from your phone](#answering-claude-code-from-your-phone)

All examples use `https://push.example.com`; replace with your domain.

## Credentials

Create a `send`-scoped API token (**API tokens**, or **Settings → Account → Send tokens** in accounts mode) and store it in `~/.config/biubiubiu/env` (desktop GUI agents don't load `~/.zshrc`):

```bash
mkdir -p ~/.config/biubiubiu
cat > ~/.config/biubiubiu/env <<'EOF'
export BIUBIUBIU_URL="https://push.example.com"
export BIUBIUBIU_TOKEN="bb_…"
EOF
chmod 600 ~/.config/biubiubiu/env
```

*(If migrating from older `BIUBIU_URL`/`BIUBIU_TOKEN`: `perl -pi.bak -e 's/\bBIUBIU_/BIUBIUBIU_/g' ~/.config/biubiubiu/env ~/.claude/hooks/biubiubiu.sh`.)*

## MCP server

Endpoint: `/mcp` (Streamable HTTP, [API reference](api.md#mcp)). To list or search devices or messages, use an instance API token with `read` access. Personal send tokens cannot be granted this scope.

```bash
source ~/.config/biubiubiu/env
claude mcp add --transport http biubiubiu "${BIUBIUBIU_URL%/}/mcp" \
  --header "Authorization: Bearer $BIUBIUBIU_TOKEN"
```

### Asking you from your phone

Use a personal token or pass one device key in `device_keys`. For a specific group or several keys set `allow_multiple: true` only when everyone in that audience may approve. Stop if a required passkey is unavailable.

`ask_human` pushes choices (and optional `allow_text` free-text replies) and waits for your response (`get_answer` continues waiting). On iOS, tap the notification to answer in-app. Add `require_passkey` (list of choices or `true`) so destructive approvals require Face ID / Touch ID (enroll in **Settings → Passkeys** in the app for multi-user mode or in the dashboard for personal mode). Expired or unanswered questions are never treated as approved.

## Agent skill

[`skills/biubiubiu-notify`](../skills/biubiubiu-notify/SKILL.md) teaches agents when/how to notify and replace status notifications via `id`:

```bash
npx skills add chada/biubiubiu --skill biubiubiu-notify      # project
npx skills add chada/biubiubiu --skill biubiubiu-notify -g   # global
# or copy manually:
cp -r skills/biubiubiu-notify ~/.claude/skills/
```

## Claude Code hooks

Save as `~/.claude/hooks/biubiubiu.sh` (`chmod +x`, requires `jq` and `curl`) to notify on `Stop` and `Notification` (reusing `id: "claude-$session"` per session):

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

Register in `~/.claude/settings.json`:

```json
{
  "hooks": {
    "Stop": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu.sh" }] }],
    "Notification": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu.sh" }] }]
  }
}
```

Test: `echo '{"hook_event_name":"Stop","cwd":"'"$PWD"'","session_id":"test"}' | ~/.claude/hooks/biubiubiu.sh`.

## Answering Claude Code from your phone

[`hooks/claude-code/biubiubiu-approve.sh`](../hooks/claude-code/biubiubiu-approve.sh) forwards `PermissionRequest`, `AskUserQuestion`, and `ExitPlanMode` to your phone as [questions](api.md#questions) (after `BIUBIUBIU_ASK_AFTER` seconds, default `10`). Whichever side (terminal or phone) answers first wins and withdraws the other.

```bash
curl -fsSL https://raw.githubusercontent.com/chada/biubiubiu/main/hooks/claude-code/biubiubiu-approve.sh -o ~/.claude/hooks/biubiubiu-approve.sh
chmod +x ~/.claude/hooks/biubiubiu-approve.sh
```

Register in `~/.claude/settings.json`:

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

Optional env vars in `~/.config/biubiubiu/env`:

| Variable | Default | Effect |
| --- | --- | --- |
| `BIUBIUBIU_ASK_DEVICE_KEY` | unset | Required for instance credentials. Omit only with a personal token. |
| `BIUBIUBIU_ASK_AFTER` | `10` | Seconds before pushing (`0` = immediate) |
| `BIUBIUBIU_ASK_TIMEOUT` | `1800` | Question lifetime in seconds (keep hook `timeout` above this) |
| `BIUBIUBIU_ASK_PASSKEY` | unset | `1` requires passkey for **Allow** / **Allow always**; **Deny** stays one tap |

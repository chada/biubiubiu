---
title: 与 AI 智能体一起使用
description: 通过 MCP、智能体技能和 Claude Code 钩子发送通知，并在手机上回答提问。
---

示例使用 `https://push.example.com`，请替换为你自己的域名。

## 凭据

在 **API 令牌**页面创建具有 `send` 权限的 API 令牌。启用账户模式时，请使用**设置 → 账号 → 发送令牌**。将凭据保存到 `~/.config/biubiubiu/env`，因为通过桌面图形界面运行的智能体不会加载 `~/.zshrc`。

```bash
mkdir -p ~/.config/biubiubiu
cat > ~/.config/biubiubiu/env <<'EOF'
export BIUBIUBIU_URL="https://push.example.com"
export BIUBIUBIU_TOKEN="bb_…"
EOF
chmod 600 ~/.config/biubiubiu/env
```

*如果要从旧变量 `BIUBIU_URL` 和 `BIUBIU_TOKEN` 迁移，可以运行 `perl -pi.bak -e 's/\bBIUBIU_/BIUBIUBIU_/g' ~/.config/biubiubiu/env ~/.claude/hooks/biubiubiu.sh`。*

## MCP 服务器

MCP 端点为 `/mcp`，使用 Streamable HTTP。若智能体还需要列出或搜索设备或消息，请使用具有 `read` 权限的实例 API 令牌。个人发送令牌不能添加此权限。参阅 [API 参考](/zh/docs/api/#mcp)。

```bash
source ~/.config/biubiubiu/env
claude mcp add --transport http biubiubiu "${BIUBIUBIU_URL%/}/mcp" \
  --header "Authorization: Bearer $BIUBIUBIU_TOKEN"
```

### 在手机上回答智能体的提问

普通通知省略目标时会广播，空目标会被拒绝。提问请使用个人令牌或明确指定一台设备。向设备组或多台设备提问需显式设置 `allowMultiple: true`（MCP 使用 `allow_multiple: true`），第一条有效回答生效。不能用 `userId` 选择审批人。

`ask_human` 会向手机推送选项并等待你的回答，`get_answer` 可以继续等待。设置 `allow_text` 可允许自由文本回复。在 iOS 上，点按通知即可进入应用回答。将 `require_passkey` 设为需要验证的选项列表或 `true`，可让破坏性操作的批准必须通过 Face ID 或 Touch ID。请先在**设置 → 通行密钥**中注册。多用户模式在应用内操作，个人模式在管理后台操作。过期或未回答的提问一律不会被视为批准。

## 智能体技能

[`skills/biubiubiu-notify`](https://github.com/chada/biubiubiu/blob/main/skills/biubiubiu-notify/SKILL.md) 指导智能体何时以及如何发送通知，并通过 `id` 替换状态通知。

```bash
npx skills add chada/biubiubiu --skill biubiubiu-notify      # 项目级
npx skills add chada/biubiubiu --skill biubiubiu-notify -g   # 全局
# 也可以手动复制
cp -r skills/biubiubiu-notify ~/.claude/skills/
```

## Claude Code 钩子

将脚本保存为 `~/.claude/hooks/biubiubiu.sh`，运行 `chmod +x` 赋予执行权限。脚本依赖 `jq` 和 `curl`，在 `Stop` 和 `Notification` 事件发生时发送通知，同一会话复用 `id: "claude-$session"`。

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

在 `~/.claude/settings.json` 中注册钩子。

```json
{
  "hooks": {
    "Stop": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu.sh" }] }],
    "Notification": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu.sh" }] }]
  }
}
```

测试命令如下。

```bash
echo '{"hook_event_name":"Stop","cwd":"'"$PWD"'","session_id":"test"}' | ~/.claude/hooks/biubiubiu.sh
```

## 在手机上回应 Claude Code

[`hooks/claude-code/biubiubiu-approve.sh`](https://github.com/chada/biubiubiu/blob/main/hooks/claude-code/biubiubiu-approve.sh) 会等待 `BIUBIUBIU_ASK_AFTER` 秒（默认 `10`），再将 `PermissionRequest`、`AskUserQuestion` 和 `ExitPlanMode` 作为[提问](/zh/docs/api/)转发到手机。终端和手机均可回答，以先提交的一方为准，另一侧的请求会被撤回。

```bash
curl -fsSL https://raw.githubusercontent.com/chada/biubiubiu/main/hooks/claude-code/biubiubiu-approve.sh -o ~/.claude/hooks/biubiubiu-approve.sh
chmod +x ~/.claude/hooks/biubiubiu-approve.sh
```

在 `~/.claude/settings.json` 中注册钩子。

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

可以在 `~/.config/biubiubiu/env` 中设置以下可选环境变量。

| 变量 | 默认值 | 效果 |
| --- | --- | --- |
| `BIUBIUBIU_ASK_AFTER` | `10` | 发送推送前等待的秒数，`0` 表示立即发送 |
| `BIUBIUBIU_ASK_TIMEOUT` | `1800` | 提问的有效秒数，钩子的 `timeout` 必须大于此值 |
| `BIUBIUBIU_ASK_PASSKEY` | 未设置 | 设为 `1` 时，**允许**和**始终允许**需要通行密钥，**拒绝**仍只需点按一次 |

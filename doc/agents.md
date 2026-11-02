# Using biubiubiu with AI agents

[← Back to README](../README.md)

Let a coding agent tell you when it finishes, fails or needs you, so you can
walk away from the terminal. There are three pieces; use any combination.

- [Credentials](#credentials)
- [MCP server](#mcp-server): gives the agent a `send_notification` tool
- [Agent skill](#agent-skill): teaches the agent *when* and *how* to notify
- [Claude Code hooks](#claude-code-hooks): notifies on every stop or prompt, without relying on the model
- [Answering Claude Code from your phone](#answering-claude-code-from-your-phone): Allow / Deny buttons for permission prompts, questions and plans

All examples use `https://push.example.com`; replace it with your own domain.

## Credentials

Create an API token with only the `send` scope in the admin dashboard
(**API tokens**), or in accounts mode a personal token under
**Settings → Send tokens**. Do not give an agent the master key.

Save it in `~/.config/biubiubiu/env`, readable only by you:

```bash
mkdir -p ~/.config/biubiubiu
cat > ~/.config/biubiubiu/env <<'EOF'
export BIUBIUBIU_URL="https://push.example.com"
export BIUBIUBIU_TOKEN="bb_…"
EOF
chmod 600 ~/.config/biubiubiu/env
```

The skill and the hook script below read this file. Exporting the variables
from `~/.zshrc` alone is not enough: an agent started from a desktop app
(Claude Code in the Claude app, for example) does not load your shell profile,
so it would never see them, and notifications would silently not be sent.
Variables already set in the environment still work; the file is loaded on top
of them.

Earlier versions of this guide named the variables `BIUBIU_URL` and
`BIUBIU_TOKEN`. If your env file or hook script still uses those names, rename
them:

```bash
perl -pi.bak -e 's/\bBIUBIU_/BIUBIUBIU_/g' ~/.config/biubiubiu/env ~/.claude/hooks/biubiubiu.sh
```

## MCP server

biubiubiu serves MCP over Streamable HTTP at `/mcp` (see [API reference](api.md#mcp)).
For Claude Code:

```bash
claude mcp add --transport http biubiubiu https://push.example.com/mcp \
  --header "Authorization: Bearer $BIUBIUBIU_TOKEN"
```

Other MCP clients take the same URL and `Authorization` header. Add the `read`
scope to the token if the agent should also list devices, messages or scheduled pushes.

### Asking you from your phone

The `ask_human` tool turns a notification into a two-way channel: the agent
pushes a question, you choose an answer, and the tool call returns it so the
agent carries on. Notification buttons depend on the browser and operating
system. On iOS, tap the notification to open the message and answer in the app;
iOS Web Push does not support notification action buttons. Try it in Claude Code:

> Before you run the migration, use ask_human to check with me on my phone.

No answer is not approval. If `answered: false`, keep waiting with `get_answer`;
if `expired: true`, take the safe path. Only the asker or an administrator can
read the answer, and the first accepted answer wins.

When buttons can't cover the answer, the agent can let you type one in the app.
Where supported, the notification shows a **Reply…** button that opens it, and
the result says `typed: true` so the
agent knows it got free text rather than a choice.

> Use ask_human with allow_text to ask me on my phone what to name the release.

For destructive steps, ask the agent to require a passkey. The risky answer then
counts only after Face ID or Touch ID, so an unlocked phone in someone else's hand
can't approve it. Add a passkey first under **Settings → Passkeys**.

> Before you drop the tables, use ask_human with require_passkey on "Drop them".

## Agent skill

[`skills/biubiubiu-notify`](../skills/biubiubiu-notify/SKILL.md) is an
[Agent Skill](https://agentskills.io): a short guide the agent loads when it is
about to notify you. It covers when a notification is worth sending, how to word
it, using `id` to update one notification instead of stacking many, and a curl
fallback for agents without MCP.

Install it with the [`skills`](https://skills.sh) CLI, which detects your
agents (Claude Code, Cursor, Codex and others) and puts the skill in each one's
skills directory. Add `-g` to install it for all projects instead of the
current one:

```bash
npx skills add chada/biubiubiu --skill biubiubiu-notify
```

```bash
npx skills add chada/biubiubiu --skill biubiubiu-notify -g
```

`npx skills update` pulls in later versions of the skill.

Or copy the folder from a clone of this repository. For Claude Code, for all
projects or for one:

```bash
cp -r skills/biubiubiu-notify ~/.claude/skills/
```

```bash
cp -r skills/biubiubiu-notify /path/to/your-project/.claude/skills/
```

Other agents that support skills read the same `SKILL.md`; see their docs for
the skills directory.

## Claude Code hooks

[Hooks](https://code.claude.com/docs/en/hooks) run a command on Claude Code
events, so you are notified every time, whether or not the model thinks to.
This example sends a notification when Claude finishes a turn (`Stop`) and when
it is waiting for you (`Notification`: a permission prompt, or idle input).
Each session reuses one notification `id`, so your lock screen shows the latest
state per session instead of a pile of alerts.

Save the script as `~/.claude/hooks/biubiubiu.sh` and make it executable
(`chmod +x`). It needs `jq` and `curl`.

```bash
#!/usr/bin/env bash
# Claude Code hook → biubiubiu. Reads the hook event as JSON on stdin.
# GUI-launched Claude Code may not see shell exports, so also read a config file.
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

# Last real prompt you typed (skips tool results and injected <system> text).
prompt=""
if [ -f "$transcript" ]; then
  prompt=$(jq -rs '[.[] | select(.type=="user" and (.isMeta|not) and (.isSidechain|not))
    | .message.content
    | if type=="string" then . else (map(select(.type=="text").text) | join("\n")) end
    | select(length > 0 and (startswith("<") | not))] | last // ""' "$transcript" 2>/dev/null)
fi
# Collapse whitespace and cut to n characters (jq is UTF-8 safe, unlike cut).
squash() { jq -Rrs --argjson n "$1" 'gsub("\\s+"; " ") | ltrimstr(" ") | rtrimstr(" ")
  | if length > $n then .[:$n] + "…" else . end'; }
prompt=$(squash 80 <<<"$prompt")

# Markdown → one plain line for the lock screen; the full text goes in `markdown`.
plain() {
  sed -E 's/!?\[([^]]*)\]\([^)]*\)/\1/g; s/[`*]//g; s/^[[:space:]]*(#+|>|[-+]) //' | squash 240
}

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
    # biubiubiu-approve.sh already put this prompt on your phone, with buttons.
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
    -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
    -H "Content-Type: application/json" \
    --data-binary @- || true
exit 0
```

Then register it in `~/.claude/settings.json` (merge with any `hooks` you already have):

```json
{
  "hooks": {
    "Stop": [
      { "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu.sh" }] }
    ],
    "Notification": [
      { "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu.sh" }] }
    ]
  }
}
```

Notes:

- The script always exits `0`, so a network problem never blocks Claude Code.
  It also does nothing when it finds no credentials, so if no notification
  arrives, check `~/.config/biubiubiu/env` first.
- `Stop` fires at the end of every turn, including short ones. If that is too
  often, keep only the `Notification` hook, or rely on the skill, which
  notifies only for long tasks.
- The message is archived on your server with the project name as its `group`,
  so you can filter or mute per project in the app.
- On `Stop`, the notification shows the project and branch, your last prompt as
  the subtitle, and the start of Claude's reply. The full reply is saved as
  `markdown`, so tapping the notification opens it in the message center.
- To test without Claude Code:
  `echo '{"hook_event_name":"Stop","cwd":"'"$PWD"'","session_id":"test"}' | ~/.claude/hooks/biubiubiu.sh`

## Answering Claude Code from your phone

The hook above tells you Claude is waiting; [`hooks/claude-code/biubiubiu-approve.sh`](../hooks/claude-code/biubiubiu-approve.sh)
lets you answer from your phone. When Claude Code asks for permission, the
script pushes the request as a [question](api.md#questions) and returns your
tap to Claude Code as the decision:

| Claude Code asks | Buttons | Typed reply (**Reply…**) |
| --- | --- | --- |
| Permission for a tool (shows the command, file or URL) | **Allow**, **Allow always** (when Claude Code suggests a rule, like the dialog's "don't ask again"), **Deny** | Denies, and passes your text to Claude, e.g. "use pnpm instead" |
| `AskUserQuestion` | The question's options, one notification per question | Your own answer ("Other") |
| A plan (`ExitPlanMode`) | **Approve**, **Keep planning** | Feedback on the plan |

The dialog on your computer stays open while the phone waits, and whichever
side answers first wins. A request you answer at the computer is withdrawn from
your phone. By default the push goes out only after 10 seconds without an
answer, so you are not pinged while you sit at the desk.

Android and desktop browsers show the buttons on the notification itself
(Chrome shows the first two). iOS doesn't support notification buttons for web
apps, so on an iPhone you tap the notification and answer in the app.

Install the script (it needs `jq` and `curl`, and reads the same
[credentials](#credentials)):

```bash
curl -fsSL https://raw.githubusercontent.com/chada/biubiubiu/main/hooks/claude-code/biubiubiu-approve.sh -o ~/.claude/hooks/biubiubiu-approve.sh
```

```bash
chmod +x ~/.claude/hooks/biubiubiu-approve.sh
```

Register it in `~/.claude/settings.json`. `PermissionRequest` waits for your
answer, so give it a timeout longer than the question's (30 minutes by
default). The other events only withdraw requests you answered at the
computer, so they run `async` and never slow Claude Code down:

```json
{
  "hooks": {
    "PermissionRequest": [
      { "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "timeout": 1900 }] }
    ],
    "PostToolUse": [
      { "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "async": true }] }
    ],
    "PostToolUseFailure": [
      { "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "async": true }] }
    ],
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "async": true }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "async": true }] }
    ],
    "SessionEnd": [
      { "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "async": true }] }
    ]
  }
}
```

If you also use the notification hook above, keep it: it skips permission
prompts that are already on your phone with buttons, and still tells you when
Claude finishes or sits idle.

Optional settings, in `~/.config/biubiubiu/env`:

| Variable | Default | Effect |
| --- | --- | --- |
| `BIUBIUBIU_ASK_AFTER` | `10` | Seconds to wait for an answer at the computer before pushing; `0` pushes at once |
| `BIUBIUBIU_ASK_TIMEOUT` | `1800` | Seconds the question stays answerable; after that the dialog is left to you. Keep the hook's `timeout` above it |
| `BIUBIUBIU_ASK_PASSKEY` | unset | `1` makes **Allow** and **Allow always** need Face ID or Touch ID ([passkeys](api.md#high-risk-answers-passkeys)); **Deny** stays one tap |

Notes:

- Anything that fails (no credentials, no network, the question expires) leaves
  the decision to the dialog, as if the hook weren't installed. A deny rule in
  your settings still wins over **Allow**.
- The request goes to your server and is archived until it is answered or
  withdrawn, so the command or file path it shows leaves your machine.
- To test, start a session with `claude --settings` pointing at a file with
  only these hooks, and ask it to run a command it needs permission for.

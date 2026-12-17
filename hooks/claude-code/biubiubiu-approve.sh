#!/usr/bin/env bash
# Claude Code hook → biubiubiu: answer permission prompts, AskUserQuestion and plan
# approvals from your phone. Reads the hook event as JSON on stdin.
#
# PermissionRequest: after BIUBIUBIU_ASK_AFTER seconds (default 10) without an answer
# at the computer, push the request as a question with answer buttons, wait for the
# tap and return it as the decision. The terminal or app dialog stays open meanwhile;
# whichever side answers first wins.
# PostToolUse, PostToolUseFailure, UserPromptSubmit, Stop, SessionEnd: a request
# answered at the computer is withdrawn from your phone and its waiting hook stopped.
#
# Settings (in ~/.config/biubiubiu/env or the environment):
#   BIUBIUBIU_ASK_DEVICE_KEY  single device key (omit only with a personal token)
#   BIUBIUBIU_ASK_AFTER    seconds to wait before pushing (default 10, 0 = at once)
#   BIUBIUBIU_ASK_TIMEOUT  seconds the phone question stays answerable (default 1800);
#                          keep the hook's "timeout" in settings.json above it
#   BIUBIUBIU_ASK_PASSKEY  1 = allowing a tool needs Face ID / Touch ID (a passkey)
[ -f "$HOME/.config/biubiubiu/env" ] && . "$HOME/.config/biubiubiu/env"
[ -n "$BIUBIUBIU_URL" ] && [ -n "$BIUBIUBIU_TOKEN" ] || exit 0
command -v jq >/dev/null && command -v curl >/dev/null || exit 0

input=$(cat)
event=$(jq -r '.hook_event_name // empty' <<<"$input")
session=$(jq -r '.session_id // "none"' <<<"$input")
[[ "$session" =~ ^[a-zA-Z0-9_-]+$ ]] || exit 0
umask 077
pending="$HOME/.cache/biubiubiu/claude/$session"
tool=$(jq -r '.tool_name // empty' <<<"$input")
# shasum ships with macOS, sha1sum with most Linux; with neither, every request of a tool
# shares one key (still matched by tool name).
hash() {
  if command -v shasum >/dev/null; then shasum
  elif command -v sha1sum >/dev/null; then sha1sum
  else cat >/dev/null; echo 0000000000000000
  fi
}
# Identifies a request across PermissionRequest and PostToolUse (answers are added later).
key=$(jq -cS '[.tool_name, (.tool_input | objects | del(.answers))]' <<<"$input" | hash | cut -c1-16)

api() { # method path [json]
  curl -sS --max-time 70 -X "$1" "$BIUBIUBIU_URL$2" \
    -H "Authorization: Bearer $BIUBIUBIU_TOKEN" -H "Content-Type: application/json" \
    ${3:+--data-binary "$3"} 2>/dev/null
}
withdraw() {
  local id
  [ -f "$pending/.$1.id" ] || return 0
  read -r id <"$pending/.$1.id"
  rm -f "$pending/.$1.id"
  [[ "$id" =~ ^[a-f0-9-]{36}$ ]] && api POST "/api/questions/$id/cancel" '{}' >/dev/null
}

# ------------------------------------------------------------ withdraw (cleanup events)
case "$event" in
  PostToolUse | PostToolUseFailure | UserPromptSubmit | Stop | SessionEnd)
    [ -d "$pending" ] || exit 0
    for f in "$pending"/*; do
      [ -f "$f" ] || continue
      read -r pid notif ftool fkey <"$f"
      case "$event" in
        # Questions and plans change shape when answered, so match those by tool alone.
        PostToolUse*) [ "$ftool" = "$tool" ] && { [ "$fkey" = "$key" ] || [ "$tool" = AskUserQuestion ] ||
          [ "$tool" = ExitPlanMode ]; } || continue ;;
      esac
      rm -f "$f"
      # A stale PID may belong to a different process. Cancellation wakes the waiter.
      withdraw "$notif"
    done
    rmdir "$pending" 2>/dev/null
    exit 0 ;;
  PermissionRequest) ;;
  *) exit 0 ;;
esac

# ------------------------------------------------------------ ask (PermissionRequest)
cwd=$(jq -r '.cwd // empty' <<<"$input")
project=$(basename "${cwd:-$PWD}")
branch=$(git -C "$cwd" branch --show-current 2>/dev/null)
where=$project${branch:+ ($branch)}
after=${BIUBIUBIU_ASK_AFTER:-10}
timeout=${BIUBIUBIU_ASK_TIMEOUT:-1800}
deadline=$(($(date +%s) + timeout))

mkdir -p "$pending" && chmod 700 "${pending%/*}" "$pending" 2>/dev/null || exit 0
notif="claude-ask-$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')"
state="$pending/$notif"
echo "$$ $notif $tool $key" >"$state"

# Claude Code stopped this hook (its timeout): take the question back off the phone.
# Cleanup removes the state file first and withdraws the question itself.
tidy() { rm -f "$pending/.$notif.res"; rmdir "$pending" 2>/dev/null; }
trap '[ -f "$state" ] && { rm -f "$state"; [ -n "$sent" ] && withdraw "$notif"; }; tidy; exit 0' TERM INT HUP
sent=""

# Sleep in the background so a TERM from cleanup is handled at once.
nap() { sleep "$1" & wait $!; }
# Answered at the computer while we waited: cleanup removed the state file.
still_open() { [ -f "$state" ]; }

i=0
while [ "$i" -lt "$after" ]; do nap 1; still_open || { tidy; exit 0; }; i=$((i + 1)); done

squash() { jq -Rrs --argjson n "$1" 'gsub("\\s+"; " ") | ltrimstr(" ") | rtrimstr(" ")
  | if length > $n then .[:$n] + "…" else . end'; }

# ask TITLE BODY CHOICES_JSON [MARKDOWN] [PASSKEY_JSON] → sets $answer, or fails.
# Not run in $(…): the TERM trap and $sent must stay in this shell.
ask() {
  local payload res mid q
  answer=""
  payload=$(jq -nc --arg title "$1" --arg body "$2" --argjson choices "$3" --arg md "${4:-}" \
    --arg device "$BIUBIUBIU_ASK_DEVICE_KEY" --argjson passkey "${5:-null}" --arg group "$project" --arg id "$notif" --argjson within "$timeout" \
    '{title: $title, body: $body, choices: $choices, allowText: true, answerWithin: $within,
      group: $group, id: $id, level: "timeSensitive"}
     + (if $device != "" then {deviceKeys: [$device]} else {} end)
     + (if $md != "" then {markdown: $md} else {} end)
     + (if $passkey != null then {requirePasskey: $passkey} else {} end)')
  res=$(api POST /api/send "$payload")
  mid=$(jq -r '.messageId // empty' <<<"$res" 2>/dev/null)
  [[ "$mid" =~ ^[a-f0-9-]{36}$ ]] || return 1
  echo "$mid" >"$pending/.$notif.id" || return 1
  sent=1
  still_open || { withdraw "$notif"; return 1; }
  while still_open && [ "$(date +%s)" -lt "$deadline" ]; do
    api GET "/api/questions/$mid?wait=55" >"$pending/.$notif.res" &
    wait $!
    q=$(jq -c '.question // empty' "$pending/.$notif.res" 2>/dev/null)
    rm -f "$pending/.$notif.res"
    if [ -z "$q" ]; then nap 5; continue; fi
    [ "$(jq -r .expired <<<"$q")" = true ] && return 1
    if jq -e --arg id "$mid" '.id == $id and .answered == true' <<<"$q" >/dev/null; then
      still_open || return 1
      answer=$(jq -r .answer <<<"$q")
      if [ "${5:-null}" != null ] && [ "$answer" != Deny ] && [ "$answer" != "Keep planning" ]; then
        jq -e '.verified == true' <<<"$q" >/dev/null || return 1
      fi
      rm -f "$pending/.$notif.id"
      return 0
    fi
  done
  return 1
}

decide() { # decision JSON → the hook's answer to Claude Code
  still_open || { tidy; exit 0; }
  rm -f "$state"
  tidy
  jq -nc --argjson d "$1" '{hookSpecificOutput: {hookEventName: "PermissionRequest", decision: $d}}'
  exit 0
}

# Gave up (no answer, expired, send failed): leave it to the dialog.
give_up() { [ -f "$state" ] && { rm -f "$state"; [ -n "$sent" ] && withdraw "$notif"; }; tidy; exit 0; }

case "$tool" in
  AskUserQuestion)
    # One notification per question, in order; options become buttons, "Other" a typed reply.
    answers='{}'
    n=$(jq '.tool_input.questions | length' <<<"$input")
    j=0
    while [ "$j" -lt "$n" ]; do
      qj=$(jq -c ".tool_input.questions[$j]" <<<"$input")
      text=$(jq -r .question <<<"$qj")
      labels=$(jq -c '[.options[].label | .[:40]]' <<<"$qj")
      body=$(jq -r '.question + "\n" + ([.options[] | "• " + .label + (if .description then " — " + .description else "" end)] | join("\n"))
        + (if .multiSelect then "\n\nSeveral? Reply with them separated by commas." else "" end)' <<<"$qj")
      title="❓ $(jq -r '.header // "Claude asks"' <<<"$qj") · $where"
      [ "$n" -gt 1 ] && title="$title ($((j + 1))/$n)"
      ask "$title" "$body" "$labels" || give_up
      reply=$answer
      # Map a (possibly truncated) button back to its full label; anything else is typed.
      full=$(jq -r --arg r "$reply" '[.options[].label | select(.[:40] == $r)] | first // $r' <<<"$qj")
      answers=$(jq -c --arg q "$text" --arg a "$full" '. + {($q): $a}' <<<"$answers")
      j=$((j + 1))
      # Each question is a new notification; cleanup reads its id from the state file.
      if [ "$j" -lt "$n" ]; then
        still_open || { tidy; exit 0; }
        rm -f "$state"
        notif="claude-ask-$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')"
        state="$pending/$notif"
        sent=""
        echo "$$ $notif $tool $key" >"$state"
      fi
    done
    decide "$(jq -c --argjson a "$answers" '{behavior: "allow", updatedInput: (.tool_input + {answers: $a})}' <<<"$input")" ;;

  ExitPlanMode)
    plan=$(jq -r '.tool_input.plan // empty' <<<"$input")
    body=$(sed -E 's/[`*#>]//g' <<<"$plan" | squash 240)
    passkey=null
    [ "$BIUBIUBIU_ASK_PASSKEY" = 1 ] && passkey='["Approve"]'
    ask "📋 Plan ready · $where" "${body:-Claude has a plan for you to review.}" '["Keep planning","Approve"]' "$plan" "$passkey" || give_up
    reply=$answer
    case "$reply" in
      Approve) decide '{"behavior":"allow"}' ;;
      "Keep planning") decide '{"behavior":"deny","message":"The user wants to keep planning (answered from their phone)."}' ;;
      *) decide "$(jq -nc --arg t "$reply" '{behavior: "deny", message: ("The user replied from their phone instead of approving the plan: " + $t)}')" ;;
    esac ;;
esac

# Any other tool: Allow / Allow always / Deny, or a typed reply that denies with a message.
case "$tool" in
  Bash) detail=$(jq -r '(.tool_input.description // "" | if . != "" then . + "\n" else "" end) + "$ " + .tool_input.command' <<<"$input") ;;
  Edit | MultiEdit | Write | NotebookEdit | Read)
    detail=$(jq -r --arg cwd "$cwd/" '.tool_input | (.file_path // .notebook_path // "") | ltrimstr($cwd)' <<<"$input") ;;
  WebFetch) detail=$(jq -r '.tool_input.url' <<<"$input") ;;
  *) detail=$(jq -c '.tool_input' <<<"$input") ;;
esac
detail=$(printf '%s' "$detail" | jq -Rrs 'if length > 1500 then .[:1500] + "…" else . end')
name=$tool
case "$tool" in mcp__*) name=$(awk -F__ '{print $2 ": " $3}' <<<"$tool") ;; esac

# "Allow always" applies the rules Claude Code suggests (like the dialog's "don't ask again").
rules=$(jq -c '[.permission_suggestions[]? | select(.type == "addRules")]' <<<"$input")
choices='["Deny","Allow"]'
[ "$rules" != "[]" ] && choices='["Deny","Allow","Allow always"]'
passkey=null
[ "$BIUBIUBIU_ASK_PASSKEY" = 1 ] && passkey=$(jq -c 'map(select(. != "Deny"))' <<<"$choices")

ask "🔐 $name · $where" "$detail" "$choices" "" "$passkey" || give_up
reply=$answer
case "$reply" in
  Allow) decide '{"behavior":"allow"}' ;;
  "Allow always") decide "$(jq -nc --argjson r "$rules" '{behavior: "allow", updatedPermissions: $r}')" ;;
  Deny) decide '{"behavior":"deny","message":"The user denied this from their phone."}' ;;
  *) decide "$(jq -nc --arg t "$reply" '{behavior: "deny", message: ("The user denied this from their phone and replied: " + $t)}')" ;;
esac

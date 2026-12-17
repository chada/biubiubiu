---
title: AI 에이전트와 biubiubiu 사용하기
description: MCP 클라이언트를 연결하고 에이전트 스킬을 설치해 휴대전화로 질문에 답하세요.
---
모든 예제에 사용된 `https://push.example.com`을 자신의 도메인으로 바꾸세요.

## 자격 증명

**API 토큰**에서 `send` 권한이 있는 토큰을 만듭니다. 다중 사용자 모드에서는 앱의 **설정 → 계정 → 전송 토큰**에서 만들 수 있습니다. 데스크톱 GUI 에이전트는 `~/.zshrc`를 로드하지 않으므로 토큰을 `~/.config/biubiubiu/env`에 저장하세요.

```bash
mkdir -p ~/.config/biubiubiu
cat > ~/.config/biubiubiu/env <<'EOF'
export BIUBIUBIU_URL="https://push.example.com"
export BIUBIUBIU_TOKEN="bb_…"
EOF
chmod 600 ~/.config/biubiubiu/env
```

*(이전 환경 변수 `BIUBIU_URL`/`BIUBIU_TOKEN`에서 마이그레이션하는 경우 다음 명령을 실행하세요. `perl -pi.bak -e 's/\bBIUBIU_/BIUBIUBIU_/g' ~/.config/biubiubiu/env ~/.claude/hooks/biubiubiu.sh`)*

## MCP 서버

엔드포인트는 `/mcp`입니다(Streamable HTTP, [API 레퍼런스](/ko/docs/api/#mcp)). 기기나 메시지의 목록을 조회하거나 검색하려면 `read` 권한이 있는 인스턴스 API 토큰을 사용하세요. 개인 전송 토큰에는 이 권한을 부여할 수 없습니다.

```bash
source ~/.config/biubiubiu/env
claude mcp add --transport http biubiubiu "${BIUBIUBIU_URL%/}/mcp" \
  --header "Authorization: Bearer $BIUBIUBIU_TOKEN"
```

### 휴대전화로 받은 질문에 답하기

일반 알림은 대상을 생략하면 전체에 발송됩니다. 빈 대상은 거부됩니다. 질문은 개인 토큰 또는 기기 키 하나를 사용하세요. 그룹이나 여러 키에는 `allowMultiple: true`(MCP는 `allow_multiple: true`)가 필요합니다. 첫 번째 유효한 답변이 채택됩니다.

`ask_human`은 선택지를 푸시 알림으로 보내고 답변을 기다립니다. `allow_text`를 설정하면 자유 형식 답변도 받을 수 있으며, `get_answer`로 계속 기다릴 수 있습니다. iOS에서는 알림을 탭한 뒤 앱에서 답하세요. 선택지 목록 또는 `true`를 `require_passkey`에 지정하면 되돌리기 어려운 작업을 승인할 때 Face ID 또는 Touch ID를 요구합니다. 다중 사용자 모드에서는 앱의 **설정 → 패스키**, 개인 모드에서는 관리 대시보드에서 패스키를 등록하세요. 만료되거나 답변이 없는 질문은 승인으로 처리되지 않습니다.

## 에이전트 스킬

[`skills/biubiubiu-notify`](https://github.com/chada/biubiubiu/blob/main/skills/biubiubiu-notify/SKILL.md)는 알림을 보낼 시점과 방법 및 `id`로 상태 알림을 교체하는 방법을 에이전트에 알려 줍니다.

```bash
npx skills add chada/biubiubiu --skill biubiubiu-notify      # 프로젝트에 설치
npx skills add chada/biubiubiu --skill biubiubiu-notify -g   # 전역 설치
# 또는 수동으로 복사합니다.
cp -r skills/biubiubiu-notify ~/.claude/skills/
```

## Claude Code 훅

아래 스크립트를 `~/.claude/hooks/biubiubiu.sh`로 저장하고 `chmod +x`로 실행 권한을 부여하세요. `jq`와 `curl`이 필요합니다. `Stop`과 `Notification`에 알림을 보내며, 세션별로 `id: "claude-$session"`을 재사용합니다.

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

`~/.claude/settings.json`에 훅을 등록하세요.

```json
{
  "hooks": {
    "Stop": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu.sh" }] }],
    "Notification": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu.sh" }] }]
  }
}
```

다음 명령으로 테스트하세요. `echo '{"hook_event_name":"Stop","cwd":"'"$PWD"'","session_id":"test"}' | ~/.claude/hooks/biubiubiu.sh`.

## 휴대전화로 Claude Code에 답하기

[`hooks/claude-code/biubiubiu-approve.sh`](https://github.com/chada/biubiubiu/blob/main/hooks/claude-code/biubiubiu-approve.sh)는 `PermissionRequest`, `AskUserQuestion`, `ExitPlanMode`를 휴대전화에 [질문](/ko/docs/api/#질문)으로 전달합니다. `BIUBIUBIU_ASK_AFTER`초(기본값 `10`)가 지나면 알림이 전송됩니다. 터미널과 휴대전화 중 먼저 답변한 쪽의 응답이 채택되고 다른 쪽의 질문은 철회됩니다.

```bash
curl -fsSL https://raw.githubusercontent.com/chada/biubiubiu/main/hooks/claude-code/biubiubiu-approve.sh -o ~/.claude/hooks/biubiubiu-approve.sh
chmod +x ~/.claude/hooks/biubiubiu-approve.sh
```

`~/.claude/settings.json`에 훅을 등록하세요.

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

`~/.config/biubiubiu/env`에 다음 환경 변수를 선택적으로 설정할 수 있습니다.

| 변수 | 기본값 | 동작 |
| --- | --- | --- |
| `BIUBIUBIU_ASK_AFTER` | `10` | 푸시 알림을 보내기 전 대기 시간(초). `0`이면 즉시 전송합니다. |
| `BIUBIUBIU_ASK_TIMEOUT` | `1800` | 질문 유효 시간(초). 훅의 `timeout`은 이 값보다 길어야 합니다. |
| `BIUBIUBIU_ASK_PASSKEY` | 미설정 | `1`이면 **허용** 또는 **항상 허용**에 패스키가 필요합니다. **거부**는 한 번만 탭하면 됩니다. |

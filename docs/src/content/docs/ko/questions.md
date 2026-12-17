---
title: 스크립트에서 질문 보내기
description: 휴대폰으로 선택지를 보내고 HTTP로 첫 응답, 마감 시각, 패스키 검증 상태를 확인합니다.
---

미리보기 스크립트는 검토할 레이아웃을 물어보고 답변을 받은 뒤 다음 단계로 넘어갈 수 있습니다. MCP 클라이언트에서는 [`ask_human`](/ko/docs/agents/#mcp-서버)을 사용하세요.

## 선택지 보내기

[관리 대시보드](/ko/docs/console/)에서 `reviewers` 기기 그룹을 만들고 우선 테스트 기기만 추가합니다. 수신 대상이라면 누구나 답할 수 있습니다. **첫 번째 유효한 답변이 채택됩니다.**

Bash에서 `curl`과 `jq`를 사용합니다. `BIUBIUBIU_URL`에 인스턴스 URL(예: `https://push.example.com`)을 설정하고 `BIUBIUBIU_TOKEN`에 `send` 권한이 있는 API 토큰을 설정합니다. 아래 두 코드 블록을 순서대로 하나의 Bash 스크립트에 저장하고 실행하세요.

```bash
set -euo pipefail
: "${BIUBIUBIU_URL:?}" "${BIUBIUBIU_TOKEN:?}"
response=$(curl -fsS "${BIUBIUBIU_URL%/}/api/send" \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"title":"Preview ready","body":"Which layout should we review?",
       "choices":["Compact","Wide"],"answerWithin":600,"toGroup":"reviewers","allowMultiple":true}')
message_id=$(jq -er 'select(.sent > 0) | .messageId' <<<"$response")
echo "$message_id"
```

푸시 서비스가 전송을 한 건 이상 수락한 경우에만 스크립트가 응답의 `messageId`를 출력합니다. 출력이 없다면 그룹 구성원, 기기 상태, 전송 기록을 확인하세요. 별도의 알림 `id`를 지정했더라도 조회에는 응답의 `messageId`를 사용합니다.

## 휴대폰으로 답변하고 결과 읽기

알림을 누르고 **Compact** 또는 **Wide**를 선택합니다. 아래 요청을 먼저 실행한 다음 대기 중에 답변해도 됩니다.

```bash
curl -fsS "${BIUBIUBIU_URL%/}/api/questions/$message_id?wait=30" \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" |
  jq '.question | {answered, answer, expired, verified, deadlineAt}'
```

| 응답 | 다음 작업 |
| --- | --- |
| `answered: true` | `answer`의 값을 읽습니다. 예를 들어 `"Wide"`가 반환될 수 있습니다. |
| `answered: false` 및 `expired: false` | 새 질문을 보내지 않고 같은 ID를 다시 조회합니다. |
| 답변 없이 `expired: true` | 대기를 끝내고 미응답으로 처리합니다. |
| HTTP `404` | ID를 확인하고 질문을 보낸 토큰으로 다시 요청합니다. 다른 일반 전송 토큰으로는 답변을 읽을 수 없습니다. |

`wait=30`은 이 HTTP 요청에서 최대 30초 동안 기다리도록 합니다. 설정할 수 있는 최댓값은 60초입니다. `answerWithin=600`이면 수신자는 10분 안에 답할 수 있습니다. 질문이 열려 있는 동안에도 개별 조회는 종료될 수 있습니다.

## 텍스트 답변 받기 또는 패스키 요구하기

- 최대 1,000자의 텍스트 답변을 받으려면 `"allowText": true`를 지정합니다. `choices` 지정 여부와 관계없이 사용할 수 있습니다.
- 다중 사용자 모드에서는 개인 설정에서, 마스터 키 모드에서는 대시보드의 **설정 → 패스키**에서 패스키를 등록합니다. 모든 답변을 보호하려면 `"requirePasskey": true`를, 특정 선택지만 보호하려면 `"requirePasskey": ["Wide"]`를 추가합니다.
- 보호된 답변은 응답값과 `verified: true`를 함께 확인합니다. 오류, 시간 초과, 미응답은 승인으로 처리하지 마세요.

자세한 내용은 [API 레퍼런스의 질문 항목](/ko/docs/api/#질문)을 참고하세요.

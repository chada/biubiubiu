---
title: 개발자 이벤트
description: 반복 이벤트를 묶고, 심각도를 추적하고, 불필요한 알림을 억제합니다.
---
이벤트는 필요에 따라 구조화된 정보를 첨부할 수 있는 일반 biubiubiu 메시지입니다(`0016_event_metadata.sql`).

## 이벤트 보내기

```bash
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <SEND_TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Build failed","body":"Checkout test failed","source":"github-actions","severity":"error","fingerprint":"checkout-test","group":"my-app","data":{"run":42,"branch":"main"}}'
```

| 필드 | 의미 | 제한 |
| --- | --- | --- |
| `source` | 발신자나 앱을 나타내는 라벨. 신뢰 여부를 결정하는 데 사용할 수 없습니다. | 앞뒤 공백 제거 후 최대 100개 코드 포인트 |
| `severity` | `info`, `success`, `warning`, `error`, `critical` | 지정된 소문자 값과 정확히 일치해야 하며 알림의 `level`과는 별개입니다. |
| `fingerprint` | 반복 이벤트를 묶는 식별자 | 앞뒤 공백 제거 후 최대 200개 코드 포인트 |
| `data` | 구조화된 JSON 객체. 보관함에만 저장하고 응답에서는 JSON 문자열로 반환합니다. | UTF-8 기준 최대 16 KiB, 중첩 깊이 최대 64단계 |

## 반복 이벤트 묶기와 알림 교체

- 소유자 네임스페이스, `source`, `fingerprint`가 같으면 발생 내역을 모두 보존하면서 요약 행 하나로 묶을 수 있습니다(`aggregation: {count, first_seen, last_seen}`). 질문과 암호화된 메시지는 묶지 않습니다.
- `id`가 같으면 이전 알림과 보관함의 기록을 새 항목으로 교체합니다.

## 이벤트 조회하기

`GET /api/messages`(`read` 권한)와 `GET /api/me/messages`(기기 비밀 키와, 다중 사용자 모드에서는 소유자의 앱 세션이 필요함)는 다음 매개변수를 받습니다.

- `source`, `severity`, `fingerprint`(정확히 일치), `silenced=true|false`, `grouped=true|false`, `occurrencesOf=<messageId>`
- `group`, `q`(제목, 부제목, 본문, 출처, 식별자, 데이터에서 대소문자를 구분하지 않는 부분 문자열 검색. `%`와 `_`는 문자 그대로 처리하며, 3자부터 FTS5 트라이그램으로 검색 속도를 높입니다), `since`(지정한 시각 포함, 밀리초), `until`(지정한 시각 제외, 밀리초), `limit`, `cursor`, `before`
- `/api/me/messages`의 `open=1`(응답 기한이 남아 있는 미응답 질문. 텍스트 답변만 받는 질문도 포함)

MCP 도구에는 `read` 권한이 필요합니다. 사용할 수 있는 도구는 `search_messages`, `get_message`, `get_message_group`, `list_messages`입니다.

## 이벤트 알림 억제하기

관리자는 **대시보드 → 설정** 또는 `/api/silences`에서 인스턴스 전체에 적용되는 규칙을 최대 100개까지 관리할 수 있습니다. `GET`으로 조회하고 `POST`로 추가합니다(응답 `201`). 삭제에는 `DELETE /:id`를 사용합니다.

```json
{"field":"fingerprint","value":"checkout-test","source":"github-actions"}
```

`field`에는 `source`, `fingerprint`, `severity` 중 하나를 지정합니다. 앞뒤 공백을 제거한 뒤 대소문자를 구분해 정확히 일치하는지 확인하며, `source` 필터를 추가로 지정할 수 있습니다. 규칙에 일치하는 이벤트는 예약 전송 및 이후의 재알림을 포함한 푸시가 억제되고, 보관함에는 항상 저장됩니다. 전송 기록은 `skipped` 상태와 `silence:<ruleId>`를 표시하며 메시지는 수신자의 수신함에 계속 표시됩니다. 질문과 암호화된 메시지는 알림 억제 규칙을 건너뛰지만 기기의 카테고리 음소거는 계속 적용됩니다.

## 개인정보 보호와 제한

`data`의 키 이름이 `password`, `password_confirmation`, `secret`, `token`, `access_token`, `refresh_token`, `api_key`, `authorization`, `cookie`, `set-cookie`, `private_key`와 일치하면 중첩된 항목까지 찾아 그 값을 `[REDACTED]`로 바꿉니다. 키 이름은 대소문자를 구분하지 않으며 `-`를 `_`와 동일하게 처리합니다. 자유 입력 텍스트는 가리지 않습니다. `ciphertext`가 설정되면 평문의 이벤트 메타데이터를 버립니다.

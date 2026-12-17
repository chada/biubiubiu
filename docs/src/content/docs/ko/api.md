---
title: API 레퍼런스
description: biubiubiu HTTP API의 자격 증명, 권한, 요청 매개변수와 응답을 알아보세요.
---

[HTTP로 질문 보내기](/ko/docs/questions/) 또는 [웹훅을 알림으로 변환하기](/ko/docs/ci/#사용자-지정-json을-알림으로-변환하기)를 시도해 보세요.

예제의 `https://push.example.com`을 자신의 도메인으로 바꾸세요.

## 인증

| 자격 증명 | 발급 또는 설정 위치 | 용도 |
| --- | --- | --- |
| **API 토큰** | 관리 대시보드의 **API 토큰** 또는 `POST /api/admin/tokens` | 스크립트, CI, MCP 클라이언트에 범위별 권한 부여 |
| **마스터 키** | Worker 시크릿 `MASTER_KEY` | 관리자 초기 로그인 및 토큰 생성(전체 `admin` 권한) |
| **관리자 세션** | `bb_admin` 쿠키(`POST /api/admin/session`) | 브라우저 관리 대시보드 전용 |
| **기기 키** | 구독 시 발급 | 해당 기기로 전송만 가능(URL 경로, `/push`의 `device_key`) |
| **기기 시크릿** | 구독 시 한 번 발급하고 해시로 저장 | 엔드포인트 재연결(`POST /api/subscribe`) 및 기기 수신함(`/api/me/*`, `Authorization: Device <secret>`) |
| **계정 세션** | 다중 사용자 모드의 `bb.session_token` 쿠키 | 앱(90일) 또는 대시보드(12시간). [사용자 계정](#사용자-계정) 참고 |
| **개인 토큰** | 다중 사용자 모드에서 **설정 → 계정 → 전송 토큰** | 해당 구성원의 기기에 한정된 `send` 권한 |

API 토큰 또는 `MASTER_KEY`를 `Authorization: Bearer <token>` 또는 `X-API-Key: <token>`으로 전달하세요. 기기 키로는 기기를 다시 등록하거나 소유권을 가져올 수 없습니다.

### API 토큰과 권한

형식은 `bb_`에 base64url 문자 43개를 덧붙인 것입니다. 토큰의 SHA-256만 저장하므로 토큰 원문은 생성 시 한 번만 표시됩니다. `last_used_at`은 분당 최대 한 번 갱신됩니다.

| 권한 | 허용 범위 |
| --- | --- |
| `send` | `POST /api/send`, `POST /api/schedule`, `GET /api/questions/:id`, Bark의 `POST /push`(`device_keys`), MCP의 `send_notification`, `schedule_notification`, `ask_human`, `get_answer` |
| `read` | messages, devices, logs, scheduled, stats의 `GET` 요청. MCP의 `list_devices`, `list_messages`, `list_scheduled`, `search_messages`, `get_message`, `get_message_group` |
| `admin` | 위의 모든 권한 및 기기, 그룹, 메시지, 음소거, 일정 수정, 즉시 기기 승인, 토큰 관리 |

자격 증명이 없거나 유효하지 않으면 `401`, 권한이 부족하면 `403`을 반환합니다.

```bash
curl -X POST https://push.example.com/api/admin/tokens \
  -H "Authorization: Bearer <MASTER_KEY>" -H "Content-Type: application/json" \
  -d '{"name":"ci","scopes":["send"]}'
```

| 엔드포인트(`admin`) | 설명 |
| --- | --- |
| `GET /api/admin/tokens` | 토큰 목록(`id`, `name`, `scopes`, `createdAt`, `lastUsedAt`, `revokedAt`) |
| `POST /api/admin/tokens` | `{"name", "scopes": ["send"\|"read"\|"admin"]}` 요청. `token` 원문을 한 번 반환합니다. |
| `DELETE /api/admin/tokens/:id` | 토큰을 즉시 철회합니다. |

### 관리자 세션

`MASTER_KEY`를 유효 기간 12시간의 상태 비저장 `HttpOnly; Secure; SameSite=Strict` HMAC 쿠키(`bb_admin`)로 교환합니다. `MASTER_KEY`를 교체하면 모든 세션이 무효화됩니다. `/api/*`에 `admin` 권한을 부여하며 `/api/me/*`, Bark, MCP에는 적용되지 않습니다. 상태를 바꾸는 쿠키 요청은 `Origin`이 일치하거나 `Sec-Fetch-Site: same-origin`이어야 합니다. 조건을 충족하지 않으면 `403`을 반환하며 이 제한은 Bearer 인증에 적용되지 않습니다.

| 엔드포인트 | 설명 |
| --- | --- |
| `POST /api/admin/session` | `{"masterKey"}`를 제출하여 `bb_admin`을 설정합니다. |
| `GET /api/admin/session` | `{"authenticated": true \| false}` |
| `DELETE /api/admin/session` | 로그아웃합니다. |

## 요청 속도 제한

Workers Rate Limiting이 적용됩니다. 각 엣지 위치에서 최종 일관성이 보장됩니다. [배포 설정](/ko/docs/deployment/#요청-속도-제한)을 참고하세요.

- **전송(`429`).** 자격 증명 해시(`/api/send`, `/api/schedule`, `/push`의 `device_keys`, MCP 전송 도구, [반복 알림](#반복-알림)) 또는 기기 키(Bark 기기 경로)당 분당 60회(`RATE_LIMIT_PER_MINUTE`)입니다.
- **인증 실패(`429`).** 클라이언트 IP(`CF-Connecting-IP`)당 분당 10회입니다. 잘못된 마스터 키, 토큰, 쿠키, 기기 시크릿, 알 수 없는 Bark 기기 키, `/api/subscribe`의 유효하지 않은 자격 증명을 합산합니다.

## CORS

CORS 헤더를 반환하는 경로는 `POST /api/send`, `POST /api/schedule`, `GET /api/vapid-key`, `GET /api/version`, `GET /api/questions/*`뿐입니다. 자격 증명 없는 `*` 또는 `CORS_ORIGINS` 허용 목록을 사용합니다. 관리자, 기기, 세션, 토큰 및 Bark 경로는 CORS 헤더를 반환하지 않습니다.

## Bark 호환 엔드포인트

[Bark](https://github.com/Finb/Bark) 클라이언트에서 본인의 도메인과 기기 키를 사용하세요.

```bash
curl "https://push.example.com/<deviceKey>/Title/Body?group=vip&url=https://example.com"
curl -X POST "https://push.example.com/<deviceKey>" -H "Content-Type: application/json" -d '{"title":"Title","body":"Body"}'
curl -X POST "https://push.example.com/push" -H "Content-Type: application/json" -d '{"device_key":"<deviceKey>","title":"Title","body":"Body"}'
```

- 경로는 `/:key/:body`, `/:key/:title/:body`, `/:key/:title/:subtitle/:body`, `POST /push`(`device_key` 또는 Bearer 권한 범위의 `device_keys`)입니다.
- 매개변수는 `title`, `subtitle`, `body`, `markdown`, `url`, `group`, `icon`, `image`, `badge`, `level`(`active`/`timeSensitive`/`passive`/`critical`), `copy`, `action`, `sound`\*, `call`\*, `volume`\*, `ciphertext`, `iv`, `isArchive`(`1`/`true`/`0`/`false`, 기본적으로 보관함), `ttl`, `id`, `delete`, `retry`, `expire`([반복 알림](#반복-알림)), `device_key`, `device_keys`입니다.
- 응답은 `{"code":200,"message":"success","timestamp":…,"data":{…}}` 형식입니다. 제목, 부제목, 본문이 모두 비어 있으면 `Empty Message`를 사용합니다.
- \*`sound`, `call`, `volume`을 보낼 수 있지만 Web Push의 제약으로 무시됩니다. [플랫폼 참고 사항](/ko/docs/platforms/)을 확인하세요.

## 웹훅 템플릿

`POST /:deviceKey`(URL에 기기 키를 지정) 또는 `POST /api/send`(`send` 토큰과 `toGroup`, `userId`, `deviceKeys=a,b` 쿼리 중 하나를 지정)에 `?template=<name>`을 추가하세요.

| 템플릿 | 입력 | 동작 |
| --- | --- | --- |
| `github` | `X-GitHub-Event`(`push`, `create`, `delete`, `pull_request`, `issues`, `issue_comment`, `release`, `workflow_run`, `workflow_job`, `star`, `ping`, 그 외에는 요약) | JSON 또는 폼 `payload`를 받습니다. PR, 이슈, 릴리스, 실행, 작업마다 같은 `id`의 알림을 갱신합니다. 실패는 `timeSensitive`, 라벨 변경, 편집, 진행 중이거나 성공한 작업은 `passive`로 지정합니다. 그룹은 `github`입니다. |
| `alertmanager` | Alertmanager 웹훅 | `[FIRING:N] alertname`과 경보 요약을 사용합니다. 발생 중인 경보는 `timeSensitive`이며 복구 알림은 같은 `id`의 기존 알림을 교체합니다. 그룹은 `alerts`입니다. |
| `grafana` | Grafana 웹훅 | `alertmanager`와 같으며 Grafana 제목 및 패널 또는 대시보드 링크를 사용합니다. |
| `slack` | Slack `text`, `attachments`, Block Kit `blocks` | 첫 번째 헤더 또는 첨부 제목을 알림 제목으로 사용하고 mrkdwn을 Markdown으로 변환합니다. 빨간색이나 `danger`이면 `timeSensitive`를 사용합니다. 그룹은 `slack`입니다. |
| `discord` | Discord `content`와 `embeds`(JSON 또는 멀티파트 `payload_json`) | 첫 번째 임베드의 제목을 알림 제목으로 사용합니다. 빨간색이면 `timeSensitive`를 사용합니다. 그룹은 `discord`입니다. |
| `custom` | 모든 JSON 객체 | 쿼리의 자리 표시자를 사용합니다. 대체 본문은 보기 좋게 들여쓴 JSON입니다. 그룹은 `webhook`입니다. |

쿼리의 메시지 매개변수(`title`, `body`, `group`, `level`, `url`, `id` 등)는 템플릿 출력을 덮어쓰며, `{{dot.path}}` 형식의 자리 표시자를 확장합니다(예: `?template=custom&title={{name}}&body={{text}}`). 웹훅 본문의 필드는 메시지 매개변수를 직접 설정할 수 없습니다.

## ntfy 방식으로 발행

[ntfy](https://ntfy.sh) 연동(`*arr`, Watchtower, Uptime Kuma, Home Assistant, Apprise)을 자신의 URL로 지정하고 토픽으로 기기 키를 사용하세요. 발행만 지원합니다.

```bash
curl -H "Title: Backup" -H "Priority: high" -H "Tags: warning" -d "nightly backup failed" "https://push.example.com/<deviceKey>"
curl -X POST https://push.example.com/ -H "Content-Type: application/json" -d '{"topic":"<deviceKey>","title":"Backup","message":"failed","priority":4,"tags":["warning"]}'
```

본문 또는 `Message`는 `body`(비어 있으면 `"triggered"`), RFC 2047로 디코딩한 `Title` 또는 `X-Title`은 `title`이 됩니다. `Priority`의 1–2 또는 `min`–`low`는 `passive`, 3은 `active`, 4는 `timeSensitive`, 5 또는 `urgent`는 `critical`에 해당합니다. 이모지 `Tags`는 제목 앞에 추가됩니다. `Click` 또는 `view` 동작은 `url`, `Icon`과 `Attach`는 각각 `icon`과 `image`가 됩니다. `Markdown: yes` 또는 `text/markdown`이면 Markdown을 사용합니다. Bark 쿼리 매개변수(`group`, `level`, `id`, `ttl`, `retry`, `expire`)도 적용됩니다.

## JSON API

필요한 권한은 아래 표를 참고하세요. 예제는 대상을 생략하므로 인스턴스 토큰으로 활성화된 모든 기기에 전송합니다. 기기 한 대로 테스트하려면 JSON에 `"deviceKeys":["<deviceKey>"]`를 추가하세요.

```bash
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"https://example.com/releases/v2.3.1"}'
```

| 엔드포인트 | 권한 | 설명 |
| --- | --- | --- |
| `POST /api/send` · `POST /api/schedule` | `send` | 즉시 전송하거나 예약합니다. [대상과 전송 시점](#대상과-전송-시점)을 참고하세요. `title`, `subtitle`, `body`, `markdown`, `ciphertext` 중 하나 또는 `delete:true, id`가 필요합니다. [이벤트 메타데이터](/ko/docs/events/)도 받습니다. |
| `GET /api/questions/:id`(`?wait=0..60`) | `send` | 질문 상태(`choices`, `answer`, `answeredAt`, `answeredBy`, `deadlineAt`, `expired`, `verified`) 조회 또는 롱 폴링. 질문을 보낸 사람이나 `admin` 토큰만 읽을 수 있습니다. 그 외에는 `404`를 반환합니다. |
| `GET /api/scheduled`(`?status=&limit=&cursor=`) · `DELETE /api/scheduled/:id` | `read` · `admin` | 예약 푸시 목록 조회(최신순) 또는 `pending` 작업 취소 |
| `GET /api/devices` | `read` | 기기 목록(`groups`, `group`, `approval: active\|pending\|disabled`, 이전 `pending`/`disabled` 필드) |
| `PATCH /api/devices/:id` · `DELETE /api/devices/:id` · `POST /api/devices/:id/rotate-key` | `admin` | 기기 수정(`name`, `groups`, `mutedGroups`, `disabled`, `ownerId`), 삭제 또는 `deviceKey` 교체 |
| `POST /api/devices/bulk` | `admin` | 최대 500개 `ids`를 일괄 처리합니다(`approve`, `disable`, `delete`, `addToGroup` + `group`, `setOwner` + `ownerId`). `{changed, missing}`을 반환합니다. |
| `GET/POST /api/groups` · `PATCH/DELETE /api/groups/:id` | `admin` | 기기 그룹 관리(`{id, name, isDefault, deviceCount, createdAt}`) |
| `GET /api/messages` · `GET /api/messages/:id` | `read` | 보관된 메시지 목록과 상세 정보(`?group=&q=&since=&until=&limit=&cursor=` + [이벤트 필터](/ko/docs/events/)) |
| `POST /api/messages/:id/read` · `POST /api/messages/read-all` · `DELETE /api/messages/:id` | `admin` | 읽음 표시 또는 삭제 |
| `GET/POST /api/silences` · `DELETE /api/silences/:id` | `admin` | 인스턴스 전체의 이벤트 음소거 규칙 |
| `GET /api/logs`(`?status=&device=&since=&until=&limit=&cursor=`) | `read` | 전송 로그(`limit` 최대 500, 기본값 100) |
| `GET /api/admin/stats` | `read` | 기기 수, 24시간 전송 통계, `questionClosures` 집계 |
| `GET /api/vapid-key` · `POST /api/subscribe` · `GET /api/version` | 공개 | VAPID 키, 기기 등록, `{version, commit}` |

### 대상과 전송 시점

- 비어 있지 않은 `deviceKeys` 배열, 기기 그룹 이름 `toGroup`, `userId` 순으로 처음 적용 가능한 대상을 선택합니다. `userId`는 기기 등록 라벨로 계정의 `ownerId`와 별개입니다. 여러 대상의 교집합을 구하지 않습니다. `group`은 메시지 분류에만 사용합니다.
- 일반 알림은 대상을 생략하면 전체에 발송됩니다. 빈 대상은 거부됩니다. 질문은 개인 토큰 또는 기기 키 하나를 사용하세요. 그룹이나 여러 키에는 `allowMultiple: true`(MCP는 `allow_multiple: true`)가 필요합니다. 첫 번째 유효한 답변이 채택됩니다.
- `scheduledAt`에는 시간대가 포함된 ISO 8601 타임스탬프 또는 Unix 초나 밀리초를 사용하세요. `/api/send`는 현재보다 1초 넘게 뒤인 시점만 대기열에 넣습니다. 유효하지 않은 시각으로 요청하면 즉시 전송될 수 있습니다. 예약을 필수로 지정하려면 `/api/schedule`을 사용하세요. 지난 시각을 지정하면 다음 Cron 검사 때 실행합니다.
- 즉시 전송 응답에서 `total`은 일치한 기기 수, `sent`는 푸시 서비스 접수 건수, `failed`는 실패 건수, `skipped`는 건너뛴 건수입니다. 대기열에 등록된 요청은 `scheduled: true`와 대기 중인 작업을 취소하는 데 사용할 작업 `id`를 반환합니다.

### 기기 API

`Authorization: Device <deviceSecret>`을 사용하세요. 토큰, 마스터 키, 관리자 세션은 사용할 수 없습니다. 인증된 기기 요청은 `lastSeenAt`을 시간당 최대 한 번 갱신합니다. 비활성 기기는 `DEVICE_INACTIVE_DAYS`일이 지나면 정리됩니다(기본값 30, `0`은 비활성화).

| 엔드포인트 | 설명 |
| --- | --- |
| `GET /api/me` · `PATCH /api/me` | 자신의 기기 메타데이터. `PATCH`는 `name`과 `mutedGroups`만 허용합니다. |
| `PUT /api/me/subscription` | `{ previousHash, endpoint, keys: { p256dh, auth } }`로 기기 구독을 복구합니다. `GET /api/me`의 최상위 `subscriptionHash`(UTF-8 `JSON.stringify([endpoint, p256dh, auth])`의 SHA-256 16진수)를 사용하세요. 자동 복구에는 `recovery: true`를 추가해 활성 승인 상태를 요구하세요. 성공하면 204, 스냅샷이 오래되었거나 엔드포인트가 충돌하거나 복구 대상이 비활성 상태이면 409를 반환합니다. 재시도하기 전에 상태를 다시 확인하세요. |
| `POST /api/me/seen` | 하트비트(`204`, 서비스 워커가 시간당 최대 한 번 호출) |
| `GET /api/me/messages`(`?group=&limit=&cursor=&open=&facets=`) · `GET /api/me/summary` | 기기에 표시되는 수신함(`open=1`은 미응답 질문만 조회, `facets=0`은 `groups`와 `unread` 생략) 또는 요약만 조회 |
| `GET /api/me/messages/:id` · `POST .../read` · `POST .../unread` · `POST /api/me/messages/read-all` · `DELETE /api/me/messages/:id` | 상세 정보 조회, 기기별 읽음 상태 변경 또는 로컬에서 숨기기 |
| `POST /api/me/messages/:id/answer` · `POST .../answer/challenge` | 질문에 응답합니다(`{choice}` 또는 `{text}`와 선택적 WebAuthn `assertion`). 첫 답변만 처리합니다(중복 `409`, 만료 `410`). |

승인 대기 중이거나 비활성화된 기기의 수신함은 비어 있습니다. `approval`(`active`/`pending`/`disabled`)로 상태를 구분하세요.

다중 사용자 모드에서 `/api/me/summary`, `/api/me/messages` 및 그 하위 경로는 기기 소유자의 앱 세션도 요구합니다. `401 sign_in_required`이면 로그인하고 `403 claim_required`이면 기기 소유권을 확인하세요. `GET /api/me`에는 기기 시크릿만 있으면 됩니다.

### 질문

모든 전송 요청에 `choices`(선택지 2~4개, 배열 또는 CSV)나 `"allowText": true`(최대 1,000자)를 추가하거나 둘 다 사용할 수 있습니다. `answerWithin`은 60~604800초이며 기본값은 24시간입니다. 답변을 받거나 만료되면 D1에 `closed_at`을 지정하고 다른 적격 수신 기기를 대상으로 지속성 있는 `question_closures` 작업을 대기열에 넣습니다. 수동형 `question-closed` 알림의 태그는 `q-<messageId>`이며 미리보기는 120자입니다. 응답한 기기는 제외하며 수신함, 읽지 않은 개수, 전송 로그를 추가하지 않습니다. 종료 알림을 받으려면 수신함에 표시되는 `sent` 행과 현재 구독의 `sent` 또는 `realert` 영수증이 모두 같은 식별 정보에 속해야 합니다.

#### 민감한 답변(패스키)

`requirePasskey`에 `true` 또는 보호할 선택지 목록을 지정하세요. 보호된 답변에는 `POST /api/me/messages/:id/answer/challenge`, WebAuthn 어설션, `POST /api/me/messages/:id/answer` 순으로 진행해야 합니다. 그렇지 않으면 `403 passkey_required`를 반환합니다. 대상 기기의 소유자 중 패스키가 등록된 사람이 없으면 `409 passkey_not_enrolled`가 반환됩니다. `GET /api/questions/:id`는 `verified: true`를 보고합니다.

대시보드에서는 `GET /api/admin/passkeys`로 패스키를 나열하고 `DELETE /api/admin/passkeys/:id`로 삭제합니다. 등록은 `POST /api/admin/passkeys/register/options`에 이어 `POST /api/admin/passkeys/register`를 호출하세요. API 토큰으로는 패스키를 등록할 수 없습니다. 다중 사용자 모드에서는 관리자 계정으로 로그인하세요.

### 질문 종료 진단

`GET /api/admin/stats`의 `questionClosures`에는 보관 중인 행의 집계가 포함됩니다. `states`는 `pending`, `leased`, `retry`, `delivered`, `permanent_failed`, `canceled`입니다. `reasons`는 `accepted`, `transport`, `provider_5xx`, `rate_limited`, `provider_4xx`, `subscription_gone`, `configuration`, `ineligible`, `no_recipients`, `attempts_exhausted`, `age_exhausted`, `retry_after_expiry`입니다. `due`, `oldestDueAgeSeconds`, `maxAttempts: 8`, `maxAgeSeconds: 86400`, `leaseSeconds: 120`, `retentionSeconds: 604800`도 반환합니다. [배포 안내](/ko/docs/deployment/#질문-종료-작업-복구)를 참고하세요.

### 반복 알림

`level: "critical"`에 `retry`(`60`초 이상)와 `expire`(기본 3600초, 최대 10800초, `ttl`을 초과할 수 없음)를 지정하면 매분 실행되는 Cron이 같은 알림 `id`로 푸시를 반복합니다. 로그에는 `realert`로 기록하며 초기 푸시를 받지 못한 기기는 `sent`로 기록합니다. 열거나 탭하거나, 답변하거나, 읽음 표시하거나, 숨기거나, 삭제하거나, 교체하거나, 질문의 기한이 지나면 반복을 중단합니다. 발신자의 [전송 한도](#요청-속도-제한)에 포함되며 음소거된 그룹은 음소거 상태를 유지합니다. 반복 알림은 항상 보관합니다.

### 전송 동작

- **페이로드 한도.** Web Push 한도는 약 4KB입니다. JSON을 3,000바이트로 제한하고 `copy`를 제거한 다음 `body`, `subtitle`, `title` 순으로 코드 포인트 단위로 자릅니다. 전체 텍스트는 보관함에 저장됩니다. 암호화된 페이로드가 한도를 넘으면 보관 또는 예약 전에 `413`을 반환합니다.
- **재시도 및 정리.** 5xx 또는 네트워크 오류는 한 번 재시도합니다. 429는 `Retry-After ≤ 2s`인 경우 한 번 재시도합니다. 404 또는 410은 기기를 삭제하고 403은 `VAPID rejected`를 로그에 남깁니다. 예약 상태는 `pending`, `sending`(10분 넘게 갱신되지 않으면 `failed`), `sent`, `failed`, `canceled`입니다.
- **보관 기간.** 시간별 Cron은 `RETENTION_DAYS`일보다 오래된 완료 예약 푸시와 수신함에 연결되지 않았거나 참조가 끊긴 로그를 정리합니다. 기본값은 30일이며 `0`이면 모두 보존합니다.

### 기기 그룹

새 기기는 `default`(ID 1)에 들어갑니다. `/api/subscribe`에서 클라이언트가 보낸 `group`과 `tags`는 무시됩니다. `toGroup`은 그룹 이름으로 전송 대상을 지정합니다. `GET/POST /api/groups` 및 `PATCH/DELETE /api/groups/:id`로 그룹을 관리합니다. `default`의 이름은 바꿀 수 있지만 삭제할 수 없습니다. `PATCH /api/devices/:id`는 `groups: [...]` 또는 이전 필드인 `group`을 설정합니다. 응답에는 정렬된 `groups`와 `group: groups[0] ?? ""`가 포함됩니다.

### 기기 등록

`POST /api/subscribe`(`{endpoint, keys:{p256dh,auth}, userId?, name?, platform?, deviceSecret?}`)는 `endpoint`, `deviceSecret` 또는 `bb.install` 쿠키로 일치하는 기기를 찾습니다. `deviceKey`와 `userId`는 매칭에 사용하지 않습니다. 앱 사용자가 로그인한 경우, 첫 기기인 경우, `OPEN_REGISTRATION=true`인 경우, 유효한 `admin` 자격 증명을 제공한 경우에는 새 기기가 즉시 승인됩니다. 그 외에는 `pending`이며 유효하지 않은 자격 증명은 `AUTH_LIMITER`에 집계됩니다. `{success, id, deviceKey, group, userId, approval, pending, deviceSecret?}`를 반환합니다.

## 사용자 계정

`AUTH_MODE=accounts`인 경우에만 활성화됩니다. [배포 안내](/ko/docs/deployment/#사용자-계정workers-paid)를 참고하세요. 그 외에는 `404`를 반환합니다(`GET /api/account/mode` 제외). `ACCOUNT_LIMITER`, `AUTH_LIMITER` 및 동일 출처 CSRF 검사로 보호됩니다.

- **Better Auth(`/api/auth/*`).** `sign-in/email`, `get-session`, `sign-out`, `change-password`, `list-sessions`, `revoke-session(s)`, `revoke-other-sessions`를 제공합니다.
- **계정.** `GET /api/account/mode`, `POST /api/account/bootstrap`(`masterKey`, `email`, `name`, `password`), `POST /api/account/admin-session`, `POST /api/account/invite/{lookup,redeem}`, `POST /api/account/password-reset{/request,/lookup,}`을 제공합니다. 비밀번호는 10~256자이며 URL 프래그먼트에 토큰을 실어 보내고 비밀번호 재설정은 원자적으로 수행합니다.
- **사용자 기기와 토큰.** `GET /api/account/devices`, `POST /api/account/devices/claim`(`Authorization: Device <secret>`와 `expectedAccountId`, `expectedDeviceId`, `expectedClaimVersion` 필요, `transfer: true`는 선택 사항, 불일치 시 `409`), `PATCH/DELETE /api/account/devices/:id`, `GET/POST/DELETE /api/account/tokens`(토큰 소유자 기기로 제한된 개인 `send` 토큰), `GET/POST/DELETE /api/account/passkeys*`를 제공합니다.
- **관리자.** `GET/PATCH/DELETE /api/admin/users*`, `POST/DELETE /api/admin/invites*`, `POST /api/admin/users/:id/reset`을 제공합니다. `GET /api/devices` 응답에는 `owner`가 추가되고 `PATCH /api/devices/:id`는 `ownerId`를 받습니다.

## MCP

Bearer 토큰(`Authorization: Bearer <token>`)으로 `POST /mcp`의 Streamable HTTP를 사용하세요.

- `send` 권한은 `send_notification`, `schedule_notification`, `ask_human`(기본 선택지 `Deny`/`Approve`, `wait_seconds` 기본 120·최대 300, `deadline_seconds` 3600, `allow_text`, `require_passkey`), `get_answer`를 허용합니다.
- `read` 권한은 `list_scheduled`, `list_devices`, `list_messages`, `search_messages`, `get_message`, `get_message_group`을 허용합니다.

## 종단 간 암호화

수신 기기의 **설정 → 종단 간 암호화 키**에 공유 키를 저장하세요. 아래 AES-128-CBC 예제에는 16바이트 UTF-8 키가 필요합니다. `BIUBIUBIU_KEY`를 동일한 텍스트로, `DEVICE_KEY`를 수신 기기의 키로 지정하고 예제 호스트를 바꾸세요. 이 스크립트는 OpenSSL과 xxd를 사용합니다. 메시지마다 새 16바이트 IV를 만들어 32자의 16진수로 전송합니다. 암호문만 Base64로 인코딩합니다.

```bash
iv=$(openssl rand -hex 16)
ciphertext=$(printf '%s' '{"body":"secret"}' |
  openssl enc -aes-128-cbc -K "$(printf '%s' "${BIUBIUBIU_KEY:?}" | xxd -p -c 32)" -iv "$iv" -a -A)
curl --fail-with-body https://push.example.com/push \
  --data-urlencode "device_key=${DEVICE_KEY:?}" \
  --data-urlencode "ciphertext=$ciphertext" --data-urlencode "iv=$iv"
```

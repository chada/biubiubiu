---
title: 배포
description: Cloudflare CLI로 배포하고 시크릿, 사용자 계정 및 인스턴스 설정을 관리하세요.
---

## Cloudflare에 배포

두 방법 모두 본인의 Cloudflare 계정에서 Workers와 D1을 사용해 biubiubiu를 실행합니다.

- **표준 설정** — [웹 설치 도구 열기](/deploy/?lang=ko). Git 계정이나 로컬 Node.js가 필요하지 않습니다.
- **코드 수정 또는 기여** — Git과 Node.js 24.22+(24.x)를 사용해 [GitHub 포크에서 배포](#수동-배포)하세요. 설치 도구가 비공개이거나 이용할 수 없는 경우에도 이 방법으로 배포할 수 있습니다.

### 웹 설치 도구

**Workers & Pages**에서 workers.dev를 활성화하세요. [설치 도구](/deploy/?lang=ko)에서 계정 ID를 입력하고 **개인 모드**(기본값) 또는 **다중 사용자 모드**(Workers Paid)를 선택합니다. 해당 계정을 승인하고 배포를 확인하기 전에 자동 생성된 `MASTER_KEY`를 저장하세요. 게시된 URL을 열고 `/admin`에서 로그인하세요.

설치 도구로 만든 인스턴스를 업데이트하려면 D1을 백업하고 **기존 인스턴스 업데이트**를 선택하세요. 기존 모드, 마스터 키, 데이터베이스는 유지됩니다. [설치 및 복구 안내](/ko/docs/web-installer/)를 참고하세요.

### 수동 배포

GitHub에서 [biubiubiu를 포크](https://github.com/chada/biubiubiu/fork)하면 원본 저장소와의 연결이 유지됩니다. 포크한 뒤 아래 명령으로 직접 배포해야 합니다. `YOUR-USERNAME`을 본인의 사용자 이름으로 바꾸고 포크를 클론하세요. 이미 체크아웃했다면 `npm ci`부터 시작하세요.

```bash
git clone https://github.com/YOUR-USERNAME/biubiubiu.git
cd biubiubiu
npm ci
npx cf login
npx cf d1 create --name biubiubiu-db
```

Git 추적에서 제외된 `cloudflare.local.json` 파일을 만들고 Worker 이름과 앞 명령에서 얻은 D1 UUID를 입력하세요.

```json
{
  "name": "my-push",
  "databaseId": "00000000-0000-4000-8000-000000000067"
}
```

새 `MASTER_KEY`를 생성해 비밀번호 관리자에 저장하세요. Git 추적에서 제외된 비공개 `.env.deploy` 파일에 `MASTER_KEY=...` 형식으로 입력하세요. 개발 환경에는 별도의 키를 사용하세요.

```bash
npm run deploy -- --secrets-file .env.deploy
```

cf가 출력한 URL을 열고 `/admin`에서 로그인하세요. 배포 스크립트는 Worker를 빌드하고, 남은 D1 마이그레이션을 적용한 뒤, 빌드 결과를 게시합니다. 기존 시크릿을 유지한 채 업데이트하려면 `npm run deploy`를 실행하세요.

### 설정

앱 설정은 `cloudflare.config.ts`에 정의합니다. 선택 설정인 `domains`(사용자 지정 호스트 이름 배열), `compatibilityDate`, `vars`(문자열 값), `email`(이메일 바인딩 활성화)은 `cloudflare.local.json`에 넣을 수 있습니다. 설정을 수정하면 개발 서버를 다시 시작하세요.

CI에서는 파일 대신 `BIUBIUBIU_SETTINGS`에 JSON 내용을 넣으세요. `CLOUDFLARE_API_TOKEN`과 `CLOUDFLARE_ACCOUNT_ID`도 지정하세요.

마이그레이션을 적용하거나 코드를 업로드하지 않고 빌드를 검사하려면 `npm run build`에 이어 `npx cf deploy --prebuilt --dry-run`을 실행하세요. 웹사이트는 별도의 `site/cloudflare.config.ts`를 사용합니다. 웹 설치 도구는 `BIUBIUBIU_GENERIC=1`을 설정해 비공개 설정을 제외합니다.

### 버전 확인 및 업데이트

**설정**에서 실행 중인 버전을 확인하거나 `curl https://push.example.com/api/version`을 실행하세요. [변경 기록](https://github.com/chada/biubiubiu/blob/main/CHANGELOG.md)을 검토하고 [릴리스](https://github.com/chada/biubiubiu/releases)를 선택하세요. 업그레이드 전에 Cloudflare D1 대시보드에서 데이터베이스를 내보내고 백업을 검증한 뒤 비공개로 보관하세요. 백업에는 메시지, 구독 및 서명 키가 포함될 수 있습니다. 자세한 내용은 [개인정보 보호](/ko/docs/privacy/)를 참고하세요.

릴리스를 체크아웃하고 `npm ci`를 실행한 뒤 `npm run deploy`로 배포하세요.

### 업그레이드 참고 사항

- `0019_perf_indexes_fts.sql`은 `messages_fts`(FTS5 trigram, 트리거 및 이전 데이터 채우기)와 부분 인덱스 `idx_push_logs_inbox`를 추가합니다.
- `0021` 마이그레이션 후에는 로그인한 상태에서 앱을 열어야 알림이 재개됩니다. 로그아웃하거나 세션이 만료되면 전송이 중단됩니다. 승인 요청은 앱에서 확인하세요.
- `0018_question_closure_outbox.sql`은 `question_closures`, `devices.notification_version`과 `notification_identity`, `push_logs` 스냅샷 열 및 질문 종료 트리거를 추가합니다. `drizzle-kit generate` 실행 시 이 트리거와 `0017` 트리거를 보존하세요. 이미 종료된 질문은 소급하여 채우지 않습니다. 백업한 다음 마이그레이션을 적용하고 해당 버전의 Worker를 함께 배포하세요.
- `0017`은 `devices.claim_version`과 트리거를 추가합니다. 기기를 연결하거나 이전할 때 확인된 `expectedAccountId`, `expectedDeviceId`, `expectedClaimVersion`이 필요하며, 조건을 충족하지 않으면 `409`가 반환됩니다.
- `0007`은 `groups`를 관리자가 관리하는 다대다 그룹 관계로 변경합니다. `default`의 ID는 항상 1입니다. 되돌리려면 백업이 필요합니다.
- `0006`은 Better Auth 및 `invites` 테이블을 추가합니다. Drizzle Kit가 `workers/db/schema.ts`를 바탕으로 생성합니다.
- `0002`–`0005`는 기기 시크릿, 수신함, `api_tokens`, `settings`를 추가합니다.

## 로컬 개발

Node.js 24.22+(24.x)가 필요합니다.

```bash
npm install
npm run setup        # 파일이 없으면 .dev.vars에 MASTER_KEY 및 VAPID 키를 기록
npm run db:migrate:local
npm run dev          # http://localhost:5173
npm test             # Vitest (Workers 런타임, D1, 클라이언트)
```

## 시크릿

| 이름 | 필수 | 설명 |
| --- | --- | --- |
| `MASTER_KEY` | 예 | 관리자 초기 설정, 대시보드 로그인 및 토큰 생성에 사용하는 키입니다. 교체하면 모든 세션이 무효화됩니다. |
| `VAPID_PUBLIC_KEY` | 아니요 | Base64url로 인코딩한 비압축 P-256 공개 키입니다. [VAPID 키](#vapid-키)를 참고하세요. |
| `VAPID_PRIVATE_KEY` | 아니요 | Base64url로 인코딩한 32바이트 원시 스칼라 또는 JWK JSON 문자열입니다. |
| `ADMIN_CONTACT` | 권장 | VAPID 요청에 전송되는 `mailto:you@example.com` 형식의 연락처입니다. 기본값은 `mailto:admin@example.com`입니다. |
| `OPEN_REGISTRATION` | 아니요 | `true`이면 모든 새 기기를 자동 승인합니다. |
| `RETENTION_DAYS` | 아니요 | 수신함 외 로그 및 완료된 예약 작업의 보관 일수입니다. 기본값은 `30`이며 `0`은 모두 유지합니다. |
| `DEVICE_INACTIVE_DAYS` | 아니요 | 지정한 일수 동안 활동이 없는 기기를 정리합니다. 기본값은 `30`이며 `0`은 정리를 비활성화합니다. |
| `CORS_ORIGINS` | 아니요 | 공개 send, vapid, version, questions 엔드포인트에서 허용할 출처를 쉼표로 구분합니다. 기본값은 `*`입니다. |
| `AUTH_MODE` | 아니요 | `accounts`는 [사용자 계정](#사용자-계정workers-paid)을 활성화합니다(Workers Paid). 설정하지 않으면 개인 모드입니다. |
| `PASSWORD_ITERATIONS` | 아니요 | 다중 사용자 모드에서 새 해시를 생성할 때 적용할 PBKDF2 반복 횟수입니다. 기본값과 최대값은 `100000`입니다. |
| `EMAIL_FROM` | 아니요 | 다중 사용자 모드의 이메일 발신 도메인에 있는 발신 주소입니다. `EMAIL` 바인딩이 필요합니다. |

로컬에서 `.dev.vars`를 생성하려면 `npm run setup`을 실행하세요. 다시 실행해도 기존 파일은 그대로 유지됩니다. 프로덕션에는 별도의 키를 생성하고(예: `openssl rand -base64 32`) 비밀번호 관리자에 저장하세요.

### VAPID 키

개발 키와 프로덕션 키를 분리하세요. `test/fixtures.ts`의 키는 공개 테스트 데이터이므로 실제 구독에는 사용하지 마세요.

`VAPID_PUBLIC_KEY`와 `VAPID_PRIVATE_KEY`를 설정하지 않으면 Worker가 처음 사용할 때 P-256 키 쌍을 생성하고 D1의 `settings`에 저장합니다. 두 시크릿을 설정하면 D1 값을 덮어씁니다. 키는 예를 들어 `npx web-push generate-vapid-keys`로 생성할 수 있습니다. 현재 사용 중인 VAPID 키를 교체하면 모든 기기에서 다시 구독해야 합니다.

## API 토큰

`MASTER_KEY`로 `/admin`에 로그인한 뒤 **API 토큰**에서 필요한 권한(`send`, `read`, `admin`)을 지정한 토큰을 만드세요. [API 레퍼런스](/ko/docs/api/#api-토큰과-권한)를 참고하세요.

## 요청 속도 제한

`cloudflare.config.ts`는 [Workers Rate Limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) 바인딩 네 개를 설정합니다. `namespace`는 `4101`–`4104`이며 계정의 기존 값과 충돌하면 변경하세요.

| 바인딩 | 한도 | 기준 키 | 적용 대상 |
| --- | --- | --- | --- |
| `AUTH_LIMITER` | 60초당 10회 | `CF-Connecting-IP` | 자격 증명 확인 실패 |
| `SEND_LIMITER` | 60초당 60회(`RATE_LIMIT_PER_MINUTE`) | 자격 증명의 SHA-256 또는 Bark 기기 키 | 전송. `workers/auth.ts`의 상수와 일치해야 합니다. |
| `ACCOUNT_LIMITER` | 60초당 10회 | 클라이언트 IP + 이메일의 SHA-256 | 다중 사용자 모드의 로그인, 비밀번호 변경, 초기 설정, 초대 및 재설정 |
| `RECOVERY_LIMITER` | 60초당 3회 | 이메일의 SHA-256 | 다중 사용자 모드의 비밀번호 재설정 요청 |

## 답변 수신 시 대기 요청 재개

`cloudflare.config.ts`는 SQLite 기반 `QuestionWaiter` Durable Object를 `QUESTION_WAITER`로 바인딩합니다. 이 바인딩은 무료 요금제에도 포함되며 `ask_human`, `get_answer`, `GET /api/questions/:id?wait=`를 답변 즉시 재개합니다. 응답을 놓쳤을 때를 대비해 30초 뒤 다시 읽습니다. 바인딩이 없으면 1.5초 간격으로 D1을 폴링합니다.

## 기기 승인

새 기기는 **기기** 화면에서 승인할 때까지 **승인 대기 중** 상태입니다. 다음의 경우는 예외입니다.

- 다중 사용자 모드의 앱에 로그인한 상태에서 등록한 기기
- 유효한 관리자 자격 증명으로 구독한 기기
- 서버에 처음 등록한 기기
- `OPEN_REGISTRATION=true`로 설정한 경우

## 사용자 계정(Workers Paid)

설치 도구에서 **다중 사용자 모드**를 선택하거나 수동으로 `AUTH_MODE=accounts`를 지정해 여러 사용자가 하나의 서버를 공유할 수 있습니다. 사용자마다 기기, 수신함, 개인 `send` 토큰을 사용할 수 있으며 초대와 이메일·비밀번호 로그인이 지원됩니다. 알림을 전송할 때는 로그인이 필요하지 않습니다.

새 인스턴스라면 [웹 설치 도구](/ko/docs/web-installer/)에서 **다중 사용자 모드**를 선택한 뒤 3단계로 이동하세요. 수동 배포는 1단계부터 시작하세요.

1. `cloudflare.config.ts`에 `ACCOUNT_LIMITER`와 `RECOVERY_LIMITER`가 있는지 확인하세요.
2. `cloudflare.local.json`에 `"vars": { "AUTH_MODE": "accounts" }`를 추가하거나 Worker 대시보드의 변수 설정에 같은 값을 지정하세요. 둘 중 한 곳에서만 설정한 뒤 `npm run deploy`를 실행하세요.
3. `/admin`을 열고 `MASTER_KEY`를 한 번 입력해 첫 관리자를 만드세요. 기존 기기는 모두 이 관리자에게 할당됩니다.
4. **사용자**에서 구성원을 초대하세요. 초대 링크는 48시간 동안 유효하며 `XXXX-XXXX` 형식의 코드도 제공됩니다. iOS에서는 홈 화면 PWA 안에서 `/join`을 열고 코드를 입력하세요.

### 비밀번호 해시와 유료 요금제

PBKDF2-SHA256을 100,000회 반복하면 로그인당 약 20ms의 CPU 시간(전체 약 25ms)이 필요합니다. Workers Free의 CPU 제한인 10ms를 초과하므로 **다중 사용자 모드에는 Workers Paid가 필요합니다.** 개인 모드는 무료 요금제에서도 사용할 수 있습니다. `PASSWORD_ITERATIONS`는 새 해시에만 적용되며 기존 해시에는 각 반복 횟수가 기록되어 있습니다.

### 세션 및 마스터 키

앱 세션은 활동 시 갱신되며 유효 기간은 90일입니다. 대시보드 세션은 앱과 별개이며 12시간 동안 유지됩니다. `MASTER_KEY`는 Bearer 인증과 복구 로그인(**마스터 키로 로그인**)에 여전히 사용할 수 있습니다. `MASTER_KEY`를 교체하면 모든 계정이 로그아웃됩니다.

### 비밀번호 재설정

“비밀번호를 잊으셨나요?”를 사용하면 로그인한 기기로 재설정 알림이 전송됩니다. 이메일을 설정했다면 메일의 링크도 사용할 수 있습니다. 유효 기간은 30분입니다. 관리자는 **사용자 → 비밀번호 재설정**에서 24시간 동안 유효한 재설정 링크 또는 코드를 발급할 수 있습니다. 재설정하면 해당 사용자의 모든 세션이 무효화됩니다.

### 이메일(선택 사항)

이메일을 사용하지 않아도 링크 또는 코드로 초대 및 재설정을 할 수 있습니다. [Cloudflare Email Service](https://developers.cloudflare.com/email-service/)(Workers Paid)를 사용하려면 다음 절차를 따르세요.

1. Cloudflare Email Service에서 도메인의 발신을 활성화하고 DNS를 확인하세요.
2. `cloudflare.local.json`에서 `"email": true`로 설정하고 `vars`에 `"EMAIL_FROM": "push@example.com"`을 추가하세요.
3. `npm run deploy`를 실행하고 `GET /api/account/mode`가 `"emailEnabled": true`를 반환하는지 확인하세요.

데이터를 보존한 채 다중 사용자 모드를 비활성화하려면 `AUTH_MODE=master`로 설정하거나 변수를 제거하세요.

## Cron 트리거

| 일정 | 작업 |
| --- | --- |
| `* * * * *` | 시간이 된 예약 푸시와 반복 알림을 전송하고, 답변이 없는 질문을 만료시키며, `question_closures`를 처리하거나 재시도합니다. |
| `17 * * * *` | 매시간 만료된 메시지, 로그, 예약 푸시, 인증 챌린지, 비활성 기기 및 만료된 계정과 초대를 정리합니다. |

### 설치된 앱이 푸시를 받지 못하는 경우

앱을 다시 열기 전에 OS, 브라우저, 마지막 알림 수신 성공 시간, 기기 승인 상태, 마지막 활동 시간 및 전송 상태 코드를 기록하세요. 앱을 열면 활동 시간이 갱신되고 교체된 구독이 복구될 수 있습니다. 보고서에는 페이로드, 구독 URL, 키와 자격 증명을 포함하지 마세요.

- **기기가 목록에 없는 경우.** 푸시 서비스가 404 또는 410을 반환하면 해당 버전의 구독이 삭제됩니다. 이전 버전의 요청이 뒤늦게 실패해도 대체 구독은 삭제되지 않습니다. 기본적으로 시간별 정리 작업은 30일 동안 활동이 없는 기기도 삭제합니다(`DEVICE_INACTIVE_DAYS`). 정리 작업으로 기기가 사라졌다고 판단하기 전에 설정한 일수와 타임스탬프를 확인하세요. 삭제된 기기는 다시 등록해야 하며 재승인이 필요할 수 있습니다.
- **마지막 활동 시간.** 등록 및 인증을 거친 기기 요청은 활동으로 집계됩니다. 서비스 워커는 푸시가 도착하면 최대 한 시간에 한 번 하트비트 전송을 시도합니다. 이때 IndexedDB의 기기 자격 증명과 네트워크 연결이 필요합니다. 주기적으로 깨어나는 작업은 없습니다. 정리 작업은 마지막 활동 시간을 사용하고 오래된 레코드에서 해당 값이 없으면 수정 시간, 생성 시간 순서로 사용합니다.
- **기기가 목록에 남아 있는 경우.** 승인 대기 또는 비활성 상태인지, 전송 대상과 음소거된 그룹은 무엇인지 확인하세요. 푸시 서비스의 2xx는 요청을 접수했음을 나타냅니다. OS의 알림 설정과 집중 모드를 확인하세요. 403이면 VAPID 설정을, 429 또는 5xx이면 속도 제한이나 서비스 장애를 확인하세요.
- **복구.** 온라인 상태에서 설치된 앱을 여세요. 앱은 시작하거나 화면에 다시 표시될 때 현재 브라우저 구독을 서버의 구독과 비교해 주소나 키 변경을 복구합니다. 이 과정은 놓친 [구독 변경 이벤트](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/pushsubscriptionchange_event)나 백그라운드 동기화 실패를 보완합니다. 브라우저가 구독을 잃었지만 알림 권한이 여전히 허용되어 있으면 앱은 저장된 자격 증명으로 같은 활성 기기의 구독을 복원하려고 시도합니다. 서버가 기기를 확인하고 구독 해시를 제공해야 합니다. 동시에 업데이트가 발생했다면 현재 기기, 승인 상태, 구독이 일치할 때 복구된 것으로 간주합니다. 일시적인 오류는 앱이 표시되고 온라인 상태일 때 5초, 30초, 120초 후에 최대 세 번 재시도합니다. 앱이 다시 화면에 표시되거나 온라인으로 돌아오면 기한이 지난 재시도가 재개됩니다. 앱이 닫혀 있는 동안에는 복구할 수 없습니다. 자동 복구에 실패하면 **알림 켜기**를 사용하세요. 권한이 차단되었다면 먼저 설정에서 허용하세요. [iOS 및 iPadOS 16.4 이상](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)에서는 홈 화면 앱을 열고 버튼을 탭하여 권한을 요청하세요.

문제가 발생했으면 **설정 → 최근 푸시 진단**에서 로컬에 저장된 최신 결과와 시간을 확인하세요. 구독이 없다는 진단은 브라우저 쪽 구독이 사라졌음을 뜻합니다. 자격 증명이 거부되었다면 기기 API에서 401을 반환한 것입니다. 구독 실패를 해결하려면 사용자가 직접 조작해야 할 수 있으며, 동기화 실패는 앱이 서버의 구독 정보와 일치시키지 못했다는 뜻입니다. 자동 복구 성공만으로는 이전 구독이 사라진 원인을 확인할 수 없습니다.

### 질문 종료 작업 복구

질문 종료 작업은 D1 임대를 사용합니다. 관련 상수는 `question-outbox.ts`에 정의되어 있습니다.

- **처리 한도.** 실행당 최대 50개 작업, 동시 fetch 6개(20초 후 중단), 작업당 최대 8회 처리권 획득, 최대 수명 24시간(`maxAgeSeconds: 86400`), 임대 120초입니다. 재시도 간격은 `30s * 2^(attempt-1)`로 계산하고 최대 1시간이며 `Retry-After`를 따릅니다. 종료 상태 레코드는 7일간 유지하고 실행당 최대 200개를 정리합니다.
- **모니터링.** `GET /api/admin/stats`의 `questionClosures`를 확인하세요. `transport`, `provider_5xx`, `rate_limited`는 자동으로 재시도합니다. `configuration`은 VAPID 설정 문제를 나타냅니다. `provider_4xx`, `subscription_gone`, `ineligible`, `no_recipients`, `attempts_exhausted`, `age_exhausted`, `retry_after_expiry`는 최종 상태입니다. 확인 없이 다시 실행하지 말고 필요한 경우 새 질문을 보내세요.
- 구조화 로그는 0이 아닌 `question_closures` 집계 또는 `question_closure_processor` 이벤트를 남깁니다. 시크릿, 엔드포인트 및 페이로드는 포함되지 않습니다.

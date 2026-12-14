---
title: 웹 설치 도구
description: 브라우저에서 biubiubiu 인스턴스를 설치, 업데이트 또는 복구하세요.
---

신뢰할 수 있는 기기에서 [설치 도구를 여세요](/deploy/?lang=ko). workers.dev의 개인 인스턴스는 무료 요금제로 실행할 수 있습니다. 접근이 제한되거나 코드를 맞춤설정하려면 [GitHub 포크에서 배포](/ko/docs/deployment/#수동-배포)하세요.

헤더에서 English, 简体中文, 日本語, 한국어 또는 Español을 선택하세요. 언어를 변경해도 진행 단계와 입력 내용이 유지됩니다. 권한을 승인하기 전에는 완료한 단계로 돌아가 배포 대상을 변경할 수 있습니다. 승인한 후 계정을 바꾸려면 **다시 시작**을 선택하세요.

## 로그인 방식 선택

새로 설치할 때는 Cloudflare 계정 ID를 입력하면서 **로그인 방식**을 선택하세요. 어느 방식이든 자동 생성된 `MASTER_KEY`를 저장하세요.

| 모드 | 적합한 경우 | 첫 로그인 |
| --- | --- | --- |
| **개인 모드**(기본값) | 한 사람이 한 대 이상의 기기를 사용합니다. 무료 요금제로 이용할 수 있습니다. | `/admin`에서 마스터 키를 입력하세요. |
| **다중 사용자 모드** | 사용자별 계정, 수신함 및 개인 전송 토큰이 필요합니다. Workers Paid 요금제가 필요합니다. | **관리 페이지 열기**를 선택하고 `/admin`에서 마스터 키로 첫 관리자를 만드세요. |

**다중 사용자 모드**를 선택하기 전에 배포할 계정의 요금제를 확인하세요. 설치 도구에 요금제를 확인하거나 구입하는 기능은 없습니다. 관리 버튼은 `/admin`을 열고, URL 복사 버튼은 기기에서 사용하는 인스턴스의 루트 주소를 복사합니다.

## 설치

1. Cloudflare에 로그인합니다. 필요하면 **Workers & Pages**에서 workers.dev 하위 도메인을 설정하세요. 배포할 계정의 [계정 ID](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/)를 복사합니다.
2. **새 인스턴스**를 선택하고 ID를 붙여 넣은 뒤 로그인 방식을 선택하고 자동 생성된 Worker 이름을 기록하세요. 입력했던 계정을 승인합니다. Workers Scripts와 D1 쓰기 권한은 해당 계정의 다른 리소스에도 영향을 줄 수 있으므로 승인 내용을 신중하게 확인하세요. 전용 계정을 사용하면 영향 범위를 줄일 수 있습니다. 사용량과 한도는 해당 계정에 적용됩니다.
3. 계정, 로그인 방식, Worker와 데이터베이스를 확인하세요. 배포를 확인하기 전에 생성된 마스터 키를 비밀번호 관리자에 저장하세요. 키를 잃어버리면 Worker 설정에서 `MASTER_KEY` 시크릿을 교체하세요. 기존 키 또는 Cloudflare API 토큰을 설치 도구에 붙여 넣지 마세요.
4. 탭을 열어 두세요. Cloudflare에서 게시 요청을 확인하면 DNS가 반영되기를 기다렸다가 URL을 여세요. 위에서 설명한 방식으로 처음 로그인한 다음 기기에서 알림을 켜고 수신 여부를 확인하세요. 게시와 별개로 실제 전송과 Cron 실행 여부를 확인해야 합니다. 설치를 시도한 뒤에는 [OAuth 접근 권한을 확인하거나 취소](https://dash.cloudflare.com/?to=/profile/access-management/authorization)할 수 있습니다.

## 인스턴스 모드 확인

인스턴스에서 `/api/account/mode`를 여세요. 예를 들어 `https://push.example.com/api/account/mode`로 접속합니다. 이 읽기 전용 엔드포인트는 마스터 키 없이 사용할 수 있습니다.

- `"mode": "master"`는 개인 모드입니다.
- `"mode": "accounts"`는 다중 사용자 모드입니다. `hasUsers`가 false라면 기존 마스터 키를 사용해 `/admin`에서 첫 관리자를 만드세요. `emailEnabled`가 false여도 링크나 코드로 초대할 수 있습니다.

로그인 방식 선택 항목이 없다면 **새 인스턴스**를 선택했는지 확인하고 설치 도구 버전을 확인하세요. 이전 버전은 개인 인스턴스만 만들 수 있습니다.

## 업데이트 및 복구

업데이트 시 현재 로그인 방식이 유지됩니다. 설치 도구에서 만든 인스턴스에 `AUTH_MODE`가 없거나 값이 `master`이면 개인 모드가 유지됩니다. 값이 `accounts`이면 다중 사용자 모드가 유지됩니다. 업데이트 중에는 모드를 전환할 수 없습니다. 처음 배포할 때 Worker 업로드 후 중단되었다면 업데이트를 마치고 기존 마스터 키로 설정을 완료하세요.

Cloudflare 대시보드에서 `AUTH_MODE`를 변경했다면 배포가 끝난 뒤 로그인 방식을 확인하고 업데이트를 시작하세요. 업데이트 도중에 설정을 변경하면 변경 사항이 덮어써질 수 있습니다.

웹사이트를 게시할 때마다 해당 커밋의 범용 앱이 패키지에 포함됩니다. 화면에 표시되는 버전과 짧은 커밋 해시를 확인해 원하는 변경 사항이 포함되어 있는지 확인하세요. 사용자 인스턴스는 직접 업데이트해야 합니다. D1을 백업하고 UTC 시간, 현재 Worker 버전 및 예약 작업을 기록한 뒤 **기존 인스턴스 업데이트**를 선택하고 기존 Worker 이름을 입력하세요. 권한을 승인한 후 백업 여부를 확인하세요. 한 번에 하나의 배포만 실행하고 매번 권한을 다시 승인하세요. 설치 도구는 설치 표시, 시크릿 바인딩, D1 ID와 이름, 마이그레이션 기록을 검사합니다. 자동 생성된 VAPID 키를 포함한 기존 D1과 `MASTER_KEY`를 유지하고, 남은 마이그레이션을 적용하고, 앱과 예약 작업을 교체하고, workers.dev를 활성화합니다. 별도의 사용자 지정 바인딩을 추가했거나 모드 값이 유효하지 않은 설치 및 Git으로 설치한 인스턴스는 [수동 배포](/ko/docs/deployment/#수동-배포)를 사용하세요. 업데이트하면 코드나 설정을 직접 편집한 내용이 교체될 수 있습니다.

요청이 실패해도 일부 리소스는 이미 변경되었을 수 있습니다. 여러 서비스에 걸친 트랜잭션은 제공되지 않으며 리소스가 자동으로 삭제되지 않습니다.

- **권한, 도메인 또는 대상 확인 오류.** 계정, 부여된 권한, workers.dev 등록 여부 및 인스턴스 이름을 확인하세요. 취소되었거나 코드가 만료되었거나 사이트 빌드가 변경된 경우 다시 시작하세요.
- **업로드, 사용량 한도 또는 연결 오류.** 먼저 Workers & Pages와 D1을 확인하세요. 사용하지 않는 신규 데이터베이스만 남았다면 이름과 내용을 확인한 후 수동으로 삭제하세요. 새로 설치하면 새 이름이 생성됩니다. Worker가 이미 있으면 바인딩을 확인한 다음 업데이트를 사용하세요.
- **마이그레이션 실패.** 데이터베이스를 검사하고 D1 콘솔에서 `SELECT * FROM d1_migrations ORDER BY id`를 실행하세요. 각 파일은 해당 이력 레코드 삽입과 함께 제출됩니다. 재시도하기 전에 스키마를 확인하세요. 파일이 일부만 적용되었거나 기록이 어긋나면 중단하세요. 상황에 따라 내보내기 파일이나 [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)로 복구하세요. 복구하면 복구 시점 이후 작성된 데이터가 사라질 수 있습니다.
- **Worker는 업로드되었으나 일정 등록 또는 게시 실패.** Cron 트리거 두 개와 workers.dev 설정을 확인한 다음 업데이트를 다시 시도하세요. 호환되지 않는 릴리스를 되돌리려면 Durable Object 마이그레이션을 포함한 [Worker 롤백 제한 사항](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)을 검토하세요. 호환되는 데이터베이스는 별도로 복구하세요. 예약 작업과 도메인을 다시 확인하세요.

## 사이트 유지관리자용 활성화 절차

설정이 없으면 설치 요청이 차단됩니다. 웹 페이지에 Cloudflare API 토큰이나 OAuth 시크릿을 넣지 마세요.

1. 관리자 또는 OAuth Client Write 권한이 있는 구성원으로 [Manage Account → OAuth clients](https://dash.cloudflare.com/?to=/:account/oauth-clients)로 이동하세요. [비공개 클라이언트를 생성](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/)하고 이름과 로고를 입력하세요. 클라이언트 URL은 `https://biubiubiu.app`, 정확한 리디렉션 URI는 `https://biubiubiu.app/deploy/callback`으로 설정합니다. PKCE를 사용하는 인증 코드 방식을 선택하고 토큰 엔드포인트 인증은 **none**으로 지정하세요. 사이트 Worker가 서버에서 인증 코드를 교환하므로 CORS 권한은 필요하지 않습니다.
2. 필요한 **Workers Scripts Write**([업로드](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/update/), [자산](https://developers.cloudflare.com/workers/static-assets/direct-upload/), [하위 도메인](https://developers.cloudflare.com/api/workers/subdomains/methods/get/), [Cron](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/schedules/methods/update/)) 및 **D1 Write**([생성](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/create/), [쿼리](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/))만 선택하세요. 두 권한 범위의 실제 ID는 클라이언트나 [권한 범위 목록](https://developers.cloudflare.com/api/resources/iam/subresources/oauth_scopes/methods/list/)에서 복사하세요. 대시보드의 Workers → Edit 항목은 Workers Editor(`workers-scripts.edit`)를 선택합니다. 정확한 권한을 선택할 수 없으면 OAuth Client Write 권한으로 [Update OAuth Client](https://developers.cloudflare.com/api/iam/oauth-clients/methods/update/)를 호출해 아래의 범위 두 개만 지정하세요. 계정 목록, DNS, 영역, Git, 사용자 프로필, 오프라인 접근 권한은 필요하지 않습니다.
3. **biubiubiu-site**의 Settings → Variables and Secrets에서 `WIZARD_OAUTH` 텍스트 시크릿을 생성하고 JSON 값 `{"client":"<client ID>","scopes":["workers-scripts.write","d1.write"]}`을 입력하세요. 이 방식으로 공개 설정을 저장소와 분리해 보관합니다. 바인딩을 제거하면 새 요청을 차단합니다. `/deploy/*`를 분석, 캐싱, 요청 본문 수집 및 URL 쿼리 로깅 대상에서 제외하세요. 콜백 URL에는 일회용 코드가 잠시 포함됩니다.
4. 공개하기 전에 비공개 상태에서 검증하세요. Cron 트리거 두 개와 D1 데이터베이스 한 개를 만들 수 있는 별도 계정을 사용하세요. 수 MB의 패키지, 마이그레이션마다 필요한 쿼리, 파일마다 필요할 수 있는 업로드를 고려해 사이트 Worker의 CPU, 메모리, 하위 요청 한도를 확인하세요. 승인 취소, 새 설치, 실제 푸시, 예약 전송, 기존 데이터가 있는 업데이트, 권한 철회 및 복구를 테스트하세요. 업로드한 모듈의 의존 관계, D1 트리거와 정적 자산의 콘텐츠 유형을 확인하세요. 검토 후 테스트 리소스를 삭제하세요.
5. `cloudflare_oauth_client_publisher=`를 포함한 정확한 DNS TXT 값으로 클라이언트 도메인 인증을 완료하세요. 비공개 테스트와 검토를 마친 뒤 클라이언트 메뉴에서 공개로 전환하세요. **공개 상태로 전환하면 되돌릴 수 없습니다.** 공개 전환 후 `WIZARD_OAUTH` JSON에 `"visibility":"public"`을 추가해 비공개 테스트 알림을 없애세요. 다른 계정으로 권한 승인을 검증하세요.

## 로컬 검증

저장소 루트에서 `npm ci`, `npm ci --prefix docs`, `npm run site:prepare`를 차례로 실행하세요. 범용 설정으로 빌드하고 공개 배포 패키지를 조립한 뒤, 모의 HTTP 응답과 로컬 SQLite에서 실행되는 실제 마이그레이션으로 요청 처리기를 테스트합니다. 설치 도구가 비활성화되었을 때의 화면을 보려면 `npm run site:dev`를 실행하세요. 설치 요청은 프로덕션 오리진에서만 허용됩니다. 실제 OAuth 동작과 Cloudflare 호환성은 온라인에서 검증해야 합니다.

사이트 빌드 워크플로에는 배포 자격 증명이 필요하지 않습니다. 앱 패키지에는 Worker 모듈, 공개 정적 자산, SQL 및 허용 목록에 있는 런타임 설정이 포함됩니다. 앱을 변경하기 전에 새 바인딩, 자산 유형 및 Durable Object 마이그레이션을 검토하세요. 설치 도구는 `QuestionWaiter`의 v1 마이그레이션만 구현합니다.

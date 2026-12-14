---
title: GitHub Actions 실패 알림
description: CI가 실패하면 당직 기기로 실행 링크를 보내고, 반복 실패를 저장소, 작업, 브랜치별로 묶습니다.
---

실패한 실행으로 연결되는 알림을 보냅니다. 표준 GitHub 이벤트만 필요하다면 아래 [GitHub 웹훅 설정](#github-웹훅-사용하기)으로 넘어가세요.

## 수신 대상 준비하기

1. [관리 대시보드](/ko/docs/console/)에서 `on-call` 기기 그룹을 만들고 테스트 기기를 추가합니다. 해당 기기에서 `ci` 카테고리가 음소거되어 있지 않은지 확인합니다.
2. 이 저장소에서 사용할 전용 API 토큰을 `send` 권한으로 만듭니다.
3. 저장소의 Actions 설정에서 인스턴스 URL(예: `https://push.example.com`)을 변수 `BIUBIUBIU_URL`로, 토큰을 시크릿 `BIUBIUBIU_TOKEN`으로 저장합니다. 신뢰할 수 있는 워크플로에서만 사용하세요. 그룹을 지정해도 인스턴스 전체 전송 권한을 가진 토큰의 권한 범위는 줄어들지 않습니다.

## 실패 후 알림 보내기

모니터링할 작업의 `steps` 목록 끝에 아래 단계를 추가하고 다른 `- name` 항목과 들여쓰기를 맞춥니다. 러너에는 Bash, curl, jq가 필요합니다. 이 단계는 `push` 이벤트에서 작업이 실패한 경우에만 실행됩니다. 풀 리퀘스트나 성공한 작업에는 실행되지 않습니다.

```yaml
- name: Notify on failure
  if: failure() && github.event_name == 'push'
  shell: bash
  env:
    PUSH_URL: ${{ vars.BIUBIUBIU_URL }}
    PUSH_TOKEN: ${{ secrets.BIUBIUBIU_TOKEN }}
  run: |
    set -euo pipefail
    : "${PUSH_URL:?}" "${PUSH_TOKEN:?}"
    jq -n \
      --arg repo "$GITHUB_REPOSITORY" \
      --arg job "$GITHUB_JOB" \
      --arg ref "$GITHUB_REF_NAME" \
      --arg url "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID" \
      '{title: ($repo + " · CI failed"), body: ($job + " · " + $ref),
        url: $url, source: "github-actions", severity: "error",
        fingerprint: ([$repo, $job, $ref] | join(":")),
        group: "ci", toGroup: "on-call"}' |
      curl -fsS --max-time 15 "${PUSH_URL%/}/api/send" \
        -H "Authorization: Bearer $PUSH_TOKEN" \
        -H 'Content-Type: application/json' --data-binary @- |
      jq -e '{sent, failed, skipped} | ., (.sent > 0)'
```

테스트 브랜치에서 알림 단계 바로 앞에 `run: exit 1` 단계를 임시로 추가합니다. 푸시한 뒤 알림을 열어 올바른 실행으로 이동하는지 확인하고 테스트 단계를 제거합니다. 로그의 `sent`는 푸시 서비스가 요청을 수락한 건수입니다. 값이 0이면 그룹 구성원과 카테고리 음소거 상태, [전송 기록](/ko/docs/console/#전송-기록-확인하기)을 확인하세요.

| 필드 | 동작 |
| --- | --- |
| `toGroup` | `on-call` 기기를 대상으로 합니다. 인스턴스 전체 권한이 있는 토큰으로 대상을 하나도 지정하지 않으면 모든 기기로 전송될 수 있습니다. |
| `group` | 메시지를 `ci`로 분류해 수신함에서 필터링하거나 기기별로 음소거할 수 있게 합니다. |
| `source`와 `fingerprint` | 같은 소유자 네임스페이스 안에서 저장소, 작업, 브랜치가 같은 실패를 묶으면서 개별 발생 내역은 보관합니다. 여러 워크플로에서 동일한 작업 이름을 사용한다면 워크플로 이름도 식별자에 포함하세요. |
| `severity` | 이벤트의 심각도를 나타냅니다. 알림 동작은 별도의 `level` 필드로 설정합니다. |

## GitHub 웹훅 사용하기

[GitHub 웹훅 설정과 연결 테스트](/ko/docs/integrations/github/#알림-테스트하기)를 참고하세요.

푸시, 이슈, 풀 리퀘스트, 워크플로 같은 표준 이벤트의 경우 GitHub에서 `https://push.example.com/<deviceKey>?template=github`에 JSON을 POST하도록 설정합니다. 필요한 이벤트만 구독하세요. 템플릿은 `X-GitHub-Event`를 읽으며 같은 실행의 이전 알림을 교체할 수 있습니다. 같은 실패가 두 방식으로 중복 보고되지 않도록 하세요.

URL을 아는 사람은 누구나 해당 기기로 보낼 수 있으므로 비공개로 보관하세요. 사용자 지정 헤더를 지원하는 발신 도구는 Bearer 토큰을 사용할 수 있습니다.

## 사용자 지정 JSON을 알림으로 변환하기

이 요청은 `{{job.name}}`을 제목에, `{{job.status}}`를 본문에 매핑합니다. 중괄호는 URL 인코딩되어 있습니다. 호스트를 바꾸고 토큰 환경 변수를 설정한 뒤 실행하면 제목이 **backup**, 본문이 **failed**인 알림이 표시됩니다.

```bash
curl -fsS 'https://push.example.com/api/send?template=custom&toGroup=on-call&group=ci&title=%7B%7Bjob.name%7D%7D&body=%7B%7Bjob.status%7D%7D' \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"job":{"name":"backup","status":"failed"}}'
```

템플릿 요청은 쿼리 매개변수에서 수신 대상을 가져오고 JSON 본문의 값으로 자리표시자를 채웁니다. 값이 없으면 빈 문자열로 처리합니다. [웹훅 템플릿](/ko/docs/api/#웹훅-템플릿)과 [개발자 이벤트](/ko/docs/events/)를 참고하세요.

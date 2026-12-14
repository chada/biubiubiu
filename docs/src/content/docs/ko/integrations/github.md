---
title: GitHub
description: 커밋, 이슈, 풀 리퀘스트, 릴리스, 워크플로 이벤트를 받습니다.
---

아래 URL을 저장소 웹훅에 사용합니다. 형식은 JSON으로 설정하고 받을 이벤트를 선택하세요. 프록시를 거치는 경우에도 `X-GitHub-Event` 헤더가 유지되어야 합니다.

```text
https://push.example.com/<deviceKey>?template=github
```

호스트는 자신의 인스턴스로, `<deviceKey>`는 [수신 기기의 키](/ko/docs/devices/#기기-승인-및-테스트)로 바꿉니다. 전체 URL을 아는 사람은 해당 기기로 알림을 보낼 수 있으므로 비공개로 보관하세요.

## 알림 테스트하기

실행 전에 `DEVICE_KEY` 환경 변수에 기기 키를 넣고 호스트를 바꿉니다.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=github" \
  -H 'X-GitHub-Event: ping' \
  -H 'Content-Type: application/json' \
  -d '{"repository":{"full_name":"demo/app"},"zen":"Ready."}'
```

`github` 카테고리에 **demo/app**이라는 제목과 `Webhook connected. Ready.`라는 본문이 표시됩니다.

푸시 알림에는 커밋 요약이 최대 5개까지 표시됩니다. 같은 풀 리퀘스트, 이슈, 릴리스 또는 실행을 업데이트할 때는 알림 ID를 재사용합니다. 특정 작업의 실패를 받으려면 조건부 [GitHub Actions 단계](/ko/docs/ci/#실패-후-알림-보내기)를 사용하고 같은 이벤트를 두 번 보고하지 않도록 하세요.

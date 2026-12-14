---
title: Slack 페이로드
description: 다른 도구가 보내는 Slack 형식의 텍스트, 첨부, 지원되는 Block Kit 콘텐츠를 받습니다.
---

Slack 페이로드를 생성하고 사용자 지정 대상을 허용하는 도구에 아래 URL을 사용합니다. 도구는 biubiubiu로 직접 전송합니다. 이 엔드포인트는 워크스페이스를 읽거나 채널을 동기화하지 않습니다.

```text
https://push.example.com/<deviceKey>?template=slack
```

호스트는 자신의 인스턴스로, `<deviceKey>`는 [수신 기기의 키](/ko/docs/devices/#기기-승인-및-테스트)로 바꿉니다. 전체 URL을 아는 사람은 해당 기기로 알림을 보낼 수 있으므로 비공개로 보관하세요.

## 알림 테스트하기

실행 전에 `DEVICE_KEY` 환경 변수에 기기 키를 넣고 호스트를 바꿉니다.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=slack" \
  -H 'Content-Type: application/json' \
  -d '{"attachments":[{"title":"Build failed","text":"Check the test log","color":"danger"}]}'
```

`slack` 카테고리에 **Build failed**라는 제목과 **Check the test log**라는 본문이 표시됩니다. 색상 값 `danger`는 알림 수준을 `timeSensitive`로 지정합니다.

템플릿은 블록에서 헤더, 섹션, 컨텍스트를 추출하고 자주 쓰이는 mrkdwn 서식을 변환합니다. 대화형 버튼은 알림 동작 버튼으로 변환되지 않습니다. Slack 대상이 고정된 도구라면 일반 웹훅 옵션이 있는지 확인하세요.

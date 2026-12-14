---
title: Discord 페이로드
description: 다른 도구가 보내는 Discord 형식의 메시지와 임베드를 알림으로 변환합니다.
---

사용자 지정 웹훅 URL을 설정할 수 있는 발신 도구에서 Discord 형식을 선택합니다. 메시지는 인스턴스로 바로 전송됩니다. 이 엔드포인트는 Discord 서버에 연결하거나 채널을 구독하지 않습니다.

```text
https://push.example.com/<deviceKey>?template=discord
```

호스트는 자신의 인스턴스로, `<deviceKey>`는 [수신 기기의 키](/ko/docs/devices/#기기-승인-및-테스트)로 바꿉니다. 전체 URL을 아는 사람은 해당 기기로 알림을 보낼 수 있으므로 비공개로 보관하세요.

## 알림 테스트하기

실행 전에 `DEVICE_KEY` 환경 변수에 기기 키를 넣고 호스트를 바꿉니다.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=discord" \
  -H 'Content-Type: application/json' \
  -d '{"content":"All tests passed","embeds":[{"title":"Build 42","fields":[{"name":"Branch","value":"main"}]}]}'
```

`discord` 카테고리에 제목이 **Build 42**이고 **All tests passed**와 브랜치 **main**이 포함된 알림이 표시됩니다.

JSON 또는 멀티파트 폼의 `payload_json` 필드로 전송합니다. 템플릿은 임베드에서 제목, 링크, 이미지, 필드를 추출합니다. 일반 텍스트만 보낼 때는 `username`을 기본 제목으로 지정할 수 있습니다.

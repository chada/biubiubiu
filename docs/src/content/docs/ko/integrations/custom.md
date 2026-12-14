---
title: 사용자 지정 웹훅
description: JSON 객체의 필드를 알림 제목과 본문에 매핑합니다.
---

도구가 사용자 지정 URL에 JSON 객체를 POST할 수 있다면 `template=custom`을 사용합니다. 아래 예시는 `{{job.name}}`을 제목에, `{{job.status}}`를 본문에 매핑하며 중괄호는 URL 인코딩합니다.

```text
https://push.example.com/<deviceKey>?template=custom&title=%7B%7Bjob.name%7D%7D&body=%7B%7Bjob.status%7D%7D
```

호스트는 자신의 인스턴스로, `<deviceKey>`는 [수신 기기의 키](/ko/docs/devices/#기기-승인-및-테스트)로 바꿉니다. 전체 URL을 아는 사람은 해당 기기로 알림을 보낼 수 있으므로 비공개로 보관하세요.

## 알림 테스트하기

실행 전에 `DEVICE_KEY` 환경 변수에 기기 키를 넣고 호스트를 바꿉니다.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=custom&title=%7B%7Bjob.name%7D%7D&body=%7B%7Bjob.status%7D%7D" \
  -H 'Content-Type: application/json' \
  -d '{"job":{"name":"backup","status":"failed"}}'
```

기본 `webhook` 카테고리에 제목이 **backup**, 본문이 **failed**인 알림이 표시됩니다.

`{{alerts.0.labels.job}}`처럼 점으로 구분한 경로를 사용해 중첩 필드나 배열 항목을 선택할 수 있습니다. 값이 없으면 빈 문자열로 처리합니다. `body`를 생략하면 기본적으로 JSON 객체 전체가 표시되므로 전송 전에 민감한 데이터가 있는지 확인하세요.

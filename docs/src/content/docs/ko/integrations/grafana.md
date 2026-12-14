---
title: Grafana
description: 경보 요약을 받고 알림에서 Grafana 패널을 엽니다.
---

Grafana에서 기본 경보 JSON을 사용하는 웹훅 연락처에 아래 URL을 설정합니다. 관련 알림이 그 연락처로 가도록 라우팅하세요.

```text
https://push.example.com/<deviceKey>?template=grafana
```

호스트는 자신의 인스턴스로, `<deviceKey>`는 [수신 기기의 키](/ko/docs/devices/#기기-승인-및-테스트)로 바꿉니다. 전체 URL을 아는 사람은 해당 기기로 알림을 보낼 수 있으므로 비공개로 보관하세요.

## 알림 테스트하기

실행 전에 `DEVICE_KEY` 환경 변수에 기기 키를 넣고 호스트를 바꿉니다.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=grafana" \
  -H 'Content-Type: application/json' \
  -d '{"title":"Disk full","status":"firing","groupKey":"disk-demo","alerts":[{"annotations":{"summary":"Disk usage 95%"},"panelURL":"https://example.com/panel"}]}'
```

`alerts` 카테고리에 **Disk full**이라는 제목과 `Disk usage 95%`라는 본문이 표시됩니다. 예시의 패널 URL은 실제 주소가 아닙니다.

첫 번째 경보에서 `panelURL`, `dashboardURL`, `generatorURL` 순으로 링크를 찾고, 모두 없으면 최상위 `externalURL`을 사용합니다. 문제가 해소될 때 기존 알림을 갱신하려면 같은 `groupKey`를 사용하세요.

---
title: Prometheus Alertmanager
description: 그룹으로 묶인 경보를 받고, 문제가 해소되면 기존 알림을 갱신합니다.
---

아래 URL을 Alertmanager 수신기의 웹훅 URL로 사용하고 원하는 경보를 이 수신기로 라우팅합니다. 복구 알림을 받으려면 수신기에서 경보 해소 알림을 켜세요.

```text
https://push.example.com/<deviceKey>?template=alertmanager
```

호스트는 자신의 인스턴스로, `<deviceKey>`는 [수신 기기의 키](/ko/docs/devices/#기기-승인-및-테스트)로 바꿉니다. 전체 URL을 아는 사람은 해당 기기로 알림을 보낼 수 있으므로 비공개로 보관하세요.

## 알림 테스트하기

실행 전에 `DEVICE_KEY` 환경 변수에 기기 키를 넣고 호스트를 바꿉니다.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=alertmanager" \
  -H 'Content-Type: application/json' \
  -d '{"status":"firing","groupKey":"api-demo","groupLabels":{"alertname":"HighLatency"},"alerts":[{"status":"firing","annotations":{"summary":"API p99 above 2s"}}]}'
```

**[FIRING:1] HighLatency**라는 제목과 **API p99 above 2s**라는 본문이 표시됩니다. 두 곳의 `firing` 값을 모두 `resolved`로 바꿔 다시 보내면 **[RESOLVED:1] HighLatency**가 표시됩니다.

동일한 `groupKey`를 유지하면 알림 ID도 유지됩니다. 이 키가 없으면 복구 알림이 기존 알림을 이런 방식으로 교체할 수 없습니다. `alerts` 카테고리의 알림에는 요약이 최대 5개까지 표시되며 나머지 경보는 건수로 표시됩니다.

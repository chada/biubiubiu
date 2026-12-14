---
title: Prometheus Alertmanager
description: 接收 Alertmanager 分组告警，并在恢复时更新原通知。
---

将下方地址用作 Alertmanager 接收器的 Webhook URL。把需要关注的告警路由到该接收器。如果想收到恢复消息，请让接收器也发送恢复事件。

```text
https://push.example.com/<deviceKey>?template=alertmanager
```

将示例域名换成你的实例域名，`<deviceKey>` 换成[目标设备的密钥](/zh/docs/devices/)。完整地址可向该设备发消息，请作为机密保存。

## 测试通知

将设备密钥设为环境变量 `DEVICE_KEY`，替换命令中的域名后运行。

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=alertmanager" \
  -H 'Content-Type: application/json' \
  -d '{"status":"firing","groupKey":"api-demo","groupLabels":{"alertname":"HighLatency"},"alerts":[{"status":"firing","annotations":{"summary":"API p99 above 2s"}}]}'
```

应收到 **[FIRING:1] HighLatency**，正文包含 **API p99 above 2s**。将两处 `firing` 都改为 `resolved` 再发送，标题会变为 **[RESOLVED:1] HighLatency**。

相同的 `groupKey` 用于生成稳定的通知 ID。缺少该字段时，恢复消息无法按此方式覆盖原消息。类别为 `alerts`，每条通知最多展示五条摘要，超出时显示剩余数量。

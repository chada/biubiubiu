---
title: Grafana
description: 从 Grafana 接收告警摘要，点开通知返回面板。
---

在 Grafana 中为需要接收的告警配置 Webhook 联系点，使用下方地址和默认 JSON 告警格式。将对应通知策略指向这个联系点。

```text
https://push.example.com/<deviceKey>?template=grafana
```

将示例域名换成你的实例域名，`<deviceKey>` 换成[目标设备的密钥](/zh/docs/devices/)。完整地址可向该设备发消息，请作为机密保存。

## 测试通知

将设备密钥设为环境变量 `DEVICE_KEY`，替换命令中的域名后运行。

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=grafana" \
  -H 'Content-Type: application/json' \
  -d '{"title":"Disk full","status":"firing","groupKey":"disk-demo","alerts":[{"annotations":{"summary":"Disk usage 95%"},"panelURL":"https://example.com/panel"}]}'
```

标题为 **Disk full**，正文包含 **Disk usage 95%**，类别为 `alerts`。示例中的面板地址是占位符。

模板优先读取第一条告警的 `panelURL`，其次是 `dashboardURL`、`generatorURL`，最后是顶层 `externalURL`。发送恢复事件时保持 `groupKey` 一致，可原位更新同组通知。

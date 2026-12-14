---
title: 自定义 Webhook
description: 把任意 JSON 对象中的字段映射为通知标题和正文。
---

如果工具可以向自定义 URL 发送 JSON 对象，使用 `template=custom`。下面的地址将 `{{job.name}}` 作为标题，将 `{{job.status}}` 作为正文，花括号已做 URL 编码。

```text
https://push.example.com/<deviceKey>?template=custom&title=%7B%7Bjob.name%7D%7D&body=%7B%7Bjob.status%7D%7D
```

将示例域名换成你的实例域名，`<deviceKey>` 换成[目标设备的密钥](/zh/docs/devices/)。完整地址可向该设备发消息，请作为机密保存。

## 测试通知

将设备密钥设为环境变量 `DEVICE_KEY`，替换命令中的域名后运行。

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=custom&title=%7B%7Bjob.name%7D%7D&body=%7B%7Bjob.status%7D%7D" \
  -H 'Content-Type: application/json' \
  -d '{"job":{"name":"backup","status":"failed"}}'
```

标题为 **backup**，正文是 **failed**。默认类别为 `webhook`。

点号可访问嵌套字段和数组元素，例如 `{{alerts.0.labels.job}}`。找不到的字段会变为空字符串。省略 `body` 时默认展示整个 JSON 对象，发送前请确认其中没有敏感数据。

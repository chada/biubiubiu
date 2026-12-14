---
title: Slack 消息格式
description: 接收工具发出的 Slack 格式消息，支持文本、附件和部分 Block Kit 内容。
---

如果监控或自动化工具支持 Slack 格式且允许自定义目标 URL，可将下方地址填入发送工具。消息由该工具直接发送给 biubiubiu。此接口不会读取 Slack 工作区或同步频道。

```text
https://push.example.com/<deviceKey>?template=slack
```

将示例域名换成你的实例域名，`<deviceKey>` 换成[目标设备的密钥](/zh/docs/devices/)。完整地址可向该设备发消息，请作为机密保存。

## 测试通知

将设备密钥设为环境变量 `DEVICE_KEY`，替换命令中的域名后运行。

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=slack" \
  -H 'Content-Type: application/json' \
  -d '{"attachments":[{"title":"Build failed","text":"Check the test log","color":"danger"}]}'
```

标题为 **Build failed**，正文是 **Check the test log**，类别为 `slack`。`danger` 将提醒级别设为 `timeSensitive`。

对于 Block Kit，模板提取标题、段落和上下文等可显示内容，转换常见的 mrkdwn 标记。交互按钮不会变成可执行操作。若工具只能向固定的 Slack 地址发送，请查看它是否还提供通用 Webhook。

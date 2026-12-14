---
title: Discord 消息格式
description: 将工具发出的 Discord 格式消息和嵌入卡片转换为通知。
---

在允许自定义 Webhook 地址的发送工具中选择 Discord 格式，填写下方地址。消息直接发往你的实例。此接口不会连接 Discord 服务器或订阅频道。

```text
https://push.example.com/<deviceKey>?template=discord
```

将示例域名换成你的实例域名，`<deviceKey>` 换成[目标设备的密钥](/zh/docs/devices/)。完整地址可向该设备发消息，请作为机密保存。

## 测试通知

将设备密钥设为环境变量 `DEVICE_KEY`，替换命令中的域名后运行。

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=discord" \
  -H 'Content-Type: application/json' \
  -d '{"content":"All tests passed","embeds":[{"title":"Build 42","fields":[{"name":"Branch","value":"main"}]}]}'
```

标题为 **Build 42**，正文包含 **All tests passed** 和分支 **main**，类别为 `discord`。

支持 JSON 和 multipart 表单的 `payload_json` 字段。模板从嵌入卡片提取标题、链接、图片和字段。只有普通文本时可使用 `username` 作为标题。

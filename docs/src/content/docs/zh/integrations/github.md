---
title: GitHub
description: 接收仓库的提交、议题、拉取请求、发布和工作流事件。
---

把下方地址填入仓库的 Webhook 配置，选择 JSON 和需要的事件。保留 `X-GitHub-Event` 请求头，代理转发时也要传递它。

```text
https://push.example.com/<deviceKey>?template=github
```

将示例域名换成你的实例域名，`<deviceKey>` 换成[目标设备的密钥](/zh/docs/devices/)。完整地址可向该设备发消息，请作为机密保存。

## 测试通知

将设备密钥设为环境变量 `DEVICE_KEY`，替换命令中的域名后运行。

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=github" \
  -H 'X-GitHub-Event: ping' \
  -H 'Content-Type: application/json' \
  -d '{"repository":{"full_name":"demo/app"},"zen":"Ready."}'
```

应收到标题为 **demo/app** 的连接测试，正文是 `Webhook connected. Ready.`，类别为 `github`。

推送事件会列出前五条提交摘要。同一拉取请求、议题、发布或工作流运行的状态更新会使用稳定的通知 ID。只想在某个任务失败后收到通知，可用 [GitHub Actions](/zh/docs/ci/) 的条件步骤，避免重复上报。

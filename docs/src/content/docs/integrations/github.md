---
title: GitHub
description: Receive commits, issues, pull requests, releases and workflow events.
---

Use the URL below for a repository webhook. Choose JSON and the events you want. Preserve the `X-GitHub-Event` header through any proxy.

```text
https://push.example.com/<deviceKey>?template=github
```

Replace the host with your instance and `<deviceKey>` with the [receiving device’s key](/docs/devices/). Keep the full URL private because it can send to that device.

## Test the notification

Set the device key in the `DEVICE_KEY` environment variable and replace the host before running.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=github" \
  -H 'X-GitHub-Event: ping' \
  -H 'Content-Type: application/json' \
  -d '{"repository":{"full_name":"demo/app"},"zen":"Ready."}'
```

Expect **demo/app** with the text `Webhook connected. Ready.` in the `github` category.

Pushes list up to five commit summaries. Updates to a pull request, issue, release or run reuse a notification ID. For job-specific failures, use a conditional [GitHub Actions step](/docs/ci/) and avoid reporting the same event twice.

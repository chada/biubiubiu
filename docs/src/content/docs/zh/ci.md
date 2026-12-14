---
title: GitHub Actions 失败通知
description: 把失败的工作流推送给值班设备，附上运行记录链接，并按仓库、任务和分支合并重复事件。
---

测试失败时，让值班设备收到一条可打开运行记录的通知。只需要接收 GitHub 自带的事件时，可以跳到下方的 Webhook 方案。

## 准备接收设备

1. 在[管理后台](/zh/docs/console/)创建 `on-call` 设备分组，加入一台测试设备。确认设备没有静音 `ci` 类别。
2. 为这个仓库单独创建一个有 `send` 权限的 API 令牌。
3. 在仓库的 Actions 配置中，把实例地址（如 `https://push.example.com`）保存为变量 `BIUBIUBIU_URL`，把令牌保存为机密 `BIUBIUBIU_TOKEN`。只让可信工作流使用令牌。分组是发送目标，不能限制实例级令牌的权限。

## 在失败后发送

把以下步骤追加到要监控的 job 的 `steps` 末尾，与其他步骤的 `- name` 对齐。运行环境需要 Bash、curl 和 jq。示例只在 `push` 触发的任务失败后执行，跳过拉取请求和成功任务。

```yaml
- name: Notify on failure
  if: failure() && github.event_name == 'push'
  shell: bash
  env:
    PUSH_URL: ${{ vars.BIUBIUBIU_URL }}
    PUSH_TOKEN: ${{ secrets.BIUBIUBIU_TOKEN }}
  run: |
    set -euo pipefail
    : "${PUSH_URL:?}" "${PUSH_TOKEN:?}"
    jq -n \
      --arg repo "$GITHUB_REPOSITORY" \
      --arg job "$GITHUB_JOB" \
      --arg ref "$GITHUB_REF_NAME" \
      --arg url "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID" \
      '{title: ($repo + " · CI failed"), body: ($job + " · " + $ref),
        url: $url, source: "github-actions", severity: "error",
        fingerprint: ([$repo, $job, $ref] | join(":")),
        group: "ci", toGroup: "on-call"}' |
      curl -fsS --max-time 15 "${PUSH_URL%/}/api/send" \
        -H "Authorization: Bearer $PUSH_TOKEN" \
        -H 'Content-Type: application/json' --data-binary @- |
      jq -e '{sent, failed, skipped} | ., (.sent > 0)'
```

在测试分支临时添加一个 `run: exit 1` 步骤，放在通知步骤之前。推送后检查手机通知能否打开对应运行记录，再移除测试步骤。日志中的 `sent` 表示推送服务接受的数量。若为零，检查设备分组、静音和[投递记录](/zh/docs/console/)。

| 字段 | 在这个例子中的作用 |
| --- | --- |
| `toGroup` | 限定接收设备为 `on-call`。去掉所有目标时，实例级令牌可能向全部设备发送。 |
| `group` | 在收件箱用 `ci` 筛选，也可以按设备静音。 |
| `source` 和 `fingerprint` | 同一归属范围内，相同仓库、任务和分支的失败可以合并显示，仍保留每次记录。多个工作流共用同名 job 时，建议再加入工作流名称。 |
| `severity` | 标记事件严重程度。通知的提醒方式由另一个字段 `level` 控制。 |

## 直接使用 Webhook

参阅 [GitHub Webhook 配置和连接测试](/zh/docs/integrations/github/)。

若只需要 GitHub 自带的推送、议题、拉取请求或工作流事件，可让 GitHub 向 `https://push.example.com/<deviceKey>?template=github` 发送 JSON 格式的 POST 请求。按需订阅事件。模板通过 `X-GitHub-Event` 识别类型，同一次运行的更新可覆盖前一条通知。避免与上面的步骤重复推送同一次失败。

设备密钥在 URL 中，拿到它的人可以向该设备发送通知。不要公开请求地址。若发送方支持自定义请求头，可以改用 Bearer 令牌。

## 把自己的 JSON 映射成通知

下面的请求把 `{{job.name}}` 和 `{{job.status}}` 分别映射为标题和正文。花括号已经过 URL 编码。替换域名并设置环境变量后运行，预期收到标题为 **backup**、正文为 **failed** 的通知。

```bash
curl -fsS 'https://push.example.com/api/send?template=custom&toGroup=on-call&group=ci&title=%7B%7Bjob.name%7D%7D&body=%7B%7Bjob.status%7D%7D' \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"job":{"name":"backup","status":"failed"}}'
```

模板请求从查询参数读取目标设备，JSON 正文用于填充模板。缺失的占位符会变成空字符串。更多模板见 [API 参考](/zh/docs/api/#webhook-模板)，重复事件的处理见[开发者事件](/zh/docs/events/)。

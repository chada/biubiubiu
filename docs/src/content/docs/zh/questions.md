---
title: 让脚本等你回答
description: 从命令行发送带选项的问题，在手机上作答，再用同一令牌查询答案、截止时间和验证状态。
---

想让脚本在生成预览后问你选哪个布局？普通 HTTP 请求就能完成。使用 MCP 的智能体可以直接调用 [ask_human](/zh/docs/agents/)。

## 发一道选择题

在[管理后台](/zh/docs/console/)新建 `reviewers` 设备分组，先只加入自己的测试设备。组里任一符合条件的设备都能回答，**最先提交的有效答案生效**。

在 Bash 中准备好 `curl` 和 `jq`。将实例地址（例如 `https://push.example.com`）设为 `BIUBIUBIU_URL`，将有 `send` 权限的 API 令牌设为 `BIUBIUBIU_TOKEN`。把两段命令依次保存到同一个 Bash 脚本中运行。

```bash
set -euo pipefail
: "${BIUBIUBIU_URL:?}" "${BIUBIUBIU_TOKEN:?}"
response=$(curl -fsS "${BIUBIUBIU_URL%/}/api/send" \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"title":"Preview ready","body":"Which layout should we review?",
       "choices":["Compact","Wide"],"answerWithin":600,"toGroup":"reviewers","allowMultiple":true}')
message_id=$(jq -er 'select(.sent > 0) | .messageId' <<<"$response")
echo "$message_id"
```

脚本只在至少一次投递被推送服务接受后输出 `messageId`。如果没有输出，请检查分组成员、设备状态和投递记录。查询时使用返回的 `messageId`，不要用发送时自定义的通知 `id`。

## 在手机上回答并读取结果

点击通知打开问题，选择 **Compact** 或 **Wide**。如果脚本先开始查询，可以在等待期间作答。

```bash
curl -fsS "${BIUBIUBIU_URL%/}/api/questions/$message_id?wait=30" \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" |
  jq '.question | {answered, answer, expired, verified, deadlineAt}'
```

| 返回值 | 下一步 |
| --- | --- |
| `answered: true` | 读取 `answer`，例如 `"Wide"`。 |
| `answered: false` 且 `expired: false` | 继续用同一个 ID 查询，无需重新发送问题。 |
| `expired: true` 且没有答案 | 停止等待，按未作答处理。 |
| HTTP `404` | 核对消息 ID 和提问时的令牌。另一个普通发送令牌无权读取答案。 |

`wait=30` 是本次请求最多等待的秒数，最长 60 秒。`answerWithin=600` 给收件人 10 分钟作答。一次查询结束不代表问题过期。

## 改成文字回复或通行密钥确认

- 需要文字时，改用 `"allowText": true`，可保留选项或移除 `choices`。文字最多 1000 个字符。
- 需要本人确认时，在账号模式下进入个人设置的**通行密钥**，主密钥模式下进入管理后台的**设置 → 通行密钥**。注册后在请求里加入 `"requirePasskey": true`，也可以用 `"requirePasskey": ["Wide"]` 只保护一个选项。
- 对要求验证的回答，同时检查答案内容和 `verified: true`。超时、网络错误或没有答案时，不要把请求视为已批准。

更多字段见 [API 参考](/zh/docs/api/#提问)。

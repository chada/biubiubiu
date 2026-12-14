---
title: GitHub Actions failure alerts
description: Notify on-call devices when CI fails, link to the run and group repeated failures by repository, job and branch.
---

Send an alert with a link to the failed run. If you only need standard GitHub events, skip to the webhook option below.

## Prepare the recipients

1. Create an `on-call` device group in the [dashboard](/docs/console/) and add a test device. Make sure it has not muted the `ci` category.
2. Create a dedicated API token with the `send` scope for this repository.
3. In the repository’s Actions settings, save the instance URL (like `https://push.example.com`) as the variable `BIUBIUBIU_URL` and the token as the secret `BIUBIUBIU_TOKEN`. Only expose it to trusted workflows. Choosing a group does not restrict the authority of an instance-wide token.

## Send after a failure

Append this step to the monitored job’s `steps` list, aligned with its other `- name` entries. The runner needs Bash, curl and jq. The condition only runs after a failure on a `push` event, skipping pull requests and successful jobs.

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

On a test branch, temporarily insert a `run: exit 1` step immediately before the notification step. Push, check that the notification opens the right run, then remove the test step. The logged `sent` count measures push service acceptance. If zero, check group membership, mutes and [delivery logs](/docs/console/).

| Field | Effect |
| --- | --- |
| `toGroup` | Targets `on-call` devices. Omitting all targets can broadcast to every device with an instance-wide token. |
| `group` | Labels the message `ci` for inbox filtering and per-device muting. |
| `source` and `fingerprint` | Within the same owner namespace, group failures for the same repository, job and branch while retaining each occurrence. Include the workflow name if multiple workflows share a job name. |
| `severity` | Describes the event. The separate `level` field controls notification behavior. |

## Use a GitHub webhook

See the [GitHub webhook setup and connection test](/docs/integrations/github/).

For standard pushes, issues, pull requests or workflow events, configure GitHub to POST JSON to `https://push.example.com/<deviceKey>?template=github`. Subscribe only to the events you need. The template reads `X-GitHub-Event` and can replace earlier updates to the same run. Avoid reporting the same failure via both methods.

Anyone who has the URL can send to that device. Keep it private. Senders that support custom headers can use a bearer token instead.

## Map custom JSON to a notification

This request maps `{{job.name}}` and `{{job.status}}` to the title and body. The braces are URL-encoded. Replace the host and set the token environment variable, then expect a notification titled **backup** with the body **failed**.

```bash
curl -fsS 'https://push.example.com/api/send?template=custom&toGroup=on-call&group=ci&title=%7B%7Bjob.name%7D%7D&body=%7B%7Bjob.status%7D%7D' \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"job":{"name":"backup","status":"failed"}}'
```

Templated requests take recipients from query parameters and use the JSON body to fill placeholders. Missing values become empty strings. See [webhook templates](/docs/api/#webhook-templates) and [developer events](/docs/events/).

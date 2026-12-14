---
title: 연동 목록
description: 서비스별 웹훅 템플릿, 스크립트, AI 도구 및 호환 게시 형식을 확인합니다.
---

이미 사용 중인 도구에서 보낼 수 있는 형식을 선택하세요. 각 웹훅 안내에는 내 기기로 보내는 테스트 요청이 포함되어 있습니다.

## 서비스와 도구

| 서비스 | 연동 방식 |
| --- | --- |
| [GitHub](/ko/docs/integrations/github/) | 저장소 웹훅으로 푸시, 이슈, 풀 리퀘스트, 릴리스 알림을 받습니다. |
| [GitHub Actions](/ko/docs/ci/) | 조건부 워크플로 단계에서 실행 링크를 보냅니다. |
| [Grafana](/ko/docs/integrations/grafana/) | 웹훅 연락처로 경보를 받고 패널을 엽니다. |
| [Prometheus Alertmanager](/ko/docs/integrations/alertmanager/) | 경보가 해소되면 발동 알림을 갱신합니다. |
| [Slack 페이로드](/ko/docs/integrations/slack/) | 발신 도구에서 보낸 텍스트, 첨부, Block Kit 콘텐츠를 읽습니다. |
| [Discord 페이로드](/ko/docs/integrations/discord/) | 발신 도구에서 보낸 메시지 본문과 임베드를 읽습니다. |
| [사용자 지정 웹훅](/ko/docs/integrations/custom/) | 자리표시자를 사용해 JSON 필드를 알림에 매핑합니다. |

Slack 및 Discord 템플릿은 사용자 지정 대상 URL을 설정할 수 있는 도구의 페이로드를 받습니다. biubiubiu는 발신자가 게시한 데이터만 받으며 채팅 채널에는 접근하지 않습니다.

## AI 에이전트

| 도구 | 연동 방식 |
| --- | --- |
| [Claude Code](/ko/docs/agents/#claude-code-훅) | 훅을 사용해 작업 완료 알림을 받고 휴대폰에서 질문에 답합니다. |
| [MCP 클라이언트](/ko/docs/agents/#mcp-서버) | `/mcp`를 통해 알림을 보내거나 리마인더를 예약하거나 `ask_human`을 호출합니다. |
| [에이전트 스킬 클라이언트](/ko/docs/agents/#에이전트-스킬) | `biubiubiu-notify`를 설치해 알림을 보내거나 갱신합니다. |

## 기존 전송 형식 사용하기

도구가 이미 지원하는 형식을 그대로 사용하고 알림을 어디서 받을지 선택합니다.

| 형식 | biubiubiu 인스턴스로 보내는 방법 |
| --- | --- |
| [Bark 요청](/ko/docs/api/#bark-호환-엔드포인트) | 인스턴스 URL과 기기 키를 URL 경로나 `POST /push` 요청에 사용합니다. Web Push에서는 맞춤 알림음, 볼륨, 전화 알림 설정이 적용되지 않습니다. |
| [ntfy 게시](/ko/docs/api/#ntfy-방식으로-발행) | 서버를 인스턴스 URL로, 토픽을 기기 키로 설정합니다. ntfy 형식은 게시에만 사용합니다. 기기는 Web Push로 알림을 받습니다. |

아래 도구는 사용 중인 버전에서 사용자 지정 서버와 토픽을 지원하는 경우 같은 ntfy 게시 인터페이스를 사용할 수 있습니다.

- **모니터링과 변경 알림** · Uptime Kuma, changedetection.io
- **홈 및 컨테이너 자동화** · Home Assistant, Watchtower
- **미디어 관리** · Sonarr 및 기타 `*arr` 앱
- **알림 전달** · Apprise

기기 키를 아는 사람은 해당 기기로 알림을 보낼 수 있습니다. 키가 들어 있는 URL과 토픽을 공개 로그에 남기지 마세요.

## 스크립트, cron, CI

`/admin`의 **API 토큰**에서 `send` 권한이 있는 API 토큰을 만듭니다. 비밀 관리 도구나 CI 시크릿 저장소에 보관하고 `BIUBIUBIU_TOKEN` 환경 변수로 전달합니다. 예시의 호스트는 자신의 인스턴스로 바꾸세요.

```bash
curl --fail-with-body https://push.example.com/api/send \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"Production deploy finished","group":"deploys","toGroup":"on-call"}'
```

예시를 실행하기 전에 `on-call` 기기 그룹을 만들고 수신 기기를 추가합니다. `group` 값은 수신함에서 메시지를 분류하는 데 사용됩니다. 이벤트 메타데이터, 반복 항목 묶기, 알림 억제는 [개발자 이벤트](/ko/docs/events/)를 참고하세요.

[스크립트에서 질문을 보내고](/ko/docs/questions/) 답변을 기다릴 수도 있습니다.

# biubiubiu

[English](../../README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · **한국어** · [Español](README.es.md)

> *biu~ biu~ biu~* — Cloudflare 기반의 가볍고 강력한 셀프 호스팅 Web Push 서비스.

**웹사이트:** [biubiubiu.app/ko](https://biubiubiu.app/ko/)

자동화 스크립트, cron 작업, CI/CD 파이프라인, AI 에이전트에서 간단한 HTTP 요청 한 번이면 알림이 휴대폰, 태블릿, PC로 순식간에 날아갑니다. biubiubiu는 Cloudflare Workers와 D1만으로 동작합니다. 직접 관리해야 할 서버도, 설치할 네이티브 앱도 필요 없습니다 — 웹 앱(PWA)을 홈 화면에 추가하고 알림을 허용하기만 하면 바로 사용할 수 있습니다.

## 주요 기능

- **한 줄 초간편 전송** — `curl https://push.example.com/<deviceKey>/Hello` 명령어 한 줄이면 끝납니다.
- **모든 플랫폼 지원** — iOS 16.4+ (홈 화면 PWA 웹 앱), Android, 주요 데스크톱 브라우저 지원.
- **기기별 독립 키** — 각 기기마다 개별 폐기 가능한 고유 키를 발급하며, 마스터 키로 모든 기기를 안전하게 관리합니다.
- **유연한 타겟 지정** — 전체 기기 브로드캐스트, 그룹 필터링, 지정한 기기(단일/복수)로 정밀하게 전송합니다.
- **내장 메시지 센터** — 모든 푸시를 서버에 보관하며 Markdown 렌더링, 그룹 필터, 읽지 않음 배지, TTL 자동 만료를 지원합니다.
- **알림 덮어쓰기 갱신** — 동일한 `id`를 재사용하여 기존 알림을 그 자리에서 업데이트합니다 (빌드 진행률 및 상태 변화 표시에 적합).
- **Webhook 템플릿** — `?template=github`만 붙이면 GitHub, Grafana, Alertmanager의 Webhook을 서버로 바로 받을 수 있습니다. Slack이나 Discord로 보낼 수 있는 도구도 그대로 연결되고, 임의의 JSON은 `{{플레이스홀더}}`로 매핑할 수 있습니다. ntfy를 지원하는 도구에서도 바로 발행할 수 있습니다.
- **예약 푸시 전송** — `scheduledAt`으로 메시지를 큐에 등록하면 매분 실행되는 cron 스케줄러가 전달합니다.
- **종단 간 암호화** — AES-CBC 페이로드를 기기에서 로컬 복호화하며, 서버는 오직 암호문만 저장합니다.
- **MCP 네이티브 지원** — AI 에이전트가 `POST /mcp` 엔드포인트를 통해 알림 전송 및 상태 조회를 직접 수행할 수 있습니다.
- **사람에게 질문** — 에이전트가 `ask_human`으로 응답 버튼(또는 직접 입력하는 답장 칸)이 달린 질문을 보내고, 답하는 즉시 결과를 받습니다. 터미널로 돌아가지 않고 잠금 화면에서 승인할 수 있습니다. 위험한 선택지는 패스키를 요구하도록 해 Face ID나 Touch ID로 확인해야만 인정되게 할 수 있습니다([API 레퍼런스](../api.md#questions) 참고).
- **선택형 사용자 계정** — 가족이나 팀과 서버 하나를 함께 사용: 초대제, 이메일 + 비밀번호 로그인, 각자의 기기와 받은편지함, 개인 전송 토큰 (Workers 유료 플랜 필요, [배포](../deployment.md#user-accounts-workers-paid) 참고).
- **안정적인 전송 보장** — 실패 시 자동 재시도, 만료된 구독 자동 정리, 구독 자가 치유 및 기기별 상세 전송 로그 제공.

## 원클릭 배포

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chada/biubiubiu)

버튼을 누르면 이 저장소가 내 GitHub 또는 GitLab 계정으로 복사되고, D1 데이터베이스 생성, 마이그레이션, Worker 배포까지 자동으로 진행됩니다. 관리자 비밀번호 `MASTER_KEY`(예: `openssl rand -base64 32`)만 입력하면 되며, VAPID 키는 처음 사용할 때 자동으로 생성됩니다. 이후 Worker 주소를 열어 알림을 허용하고 `/admin`에 로그인하세요. 사용자 지정 도메인과 수동 설정은 [배포 문서](../deployment.md)(영문)를 참고하세요.

## 빠른 시작

```bash
npm install
cp .dev.vars.example .dev.vars   # 마스터 키와 VAPID 키 입력
npm run db:migrate:local
npm run dev                      # http://localhost:5173
```

앱을 열어 알림을 켠 뒤 '설정'에서 기기 키를 복사하세요. 관리 대시보드는 `/admin`에 있습니다.
배포 준비가 되었다면 [배포 문서](../deployment.md)(영문)를 참고하세요.

## 알림 보내기

```bash
# 빠른 GET: /:deviceKey/:body 또는 /:deviceKey/:title/:body
curl "https://push.example.com/<deviceKey>/빌드%20완료/모든%20테스트%20통과"

# JSON으로 모든 기기에 전송 (send 범위의 API 토큰)
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"/activity"}'
```

`push.example.com`을 자신의 도메인으로 바꾸세요. 모든 엔드포인트와 파라미터는
[API 레퍼런스](../api.md)(영문)에서 확인할 수 있습니다.

## Bark API 호환

biubiubiu는 [Bark](https://github.com/Finb/Bark)의 URL 및 JSON API 스타일을 따르므로, 기존 Bark
클라이언트, 단축어, 스크립트는 서버 주소와 biubiubiu 기기 키만 바꾸면 그대로 동작합니다. 지원
파라미터와 Web Push 제한 사항은 [Bark 호환 엔드포인트](../api.md#bark-compatible-endpoints)(영문)를
참고하세요.

## 문서 (영문)

- [API 레퍼런스](../api.md) — 인증, 엔드포인트, MCP, 암호화
- [배포](../deployment.md) — 로컬 개발, 시크릿, D1, 사용자 지정 도메인
- [플랫폼 참고 사항](../platforms.md) — iOS 설정과 Web Push 제한

## 기술 스택

React 19 · React Router 7 · shadcn/ui · Tailwind CSS 4 · Hono · Cloudflare
Workers · Cloudflare D1 · VAPID 기반 Web Push (`@pushforge/builder`)

## 감사의 말

biubiubiu는 [Finb/Bark](https://github.com/Finb/Bark)에서 영감을 받아 만든, Bark에 대한
헌정입니다. 이렇게 간결하고 멋진 아이디어를 만들어 준 [@Finb](https://github.com/Finb)와 Bark
기여자 여러분께 감사드립니다.

## 라이선스

[MIT](../../LICENSE)

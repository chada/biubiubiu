# biubiubiu

[English](../../README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · **한국어** · [Español](README.es.md)

[![CI](https://github.com/chada/biubiubiu/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/chada/biubiubiu/actions/workflows/ci.yml)
[![최신 릴리스](https://img.shields.io/github/v/release/chada/biubiubiu)](https://github.com/chada/biubiubiu/releases/latest)
[![MIT 라이선스](https://img.shields.io/badge/license-MIT-blue)](../../LICENSE)

> *biu~ biu~ biu~* — Cloudflare Workers와 D1에서 실행되는 가벼운 셀프 호스팅 Web Push 서비스.

**웹사이트:** [biubiubiu.app/ko](https://biubiubiu.app/ko/)

스크립트, cron, CI/CD, AI 에이전트에서 HTTP 요청 한 번으로 알림을 전송하세요. 서버 관리나 네이티브 앱 설치 없이 PWA를 홈 화면에 추가해 바로 사용할 수 있습니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../site/src/video/hero-ko-dark.jpg">
  <img src="../../site/src/video/hero-ko-light.jpg" alt="AI 에이전트가 배포 승인을 요청하면 휴대전화에 질문이 표시됩니다.">
</picture>

## 주요 기능

- **한 줄 전송** — `curl https://push.example.com/<deviceKey>/Hello`.
- **모든 플랫폼** — iOS 16.4+(홈 화면 PWA), Android, 데스크톱 브라우저.
- **기기 키 및 타겟팅** — 개별 폐기 가능한 기기 키, 마스터 키, 브로드캐스트, 그룹 및 기기 지정.
- **메시지 센터** — 서버 보관, Markdown, 그룹 필터, 미확인 배지, TTL, `id` 덮어쓰기.
- **개발자 이벤트** — 출처/심각도/컨텍스트 메타데이터, 반복 그룹화, 음소거 규칙([개발자 이벤트](../events.md)).
- **Webhook 및 ntfy** — `?template=github|alertmanager|grafana|slack|discord|custom`과 `{{플레이스홀더}}`, ntfy 호환 발행.
- **예약 전송 및 다시 알림** — `scheduledAt` 예약, `retry`로 확인할 때까지 반복 알림([다시 알림](../api.md#re-alerts)).
- **종단 간 암호화** — AES-CBC 기기 내 로컬 복호화.
- **AI 에이전트 및 `ask_human`** — `POST /mcp`, [에이전트 스킬](../../skills/biubiubiu-notify/SKILL.md), Claude Code 훅, 패스키 확인 지원 질문([AI 에이전트](../agents.md), [질문](../api.md#questions)).
- **선택형 사용자 계정** — 초대, 로그인, 개인 받은편지함 및 개인 전송 토큰(Workers 유료 플랜; [배포](../deployment.md#user-accounts-workers-paid)).
- **안정적 전달** — 자동 재시도, 만료 구독 정리, 엔드포인트 복구, 전송 로그.

## Cloudflare에 배포

- [웹 설치 도구](https://biubiubiu.app/deploy/?lang=ko)에서 개인 모드(기본값, 무료 요금제 지원) 또는 다중 사용자 모드(Workers Paid 필요)를 선택하세요. 배포를 확정하기 전에 생성된 `MASTER_KEY`를 저장하세요.
- 코드를 수정하거나 기여하려면 [저장소를 포크](https://github.com/chada/biubiubiu/fork)하고 로컬에 복제하세요. Node.js 24.22 이상에서 [배포 안내](../deployment.md#manually)를 따라 진행하세요.

[설치 및 복구](../web-installer.md) · [기여하기](../../CONTRIBUTING.md)

## 로컬 개발 (Node.js >= 24.22)

```bash
npm install && npm run setup && npm run db:migrate:local && npm run dev
```

`http://localhost:5173`에서 알림을 켜고 설정에서 기기 키를 복사하세요. 관리자 페이지는 `/admin`입니다.

## 알림 보내기

```bash
curl "https://push.example.com/<deviceKey>/빌드%20완료/모든%20테스트%20통과"
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"https://example.com/releases/v2.3.1"}'
```

## AI 에이전트 및 Bark 호환

- 스킬: `npx skills add chada/biubiubiu --skill biubiubiu-notify` · MCP: `/mcp`([AI 에이전트](../agents.md)).
- [Bark](https://github.com/Finb/Bark) 호환 URL 및 `/push` 엔드포인트([API 레퍼런스](../api.md#bark-compatible-endpoints)).

## 문서

[한국어 문서](https://biubiubiu.app/ko/docs/) · [빠른 시작](https://biubiubiu.app/ko/docs/start/) · [연동](https://biubiubiu.app/ko/docs/integrations/) · [문제 해결](https://biubiubiu.app/ko/docs/troubleshooting/)

저장소의 영문 참고 자료

- [API 레퍼런스](../api.md) · [배포](../deployment.md) · [AI 에이전트](../agents.md) · [개발자 이벤트](../events.md) · [플랫폼 참고](../platforms.md) · [개인정보 보호](../privacy.md) · [변경 내역](../../CHANGELOG.md)

## 기술 스택 및 라이선스

React 19 · React Router 8 · shadcn/ui · Tailwind CSS 4 · Hono · Cloudflare Workers & D1 · Web Push (`@pushforge/builder`) · [MIT](../../LICENSE)

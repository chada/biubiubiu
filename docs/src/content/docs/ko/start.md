---
title: 빠른 시작
description: Cloudflare 계정에 biubiubiu를 배포하고 첫 푸시 알림을 보내세요.
---

대시보드에서 시작하려면 [알림을 보내고](/ko/docs/console/) [수신함](/ko/docs/inbox/)을 확인하세요.

## 인스턴스 배포하기

[웹 설치 도우미](/deploy/?lang=ko)를 열고 **새 인스턴스**를 선택합니다. Cloudflare 계정과 계정 ID, 설정이 완료된 `workers.dev` 하위 도메인이 필요합니다. 내 기기에서만 쓸 때는 **개인 모드**를 선택합니다. 별도의 계정과 수신함이 필요하다면 **다중 사용자 모드**를 선택합니다. 이 모드에는 Workers Paid가 필요합니다.

배포 대상 계정에 대한 권한을 승인하고, 생성된 `MASTER_KEY`를 비밀번호 관리자에 저장한 뒤 배포를 확인합니다. 다중 사용자 모드에서는 게시 후 **관리 페이지 열기**를 선택하고 마스터 키로 [첫 관리자 계정을 만듭니다](/ko/docs/accounts/#첫-관리자-설정하기). 기기를 연결할 때는 인스턴스의 기본 URL을 사용합니다.

인스턴스 URL이 이미 있다면 기기 연결 단계로 넘어가세요. 포크에서 배포하거나 자체 도메인을 사용하려면 [배포](/ko/docs/deployment/)를 참고하세요. 설치나 업데이트 방법은 [웹 설치 도우미](/ko/docs/web-installer/)에서 확인할 수 있습니다.

## 기기 연결하기

알림을 받을 기기에서 인스턴스 URL을 엽니다. iOS 또는 iPadOS 16.4 이상에서는 Safari에서 인스턴스를 홈 화면에 추가한 다음 아이콘을 눌러 앱을 엽니다. **알림 켜기**를 눌러 권한을 허용한 뒤 **설정 → 개발자 → 테스트 알림 보내기**를 선택합니다.

다중 사용자 모드에서는 대시보드와 별도로 알림을 받을 앱에도 로그인합니다. 기기 연결 화면이 나타나면 먼저 [기기 소유자를 확인하세요](/ko/docs/accounts/#기존-기기-연결-또는-이전하기).

첫 기기는 자동으로 승인됩니다. 이후에 추가한 기기가 승인 대기 상태라면 관리자에게 `/admin`의 **기기**에서 승인해 달라고 요청하세요. 브라우저와 플랫폼에 관한 자세한 내용은 [기기 설정](/ko/docs/devices/)을 참고하세요.

## 스크립트에서 보내기

수신 기기에서 **설정 → 개발자**를 열고 **기기 키**를 눌러 복사합니다. 이 키는 비공개로 보관하세요. `DEVICE_KEY` 환경 변수에 키를 설정하고 예시의 호스트를 내 인스턴스로 바꿉니다. 이 예시는 해당 기기 한 대에만 전송합니다.

```bash
curl --fail-with-body https://push.example.com/push \
  --data-urlencode "device_key=${DEVICE_KEY:?}" \
  --data-urlencode 'title=Hello from biubiubiu' \
  --data-urlencode 'body=Your first notification arrived.'
```

`data.sent` 값이 `1`인지 확인한 뒤 기기와 수신함에 알림이 표시되는지 확인합니다. 알림이 표시되지 않으면 [문제 해결](/ko/docs/troubleshooting/)을 참고하세요.

여러 기기에 보내려면 [JSON API](/ko/docs/api/#json-api)를 참고하세요. 다중 사용자 모드에서 [개인 전송 토큰](/ko/docs/accounts/#내-기기로-전송하기)을 사용하면 내 기기에만 전송할 수 있습니다.

export default {
  meta: {
    title: 'biubiubiu: Cloudflare에서 동작하는 셀프 호스팅 Web Push',
    description:
      '스크립트, cron 작업, CI, AI 에이전트에서 HTTP 요청 한 번으로 푸시 알림을 보내세요. Cloudflare Workers와 D1에 직접 호스팅하며, Bark 호환이고 AI 에이전트용 MCP 서버를 제공합니다.',
  },
  nav: { features: '기능', agents: 'AI 에이전트', bark: 'Bark', docs: '문서', github: 'GitHub' },
  hero: {
    badge: '오픈 소스 · MIT · Cloudflare에서 동작',
    title: '어디서 보내든, <span class="accent">휴대폰으로 곧장.</span>',
    lede:
      'biubiubiu는 Cloudflare Workers와 D1에서 동작하는 가벼운 셀프 호스팅 Web Push 서버입니다. 스크립트, cron 작업, CI, AI 에이전트에서 HTTP 요청 한 번이면 휴대폰이 울립니다. 관리할 서버도, 설치할 네이티브 앱도 없습니다.',
    deploy: 'Cloudflare에 배포',
    github: 'GitHub에서 보기',
    note: '약 1분이면 배포 완료. 무료 플랜에서도 사용할 수 있습니다.',
  },
  mock: {
    now: '지금',
    ago: '12분 전',
    q_title: 'v2.3.1을 배포할까요?',
    q_body: '스테이징 정상: 테스트 142개 통과. 프로덕션에 배포할까요?',
    q_choices: ['배포', '보류'],
    n_title: 'Claude 작업 완료',
    n_body: 'biubiubiu 작업이 끝났습니다. 이제 당신 차례예요.',
    date: '10월 16일 금요일',
  },
  send: {
    eyebrow: '한 줄로 전송',
    title: 'HTTP 요청을 보낼 수 있다면, 당신에게 닿을 수 있습니다.',
    lede:
      '간단한 알림은 URL에 디바이스 키만 넣으면 됩니다. JSON API로는 토큰, 디바이스 그룹, Markdown, 예약 전송, 종단 간 암호화, 응답 버튼이 있는 질문까지 사용할 수 있습니다.',
    c1: '디바이스 키로 간단히 GET',
    c2: 'API 토큰으로 모든 디바이스에 JSON 전송',
    c3: '질문을 보내고 답을 기다리기',
  },
  features: {
    eyebrow: '기능',
    title: '작은 서버, 필요한 건 모두.',
    items: [
      { t: '모든 플랫폼', d: 'iOS 16.4+ 홈 화면 웹 앱, Android, 최신 데스크톱 브라우저. 앱 스토어가 필요 없습니다.' },
      { t: '디바이스별 키', d: '디바이스마다 폐기 가능한 키를 발급하고, 스크립트용 범위 지정 API 토큰과 전체를 관리하는 마스터 키를 제공합니다.' },
      { t: '유연한 대상 지정', d: '전체 전송, 디바이스 그룹 전송, 특정 디바이스 지정 전송을 지원합니다.' },
      { t: '메시지 센터', d: '모든 푸시를 보관하며 Markdown 렌더링, 카테고리 필터, 읽지 않음 배지, TTL 만료를 지원합니다.' },
      { t: '알림 덮어쓰기', d: '같은 <code>id</code>를 쓰면 새 알림을 쌓지 않고 기존 알림을 갱신합니다. 빌드 진행 상황 표시에 딱 맞습니다.' },
      { t: '예약 전송', d: '<code>scheduledAt</code>으로 메시지를 대기열에 넣으면 매분 실행되는 cron이 제시간에 전달합니다.' },
      { t: '종단 간 암호화', d: 'Bark 호환 AES-CBC 페이로드를 기기에서 복호화합니다. 서버는 암호문만 봅니다.' },
      { t: '안정적인 전달', d: '자동 재시도, 만료된 구독 정리, 구독 자가 복구, 디바이스별 전달 로그.' },
    ],
  },
  agents: {
    eyebrow: 'AI 에이전트를 위해',
    title: '터미널을 떠나도 괜찮습니다. 에이전트가 불러 줍니다.',
    lede:
      '코딩 에이전트는 당신이 자리를 비운 사이에 작업을 끝내거나, 실패하거나, 막히곤 합니다. biubiubiu는 에이전트가 당신에게 연락하고, 당신이 답할 수 있는 길을 열어 줍니다.',
    mcp_t: 'MCP 서버',
    mcp_d: '<code>/mcp</code>의 Streamable HTTP로 모든 MCP 클라이언트에 <code>send_notification</code> 도구를 제공합니다. Claude Code에는 명령어 한 줄로 추가됩니다.',
    ask_d: '에이전트가 응답 버튼이 달린 질문을 보내고 기다립니다. 잠금 화면에서 버튼을 누르면 도구 호출이 당신의 답을 돌려줍니다.',
    hooks_t: '스킬과 훅',
    hooks_d: 'Agent Skill은 에이전트에게 언제 알릴지 알려 주고, Claude Code 훅은 작업이 멈추거나 권한을 요청할 때마다 알림을 보냅니다.',
    cta: '에이전트 설정하기',
  },
  bark: {
    eyebrow: 'Bark 호환',
    title: '이미 Bark를 쓰고 있나요? 단축어는 그대로 쓰세요.',
    body:
      'biubiubiu는 <a href="https://github.com/Finb/Bark">Bark</a>의 URL 및 JSON API 스타일을 따릅니다. 서버 주소와 biubiubiu 디바이스 키만 바꾸면 기존 클라이언트, iOS 단축어, 스크립트가 그대로 동작하며 이제 Android와 데스크톱에서도 쓸 수 있습니다.',
    tribute: 'biubiubiu는 Bark에서 영감을 받았으며 Bark에 대한 헌사입니다. @Finb와 Bark 기여자 여러분께 감사드립니다.',
    link: 'Bark 호환 엔드포인트',
  },
  accounts: {
    eyebrow: '선택 사항',
    title: '가족이나 팀과 서버 하나를 함께 쓰세요.',
    body: '계정 모드를 켜면 각자 이메일과 비밀번호로 로그인하고 다음을 사용할 수 있습니다.',
    items: ['초대로 참여자를 직접 관리', '각자의 디바이스와 받은 편지함', '스크립트용 개인 전송 토큰', '푸시 또는 이메일로 비밀번호 재설정'],
    note: '계정 모드에는 Workers 유료 플랜이 필요합니다. 기본 마스터 키 모드는 무료 플랜에서 동작합니다.',
    link: '계정 모드 알아보기',
  },
  shots: {
    eyebrow: '앱',
    title: '홈 화면에 두는 받은 편지함.',
    items: [
      { img: 'inbox', alt: '카테고리로 필터링된 다섯 개의 메시지가 있는 biubiubiu 받은 편지함', cap: '카테고리 필터와 읽지 않음 배지가 있는 받은 편지함' },
      { img: 'question', alt: 'Ship it, Hold, Roll back 버튼이 있는 에이전트의 질문', cap: '에이전트의 질문에 탭 한 번으로 답하기' },
      { img: 'markdown', alt: '목록이 포함된 Markdown으로 표시된 CI 메시지', cap: 'id로 갱신되는 Markdown 메시지' },
    ],
  },
  deploy: {
    eyebrow: '시작하기',
    title: '세 단계로 나만의 푸시 서버를.',
    steps: [
      { t: '배포', d: '버튼을 누르면 저장소를 GitHub 또는 GitLab으로 복사하고, D1 데이터베이스 생성, 마이그레이션, Worker 배포까지 진행합니다.' },
      { t: '마스터 키 설정', d: '관리자 비밀번호 <code>MASTER_KEY</code>를 입력합니다(예: <code>openssl rand -base64 32</code>). VAPID 키는 자동으로 생성됩니다.' },
      { t: '휴대폰에서 열기', d: '앱을 홈 화면에 추가하고 알림을 허용한 뒤 디바이스 키를 복사하세요. 첫 biu를 보내 보세요.' },
    ],
    manual: '명령줄이 편하다면 <a href="{deployment}">수동 배포</a>를 참고하세요.',
  },
  docs: {
    eyebrow: '문서',
    title: '문서 읽기.',
    items: [
      { key: 'api', t: 'API 레퍼런스', d: '인증, 모든 엔드포인트와 매개변수, MCP, 암호화.' },
      { key: 'deployment', t: '배포', d: '로컬 개발, 시크릿, D1, 사용자 지정 도메인, 계정 모드.' },
      { key: 'agents', t: 'AI 에이전트', d: 'MCP 설정, 알림 스킬, Claude Code 훅.' },
      { key: 'platforms', t: '플랫폼별 참고', d: 'iOS 설정과 Web Push의 한계.' },
    ],
    readme: '한국어 README 읽기',
    note: '자세한 문서는 영어로 제공됩니다.',
  },
  theme: { label: '테마', system: '시스템', light: '라이트', dark: '다크' },
  footer: {
    license: 'MIT 라이선스',
    language: '언어',
    copy: '복사',
    copied: '복사됨',
  },
};

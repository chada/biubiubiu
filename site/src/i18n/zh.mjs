export default {
  meta: {
    title: 'biubiubiu：运行在 Cloudflare 上的自托管 Web Push',
    description:
      '只需一个 HTTP 请求，就能从任意脚本、定时任务、CI 或 AI 智能体发送推送通知。自托管于 Cloudflare Workers 与 D1，兼容 Bark，并为 AI 智能体提供 MCP 服务。',
  },
  nav: { features: '功能', agents: 'AI 智能体', bark: 'Bark', docs: '文档', github: 'GitHub' },
  hero: {
    badge: '开源 · MIT · 运行在 Cloudflare 上',
    title: '从任何地方发出，<span class="accent">直达你的手机。</span>',
    lede:
      'biubiubiu 是一个运行在 Cloudflare Workers 与 D1 上的轻量自托管 Web Push 服务。脚本、定时任务、CI 或 AI 智能体只需发出一个 HTTP 请求，你的手机就会响起。无需维护服务器，也无需安装原生 App。',
    deploy: '部署到 Cloudflare',
    github: '在 GitHub 上查看',
    note: '大约一分钟即可部署完成，免费套餐即可使用。',
  },
  mock: {
    now: '现在',
    ago: '12 分钟前',
    q_title: '部署 v2.3.1？',
    q_body: '预发布环境一切正常：142 个测试通过。要发布到生产环境吗？',
    q_choices: ['发布', '暂缓'],
    n_title: 'Claude 已完成',
    n_body: 'biubiubiu 中的任务已完成，轮到你了。',
    date: '10月16日 星期五',
  },
  send: {
    eyebrow: '一行发送',
    title: '只要能发 HTTP 请求，就能找到你。',
    lede:
      '简单提醒只需在 URL 中带上设备密钥。JSON API 还支持令牌、设备分组、Markdown、定时推送、端到端加密，以及带回答按钮的提问。',
    c1: '用设备密钥快速 GET',
    c2: '用 API 令牌向所有设备发送 JSON',
    c3: '提出问题并等待回答',
  },
  features: {
    eyebrow: '功能',
    title: '小巧的服务，该有的都有。',
    items: [
      { t: '全平台通达', d: 'iOS 16.4+（主屏幕网页应用）、Android 以及主流桌面浏览器，无需应用商店。' },
      { t: '设备独立密钥', d: '每台设备拥有可吊销的独立密钥；为脚本提供限定权限的 API 令牌；主密钥统一管理。' },
      { t: '灵活推送目标', d: '可全员广播、按设备分组推送，或指定具体设备。' },
      { t: '消息中心', d: '所有推送均会归档，支持 Markdown 渲染、分类筛选、未读角标和 TTL 过期。' },
      { t: '原地更新', d: '复用同一个 <code>id</code> 即可更新已有通知，而不是堆叠新通知，非常适合展示构建进度。' },
      { t: '定时推送', d: '用 <code>scheduledAt</code> 将消息加入队列，每分钟运行的 cron 会按时送达。' },
      { t: '端到端加密', d: '兼容 Bark 的 AES-CBC 载荷在设备端解密，服务器只能看到密文。' },
      { t: '可靠送达', d: '自动重试、清理失效订阅、订阅自愈，以及按设备记录的推送日志。' },
    ],
  },
  agents: {
    eyebrow: '为 AI 智能体打造',
    title: '放心离开终端，智能体会叫你。',
    lede:
      '编程智能体常常在你离开时完成任务、出错或卡住。biubiubiu 让它们能联系到你，也让你能直接回复。',
    mcp_t: 'MCP 服务',
    mcp_d: '<code>/mcp</code> 上的 Streamable HTTP 为任意 MCP 客户端提供 <code>send_notification</code> 工具，一条命令即可接入 Claude Code。',
    ask_d: '智能体推送一个带回答按钮的问题并等待。你在锁屏上点一下，工具调用就会返回你的回答。',
    hooks_t: '技能与钩子',
    hooks_d: 'Agent Skill 告诉智能体何时该通知你；Claude Code 钩子会在每次停止或请求权限时提醒你。',
    cta: '配置你的智能体',
  },
  bark: {
    eyebrow: '兼容 Bark',
    title: '已经在用 Bark？快捷指令照常可用。',
    body:
      'biubiubiu 遵循 <a href="https://github.com/Finb/Bark">Bark</a> 的 URL 与 JSON API 风格。只需换成你的服务器地址和 biubiubiu 设备密钥，现有的客户端、iOS 快捷指令和脚本就能继续工作，而且现在也能用在 Android 和桌面端。',
    tribute: 'biubiubiu 的灵感来自 Bark，也是对它的致敬。感谢 @Finb 和所有 Bark 贡献者。',
    link: 'Bark 兼容接口',
  },
  accounts: {
    eyebrow: '可选',
    title: '与家人或团队共享一台服务器。',
    body: '开启账户模式后，每个人用邮箱和密码登录，并拥有：',
    items: ['邀请制，由你决定谁能加入', '各自的设备和收件箱', '供脚本使用的个人发送令牌', '通过推送或邮件重置密码'],
    note: '账户模式需要 Workers 付费套餐。默认的主密钥模式在免费套餐上即可运行。',
    link: '了解账户模式',
  },
  shots: {
    eyebrow: '应用',
    title: '放在主屏幕上的收件箱。',
    items: [
      { img: 'inbox', alt: 'biubiubiu 收件箱，显示按分类筛选的五条消息', cap: '支持分类筛选和未读角标的收件箱' },
      { img: 'question', alt: '来自智能体的提问，带有 Ship it、Hold 和 Roll back 按钮', cap: '智能体的提问，点一下即可回答' },
      { img: 'markdown', alt: '以 Markdown 渲染、带列表的 CI 消息', cap: 'Markdown 消息，可按 id 原地更新' },
    ],
  },
  deploy: {
    eyebrow: '开始使用',
    title: '三步拥有自己的推送服务。',
    steps: [
      { t: '部署', d: '按钮会将仓库复制到你的 GitHub 或 GitLab，创建 D1 数据库、执行迁移并部署 Worker。' },
      { t: '设置主密钥', d: '填写管理员密码 <code>MASTER_KEY</code>（例如 <code>openssl rand -base64 32</code>）。VAPID 密钥会自动生成。' },
      { t: '在手机上打开', d: '将应用添加到主屏幕，允许通知并复制设备密钥，然后发出你的第一声 biu。' },
    ],
    manual: '更喜欢命令行？请参阅<a href="{deployment}">手动部署</a>。',
  },
  docs: {
    eyebrow: '文档',
    title: '阅读文档。',
    items: [
      { key: 'api', t: 'API 参考', d: '认证、所有接口与参数、MCP 和加密。' },
      { key: 'deployment', t: '部署', d: '本地开发、密钥、D1、自定义域名和账户模式。' },
      { key: 'agents', t: 'AI 智能体', d: 'MCP 配置、通知技能和 Claude Code 钩子。' },
      { key: 'platforms', t: '平台说明', d: 'iOS 设置以及 Web Push 的限制。' },
    ],
    readme: '阅读中文 README',
    note: '详细文档为英文。',
  },
  theme: { label: '主题', system: '跟随系统', light: '浅色', dark: '深色' },
  footer: {
    license: 'MIT 许可证',
    language: '语言',
    copy: '复制',
    copied: '已复制',
  },
};

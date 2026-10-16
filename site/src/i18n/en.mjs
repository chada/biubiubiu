// English strings. Other locales mirror this shape; values may contain inline HTML.
export default {
  meta: {
    title: 'biubiubiu: self-hosted Web Push on Cloudflare',
    description:
      'Send push notifications from any script, cron job, CI pipeline or AI agent with one HTTP request. Self-hosted on Cloudflare Workers and D1, Bark-compatible, with an MCP server for AI agents.',
  },
  nav: { features: 'Features', agents: 'AI agents', bark: 'Bark', docs: 'Docs', github: 'GitHub' },
  hero: {
    badge: 'Open source · MIT · runs on Cloudflare',
    title: 'Push notifications from anything, <span class="accent">straight to your phone.</span>',
    lede:
      'biubiubiu is a lightweight, self-hosted Web Push server on Cloudflare Workers and D1. One HTTP request from a script, a cron job, CI or an AI agent, and your phone buzzes. No servers to maintain, no native app to install.',
    deploy: 'Deploy to Cloudflare',
    github: 'View on GitHub',
    note: 'Deploys in about a minute. Free-plan friendly.',
  },
  mock: {
    app: 'biubiubiu',
    now: 'now',
    ago: '12m ago',
    q_title: 'Deploy v2.3.1?',
    q_body: 'Staging is green: 142 tests passed. Ship to production?',
    q_choices: ['Ship it', 'Hold'],
    n_title: 'Claude finished',
    n_body: 'Done in biubiubiu. Your turn.',
    time: '9:41',
    date: 'Friday, October 16',
  },
  send: {
    eyebrow: 'One line to send',
    title: 'If it can make an HTTP request, it can reach you.',
    lede:
      'A device key in the URL is all a quick alert needs. The JSON API adds tokens, device groups, Markdown, scheduling, end-to-end encryption and questions with answer buttons.',
    c1: 'Quick GET with a device key',
    c2: 'JSON to every device, with an API token',
    c3: 'Ask a question, then wait for the answer',
  },
  features: {
    eyebrow: 'Features',
    title: 'Small server, everything you need.',
    items: [
      { icon: 'devices', t: 'Every platform', d: 'iOS 16.4+ as a home-screen web app, Android, and modern desktop browsers. No app store.' },
      { icon: 'key', t: 'Per-device keys', d: 'Each device gets its own revocable key; scoped API tokens for scripts; a master key to manage it all.' },
      { icon: 'target', t: 'Flexible targeting', d: 'Broadcast to everyone, send to a device group, or pick specific devices.' },
      { icon: 'inbox', t: 'Message center', d: 'Every push is archived with Markdown rendering, category filters, unread badges and TTL expiry.' },
      { icon: 'refresh', t: 'In-place updates', d: 'Reuse an <code>id</code> to update a notification instead of stacking new ones. Ideal for build progress.' },
      { icon: 'clock', t: 'Scheduled delivery', d: 'Queue a message with <code>scheduledAt</code>; a per-minute cron delivers it on time.' },
      { icon: 'lock', t: 'End-to-end encryption', d: 'Bark-compatible AES-CBC payloads are decrypted on the device. The server only sees ciphertext.' },
      { icon: 'check', t: 'Reliable delivery', d: 'Automatic retries, dead-subscription cleanup, subscription self-healing and per-device delivery logs.' },
    ],
  },
  agents: {
    eyebrow: 'Built for AI agents',
    title: 'Walk away from the terminal. Your agent will call.',
    lede:
      'Coding agents finish, fail or get stuck while you are somewhere else. biubiubiu gives them a way to reach you, and a way for you to answer.',
    mcp_t: 'MCP server',
    mcp_d: 'Streamable HTTP at <code>/mcp</code> gives any MCP client a <code>send_notification</code> tool. One command adds it to Claude Code.',
    ask_t: 'ask_human',
    ask_d: 'The agent pushes a question with answer buttons and waits. Tap one on your lock screen and the tool call returns your answer.',
    hooks_t: 'Skill and hooks',
    hooks_d: 'An Agent Skill teaches the agent when to notify; Claude Code hooks ping you on every stop or permission prompt.',
    cta: 'Set up your agent',
  },
  bark: {
    eyebrow: 'Bark-compatible',
    title: 'Already using Bark? Keep your shortcuts.',
    body:
      'biubiubiu follows the URL and JSON API style of <a href="https://github.com/Finb/Bark">Bark</a>. Swap in your server address and a biubiubiu device key, and existing clients, iOS Shortcuts and scripts keep working, now on Android and desktop too.',
    tribute: 'biubiubiu is inspired by Bark and is a tribute to it. Thank you, @Finb and the Bark contributors.',
    link: 'Bark-compatible endpoints',
  },
  accounts: {
    eyebrow: 'Optional',
    title: 'Share one server with family or a team.',
    body: 'Turn on accounts mode and each person signs in with email and a password, and gets:',
    items: ['Invites, so you decide who joins', 'Their own devices and inbox', 'Personal send tokens for their scripts', 'Password resets by push or email'],
    note: 'Accounts mode needs Workers Paid. The default master-key mode runs on the free plan.',
    link: 'How accounts work',
  },
  shots: {
    eyebrow: 'The app',
    title: 'An inbox that lives on your home screen.',
    items: [
      { img: 'inbox', alt: 'The biubiubiu inbox with five messages filtered by category', cap: 'Inbox with category filters and unread badges' },
      { img: 'question', alt: 'A question from an agent with Ship it, Hold and Roll back buttons', cap: 'A question from an agent, answered with one tap' },
      { img: 'markdown', alt: 'A CI message rendered as Markdown with a bulleted list', cap: 'Markdown messages, updated in place by id' },
    ],
  },
  deploy: {
    eyebrow: 'Get started',
    title: 'Your own push server in three steps.',
    steps: [
      { t: 'Deploy', d: 'The button copies the repository to your GitHub or GitLab, creates the D1 database, runs migrations and deploys the Worker.' },
      { t: 'Set a master key', d: 'Fill in <code>MASTER_KEY</code>, your admin password (for example <code>openssl rand -base64 32</code>). VAPID keys are generated for you.' },
      { t: 'Open it on your phone', d: 'Add the app to your home screen, allow notifications and copy your device key. Send your first biu.' },
    ],
    manual: 'Prefer the command line? See <a href="{deployment}">manual deployment</a>.',
  },
  docs: {
    eyebrow: 'Documentation',
    title: 'Read the docs.',
    items: [
      { key: 'api', t: 'API reference', d: 'Authentication, every endpoint and parameter, MCP and encryption.' },
      { key: 'deployment', t: 'Deployment', d: 'Local development, secrets, D1, custom domains and accounts mode.' },
      { key: 'agents', t: 'AI agents', d: 'MCP setup, the notify skill and Claude Code hooks.' },
      { key: 'platforms', t: 'Platform notes', d: 'iOS setup and the limits of Web Push.' },
    ],
    readme: 'Read the README',
    note: 'The detailed docs are in English.',
  },
  theme: { label: 'Theme', system: 'System', light: 'Light', dark: 'Dark' },
  footer: {
    tagline: 'biu~ biu~ biu~',
    license: 'MIT licensed',
    language: 'Language',
    copy: 'Copy',
    copied: 'Copied',
  },
};

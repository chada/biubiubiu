// Renders one locale of the landing page. Strings come from i18n/<lang>.mjs and are trusted HTML.

const REPO = 'https://github.com/chada/biubiubiu';
const DEPLOY_URL = 'https://deploy.workers.cloudflare.com/?url=' + REPO;
const BLOB = REPO + '/blob/main/';
const DOCS = {
  api: BLOB + 'doc/api.md',
  deployment: BLOB + 'doc/deployment.md',
  agents: BLOB + 'doc/agents.md',
  platforms: BLOB + 'doc/platforms.md',
  accounts: BLOB + 'doc/deployment.md#user-accounts-workers-paid',
  manual: BLOB + 'doc/deployment.md#manually',
};

const ICONS = {
  devices: '<rect x="2" y="4" width="14" height="10" rx="2"/><path d="M5 18h8"/><rect x="17" y="8" width="5" height="12" rx="1.5"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 8.2-8.2"/><path d="m16 7 3 3"/><path d="m14 9 2 2"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M8 16H3v5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  webhook: '<path d="M18 16.98h-5.99c-1.1 0-1.95.94-2.48 1.9A4 4 0 0 1 2 17c.01-.7.2-1.4.57-2"/><path d="m6 17 3.13-5.78c.53-.97.1-2.18-.5-3.1a4 4 0 1 1 6.89-4.06"/><path d="m12 6 3.13 5.73C15.66 12.7 16.9 13 18 13a4 4 0 0 1 0 8"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8z"/>',
  hand: '<path d="M18 11V6a2 2 0 0 0-4 0v5"/><path d="M14 10V4a2 2 0 0 0-4 0v6"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
  terminal: '<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
  github: '<path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.4 5.4 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65S8.93 17.38 9 18v4"/><path d="M9 18c-4.51 2-5-2-7-2"/>',
  arrow: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18"/>',
};

const icon = (name, cls = 'icon') =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

// The brand glyph from public/glyph.svg, recoloured through CSS variables.
const GLYPH = `<svg class="glyph" viewBox="0 0 447 259" aria-hidden="true"><path fill="var(--glyph-bubble)" d="M346.38 0C401.95 0 447 44.86 447 100.2s-45.05 100.2-100.62 100.2h-64.1l-68.18 58.17c-3.84 3.28-9.77.56-9.77-4.48v-53.7h-7.1c-15.03 0-27.23-12.13-27.23-27.11V27.11C170 12.14 182.19 0 197.23 0Z"/><g fill="var(--trail)" transform="translate(0 10)"><rect x="68.42" width="82.58" height="35.26" rx="17.63"/><rect y="72.87" width="151" height="35.26" rx="17.63"/><rect x="56.63" y="145.74" width="94.37" height="35.26" rx="17.63"/></g></svg>`;

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function code(lines) {
  const raw = lines.join('\n');
  return esc(raw)
    .replace(/'[^'\n]*'|"[^"\n]*"/g, '<span class="s">$&</span>')
    .replace(/^(curl|claude)\b/gm, '<span class="k">$1</span>');
}

const SNIPPETS = {
  get: ['curl https://push.example.com/<deviceKey>/Backup%20done'],
  post: [
    'curl -X POST https://push.example.com/api/send \\',
    '  -H "Authorization: Bearer $TOKEN" \\',
    '  -d \'{"title":"Deploy","body":"v2.3.1 is live"}\'',
  ],
  ask: [
    'curl -X POST https://push.example.com/api/send \\',
    '  -H "Authorization: Bearer $TOKEN" \\',
    '  -d \'{"title":"Deploy?","choices":["Ship it","Hold"]}\'',
  ],
  critical: [
    'curl -X POST https://push.example.com/api/send \\',
    '  -H "Authorization: Bearer $TOKEN" \\',
    '  -d \'{"title":"Prod down","level":"critical","retry":120}\'',
  ],
  skill: ['npx skills add chada/biubiubiu --skill biubiubiu-notify'],
  mcp: [
    'claude mcp add --transport http biubiubiu \\',
    '  https://push.example.com/mcp \\',
    '  --header "Authorization: Bearer $BIUBIUBIU_TOKEN"',
  ],
};

function codeBlock(label, lines, t) {
  return `<figure class="code">
  <figcaption><span>${label}</span><button class="copy" type="button" data-copied="${t.footer.copied}">${t.footer.copy}</button></figcaption>
  <pre><code>${code(lines)}</code></pre>
</figure>`;
}

// A small product mock for each feature card, keyed by the feature's icon name. Decorative:
// the card's title and text say the same thing, so the mock is hidden from assistive technology.
function featureArt(key, t) {
  const demo = t.shots.demo;
  const notif = (title, extra = '') =>
    `<div class="art-notif"><span class="art-app">${GLYPH}</span><span class="art-lines"><b>${title}</b>${extra}</span></div>`;
  const art = {
    devices: `<div class="art-devices">
      <div class="art-dev art-laptop"><i></i>${notif(demo.backup.title)}</div>
      <div class="art-dev art-tablet"><i><s></s></i></div>
      <div class="art-dev art-phone"><i><s></s></i></div>
    </div>`,
    key: `<div class="art-list">
      ${[['iPhone', 'dk_7Fq2…'], ['Pixel 8', 'dk_Lm9x…'], ['MacBook', 'dk_Qa41…']]
        .map(([d, k], i) => `<div class="art-row"><span>${d}</span><code>${k}</code>${i === 2 ? '<em class="art-revoke"><span>active</span><span class="art-off">revoked</span></em>' : '<em>active</em>'}</div>`)
        .join('')}
    </div>`,
    target: `<div class="art-target">
      <span class="art-node">${icon('arrow')}</span>
      <svg class="art-wires" viewBox="0 0 200 120" preserveAspectRatio="none"><path d="M0 60 C 100 60, 100 21, 200 21"/><path d="M0 60 H 200"/><path d="M0 60 C 100 60, 100 99, 200 99"/><path class="art-route" pathLength="1" d="M0 60 C 100 60, 100 21, 200 21"/></svg>
      <div class="art-chips"><span>all</span><span class="art-on">group: ops</span><span>iPhone</span></div>
    </div>`,
    inbox: `<div class="art-list art-inbox">
      ${[demo.deploy.title, demo.agent.title, demo.disk.title, demo.backup.title]
        .map((title, i) => `<div class="art-row"><span class="art-dot${i < 2 ? ' art-unread' : ''}"></span><span class="art-title">${title}</span><em>${['deploy', 'agents', 'alerts', 'backup'][i]}</em></div>`)
        .join('')}
    </div>`,
    refresh: `<div class="art-stack">
      <div class="art-ghost"></div>
      ${notif(demo.ci.title, '<span class="art-bar"><i style="width:72%"></i></span>')}
      <code class="art-tag">"id": "build-42"</code>
    </div>`,
    clock: `<div class="art-schedule">
      <code class="art-tag">"scheduledAt": "09:00"</code>
      <div class="art-timeline"><b></b><span></span><span></span><span class="art-on"></span><span></span></div>
      <div class="art-times"><span>06:00</span><span>07:00</span><span>09:00</span><span>10:00</span></div>
    </div>`,
    lock: `<div class="art-crypt">
      <code>U2FsdGVkX1+vupp…</code>
      <span class="art-node">${icon('lock')}</span>
      ${notif(demo.backup.title)}
    </div>`,
    check: `<div class="art-list art-log">
      <div class="art-row"><code>201</code><span>iPhone</span><em>${icon('check')}</em></div>
      <div class="art-row"><code>503</code><span>Pixel 8</span><em class="art-warn">retry 1</em></div>
      <div class="art-row"><code>201</code><span>Pixel 8</span><em>${icon('check')}</em></div>
      <div class="art-row"><code>410</code><span>old tablet</span><em class="art-off">removed</em></div>
    </div>`,
    webhook: `<div class="art-hook">
      <div class="art-chips"><span class="art-on">github</span><span>grafana</span><span>alertmanager</span></div>
      <svg class="art-wires" viewBox="0 0 200 120" preserveAspectRatio="none"><path d="M0 21 C 100 21, 100 60, 200 60"/><path d="M0 60 H 200"/><path d="M0 99 C 100 99, 100 60, 200 60"/><path class="art-route" pathLength="1" d="M0 21 C 100 21, 100 60, 200 60"/></svg>
      <span class="art-node">${icon('webhook')}</span>
      ${notif(demo.ci.title, '<code>?template=github</code>')}
    </div>`,
    bell: `<div class="art-realert">
      ${notif(demo.down.title, '<code>"level": "critical"</code>')}
      <div class="art-list">
        <div class="art-row"><code>09:00</code><span>sent</span><em>${icon('bell')}</em></div>
        <div class="art-row"><code>09:02</code><span>re-alert</span><em>${icon('bell')}</em></div>
        <div class="art-row"><code>09:03</code><span>opened</span><em>${icon('check')}</em></div>
      </div>
    </div>`,
  };
  return `<div class="bento-art" aria-hidden="true">${art[key]}</div>`;
}

// Line-drawn member avatars, Notion style: black ink on white, each on a soft disc. Fixed colours
// rather than tokens, so they read as the same illustrations in light and dark.
const AV_INK = '#26251e';
const AV_STROKE = `stroke="${AV_INK}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`;
const AV_FACE = `
  <path d="M12 66 C14 53 23 50 32 50 C41 50 50 53 52 66" fill="#fff" ${AV_STROKE}/>
  <path d="M28 46 L28 51 M36 46 L36 51" ${AV_STROKE}/>
  <ellipse cx="32" cy="35" rx="13.5" ry="15.5" fill="#fff" ${AV_STROKE}/>
  <circle cx="26.5" cy="36" r="1.6" fill="${AV_INK}"/><circle cx="37.5" cy="36" r="1.6" fill="${AV_INK}"/>
  <path d="M32 37.5 L30.5 42 L33 42" fill="none" ${AV_STROKE} stroke-width="1.6"/>
  <path d="M28.5 45.5 Q32 47.8 35.5 45.5" fill="none" ${AV_STROKE} stroke-width="1.6"/>`;
const AVATARS = {
  // Short swept hair and round glasses.
  you: ['#ffd9c2', `${AV_FACE}
    <path d="M18 33 C15 18 27 13 35 14 C45 15 50 23 47 33 C45 27 41 24 35 25 C29 26 23 25 18 33 Z" fill="${AV_INK}" ${AV_STROKE}/>
    <circle cx="26.5" cy="36" r="4.4" fill="none" ${AV_STROKE} stroke-width="1.6"/><circle cx="37.5" cy="36" r="4.4" fill="none" ${AV_STROKE} stroke-width="1.6"/>
    <path d="M30.9 36 L33.1 36" ${AV_STROKE} stroke-width="1.6"/>`],
  // Long hair past the shoulders, side-swept bangs.
  alex: ['#cfe8dc', `
    <path d="M15 46 C12 24 22 14 32 14 C43 14 52 24 49 46 C49 52 51 56 53 58 C46 58 42 54 41 48 L23 48 C22 54 18 58 11 58 C13 56 15 52 15 46 Z" fill="${AV_INK}" ${AV_STROKE}/>
    ${AV_FACE}
    <path d="M18.5 32 C20 21 28 17 35 18 C42 19 47 25 45.5 33 C40 27 31 25 18.5 32 Z" fill="${AV_INK}" ${AV_STROKE}/>`],
  // A top bun and a short fringe.
  sam: ['#d6dcfb', `
    <circle cx="32" cy="13" r="6.5" fill="${AV_INK}" ${AV_STROKE}/>
    ${AV_FACE}
    <path d="M18.5 32 C18.5 22 25 18 32 18 C39 18 45.5 22 45.5 32 C41 27 37 25.5 32 25.5 C27 25.5 23 27 18.5 32 Z" fill="${AV_INK}" ${AV_STROKE}/>`],
};
const avatar = (key) => {
  const [bg, art] = AVATARS[key];
  return `<svg class="art-face" viewBox="0 0 64 64"><clipPath id="av-${key}"><circle cx="32" cy="32" r="32"/></clipPath><g clip-path="url(#av-${key})"><rect width="64" height="64" fill="${bg}"/>${art}</g></svg>`;
};

// The accounts section's mock: one server's member list, with an owner, members and an invite.
function membersArt(p) {
  const people = [
    { name: p.you, mail: 'me@example.com', devices: 3, role: p.owner, owner: true, face: 'you' },
    { name: 'Alex', mail: 'alex@example.com', devices: 2, role: p.member, face: 'alex' },
    { name: 'Sam', mail: 'sam@example.com', devices: 1, role: p.member, face: 'sam' },
    { mail: 'jo@example.com', role: p.invited, invited: true },
  ];
  const rows = people
    .map(
      (m) => `<div class="art-member${m.owner ? ' art-owner' : ''}${m.invited ? ' art-pending' : ''}">
        <span class="art-avatar">${m.face ? avatar(m.face) : m.mail[0].toUpperCase()}</span>
        <span class="art-who"><b>${m.name ?? m.mail}</b>${m.invited ? '' : `<small>${m.mail}</small>`}</span>
        <span class="art-devices-n">${m.invited ? '' : p.devices.replace('{n}', m.devices)}</span>
        <em class="art-role">${m.role}</em>
      </div>`
    )
    .join('');
  return `<div class="bento-art art-panel" aria-hidden="true">
    <div class="art-members">
      <div class="art-members-head"><b>${p.title}</b><span class="art-invite">+ ${p.invite}</span></div>
      ${rows}
    </div>
  </div>`;
}

// Structured data for search engines and AI answer engines: the site, the software, and the FAQ.
function jsonLd({ t, self, locales, origin }) {
  const url = origin + self.path;
  const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');
  const graph = [
    {
      '@type': 'WebSite',
      '@id': origin + '/#website',
      url: origin + '/',
      name: 'biubiubiu',
      inLanguage: locales.map((l) => l.tag),
    },
    {
      '@type': 'SoftwareApplication',
      '@id': origin + '/#software',
      name: 'biubiubiu',
      url,
      description: t.meta.description,
      applicationCategory: 'DeveloperApplication',
      applicationSubCategory: 'Push notification server',
      operatingSystem: 'Cloudflare Workers; iOS 16.4+, Android, Windows, macOS, Linux (web app)',
      softwareHelp: DOCS.api,
      downloadUrl: REPO,
      installUrl: DEPLOY_URL,
      license: REPO + '/blob/main/LICENSE',
      isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      image: origin + '/og.png',
      featureList: t.features.items.map((f) => text(f.t)),
      sameAs: [REPO],
    },
    {
      '@type': 'FAQPage',
      '@id': url + '#faq',
      inLanguage: self.tag,
      mainEntity: t.faq.items.map((f) => ({
        '@type': 'Question',
        name: text(f.q),
        acceptedAnswer: { '@type': 'Answer', text: text(f.a) },
      })),
    },
  ];
  // Escape "<" so no string can close the script element.
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
}

// One app screen from src/app/shots.tsx in the hero's phone frame, in a shadow root so the
// app's Tailwind styles and the site's styles stay apart. Inert, and read as one image by
// assistive technology.
function appShot(html, alt, href) {
  return `<div class="phone phone-app"><div class="app-shot" role="img" aria-label="${alt}" inert><template shadowrootmode="open"><link rel="stylesheet" href="${href}">${html}</template></div></div>`;
}

export function renderPage({ t, lang, locales, origin, shots, gaId, gtmId, verify = {} }) {
  const self = locales.find((l) => l.code === lang);
  const prefix = self.path;
  const asset = (p) => '/' + p;
  const readme = self.readme ? BLOB + self.readme : REPO + '#readme';
  const alternates = locales
    .map((l) => `<link rel="alternate" hreflang="${l.tag}" href="${origin}${l.path}">`)
    .join('\n    ');
  const langLinks = locales
    .map(
      (l) =>
        `<a href="${l.path}" hreflang="${l.tag}" lang="${l.tag}"${l.code === lang ? ' aria-current="true"' : ''}>${l.name}</a>`
    )
    .join('');

  return `<!doctype html>
<html lang="${self.tag}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${t.meta.title}</title>
    <meta name="description" content="${t.meta.description}">
    <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
    <meta name="theme-color" content="#0007CB">
    ${Object.entries(verify)
      .filter(([, token]) => token)
      .map(([name, token]) => `<meta name="${name}" content="${token}">`)
      .join('\n    ')}
    <link rel="canonical" href="${origin}${prefix}">
    ${alternates}
    <link rel="alternate" hreflang="x-default" href="${origin}/">
    <meta property="og:type" content="website">
    <meta property="og:site_name" content="biubiubiu">
    <meta property="og:title" content="${t.meta.title}">
    <meta property="og:description" content="${t.meta.description}">
    <meta property="og:url" content="${origin}${prefix}">
    <meta property="og:locale" content="${self.og}">
    ${locales
      .filter((l) => l !== self)
      .map((l) => `<meta property="og:locale:alternate" content="${l.og}">`)
      .join('\n    ')}
    <meta property="og:image" content="${origin}/og.png">
    <meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="630">
    <meta property="og:image:alt" content="${t.meta.og_alt}">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${t.meta.title}">
    <meta name="twitter:description" content="${t.meta.description}">
    <meta name="twitter:image" content="${origin}/og.png">
    <link rel="alternate" type="text/plain" title="llms.txt" href="${origin}/llms.txt">
    <script type="application/ld+json">${jsonLd({ t, self, locales, origin })}</script>
    <link rel="icon" href="${asset('favicon.ico')}" sizes="48x48">
    <link rel="icon" href="${asset('favicon.svg')}" type="image/svg+xml">
    <link rel="apple-touch-icon" href="${asset('apple-touch-icon.png')}">
    <link rel="preload" href="${asset('fonts/inter-latin-wght-normal.woff2')}" as="font" type="font/woff2" crossorigin>
    <script src="${asset('theme.js')}"></script>
    ${gaId || gtmId ? `<script src="${asset('ga.js')}"${gaId ? ` data-ga="${gaId}"` : ''}${gtmId ? ` data-gtm="${gtmId}"` : ''} async></script>` : ''}
    <link rel="stylesheet" href="${asset('styles.css')}">
    <link rel="preload" href="${asset('app.css')}" as="style">
  </head>
  <body>
    <header class="topbar">
      <div class="wrap topbar-inner">
        <a class="brand" href="${prefix}">${GLYPH}<span>biubiubiu</span></a>
        <nav class="nav" aria-label="Main">
          <a href="#features">${t.nav.features}</a>
          <a href="#agents">${t.nav.agents}</a>
          <a href="#faq">${t.nav.faq}</a>
          <a href="#docs">${t.nav.docs}</a>
        </nav>
        <div class="actions">
          <details class="dropdown header-lang">
            <summary aria-label="${t.footer.language}" title="${t.footer.language}">${icon('globe')}<span class="wide">${self.short}</span>${icon('chevron')}</summary>
            <nav class="dropdown-menu" aria-label="${t.footer.language}">${langLinks}</nav>
          </details>
          <a class="btn btn-ghost" href="${REPO}" aria-label="${t.nav.github}">${icon('github')}<span class="wide">${t.nav.github}</span></a>
          <a class="btn btn-primary" href="${DEPLOY_URL}">${t.nav.deploy}</a>
        </div>
      </div>
    </header>

    <main>
      <section class="hero">
        <div class="wrap">
          <p class="eyebrow">${t.hero.badge}</p>
          <h1>${t.hero.title}</h1>
          <p class="lede">${t.hero.lede}</p>
          <div class="cta">
            <a class="btn btn-primary btn-lg" href="${DEPLOY_URL}">${icon('arrow')}${t.hero.deploy}</a>
            <a class="btn btn-ghost btn-lg" href="${REPO}">${icon('github')}${t.hero.github}</a>
          </div>
          <p class="note">${t.hero.note} <a href="/deploy/?lang=${lang}">${t.deploy.wizard}</a></p>
          <!-- The hero video (site/video): one cut per locale and theme. site.js picks the theme's
               cut and plays it while it is in view; the light poster stands in until then. -->
          <div class="frame frame-video">
            <video class="hero-video" width="1920" height="1080" muted loop playsinline preload="none"
              poster="${asset(`video/hero-${lang}-light.jpg`)}" data-video="${asset(`video/hero-${lang}`)}"
              aria-label="${t.video.alt}"></video>
          </div>
        </div>
      </section>

      <section class="section" id="send">
        <div class="wrap split">
          <div class="send-head">
            <p class="eyebrow">${t.send.eyebrow}</p>
            <h2>${t.send.title}</h2>
            <p class="lede">${t.send.lede}</p>
          </div>
          <div class="stack">
            ${codeBlock(t.send.c1, SNIPPETS.get, t)}
            ${codeBlock(t.send.c2, SNIPPETS.post, t)}
            ${codeBlock(t.send.c3, SNIPPETS.ask, t)}
            ${codeBlock(t.send.c4, SNIPPETS.critical, t)}
          </div>
        </div>
      </section>

      <section class="section" id="features">
        <div class="wrap">
          <p class="eyebrow">${t.features.eyebrow}</p>
          <h2>${t.features.title}</h2>
          <div class="bento">
            ${t.features.items
              .map((f, i) => `<article class="bento-card${i === 3 || i === 4 || i >= 8 ? ' bento-wide' : ''}">${featureArt(f.icon, t)}<div class="bento-text"><h3>${f.t}</h3><p>${f.d}</p></div></article>`)
              .join('\n            ')}
          </div>
        </div>
      </section>

      <section class="section" id="agents">
        <div class="wrap">
          <p class="eyebrow">${t.agents.eyebrow}</p>
          <h2>${t.agents.title}</h2>
          <p class="lede narrow">${t.agents.lede}</p>
          <div class="agents">
            <div class="agents-main">
              <div class="features features-3">
                <article class="feature">${icon('plug')}<h3>${t.agents.mcp_t}</h3><p>${t.agents.mcp_d}</p></article>
                <article class="feature">${icon('hand')}<h3><code>${t.agents.ask_t}</code></h3><p>${t.agents.ask_d}</p></article>
                <article class="feature">${icon('terminal')}<h3>${t.agents.hooks_t}</h3><p>${t.agents.hooks_d}</p></article>
              </div>
              ${codeBlock('Claude Code', SNIPPETS.mcp, t)}
              ${codeBlock('Agent Skill', SNIPPETS.skill, t)}
              <a class="more" href="${DOCS.agents}">${t.agents.cta}${icon('arrow')}</a>
            </div>
            <figure class="shot frame">
              ${appShot(shots.reply, t.agents.shot_alt, asset('app.css'))}
            </figure>
          </div>
        </div>
      </section>

      <section class="section" id="accounts">
        <div class="wrap split split-even">
          <div>
            <p class="eyebrow">${t.accounts.eyebrow}</p>
            <h2>${t.accounts.title}</h2>
            <p class="lede">${t.accounts.body}</p>
            <ul class="ticks">${t.accounts.items.map((i) => `<li>${icon('check')}${i}</li>`).join('')}</ul>
            <p class="muted">${t.accounts.note}</p>
            <a class="more" href="${DOCS.accounts}">${t.accounts.link}${icon('arrow')}</a>
          </div>
          ${membersArt(t.accounts.panel)}
        </div>
      </section>

      <section class="section" id="screenshots">
        <div class="wrap">
          <p class="eyebrow">${t.shots.eyebrow}</p>
          <h2>${t.shots.title}</h2>
          <div class="frame frame-shots">
            <div class="shots">
              ${t.shots.items
                .map(
                  (s) => `<figure class="shot">${appShot(shots[s.id], s.alt, asset('app.css'))}<figcaption>${s.cap}</figcaption></figure>`
                )
                .join('\n              ')}
            </div>
          </div>
        </div>
      </section>

      <section class="section" id="deploy">
        <div class="wrap">
          <p class="eyebrow">${t.deploy.eyebrow}</p>
          <h2>${t.deploy.title}</h2>
          <ol class="steps">
            ${t.deploy.steps.map((s) => `<li><h3>${s.t}</h3><p>${s.d}</p></li>`).join('\n            ')}
          </ol>
          <div class="cta">
            <a class="btn btn-primary" href="/deploy/?lang=${lang}">${t.deploy.wizard}</a>
            <a href="${DEPLOY_URL}"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare" width="186" height="32"></a>
          </div>
          <p class="muted">${t.deploy.manual.replace('{deployment}', DOCS.manual)}</p>
        </div>
      </section>

      <section class="section" id="faq">
        <div class="wrap">
          <div class="faq-card">
            <div class="faq-head">
              <p class="eyebrow">${t.faq.eyebrow}</p>
              <h2>${t.faq.title}</h2>
              <p class="muted">${t.faq.more.replace('{issues}', REPO + '/issues')}</p>
            </div>
            <div class="faq">
              ${t.faq.items.map((f) => `<details><summary><h3>${f.q}</h3></summary><p>${f.a}</p></details>`).join('\n              ')}
            </div>
          </div>
        </div>
      </section>

      <section class="section" id="docs">
        <div class="wrap">
          <p class="eyebrow">${t.docs.eyebrow}</p>
          <h2>${t.docs.title}</h2>
          <div class="link-cards">
            ${t.docs.items
              .map((d) => `<a class="link-card" href="${DOCS[d.key]}"><h3>${d.t}${icon('arrow')}</h3><p>${d.d}</p></a>`)
              .join('\n            ')}
          </div>
          <p class="muted">${lang === 'en' ? '' : t.docs.note + ' '}<a href="${readme}">${t.docs.readme}</a></p>
        </div>
      </section>

      <section class="closing" id="get-started">
        <div class="wrap">
          <div class="closing-card">
            <div class="closing-copy">
              <p class="eyebrow">${t.deploy.eyebrow}</p>
              <h2>${t.closing.title}</h2>
              <p class="lede">${t.closing.lede}</p>
              <div class="cta">
                <a class="btn btn-primary btn-lg" href="${DEPLOY_URL}">${icon('arrow')}${t.hero.deploy}</a>
                <a class="btn btn-ghost btn-lg" href="${REPO}">${icon('github')}${t.hero.github}</a>
              </div>
            </div>
            <!-- One request in, one notification out, joined by the glyph's three speed trails. -->
            <div class="biu" aria-hidden="true">
              <div class="biu-term"><span class="biu-dots"><i></i><i></i><i></i></span><code><span class="biu-k">curl</span> push.example.com/<b>k3y</b>/biu<span class="biu-caret"></span></code></div>
              <div class="biu-trails"><i></i><i></i><i></i></div>
              <div class="biu-notif">
                <span class="art-app">${GLYPH}</span>
                <span class="biu-text"><span class="biu-head"><span>${t.mock.app}</span><time>${t.mock.now}</time></span><b>biu~</b><span>${t.closing.notif}</span></span>
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>

    <footer class="footer">
      <div class="wrap footer-inner">
        <a class="brand" href="${prefix}">${GLYPH}<span>biubiubiu</span></a>
        <p class="muted">${t.footer.tagline} · <a href="${REPO}/blob/main/LICENSE">${t.footer.license}</a> · <a href="${REPO}">GitHub</a></p>
        <div class="footer-tools">
          <div class="theme-switch" role="group" aria-label="${t.theme.label}">
            ${['system', 'light', 'dark']
              .map(
                (c, i) =>
                  `<button type="button" data-theme-choice="${c}" aria-pressed="${i === 0}" aria-label="${t.theme[c]}" title="${t.theme[c]}">${icon(['monitor', 'sun', 'moon'][i])}</button>`
              )
              .join('')}
          </div>
          <details class="dropdown dropdown-up footer-lang">
            <summary aria-label="${t.footer.language}">${icon('globe')}<span>${self.name}</span>${icon('chevron')}</summary>
            <nav class="dropdown-menu" aria-label="${t.footer.language}">${langLinks}</nav>
          </details>
        </div>
      </div>
    </footer>
    <script src="${asset('site.js')}" defer></script>
  </body>
</html>
`;
}

import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { locales } from '../site/locales.mjs';

const label = (en, zh, ja, ko, es) => ({
  label: en, translations: { 'zh-CN': zh, ja, ko, es },
});
const group = (title, names) => ({
  ...title, items: names.map(name => typeof name === 'string' ? { slug: 'docs/' + name } : name),
});

export default defineConfig({
  site: 'https://biubiubiu.app',
  trailingSlash: 'always',
  build: { inlineStylesheets: 'never' },
  integrations: [starlight({
    title: 'biubiubiu',
    favicon: '/favicon.svg',
    head: [{ tag: 'link', attrs: { rel: 'sitemap', href: '/sitemap.xml' } }],
    locales: Object.fromEntries(locales.map(({ code, name, tag, docsTag }) => [
      code === 'en' ? 'root' : code, { label: name, lang: docsTag ?? tag },
    ])),
    social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/chada/biubiubiu' }],
    components: { Hero: './src/Welcome.astro', SiteTitle: './src/SiteTitle.astro' },
    customCss: ['./src/theme.css'],
    sidebar: [
      { slug: 'docs', ...label('Overview', '文档首页', 'ドキュメント一覧', '문서 홈', 'Resumen') },
      group(label('Getting started', '开始使用', 'はじめに', '시작하기', 'Primeros pasos'), [
        'start', 'devices', 'inbox', 'troubleshooting',
      ]),
      group(label('Send notifications', '发送通知', '通知の送信', '알림 보내기', 'Enviar notificaciones'), [
        'console', 'questions',
      ]),
      group(label('Integrations', '集成', '外部連携', '연동', 'Integraciones'), [
        'integrations', 'integrations/github', 'ci', 'integrations/grafana',
        'integrations/alertmanager', 'integrations/slack', 'integrations/discord',
        'integrations/custom',
        { slug: 'docs/agents', ...label('Claude Code, MCP & Agent Skill', 'Claude Code、MCP 与 Agent Skill',
          'Claude Code、MCP、Agent Skill', 'Claude Code, MCP 및 Agent Skill', 'Claude Code, MCP y Agent Skill') },
      ]),
      group(label('Developer guides', '开发指南', '開発者向けガイド', '개발자 가이드', 'Guías de desarrollo'), ['events', 'api']),
      group(label('Self-hosting', '自托管', 'セルフホスティング', '셀프 호스팅', 'Alojamiento propio'), [
        'web-installer', 'deployment', 'accounts', 'platforms', 'privacy',
      ]),
    ],
  })],
});

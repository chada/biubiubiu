# biubiubiu

[English](../../README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · **Español**

[![CI](https://github.com/chada/biubiubiu/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/chada/biubiubiu/actions/workflows/ci.yml)
[![Última versión](https://img.shields.io/github/v/release/chada/biubiubiu)](https://github.com/chada/biubiubiu/releases/latest)
[![Licencia MIT](https://img.shields.io/badge/license-MIT-blue)](../../LICENSE)

> *biu~ biu~ biu~* — servicio Web Push ligero y autoalojado sobre Cloudflare Workers y D1.

**Sitio web:** [biubiubiu.app/es](https://biubiubiu.app/es/)

Envía notificaciones desde scripts, cron, CI/CD o agentes de IA con una sola petición HTTP, sin servidores ni apps nativas. Añade la PWA a la pantalla de inicio y permite las notificaciones.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../site/src/video/hero-es-dark.jpg">
  <img src="../../site/src/video/hero-es-light.jpg" alt="Un agente de IA pide autorización para desplegar y la pregunta aparece en el teléfono.">
</picture>

## Características

- **Envío en una línea**: `curl https://push.example.com/<deviceKey>/Hola`.
- **Multiplataforma**: iOS 16.4+ (PWA en pantalla de inicio), Android y navegadores de escritorio.
- **Claves por dispositivo**: claves revocables, clave maestra, difusión, grupos y dispositivos específicos.
- **Centro de mensajes**: archivado en servidor, Markdown, filtros por grupo, insignias de no leídos, TTL y actualización por `id`.
- **Eventos para desarrolladores**: origen, gravedad, contexto estructurado, agrupación de repeticiones y silencios ([Eventos](../events.md)).
- **Webhooks y ntfy**: `?template=github|alertmanager|grafana|slack|discord|custom` con `{{marcadores}}` y publicación estilo ntfy.
- **Programación y reavisos**: colas con `scheduledAt` y `retry` en notificaciones críticas hasta su apertura ([Reavisos](../api.md#re-alerts)).
- **Cifrado de extremo a extremo**: descifrado local AES-CBC en el dispositivo.
- **Agentes de IA y `ask_human`**: `POST /mcp`, [skill de notificaciones](../../skills/biubiubiu-notify/SKILL.md), hooks de Claude Code y preguntas interactivas con verificación opcional por passkey ([Agentes](../agents.md), [Preguntas](../api.md#questions)).
- **Cuentas opcionales**: invitaciones, inicio con correo y contraseña, bandejas aisladas y tokens personales (Workers Paid; [Despliegue](../deployment.md#user-accounts-workers-paid)).
- **Entrega fiable**: reintentos, limpieza de suscripciones inactivas, autorreparación y registros de entrega.

## Despliegue en Cloudflare

- [Usa el instalador web](https://biubiubiu.app/deploy/?lang=es) y elige el modo personal (predeterminado, compatible con el plan gratuito) o multiusuario (requiere Workers Paid). Guarda la `MASTER_KEY` generada antes de confirmar.
- [Crea un fork](https://github.com/chada/biubiubiu/fork) para personalizar el código o contribuir al proyecto. Clónalo y sigue la [guía de despliegue](../deployment.md#manually) con Node.js 24.22 o posterior.

[Instalación y recuperación](../web-installer.md) · [Contribuir](../../CONTRIBUTING.md)

## Desarrollo local (Node.js >= 24.22)

```bash
npm install && npm run setup && npm run db:migrate:local && npm run dev
```

Abre `http://localhost:5173`, activa las notificaciones y copia la clave desde Ajustes. Panel en `/admin`.

## Enviar notificaciones

```bash
curl "https://push.example.com/<deviceKey>/Build%20terminado/Todos%20los%20tests%20OK"
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"https://example.com/releases/v2.3.1"}'
```

## Agentes de IA y API de Bark

- Skill: `npx skills add chada/biubiubiu --skill biubiubiu-notify` · MCP: `/mcp` ([Agentes](../agents.md)).
- Compatible con URLs y `/push` de [Bark](https://github.com/Finb/Bark) ([Referencia API](../api.md#bark-compatible-endpoints)).

## Documentación

[Documentación en español](https://biubiubiu.app/es/docs/) · [Inicio rápido](https://biubiubiu.app/es/docs/start/) · [Integraciones](https://biubiubiu.app/es/docs/integrations/) · [Solución de problemas](https://biubiubiu.app/es/docs/troubleshooting/)

Referencias del repositorio en inglés

- [Referencia API](../api.md) · [Despliegue](../deployment.md) · [Agentes de IA](../agents.md) · [Eventos](../events.md) · [Plataformas](../platforms.md) · [Privacidad](../privacy.md) · [Cambios](../../CHANGELOG.md)

## Tecnologías y Licencia

React 19 · React Router 8 · shadcn/ui · Tailwind CSS 4 · Hono · Cloudflare Workers & D1 · Web Push (`@pushforge/builder`) · [MIT](../../LICENSE)

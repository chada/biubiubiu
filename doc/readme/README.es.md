# biubiubiu

[English](../../README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · **Español**

> *biu~ biu~ biu~* — un servicio Web Push ligero y autoalojado que funciona sobre Cloudflare.

**Sitio web:** [biubiubiu.app/es](https://biubiubiu.app/es/)

Envía notificaciones desde cualquier script, tarea cron, flujo de CI/CD o agente de IA con una simple petición HTTP y recíbelas en tu móvil, tableta u ordenador. biubiubiu funciona íntegramente sobre Cloudflare Workers y D1: sin servidores que mantener ni aplicaciones nativas que instalar. Basta con añadir la app web (PWA) a la pantalla de inicio y permitir las notificaciones.

## Características

- **Envío en una sola línea**: `curl https://push.example.com/<deviceKey>/Hola` y listo.
- **Todas las plataformas**: iOS 16.4+ (PWA en la pantalla de inicio), Android y navegadores de escritorio.
- **Claves por dispositivo**: cada dispositivo dispone de su clave revocable independiente; una clave maestra centraliza la administración.
- **Destinos flexibles**: difunde a todos los dispositivos, filtra por grupos o apunta con precisión a dispositivos seleccionados.
- **Centro de mensajes integrado**: cada push se archiva en el servidor con soporte para Markdown, filtros por grupo, insignias de no leídos y caducidad por TTL.
- **Actualización en el sitio**: reutiliza el mismo `id` para actualizar una notificación existente en pantalla (ideal para barras de progreso y cambios de estado).
- **Eventos para desarrolladores**: adjunta origen, gravedad y contexto estructurado, agrupa los eventos repetidos sin perder ninguna ocurrencia y silencia los ruidosos sin que dejen de aparecer en la bandeja (consulta [Eventos para desarrolladores](../events.md), en inglés).
- **Plantillas de webhook**: apunta los webhooks de GitHub, Grafana o Alertmanager directamente a tu servidor con `?template=github`, acepta todo lo que pueda publicar en Slack o Discord, o adapta cualquier JSON con `{{marcadores}}`. Las herramientas con soporte integrado para ntfy también pueden publicar aquí.
- **Reavisos**: añade `retry` a una notificación crítica y se vuelve a enviar cada pocos minutos hasta que alguien la abra (consulta [Reavisos](../api.md#re-alerts)).
- **Envíos programados**: añade mensajes a la cola con `scheduledAt` y deja que el cron, que se ejecuta cada minuto, los entregue.
- **Cifrado de extremo a extremo**: las cargas AES-CBC se descifran en el dispositivo; el servidor solo almacena texto cifrado.
- **Pensado para agentes de IA**: soporte nativo de Model Context Protocol mediante `POST /mcp`, una [skill para agentes](../../skills/biubiubiu-notify/SKILL.md) y hooks de Claude Code, para que los agentes te avisen cuando terminan o te necesitan y puedas permitir, denegar o responder las peticiones de Claude Code desde el móvil (consulta [Agentes de IA](../agents.md)).
- **Preguntar a la persona**: con `ask_human`, el agente envía una pregunta con botones de respuesta (o un cuadro para escribir la respuesta) y recibe tu respuesta de inmediato, sin que tengas que volver a la terminal. Responde desde los botones de la notificación donde estén disponibles, o abre el mensaje en la app (también en iOS). Las respuestas de riesgo pueden exigir una llave de acceso (passkey) y solo cuentan tras Face ID o Touch ID (consulta [Preguntas](../api.md#questions)).
- **Cuentas de usuario opcionales**: comparte un servidor con tu familia o equipo: invitaciones, inicio de sesión con correo y contraseña, dispositivos y bandeja propios de cada persona, y tokens de envío personales (requiere Workers Paid; consulta [Despliegue](../deployment.md#user-accounts-workers-paid)).
- **Entrega fiable y robusta**: reintentos automáticos, limpieza de suscripciones inactivas, autorreparación de suscripciones y registros de entrega detallados por dispositivo.

## Despliegue con un clic

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chada/biubiubiu)

El botón copia este repositorio a tu cuenta de GitHub o GitLab, crea la base de datos D1, aplica las migraciones y despliega el Worker. Solo tienes que indicar `MASTER_KEY`, la contraseña de administración (por ejemplo, `openssl rand -base64 32`); las claves VAPID se generan en el primer uso. Después abre la URL de tu Worker, activa las notificaciones e inicia sesión en `/admin`. Consulta [Despliegue](../deployment.md) (en inglés) para dominios propios y la configuración manual.

## Inicio rápido

Necesitas Node.js 22.22 o posterior.

```bash
npm install
npm run setup                    # escribe .dev.vars con una clave maestra y las claves VAPID
npm run db:migrate:local
npm run dev                      # http://localhost:5173
```

Abre la app, activa las notificaciones y copia la clave de este dispositivo desde
Ajustes (o desde la bandeja vacía). El panel de administración está en `/admin`. ¿Listo para producción? Consulta [Despliegue](../deployment.md) (en inglés).

## Enviar notificaciones

```bash
# GET rápido: /:deviceKey/:body o /:deviceKey/:title/:body
curl "https://push.example.com/<deviceKey>/Build%20terminado/Todos%20los%20tests%20OK"

# JSON, a todos los dispositivos (token de API con permiso send)
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"https://example.com/releases/v2.3.1"}'
```

Sustituye `push.example.com` por tu propio dominio. Todos los endpoints y
parámetros están en la [referencia de la API](../api.md) (en inglés).

## Agentes de IA

Dale a un agente de programación la skill de notificaciones para que te avise cuando
termina, falla o te necesita:

```bash
npx skills add chada/biubiubiu --skill biubiubiu-notify
```

Combínala con el servidor MCP en `/mcp` para usar las herramientas `send_notification`
y `ask_human`, además de otras para programar notificaciones y para listar y buscar
mensajes y dispositivos. [Agentes de IA](../agents.md) (en inglés) explica las
credenciales, la configuración de MCP y los hooks de Claude Code.

## Compatibilidad con la API de Bark

biubiubiu sigue el estilo de API URL y JSON de [Bark](https://github.com/Finb/Bark),
así que los clientes, atajos y scripts de Bark existentes funcionan cambiando la
dirección del servidor y usando una clave de dispositivo de biubiubiu. Consulta
los [endpoints compatibles con Bark](../api.md#bark-compatible-endpoints) (en
inglés) para ver los parámetros admitidos y las limitaciones de Web Push.

## Documentación (en inglés)

- [Referencia de la API](../api.md): autenticación, endpoints, MCP, cifrado
- [Despliegue](../deployment.md): desarrollo local, secretos, D1, dominio propio, actualización
- [Registro de cambios](../../CHANGELOG.md): qué cambió en cada versión ([versiones](https://github.com/chada/biubiubiu/releases))
- [Agentes de IA](../agents.md): configuración de MCP, la skill de notificaciones, hooks de Claude Code
- [Eventos para desarrolladores](../events.md): metadatos, agrupación de repeticiones, silencios y búsqueda por MCP
- [Notas de plataforma](../platforms.md): configuración en iOS y limitaciones de Web Push

## Tecnologías

React 19 · React Router 8 · shadcn/ui · Tailwind CSS 4 · Hono · Cloudflare
Workers · Cloudflare D1 · Web Push con VAPID (`@pushforge/builder`)

## Agradecimientos

biubiubiu está inspirado en [Finb/Bark](https://github.com/Finb/Bark) y nace como
homenaje a él. Gracias a [@Finb](https://github.com/Finb) y a quienes contribuyen
a Bark por una idea tan sencilla y encantadora.

## Licencia

[MIT](../../LICENSE)

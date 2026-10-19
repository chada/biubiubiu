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
- **Plantillas de webhook**: apunta los webhooks de GitHub, Grafana o Alertmanager directamente a tu servidor con `?template=github`, acepta todo lo que pueda publicar en Slack o Discord, o adapta cualquier JSON con `{{marcadores}}`. Las herramientas con soporte integrado para ntfy también pueden publicar aquí.
- **Envíos programados**: añade mensajes a la cola con `scheduledAt` y deja que el cron, que se ejecuta cada minuto, los entregue.
- **Cifrado de extremo a extremo**: las cargas AES-CBC se descifran en el dispositivo; el servidor solo almacena texto cifrado.
- **Soporte nativo para MCP**: los agentes de IA pueden enviar y consultar notificaciones directamente mediante `POST /mcp`.
- **Preguntar a la persona**: con `ask_human`, el agente envía una pregunta con botones de respuesta (o un cuadro para escribir la respuesta) y la recibe en cuanto contestas, así que apruebas desde la pantalla de bloqueo sin volver a la terminal. Las respuestas de riesgo pueden exigir una llave de acceso (passkey) y solo cuentan tras Face ID o Touch ID (consulta [Preguntas](../api.md#questions)).
- **Cuentas de usuario opcionales**: comparte un servidor con tu familia o equipo: invitaciones, inicio de sesión con correo y contraseña, dispositivos y bandeja propios de cada persona, y tokens de envío personales (requiere Workers Paid; consulta [Despliegue](../deployment.md#user-accounts-workers-paid)).
- **Entrega fiable y robusta**: reintentos automáticos, limpieza de suscripciones inactivas, autorreparación de suscripciones y registros de entrega detallados por dispositivo.

## Despliegue con un clic

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chada/biubiubiu)

El botón copia este repositorio a tu cuenta de GitHub o GitLab, crea la base de datos D1, aplica las migraciones y despliega el Worker. Solo tienes que indicar `MASTER_KEY`, la contraseña de administración (por ejemplo, `openssl rand -base64 32`); las claves VAPID se generan en el primer uso. Después abre la URL de tu Worker, activa las notificaciones e inicia sesión en `/admin`. Consulta [Despliegue](../deployment.md) (en inglés) para dominios propios y la configuración manual.

## Inicio rápido

```bash
npm install
cp .dev.vars.example .dev.vars   # añade una clave maestra y las claves VAPID
npm run db:migrate:local
npm run dev                      # http://localhost:5173
```

Abre la app, activa las notificaciones y copia la clave del dispositivo desde la
sección Ajustes. El panel de administración está en `/admin`. ¿Listo para producción? Consulta [Despliegue](../deployment.md) (en inglés).

## Enviar notificaciones

```bash
# GET rápido: /:deviceKey/:body o /:deviceKey/:title/:body
curl "https://push.example.com/<deviceKey>/Build%20terminado/Todos%20los%20tests%20OK"

# JSON, a todos los dispositivos (token de API con permiso send)
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"/activity"}'
```

Sustituye `push.example.com` por tu propio dominio. Todos los endpoints y
parámetros están en la [referencia de la API](../api.md) (en inglés).

## Compatibilidad con la API de Bark

biubiubiu sigue el estilo de API URL y JSON de [Bark](https://github.com/Finb/Bark),
así que los clientes, atajos y scripts de Bark existentes funcionan cambiando la
dirección del servidor y usando una clave de dispositivo de biubiubiu. Consulta
los [endpoints compatibles con Bark](../api.md#bark-compatible-endpoints) (en
inglés) para ver los parámetros admitidos y las limitaciones de Web Push.

## Documentación (en inglés)

- [Referencia de la API](../api.md): autenticación, endpoints, MCP, cifrado
- [Despliegue](../deployment.md): desarrollo local, secretos, D1, dominio propio
- [Notas de plataforma](../platforms.md): configuración en iOS y limitaciones de Web Push

## Tecnologías

React 19 · React Router 7 · shadcn/ui · Tailwind CSS 4 · Hono · Cloudflare
Workers · Cloudflare D1 · Web Push con VAPID (`@pushforge/builder`)

## Agradecimientos

biubiubiu está inspirado en [Finb/Bark](https://github.com/Finb/Bark) y nace como
homenaje a él. Gracias a [@Finb](https://github.com/Finb) y a quienes contribuyen
a Bark por una idea tan sencilla y encantadora.

## Licencia

[MIT](../../LICENSE)

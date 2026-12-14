---
title: Directorio de integraciones
description: Busca por servicio plantillas de webhooks, scripts, herramientas de IA y formatos de publicación compatibles.
---

Empieza por una herramienta que ya uses y elige uno de sus formatos de envío. Cada guía de webhook incluye una solicitud de prueba para tu propio dispositivo.

## Servicios y herramientas

| Servicio | Cómo se conecta |
| --- | --- |
| [GitHub](/es/docs/integrations/github/) | Recibe eventos de push, incidencias, pull requests y versiones publicadas mediante webhooks del repositorio. |
| [GitHub Actions](/es/docs/ci/) | Envía desde un paso condicional de un flujo de trabajo con un enlace a la ejecución. |
| [Grafana](/es/docs/integrations/grafana/) | Recibe alertas de un punto de contacto de tipo webhook y abre el panel. |
| [Prometheus Alertmanager](/es/docs/integrations/alertmanager/) | Actualiza la notificación original cuando se resuelve la alerta. |
| [Mensajes en formato Slack](/es/docs/integrations/slack/) | Interpreta texto, adjuntos y contenido de Block Kit de una herramienta de envío. |
| [Mensajes en formato Discord](/es/docs/integrations/discord/) | Interpreta el contenido de los mensajes y los elementos incrustados de una herramienta de envío. |
| [Webhook personalizado](/es/docs/integrations/custom/) | Asocia campos JSON a una notificación con marcadores de posición. |

Las plantillas de Slack y Discord aceptan mensajes de herramientas que permiten una URL de destino personalizada. El acceso de biubiubiu se limita a los datos que envía la herramienta.

## Agentes de IA

| Herramienta | Cómo se conecta |
| --- | --- |
| [Claude Code](/es/docs/agents/#hooks-de-claude-code) | Usa hooks para recibir avisos al terminar tareas y responder preguntas en tu teléfono. |
| [Clientes MCP](/es/docs/agents/#servidor-mcp) | Envía notificaciones, programa recordatorios o llama a `ask_human` en `/mcp`. |
| [Clientes compatibles con habilidades para agentes](/es/docs/agents/#habilidad-para-agentes) | Instala `biubiubiu-notify` para enviar y actualizar notificaciones. |

## Usa un formato de envío existente

Conserva el formato que ya admite tu herramienta y elige dónde recibir las notificaciones.

| Formato | Cómo enviar a tu instancia de biubiubiu |
| --- | --- |
| [Solicitudes de Bark](/es/docs/api/#endpoints-compatibles-con-bark) | Usa la URL de la instancia y la clave del dispositivo en la ruta de la URL o con `POST /push`. Web Push ignora los sonidos personalizados, el volumen y las alertas de llamada. |
| [Publicación con el formato de ntfy](/es/docs/api/#publicación-al-estilo-de-ntfy) | Configura la URL de la instancia como servidor y la clave del dispositivo como tema. La compatibilidad abarca la publicación. Los dispositivos reciben las notificaciones mediante Web Push. |

Estas herramientas pueden usar la misma interfaz de publicación de ntfy si su versión permite configurar el servidor y el tema.

- **Monitorización y avisos de cambios** · Uptime Kuma, changedetection.io
- **Automatización del hogar y de contenedores** · Home Assistant, Watchtower
- **Gestión multimedia** · Sonarr y otras aplicaciones `*arr`
- **Reenvío de notificaciones** · Apprise

La clave de un dispositivo permite enviar a ese dispositivo. Evita que las URL y los temas que contienen claves aparezcan en registros públicos.

## Scripts, cron e integración continua

Crea un token de API con el permiso `send` en **Tokens de API** en `/admin`. Guárdalo en tu gestor de secretos o en el almacén de secretos de tu sistema de integración continua, pásalo en `BIUBIUBIU_TOKEN` y sustituye el dominio del ejemplo por el de tu instancia.

```bash
curl --fail-with-body https://push.example.com/api/send \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"Production deploy finished","group":"deploys","toGroup":"on-call"}'
```

Crea el grupo de dispositivos `on-call` y añade destinatarios antes de ejecutar este ejemplo. El valor de `group` clasifica el mensaje en la bandeja. Consulta [Eventos de desarrollador](/es/docs/events/) para ver los metadatos de eventos, la agrupación de repeticiones y las reglas de silencio.

También puedes [hacer una pregunta desde un script](/es/docs/questions/) y esperar una respuesta.

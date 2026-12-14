---
title: Mensajes en formato Slack
description: Acepta texto, adjuntos y contenido compatible de Block Kit que otras herramientas envían en formato Slack.
---

Usa la siguiente URL en una herramienta que genere mensajes en formato Slack y admita un destino personalizado. La herramienta publica directamente en biubiubiu. El endpoint solo procesa los datos que recibe, sin leer espacios de trabajo ni sincronizar canales.

```text
https://push.example.com/<deviceKey>?template=slack
```

Sustituye el dominio por el de tu instancia y `<deviceKey>` por la [clave del dispositivo receptor](/es/docs/devices/). Mantén la URL completa en privado, ya que permite enviar a ese dispositivo.

## Prueba la notificación

Guarda la clave del dispositivo en la variable de entorno `DEVICE_KEY` y sustituye el dominio antes de ejecutar el siguiente comando.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=slack" \
  -H 'Content-Type: application/json' \
  -d '{"attachments":[{"title":"Build failed","text":"Check the test log","color":"danger"}]}'
```

Deberías recibir **Build failed** con el texto **Check the test log** en la categoría `slack`. El color `danger` establece el nivel `timeSensitive`.

La plantilla extrae encabezados, secciones y contexto de los bloques y convierte el formato mrkdwn habitual. Los botones interactivos quedan fuera de las acciones de la notificación. Si la herramienta solo admite un destino fijo de Slack, busca una opción de webhook genérico.

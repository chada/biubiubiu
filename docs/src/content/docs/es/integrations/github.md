---
title: GitHub
description: Recibe commits, incidencias, pull requests, versiones publicadas y eventos de flujos de trabajo.
---

Usa la siguiente URL para un webhook de repositorio. Elige JSON y los eventos que quieras recibir. Si usas un proxy, asegúrate de que reenvíe la cabecera `X-GitHub-Event`.

```text
https://push.example.com/<deviceKey>?template=github
```

Sustituye el dominio por el de tu instancia y `<deviceKey>` por la [clave del dispositivo receptor](/es/docs/devices/). Mantén la URL completa en privado, ya que permite enviar a ese dispositivo.

## Prueba la notificación

Guarda la clave del dispositivo en la variable de entorno `DEVICE_KEY` y sustituye el dominio antes de ejecutar el siguiente comando.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=github" \
  -H 'X-GitHub-Event: ping' \
  -H 'Content-Type: application/json' \
  -d '{"repository":{"full_name":"demo/app"},"zen":"Ready."}'
```

Deberías recibir **demo/app** con el texto `Webhook connected. Ready.` en la categoría `github`.

Los eventos de push incluyen hasta cinco resúmenes de commits. Las actualizaciones de una misma pull request, incidencia, versión o ejecución reutilizan el ID de la notificación. Para enviar avisos de fallos de una tarea concreta, usa un [paso condicional en GitHub Actions](/es/docs/ci/) y evita informar dos veces del mismo evento.

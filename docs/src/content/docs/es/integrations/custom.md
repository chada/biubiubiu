---
title: Webhook personalizado
description: Asocia los campos de un objeto JSON al título y al contenido de una notificación.
---

Usa `template=custom` si la herramienta puede enviar un objeto JSON con POST a una URL personalizada. El ejemplo asocia `{{job.name}}` al título y `{{job.status}}` al contenido, con las llaves codificadas para la URL.

```text
https://push.example.com/<deviceKey>?template=custom&title=%7B%7Bjob.name%7D%7D&body=%7B%7Bjob.status%7D%7D
```

Sustituye el dominio por el de tu instancia y `<deviceKey>` por la [clave del dispositivo receptor](/es/docs/devices/). Mantén la URL completa en privado, ya que permite enviar a ese dispositivo.

## Prueba la notificación

Guarda la clave del dispositivo en la variable de entorno `DEVICE_KEY` y sustituye el dominio antes de ejecutar el siguiente comando.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=custom&title=%7B%7Bjob.name%7D%7D&body=%7B%7Bjob.status%7D%7D" \
  -H 'Content-Type: application/json' \
  -d '{"job":{"name":"backup","status":"failed"}}'
```

Deberías recibir **backup** con el texto **failed** en la categoría predeterminada `webhook`.

Las rutas separadas por puntos permiten seleccionar campos anidados y elementos de matrices, como `{{alerts.0.labels.job}}`. Los valores ausentes se convierten en cadenas vacías. Si omites `body`, se muestra el objeto JSON completo. Comprueba si contiene datos confidenciales antes de enviarlo.

---
title: Prometheus Alertmanager
description: Recibe alertas agrupadas y actualiza la notificación original cuando se resuelvan.
---

Usa la siguiente URL como URL de webhook de un receptor de Alertmanager y dirige a ese receptor las alertas que quieras recibir. Si quieres recibir avisos de recuperación, activa en el receptor las notificaciones de alertas resueltas.

```text
https://push.example.com/<deviceKey>?template=alertmanager
```

Sustituye el dominio por el de tu instancia y `<deviceKey>` por la [clave del dispositivo receptor](/es/docs/devices/). Mantén la URL completa en privado, ya que permite enviar a ese dispositivo.

## Prueba la notificación

Guarda la clave del dispositivo en la variable de entorno `DEVICE_KEY` y sustituye el dominio antes de ejecutar el siguiente comando.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=alertmanager" \
  -H 'Content-Type: application/json' \
  -d '{"status":"firing","groupKey":"api-demo","groupLabels":{"alertname":"HighLatency"},"alerts":[{"status":"firing","annotations":{"summary":"API p99 above 2s"}}]}'
```

Deberías recibir **[FIRING:1] HighLatency** con el texto **API p99 above 2s**. Cambia los dos valores `firing` a `resolved` y vuelve a enviar para recibir **[RESOLVED:1] HighLatency**.

Un valor estable de `groupKey` genera un ID de notificación estable. El aviso de recuperación necesita ese ID para reemplazar la notificación original. En la categoría `alerts`, cada notificación incluye hasta cinco resúmenes y un recuento de las alertas adicionales.

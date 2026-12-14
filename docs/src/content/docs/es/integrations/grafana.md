---
title: Grafana
description: Recibe resúmenes de alertas y abre el panel de Grafana desde una notificación.
---

Usa la siguiente URL en un punto de contacto de Grafana de tipo webhook con el JSON de alerta predeterminado. Dirige las notificaciones pertinentes a ese punto de contacto.

```text
https://push.example.com/<deviceKey>?template=grafana
```

Sustituye el dominio por el de tu instancia y `<deviceKey>` por la [clave del dispositivo receptor](/es/docs/devices/). Mantén la URL completa en privado, ya que permite enviar a ese dispositivo.

## Prueba la notificación

Guarda la clave del dispositivo en la variable de entorno `DEVICE_KEY` y sustituye el dominio antes de ejecutar el siguiente comando.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=grafana" \
  -H 'Content-Type: application/json' \
  -d '{"title":"Disk full","status":"firing","groupKey":"disk-demo","alerts":[{"annotations":{"summary":"Disk usage 95%"},"panelURL":"https://example.com/panel"}]}'
```

Deberías recibir **Disk full** con el texto **Disk usage 95%** en la categoría `alerts`. La URL del panel es de ejemplo.

El enlace se toma de la primera alerta, por orden de preferencia, de `panelURL`, `dashboardURL` o `generatorURL`. Si no hay ninguno, se usa `externalURL` del nivel superior. Mantén el mismo `groupKey` al resolver la alerta para actualizar la notificación existente.

---
title: Mensajes en formato Discord
description: Convierte en notificaciones los mensajes y elementos incrustados que otras herramientas envían en formato Discord.
---

Elige el formato Discord en una herramienta de envío que admita URL de webhook personalizadas. La herramienta publica los mensajes directamente en tu instancia. El endpoint recibe el contenido que le envía la herramienta, sin conectarse a servidores ni suscribirse a canales de Discord.

```text
https://push.example.com/<deviceKey>?template=discord
```

Sustituye el dominio por el de tu instancia y `<deviceKey>` por la [clave del dispositivo receptor](/es/docs/devices/). Mantén la URL completa en privado, ya que permite enviar a ese dispositivo.

## Prueba la notificación

Guarda la clave del dispositivo en la variable de entorno `DEVICE_KEY` y sustituye el dominio antes de ejecutar el siguiente comando.

```bash
curl -fsS "https://push.example.com/${DEVICE_KEY:?}?template=discord" \
  -H 'Content-Type: application/json' \
  -d '{"content":"All tests passed","embeds":[{"title":"Build 42","fields":[{"name":"Branch","value":"main"}]}]}'
```

Deberías recibir **Build 42** con el texto **All tests passed** y la rama **main** en la categoría `discord`.

Envía JSON o el campo `payload_json` en un formulario multipart. La plantilla extrae títulos, enlaces, imágenes y campos de los elementos incrustados. Si envías texto simple, puedes indicar `username` como título alternativo.

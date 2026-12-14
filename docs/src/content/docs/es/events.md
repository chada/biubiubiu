---
title: Eventos de desarrollador
description: Agrupa eventos repetidos, registra su severidad y silencia alertas recurrentes.
---

Los eventos son mensajes normales de biubiubiu que pueden incluir contexto estructurado (`0016_event_metadata.sql`).

## Envía un evento

```bash
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <SEND_TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Build failed","body":"Checkout test failed","source":"github-actions","severity":"error","fingerprint":"checkout-test","group":"my-app","data":{"run":42,"branch":"main"}}'
```

| Campo | Significado | Límite |
| --- | --- | --- |
| `source` | Etiqueta de la app o del remitente. No establece un límite de confianza. | ≤100 puntos de código, sin espacios en los extremos |
| `severity` | `info`, `success`, `warning`, `error`, `critical` | Coincidencia exacta en minúsculas. Es independiente del campo `level` de la notificación. |
| `fingerprint` | Clave para agrupar repeticiones | ≤200 puntos de código, sin espacios en los extremos |
| `data` | Objeto JSON estructurado. Solo se archiva y se devuelve como cadena JSON. | ≤16 KiB en UTF-8, ≤64 niveles de anidamiento |

## Agrupación de repeticiones y reemplazo

- Si coinciden `fingerprint`, el espacio de nombres del propietario y `source`, se conserva cada aparición y pueden agruparse en una sola fila de resumen (`aggregation: {count, first_seen, last_seen}`). Las preguntas y los mensajes cifrados quedan fuera de la agrupación.
- El mismo `id` reemplaza la notificación anterior y su fila en el archivo.

## Consulta eventos

`GET /api/messages` (permiso `read`) y `GET /api/me/messages` (secreto del dispositivo y, en modo multiusuario, sesión del propietario en la app) aceptan estos parámetros:

- `source`, `severity` y `fingerprint` (coincidencia exacta), `silenced=true|false`, `grouped=true|false` y `occurrencesOf=<messageId>`.
- `group`, `q` (subcadena sin distinguir mayúsculas en título, subtítulo, contenido, origen, identificador o datos. `%` y `_` son literales. FTS5 acelera mediante trigramas las búsquedas de al menos 3 caracteres), `since` (en milisegundos, inclusivo), `until` (en milisegundos, exclusivo), `limit`, `cursor` y `before`.
- `open=1` en `/api/me/messages` (preguntas sin responder que aún no han caducado, incluidas las de solo texto).

En MCP, usa las herramientas `search_messages`, `get_message`, `get_message_group` y `list_messages` con el permiso `read`.

## Silencia eventos recurrentes

Los administradores gestionan las reglas para toda la instancia en **Panel → Ajustes** o en `/api/silences` (`GET`, `POST` → `201`, `DELETE /:id`, hasta 100 reglas).

```json
{"field":"fingerprint","value":"checkout-test","source":"github-actions"}
```

`field` admite `source`, `fingerprint` o `severity`. La coincidencia es exacta y distingue mayúsculas tras quitar espacios de los extremos. También puedes filtrar por `source`. Cuando hay coincidencia, se omite la entrega push (incluidos los envíos programados y las alertas repetidas futuras), se fuerza el archivado y se registra `skipped` con `silence:<ruleId>`. El evento sigue visible en la bandeja de los destinatarios. Las preguntas y los mensajes cifrados quedan exentos de las reglas de silencio. Las categorías silenciadas en el dispositivo siguen aplicándose.

## Privacidad y límites

Las claves de `data` que coincidan con `password`, `password_confirmation`, `secret`, `token`, `access_token`, `refresh_token`, `api_key`, `authorization`, `cookie`, `set-cookie` o `private_key` se reemplazan de forma recursiva por `[REDACTED]`. En la comparación, las mayúsculas y minúsculas se tratan por igual y `-` equivale a `_`. Los campos de texto libre se conservan tal cual. Si se establece `ciphertext`, se descartan los metadatos del evento en texto claro.

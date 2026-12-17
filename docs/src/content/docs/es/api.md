---
title: Referencia de la API
description: Credenciales, permisos, parámetros de solicitud y respuestas de la API HTTP de biubiubiu.
---

Prueba a [hacer una pregunta por HTTP](/es/docs/questions/) o a [convertir un webhook en una notificación](/es/docs/ci/#asocia-un-json-personalizado-a-una-notificación).

Los ejemplos usan `https://push.example.com`. Sustitúyelo por tu dominio.

## Autenticación

| Credencial | Origen | Uso |
| --- | --- | --- |
| **Token de API** | Panel de administración (**Tokens de API**) o `POST /api/admin/tokens` | Scripts, CI y clientes MCP, con permisos limitados |
| **Clave maestra** | Secreto `MASTER_KEY` del Worker | Inicio de sesión administrativo inicial y creación de tokens, con permisos completos de `admin` |
| **Sesión de administración** | Cookie `bb_admin` (`POST /api/admin/session`) | Solo para el panel de administración en el navegador |
| **Clave de dispositivo** | Se emite al suscribirse | Solo permite enviar a ese dispositivo (ruta de la URL o `device_key` en `/push`) |
| **Secreto de dispositivo** | Se emite una sola vez al suscribirse y se guarda como hash | Volver a vincular el endpoint (`POST /api/subscribe`) y acceder a la bandeja del dispositivo (`/api/me/*`, `Authorization: Device <secret>`) |
| **Sesión de cuenta** | Modo multiusuario, cookie `bb.session_token` | Aplicación (90 días) o panel (12 horas). Consulta [Cuentas de usuario](#cuentas-de-usuario). |
| **Token personal** | Modo multiusuario, Ajustes → Cuenta → Tokens de envío | Solo el permiso `send`, limitado a los dispositivos de ese usuario |

Envía los tokens de API o `MASTER_KEY` como `Authorization: Bearer <token>` o `X-API-Key: <token>`. La clave de un dispositivo no permite volver a registrarlo ni reclamar su control.

### Tokens de API y permisos

El formato es `bb_` seguido de 43 caracteres Base64url. Solo se guarda el hash SHA-256, por lo que el token en claro se muestra una sola vez, al crearlo. `last_used_at` se actualiza como máximo una vez por minuto.

| Permiso | Acceso |
| --- | --- |
| `send` | `POST /api/send`, `POST /api/schedule`, `GET /api/questions/:id`, `POST /push` de Bark (`device_keys`) y las herramientas MCP `send_notification`, `schedule_notification`, `ask_human` y `get_answer` |
| `read` | `GET` de mensajes, dispositivos, registros, envíos programados y estadísticas. En MCP, `list_devices`, `list_messages`, `list_scheduled`, `search_messages`, `get_message` y `get_message_group`. |
| `admin` | Todo lo anterior, más cambios en dispositivos, grupos, mensajes, reglas de silencio y envíos programados, aprobación inmediata de dispositivos y gestión de tokens |

Las credenciales ausentes o no válidas devuelven `401`. Si falta el permiso requerido, se devuelve `403`.

```bash
curl -X POST https://push.example.com/api/admin/tokens \
  -H "Authorization: Bearer <MASTER_KEY>" -H "Content-Type: application/json" \
  -d '{"name":"ci","scopes":["send"]}'
```

| Endpoint (`admin`) | Descripción |
| --- | --- |
| `GET /api/admin/tokens` | Enumera los tokens (`id`, `name`, `scopes`, `createdAt`, `lastUsedAt`, `revokedAt`). |
| `POST /api/admin/tokens` | Acepta `{"name", "scopes": ["send"\|"read"\|"admin"]}` y devuelve `token` en claro una sola vez. |
| `DELETE /api/admin/tokens/:id` | Revoca el token de inmediato. |

### Sesión de administración

Intercambia `MASTER_KEY` por una cookie HMAC sin estado de 12 horas, `bb_admin`, con `HttpOnly; Secure; SameSite=Strict`. Al cambiar `MASTER_KEY` se invalidan todas las sesiones. La cookie otorga `admin` en `/api/*`, excepto en `/api/me/*`, Bark y MCP. Las solicitudes con cookie de métodos no seguros requieren un `Origin` coincidente o `Sec-Fetch-Site: same-origin` (en caso contrario, `403`). Este requisito no se aplica a Bearer.

| Endpoint | Descripción |
| --- | --- |
| `POST /api/admin/session` | Acepta `{"masterKey"}` y establece `bb_admin`. |
| `GET /api/admin/session` | Devuelve `{"authenticated": true \| false}`. |
| `DELETE /api/admin/session` | Cierra la sesión. |

## Límites de solicitudes

Los [límites de Workers](/es/docs/deployment/#límites-de-solicitudes) aplican consistencia eventual en cada ubicación de la red perimetral.

- **Envíos (`429`)**. 60 solicitudes por minuto (`RATE_LIMIT_PER_MINUTE`) por hash de credencial (`/api/send`, `/api/schedule`, `device_keys` de `/push`, herramientas MCP de envío y [alertas repetidas](#alertas-repetidas)) o por clave de dispositivo (rutas de dispositivos de Bark).
- **Autenticaciones fallidas (`429`)**. 10 solicitudes por minuto por IP del cliente (`CF-Connecting-IP`), contando claves maestras, tokens, cookies y secretos de dispositivo incorrectos, claves de dispositivo Bark desconocidas y credenciales no válidas en `/api/subscribe`.

## CORS

Solo `POST /api/send`, `POST /api/schedule`, `GET /api/vapid-key`, `GET /api/version` y `GET /api/questions/*` envían cabeceras CORS (`*` sin credenciales o la lista de orígenes permitidos en `CORS_ORIGINS`). Las rutas de administración, dispositivos, sesiones, tokens y Bark se sirven sin esas cabeceras.

## Endpoints compatibles con Bark

Los clientes de [Bark](https://github.com/Finb/Bark) pueden usar tu dominio y tu clave de dispositivo.

```bash
curl "https://push.example.com/<deviceKey>/Title/Body?group=vip&url=https://example.com"
curl -X POST "https://push.example.com/<deviceKey>" -H "Content-Type: application/json" -d '{"title":"Title","body":"Body"}'
curl -X POST "https://push.example.com/push" -H "Content-Type: application/json" -d '{"device_key":"<deviceKey>","title":"Title","body":"Body"}'
```

- Rutas disponibles: `/:key/:body`, `/:key/:title/:body`, `/:key/:title/:subtitle/:body` y `POST /push` (`device_key` o `device_keys` con un token Bearer con permiso de envío).
- Parámetros: `title`, `subtitle`, `body`, `markdown`, `url`, `group`, `icon`, `image`, `badge`, `level` (`active`, `timeSensitive`, `passive`, `critical`), `copy`, `action`, `sound`\*, `call`\*, `volume`\*, `ciphertext`, `iv`, `isArchive` (`1`, `true`, `0` o `false`; por defecto se archiva), `ttl`, `id`, `delete`, `retry`, `expire` ([alertas repetidas](#alertas-repetidas)), `device_key` y `device_keys`.
- Respuesta: `{"code":200,"message":"success","timestamp":…,"data":{…}}`. Si título, subtítulo y cuerpo están vacíos, se usa `Empty Message`.
- \*Por una limitación de Web Push, se aceptan y se ignoran `sound`, `call` y `volume`. Consulta [Notas por plataforma](/es/docs/platforms/).

## Plantillas de webhooks

Añade `?template=<name>` a `POST /:deviceKey` (clave del dispositivo en la URL) o a `POST /api/send` (token con permiso `send` y parámetro de consulta `toGroup`, `userId` o `deviceKeys=a,b`).

| Plantilla | Entrada | Comportamiento |
| --- | --- | --- |
| `github` | `X-GitHub-Event` (`push`, `create`, `delete`, `pull_request`, `issues`, `issue_comment`, `release`, `workflow_run`, `workflow_job`, `star`, `ping` y un resumen para otros eventos) | JSON o campo de formulario `payload`. Reutiliza `id` por PR, incidencia, versión, ejecución o tarea. Los fallos usan `timeSensitive`. Las etiquetas, ediciones y tareas en curso o correctas usan `passive`. Grupo `github`. |
| `alertmanager` | Webhook de Alertmanager | `[FIRING:N] alertname` y resúmenes de las alertas. Una alerta activa usa `timeSensitive`. Al resolverse, reemplaza la alerta activa mediante `id`. Grupo `alerts`. |
| `grafana` | Webhook de Grafana | Igual que `alertmanager`, con el título de Grafana y el enlace al panel o al dashboard. |
| `slack` | `text`, `attachments` y `blocks` de Block Kit | Usa como título el primer encabezado o título de adjunto. Convierte mrkdwn en Markdown. El rojo o `danger` da `timeSensitive`. Grupo `slack`. |
| `discord` | `content` y `embeds` (JSON o `payload_json` en multipart) | Usa el título del primer elemento incrustado como título. El rojo da `timeSensitive`. Grupo `discord`. |
| `custom` | Cualquier objeto JSON | Usa marcadores de la consulta. En su defecto, muestra el JSON formateado como cuerpo. Grupo `webhook`. |

Los parámetros de mensaje de la consulta (`title`, `body`, `group`, `level`, `url`, `id`, etc.) prevalecen sobre la salida de la plantilla y expanden marcadores `{{dot.path}}`, por ejemplo `?template=custom&title={{name}}&body={{text}}`. Los campos del cuerpo del webhook nunca establecen directamente los parámetros del mensaje.

## Publicación al estilo de ntfy

Configura las integraciones de [ntfy](https://ntfy.sh) (`*arr`, Watchtower, Uptime Kuma, Home Assistant, Apprise) con tu URL y usa la clave del dispositivo como tema. Solo se admite la publicación.

```bash
curl -H "Title: Backup" -H "Priority: high" -H "Tags: warning" -d "nightly backup failed" "https://push.example.com/<deviceKey>"
curl -X POST https://push.example.com/ -H "Content-Type: application/json" -d '{"topic":"<deviceKey>","title":"Backup","message":"failed","priority":4,"tags":["warning"]}'
```

El cuerpo o `Message` se convierte en `body` (si está vacío, `"triggered"`). `Title` o `X-Title` se decodifican según RFC 2047 y pasan a `title`. `Priority` 1–2 (`min` a `low`) corresponde a `passive`, 3 a `active`, 4 a `timeSensitive` y 5 (`urgent`) a `critical`. Los emojis de `Tags` se añaden antes del título. `Click` o la acción `view` se asignan a `url`, `Icon` a `icon` y `Attach` a `image`. `Markdown: yes` y `text/markdown` activan Markdown. También se aplican los parámetros de consulta de Bark `group`, `level`, `id`, `ttl`, `retry` y `expire`.

## API JSON

Consulta los permisos requeridos en la tabla. El ejemplo omite el destinatario y envía a todos los dispositivos habilitados al usar un token de instancia. Para probar un solo dispositivo, añade `"deviceKeys":["<deviceKey>"]` al JSON.

```bash
curl -X POST https://push.example.com/api/send \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"Deploy","body":"v2.3.1 is live","url":"https://example.com/releases/v2.3.1"}'
```

| Endpoint | Permiso | Descripción |
| --- | --- | --- |
| `POST /api/send` · `POST /api/schedule` | `send` | Envía de inmediato o pone el envío en cola. Consulta [Destinatarios y programación](#destinatarios-y-programación). Requiere `title`, `subtitle`, `body`, `markdown` o `ciphertext` (o `delete:true, id`). También acepta [metadatos de eventos](/es/docs/events/). |
| `GET /api/questions/:id` (`?wait=0..60`) | `send` | Consulta el estado de la pregunta, con espera opcional (`choices`, `answer`, `answeredAt`, `answeredBy`, `deadlineAt`, `expired`, `verified`). Solo puede leerlo quien hizo la pregunta o un token `admin`. En otro caso, devuelve `404`. |
| `GET /api/scheduled` (`?status=&limit=&cursor=`) · `DELETE /api/scheduled/:id` | `read` · `admin` | Enumera los envíos programados, los más recientes primero, o cancela un envío `pending`. |
| `GET /api/devices` | `read` | Enumera dispositivos (`groups`, `group`, `approval: active\|pending\|disabled` y los campos antiguos `pending` y `disabled`). |
| `PATCH /api/devices/:id` · `DELETE /api/devices/:id` · `POST /api/devices/:id/rotate-key` | `admin` | Actualiza `name`, `groups`, `mutedGroups`, `disabled` u `ownerId`, elimina el dispositivo o cambia su `deviceKey`. |
| `POST /api/devices/bulk` | `admin` | Acción en lote (`approve`, `disable`, `delete`, `addToGroup` con `group`, `setOwner` con `ownerId`) sobre hasta 500 `ids`. Devuelve `{changed, missing}`. |
| `GET/POST /api/groups` · `PATCH/DELETE /api/groups/:id` | `admin` | Gestiona grupos de dispositivos (`{id, name, isDefault, deviceCount, createdAt}`). |
| `GET /api/messages` · `GET /api/messages/:id` | `read` | Enumera o consulta mensajes archivados (`?group=&q=&since=&until=&limit=&cursor=` y [filtros de eventos](/es/docs/events/)). |
| `POST /api/messages/:id/read` · `POST /api/messages/read-all` · `DELETE /api/messages/:id` | `admin` | Marca como leído o elimina. |
| `GET/POST /api/silences` · `DELETE /api/silences/:id` | `admin` | Gestiona reglas de silencio de eventos para toda la instancia. |
| `GET /api/logs` (`?status=&device=&since=&until=&limit=&cursor=`) | `read` | Registros de entrega (máximo 500 en `limit`, 100 por defecto). |
| `GET /api/admin/stats` | `read` | Recuentos de dispositivos, estadísticas de entrega de 24 h y totales de `questionClosures`. |
| `GET /api/vapid-key` · `POST /api/subscribe` · `GET /api/version` | Público | Clave VAPID, registro de dispositivos y `{version, commit}`. |

### Destinatarios y programación

- Se usa el primer criterio aplicable, en este orden: una lista `deviceKeys` no vacía, el nombre de grupo de dispositivos `toGroup`, y por último `userId` (etiqueta de registro del dispositivo, independiente de `ownerId` de cuenta). Los criterios no se combinan. `group` solo clasifica el mensaje.
- Las notificaciones normales sin destino se difunden a todos los dispositivos autorizados. Se rechazan los destinos vacíos. Para preguntas usa un token personal o una clave de dispositivo. Los grupos y las listas de varias claves requieren `allowMultiple: true` (`allow_multiple: true` en MCP). Cuenta la primera respuesta válida.
- Para `scheduledAt`, usa una marca de tiempo ISO 8601 con zona horaria, segundos Unix o milisegundos Unix. `/api/send` solo pone en cola las horas que estén a más de un segundo en el futuro. Los valores no válidos pueden causar un envío inmediato. Usa `/api/schedule` si necesitas exigir una hora programada. Las horas pasadas se procesan en la siguiente comprobación de Cron.
- Las respuestas de envío inmediato cuentan los dispositivos coincidentes en `total`, las aceptaciones del servicio push en `sent`, los fallos en `failed` y las omisiones en `skipped`. Las solicitudes en cola devuelven `scheduled: true` y el `id` de la tarea para poder cancelarla mientras esté pendiente.

### API del dispositivo

Usa `Authorization: Device <deviceSecret>`. Solo se admite esa credencial. Las solicitudes autenticadas de dispositivo actualizan `lastSeenAt` como máximo una vez por hora. Los dispositivos inactivos se eliminan tras `DEVICE_INACTIVE_DAYS` días (por defecto, 30; `0` desactiva la limpieza).

| Endpoint | Descripción |
| --- | --- |
| `GET /api/me` · `PATCH /api/me` | Metadatos del propio dispositivo. `PATCH` solo acepta `name` y `mutedGroups`. |
| `PUT /api/me/subscription` | Repara la suscripción con `{ previousHash, endpoint, keys: { p256dh, auth } }`. Usa `subscriptionHash` del nivel superior de `GET /api/me` (SHA-256 hexadecimal sobre `JSON.stringify([endpoint, p256dh, auth])` en UTF-8). En recuperación automática, añade `recovery: true` para exigir que el dispositivo esté aprobado y activo. Devuelve 204 si se completa, o 409 si la referencia está desactualizada, el endpoint entra en conflicto o el dispositivo que se intenta recuperar está inactivo. Comprueba el estado actual antes de reintentar. |
| `POST /api/me/seen` | Registra actividad (`204`). El service worker lo llama como máximo una vez por hora. |
| `GET /api/me/messages` (`?group=&limit=&cursor=&open=&facets=`) · `GET /api/me/summary` | Bandeja visible en el dispositivo (`open=1` para preguntas sin responder y `facets=0` para omitir `groups` y `unread`) o solo su resumen. |
| `GET /api/me/messages/:id` · `POST .../read` · `POST .../unread` · `POST /api/me/messages/read-all` · `DELETE /api/me/messages/:id` | Consulta los detalles, cambia el estado de lectura para ese dispositivo u oculta localmente el mensaje. |
| `POST /api/me/messages/:id/answer` · `POST .../answer/challenge` | Responde una pregunta (`{choice}` o `{text}` y una `assertion` opcional de WebAuthn). Se acepta la primera respuesta (`409` si está duplicada y `410` si la pregunta caducó). |

Los dispositivos pendientes o deshabilitados reciben una bandeja vacía. Usa `approval` (`active`, `pending` o `disabled`) para distinguir los estados.

En modo multiusuario, `/api/me/summary`, `/api/me/messages` y sus subrutas también requieren una sesión en la aplicación del propietario del dispositivo. Inicia sesión ante un `401 sign_in_required` y comprueba quién es el propietario ante un `403 claim_required`. El secreto del dispositivo basta para `GET /api/me`.

### Preguntas

Incluye `choices` (de 2 a 4 etiquetas, en una lista o separadas por comas), `"allowText": true` para aceptar texto de hasta 1000 caracteres, o ambos, en cualquier envío. `answerWithin` admite de 60 a 604800 segundos y tiene un valor predeterminado de 24 horas. Al responder o caducar la pregunta, se fija `closed_at` en D1 y se ponen en cola tareas duraderas `question_closures` para los demás destinatarios que cumplan los requisitos. Se les envía una notificación pasiva `question-closed` con etiqueta `q-<messageId>` y una vista previa de 120 caracteres, sin añadir entradas a la bandeja, al recuento de no leídos ni al registro de envíos. Para recibirla, se requiere una fila `sent` visible en la bandeja y un comprobante `sent` o `realert` para la suscripción vigente bajo la misma identidad.

#### Respuestas de alto riesgo con llaves de acceso

Configura `requirePasskey` como `true` o como lista de opciones protegidas. Para enviar una respuesta protegida se requiere `POST /api/me/messages/:id/answer/challenge`, una aserción WebAuthn y `POST /api/me/messages/:id/answer`. Si falta la verificación, devuelve `403 passkey_required`. Si ningún propietario de un dispositivo destinatario tiene una llave de acceso, devuelve `409 passkey_not_enrolled`. `GET /api/questions/:id` indica `verified: true`.

El panel enumera llaves de acceso con `GET /api/admin/passkeys` y las elimina con `DELETE /api/admin/passkeys/:id`. Para registrar una llave, llama a `POST /api/admin/passkeys/register/options` y después a `POST /api/admin/passkeys/register`. El registro no admite tokens de API. En modo multiusuario, inicia sesión con una cuenta de administrador.

### Diagnóstico del cierre de preguntas

`GET /api/admin/stats` incluye `questionClosures` con recuentos de filas conservadas por estado en `states` (`pending`, `leased`, `retry`, `delivered`, `permanent_failed`, `canceled`) y por motivo en `reasons` (`accepted`, `transport`, `provider_5xx`, `rate_limited`, `provider_4xx`, `subscription_gone`, `configuration`, `ineligible`, `no_recipients`, `attempts_exhausted`, `age_exhausted`, `retry_after_expiry`). También incluye `due`, `oldestDueAgeSeconds`, `maxAttempts: 8`, `maxAgeSeconds: 86400`, `leaseSeconds: 120` y `retentionSeconds: 604800`. Consulta [Despliegue](/es/docs/deployment/#recuperación-del-cierre-de-preguntas).

### Alertas repetidas

Con `level: "critical"`, `retry` (≥60 s) y `expire` (3600 s por defecto, 10800 s como máximo y acotado por `ttl`), el Cron que se ejecuta cada minuto vuelve a enviar el push con el mismo `id` de notificación. Se registra como `realert`, o como `sent` para los dispositivos que no recibieron el envío inicial. La repetición se detiene al abrir, tocar, responder, marcar como leído, ocultar, eliminar o reemplazar el mensaje, o al vencer el plazo de la pregunta. Cuenta para el [límite de envíos](#límites-de-solicitudes) del remitente. Los grupos silenciados siguen silenciados. El mensaje siempre se archiva.

### Comportamiento de la entrega

- **Límite de la carga útil**. Web Push admite unos 4 KB, por lo que el JSON se limita a 3000 bytes. Se elimina `copy` y se acortan `body`, `subtitle` y `title`, en ese orden, respetando los puntos de código Unicode. El texto completo se conserva en el archivo. Las cargas cifradas demasiado grandes devuelven `413` antes de archivar o programar el envío.
- **Reintentos y limpieza**. Hay un reintento ante un 5xx o un fallo de red, y también ante un 429 con `Retry-After ≤ 2s`. Un 404 o 410 elimina el dispositivo. Un 403 registra `VAPID rejected`. Estados de envíos programados: `pending`, `sending` (tras más de 10 min sin completar pasa a `failed`), `sent`, `failed` y `canceled`.
- **Conservación**. El Cron de limpieza por hora elimina los envíos programados finalizados y los registros huérfanos o ajenos a la bandeja que superen `RETENTION_DAYS` (por defecto 30 días; `0` conserva todo).

### Grupos de dispositivos

Los dispositivos nuevos se añaden a `default` (ID 1). Se ignoran `group` y `tags` que envíe el cliente a `/api/subscribe`. `toGroup` selecciona el grupo por nombre. `GET/POST /api/groups` y `PATCH/DELETE /api/groups/:id` administran los grupos. Se puede cambiar el nombre de `default` y se conserva siempre el grupo. `PATCH /api/devices/:id` cambia `groups: [...]` o el campo antiguo `group`. Las respuestas incluyen `groups` en orden y `group: groups[0] ?? ""`.

### Registro de dispositivos

`POST /api/subscribe` (`{endpoint, keys:{p256dh,auth}, userId?, name?, platform?, deviceSecret?}`) identifica dispositivos por `endpoint`, `deviceSecret` o la cookie `bb.install`. `deviceKey` y `userId` quedan excluidos de la búsqueda. Un dispositivo nuevo se aprueba inmediatamente si el usuario ha iniciado sesión en la aplicación, si es el primer dispositivo, si se ha configurado `OPEN_REGISTRATION=true` o si se presentan credenciales `admin` válidas. En los demás casos queda `pending`. Las credenciales no válidas cuentan para `AUTH_LIMITER`. Devuelve `{success, id, deviceKey, group, userId, approval, pending, deviceSecret?}`.

## Cuentas de usuario

Estos endpoints solo están activos con `AUTH_MODE=accounts`. En los demás casos devuelven `404`, salvo `GET /api/account/mode`. Se protegen con `ACCOUNT_LIMITER`, `AUTH_LIMITER` y comprobaciones CSRF de mismo origen. Consulta [Despliegue](/es/docs/deployment/#cuentas-de-usuario-workers-paid).

- **Better Auth (`/api/auth/*`)**. `sign-in/email`, `get-session`, `sign-out`, `change-password`, `list-sessions`, `revoke-session(s)` y `revoke-other-sessions`.
- **Cuentas**. `GET /api/account/mode`, `POST /api/account/bootstrap` (`masterKey`, `email`, `name`, `password`), `POST /api/account/admin-session`, `POST /api/account/invite/{lookup,redeem}` y `POST /api/account/password-reset{/request,/lookup,}`. Las contraseñas admiten de 10 a 256 caracteres. Los tokens van en el fragmento de la URL y el restablecimiento es atómico.
- **Gestión personal de dispositivos y tokens**. `GET /api/account/devices`, `POST /api/account/devices/claim` (requiere `Authorization: Device <secret>`, `expectedAccountId`, `expectedDeviceId` y `expectedClaimVersion`; acepta `transfer: true` y devuelve `409` si los datos no coinciden), `PATCH/DELETE /api/account/devices/:id`, `GET/POST/DELETE /api/account/tokens` (tokens personales `send`, limitados a los dispositivos de su propietario) y `GET/POST/DELETE /api/account/passkeys*`.
- **Administración**. `GET/PATCH/DELETE /api/admin/users*`, `POST/DELETE /api/admin/invites*` y `POST /api/admin/users/:id/reset`. `GET /api/devices` añade `owner`, y `PATCH /api/devices/:id` acepta `ownerId`.

## MCP

Streamable HTTP en `POST /mcp` con un token Bearer (`Authorization: Bearer <token>`).

- Permiso `send`. `send_notification`, `schedule_notification`, `ask_human` (opciones predeterminadas `Deny` y `Approve`, `wait_seconds` 120 por defecto y 300 como máximo, `deadline_seconds` 3600, `allow_text`, `require_passkey`) y `get_answer`.
- Permiso `read`. `list_scheduled`, `list_devices`, `list_messages`, `search_messages`, `get_message` y `get_message_group`.

## Cifrado de extremo a extremo

Guarda la clave compartida en **Ajustes → Clave de cifrado de extremo a extremo** en el dispositivo receptor. Este ejemplo con AES-128-CBC necesita una clave UTF-8 de 16 bytes. Asigna ese mismo texto a `BIUBIUBIU_KEY` y la clave del dispositivo receptor a `DEVICE_KEY`. Sustituye el nombre de servidor del ejemplo. El script usa OpenSSL y xxd. Genera un IV nuevo de 16 bytes por mensaje y lo envía con 32 caracteres hexadecimales. Solo el texto cifrado se codifica en Base64.

```bash
iv=$(openssl rand -hex 16)
ciphertext=$(printf '%s' '{"body":"secret"}' |
  openssl enc -aes-128-cbc -K "$(printf '%s' "${BIUBIUBIU_KEY:?}" | xxd -p -c 32)" -iv "$iv" -a -A)
curl --fail-with-body https://push.example.com/push \
  --data-urlencode "device_key=${DEVICE_KEY:?}" \
  --data-urlencode "ciphertext=$ciphertext" --data-urlencode "iv=$iv"
```

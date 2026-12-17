---
title: Haz una pregunta desde un script
description: Envía opciones a tu teléfono y consulta por HTTP la primera respuesta, el plazo y el estado de la verificación con llave de acceso.
---

Un script de vista previa puede preguntar qué diseño revisar antes de continuar. Si usas un cliente MCP, puedes llamar a [ask_human](/es/docs/agents/#servidor-mcp).

## Envía una pregunta con opciones

Crea un grupo de dispositivos llamado `reviewers` en el [panel](/es/docs/console/) y añade solo tu dispositivo de prueba para empezar. Cualquier destinatario habilitado puede responder. **Se registra la primera respuesta válida.**

Usa Bash con `curl` y `jq`. Asigna a `BIUBIUBIU_URL` la URL de tu instancia (por ejemplo, `https://push.example.com`) y a `BIUBIUBIU_TOKEN` un token de API con el permiso `send`. Guarda ambos fragmentos en orden en el mismo script de Bash y ejecútalo.

```bash
set -euo pipefail
: "${BIUBIUBIU_URL:?}" "${BIUBIUBIU_TOKEN:?}"
response=$(curl -fsS "${BIUBIUBIU_URL%/}/api/send" \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"title":"Preview ready","body":"Which layout should we review?",
       "choices":["Compact","Wide"],"answerWithin":600,"toGroup":"reviewers","allowMultiple":true}')
message_id=$(jq -er 'select(.sent > 0) | .messageId' <<<"$response")
echo "$message_id"
```

El script muestra el `messageId` devuelto solo si el servicio push aceptó al menos una entrega. Si no muestra nada, comprueba los miembros del grupo, el estado del dispositivo y el registro de entregas. Usa este `messageId` al consultar la respuesta, aunque hayas proporcionado un `id` de notificación propio.

## Responde en el teléfono y consulta el resultado

Toca la notificación y elige **Compact** o **Wide**. También puedes iniciar esta solicitud primero y responder mientras espera.

```bash
curl -fsS "${BIUBIUBIU_URL%/}/api/questions/$message_id?wait=30" \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" |
  jq '.question | {answered, answer, expired, verified, deadlineAt}'
```

| Respuesta | Qué hacer |
| --- | --- |
| `answered: true` | Lee `answer`, por ejemplo `"Wide"`. |
| `answered: false` y `expired: false` | Vuelve a consultar el mismo ID sin volver a enviar la pregunta. |
| `expired: true` sin respuesta | Deja de esperar y gestiona la falta de respuesta. |
| HTTP `404` | Comprueba el ID y reutiliza el token con el que hiciste la pregunta. Otro token de envío ordinario carece de acceso a la respuesta. |

`wait=30` limita la espera de esta solicitud HTTP a 30 segundos (el máximo es 60). `answerWithin=600` concede a los destinatarios diez minutos para responder. La solicitud puede terminar mientras la pregunta sigue abierta.

## Acepta texto o exige una llave de acceso

- Usa `"allowText": true`, con o sin `choices`, para aceptar hasta 1000 caracteres.
- Registra una llave de acceso en tus ajustes personales en modo multiusuario o en **Ajustes → Llaves de acceso** del panel en modo de clave maestra. Añade `"requirePasskey": true` para proteger todas las respuestas o `"requirePasskey": ["Wide"]` para proteger solo una opción.
- Para una respuesta protegida, comprueba su valor y que `verified` sea `true`. Un error, el fin del plazo o la falta de respuesta carecen de validez como aprobación.

Consulta [Preguntas en la referencia de la API](/es/docs/api/#preguntas) para ver los detalles.

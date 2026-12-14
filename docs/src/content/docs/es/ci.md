---
title: Alertas de fallos en GitHub Actions
description: Avisa a los dispositivos de guardia cuando falle la integración continua, enlaza a la ejecución y agrupa los fallos repetidos por repositorio, tarea y rama.
---

Envía una alerta con un enlace a la ejecución que falló. Para recibir solo los eventos estándar de GitHub, usa la opción de webhook que se explica más adelante.

## Prepara los destinatarios

1. Crea un grupo de dispositivos llamado `on-call` en el [panel](/es/docs/console/) y añade un dispositivo de prueba. Comprueba que en el dispositivo no esté silenciada la categoría `ci`.
2. Crea un token de API exclusivo para este repositorio con el permiso `send`.
3. En los ajustes de Actions del repositorio, guarda la URL de la instancia (como `https://push.example.com`) en la variable `BIUBIUBIU_URL` y el token en el secreto `BIUBIUBIU_TOKEN`. Ponlo a disposición únicamente de los flujos de trabajo de confianza. Un token de toda la instancia conserva todos sus permisos aunque elijas un grupo como destino.

## Envía una alerta tras un fallo

Añade este paso al final de la lista `steps` de la tarea supervisada, con la misma sangría que las demás entradas `- name`. El runner necesita Bash, curl y jq. La condición ejecuta el paso únicamente después de un fallo en un evento `push`. Se omite en las pull requests y las tareas que terminan correctamente.

```yaml
- name: Notify on failure
  if: failure() && github.event_name == 'push'
  shell: bash
  env:
    PUSH_URL: ${{ vars.BIUBIUBIU_URL }}
    PUSH_TOKEN: ${{ secrets.BIUBIUBIU_TOKEN }}
  run: |
    set -euo pipefail
    : "${PUSH_URL:?}" "${PUSH_TOKEN:?}"
    jq -n \
      --arg repo "$GITHUB_REPOSITORY" \
      --arg job "$GITHUB_JOB" \
      --arg ref "$GITHUB_REF_NAME" \
      --arg url "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID" \
      '{title: ($repo + " · CI failed"), body: ($job + " · " + $ref),
        url: $url, source: "github-actions", severity: "error",
        fingerprint: ([$repo, $job, $ref] | join(":")),
        group: "ci", toGroup: "on-call"}' |
      curl -fsS --max-time 15 "${PUSH_URL%/}/api/send" \
        -H "Authorization: Bearer $PUSH_TOKEN" \
        -H 'Content-Type: application/json' --data-binary @- |
      jq -e '{sent, failed, skipped} | ., (.sent > 0)'
```

En una rama de prueba, inserta temporalmente un paso `run: exit 1` justo antes del paso de notificación. Haz push, comprueba que la notificación abra la ejecución correcta y elimina el paso de prueba. El valor `sent` en el registro indica cuántas entregas aceptó el servicio push. Si vale cero, comprueba los miembros del grupo, las categorías silenciadas y el [registro de entregas](/es/docs/console/#consulta-el-registro-de-entregas).

| Campo | Efecto |
| --- | --- |
| `toGroup` | Envía a los dispositivos de `on-call`. Si omites los destinos y usas un token de toda la instancia, puedes enviar a todos los dispositivos. |
| `group` | Clasifica el mensaje en `ci` para filtrar la bandeja y silenciar la categoría en cada dispositivo. |
| `source` y `fingerprint` | Dentro del mismo espacio de nombres del propietario, agrupan los fallos del mismo repositorio, tarea y rama y conservan cada aparición. Incluye el nombre del flujo de trabajo si varios flujos comparten un nombre de tarea. |
| `severity` | Describe la severidad del evento. El campo `level` controla el comportamiento de la notificación. |

## Usa un webhook de GitHub

Consulta la [configuración del webhook de GitHub y su prueba de conexión](/es/docs/integrations/github/).

Para recibir eventos estándar de push, incidencias, pull requests o flujos de trabajo, configura GitHub para que envíe un POST con JSON a `https://push.example.com/<deviceKey>?template=github`. Suscríbete solo a los eventos que necesites. La plantilla lee `X-GitHub-Event` y puede reemplazar actualizaciones anteriores de la misma ejecución. Evita informar del mismo fallo por ambos métodos.

Cualquiera que tenga la URL puede enviar a ese dispositivo. Mantenla en privado. Los remitentes que admitan cabeceras personalizadas pueden usar un token Bearer.

## Asocia un JSON personalizado a una notificación

Esta solicitud asocia `{{job.name}}` al título y `{{job.status}}` al contenido. Las llaves llevan codificación de URL. Sustituye el dominio y define la variable de entorno del token. Deberías recibir una notificación titulada **backup** con el texto **failed**.

```bash
curl -fsS 'https://push.example.com/api/send?template=custom&toGroup=on-call&group=ci&title=%7B%7Bjob.name%7D%7D&body=%7B%7Bjob.status%7D%7D' \
  -H "Authorization: Bearer $BIUBIUBIU_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"job":{"name":"backup","status":"failed"}}'
```

Las solicitudes con plantilla toman los destinatarios de los parámetros de consulta y usan el cuerpo JSON para rellenar los marcadores de posición. Los valores ausentes se convierten en cadenas vacías. Consulta [Plantillas de webhooks](/es/docs/api/#plantillas-de-webhooks) y [Eventos de desarrollador](/es/docs/events/).

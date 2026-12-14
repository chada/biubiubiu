---
title: Envía desde el panel de administración
description: Envía a dispositivos o grupos, programa y cancela notificaciones y consulta las entregas en el panel de administración.
---

Abre `/admin` en tu instancia y elige **Enviar**. Necesitas al menos un dispositivo activo. Si falta un dispositivo en la lista de destinatarios, comprueba en **Dispositivos** si está registrado y aprobado. Consulta [Configura tus dispositivos](/es/docs/devices/).

## Envía a un dispositivo

1. En **Para**, selecciona **Elegir dispositivos** y marca el dispositivo al que quieras enviar. La lista muestra los dispositivos activos, sus grupos y la fecha de la última conexión, si se conoce.
2. Introduce un **Título** o **Contenido**. Usa **Abrir al hacer clic** para elegir dónde se abre la notificación. De forma predeterminada, se abre en la bandeja.
3. Deja **Cuándo** en **Ahora**. Comprueba que el botón diga **Enviar a 1 dispositivo** y haz clic en él.
4. Comprueba el resultado debajo del botón. Abre **Registro de entregas** para ver el resultado de cada dispositivo.

Elige **Todos los dispositivos** para enviar a todos los dispositivos activos de la instancia.

## Envía a un grupo de dispositivos

1. Abre **Dispositivos**. En **Grupos de dispositivos**, introduce un nombre como `On-call` y haz clic en **Crear**. Los nombres pueden tener hasta 64 caracteres.
2. Abre cada dispositivo que quieras incluir, elige el grupo en **Grupos de dispositivos** y haz clic en **Guardar**. Para añadir varios a la vez, selecciónalos en la lista y usa **Añadir al grupo**.
3. Vuelve a **Enviar**. En **Para**, elige **Grupo de dispositivos**, selecciona el grupo y comprueba el número de destinatarios antes de enviar.

**Grupo de dispositivos** determina quién recibe la notificación push. **Más opciones → Categoría** clasifica el mensaje para filtrarlo en la bandeja. Un dispositivo puede silenciar una categoría y seguir en sus grupos. El recuento incluye los dispositivos activos que coinciden con el destino, incluso si han silenciado la categoría del mensaje.

## Programa o cancela una notificación push

1. Redacta el mensaje y elige sus destinatarios en **Enviar**.
2. En **Cuándo**, elige **Más tarde** y selecciona una fecha y hora futuras en la zona horaria local del navegador. Haz clic en **Programar para …** y comprueba la confirmación.
3. Abre **Programados** para comprobar la hora y el destino. El Worker busca envíos pendientes cada minuto. Los destinatarios se determinan en el momento del envío. Si cambia un grupo, pueden cambiar los destinatarios de un envío programado. Los dispositivos seleccionados uno a uno deben estar activos en el momento del envío.
4. Para cancelar, busca la fila **Pendiente** en **Programados**, haz clic en **Cancelar** y confirma. Solo se pueden cancelar los envíos pendientes. Cambia el filtro de estado a **Cancelado** o **Todos los estados** para ver el resultado.

Un envío programado puede figurar como **Enviado** aunque haya fallado o se haya omitido en algunos dispositivos. Consulta **Registro de entregas** para ver cada resultado. Si la fila indica **Fallido** con `no matching devices`, comprueba que el grupo o los dispositivos seleccionados sigan existiendo y haya destinatarios activos.

## Consulta el registro de entregas

Abre **Registro de entregas**. Filtra por **Estado**, **Dispositivo** o **Fecha**. La columna **Resultado** muestra el estado HTTP del servicio push y los errores o los motivos de omisión que se hayan registrado.

| Estado | Qué significa |
| --- | --- |
| **Enviado** | El servicio push del navegador aceptó la notificación. Comprueba que apareció en el dispositivo de destino. |
| **Fallido** | El Worker no pudo enviar la notificación. Revisa **Resultado**. Un HTTP 404 o 410 puede indicar que la suscripción ya no existe. Si se eliminó, vuelve a activar las notificaciones en el dispositivo. |
| **Omitido** | El Worker omitió el envío a este dispositivo. `muted group "…"` se refiere a la categoría del mensaje. `silence:<ruleId>` identifica una regla de silencio que coincide con el evento. Consulta [Eventos de desarrollador](/es/docs/events/). |
| **Alerta repetida** | El servicio push aceptó un recordatorio para un mensaje que ya estaba en la bandeja de ese dispositivo. |

Haz clic en el título del mensaje para abrir su registro archivado si sigue disponible. Si el servicio aceptó la notificación y el dispositivo no muestra nada, consulta [Solución de problemas](/es/docs/troubleshooting/).

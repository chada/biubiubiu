---
title: Solución de problemas
description: Diagnostica por qué faltan notificaciones, fallan las solicitudes a la API o quedan pendientes los envíos programados.
---

## Un dispositivo no recibe una notificación

1. Abre tu instancia en el dispositivo afectado. En iPhone y iPad, ábrela desde el icono de la pantalla de inicio. Revisa los ajustes de notificaciones del navegador y del sistema y concede permiso si hace falta.
2. Abre **Ajustes** en la app. Si aparece **Último diagnóstico de notificaciones**, comprueba la fecha, la hora y el estado. Si falta la suscripción, vuelve a abrir la app y activa las notificaciones si te lo pide.
3. En **Dispositivos** de `/admin`, comprueba que el dispositivo esté activo. Aprueba los que estén pendientes. Comprueba la clave del dispositivo o el grupo elegido por el remitente y revisa las categorías silenciadas en los ajustes del dispositivo.
4. Envía otra prueba y abre **Registro de entregas** en el panel de administración. Si la entrega figura como correcta, el servicio push aceptó la solicitud. Si el mensaje aparece en la bandeja y no viste la alerta, comprueba los ajustes del sistema, como los modos de concentración o No molestar.

La [guía de dispositivos](/es/docs/devices/) explica cómo registrarlos. Si el servicio push indica que la suscripción ha caducado (`404` o `410`), la instancia elimina ese registro. Vuelve a abrir la app en el dispositivo para restaurarlo. Si el registro muestra el error `VAPID rejected`, revisa la [configuración de VAPID](/es/docs/deployment/#claves-vapid).

## Falla la solicitud de envío

| Estado | Qué comprobar |
| --- | --- |
| `400` | Lee el cuerpo de la respuesta y comprueba los campos JSON. Un envío normal necesita contenido, como un título o un texto. |
| `401` | Comprueba el token Bearer y la URL de la instancia. Crea otro token si el actual fue revocado. |
| `403` | Comprueba los permisos del token. `POST /api/send` requiere `send`. |
| `413` | Reduce el tamaño del contenido cifrado para ajustarlo al límite de Web Push. |
| `429` | Reduce la frecuencia de envío y vuelve a intentarlo cuando termine el intervalo del límite de solicitudes. |

Consulta la [referencia de la API](/es/docs/api/) para ver las credenciales, los límites y cómo funciona la entrega.

## Un envío programado sigue pendiente

Primero, envía una prueba inmediata al mismo destino. Si funciona, comprueba que `scheduledAt` indique la hora prevista. Si ya pasó la hora, revisa los disparadores de Cron del Worker en Cloudflare y consulta **Programados** en el panel de administración. Consulta [Despliegue](/es/docs/deployment/#disparadores-cron) para los disparadores y [Instalador web](/es/docs/web-installer/) para recuperar una instalación o actualización incompleta.

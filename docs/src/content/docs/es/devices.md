---
title: Configura tus dispositivos
description: Activa Web Push en iPhone, iPad, Android o en un ordenador y controla qué dispositivos reciben notificaciones.
---

Abre la URL de tu instancia en cada dispositivo y perfil del navegador en el que quieras recibir notificaciones. Concédeles permiso cuando el navegador te lo pida.

| Plataforma | Configuración |
| --- | --- |
| iPhone y iPad, versión 16.4 o posterior | Abre la instancia en Safari. Elige **Compartir → Añadir a pantalla de inicio**, ábrela desde la pantalla de inicio y toca **Activar notificaciones**. |
| Android y ordenadores | Abre la instancia en un navegador compatible y selecciona **Activar notificaciones**. Puedes instalar la app si lo prefieres. |

Consulta [Compatibilidad por plataforma](/es/docs/platforms/) para ver los navegadores compatibles y las diferencias en sonidos, imágenes y acciones de notificación.

## Aprueba y prueba un dispositivo

El primer dispositivo se aprueba automáticamente. Si otro queda pendiente, pide al administrador de la instancia que inicie sesión en `/admin`, lo busque en **Dispositivos** y lo apruebe. Envía una prueba y comprueba tanto la notificación del sistema como la bandeja de la app.

Abre **Ajustes** en el dispositivo para cambiarle el nombre o busca la clave en **Desarrollador**. Cualquiera que tenga esa clave puede enviar a ese dispositivo, así que mantenla en privado. Si se filtra, renuévala en **Dispositivos** en el panel de administración y actualiza los servicios que la usen. Consulta [Privacidad](/es/docs/privacy/) para saber qué guarda tu instancia.

## Elige quién recibe una notificación

Los administradores pueden asignar dispositivos a grupos en el panel. Usa `toGroup` en una solicitud a la API para enviar a un grupo de dispositivos o usa una clave de dispositivo para enviar solo a uno. El campo `group` del mensaje lo clasifica en la bandeja. Cada dispositivo puede silenciar categorías de mensajes en **Ajustes**. Consulta la [referencia de la API](/es/docs/api/) para ver las opciones de destinatarios.

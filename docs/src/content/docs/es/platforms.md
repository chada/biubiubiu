---
title: Compatibilidad por plataforma
description: Comprueba qué navegadores son compatibles y qué límites tiene la entrega mediante Web Push.
---

## iOS y iPadOS (16.4 o posterior)

1. Abre la instancia en Safari y elige **Compartir → Añadir a pantalla de inicio**.
2. Ábrela desde la pantalla de inicio y toca **Activar notificaciones**. Se admiten las insignias numéricas.

## Android y ordenadores

Chrome, Edge, Firefox y Safari (macOS) admiten Web Push directamente. Instalar la PWA es opcional. Los iconos y las imágenes se muestran cuando el navegador los admite.

## Límites de Web Push

En iOS, Web Push carece de opciones para personalizar sonidos, iconos, imágenes, botones de acción y modos de alerta crítica o urgente. iOS ignora `sound`, `call` y `volume`, y `level` se traduce en la cabecera `Urgency` de Web Push. Usa `level: "critical"` con `retry` para [repetir la alerta](/es/docs/api/#alertas-repetidas) hasta que se abra o se lea.

## Responde a preguntas

En todas las plataformas se puede responder desde la página del mensaje en la app. Los navegadores que admiten botones de acción también muestran hasta dos opciones directamente en la notificación. Las respuestas protegidas con llave de acceso siempre se confirman en la app. Cerrar la notificación o dejar que caduque no cuenta como aprobación.

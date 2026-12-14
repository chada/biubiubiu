---
title: Privacidad y flujo de datos
description: Consulta cómo se transmiten, almacenan, conservan y eliminan los datos en una instancia autogestionada.
---

Cada instancia autogestionada se ejecuta en la cuenta de Cloudflare de quien la administra. Esa persona controla el Worker, su base de datos D1, los registros y las copias de seguridad. Ponte en contacto con quien administra tu instancia para solicitar acceso a los datos o su eliminación.

## Instalador web opcional

El [instalador](/es/docs/web-installer/) usa OAuth de Cloudflare. Durante la redirección, la pestaña conserva en el almacenamiento de sesión el ID de la cuenta, el nombre de la instancia, la compilación, la acción, el idioma, el vencimiento, el estado y el verificador PKCE. Al volver, consume esos datos y rechaza los estados de más de diez minutos. Al confirmar, el Worker del sitio recibe el código y el verificador y usa el token de acceso en memoria durante esa solicitud. No solicita acceso sin conexión. El navegador genera la nueva clave maestra, que pasa una sola vez por el Worker del sitio y se guarda como secreto de tu Worker. Si la copias, se guarda en el portapapeles. Las actualizaciones conservan el secreto existente.

El instalador no registra las credenciales ni las guarda en una base de datos del sitio. Cloudflare procesa las solicitudes y puede conservar sus metadatos. El instalador no carga las herramientas de analítica del sitio. Puedes [revocar el acceso](https://dash.cloudflare.com/?to=/profile/access-management/authorization) por separado, sin eliminar el Worker ni la base de datos D1.

## ¿Quién puede leer una notificación?

El Worker recibe mensajes de scripts, webhooks y agentes. Por defecto puede leer el contenido y lo archiva en D1. Cifra cada carga útil de Web Push para el navegador destinatario y la envía mediante el servicio push de ese navegador. El servicio ve el endpoint de la suscripción y el momento de la entrega.

Para contenido sensible, [cifra el mensaje antes de enviarlo](/es/docs/api/#cifrado-de-extremo-a-extremo). Para los campos privados envía solo el texto cifrado y el vector de inicialización (IV). El navegador destinatario guarda la clave compartida en IndexedDB y realiza el descifrado localmente. El Worker sigue viendo los datos de enrutamiento, el grupo, la prioridad, los tiempos y toda información enviada fuera del texto cifrado.

**El servidor puede leer las respuestas a las preguntas.** D1 registra la respuesta, la hora y el nombre del dispositivo que respondió. Quien hizo la pregunta puede consultar la respuesta, y otros dispositivos destinatarios que cumplan los requisitos pueden recibir una vista previa de la respuesta y el nombre del dispositivo. Las llaves de acceso confirman las respuestas, que siguen siendo visibles.

Usa preferentemente [POST con un token Bearer](/es/docs/api/#autenticación). Las claves de dispositivos y los textos incluidos en las URL pueden aparecer en el historial del navegador, en el historial de la terminal o en los registros de solicitudes.

## ¿Qué se almacena?

- **Navegador**. Las credenciales de dispositivo, las preferencias y los datos de registro se guardan en el navegador. El diagnóstico del último push solo guarda localmente un código de estado y una marca de tiempo, que se sobrescriben con el siguiente evento. Una cookie aleatoria `bb.install` ayuda a volver a vincular una aplicación reinstalada con su registro de dispositivo. D1 guarda un hash de esta cookie.
- **Instancia**. D1 almacena las claves de dispositivos, los endpoints y las claves de suscripción, los nombres de dispositivos, los grupos, las marcas de tiempo de actividad, los hashes de tokens de API y las cargas útiles en cola. La clave de firma VAPID generada automáticamente también se guarda en D1, salvo si se proporciona como secreto del Worker. Mantén privadas las exportaciones de la base de datos. Los registros de entrega pueden incluir nombres de dispositivos, títulos de mensajes, marcas de tiempo, estado de lectura y errores del servicio push.
- **Cuentas opcionales**. D1 también guarda nombres, direcciones de correo electrónico, hashes de contraseñas, invitaciones y sesiones. Los registros de sesión pueden incluir direcciones IP y agentes de usuario. Si está habilitado el correo electrónico, Cloudflare Email Service gestiona las invitaciones y el restablecimiento de contraseñas. Al registrar llaves de acceso, se guardan en D1 las claves públicas y los metadatos de las credenciales.

## Conservación y eliminación

| Datos | Comportamiento predeterminado |
| --- | --- |
| Mensajes archivados | No caducan automáticamente salvo que el remitente indique un `ttl` positivo en segundos. La limpieza por hora elimina los mensajes caducados. Al vencer el plazo de una pregunta, esta se cierra y su historial se conserva. |
| Registros de entrega y envíos programados finalizados | La limpieza por hora elimina los registros de más de 30 días. Los registros que respaldan un elemento de la bandeja archivado y vigente se conservan mientras el archivo los necesite. |
| Dispositivos inactivos | La limpieza por hora elimina dispositivos tras 30 días de inactividad. |

[Configura](/es/docs/deployment/) los dos últimos plazos con `RETENTION_DAYS` y `DEVICE_INACTIVE_DAYS`, respectivamente. Si estableces alguno en `0`, se desactiva la limpieza correspondiente.

En los envíos ordinarios, `isArchive: false` omite el archivo del mensaje y permite que se sigan registrando las entregas. Las preguntas, las alertas repetidas y los eventos silenciados siempre se archivan. Quitar un elemento de la bandeja de un dispositivo solo lo oculta allí. Los administradores pueden eliminar el mensaje archivado con `DELETE /api/messages/:id`. El título puede permanecer en los registros de entrega después de eliminar el mensaje. Las copias de seguridad y los registros de infraestructura tienen sus propios plazos de conservación.

## Otras conexiones

Al abrir **Administración → Ajustes**, el navegador consulta directamente la API pública de GitHub para comprobar la versión más reciente. Las imágenes remotas y los enlaces de las notificaciones pueden conectarse a sus respectivos servidores cuando se cargan o se abren.

El [sitio web del proyecto](https://biubiubiu.app) puede cargar Google Analytics o Tag Manager si se configuran al compilar el sitio. La aplicación autogestionada se distribuye sin estos scripts.

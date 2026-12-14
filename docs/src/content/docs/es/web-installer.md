---
title: Instalador web
description: Instala, actualiza o recupera una instancia de biubiubiu desde el navegador.
---

[Abre el instalador](/deploy/?lang=es) en un dispositivo de confianza. Una instancia personal en workers.dev puede usar el plan gratuito. Si el acceso está restringido o quieres personalizar el código, [despliega desde un fork de GitHub](/es/docs/deployment/#despliegue-manual).

Elige English, 简体中文, 日本語, 한국어 o Español en la cabecera. Al cambiar de idioma se conservan el paso actual y los datos introducidos. Antes de autorizar el acceso, puedes volver a un paso anterior para cambiar el destino. Después de autorizarlo, usa **Volver a empezar** para elegir otra cuenta.

## Elegir el modo de acceso

Para una instalación nueva, elige el **Modo de acceso** al introducir el ID de la cuenta de Cloudflare. Guarda la `MASTER_KEY` generada en ambos modos.

| Modo | Cuándo elegirlo | Primer inicio de sesión |
| --- | --- | --- |
| **Personal** (por defecto) | Una persona con uno o más dispositivos. Funciona con el plan gratuito. | Usa la clave maestra en `/admin`. |
| **Multiusuario** | Cuentas, bandejas y tokens de envío personales independientes. Requiere Workers Paid. | Selecciona **Abrir administración** y usa la clave maestra en `/admin` para crear la primera cuenta de administrador. |

Comprueba el plan de la cuenta de destino antes de seleccionar **Multiusuario**. El instalador no comprueba ni contrata planes. El botón de administración abre `/admin`. Al copiar la dirección, obtienes la URL raíz de la instancia para conectar dispositivos.

## Instalar

1. Inicia sesión en Cloudflare. En Workers & Pages, configura un subdominio workers.dev si hace falta. Copia el [ID de la cuenta](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/) de destino.
2. Elige **Nueva instalación**, pega el ID, selecciona el modo de acceso y anota el nombre generado del Worker. Autoriza esa misma cuenta. Los permisos de escritura para Workers Scripts y D1 pueden afectar a otros recursos de la cuenta autorizada. Revisa los permisos con cuidado. Una cuenta dedicada limita el alcance. El consumo y las cuotas se imputan a tu cuenta.
3. Comprueba la cuenta, el modo de acceso, el Worker y la base de datos. Guarda la clave maestra generada en un gestor de contraseñas antes de confirmar. Si la pierdes, sustituye el secreto `MASTER_KEY` en la configuración del Worker. Evita pegar claves existentes o tokens de API de Cloudflare en el instalador.
4. Mantén la pestaña abierta. Cuando Cloudflare confirme la publicación y se propague el DNS, abre la URL. Completa el primer inicio de sesión como se indica arriba, activa las notificaciones en un dispositivo y comprueba la entrega. La entrega al dispositivo y la ejecución de Cron se comprueban por separado. [Revisa o revoca el acceso OAuth](https://dash.cloudflare.com/?to=/profile/access-management/authorization) después de cada intento.

## Verificar el modo de la instancia

Abre `/api/account/mode` en la instancia, por ejemplo `https://push.example.com/api/account/mode`. Este endpoint es de solo lectura y no requiere la clave maestra.

- `"mode": "master"` indica el modo personal.
- `"mode": "accounts"` indica el modo multiusuario. Si `hasUsers` es falso, abre `/admin` con la clave maestra original para crear la primera cuenta de administrador. Si `emailEnabled` es falso, las invitaciones siguen funcionando con enlaces o códigos.

Si no aparece el selector del modo de acceso, comprueba que elegiste **Nueva instalación** y verifica la versión del instalador. Los instaladores antiguos pueden admitir únicamente instancias personales.

## Actualizar y recuperar

Las actualizaciones conservan el modo de acceso actual. Una instalación creada con el asistente que tenga `AUTH_MODE` sin configurar o con valor `master` seguirá siendo personal. Una instancia configurada como `accounts` seguirá siendo multiusuario. Durante una actualización no se puede cambiar de modo. Si el primer despliegue se detuvo después de subir el Worker, termina la configuración con la clave maestra original tras actualizar.

Si cambias `AUTH_MODE` en el panel de Cloudflare, espera a que termine el despliegue y comprueba el inicio de sesión antes de iniciar la actualización. Los cambios de modo que hagas durante la actualización pueden sobrescribirse.

Cada publicación del sitio web incluye la aplicación genérica del commit correspondiente. Comprueba que la versión y el commit abreviado que aparecen en pantalla coincidan con los cambios que buscas. Las instancias de usuarios se actualizan manualmente. Haz una copia de D1, anota la hora UTC, la versión actual del Worker y las programaciones, y elige **Actualizar una instalación**. Introduce el nombre del Worker existente. Confirma la copia después de autorizar el acceso. Ejecuta un despliegue a la vez y vuelve a autorizarlo cada vez. El instalador comprueba su marcador, el secreto, el ID y el nombre de D1 y el historial de migraciones. Reutiliza D1, incluidas las claves VAPID generadas, conserva `MASTER_KEY`, aplica las migraciones pendientes, reemplaza la aplicación y sus programaciones y habilita workers.dev. Las instalaciones de Git y las que tengan bindings personalizados adicionales o valores de modo no válidos deben usar el [despliegue manual](/es/docs/deployment/#despliegue-manual). Una actualización puede sobrescribir cambios directos en el código o la configuración.

Una solicitud fallida puede haber modificado los recursos. La operación no es transaccional entre servicios y no elimina los recursos automáticamente.

- **Error de autorización, dominio o identidad**. Comprueba la cuenta, los permisos, el registro de workers.dev y el nombre de la instancia. Empieza de nuevo tras cancelar, si caduca el código o si cambia la compilación del sitio.
- **Error de carga, cuota o conexión**. Inspecciona primero Workers & Pages y D1. Si solo queda una base de datos nueva que no se ha usado, verifica su nombre y contenido antes de eliminarla manualmente. Cada instalación nueva recibe otro nombre. Si el Worker existe, inspecciona sus bindings y después usa la opción de actualización.
- **Error de migración**. Inspecciona la base y ejecuta `SELECT * FROM d1_migrations ORDER BY id` en la consola de D1. Cada archivo y la inserción correspondiente en el historial se envían juntos. Comprueba el esquema antes de reintentar. Detente si un archivo se aplicó parcialmente o si el historial no coincide. Restaura desde una exportación o desde [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/), según corresponda. Al restaurar se pueden perder escrituras posteriores.
- **Worker subido, con error de programación o publicación**. Comprueba los dos disparadores Cron y el ajuste de workers.dev, y vuelve a intentar la actualización. Para revertir una versión incompatible, consulta las [restricciones de reversión de Workers](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/), incluidas las migraciones de Durable Objects. Restaura por separado una base de datos compatible. Verifica de nuevo las programaciones y el dominio.

## Activar el instalador en el sitio web

Sin la configuración necesaria, el instalador permanece deshabilitado. Mantén los tokens de API de Cloudflare y los secretos de OAuth fuera de la página web.

1. Con permisos de administración o de OAuth Client Write, ve a [Manage Account → OAuth clients](https://dash.cloudflare.com/?to=/:account/oauth-clients). [Crea un cliente privado](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/) con nombre y logotipo, URL del cliente `https://biubiubiu.app`, URI de redirección exacta `https://biubiubiu.app/deploy/callback`, código de autorización con PKCE y autenticación de token **none**. El Worker del sitio intercambia los códigos en el servidor. No hace falta conceder CORS.
2. Selecciona solo **Workers Scripts Write** ([carga](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/update/), [archivos estáticos](https://developers.cloudflare.com/workers/static-assets/direct-upload/), [subdominio](https://developers.cloudflare.com/api/workers/subdomains/methods/get/), [Cron](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/schedules/methods/update/)) y **D1 Write** ([creación](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/create/), [consultas](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/)). Copia los dos identificadores de permisos reales del cliente o del [catálogo de permisos](https://developers.cloudflare.com/api/resources/iam/subresources/oauth_scopes/methods/list/). La opción Workers → Edit del panel selecciona Workers Editor (`workers-scripts.edit`). Si no está disponible el permiso exacto, usa [Update OAuth Client](https://developers.cloudflare.com/api/iam/oauth-clients/methods/update/) con acceso de OAuth Client Write para establecer los dos permisos exactos del paso siguiente. Excluye permisos para listar cuentas, DNS, zonas, Git, perfiles de usuario y acceso sin conexión.
3. Configura un secreto de texto llamado `WIZARD_OAUTH` en **biubiubiu-site**, en Settings → Variables and Secrets, con el JSON `{"client":"<client ID>","scopes":["workers-scripts.write","d1.write"]}`. Así se guarda la configuración pública fuera del repositorio. Quita el binding para deshabilitar las solicitudes nuevas. Excluye `/deploy/*` de la analítica, la caché, la captura del cuerpo de las solicitudes y el registro de las consultas de URL. La URL de retorno contiene brevemente un código de un solo uso.
4. Valida en privado antes de activar el instalador públicamente. Usa una cuenta aislada con capacidad para dos disparadores Cron y una base de datos D1. Prevé recursos de CPU, memoria y subsolicitudes en el sitio para un paquete de varios megabytes, una consulta por migración y, en su caso, una carga por archivo. Prueba la cancelación, una instalación limpia, la entrega real e inmediata y programada, una actualización con datos existentes, la revocación y la recuperación. Comprueba el grafo de módulos subidos, los triggers de D1 y los tipos de contenido estático. Elimina los recursos de prueba después de revisarlos.
5. Completa la verificación del dominio del cliente con el valor TXT exacto de DNS, incluido `cloudflare_oauth_client_publisher=`. Una vez superadas las pruebas privadas y la revisión, usa el menú del cliente para hacerlo público. **Este cambio de visibilidad es permanente.** Después, añade `"visibility":"public"` al JSON de `WIZARD_OAUTH` para quitar el aviso de pruebas privadas. Comprueba la autorización desde otra cuenta.

## Verificación local

Ejecuta `npm ci` y `npm ci --prefix docs`, y luego `npm run site:prepare` desde la raíz del repositorio. Esto compila con la configuración genérica, prepara el paquete público y prueba el controlador con respuestas HTTP simuladas y migraciones reales en SQLite local. Ejecuta `npm run site:dev` para inspeccionar el estado no disponible. El instalador solo acepta solicitudes de instalación en el origen de producción. La compatibilidad con OAuth y Cloudflare en producción requiere pruebas en vivo.

El flujo de compilación del sitio no usa credenciales de despliegue. El paquete de la aplicación incluye los módulos del Worker, recursos públicos, SQL y una lista de ajustes de ejecución permitidos. Revisa los nuevos bindings, los tipos de recursos y las migraciones de Durable Objects antes de cambiar la aplicación. El instalador solo implementa la migración v1 de QuestionWaiter.

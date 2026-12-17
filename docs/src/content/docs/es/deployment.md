---
title: Despliegue
description: Despliega con la CLI de Cloudflare, administra los secretos, habilita las cuentas y configura tu instancia.
---

## Desplegar en Cloudflare

Ambas opciones ejecutan biubiubiu en tu propia cuenta de Cloudflare, con Workers y D1.

- **Configuración estándar**. [Abre el instalador web](/deploy/?lang=es). No necesitas una cuenta de Git ni instalar Node.js.
- **Código personalizado o contribuciones**. [Despliega desde un fork de GitHub](#despliegue-manual) con Git y Node.js 24.22 o posterior de la rama 24.x. También sirve si el instalador es privado o no está disponible.

### Instalador web

Habilita workers.dev en **Workers & Pages**. En el [instalador](/deploy/?lang=es), introduce el ID de tu cuenta, elige **Personal** (por defecto) o **Multiusuario** (Workers Paid), autoriza esa cuenta y guarda la `MASTER_KEY` generada antes de confirmar. Abre la URL publicada e inicia sesión en `/admin`.

Para actualizar una instancia creada con el instalador, haz una copia de seguridad de D1 y elige **Actualizar una instalación**. El instalador conserva el modo, la clave maestra y la base de datos existentes. Consulta [la instalación y la recuperación](/es/docs/web-installer/).

### Despliegue manual

[Crea un fork de biubiubiu](https://github.com/chada/biubiubiu/fork) en GitHub para mantener el vínculo con el repositorio original. Crear el fork solo prepara el repositorio. Clónalo sustituyendo `YOUR-USERNAME` en el ejemplo. Si ya tienes una copia local, empieza en `npm ci`.

```bash
git clone https://github.com/YOUR-USERNAME/biubiubiu.git
cd biubiubiu
npm ci
npx cf login
npx cf d1 create --name biubiubiu-db
```

Crea el archivo `cloudflare.local.json`, excluido de Git, con el nombre del Worker y el UUID de D1 que devolvió el comando anterior.

```json
{
  "name": "my-push",
  "databaseId": "00000000-0000-4000-8000-000000000067"
}
```

Guarda una `MASTER_KEY` nueva en un gestor de contraseñas. Añádela a un archivo privado `.env.deploy`, excluido de Git, con el formato `MASTER_KEY=...`. Usa otra clave para el desarrollo.

```bash
npm run deploy -- --secrets-file .env.deploy
```

Abre la URL que muestra `cf` e inicia sesión en `/admin`. El script de despliegue compila el Worker, aplica las migraciones pendientes de D1 y publica el resultado de la compilación. Usa `npm run deploy` para actualizar conservando los secretos existentes.

### Configuración

`cloudflare.config.ts` define la aplicación. En `cloudflare.local.json` puedes configurar `domains` (una lista de nombres de host personalizados), `compatibilityDate`, `vars` (valores de texto) y `email` (para habilitar el binding de correo). Reinicia el servidor de desarrollo después de editar la configuración. En CI, asigna el contenido JSON a `BIUBIUBIU_SETTINGS` en lugar de escribir un archivo. Proporciona también `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID`.

Ejecuta `npm run build` y luego `npx cf deploy --prebuilt --dry-run` para comprobar la compilación sin aplicar migraciones ni subir código. El sitio web tiene su propio archivo `site/cloudflare.config.ts`. Su instalador usa `BIUBIUBIU_GENERIC=1` para excluir la configuración privada.

### Versiones y actualizaciones

Comprueba la versión en ejecución en **Ajustes** o con `curl https://push.example.com/api/version`. Revisa el [registro de cambios](https://github.com/chada/biubiubiu/blob/main/CHANGELOG.md) y elige una [versión publicada](https://github.com/chada/biubiubiu/releases). Antes de actualizar, exporta la base de datos desde el panel de Cloudflare D1, comprueba la copia y mantenla privada. Puede contener mensajes, suscripciones y claves de firma. Consulta [Privacidad](/es/docs/privacy/). Cambia a la versión elegida en Git, ejecuta `npm ci` y despliega con `npm run deploy`.

### Notas de actualización

- **`0019_perf_indexes_fts.sql`** añade `messages_fts` (FTS5 con trigramas, triggers y carga inicial de datos históricos) y el índice parcial `idx_push_logs_inbox`.
- Tras la migración `0021`, abre la app con una sesión activa para recibir notificaciones. Al cerrar sesión o caducar la sesión, se detienen los envíos. Abre la app para revisar las solicitudes de aprobación.
- **`0018_question_closure_outbox.sql`** añade `question_closures`, `devices.notification_version`, `notification_identity`, columnas de instantáneas en `push_logs` y triggers de cierre. Conserva estos triggers y los de `0017` al ejecutar `drizzle-kit generate`. Las preguntas cerradas antes de la migración quedan fuera de la carga inicial. Haz una copia de seguridad y aplica las migraciones junto con el despliegue del Worker correspondiente.
- **`0017`** añade `devices.claim_version` y su trigger, y exige confirmar `expectedAccountId`, `expectedDeviceId` y `expectedClaimVersion` al reclamar o transferir dispositivos (en caso contrario devuelve `409`).
- **`0007`** convierte `groups` en relaciones de pertenencia de varios a varios gestionadas por el administrador. `default` siempre tiene el ID 1. La migración solo se puede revertir a partir de una copia de seguridad.
- **`0006`** añade las tablas de Better Auth y `invites` (generadas mediante Drizzle Kit a partir de `workers/db/schema.ts`).
- **`0002`–`0005`** añaden el secreto del dispositivo, la bandeja de entrada, `api_tokens` y `settings`.

## Desarrollo local

Requiere Node.js 24.22 o posterior de la rama 24.x.

```bash
npm install
npm run setup        # writes .dev.vars (MASTER_KEY + VAPID keys) if missing
npm run db:migrate:local
npm run dev          # http://localhost:5173
npm test             # Vitest (Workers runtime + D1 + client)
```

## Secretos

| Nombre | Obligatorio | Descripción |
| --- | --- | --- |
| `MASTER_KEY` | Sí | Clave de administración inicial para iniciar sesión en el panel y crear tokens. Al cambiarla, se invalidan todas las sesiones. |
| `VAPID_PUBLIC_KEY` | No | Clave pública P-256 sin comprimir, en Base64url. Consulta [Claves VAPID](#claves-vapid). |
| `VAPID_PRIVATE_KEY` | No | Escalar de 32 bytes en Base64url o cadena JSON JWK. |
| `ADMIN_CONTACT` | Recomendado | Dirección `mailto:you@example.com` enviada en las solicitudes VAPID (por defecto `mailto:admin@example.com`). |
| `OPEN_REGISTRATION` | No | `true` aprueba automáticamente todos los dispositivos nuevos. |
| `RETENTION_DAYS` | No | Plazo de conservación de registros ajenos a la bandeja y envíos programados finalizados (por defecto `30`; `0` conserva todos). |
| `DEVICE_INACTIVE_DAYS` | No | Elimina los dispositivos tras este número de días de inactividad (por defecto `30`; `0` desactiva la limpieza). |
| `CORS_ORIGINS` | No | Orígenes permitidos, separados por comas, para los endpoints públicos de envío, VAPID, versión y preguntas (por defecto `*`). |
| `AUTH_MODE` | No | `accounts` habilita las [cuentas de usuario](#cuentas-de-usuario-workers-paid) (Workers Paid). Sin configurar, se usa el modo personal. |
| `PASSWORD_ITERATIONS` | No | Modo multiusuario. Iteraciones PBKDF2 para los hashes nuevos (valor predeterminado y máximo `100000`). |
| `EMAIL_FROM` | No | Modo multiusuario. Dirección del remitente en un dominio configurado para Email Sending. Requiere el binding `EMAIL`. |

Ejecuta `npm run setup` para crear `.dev.vars` en local. Las ejecuciones posteriores dejan el archivo intacto. Genera una clave distinta para producción, por ejemplo con `openssl rand -base64 32`, y guárdala en un gestor de contraseñas.

### Claves VAPID

Usa claves distintas para desarrollo y producción. Las claves de `test/fixtures.ts` son datos de prueba públicos y se deben reservar para las pruebas.

Si no configuras `VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY`, el Worker genera un par P-256 la primera vez que lo necesita y lo guarda en `settings` de D1. Al configurar ambos secretos, por ejemplo con `npx web-push generate-vapid-keys`, estos tienen prioridad sobre D1. Si cambias las claves VAPID en una instancia, todos los dispositivos tendrán que volver a suscribirse.

## Tokens de API

Usa `MASTER_KEY` solo para iniciar sesión en `/admin` y crear tokens con permisos `send`, `read` o `admin` en **Tokens de API**. Consulta la [referencia de la API](/es/docs/api/#tokens-de-api-y-permisos).

## Límites de solicitudes

`cloudflare.config.ts` configura cuatro bindings de [Workers Rate Limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) (`namespace` `4101`–`4104`; ajústalos si ya se usan en tu cuenta).

| Binding | Límite | Clave | Se aplica a |
| --- | --- | --- | --- |
| `AUTH_LIMITER` | 10 / 60 s | `CF-Connecting-IP` | Comprobaciones de credenciales fallidas. |
| `SEND_LIMITER` | 60 / 60 s (`RATE_LIMIT_PER_MINUTE`) | SHA-256 de la credencial o clave de dispositivo Bark | Envíos. La constante de `workers/auth.ts` debe coincidir. |
| `ACCOUNT_LIMITER` | 10 / 60 s | IP del cliente y SHA-256 del correo electrónico | Modo multiusuario. Inicio de sesión, cambio de contraseña, configuración inicial, invitaciones y restablecimientos. |
| `RECOVERY_LIMITER` | 3 / 60 s | SHA-256 del correo electrónico | Modo multiusuario. Solicitudes de restablecimiento de contraseña. |

## Activación al recibir una respuesta

`cloudflare.config.ts` vincula el Durable Object con SQLite `QuestionWaiter` mediante `QUESTION_WAITER` (incluido en el plan gratuito). Así, `ask_human`, `get_answer` y `GET /api/questions/:id?wait=` se reanudan en cuanto llega una respuesta, con una comprobación de respaldo a los 30 segundos. Sin ese binding, se consulta D1 cada 1,5 segundos.

## Aprobación de dispositivos

Los dispositivos nuevos quedan **pendientes** hasta que se aprueban en **Dispositivos**, salvo en estos casos.

- Se registraron con una sesión iniciada en la aplicación en modo multiusuario.
- Se suscribieron con credenciales de administrador válidas.
- Son el primer dispositivo del servidor.
- Está configurado `OPEN_REGISTRATION=true`.

## Cuentas de usuario (Workers Paid)

Selecciona **Multiusuario** en el instalador o configura `AUTH_MODE=accounts` manualmente para compartir un servidor entre varias personas. El modo ofrece invitaciones, inicio de sesión con correo y contraseña, dispositivos y bandejas por usuario y tokens personales `send`. Enviar con un token no requiere iniciar sesión.

Para una instancia nueva, selecciona **Multiusuario** en el [instalador web](/es/docs/web-installer/) y ve al paso 3. Si vas a desplegar manualmente, empieza en el paso 1.

1. Comprueba que `ACCOUNT_LIMITER` y `RECOVERY_LIMITER` existan en `cloudflare.config.ts`.
2. Añade `"vars": { "AUTH_MODE": "accounts" }` a `cloudflare.local.json` o a las variables del panel del Worker, solo en uno de los dos sitios. Ejecuta `npm run deploy`.
3. Abre `/admin`, introduce `MASTER_KEY` una vez y crea la primera cuenta de administrador. Se le asignarán todos los dispositivos existentes.
4. Invita a otras personas desde **Usuarios** (enlace válido durante 48 horas y código `XXXX-XXXX`). En iOS, abre `/join` dentro de la PWA de la pantalla de inicio y escribe el código.

### Hash de contraseñas y plan de pago

PBKDF2-SHA256 con 100 000 iteraciones consume unos 20 ms de CPU por inicio de sesión (unos 25 ms en total). Esto supera el límite de 10 ms de CPU de Workers Free, así que **el modo multiusuario requiere Workers Paid**. El modo personal funciona con el plan gratuito. `PASSWORD_ITERATIONS` solo afecta a los hashes nuevos. Cada hash existente conserva el número de iteraciones con el que se generó.

### Sesiones y clave maestra

Las sesiones de la aplicación duran 90 días con renovación por actividad. Las del panel duran 12 horas y son independientes. `MASTER_KEY` sigue siendo válida para la autenticación Bearer y para recuperar el acceso mediante **Usar la clave maestra**. Al cambiar `MASTER_KEY` se cierran las sesiones de todas las cuentas.

### Restablecer contraseñas

Abre la notificación en un dispositivo con sesión activa o usa el enlace enviado por correo si está configurado. El plazo es de 30 minutos. Los administradores pueden emitir un restablecimiento válido durante 24 horas en **Usuarios → Restablecer contraseña**. Al restablecer una contraseña se revocan todas las sesiones.

### Correo electrónico (opcional)

Sin correo, las invitaciones y los restablecimientos funcionan con enlaces o códigos. Para habilitar [Cloudflare Email Service](https://developers.cloudflare.com/email-service/) (Workers Paid), sigue estos pasos.

1. Habilita el envío para tu dominio en Cloudflare Email Service y verifica el DNS.
2. Configura `"email": true` en `cloudflare.local.json` y añade `"EMAIL_FROM": "push@example.com"` a `vars`.
3. Ejecuta `npm run deploy` y comprueba que `GET /api/account/mode` devuelve `"emailEnabled": true`.

Configura `AUTH_MODE=master` o quita la variable para deshabilitar el modo multiusuario sin eliminar los datos.

## Disparadores Cron

| Programación | Tarea |
| --- | --- |
| `* * * * *` | Entrega de notificaciones programadas y alertas repetidas que ya correspondan. Vencimiento de preguntas sin responder y procesamiento o reintento de `question_closures`. |
| `17 * * * *` | Limpieza por hora de mensajes, registros, envíos programados y desafíos caducados, dispositivos inactivos y cuentas o invitaciones caducadas. |

### Si una aplicación instalada deja de recibir notificaciones

Antes de volver a abrir la aplicación, anota el sistema operativo, el navegador, la hora de la última notificación correcta, el estado de aprobación del dispositivo, la última actividad y los códigos de estado de entrega. Abrir la aplicación puede actualizar la actividad y reparar una suscripción que haya cambiado. Excluye de los informes las cargas útiles, las URL de suscripción, las claves y las credenciales.

- **El dispositivo ha desaparecido**. Un 404 o 410 del proveedor elimina la versión correspondiente de la suscripción. Un fallo tardío de una versión anterior no puede borrar su reemplazo. Por defecto, la limpieza por hora también elimina los dispositivos tras 30 días de inactividad (`DEVICE_INACTIVE_DAYS`). Antes de atribuir la desaparición a la limpieza, comprueba el intervalo configurado y las marcas de tiempo. Es necesario registrar de nuevo un dispositivo eliminado y, en algunos casos, volver a aprobarlo.
- **Última actividad**. El registro y las solicitudes autenticadas del dispositivo cuentan como actividad. El service worker intenta registrar actividad cuando llega una notificación, como máximo una vez por hora. Necesita la credencial del dispositivo en IndexedDB y una conexión. No se activa periódicamente por sí solo. La limpieza usa la última actividad y, para registros antiguos, usa en su defecto la fecha de actualización y, por último, la de creación.
- **El dispositivo sigue registrado**. Comprueba si está pendiente o deshabilitado, a quién se dirige el envío y los grupos silenciados. Un 2xx del proveedor indica que aceptó el envío. Comprueba la configuración de notificaciones y los modos de concentración del sistema. Ante un 403, revisa la configuración VAPID. Los códigos 429 y 5xx apuntan a límites de frecuencia o problemas del servicio.
- **Recuperación**. Abre la aplicación instalada con conexión. Al iniciarse y volver al primer plano, compara la suscripción actual del navegador con la del servidor y corrige direcciones o claves que hayan cambiado. Esto cubre la pérdida de un [evento de cambio de suscripción](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/pushsubscriptionchange_event) o un fallo de sincronización en segundo plano. Si el navegador perdió la suscripción pero conserva el permiso de notificaciones, la aplicación intenta restaurarla para el mismo dispositivo activo con las credenciales guardadas. El servidor debe confirmar el dispositivo y proporcionar un hash de la suscripción. Una actualización concurrente solo cuenta como recuperación cuando coinciden el dispositivo, su aprobación y la suscripción vigentes. Los fallos temporales se reintentan hasta tres veces, después de 5, 30 y 120 segundos, con la aplicación visible y conectada. Al volver al primer plano o recuperar la conexión, se reanudan los reintentos vencidos. Para recuperar la suscripción hay que abrir la aplicación. Si falla la recuperación automática, usa **Activar notificaciones**. Si el permiso está bloqueado, restáuralo antes en ajustes. En [iOS y iPadOS 16.4 o posteriores](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/), usa la app de la pantalla de inicio y pulsa el botón para solicitar permiso.

Después de un incidente, consulta **Ajustes → Último diagnóstico de notificaciones** para ver el resultado local más reciente y su hora. Una suscripción ausente indica un problema en el navegador. Las credenciales rechazadas indican un 401 de la API de dispositivos. Un fallo de suscripción puede requerir una acción del usuario. Un fallo de sincronización indica que la aplicación no pudo conciliar sus datos con los del servidor. La recuperación automática por sí sola no determina por qué desapareció la suscripción anterior.

### Recuperación del cierre de preguntas

Las tareas de cierre usan reservas temporales en D1 (constantes de `question-outbox.ts`).

- **Límites**. 50 tareas por ejecución, 6 solicitudes concurrentes (cancelación tras 20 s), hasta 8 intentos de tomar la reserva, antigüedad máxima de 24 h (`maxAgeSeconds: 86400`), reserva de 120 s, espera creciente de `30s * 2^(attempt-1)` con un máximo de 1 h y respeto a `Retry-After`, conservación de estados finales durante 7 días y eliminación de hasta 200 filas por ejecución.
- **Supervisión**. Consulta `GET /api/admin/stats` (`questionClosures`). `transport`, `provider_5xx` y `rate_limited` se reintentan automáticamente. `configuration` indica problemas en la configuración VAPID. `provider_4xx`, `subscription_gone`, `ineligible`, `no_recipients`, `attempts_exhausted`, `age_exhausted` y `retry_after_expiry` son estados definitivos. Evita repetir las tareas sin examinarlas. Si hace falta, envía una nueva pregunta.
- Los registros estructurados emiten los recuentos de `question_closures` (si son distintos de cero) o `question_closure_processor`, sin secretos, endpoints ni cargas útiles.

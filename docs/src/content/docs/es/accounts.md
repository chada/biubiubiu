---
title: Cuentas de usuario
description: Invita a miembros, únete a una instancia compartida, vincula dispositivos, crea tokens de envío personales y recupera el acceso.
---

El modo multiusuario permite compartir una instancia de biubiubiu con cuentas, dispositivos y bandejas independientes. Cada miembro administra sus propios dispositivos. Los administradores también pueden gestionar usuarios, dispositivos, aprobaciones y grupos desde el panel.

## Configura la primera cuenta de administrador

El modo multiusuario requiere Workers Paid. Para una nueva [instalación web](/es/docs/web-installer/), elige **Multiusuario** y selecciona **Abrir administración** después de publicar. Para una instalación manual, sigue los pasos de [Despliegue](/es/docs/deployment/#cuentas-de-usuario-workers-paid) para activar `AUTH_MODE=accounts`. Las actualizaciones conservan el modo actual.

Abre `/admin`, introduce la `MASTER_KEY` de la instancia y crea la primera cuenta de administrador con un nombre, un correo electrónico y una contraseña. Se le asignan todos los dispositivos existentes. Si ya compartías la instancia con otras personas, pídeles que se unan y comprueben a quién pertenecen sus dispositivos antes de enviar notificaciones privadas.

Guarda la clave maestra en un gestor de contraseñas. Puedes usarla para recuperar el acceso con **Usar la clave maestra**. Renovarla cierra la sesión de todas las cuentas. La app y el panel tienen sesiones independientes. Las sesiones de la app se renuevan con la actividad y caducan a los 90 días de inactividad. Las del panel duran 12 horas.

## Invita a un miembro

1. En `/admin`, abre **Usuarios → Invitar a alguien**. Introduce el correo electrónico de la persona, elige **Miembro** o **Administrador** y selecciona **Crear invitación**.
2. Comparte el enlace o el código en privado con la persona destinataria. La invitación es de un solo uso, está vinculada al correo indicado y es válida durante 48 horas. El enlace y el código solo se muestran al crearlos. Si el correo está configurado, el panel indica si se ha enviado.
3. Si la invitación llegó a la persona equivocada o ya no hace falta, revócala en **Invitaciones pendientes**. Si caducó, crea otra.

## Acepta una invitación

Abre el enlace de invitación en la instancia a la que te han invitado. Para unirte desde la app de la pantalla de inicio del iPhone, abre `/join` de tu instancia en esa app e introduce el código `XXXX-XXXX`. Al crear la cuenta se inicia sesión en el navegador o la app donde aceptaste la invitación.

Elige un nombre y una contraseña de entre 10 y 256 caracteres. Abre la app, activa las notificaciones si hace falta y consulta **Ajustes → Cuenta → Mis dispositivos**. En otros dispositivos, inicia sesión en la misma instancia desde la bandeja y activa también las notificaciones. Envíate una prueba para verificar la entrega.

### Vincula o transfiere un dispositivo existente

Si la bandeja te muestra **Vincular este dispositivo**, comprueba la cuenta que aparece y confirma. Si el dispositivo pertenece a otra cuenta, **Usar con mi cuenta** lo transfiere explícitamente. Esto puede ocurrir si la instancia asignó los dispositivos existentes al primer administrador. Si aparece una cuenta equivocada, cierra sesión e inicia sesión con la cuenta correcta.

El historial permanece en el dispositivo. Tras la transferencia, el nuevo propietario puede ver su bandeja existente y el anterior pierde el acceso a ella. La transferencia conserva el estado de aprobación del dispositivo. Si cambia el propietario o la cuenta activa mientras aparece el aviso, revisa los datos actualizados y vuelve a confirmar. Los administradores también pueden cambiar el propietario desde el panel.

## Envía a tus propios dispositivos

Abre **Ajustes → Cuenta → Tokens de envío**, introduce un nombre para el script o servicio y selecciona **Crear**. Copia el token cuando aparezca y guárdalo como secreto. Úsalo como credencial Bearer. Para probar la entrega, sustituye el dominio y el token del siguiente ejemplo.

```bash
curl -X POST https://push.example.com/api/send \
  -H 'Authorization: Bearer YOUR_SEND_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"title":"Test notification","body":"Sent with a personal token"}'
```

Un token personal solo puede enviar a los dispositivos de su propietario, incluso si el destino es un grupo compartido. El token carece de permisos para la bandeja y el panel. Los scripts pueden enviar sin una sesión de navegador. Revoca un token desde **Tokens de envío** si queda expuesto o deja de hacer falta. Consulta la [referencia de la API](/es/docs/api/) para ver los campos y las opciones de destinatarios.

## Recupera el acceso

Elige **¿Olvidaste la contraseña?** al iniciar sesión. Recibirás un enlace o código de un solo uso en tus dispositivos y por correo electrónico si está configurado. Caduca a los 30 minutos. Si no tienes acceso a ningún canal de entrega, pide a un administrador que use **Usuarios → Restablecer contraseña**. El restablecimiento de un administrador es válido durante 24 horas. Si tienes un código, abre `/reset` de la instancia en la app. Al restablecer la contraseña se cierran todas las sesiones existentes. La contraseña actual sigue funcionando hasta que completes el restablecimiento.

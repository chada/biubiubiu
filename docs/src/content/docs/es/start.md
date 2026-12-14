---
title: Inicio rápido
description: Despliega biubiubiu en tu cuenta de Cloudflare y envía tu primera notificación push.
---

¿Prefieres usar el panel? [Envía una notificación](/es/docs/console/) y consulta tu [bandeja](/es/docs/inbox/).

## Despliega tu instancia

Abre el [instalador web](/deploy/?lang=es) y elige **Nueva instalación**. Necesitas una cuenta de Cloudflare, su ID y un subdominio `workers.dev` configurado. Mantén **Personal** si vas a usar tus propios dispositivos. Elige **Multiusuario** para tener cuentas y bandejas independientes. Este modo requiere Workers Paid.

Autoriza la cuenta de destino y guarda la `MASTER_KEY` generada en tu gestor de contraseñas antes de confirmar. En modo multiusuario, selecciona **Abrir administración** después de publicar y usa la clave maestra para [crear la primera cuenta de administrador](/es/docs/accounts/#configura-la-primera-cuenta-de-administrador). Usa la URL raíz de la instancia para conectar dispositivos.

Si ya tienes la URL de una instancia, pasa a la configuración del dispositivo. Para desplegar desde un fork o configurar un dominio propio, consulta [Despliegue](/es/docs/deployment/). Si necesitas ayuda para instalar o actualizar, consulta [Instalador web](/es/docs/web-installer/).

## Conecta un dispositivo

Abre la URL de la instancia en el dispositivo que deba recibir notificaciones. En un iPhone o iPad con la versión 16.4 o posterior, añade la instancia a la pantalla de inicio desde Safari y ábrela desde el icono. Toca **Activar notificaciones**, concede el permiso y elige **Ajustes → Desarrollador → Enviar una notificación de prueba**.

En modo multiusuario, inicia sesión en la app receptora por separado del panel. Si se te pide vincular el dispositivo, [comprueba a quién pertenece](/es/docs/accounts/#vincula-o-transfiere-un-dispositivo-existente) primero.

El primer dispositivo se aprueba automáticamente. Si otro dispositivo queda pendiente, pide al administrador que lo apruebe en **Dispositivos** en `/admin`. Consulta [Configura tus dispositivos](/es/docs/devices/) para ver los detalles por navegador y plataforma.

## Envía desde un script

En el dispositivo receptor, abre **Ajustes → Desarrollador** y toca **Clave del dispositivo** para copiarla. Mantenla en privado. Guárdala en la variable de entorno `DEVICE_KEY` y sustituye el dominio del ejemplo por el de tu instancia. Este ejemplo solo envía a ese dispositivo.

```bash
curl --fail-with-body https://push.example.com/push \
  --data-urlencode "device_key=${DEVICE_KEY:?}" \
  --data-urlencode 'title=Hello from biubiubiu' \
  --data-urlencode 'body=Your first notification arrived.'
```

Comprueba que `data.sent` valga `1` y verifica que la notificación aparezca en el dispositivo y en su bandeja. Si no aparece, consulta [Solución de problemas](/es/docs/troubleshooting/).

Para enviar a varios destinatarios, consulta la [API JSON](/es/docs/api/#api-json). En modo multiusuario, un [token de envío personal](/es/docs/accounts/#envía-a-tus-propios-dispositivos) limita la entrega a tus propios dispositivos.

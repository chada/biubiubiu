export default {
  meta: {
    title: 'biubiubiu: Web Push autoalojado en Cloudflare',
    description:
      'Envía notificaciones push desde cualquier script, tarea cron, CI o agente de IA con una sola petición HTTP. Autoalojado en Cloudflare Workers y D1, compatible con Bark y con un servidor MCP para agentes de IA.',
  },
  nav: { features: 'Funciones', agents: 'Agentes de IA', bark: 'Bark', docs: 'Documentación', github: 'GitHub' },
  hero: {
    badge: 'Código abierto · MIT · funciona en Cloudflare',
    title: 'Notificaciones push desde cualquier sitio, <span class="accent">directas a tu móvil.</span>',
    lede:
      'biubiubiu es un servidor Web Push ligero y autoalojado sobre Cloudflare Workers y D1. Una petición HTTP desde un script, una tarea cron, tu CI o un agente de IA, y tu móvil vibra. Sin servidores que mantener ni apps nativas que instalar.',
    deploy: 'Desplegar en Cloudflare',
    github: 'Ver en GitHub',
    note: 'Se despliega en un minuto. Compatible con el plan gratuito.',
  },
  mock: {
    now: 'ahora',
    ago: 'hace 12 min',
    q_title: '¿Desplegar v2.3.1?',
    q_body: 'Staging en verde: 142 tests superados. ¿Pasamos a producción?',
    q_choices: ['Adelante', 'Esperar'],
    n_title: 'Claude ha terminado',
    n_body: 'Listo en biubiubiu. Te toca.',
    date: 'viernes, 16 de octubre',
  },
  send: {
    eyebrow: 'Una línea para enviar',
    title: 'Si puede hacer una petición HTTP, puede avisarte.',
    lede:
      'Para un aviso rápido basta con una clave de dispositivo en la URL. La API JSON añade tokens, grupos de dispositivos, Markdown, envíos programados, cifrado de extremo a extremo y preguntas con botones de respuesta.',
    c1: 'GET rápido con una clave de dispositivo',
    c2: 'JSON a todos los dispositivos, con un token de API',
    c3: 'Haz una pregunta y espera la respuesta',
  },
  features: {
    eyebrow: 'Funciones',
    title: 'Un servidor pequeño con todo lo necesario.',
    items: [
      { t: 'Todas las plataformas', d: 'iOS 16.4+ como app web en la pantalla de inicio, Android y navegadores de escritorio modernos. Sin tienda de apps.' },
      { t: 'Claves por dispositivo', d: 'Cada dispositivo tiene su propia clave revocable; tokens de API con permisos para scripts; una clave maestra para gestionarlo todo.' },
      { t: 'Destinos flexibles', d: 'Envía a todos, a un grupo de dispositivos o a dispositivos concretos.' },
      { t: 'Centro de mensajes', d: 'Cada push se archiva con Markdown, filtros por categoría, contador de no leídos y caducidad por TTL.' },
      { t: 'Actualización en el sitio', d: 'Reutiliza un <code>id</code> para actualizar una notificación en lugar de apilar otras nuevas. Ideal para el progreso de una build.' },
      { t: 'Envíos programados', d: 'Encola un mensaje con <code>scheduledAt</code>; un cron que corre cada minuto lo entrega a tiempo.' },
      { t: 'Cifrado de extremo a extremo', d: 'Cargas AES-CBC compatibles con Bark que se descifran en el dispositivo. El servidor solo ve texto cifrado.' },
      { t: 'Entrega fiable', d: 'Reintentos automáticos, limpieza de suscripciones caducadas, autorreparación de suscripciones y registros de entrega por dispositivo.' },
    ],
  },
  agents: {
    eyebrow: 'Hecho para agentes de IA',
    title: 'Aléjate de la terminal. Tu agente te avisará.',
    lede:
      'Los agentes de programación terminan, fallan o se atascan mientras estás en otra parte. biubiubiu les da una forma de avisarte, y a ti una forma de responder.',
    mcp_t: 'Servidor MCP',
    mcp_d: 'HTTP en streaming en <code>/mcp</code> da a cualquier cliente MCP la herramienta <code>send_notification</code>. Un solo comando lo añade a Claude Code.',
    ask_d: 'El agente envía una pregunta con botones de respuesta y espera. Pulsa uno en la pantalla de bloqueo y la llamada devuelve tu respuesta.',
    hooks_t: 'Skill y hooks',
    hooks_d: 'Una Agent Skill enseña al agente cuándo avisarte; los hooks de Claude Code te avisan en cada parada o petición de permiso.',
    cta: 'Configura tu agente',
  },
  bark: {
    eyebrow: 'Compatible con Bark',
    title: '¿Ya usas Bark? Conserva tus atajos.',
    body:
      'biubiubiu sigue el estilo de URL y API JSON de <a href="https://github.com/Finb/Bark">Bark</a>. Cambia la dirección del servidor y usa una clave de dispositivo de biubiubiu: tus clientes, Atajos de iOS y scripts siguen funcionando, ahora también en Android y escritorio.',
    tribute: 'biubiubiu se inspira en Bark y es un homenaje a él. Gracias, @Finb y a todos los colaboradores de Bark.',
    link: 'Endpoints compatibles con Bark',
  },
  accounts: {
    eyebrow: 'Opcional',
    title: 'Comparte un servidor con tu familia o tu equipo.',
    body: 'Activa el modo de cuentas y cada persona inicia sesión con correo y contraseña, y obtiene:',
    items: ['Invitaciones, para decidir quién entra', 'Sus propios dispositivos y bandeja de entrada', 'Tokens de envío personales para sus scripts', 'Restablecimiento de contraseña por push o correo'],
    note: 'El modo de cuentas requiere Workers Paid. El modo por defecto, con clave maestra, funciona en el plan gratuito.',
    link: 'Cómo funcionan las cuentas',
  },
  shots: {
    eyebrow: 'La app',
    title: 'Una bandeja de entrada en tu pantalla de inicio.',
    items: [
      { img: 'inbox', alt: 'La bandeja de entrada de biubiubiu con cinco mensajes filtrados por categoría', cap: 'Bandeja de entrada con filtros por categoría y no leídos' },
      { img: 'question', alt: 'Una pregunta de un agente con los botones Ship it, Hold y Roll back', cap: 'Una pregunta de un agente, respondida con un toque' },
      { img: 'markdown', alt: 'Un mensaje de CI en Markdown con una lista', cap: 'Mensajes en Markdown, actualizados en el sitio por id' },
    ],
  },
  deploy: {
    eyebrow: 'Empieza',
    title: 'Tu propio servidor push en tres pasos.',
    steps: [
      { t: 'Despliega', d: 'El botón copia el repositorio a tu GitHub o GitLab, crea la base de datos D1, aplica las migraciones y despliega el Worker.' },
      { t: 'Define una clave maestra', d: 'Rellena <code>MASTER_KEY</code>, tu contraseña de administrador (por ejemplo <code>openssl rand -base64 32</code>). Las claves VAPID se generan solas.' },
      { t: 'Ábrelo en tu móvil', d: 'Añade la app a la pantalla de inicio, permite las notificaciones y copia la clave del dispositivo. Envía tu primer biu.' },
    ],
    manual: '¿Prefieres la línea de comandos? Consulta el <a href="{deployment}">despliegue manual</a>.',
  },
  docs: {
    eyebrow: 'Documentación',
    title: 'Lee la documentación.',
    items: [
      { key: 'api', t: 'Referencia de la API', d: 'Autenticación, todos los endpoints y parámetros, MCP y cifrado.' },
      { key: 'deployment', t: 'Despliegue', d: 'Desarrollo local, secretos, D1, dominios propios y modo de cuentas.' },
      { key: 'agents', t: 'Agentes de IA', d: 'Configuración de MCP, la skill de avisos y los hooks de Claude Code.' },
      { key: 'platforms', t: 'Notas por plataforma', d: 'Configuración en iOS y los límites de Web Push.' },
    ],
    readme: 'Leer el README en español',
    note: 'La documentación detallada está en inglés.',
  },
  theme: { label: 'Tema', system: 'Sistema', light: 'Claro', dark: 'Oscuro' },
  footer: {
    license: 'Licencia MIT',
    language: 'Idioma',
    copy: 'Copiar',
    copied: 'Copiado',
  },
};

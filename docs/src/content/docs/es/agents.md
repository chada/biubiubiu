---
title: Usar biubiubiu con agentes de IA
description: Conecta el servidor MCP, instala la habilidad para agentes y responde a Claude Code desde el teléfono.
---

Los ejemplos usan `https://push.example.com`. Sustitúyelo por tu dominio.

## Credenciales

Crea un token de API con permiso `send` en **Tokens de API**. En modo multiusuario usa **Ajustes → Tokens de envío**. Guárdalo en `~/.config/biubiubiu/env`, ya que los agentes que se ejecutan en aplicaciones gráficas de escritorio no cargan `~/.zshrc`.

```bash
mkdir -p ~/.config/biubiubiu
cat > ~/.config/biubiubiu/env <<'EOF'
export BIUBIUBIU_URL="https://push.example.com"
export BIUBIUBIU_TOKEN="bb_…"
EOF
chmod 600 ~/.config/biubiubiu/env
```

*Si migras desde `BIUBIU_URL` y `BIUBIU_TOKEN`, ejecuta `perl -pi.bak -e 's/\bBIUBIU_/BIUBIUBIU_/g' ~/.config/biubiubiu/env ~/.claude/hooks/biubiubiu.sh`.*

## Servidor MCP

El endpoint es `/mcp` y usa Streamable HTTP. Añade el permiso `read` si el agente también necesita enumerar o buscar dispositivos o mensajes. Consulta la [referencia de la API](/es/docs/api/#mcp).

```bash
source ~/.config/biubiubiu/env
claude mcp add --transport http biubiubiu "${BIUBIUBIU_URL%/}/mcp" \
  --header "Authorization: Bearer $BIUBIUBIU_TOKEN"
```

### Responder a un agente desde el teléfono

Las notificaciones normales sin destino se difunden a todos los dispositivos autorizados. Se rechazan los destinos vacíos. Para preguntas usa un token personal o una clave de dispositivo. Los grupos y las listas de varias claves requieren `allowMultiple: true` (`allow_multiple: true` en MCP). Cuenta la primera respuesta válida.

`ask_human` envía opciones al teléfono y espera tu respuesta. Puedes usar `allow_text` para aceptar respuestas de texto libre. `get_answer` permite seguir esperando. En iOS, toca la notificación para responder dentro de la aplicación. Configura `require_passkey` con una lista de opciones o con `true` para que las aprobaciones de acciones destructivas requieran Face ID o Touch ID. Registra primero la llave en **Ajustes → Llaves de acceso**. Las preguntas que caducan o quedan sin respuesta nunca se consideran aprobadas.

## Habilidad para agentes

La habilidad [`skills/biubiubiu-notify`](https://github.com/chada/biubiubiu/blob/main/skills/biubiubiu-notify/SKILL.md) enseña al agente cuándo y cómo enviar notificaciones y cómo reemplazar avisos de estado usando `id`.

```bash
npx skills add chada/biubiubiu --skill biubiubiu-notify      # project
npx skills add chada/biubiubiu --skill biubiubiu-notify -g   # global
# or copy manually:
cp -r skills/biubiubiu-notify ~/.claude/skills/
```

## Hooks de Claude Code

Guarda el script como `~/.claude/hooks/biubiubiu.sh` y dale permiso de ejecución con `chmod +x`. Usa `jq` y `curl` para notificar los eventos `Stop` y `Notification`, reutilizando el mismo `id: "claude-$session"` en cada sesión.

```bash
#!/usr/bin/env bash
[ -f "$HOME/.config/biubiubiu/env" ] && . "$HOME/.config/biubiubiu/env"
[ -n "$BIUBIUBIU_URL" ] && [ -n "$BIUBIUBIU_TOKEN" ] || exit 0

input=$(cat)
event=$(jq -r '.hook_event_name' <<<"$input")
cwd=$(jq -r '.cwd' <<<"$input")
project=$(basename "$cwd")
session=$(jq -r '.session_id' <<<"$input")
transcript=$(jq -r '.transcript_path // empty' <<<"$input")
branch=$(git -C "$cwd" branch --show-current 2>/dev/null)
where=$project${branch:+ ($branch)}

prompt=""
if [ -f "$transcript" ]; then
  prompt=$(jq -rs '[.[] | select(.type=="user" and (.isMeta|not) and (.isSidechain|not))
    | .message.content
    | if type=="string" then . else (map(select(.type=="text").text) | join("\n")) end
    | select(length > 0 and (startswith("<") | not))] | last // ""' "$transcript" 2>/dev/null)
fi
squash() { jq -Rrs --argjson n "$1" 'gsub("\\s+"; " ") | ltrimstr(" ") | rtrimstr(" ")
  | if length > $n then .[:$n] + "…" else . end'; }
prompt=$(squash 80 <<<"$prompt")
plain() { sed -E 's/!?\[([^]]*)\]\([^)]*\)/\1/g; s/[`*]//g; s/^[[:space:]]*(#+|>|[-+]) //' | squash 240; }

markdown=""
case "$event" in
  Stop)
    reply=$(jq -r '.last_assistant_message // empty' <<<"$input")
    if [ -z "$reply" ] && [ -f "$transcript" ]; then
      reply=$(jq -rs '[.[] | select(.type=="assistant" and (.isSidechain|not))
        | .message.content[]? | select(.type=="text").text] | last // ""' "$transcript" 2>/dev/null)
    fi
    title="✅ Claude finished · $where"
    body=$(plain <<<"$reply")
    [ -n "$body" ] || body="Done in $project. Your turn."
    markdown=$reply
    level="active" ;;
  Notification)
    [ "$(jq -r '.notification_type // empty' <<<"$input")" = permission_prompt ] &&
      [ -n "$(ls "${TMPDIR:-/tmp}/biubiubiu-claude/$session" 2>/dev/null)" ] && exit 0
    title="🙋 Claude needs you · $where"
    body=$(jq -r '.message // "Waiting for your input."' <<<"$input")
    level="timeSensitive" ;;
  *) exit 0 ;;
esac

jq -n --arg title "$title" --arg subtitle "${prompt:+↳ $prompt}" --arg body "$body" \
  --arg markdown "$markdown" --arg group "$project" --arg id "claude-$session" --arg level "$level" \
  '{title: $title, body: $body, group: $group, id: $id, level: $level}
   + (if $subtitle != "" then {subtitle: $subtitle} else {} end)
   + (if $markdown != "" then {markdown: $markdown} else {} end)' |
  curl -sS --max-time 5 -o /dev/null -X POST "$BIUBIUBIU_URL/api/send" \
    -H "Authorization: Bearer $BIUBIUBIU_TOKEN" -H "Content-Type: application/json" --data-binary @- || true
exit 0
```

Registra el hook en `~/.claude/settings.json`.

```json
{
  "hooks": {
    "Stop": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu.sh" }] }],
    "Notification": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu.sh" }] }]
  }
}
```

Prueba el hook con `echo '{"hook_event_name":"Stop","cwd":"'"$PWD"'","session_id":"test"}' | ~/.claude/hooks/biubiubiu.sh`.

## Responder a Claude Code desde el teléfono

[`hooks/claude-code/biubiubiu-approve.sh`](https://github.com/chada/biubiubiu/blob/main/hooks/claude-code/biubiubiu-approve.sh) reenvía `PermissionRequest`, `AskUserQuestion` y `ExitPlanMode` al teléfono como [preguntas](/es/docs/api/#preguntas) tras `BIUBIUBIU_ASK_AFTER` segundos (por defecto, `10`). Cuenta la primera respuesta, ya sea en la terminal o en el teléfono, y se retira la solicitud del otro lado.

```bash
curl -fsSL https://raw.githubusercontent.com/chada/biubiubiu/main/hooks/claude-code/biubiubiu-approve.sh -o ~/.claude/hooks/biubiubiu-approve.sh
chmod +x ~/.claude/hooks/biubiubiu-approve.sh
```

Registra el hook en `~/.claude/settings.json`.

```json
{
  "hooks": {
    "PermissionRequest": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "timeout": 1900 }] }],
    "PostToolUse": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "async": true }] }],
    "PostToolUseFailure": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "async": true }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "async": true }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "async": true }] }],
    "SessionEnd": [{ "hooks": [{ "type": "command", "command": "~/.claude/hooks/biubiubiu-approve.sh", "async": true }] }]
  }
}
```

Puedes configurar estas variables de entorno opcionales en `~/.config/biubiubiu/env`.

| Variable | Valor predeterminado | Efecto |
| --- | --- | --- |
| `BIUBIUBIU_ASK_AFTER` | `10` | Segundos de espera antes de enviar el push. `0` lo envía de inmediato. |
| `BIUBIUBIU_ASK_TIMEOUT` | `1800` | Segundos de validez de la pregunta. Mantén el `timeout` del hook por encima de este valor. |
| `BIUBIUBIU_ASK_PASSKEY` | Sin configurar | Con `1`, **Allow** y **Allow always** requieren una llave de acceso. **Deny** sigue requiriendo un solo toque. |

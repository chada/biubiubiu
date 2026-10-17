import { type RouteConfig, index, layout, route } from "@react-router/dev/routes";

export default [
  // Mobile client: authenticated by this device's secret.
  layout("routes/client/layout.tsx", [
    index("routes/client/inbox.tsx"),
    route("me", "routes/client/me.tsx"),
    route("me/account", "routes/client/me-account.tsx"),
    route("me/muted", "routes/client/me-muted.tsx"),
    route("me/encryption", "routes/client/me-encryption.tsx"),
    route("me/passkeys", "routes/client/me-passkeys.tsx"),
    // The service worker opens this path when a notification is tapped.
    route("messages/:id", "routes/client/message.tsx"),
  ]),

  // Admin dashboard: gated by the admin session cookie (signed in with the master key).
  route("admin", "routes/admin/layout.tsx", [
    index("routes/admin/overview.tsx"),
    route("devices", "routes/admin/devices.tsx"),
    route("messages", "routes/admin/messages.tsx"),
    route("messages/:id", "routes/admin/message.tsx"),
    route("logs", "routes/admin/logs.tsx"),
    route("scheduled", "routes/admin/scheduled.tsx"),
    route("console", "routes/admin/console.tsx"),
    route("users", "routes/admin/users.tsx"),
    route("tokens", "routes/admin/tokens.tsx"),
    route("settings", "routes/admin/settings.tsx"),
  ]),

  // Accepting an invite (accounts mode): /join#<token>, or a code typed in.
  route("join", "routes/join.tsx"),
  // Password reset (accounts mode): /reset#<token> from a push or email, or a code typed in.
  route("reset", "routes/reset.tsx"),

  // Old URLs.
  route("messages", "routes/redirects.tsx", { id: "redirect-messages" }),
  route("activity", "routes/redirects.tsx", { id: "redirect-activity" }),
  route("devices", "routes/redirects.tsx", { id: "redirect-devices" }),
  route("settings", "routes/redirects.tsx", { id: "redirect-settings" }),
  route("send", "routes/redirects.tsx", { id: "redirect-send" }),
] satisfies RouteConfig;

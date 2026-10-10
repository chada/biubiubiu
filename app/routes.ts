import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("messages", "routes/messages.tsx"),
  route("messages/:id", "routes/message-detail.tsx"),
  route("activity", "routes/activity.tsx"),
  route("devices", "routes/devices.tsx"),
  route("send", "routes/send.tsx"),
  route("settings", "routes/settings.tsx"),
] satisfies RouteConfig;

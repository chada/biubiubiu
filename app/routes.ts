import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("messages", "routes/messages.tsx"),
  route("messages/:id", "routes/message-detail.tsx"),
  route("alerts", "routes/alerts.tsx"),
  route("send", "routes/send.tsx"),
] satisfies RouteConfig;

import { redirect } from "react-router";
import type { Route } from "./+types/redirects";

/** Old page URLs (bookmarks, notification links) mapped to their new homes. */
const REDIRECTS: Record<string, string> = {
  "/messages": "/",
  "/activity": "/admin/logs",
  "/devices": "/admin/devices",
  "/settings": "/me",
  "/send": "/",
};

export function loader({ request }: Route.LoaderArgs) {
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  return redirect(REDIRECTS[path] ?? "/");
}

import { useOutletContext } from "react-router";
import type { ApiMe } from "./types";
import type { ClientRequests } from "./client-requests";

import type { ClientStatus } from "./client-access";
export type { ClientStatus } from "./client-access";

/** State the client layout shares with the Inbox, Me and message pages. */
export interface ClientContext {
  status: ClientStatus;
  device: ApiMe | null;
  error: string;
  /** This device's unread count; drives the app badge. */
  unread: number;
  requests: ClientRequests;
  revision: number;
  handleAccessError: (error: unknown) => boolean;
  setDevice: (device: ApiMe) => void;
  refreshDevice: () => Promise<void>;
  /** Subscribes to push and registers this device. Throws on failure. */
  subscribe: () => Promise<void>;
}

/** Fills the viewport, so a page's primary action can sit in the bottom third. */
export const FULL_HEIGHT = {
  minHeight: "calc(100dvh - var(--top-edge) - max(1rem, env(safe-area-inset-bottom)))",
};

export function useClient(): ClientContext {
  return useOutletContext<ClientContext>();
}

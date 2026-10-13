import { useOutletContext } from "react-router";
import type { ApiMe } from "./types";

/**
 * loading: checking the push subscription and device; unsubscribed: no subscription or
 * device secret; pending: registered, waiting for approval; ready: approved;
 * error: the device could not be loaded (e.g. offline).
 */
export type ClientStatus = "loading" | "unsubscribed" | "pending" | "ready" | "error";

/** State the client layout shares with the Inbox, Send, Me and message pages. */
export interface ClientContext {
  status: ClientStatus;
  device: ApiMe | null;
  error: string;
  /** This device's unread count; drives the tab bar and the app badge. */
  unread: number;
  setUnread: (unread: number) => void;
  setDevice: (device: ApiMe) => void;
  refreshDevice: () => Promise<void>;
  /** Subscribes to push and registers this device. Throws on failure. */
  subscribe: () => Promise<void>;
}

/** Fills the space above the tab bar, so a page's primary action can sit in the bottom third. */
export const FULL_HEIGHT = {
  minHeight: "calc(100dvh - 6rem - env(safe-area-inset-top) - env(safe-area-inset-bottom))",
};

export function useClient(): ClientContext {
  return useOutletContext<ClientContext>();
}

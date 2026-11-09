import { useOutletContext } from "react-router";
import type { ApiMe } from "./types";
import type { ClientRequests } from "./client-requests";

/**
 * loading: checking the push subscription and device; unsubscribed: no subscription or
 * device secret; pending: registered, waiting for approval; ready: approved;
 * locked: accounts mode, and the inbox needs this device's owner signed in (see
 * device.account); error: the device could not be loaded (e.g. offline).
 */
export type ClientStatus = "loading" | "unsubscribed" | "pending" | "locked" | "ready" | "error";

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

import type { DeviceApproval } from "./device-approval";
export interface ApiMessage {
  id: string;
  notif_id: string | null;
  title: string;
  subtitle: string;
  body: string;
  body_type: string;
  url: string | null;
  group_name: string;
  icon: string | null;
  image: string | null;
  level: string;
  badge: number | null;
  copy_text: string | null;
  encrypted: number;
  ciphertext: string | null;
  iv: string | null;
  created_at: number;
  read: number;
  /** JSON array of answer buttons when the message is a question. */
  choices?: string | null;
  /** 1 when the question also takes a typed answer. */
  allow_text?: number;
  /** JSON array of choices that count only with a passkey. */
  passkey_choices?: string | null;
  /** 1 when a typed answer needs a passkey. */
  passkey_text?: number;
  /** 1 when the answer was confirmed with a passkey. */
  answer_verified?: number;
  answer?: string | null;
  answered_at?: number | null;
  answered_by?: string | null;
  /** A question cannot be answered after this time. */
  deadline_at?: number | null;
  /** Event metadata is absent for encrypted messages. */
  source?: string | null;
  severity?: EventSeverity | null;
  fingerprint?: string | null;
  /** Serialized JSON object, not a parsed object. */
  data?: string | null;
  silenced?: number;
  /** Present on repeat-group representatives only. */
  aggregation?: { count: number; first_seen: number; last_seen: number };
}

export const EVENT_SEVERITIES = ["info", "success", "warning", "error", "critical"] as const;
export type EventSeverity = (typeof EVENT_SEVERITIES)[number];

export type EventSilenceField = "source" | "fingerprint" | "severity";

export interface EventSilenceRule {
  id: string;
  field: EventSilenceField;
  value: string;
  source: string | null;
  created_at: number;
}

export interface ApiDevice {
  id: string;
  name: string;
  deviceKey: string;
  /** The first of `groups`, kept for older clients. */
  group: string;
  /** Device groups (admin-managed), sorted by name. */
  groups: string[];
  mutedGroups: string[];
  userId: string | null;
  ownerId?: string | null;
  /** Accounts mode only. */
  owner?: { id: string; email: string; name: string } | null;
  platform: string;
  disabled: boolean;
  approval?: DeviceApproval;
  /** Admin list only: true while awaiting approval (not when an admin disabled it). `approval` is authoritative. */
  pending: boolean;
  createdAt: number;
  updatedAt: number;
  lastSeenAt: number | null;
}

/** An admin-managed device group, the target of `toGroup`. */
export interface ApiGroup {
  id: number;
  name: string;
  /** The group new devices join; it can be renamed but not deleted. */
  isDefault: boolean;
  deviceCount: number;
  createdAt: number;
}

export interface ApiLog {
  id: number;
  message_id: string | null;
  device_id: string | null;
  device_name: string | null;
  title: string | null;
  status: "sent" | "failed" | "skipped" | string;
  http_status: number | null;
  error: string | null;
  created_at: number;
  message_title: string | null;
  message_group: string | null;
}

/** Accounts mode: who is signed in on this browser, and whether they own this device. */
export interface ApiMeAccount {
  userId?: string;
  signedIn: boolean;
  owner: "you" | "other" | "none";
  email?: string;
  name?: string;
}

/** This device as seen by itself (`GET /api/me`). */
export interface ApiMe {
  claimVersion?: number;
  /** Only in accounts mode. */
  account?: ApiMeAccount;
  id: string;
  name: string;
  deviceKey: string;
  group: string;
  groups: string[];
  mutedGroups: string[];
  approval?: DeviceApproval;
  /** Legacy "not active" flag (pending or disabled); `approval` is authoritative. */
  pending: boolean;
  platform: string;
  createdAt: number;
  lastSeenAt: number | null;
}

export interface ApiMessageList {
  messages: ApiMessage[];
  /** Pass back as `cursor` for the next, older page; null on the last page. */
  nextCursor: string | null;
  groups: string[];
  unread: number;
}

export interface ApiScheduled {
  id: string;
  scheduledAt: number;
  status: "pending" | "sending" | "sent" | "failed" | "canceled" | string;
  createdAt: number;
  sentAt: number | null;
  error: string | null;
  payload: {
    input?: { title?: string; body?: string; group?: string };
    target?: { deviceKeys?: string[]; toGroup?: string; userId?: string };
  } | null;
}

export type ApiTokenScope = "notify" | "send" | "read" | "admin";

/** An API token as listed by `GET /api/admin/tokens`; the plain token is shown only at creation. */
export interface ApiToken {
  id: string;
  name: string;
  scopes: ApiTokenScope[];
  expiresAt?: number | null;
  /** A personal token's account (accounts mode); null for an instance token. */
  ownerId?: string | null;
  owner?: { email: string; name: string } | null;
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
}

export type AccountRole = "admin" | "user";

export interface AccountUser {
  id: string;
  email: string;
  name: string;
  role: AccountRole;
  banned: boolean;
  createdAt: number;
  deviceCount: number;
}

export interface AccountInvite {
  id: string;
  email: string;
  role: AccountRole;
  createdAt: number;
  expiresAt: number;
}

/** One of the signed-in account's devices. */
export interface OwnDevice {
  id: string;
  name: string;
  group: string;
  mutedGroups: string[];
  approval?: DeviceApproval;
  /** Legacy "not active" flag (pending or disabled); `approval` is authoritative. */
  pending: boolean;
  platform: string;
  createdAt: number;
  lastSeenAt: number | null;
}

/** A personal send token, as its owner sees it. */
export interface PersonalToken {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
}

import type { QuestionWaiter } from './waiter';

export interface Env {
  DB: D1Database;
  /** Wakes calls waiting for a question's answer; without it they poll D1. */
  QUESTION_WAITER?: DurableObjectNamespace<QuestionWaiter>;
  /** Optional: without both VAPID keys a pair is generated on first use and kept in D1. */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  MASTER_KEY: string;
  ADMIN_CONTACT?: string;
  /** "accounts" turns on user accounts (Workers Paid); unset or "master" keeps master-key admin. */
  AUTH_MODE?: string;
  /** PBKDF2 iterations for new password hashes; default and maximum 100000. */
  PASSWORD_ITERATIONS?: string;
  /** "true" lets new devices receive pushes without approval. */
  OPEN_REGISTRATION?: string;
  PUSH_ALLOWED_HOSTS?: string;
  /** Days to keep delivery logs and finished scheduled pushes; default 30, "0" keeps them forever. */
  RETENTION_DAYS?: string;
  /** Days without activity after which a device is deleted; default 30, "0" keeps them forever. */
  DEVICE_INACTIVE_DAYS?: string;
  /** Comma-separated origins allowed to call the public CORS endpoints; unset means `*`. */
  CORS_ORIGINS?: string;
  /** Failed-authentication limiter, keyed by client IP. Optional so a missing binding fails open. */
  AUTH_LIMITER?: RateLimit;
  /** Send limiter, keyed by credential hash or Bark device key. */
  SEND_LIMITER?: RateLimit;
  /** Account credential checks (sign-in, bootstrap, invites), keyed by IP and by email. */
  ACCOUNT_LIMITER?: RateLimit;
  /** Password-reset requests per email, so nobody can flood a user's devices or inbox. */
  RECOVERY_LIMITER?: RateLimit;
  /** Optional Cloudflare Email Service binding for invites and password resets. */
  EMAIL?: SendEmail;
  /** Sender address for EMAIL, on a domain onboarded to Email Sending. */
  EMAIL_FROM?: string;
}

export type Scope = 'notify' | 'send' | 'read' | 'admin';

export interface ApiTokenRow {
  id: string;
  name: string;
  /** sha256 hex of the plain token; never leaves the server. */
  token_hash: string;
  /** JSON array of scopes. */
  scopes: string;
  created_at: number;
  last_used_at: number | null;
  expires_at?: number | null;
  revoked_at: number | null;
  /** Null for an instance token; the owning account for a personal (send-only) token. */
  owner_id: string | null;
}

export interface DeviceRow {
  id: string;
  device_key: string;
  name: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  muted_groups: string;
  user_id: string | null;
  platform: string;
  /** 0 = active, DEVICE_PENDING = waiting for approval, DEVICE_DISABLED = disabled by an admin. */
  disabled: number;
  claim_version: number;
  notification_version: string;
  notification_identity: string;
  created_at: number;
  updated_at: number;
  last_seen_at: number | null;
  /** sha256 hex of the device secret; never leaves the server. */
  secret_hash: string | null;
  /** The account that owns this device (accounts mode). Changed only by an explicit claim or an admin. */
  owner_id: string | null;
  /** sha256 hex of the browser's install cookie (see workers/install.ts); never leaves the server. */
  install_hash: string | null;
  push_session_id?: string | null;
}

/** An admin-managed device group (the target of `toGroup`). */
export interface GroupRow {
  id: number;
  name: string;
  created_at: number;
}

export interface MessageRow {
  id: string;
  replacement_scope?: string | null;
  notif_id: string | null;
  source: string | null;
  severity: string | null;
  fingerprint: string | null;
  /** Serialized JSON object, as with choices. */
  data: string | null;
  event_owner: string;
  silenced: number;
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
  action: string | null;
  is_archive: number;
  encrypted: number;
  ciphertext: string | null;
  iv: string | null;
  ttl_seconds: number | null;
  created_at: number;
  expires_at: number | null;
  read: number;
  /** JSON array of answer buttons, or null for a plain message. */
  choices: string | null;
  answer: string | null;
  answered_at: number | null;
  answered_by: string | null;
  /** A question cannot be answered after this time. */
  deadline_at: number | null;
  /** When other devices were told the question is answered or expired. */
  closed_at: number | null;
  asked_by: string | null;
  /** 1 when the question also takes a typed answer. */
  allow_text: number;
  /** JSON array of choices that count only with a passkey; null when none do. */
  passkey_choices: string | null;
  /** 1 when a typed answer needs a passkey. */
  passkey_text: number;
  /** 1 when the answer was confirmed with a passkey. */
  answer_verified: number;
}

export interface PushLogRow {
  id: number;
  message_id: string | null;
  device_id: string | null;
  device_name: string | null;
  /** The message title when sent; null for encrypted messages. Outlives the message. */
  title: string | null;
  status: string;
  http_status: number | null;
  error: string | null;
  created_at: number;
  /** When this device opened the message (per-device read state). */
  read_at: number | null;
  /** 1 when this device removed the message from its inbox. */
  hidden: number;
}

export interface ScheduledRow {
  id: string;
  payload: string;
  scheduled_at: number;
  status: string;
  created_at: number;
  sent_at: number | null;
  error: string | null;
}

export type MessageLevel = 'active' | 'timeSensitive' | 'passive' | 'critical';

/** Normalized message content, independent of transport (JSON API or Bark params). */
export interface MessageInput {
  title: string;
  subtitle: string;
  body: string;
  source?: string;
  severity?: import('./event-metadata').EventSeverity;
  fingerprint?: string;
  /** Serialized, redacted JSON object. */
  data?: string;
  markdown: boolean;
  url?: string;
  /** Display group (Bark `group`). */
  group: string;
  icon?: string;
  image?: string;
  level: MessageLevel;
  badge?: number;
  copy?: string;
  action?: string;
  /** Bark `id`: replaces previous notification/history entry with the same id. */
  notifId?: string;
  /** Scoped browser notification tag, persisted across retries. */
  wireId?: string;
  isArchive: boolean;
  /** History retention in seconds. */
  ttl?: number;
  ciphertext?: string;
  iv?: string;
  /** Bark `delete=1`: delete the notification/history entry identified by notifId. */
  delete?: boolean;
  /** Answer buttons: the message becomes a question the recipient answers from the notification or inbox. */
  choices?: string[];
  /** Seconds after delivery that a question stays answerable; set whenever `choices` is. */
  answerWithin?: number;
  /** The question also takes a typed answer; `choices` may then be empty. */
  allowText?: boolean;
  /** Set on a high-risk question: the choices that count only with a passkey (may be empty). */
  passkeyChoices?: string[];
  /** A typed answer to this question counts only with a passkey. */
  passkeyText?: boolean;
  /** Set by the server, never from the request: who asked, so only they can read the answer. */
  askedBy?: string;
  /** Critical only: seconds between re-alerts until the message is acknowledged. */
  retry?: number;
  /** Seconds after delivery that re-alerts stop; set whenever `retry` is. */
  expire?: number;
  /** Set by the server, never from the request: the send limiter key re-alerts count against. */
  rateKey?: string;
}

/** Who should receive a message. */
export interface SendTarget {
  /** Server-only authorization and frozen membership for deferred work. */
  sender?: string;
  identities?: string[];
  allowMultiple?: boolean;
  /** Specific device keys. */
  deviceKeys?: string[];
  /** Devices in this device group (by name). */
  toGroup?: string;
  /** Devices owned by this client-generated user id. */
  userId?: string;
  /**
   * Narrows any target to this account's devices (a personal token's sends). Set only from
   * the authenticated principal, never from request parameters.
   */
  ownerScope?: string;
}

/** Payload pushed to the service worker. */
export interface PushPayload {
  title: string;
  body: string;
  subtitle?: string;
  url?: string;
  group?: string;
  badge?: number;
  id?: string;
  copy?: string;
  icon?: string;
  image?: string;
  level?: string;
  action?: string;
  ciphertext?: string;
  iv?: string;
  /** Message center id, set when the message was archived. */
  messageId?: string;
  /**
   * `delete` asks the SW to close the matching notification instead of showing one;
   * `question-closed` replaces a question's notification once it is answered or expired.
   */
  type?: 'delete' | 'question-closed';
  /** Answer buttons, shown as notification actions where the platform supports them. */
  choices?: string[];
  /** The question also takes a typed answer: the SW adds a Reply button that opens the app. */
  allowText?: boolean;
  /** Choices that need a passkey: the SW shows them in the app, not as notification buttons. */
  passkeyChoices?: string[];
  /** A typed answer needs a passkey. */
  passkeyText?: boolean;
  /** `question-closed`: the answer, or absent when the question expired unanswered. */
  answer?: string;
  /** `question-closed`: the device that answered. */
  answeredBy?: string;
  /** Re-alerted until acknowledged: tapping the notification marks the message read. */
  ack?: boolean;
}

export interface DeliveryResult {
  messageId: string | null;
  sent: number;
  failed: number;
  skipped: number;
  total: number;
}

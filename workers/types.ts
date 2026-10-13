export interface Env {
  DB: D1Database;
  /** Legacy KV store, kept for the one-time import of pre-D1 subscriptions. */
  SUBSCRIPTIONS?: KVNamespace;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  MASTER_KEY: string;
  ADMIN_CONTACT?: string;
  /** "true" lets new devices receive pushes without approval. */
  OPEN_REGISTRATION?: string;
}

export interface DeviceRow {
  id: string;
  device_key: string;
  name: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  group_name: string;
  tags: string;
  muted_groups: string;
  user_id: string | null;
  platform: string;
  disabled: number;
  created_at: number;
  updated_at: number;
  last_seen_at: number | null;
  /** sha256 hex of the device secret; never leaves the server. */
  secret_hash: string | null;
}

export interface MessageRow {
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
  action: string | null;
  is_archive: number;
  encrypted: number;
  ciphertext: string | null;
  iv: string | null;
  ttl_seconds: number | null;
  created_at: number;
  expires_at: number | null;
  read: number;
}

export interface PushLogRow {
  id: number;
  message_id: string | null;
  device_id: string | null;
  device_name: string | null;
  status: string;
  http_status: number | null;
  error: string | null;
  created_at: number;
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
  isArchive: boolean;
  /** History retention in seconds. */
  ttl?: number;
  ciphertext?: string;
  iv?: string;
  /** Bark `delete=1`: delete the notification/history entry identified by notifId. */
  delete?: boolean;
}

/** Who should receive a message. */
export interface SendTarget {
  /** Specific device keys. */
  deviceKeys?: string[];
  /** Devices in this subscription group. */
  toGroup?: string;
  /** Devices owned by this client-generated user id. */
  userId?: string;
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
  /** `delete` asks the SW to close the matching notification instead of showing one. */
  type?: 'delete';
}

export interface DeliveryResult {
  messageId: string | null;
  sent: number;
  failed: number;
  skipped: number;
  total: number;
}

export const RESERVED_FIRST_SEGMENTS = new Set([
  '',
  'api',
  'mcp',
  'messages',
  'send',
  'devices',
  'settings',
  'activity',
  'alerts',
  'push',
  'assets',
  'favicon.ico',
  'icon-192.svg',
  'icon-512.svg',
  'manifest.json',
  'sw.js',
  'apple-touch-icon.png',
  'robots.txt',
]);

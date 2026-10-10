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
}

export interface ApiDevice {
  id: string;
  name: string;
  deviceKey: string;
  group: string;
  tags: string[];
  mutedGroups: string[];
  userId: string | null;
  platform: string;
  disabled: boolean;
  createdAt: number;
  updatedAt: number;
  lastSeenAt: number | null;
}

export interface ApiLog {
  id: number;
  message_id: string | null;
  device_id: string | null;
  device_name: string | null;
  status: "sent" | "failed" | "skipped" | string;
  http_status: number | null;
  error: string | null;
  created_at: number;
  message_title: string | null;
  message_group: string | null;
}

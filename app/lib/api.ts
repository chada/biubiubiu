const MASTER_KEY_STORAGE = "pwa-push-master-key";

export function getMasterKey(): string {
  if (typeof localStorage === "undefined") return "";
  return localStorage.getItem(MASTER_KEY_STORAGE) ?? "";
}

export function setMasterKey(key: string): void {
  localStorage.setItem(MASTER_KEY_STORAGE, key.trim());
}

export function clearMasterKey(): void {
  localStorage.removeItem(MASTER_KEY_STORAGE);
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const key = getMasterKey();
  if (key) headers.set("Authorization", `Bearer ${key}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  return fetch(path, { ...init, headers });
}

export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await apiFetch(path, init);
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (HTTP ${res.status})`);
  }
  return data;
}

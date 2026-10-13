// localStorage keys used the "pwa-push-" prefix before the project was renamed
// to biubiubiu. Values are moved over the first time a key is read.
const PREFIX = "biubiubiu-";
const LEGACY_PREFIX = "pwa-push-";

export function storageKey(name: string): string {
  if (typeof localStorage === "undefined") return PREFIX + name;
  const key = PREFIX + name;
  const legacyKey = LEGACY_PREFIX + name;
  try {
    const legacy = localStorage.getItem(legacyKey);
    if (legacy !== null) {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, legacy);
      localStorage.removeItem(legacyKey);
    }
  } catch {
    // Storage unavailable (private mode etc.); callers handle failures themselves.
  }
  return key;
}

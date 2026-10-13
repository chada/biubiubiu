// Namespaced localStorage key, e.g. "biubiubiu-device-secret".
export function storageKey(name: string): string {
  return "biubiubiu-" + name;
}

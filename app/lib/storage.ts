// Namespaced localStorage key, e.g. "biubiubiu-master-key".
export function storageKey(name: string): string {
  return "biubiubiu-" + name;
}

import { env } from "cloudflare:test";
import { createGroup, getGroupByName, setDeviceGroups } from "../workers/store";

/** Puts a device in exactly these groups, creating any that don't exist (what an admin would do). */
export async function putInGroups(deviceId: string, names: string[]): Promise<void> {
  const ids: number[] = [];
  for (const name of names) {
    const group = (await getGroupByName(env.DB, name)) ?? (await createGroup(env.DB, name));
    ids.push(group!.id);
  }
  await setDeviceGroups(env.DB, deviceId, ids);
}

/** Drops every group but `default` (memberships go with them by cascade). */
export async function resetGroups(): Promise<void> {
  await env.DB.prepare("DELETE FROM groups WHERE id != 1").run();
}

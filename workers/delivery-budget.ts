import type { DeviceRow, SendTarget } from './types';

export class DeliveryLimitError extends Error {
  constructor() {
    super('Delivery quota exceeded');
    console.warn('Delivery quota exceeded');
  }
}

// Reserve the entire fan-out in one write. If a bucket is exhausted no other
// bucket is charged, and an approval is never silently sent to a subset.
export async function reserveDelivery(db: D1Database, target: SendTarget, devices: DeviceRow[]) {
  if (!devices.length) return;
  const charges: [string, number, number][] = devices.map(d => ['device:' + d.id, 1, 30]);
  if (target.ownerScope) charges.push(['owner:' + target.ownerScope, devices.length, 120]);
  else if (target.sender) charges.push(['sender:' + target.sender, devices.length, 600]);
  const minute = Math.floor(Date.now() / 60000);
  const result = await db.prepare(`WITH charges AS MATERIALIZED (
      SELECT value ->> 0 AS key, value ->> 1 AS cost, value ->> 2 AS cap FROM json_each(?)
    ), totals AS MATERIALIZED (
      SELECT c.key, c.cap, c.cost + coalesce(b.used,0) AS total FROM charges c
      LEFT JOIN delivery_budgets b ON b.bucket = c.key AND b.minute = ?
    )
    INSERT OR REPLACE INTO delivery_budgets (bucket,minute,used)
    SELECT key, ?, total FROM totals WHERE NOT EXISTS (SELECT 1 FROM totals WHERE total > cap)
    RETURNING 1`).bind(JSON.stringify(charges), minute, minute).all();
  if (!result.results.length) throw new DeliveryLimitError();
}

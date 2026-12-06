/** How much browser storage the library uses, and whether a new import fits. */

export interface StorageUse {
  usage: number;
  quota: number;
}

/** Warn when this share of the browser's quota is used. */
export const WARN_AT = 0.8;
/** Keep this much free so the browser never hits the hard limit mid-write. */
export const HEADROOM_BYTES = 50 * 1024 * 1024;

export async function estimateStorage(): Promise<StorageUse | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    return e && typeof e.usage === "number" && typeof e.quota === "number" && e.quota > 0 ? { usage: e.usage, quota: e.quota } : null;
  } catch {
    return null;
  }
}

export type RoomCheck = { ok: true; nearlyFull: boolean } | { ok: false; needed: number; available: number };

/** Whether `incomingBytes` more fit, leaving headroom. Unknown quota is treated as fitting. */
export function checkRoom(use: StorageUse | null, incomingBytes: number): RoomCheck {
  if (!use) return { ok: true, nearlyFull: false };
  const available = Math.max(0, use.quota - use.usage - HEADROOM_BYTES);
  if (incomingBytes > available) return { ok: false, needed: incomingBytes, available };
  return { ok: true, nearlyFull: (use.usage + incomingBytes) / use.quota >= WARN_AT };
}

export function isNearlyFull(use: StorageUse | null): boolean {
  return !!use && use.usage / use.quota >= WARN_AT;
}

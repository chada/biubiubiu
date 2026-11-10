import { deviceApproval } from "./device-approval";
import { getDeviceSecret } from "./api";
import type { ApiMe } from "./types";

/** One coordinator per mounted client layout, shared by its unread, list and detail reads. */
export class ClientRequests {
  private revision = 0;
  private access = 0;
  private check = 0;
  private identity: string | null = null;
  private credential = "";
  private confirmed = false;
  private unreadRequest = 0;
  private write = 0;
  private pendingWrites = new Map<number, number>();
  // Not a React id: history state can survive a server-rendered page reload.
  private readonly namespace = Array.from(crypto.getRandomValues(new Uint32Array(4)), (word) => word.toString(16)).join("-");
  private checkingAccess = false;
  private listeners = new Set<() => void>();

  constructor(private readonly setUnread: (value: number) => void) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  getSnapshot = () => this.revision;
  get checking() { return this.checkingAccess; }
  get verified() { return this.confirmed && !this.checkingAccess && this.credential === getDeviceSecret(); }
  get blocked() { return !this.verified || (this.pendingWrites.get(this.access) ?? 0) > 0; }
  /** Opaque per-access key for deferred UI state; never includes credentials. */
  get scopeKey() { return `${this.namespace}:${this.access}`; }

  private change() {
    this.revision++;
    this.unreadRequest++;
    for (const listener of this.listeners) listener();
  }

  /** A pushed server-side change invalidates every reader, including layout unread. */
  invalidateReads() { this.change(); }

  private scope() {
    const access = this.access;
    const secret = getDeviceSecret();
    return () => access === this.access && secret === getDeviceSecret();
  }

  invalidateAccess() {
    this.access++;
    this.check++;
    this.identity = null;
    this.confirmed = false;
    this.checkingAccess = false;
    this.change();
  }

  beginAccess() {
    const check = ++this.check;
    this.checkingAccess = true;
    this.confirmed = false;
    this.change();
    const current = () => check === this.check;
    return {
      current,
      confirm: (device: ApiMe | null) => {
        if (!current()) return;
        const credential = getDeviceSecret();
        const identity = device && JSON.stringify([
          credential, device.id, deviceApproval(device),
          device.account?.signedIn, device.account?.userId ?? device.account?.email, device.account?.owner,
        ]);
        // Refreshing reads is not an identity change. Successful writes survive a
        // same-identity check, but never a confirmed device/account/access change.
        if (identity !== this.identity) {
          this.access++;
          this.setUnread(0);
        }
        this.identity = identity;
        this.credential = credential;
        this.confirmed = device !== null;
      },
      finish: () => {
        if (!current()) return;
        this.checkingAccess = false;
        this.change();
      },
    };
  }

  read(withUnread = false) {
    const scope = this.scope();
    const revision = this.revision;
    const unreadRequest = withUnread ? ++this.unreadRequest : this.unreadRequest;
    const current = () => scope() && revision === this.revision && !this.blocked;
    return {
      current,
      unread: (value: number) => {
        if (current() && unreadRequest === this.unreadRequest) this.setUnread(value);
      },
    };
  }

  /** Capture intent without blocking reads while Undo or a native passkey sheet is open. */
  captureAccess() {
    const scope = this.scope();
    const current = () => scope() && this.verified;
    return {
      current,
      commit: async (apply: () => void) => {
        while (scope() && this.checkingAccess) {
          await new Promise<void>((resolve) => {
            const unsubscribe = this.subscribe(() => { unsubscribe(); resolve(); });
          });
        }
        if (current()) apply();
      },
    };
  }

  beginWrite() {
    if (!this.verified) return null;
    const access = this.access;
    const intent = this.captureAccess();
    const write = ++this.write;
    this.pendingWrites.set(access, (this.pendingWrites.get(access) ?? 0) + 1);
    // Invalidate reads at BOTH boundaries: reads issued during a write are stale too.
    this.change();
    let finished = false;
    return {
      commit: intent.commit,
      finish: (unread?: number) => {
        if (finished) return;
        finished = true;
        const remaining = (this.pendingWrites.get(access) ?? 1) - 1;
        if (remaining) this.pendingWrites.set(access, remaining);
        else this.pendingWrites.delete(access);
        // An obsolete account's request must not invalidate the new account's reads.
        if (access !== this.access) return;
        this.change();
        if (intent.current() && write === this.write && remaining === 0 && unread !== undefined) {
          this.setUnread(unread);
        }
      },
    };
  }
}

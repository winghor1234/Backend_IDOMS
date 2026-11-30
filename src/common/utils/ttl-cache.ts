/**
 * A short-TTL, in-process cache for an expensive-to-recompute value.
 *
 * In-process on purpose, not Redis-backed: `REDIS_URL` unset is a supported configuration (dev
 * and CI run that way), so a cache that needs Redis would be a cache that silently does nothing
 * most of the time. This is the same hand-rolled TTL map the access library uses for session
 * liveness, including the wholesale clear rather than LRU bookkeeping: entries are cheap to
 * recompute and the map is bounded by design.
 *
 * Extracted from `usage.service.ts`, the original caller — see it for the reference usage.
 */
export class TtlCache<T> {
  private readonly map = new Map<string, { value: T; expiresAt: number }>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 500,
  ) {}

  get(key: string): T | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: T): void {
    if (this.map.size >= this.maxEntries) this.map.clear();
    this.map.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }

  clear(): void {
    this.map.clear();
  }
}

/**
 * Pluggable store interface for webhook replay protection / deduplication.
 * Implement this interface with Redis, Postgres, or DynamoDB in multi-instance production deployments.
 */
export interface IdempotencyStore {
  has(key: string): Promise<boolean> | boolean;
  set(key: string, ttlMs?: number): Promise<void> | void;
}

interface CacheEntry {
  expiresAt: number;
}

/**
 * In-memory TTL idempotency store suitable for single-instance deployments and testing.
 * For horizontally scaled production apps, pass a Redis-backed IdempotencyStore.
 */
export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly entries: Map<string, CacheEntry> = new Map();
  private readonly defaultTtlMs: number;
  private readonly maxEntries: number;

  constructor(options?: { defaultTtlMs?: number; maxEntries?: number }) {
    this.defaultTtlMs = options?.defaultTtlMs ?? 24 * 60 * 60 * 1000; // 24 hours
    this.maxEntries = options?.maxEntries ?? 10000;
  }

  has(key: string): boolean {
    const entry = this.entries.get(key);
    if (!entry) {
      return false;
    }
    if (Date.now() > entry.expiresAt) {
      this.entries.delete(key);
      return false;
    }
    return true;
  }

  set(key: string, ttlMs?: number): void {
    if (this.entries.size >= this.maxEntries) {
      this.evictExpired();
      if (this.entries.size >= this.maxEntries) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey !== undefined) {
          this.entries.delete(oldestKey);
        }
      }
    }
    this.entries.set(key, { expiresAt: Date.now() + (ttlMs ?? this.defaultTtlMs) });
  }

  size(): number {
    this.evictExpired();
    return this.entries.size;
  }

  private evictExpired(): void {
    const now = Date.now();
    for (const [key, entry] of this.entries) {
      if (now > entry.expiresAt) {
        this.entries.delete(key);
      }
    }
  }
}

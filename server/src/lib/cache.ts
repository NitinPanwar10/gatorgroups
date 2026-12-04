import { Redis } from 'ioredis';
import { logger } from './logger.js';
import { cacheLookups } from './metrics.js';

/**
 * A tiny cache interface with two implementations:
 *  - RedisCache: shared across server instances (production)
 *  - MemoryCache: per-process fallback so the app runs without Redis (dev, tests)
 *
 * Values are JSON-serialised. Keys are namespaced like "reviews:summary:<courseId>",
 * so a whole family can be invalidated with delPrefix("reviews:summary:").
 */
export interface Cache {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
  delPrefix(prefix: string): Promise<void>;
  close(): Promise<void>;
}

export class MemoryCache implements Cache {
  private store = new Map<string, { value: string; expiresAt: number }>();

  async get<T>(key: string): Promise<T | null> {
    const hit = this.store.get(key);
    if (!hit) return null;
    if (Date.now() > hit.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return JSON.parse(hit.value) as T;
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    this.store.set(key, { value: JSON.stringify(value), expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async delPrefix(prefix: string): Promise<void> {
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) this.store.delete(key);
    }
  }

  async close(): Promise<void> {
    this.store.clear();
  }
}

export class RedisCache implements Cache {
  constructor(
    private redis: Redis,
    private namespace = 'gg:',
  ) {}

  async get<T>(key: string): Promise<T | null> {
    const raw = await this.redis.get(this.namespace + key);
    return raw ? (JSON.parse(raw) as T) : null;
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    await this.redis.set(this.namespace + key, JSON.stringify(value), 'EX', ttlSeconds);
  }

  async del(key: string): Promise<void> {
    await this.redis.del(this.namespace + key);
  }

  /** Uses SCAN (not KEYS) so it never blocks Redis on a large keyspace. */
  async delPrefix(prefix: string): Promise<void> {
    let cursor = '0';
    do {
      const [next, keys] = await this.redis.scan(cursor, 'MATCH', `${this.namespace}${prefix}*`, 'COUNT', 200);
      cursor = next;
      if (keys.length) await this.redis.del(...keys);
    } while (cursor !== '0');
  }

  async close(): Promise<void> {
    await this.redis.quit();
  }
}

/** Get-or-compute helper. A cache failure never breaks the request; it just falls through. */
export async function cached<T>(cache: Cache, key: string, ttlSeconds: number, compute: () => Promise<T>): Promise<T> {
  // "reviews:summary:<id>" -> family "reviews:summary", so the metric has few labels.
  const family = key.split(':').slice(0, 2).join(':');
  try {
    const hit = await cache.get<T>(key);
    if (hit !== null) {
      cacheLookups.inc({ family, result: 'hit' });
      return hit;
    }
  } catch (err) {
    logger.warn({ err, key }, 'cache read failed');
  }
  cacheLookups.inc({ family, result: 'miss' });
  const value = await compute();
  try {
    await cache.set(key, value, ttlSeconds);
  } catch (err) {
    logger.warn({ err, key }, 'cache write failed');
  }
  return value;
}

/** Invalidate without letting a cache outage fail a write request. */
export async function safeInvalidate(fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    logger.warn({ err }, 'cache invalidate failed');
  }
}

export function createCache(redisUrl?: string): Cache {
  if (!redisUrl) return new MemoryCache();
  return new RedisCache(new Redis(redisUrl, { maxRetriesPerRequest: 2 }));
}

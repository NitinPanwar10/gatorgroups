import { afterAll, describe, expect, it, vi } from 'vitest';
import { Redis } from 'ioredis';
import { MemoryCache, RedisCache, cached, type Cache } from '../src/lib/cache.js';

/** The same behaviour is expected from both implementations. */
function contract(name: string, make: () => Cache) {
  describe(name, () => {
    const cache = make();
    afterAll(() => cache.close());

    it('stores, reads and deletes JSON values', async () => {
      await cache.set('t:a', { n: 1, list: [1, 2] }, 60);
      expect(await cache.get('t:a')).toEqual({ n: 1, list: [1, 2] });
      await cache.del('t:a');
      expect(await cache.get('t:a')).toBeNull();
    });

    it('deletes every key with a prefix, and nothing else', async () => {
      await cache.set('courses:list:a', 1, 60);
      await cache.set('courses:list:b', 2, 60);
      await cache.set('reviews:summary:x', 3, 60);
      await cache.delPrefix('courses:list:');
      expect(await cache.get('courses:list:a')).toBeNull();
      expect(await cache.get('courses:list:b')).toBeNull();
      expect(await cache.get('reviews:summary:x')).toBe(3);
    });

    it('expires entries', async () => {
      await cache.set('t:ttl', 'soon gone', 1);
      await new Promise((r) => setTimeout(r, 1100));
      expect(await cache.get('t:ttl')).toBeNull();
    });
  });
}

contract('MemoryCache', () => new MemoryCache());

// Runs when a Redis is available, e.g. TEST_REDIS_URL=redis://localhost:6379 (CI provides one).
const redisUrl = process.env.TEST_REDIS_URL;
if (redisUrl) contract('RedisCache', () => new RedisCache(new Redis(redisUrl), `gg-test-${Date.now()}:`));
else describe.skip('RedisCache (set TEST_REDIS_URL to run)', () => it('skipped', () => {}));

describe('cached()', () => {
  it('computes once, then serves from the cache', async () => {
    const cache = new MemoryCache();
    const compute = vi.fn(async () => 42);
    expect(await cached(cache, 'k', 60, compute)).toBe(42);
    expect(await cached(cache, 'k', 60, compute)).toBe(42);
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it('still answers when the cache is down', async () => {
    const broken: Cache = {
      get: async () => {
        throw new Error('down');
      },
      set: async () => {
        throw new Error('down');
      },
      del: async () => {},
      delPrefix: async () => {},
      close: async () => {},
    };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await cached(broken, 'k', 60, async () => 'fresh')).toBe('fresh');
  });
});

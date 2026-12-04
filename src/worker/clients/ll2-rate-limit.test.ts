import { describe, it, expect } from 'vitest';
import { DEFAULT_RATE_LIMIT_WAIT_MS, rateLimitWaitMs } from './ll2-rate-limit.ts';

describe('rateLimitWaitMs', () => {
  it('reads the Retry-After header in seconds', async () => {
    expect(await rateLimitWaitMs(new Response('', { status: 429, headers: { 'Retry-After': '1342' } }))).toBe(1_342_000);
  });

  it('reads the wait from the LL2 throttle message when there is no header', async () => {
    const res = new Response('{"detail":"Request was throttled. Expected available in 75 seconds."}', { status: 429 });
    expect(await rateLimitWaitMs(res)).toBe(75_000);
  });

  it('waits a default time when the response gives none', async () => {
    expect(await rateLimitWaitMs(new Response('Too Many Requests', { status: 429 }))).toBe(DEFAULT_RATE_LIMIT_WAIT_MS);
    expect(await rateLimitWaitMs({})).toBe(DEFAULT_RATE_LIMIT_WAIT_MS);
  });
});

/** What one Launch Library 2 fetch produced: the data, or how long to wait before asking again. */
export type Ll2Fetch<T> = { ok: true; data: T[] } | { ok: false; retryAfterMs: number };

/** Used when a 429 does not say when the limit resets. LL2 counts calls per hour. */
export const DEFAULT_RATE_LIMIT_WAIT_MS = 15 * 60 * 1000;

interface RateLimitedResponse {
  headers?: { get(name: string): string | null };
  text?: () => Promise<string>;
}

/** How long LL2 asks us to wait after a 429. It sends a Retry-After header in seconds, and its
 *  body reads "Request was throttled. Expected available in 1342 seconds." */
export async function rateLimitWaitMs(res: RateLimitedResponse): Promise<number> {
  const header = Number(res.headers?.get('Retry-After'));
  if (Number.isFinite(header) && header > 0) return header * 1000;
  const body = (await res.text?.().catch(() => '')) ?? '';
  const seconds = /available in (\d+) seconds?/i.exec(body)?.[1];
  return seconds ? Number(seconds) * 1000 : DEFAULT_RATE_LIMIT_WAIT_MS;
}

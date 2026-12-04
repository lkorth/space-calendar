/**
 * Launch Library 2 data for the launches and mission-milestones categories.
 *
 * An LL2 key allows only a few calls an hour, so every refresh goes through one Durable Object,
 * Ll2Gateway. It is a single instance worldwide, so it can make sure only one refresh of each
 * kind runs at a time, which KV cannot: KV takes up to a minute to show a write in every
 * location. After a 429 it waits until the reset time LL2 gives before calling again.
 *
 * The gateway decides when the next refresh is due: an hour after a successful fetch, or LL2's
 * reset time during a wait. It writes what to serve to KV to expire a minute after that moment,
 * so a request serves whatever KV holds and reaches the gateway only once the entry has expired.
 * The gateway keeps the last good data in its own storage and serves it whenever LL2 fails.
 *
 * The keys do not include DEPLOY_ID, so a deploy keeps the cache. To make the next request
 * refetch, for example after storing a new field, bump LL2_CACHE_VERSION.
 */
import { fetchUpcomingLaunches } from './clients/launch-library.ts';
import type { LL2Launch } from './clients/launch-library.ts';
import { fetchUpcomingEvents } from './clients/ll2-events.ts';
import type { LL2Event } from './clients/ll2-events.ts';
import type { Ll2Fetch } from './clients/ll2-rate-limit.ts';
import type { Env } from './types.ts';

export type Ll2Kind = 'launches' | 'events';
interface Ll2Data {
  launches: LL2Launch;
  events: LL2Event;
}

/** Part of every LL2 cache key. Bump it to cache-bust; a deploy alone keeps the cache. */
export const LL2_CACHE_VERSION = 1;
/** How long fetched data counts as current. */
export const LL2_FRESH_MS = 60 * 60 * 1000;
/** How long to wait after a failure that gives no reset time, such as a 503 or a network error. */
export const LL2_ERROR_BACKOFF_MS = 5 * 60 * 1000;

/** What the gateway keeps in its own storage for each kind. */
export interface Ll2Entry<T> {
  /** null until the first successful fetch */
  data: T[] | null;
  /** When `data` was fetched, in epoch ms; 0 if never */
  fetchedAt: number;
  /** LL2 must not be called before this moment, in epoch ms; 0 if there is no wait */
  retryAt: number;
}

/** What the gateway answers, and writes to KV until `refreshAt`. */
export interface Ll2Result<T> {
  data: T[];
  /** False when `data` is a fallback: older than LL2_FRESH_MS, or empty because LL2 failed */
  fresh: boolean;
  /** When the gateway next calls LL2, in epoch ms. The KV entry expires a minute later. */
  refreshAt: number;
}

/** How long a KV entry outlives the gateway's refresh time. If KV expired first, a request
 *  would reach the gateway while its data still counted as current and get no refresh. The
 *  margin also clears KV's minimum expiration of 60 seconds. */
export const KV_EXPIRY_MARGIN_MS = 60 * 1000;

export const ll2CacheKey = (kind: Ll2Kind): string => `ll2:v${LL2_CACHE_VERSION}:${kind}`;

const EMPTY: Ll2Entry<never> = { data: null, fetchedAt: 0, retryAt: 0 };
const isFresh = (entry: Ll2Entry<unknown>, now: number) => entry.data !== null && now - entry.fetchedAt < LL2_FRESH_MS;
/** Whether LL2 must not be called now: the data is current, or a wait is in force. */
const settled = (entry: Ll2Entry<unknown>, now: number) => isFresh(entry, now) || now < entry.retryAt;
function toResult<T>(entry: Ll2Entry<T>, now: number): Ll2Result<T> {
  const fresh = isFresh(entry, now);
  return { data: entry.data ?? [], fresh, refreshAt: fresh ? entry.fetchedAt + LL2_FRESH_MS : Math.max(entry.retryAt, now) };
}

/** The look-ahead of the static categories: launches up to one year from now. */
export function launchHorizon(now: number): Date {
  const until = new Date(now);
  until.setUTCFullYear(until.getUTCFullYear() + 1);
  return until;
}

/** LL2 data for a feed request: from KV until the entry expires, then from the gateway. */
export async function readLl2<K extends Ll2Kind>(env: Env, kind: K): Promise<Ll2Result<Ll2Data[K]>> {
  const raw = await env.CALENDAR_KV.get(ll2CacheKey(kind));
  if (raw) return JSON.parse(raw) as Ll2Result<Ll2Data[K]>;

  try {
    const gateway = env.LL2_GATEWAY.get(env.LL2_GATEWAY.idFromName('ll2'));
    const res = await gateway.fetch(`https://ll2-gateway/${kind}`);
    if (res.ok) return (await res.json()) as Ll2Result<Ll2Data[K]>;
    console.error(`LL2 gateway answered ${res.status}`);
  } catch (err) {
    console.error('LL2 gateway failed:', err);
  }
  // Rare: the gateway holds the last good data, and it cannot be reached.
  return { data: [], fresh: false, refreshAt: Date.now() };
}

type Fetchers = { [K in Ll2Kind]: (apiKey: string | undefined, now: number) => Promise<Ll2Fetch<Ll2Data[K]>> };

const FETCHERS: Fetchers = {
  launches: (apiKey, now) => fetchUpcomingLaunches(apiKey, launchHorizon(now)),
  events: (apiKey) => fetchUpcomingEvents(apiKey),
};

/** The one place the worker calls LL2 from. Bound as LL2_GATEWAY in wrangler.toml. */
export class Ll2Gateway {
  /** The refresh in progress for each kind. A request that arrives during one waits for it. */
  private readonly inflight = new Map<Ll2Kind, Promise<Ll2Result<unknown>>>();

  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env,
    private readonly now: () => number = Date.now,
  ) {}

  async fetch(request: Request): Promise<Response> {
    const kind = new URL(request.url).pathname.slice(1);
    if (kind !== 'launches' && kind !== 'events') return new Response('Unknown LL2 data', { status: 404 });
    return Response.json(await this.read(kind));
  }

  read(kind: Ll2Kind): Promise<Ll2Result<unknown>> {
    let pending = this.inflight.get(kind);
    if (!pending) {
      pending = this.refresh(kind).finally(() => this.inflight.delete(kind));
      this.inflight.set(kind, pending);
    }
    return pending;
  }

  private async refresh(kind: Ll2Kind): Promise<Ll2Result<unknown>> {
    const key = ll2CacheKey(kind);
    const stored = (await this.state.storage.get<Ll2Entry<unknown>>(key)) ?? EMPTY;
    const now = this.now();
    // A request from a location where the last KV write has not arrived yet.
    if (settled(stored, now)) return toResult(stored, now);

    let outcome: Ll2Fetch<unknown>;
    try {
      outcome = await FETCHERS[kind](this.env.LL2_API_KEY, now);
    } catch (err) {
      console.error(`LL2 ${kind} refresh failed:`, err);
      outcome = { ok: false, retryAfterMs: LL2_ERROR_BACKOFF_MS };
    }

    const next: Ll2Entry<unknown> = outcome.ok
      ? { data: outcome.data, fetchedAt: now, retryAt: 0 }
      : { ...stored, retryAt: now + outcome.retryAfterMs };
    await this.state.storage.put(key, next);
    const result = toResult(next, now);
    try {
      await this.env.CALENDAR_KV.put(key, JSON.stringify(result), {
        expirationTtl: Math.ceil((result.refreshAt + KV_EXPIRY_MARGIN_MS - now) / 1000),
      });
    } catch (err) {
      // Requests then reach the gateway, which answers from its storage until the next refresh.
      console.error(`Could not write ${key} to KV:`, err);
    }
    return result;
  }
}

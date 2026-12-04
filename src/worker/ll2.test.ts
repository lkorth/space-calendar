import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  KV_EXPIRY_MARGIN_MS,
  LL2_ERROR_BACKOFF_MS,
  LL2_FRESH_MS,
  Ll2Gateway,
  launchHorizon,
  ll2CacheKey,
  readLl2,
} from './ll2.ts';
import type { Ll2Result } from './ll2.ts';
import type { LL2Launch } from './clients/launch-library.ts';

const T0 = Date.parse('2026-12-03T12:00:00Z');
const MINUTE = 60_000;

function launch(id: string): LL2Launch {
  return {
    id,
    name: `Launch ${id}`,
    status: { abbrev: 'Go', name: 'Go for Launch' },
    net: '2027-01-01T00:00:00Z',
    net_precision: null,
    window_start: '2027-01-01T00:00:00Z',
    window_end: '2027-01-01T01:00:00Z',
    rocket: { configuration: { name: 'Falcon Heavy', full_name: 'Falcon Heavy' } },
    mission: null,
    launch_service_provider: { name: 'SpaceX', type: 'Commercial' },
    pad: { name: 'LC-39A', location: { name: 'Kennedy Space Center' } },
    vidURLs: null,
    infoURLs: null,
  };
}

const page = (launches: LL2Launch[]) =>
  new Response(JSON.stringify({ count: launches.length, next: null, results: launches }), { status: 200 });

/** A worker env with an in-memory KV that honors expirations, and a real Ll2Gateway behind a
 *  fake namespace. The test clock drives both. */
function setup(kvEntries: Record<string, Ll2Result<unknown>> = {}) {
  let clock = T0;
  const kvStore = new Map<string, { value: string; expiresAt: number }>(
    Object.entries(kvEntries).map(([k, v]) => [k, { value: JSON.stringify(v), expiresAt: Infinity }]),
  );
  const kv = {
    get: vi.fn(async (key: string) => {
      const item = kvStore.get(key);
      return item && clock < item.expiresAt ? item.value : null;
    }),
    put: vi.fn(async (key: string, value: string, options?: { expirationTtl?: number }) => {
      kvStore.set(key, { value, expiresAt: clock + (options?.expirationTtl ?? Infinity) * 1000 });
    }),
  };
  const storage = new Map<string, unknown>();
  const state = {
    storage: {
      get: async (key: string) => storage.get(key),
      put: async (key: string, value: unknown) => {
        storage.set(key, structuredClone(value));
      },
    },
  } as unknown as DurableObjectState;
  const env = { CALENDAR_KV: kv, LL2_API_KEY: 'key', DEPLOY_ID: 'abc1234' } as unknown as Parameters<typeof readLl2>[0];
  const gateway = new Ll2Gateway(state, env, () => clock);
  const gatewayFetch = vi.fn((url: string) => gateway.fetch(new Request(url)));
  (env as { LL2_GATEWAY: unknown }).LL2_GATEWAY = { idFromName: () => 'll2', get: () => ({ fetch: gatewayFetch }) };
  return {
    env,
    kv,
    kvStore,
    storage,
    gatewayFetch,
    setClock: (ms: number) => {
      clock = ms;
    },
    read: () => readLl2(env, 'launches'),
  };
}

const KEY = ll2CacheKey('launches');

afterEach(() => vi.unstubAllGlobals());

describe('readLl2', () => {
  it('serves whatever KV holds without asking the gateway', async () => {
    const cached = { data: [launch('a')], fresh: true, refreshAt: T0 + 30 * MINUTE };
    const { read, gatewayFetch } = setup({ [KEY]: cached });
    vi.stubGlobal('fetch', vi.fn());
    expect(await read()).toEqual(cached);
    expect(gatewayFetch).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refreshes through the gateway when KV is empty, and stores the data in both places', async () => {
    const { read, kvStore, storage } = setup();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(page([launch('a')])));
    const result = { data: [launch('a')], fresh: true, refreshAt: T0 + LL2_FRESH_MS };
    expect(await read()).toEqual(result);
    expect(JSON.parse(kvStore.get(KEY)!.value)).toEqual(result);
    expect(storage.get(KEY)).toEqual({ data: [launch('a')], fetchedAt: T0, retryAt: 0 });
  });

  it('writes KV to expire one minute after the next refresh is due', async () => {
    const { read, kv } = setup();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(page([launch('a')])));
    await read();
    expect(kv.put).toHaveBeenCalledWith(KEY, expect.any(String), {
      expirationTtl: (LL2_FRESH_MS + KV_EXPIRY_MARGIN_MS) / 1000,
    });
  });

  it('keeps the cache across deploys: the key does not include DEPLOY_ID', async () => {
    const { read, kvStore } = setup();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(page([launch('a')])));
    await read();
    expect([...kvStore.keys()]).toEqual(['ll2:v1:launches']);
  });

  it('serves no data, uncached, when the gateway cannot be reached', async () => {
    const { read, gatewayFetch } = setup();
    gatewayFetch.mockRejectedValue(new Error('Durable Object unavailable'));
    expect(await read()).toMatchObject({ data: [], fresh: false });
  });
});

describe('Ll2Gateway', () => {
  it('runs one LL2 refresh for requests that arrive while it is in progress', async () => {
    const { read } = setup();
    let answer!: (res: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
    vi.stubGlobal('fetch', fetchMock);

    const requests = [read(), read(), read()];
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    answer(page([launch('a')]));

    for (const result of await Promise.all(requests)) expect(result.data).toEqual([launch('a')]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not refetch for a request from a location the last KV write has not reached', async () => {
    const { read, kvStore, gatewayFetch } = setup();
    const fetchMock = vi.fn().mockResolvedValue(page([launch('a')]));
    vi.stubGlobal('fetch', fetchMock);
    await read();

    kvStore.delete(KEY); // That location still sees no entry.
    expect(await read()).toMatchObject({ data: [launch('a')], fresh: true });
    expect(gatewayFetch).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refreshes once the KV entry has expired', async () => {
    const { read, setClock } = setup();
    const fetchMock = vi.fn().mockResolvedValue(page([launch('a')]));
    vi.stubGlobal('fetch', fetchMock);
    await read();

    setClock(T0 + LL2_FRESH_MS); // Due, but KV holds the entry for one more minute.
    await read();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    setClock(T0 + LL2_FRESH_MS + KV_EXPIRY_MARGIN_MS);
    fetchMock.mockResolvedValue(page([launch('b')]));
    expect(await read()).toMatchObject({ data: [launch('b')], fresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('after a 429, serves the last good data and calls LL2 again only after the reset time', async () => {
    const { read, kv, gatewayFetch, setClock } = setup();
    const fetchMock = vi.fn().mockResolvedValue(page([launch('old')]));
    vi.stubGlobal('fetch', fetchMock);
    await read();

    setClock(T0 + LL2_FRESH_MS + KV_EXPIRY_MARGIN_MS);
    const resetAt = T0 + LL2_FRESH_MS + KV_EXPIRY_MARGIN_MS + 10 * MINUTE;
    fetchMock.mockResolvedValue(new Response('', { status: 429, headers: { 'Retry-After': '600' } }));
    expect(await read()).toEqual({ data: [launch('old')], fresh: false, refreshAt: resetAt });
    expect(kv.put).toHaveBeenLastCalledWith(KEY, expect.any(String), { expirationTtl: 660 });

    // During the wait KV answers on its own, so neither the gateway nor LL2 is called.
    setClock(resetAt - 5 * MINUTE);
    expect(await read()).toMatchObject({ data: [launch('old')], fresh: false });
    expect(gatewayFetch).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    setClock(resetAt + KV_EXPIRY_MARGIN_MS);
    fetchMock.mockResolvedValue(page([launch('new')]));
    expect(await read()).toMatchObject({ data: [launch('new')], fresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('serves no data, uncached, when LL2 is rate limited before the first fetch', async () => {
    const { read } = setup();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 429 })));
    expect(await read()).toMatchObject({ data: [], fresh: false });
  });

  it('waits a short time after another failure and keeps the last good data', async () => {
    const { read, setClock } = setup();
    const fetchMock = vi.fn().mockResolvedValue(page([launch('old')]));
    vi.stubGlobal('fetch', fetchMock);
    await read();

    const failedAt = T0 + LL2_FRESH_MS + KV_EXPIRY_MARGIN_MS;
    setClock(failedAt);
    fetchMock.mockResolvedValue(new Response('', { status: 503 }));
    expect(await read()).toEqual({ data: [launch('old')], fresh: false, refreshAt: failedAt + LL2_ERROR_BACKOFF_MS });
  });

  it('asks LL2 for launches up to one year ahead, with the API key', async () => {
    const { read } = setup();
    const fetchMock = vi.fn().mockResolvedValue(page([]));
    vi.stubGlobal('fetch', fetchMock);
    await read();
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(new URL(url).searchParams.get('net__lte')).toBe('2027-12-03T12:00:00.000Z');
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Token key');
  });

  it('answers 404 for data it does not hold', async () => {
    const { env } = setup();
    const gateway = new Ll2Gateway({ storage: { get: async () => undefined } } as unknown as DurableObjectState, env);
    expect((await gateway.fetch(new Request('https://ll2-gateway/rockets'))).status).toBe(404);
  });
});

describe('launchHorizon', () => {
  it('is one year after now, like the static categories', () => {
    expect(launchHorizon(T0).toISOString()).toBe('2027-12-03T12:00:00.000Z');
  });
});

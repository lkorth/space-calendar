import { describe, it, expect, vi, beforeEach } from 'vitest';
import worker from './index.ts';
import type { CalendarEvent } from '../shared/models.ts';
import type { Env } from './types.ts';

// RETIRED_CATEGORIES is empty until a category is retired, so give it an entry to test with.
vi.mock('../shared/models.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../shared/models.ts')>()),
  RETIRED_CATEGORIES: ['retired-category'],
}));

beforeEach(() => {
  vi.stubGlobal('caches', {
    default: {
      match: vi.fn().mockResolvedValue(undefined),
      put: vi.fn().mockResolvedValue(undefined),
    },
  });
});

const moonEvent: CalendarEvent = {
  uid: 'moon-2026-01-01@space-calendar',
  title: 'Full Moon',
  start: '2026-01-01T12:00:00Z',
  end: '2026-01-01T12:00:00Z',
  allDay: false,
  description: 'Full moon tonight.',
  category: 'moon-phases',
};

const eclipseEvent: CalendarEvent = {
  uid: 'eclipse-2026-03-03@space-calendar',
  title: 'Total Lunar Eclipse — Blood Moon',
  start: '2026-03-03T08:45:00Z',
  end: '2026-03-03T14:23:00Z',
  allDay: false,
  description: 'Total lunar eclipse.',
  category: 'eclipses-lunar',
};

function makeKV(store: Record<string, string> = {}) {
  return {
    get: (key: string) => Promise.resolve(store[key] ?? null),
    put: vi.fn().mockResolvedValue(undefined),
  };
}

function makeRequest(url: string): Request {
  return new Request(url);
}

function makeEnv(store: Record<string, string> = {}) {
  return { CALENDAR_KV: makeKV(store) as unknown as KVNamespace };
}

describe('worker request routing', () => {
  it('does not handle the site root — static assets serve it first', async () => {
    // With the [assets] binding, Cloudflare matches static assets before invoking the
    // Worker, so / never reaches this code in production. Reaching it means no asset
    // matched, and a 404 is the honest answer — it must not redirect anywhere.
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/'),
      makeEnv(),
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    expect(res.status).toBe(404);
    expect(res.headers.get('location')).toBeNull();
  });

  it('returns 404 for unknown paths', async () => {
    const res = await worker.fetch(makeRequest('https://space-calendar.workers.dev/unknown'), makeEnv(), { waitUntil: vi.fn() } as unknown as ExecutionContext);
    expect(res.status).toBe(404);
  });

  it('returns 400 when no categories are specified', async () => {
    const res = await worker.fetch(makeRequest('https://space-calendar.workers.dev/feed.ics'), makeEnv(), { waitUntil: vi.fn() } as unknown as ExecutionContext);
    expect(res.status).toBe(400);
  });

  it('returns 200 with text/calendar content type for valid request', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases'),
      env,
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/calendar');
  });

  it('merges events from multiple categories', async () => {
    const env = makeEnv({
      'static:moon-phases': JSON.stringify([moonEvent]),
      'static:eclipses-lunar': JSON.stringify([eclipseEvent]),
    });
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases,eclipses-lunar'),
      env,
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    const body = await res.text();
    expect(body).toContain('Full Moon');
    expect(body).toContain('Total Lunar Eclipse');
  });

  it('sorts events by start date', async () => {
    const env = makeEnv({
      'static:moon-phases': JSON.stringify([moonEvent]),
      'static:eclipses-lunar': JSON.stringify([eclipseEvent]),
    });
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases,eclipses-lunar'),
      env,
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    const body = await res.text();
    const moonPos = body.indexOf('Full Moon');
    const eclipsePos = body.indexOf('Total Lunar Eclipse');
    // Moon (Jan 1) should appear before eclipse (Mar 3)
    expect(moonPos).toBeLessThan(eclipsePos);
  });

  it('returns valid ICS with BEGIN:VCALENDAR', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases'),
      env,
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    const body = await res.text();
    expect(body).toContain('BEGIN:VCALENDAR');
    expect(body).toContain('END:VCALENDAR');
  });

  it('returns 400 when latitude and hemisphere contradict each other', async () => {
    const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
    const env = makeEnv();
    const [res1, res2] = await Promise.all([
      worker.fetch(makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases&lat=-45&hemi=north'), env, ctx),
      worker.fetch(makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases&lat=45&hemi=south'), env, ctx),
    ]);
    expect(res1.status).toBe(400);
    expect(res2.status).toBe(400);
  });

  it('allows lat=0 with either hemisphere', async () => {
    const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const [res1, res2] = await Promise.all([
      worker.fetch(makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases&lat=0&hemi=north'), env, ctx),
      worker.fetch(makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases&lat=0&hemi=south'), env, ctx),
    ]);
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
  });

  it('ignores unknown category slugs gracefully', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases,not-a-real-category'),
      env,
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    expect(res.status).toBe(200);
  });

  it('sets Cache-Control header', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases'),
      env,
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    expect(res.headers.get('Cache-Control')).toBeTruthy();
  });

  it('expands legacy group slugs into their replacement categories', async () => {
    const env = makeEnv({
      'static:moon-phases': JSON.stringify([moonEvent]),
      'static:eclipses-lunar': JSON.stringify([eclipseEvent]),
    });
    // A subscription URL predating the split of the coarse groups into per-event slugs.
    // Static categories only — a live slug here would make this unit test hit the network.
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=sky-events,history'),
      env,
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body).toContain('Full Moon');
    expect(body).toContain('Total Lunar Eclipse');
  });

  it('recovers parameters swallowed by a double-encoded URL', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const res = await worker.fetch(
      makeRequest(
        'https://space-calendar.workers.dev/feed.ics?c=moon-phases%26lat%3D-33%26hemi%3Dsouth%26tz%3DAustralia%2FSydney',
      ),
      env,
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    // Without recovery the swallowed lat/hemi never parse, and the negative latitude
    // would not be checked against the southern hemisphere at all.
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Full Moon');
  });

  it('does not 400 on a non-numeric latitude', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases&lat=not-a-number'),
      env,
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    expect(res.status).toBe(200);
  });

  it('sets an ETag on the feed', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases'),
      env,
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    expect(res.headers.get('ETag')).toMatch(/^"[0-9a-f]{32}"$/);
  });

  it('returns 304 with an empty body when If-None-Match matches', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
    const url = 'https://space-calendar.workers.dev/feed.ics?c=moon-phases';

    const first = await worker.fetch(makeRequest(url), env, ctx);
    const etag = first.headers.get('ETag')!;

    const second = await worker.fetch(
      new Request(url, { headers: { 'If-None-Match': etag } }),
      env,
      ctx,
    );
    expect(second.status).toBe(304);
    expect(await second.text()).toBe('');
    expect(second.headers.get('ETag')).toBe(etag);
  });

  it('accepts a weakened validator in If-None-Match', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
    const url = 'https://space-calendar.workers.dev/feed.ics?c=moon-phases';

    const first = await worker.fetch(makeRequest(url), env, ctx);
    const etag = first.headers.get('ETag')!;

    const second = await worker.fetch(
      new Request(url, { headers: { 'If-None-Match': `W/${etag}, "other"` } }),
      env,
      ctx,
    );
    expect(second.status).toBe(304);
  });

  it('serves the full body when If-None-Match does not match', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const res = await worker.fetch(
      new Request('https://space-calendar.workers.dev/feed.ics?c=moon-phases', {
        headers: { 'If-None-Match': '"stale"' },
      }),
      env,
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Full Moon');
  });

  it('returns cached response on cache hit without reading KV', async () => {
    const cachedResponse = new Response('CACHED_ICS', {
      headers: { 'Content-Type': 'text/calendar; charset=utf-8' },
    });
    (caches.default.match as ReturnType<typeof vi.fn>).mockResolvedValueOnce(cachedResponse);

    const kv = makeKV({});
    const getSpy = vi.spyOn(kv, 'get');
    const env = { CALENDAR_KV: kv as unknown as KVNamespace };

    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases'),
      env,
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    expect(await res.text()).toBe('CACHED_ICS');
    expect(getSpy).not.toHaveBeenCalled();
  });

  it('shares one cache entry across subscribers with different ids', async () => {
    // sid is unique per subscriber and never reaches the body. Left in the key, every
    // subscriber would get a private entry that only they ever hit.
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
    const base = 'https://space-calendar.workers.dev/feed.ics?c=moon-phases';

    await worker.fetch(makeRequest(`${base}&sid=01937b2c-0000-7000-8000-aaaaaaaaaaaa`), env, ctx);
    await worker.fetch(makeRequest(`${base}&sid=01937b2c-1111-7111-9111-bbbbbbbbbbbb&utm_source=instagram`), env, ctx);

    const keys = (caches.default.match as ReturnType<typeof vi.fn>).mock.calls.map(
      ([key]) => (key as Request).url,
    );
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).not.toContain('sid');
    expect(keys[0]).not.toContain('utm_source');
  });

  it('ignores cache busters and other parameters that do not change the feed', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
    const base = 'https://space-calendar.workers.dev/feed.ics';

    for (const query of [
      '?c=moon-phases&lat=45',
      '?c=moon-phases&lat=45&_bust=1790858467157',
      '?c=moon-phases&lat=45.2&whatever=1',
      '?c=moon-phases,not-a-real-slug&lat=45',
      '?c=moon-phases&lat=45&club=jgap',
    ]) {
      await worker.fetch(makeRequest(base + query), env, ctx);
    }

    const keys = (caches.default.match as ReturnType<typeof vi.fn>).mock.calls.map(
      ([key]) => (key as Request).url,
    );
    expect(new Set(keys).size).toBe(1);
  });

  it('rejects a feed whose every category is unknown', async () => {
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=not-a-real-category'),
      makeEnv(),
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    expect(res.status).toBe(400);
    expect(caches.default.match).not.toHaveBeenCalled();
  });

  it('serves an empty calendar to a subscription whose only category was retired', async () => {
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=retired-category'),
      makeEnv(),
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('BEGIN:VCALENDAR');
    expect(body).toContain('X-WR-CALNAME:Space Calendar');
    expect(body).not.toContain('BEGIN:VEVENT');
  });

  it('drops a retired category from a feed that still has live ones', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
    const base = 'https://space-calendar.workers.dev/feed.ics?c=moon-phases';
    const res = await worker.fetch(makeRequest(`${base},retired-category`), env, ctx);
    await worker.fetch(makeRequest(base), env, ctx);

    expect(await res.text()).toContain('X-WR-CALNAME:Moon Phases');
    const keys = (caches.default.match as ReturnType<typeof vi.fn>).mock.calls.map(
      ([key]) => (key as Request).url,
    );
    expect(keys[0]).toBe(keys[1]);
  });

  it('keeps the ICS and JSON feeds in separate cache entries', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
    await worker.fetch(makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases'), env, ctx);
    await worker.fetch(makeRequest('https://space-calendar.workers.dev/feed.json?c=moon-phases'), env, ctx);

    const keys = (caches.default.match as ReturnType<typeof vi.fn>).mock.calls.map(
      ([key]) => (key as Request).url,
    );
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('keys the cache on club only for the astronomy-clubs category', async () => {
    const env = makeEnv();
    const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
    const base = 'https://space-calendar.workers.dev/feed.ics?c=astronomy-clubs';
    await worker.fetch(makeRequest(`${base}&club=jgap`), env, ctx);
    await worker.fetch(makeRequest(`${base}&club=caa`), env, ctx);

    const keys = (caches.default.match as ReturnType<typeof vi.fn>).mock.calls.map(
      ([key]) => (key as Request).url,
    );
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('shares one cache entry across unknown clubs', async () => {
    const env = makeEnv();
    const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
    const base = 'https://space-calendar.workers.dev/feed.ics?c=astronomy-clubs';
    for (const query of ['', '&club=made-up', '&club=also-made-up']) {
      await worker.fetch(makeRequest(base + query), env, ctx);
    }

    const keys = (caches.default.match as ReturnType<typeof vi.fn>).mock.calls.map(
      ([key]) => (key as Request).url,
    );
    expect(new Set(keys).size).toBe(1);
  });

  it('still keys the cache on parameters that change the feed', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;

    await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases&tz=America/Chicago'),
      env,
      ctx,
    );
    await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases&tz=Europe/Paris'),
      env,
      ctx,
    );

    const keys = (caches.default.match as ReturnType<typeof vi.fn>).mock.calls.map(
      ([key]) => (key as Request).url,
    );
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('serves Milky Way windows to subscription URLs generated before lon existed', async () => {
    // The exact shape the configurator produced before it sent lon. Those URLs live in
    // calendar clients and cannot be updated, so they must keep resolving longitude from
    // tz — giving the same windows as an explicit lon at the zone's standard meridian.
    const legacy = 'https://space-calendar.workers.dev/feed.json?c=milky-way&lat=40&tz=America/New_York&sid=0190d0c0-0000-7000-8000-000000000000';
    const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;

    const legacyRes = await worker.fetch(makeRequest(legacy), makeEnv(), ctx);
    const explicitRes = await worker.fetch(makeRequest(`${legacy}&lon=-75`), makeEnv(), ctx);
    expect(legacyRes.status).toBe(200);

    const { events } = (await legacyRes.json()) as { events: CalendarEvent[] };
    const { events: explicit } = (await explicitRes.json()) as { events: CalendarEvent[] };
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((e) => e.title === '🌌 Milky Way Viewing')).toBe(true);
    expect(events).toEqual(explicit);
  });

  it('keys the cache on lon, so a precise subscription never gets a tz-estimated body', async () => {
    const env = makeEnv();
    const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
    const base = 'https://space-calendar.workers.dev/feed.ics?c=milky-way&lat=40&tz=America/New_York';

    await worker.fetch(makeRequest(base), env, ctx);
    await worker.fetch(makeRequest(`${base}&lon=-83`), env, ctx);

    const keys = (caches.default.match as ReturnType<typeof vi.fn>).mock.calls.map(
      ([key]) => (key as Request).url,
    );
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('stores response in edge cache after computing', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const waitUntil = vi.fn();
    await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=moon-phases'),
      env,
      { waitUntil } as unknown as ExecutionContext,
    );
    expect(waitUntil).toHaveBeenCalledOnce();
    expect(caches.default.put).toHaveBeenCalledOnce();
  });
});

describe('JSON feed (/feed.json)', () => {
  it('returns 200 with application/json content type', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.json?c=moon-phases'),
      env,
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('application/json');
  });

  it('returns events as JSON with name and events fields', async () => {
    const env = makeEnv({ 'static:moon-phases': JSON.stringify([moonEvent]) });
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.json?c=moon-phases'),
      env,
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    const body = await res.json() as { name: string; events: CalendarEvent[] };
    expect(body.name).toBe('Moon Phases');
    expect(body.events).toHaveLength(1);
    expect(body.events[0]!.uid).toBe(moonEvent.uid);
    expect(body.events[0]!.title).toBe(moonEvent.title);
  });

  it('returns 400 when no categories are specified', async () => {
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.json'),
      makeEnv(),
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    expect(res.status).toBe(400);
  });

  it('returns 400 when latitude and hemisphere contradict', async () => {
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.json?c=moon-phases&lat=-45&hemi=north'),
      makeEnv(),
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    expect(res.status).toBe(400);
  });

  it('merges and sorts events from multiple categories', async () => {
    const env = makeEnv({
      'static:moon-phases': JSON.stringify([moonEvent]),
      'static:eclipses-lunar': JSON.stringify([eclipseEvent]),
    });
    const res = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.json?c=moon-phases,eclipses-lunar'),
      env,
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    const body = await res.json() as { name: string; events: CalendarEvent[] };
    expect(body.events).toHaveLength(2);
    expect(body.events[0]!.uid).toBe(moonEvent.uid);
    expect(body.events[1]!.uid).toBe(eclipseEvent.uid);
  });
});

describe('usage recording', () => {
  function makeEnvWithUsage(store: Record<string, string> = {}) {
    const writeDataPoint = vi.fn();
    const env = { ...makeEnv(store), USAGE: { writeDataPoint } } as unknown as Env;
    return { env, writeDataPoint };
  }
  const ctx = () => ({ waitUntil: vi.fn() }) as unknown as ExecutionContext;
  const sid = '01937b2c-0000-7000-8000-aaaaaaaaaaaa';

  it('writes one row per feed request, carrying the sid and the outcome', async () => {
    const { env, writeDataPoint } = makeEnvWithUsage({ 'static:moon-phases': JSON.stringify([moonEvent]) });

    const res = await worker.fetch(
      makeRequest(`https://space-calendar.workers.dev/feed.ics?c=moon-phases&sid=${sid}`),
      env,
      ctx(),
    );

    expect(res.status).toBe(200);
    expect(writeDataPoint).toHaveBeenCalledTimes(1);
    const point = writeDataPoint.mock.calls[0]![0];
    expect(point.indexes).toEqual([sid]);
    expect(point.doubles[0]).toBe(200);
  });

  it('records edge cache hits too, marked as such', async () => {
    // Most polls are cache hits. Skipping them would undercount every subscriber whose
    // client refetches inside the max-age window — which is most of them.
    (caches.default.match as ReturnType<typeof vi.fn>).mockResolvedValue(new Response('CACHED_ICS'));
    const { env, writeDataPoint } = makeEnvWithUsage();

    await worker.fetch(makeRequest(`https://space-calendar.workers.dev/feed.ics?c=moon-phases&sid=${sid}`), env, ctx());

    expect(writeDataPoint).toHaveBeenCalledTimes(1);
    const point = writeDataPoint.mock.calls[0]![0];
    expect(point.doubles[point.doubles.length - 1]).toBe(1);
  });

  it('records rejected feed requests but not unknown paths', async () => {
    const { env, writeDataPoint } = makeEnvWithUsage();

    await worker.fetch(makeRequest('https://space-calendar.workers.dev/feed.ics'), env, ctx());
    expect(writeDataPoint).toHaveBeenCalledTimes(1);
    expect(writeDataPoint.mock.calls[0]![0].doubles[0]).toBe(400);

    await worker.fetch(makeRequest('https://space-calendar.workers.dev/robots.txt'), env, ctx());
    expect(writeDataPoint).toHaveBeenCalledTimes(1);
  });
});

describe('worker caching and validation edge cases', () => {
  it('does not emit public max-age=3600 Cache-Control when a live category returns cache: false', async () => {
    // When Launch Library 2 returns 429, launchesCategory returns { events: [], cache: false }.
    // Skipping caches.default.put is not enough if Cache-Control still tells proxies/clients to cache 1h.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 429 })));
    try {
      const env = makeEnv();
      const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
      const res = await worker.fetch(makeRequest('https://space-calendar.workers.dev/feed.ics?c=launches'), env, ctx);
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).not.toMatch(/max-age=[1-9]/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('matches If-None-Match when the cached response ETag is weakened (W/"...")', async () => {
    // RFC 9110 weak comparison strips W/ from both validators, not only from If-None-Match.
    const cached = new Response('CACHED_ICS', { headers: { ETag: 'W/"abc123"' } });
    (caches.default.match as ReturnType<typeof vi.fn>).mockResolvedValue(cached);
    const res = await worker.fetch(
      new Request('https://space-calendar.workers.dev/feed.ics?c=moon-phases', {
        headers: { 'If-None-Match': 'W/"abc123"' },
      }),
      makeEnv(),
      { waitUntil: vi.fn() } as unknown as ExecutionContext,
    );
    expect(res.status).toBe(304);
  });

  it('rejects cross-hemisphere aurora category and latitude combinations', async () => {
    // aurora-australis with a northern latitude (+45) or aurora with a southern latitude (-45)
    // currently passes the lat/hemi check and serves contradictory aurora alerts.
    const env = makeEnv({ 'aurora-australis:45': '[]', 'aurora:-45': '[]' });
    const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
    const northAustralis = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=aurora-australis&lat=45'),
      env,
      ctx,
    );
    const southBorealis = await worker.fetch(
      makeRequest('https://space-calendar.workers.dev/feed.ics?c=aurora&lat=-45&hemi=south'),
      env,
      ctx,
    );
    expect(northAustralis.status).toBe(400);
    expect(southBorealis.status).toBe(400);
  });
});

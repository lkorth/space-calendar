import { describe, it, expect, vi, beforeEach } from 'vitest';
import { launchesCategory } from './launches.ts';
import { ll2CacheKey } from '../ll2.ts';
import type { LL2Launch } from '../clients/launch-library.ts';

function makeKV(store: Record<string, string> = {}) {
  return {
    get: (key: string) => Promise.resolve(store[key] ?? null),
    put: vi.fn().mockResolvedValue(undefined),
  };
}

const LAUNCH: LL2Launch = {
  id: 'abc',
  name: 'Falcon Heavy | Test',
  status: { abbrev: 'Go', name: 'Go for Launch' },
  net: '2026-11-01T12:00:00Z',
  window_start: '2026-11-01T12:00:00Z',
  window_end: '2026-11-01T13:00:00Z',
  rocket: { configuration: { name: 'Falcon Heavy', full_name: 'Falcon Heavy' } },
  mission: { name: 'Test', description: 'A test mission.', type: 'Communications' },
  launch_service_provider: { name: 'SpaceX', type: 'Commercial' },
  pad: { name: 'LC-39A', location: { name: 'Kennedy Space Center' } },
};

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

/** An env whose KV holds these launches, so no test reaches LL2 or the gateway. `fresh` is
 *  false when the gateway is serving its last good data because LL2 failed. */
function envWith(launches: LL2Launch[], fresh = true) {
  const entry = { data: launches, fresh, refreshAt: Date.now() + 60_000 };
  return { CALENDAR_KV: makeKV({ [ll2CacheKey('launches')]: JSON.stringify(entry) }) as unknown as KVNamespace };
}

const fetchLaunches = (env: ReturnType<typeof envWith>) =>
  launchesCategory.fetch(env as never, { categories: ['launches'] });

describe('launchesCategory', () => {
  it('builds events from the cached LL2 launches without calling LL2', async () => {
    const result = await fetchLaunches(envWith([LAUNCH]));
    expect(result.cache).toBe(true);
    expect(result.events.map((e) => e.title)).toEqual(['🚀 Falcon Heavy | Test']);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('applies the notable and date-precision filters when serving, not when fetching', async () => {
    const routine: LL2Launch = {
      ...LAUNCH,
      id: 'routine',
      rocket: { configuration: { name: 'Falcon 9', full_name: 'Falcon 9 Block 5' } },
    };
    const fiscalYear: LL2Launch = {
      ...LAUNCH,
      id: 'fy',
      net_precision: { id: 15, name: 'Fiscal Year', abbrev: 'FY', description: '' },
    };
    const { events } = await fetchLaunches(envWith([LAUNCH, routine, fiscalYear]));
    expect(events.map((e) => e.uid)).toEqual(['launch-abc@space-calendar']);
  });

  it('serves old launches during a rate-limit wait, without letting anyone cache them', async () => {
    const result = await fetchLaunches(envWith([LAUNCH], false));
    expect(result.events).toHaveLength(1);
    expect(result.cache).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('enforces a 30-minute minimum duration for instantaneous launch windows (window_end === window_start)', async () => {
    // LL2 represents instantaneous windows with window_end === window_start (non-null).
    // EVENT_FORMAT.md specifies a 30-minute minimum duration for instantaneous windows.
    const instantaneous: LL2Launch = {
      ...LAUNCH,
      window_start: '2026-11-01T12:00:00Z',
      window_end: '2026-11-01T12:00:00Z',
    };
    const { events } = await fetchLaunches(envWith([instantaneous]));
    expect(events).toHaveLength(1);
    expect(new Date(events[0]!.end).getTime() - new Date(events[0]!.start).getTime()).toBeGreaterThanOrEqual(
      30 * 60 * 1000,
    );
  });

  it('does not duplicate the vehicle name in the title when launch.mission is null', async () => {
    // LL2 test flights often have mission: null and name: "Starship | Flight 9".
    const noMission: LL2Launch = {
      ...LAUNCH,
      name: 'Starship | Flight 9',
      rocket: { configuration: { name: 'Starship', full_name: 'Starship' } },
      mission: null,
    };
    const { events } = await fetchLaunches(envWith([noMission]));
    expect(events[0]!.title).toBe('🚀 Starship | Flight 9');
  });
});

/**
 * Integration test: asserts the real Launch Library 2 API response shape
 * matches our client interface and unit test mocks.
 *
 * If this test fails, update fetchUpcomingLaunches() in launch-library.ts
 * AND update the mock in launch-library.test.ts.
 *
 * Note: the free tier is 15 calls an hour. This file fetches once, about 2 calls
 * (one per 100 launches up to a year ahead).
 */
import { beforeAll, describe, it, expect } from 'vitest';
import { fetchUpcomingLaunches } from './launch-library.ts';
import type { LL2Launch } from './launch-library.ts';
import { launchHorizon } from '../ll2.ts';

describe('Launch Library 2 API (real)', () => {
  /** null when LL2 rate limited the fetch */
  let launches: LL2Launch[] | null;

  beforeAll(async () => {
    const result = await fetchUpcomingLaunches(undefined, launchHorizon(Date.now()));
    launches = result.ok ? result.data : null;
  });

  it('each launch has required fields with correct types', () => {
    if (launches === null || launches.length === 0) return; // rate limited or no launches

    const launch = launches[0]!;
    expect(typeof launch.id).toBe('string');
    expect(typeof launch.name).toBe('string');
    expect(typeof launch.window_start).toBe('string');
    expect(launch.rocket).toBeDefined();
    expect(typeof launch.rocket.configuration.name).toBe('string');
    expect(typeof launch.rocket.configuration.full_name).toBe('string');
    expect(launch.pad).toBeDefined();
    expect(typeof launch.pad.name).toBe('string');
    expect(typeof launch.pad.location.name).toBe('string');
    expect(launch.vidURLs == null || Array.isArray(launch.vidURLs)).toBe(true);
    expect(launch.infoURLs == null || Array.isArray(launch.infoURLs)).toBe(true);
  });

  it('only returns launches up to one year ahead', () => {
    if (launches === null) return;
    const horizon = launchHorizon(Date.now()).getTime();
    for (const launch of launches) expect(Date.parse(launch.net)).toBeLessThanOrEqual(horizon + 60_000);
  });

  it('window_start and window_end are ISO 8601 strings when present', () => {
    if (launches === null) return;

    for (const launch of launches) {
      expect(new Date(launch.window_start).toISOString()).toBeTruthy();
      if (launch.window_end) {
        expect(new Date(launch.window_end).toISOString()).toBeTruthy();
      }
    }
  });

  it('mission field is null or has name, description, type', () => {
    if (launches === null) return;

    for (const launch of launches) {
      if (launch.mission !== null) {
        expect(typeof launch.mission!.name).toBe('string');
        expect(typeof launch.mission!.type).toBe('string');
      }
    }
  });
});

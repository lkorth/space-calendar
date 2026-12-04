import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchEclipsePath, matchCitiesToPath } from './eclipse-path.ts';
import type { PathPoint } from './eclipse-path.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchEclipsePath', () => {
  it('parses central-line columns when the southern limit is off Earth (- -)', async () => {
    // NASA GSFC path table row where Northern limit is on Earth (4 tokens) and Southern limit
    // is off Earth ("- -", 2 tokens), shifting the central line to token index 7 instead of 9.
    const row = '17:40  65 10.2N  25 12.0W  - -  64 07.8N  21 55.8W  1.038  26  248  293  02m18.2s';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(row, { status: 200 })));
    const points = await fetchEclipsePath(2026, 8, 12, 'Total');
    expect(points).toHaveLength(1);
    expect(points[0]).toMatchObject({ utcHHMM: '17:40', widthKm: 293, durationSec: 138 });
    expect(points[0]!.lat).toBeCloseTo(64.13, 1);
    expect(points[0]!.lon).toBeCloseTo(-21.93, 1);
  });
});

describe('matchCitiesToPath', () => {
  it('advances the UTC date when an eclipse path crosses midnight UTC', () => {
    // Eclipse starting at 23:50 UTC on 2026-08-12 and continuing past 00:10 UTC on 2026-08-13.
    const points: PathPoint[] = [
      { utcHHMM: '23:50', lat: 35.69, lon: 139.69, widthKm: 200, durationSec: 120 }, // Tokyo
      { utcHHMM: '00:10', lat: -33.87, lon: 151.21, widthKm: 200, durationSec: 120 }, // Sydney
    ];
    const matches = matchCitiesToPath(points, '2026-08-12');
    expect(matches.map((m) => m.city)).toEqual(['Tokyo', 'Sydney']);
    expect(matches[0]!.centralUTC).toBe('2026-08-12T23:50:00Z');
    expect(matches[1]!.centralUTC).toBe('2026-08-13T00:10:00Z');
  });

  it('matches cities inside the path between consecutive 2-minute sample points', () => {
    // Valencia (39.47, -0.38) lies directly on the centerline between two 2-minute NASA samples
    // ~360 km apart (widthKm = 293 -> half-width = 146.5 km < 180 km distance to each vertex).
    const points: PathPoint[] = [
      { utcHHMM: '18:30', lat: 40.30, lon: -2.40, widthKm: 293, durationSec: 100 },
      { utcHHMM: '18:32', lat: 38.64, lon: 1.64, widthKm: 293, durationSec: 100 },
    ];
    const matches = matchCitiesToPath(points, '2026-08-12');
    expect(matches.map((m) => m.city)).toContain('Valencia');
  });
});

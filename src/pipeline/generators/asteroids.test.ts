import { describe, it, expect, vi, afterEach } from 'vitest';
import { isNotableApproach, asteroidsGenerator } from './asteroids.ts';
import type { ParsedCloseApproach } from '../clients/jpl.ts';

function approach(dist_ld: number, h: number): ParsedCloseApproach {
  return { des: 'TEST', cd: '2026-Jan-01 00:00', dist_au: dist_ld / 389.17, dist_ld, v_rel_kms: 10, h };
}

describe('isNotableApproach', () => {
  describe('standard objects (dist > 1 LD)', () => {
    it('includes large objects within 10 LD', () => {
      expect(isNotableApproach(approach(5.0, 18))).toBe(true);
    });

    it('excludes small objects beyond 1 LD even within 10 LD', () => {
      expect(isNotableApproach(approach(5.0, 27))).toBe(false);
    });

    it('excludes large objects beyond 10 LD', () => {
      expect(isNotableApproach(approach(11.0, 18))).toBe(false);
    });

    it('includes large objects exactly at 10 LD boundary', () => {
      expect(isNotableApproach(approach(10.0, 22))).toBe(true);
    });
  });

  describe('sub-lunar objects (dist <= 1 LD)', () => {
    it('includes Chelyabinsk-class objects (H ~26, ~22m)', () => {
      expect(isNotableApproach(approach(0.5, 26))).toBe(true);
    });

    it('includes objects up to H 26.5 (~18m)', () => {
      expect(isNotableApproach(approach(0.24, 26.318))).toBe(true);
    });

    it('includes building-sized objects (H ~25, ~35m)', () => {
      expect(isNotableApproach(approach(0.23, 25))).toBe(true);
    });

    it('excludes very small objects that burn up (H > 26.5)', () => {
      expect(isNotableApproach(approach(0.5, 27))).toBe(false);
    });

    it('includes sub-lunar objects that also pass the standard H cutoff', () => {
      expect(isNotableApproach(approach(0.8, 22))).toBe(true);
    });

    it('includes objects exactly at 1 LD boundary with sub-lunar H cutoff', () => {
      expect(isNotableApproach(approach(1.0, 26))).toBe(true);
    });
  });
});

describe('asteroidsGenerator', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sorts close approaches chronologically rather than alphabetically by month abbreviation', async () => {
    // a.cd is "YYYY-Mon-DD HH:MM"; sorting by a.cd.localeCompare(b.cd) puts Apr and Aug before Feb.
    const cadBody = JSON.stringify({
      signature: { source: 'NASA/JPL CAD', version: '1.5' },
      count: '3',
      fields: ['des', 'cd', 'dist', 'dist_min', 'v_rel', 'h'],
      data: [
        ['2026 A', '2026-Apr-14 16:15', '0.01', '0.01', '10', '20'],
        ['2026 B', '2026-Feb-16 08:00', '0.01', '0.01', '10', '20'],
        ['2026 C', '2026-Aug-10 12:00', '0.01', '0.01', '10', '20'],
      ],
    });
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(new Response(cadBody, { status: 200 }))));

    const events = await asteroidsGenerator.generate(2026);
    expect(events.map((e) => e.start)).toEqual([
      '2026-02-16T08:00:00.000Z',
      '2026-04-14T16:15:00.000Z',
      '2026-08-10T12:00:00.000Z',
    ]);
  });
});

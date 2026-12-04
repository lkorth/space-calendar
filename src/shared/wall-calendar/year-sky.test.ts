import { describe, it, expect } from 'vitest';
import { LocalClock, formatDay } from './clock.ts';
import { daysOfYear, milkyWay, nights, sunDays } from './year-sky.ts';

const MADRID = { lat: 40, lon: -4 };
const clock = new LocalClock('Europe/Madrid');
const days = daysOfYear(2027);

describe('daysOfYear', () => {
  it('knows leap years', () => {
    expect(daysOfYear(2027)).toHaveLength(365);
    expect(daysOfYear(2028)).toHaveLength(366);
  });
});

describe('nights', () => {
  it('runs from sunset to the next sunrise in clock hours', () => {
    const all = nights(days, sunDays(days, clock, MADRID), clock, MADRID);
    const jan15 = all[14]!;
    expect(jan15.sunset).toBeCloseTo(18.25, 1);
    expect(jan15.sunrise).toBeCloseTo(32.6, 1);
    expect(jan15.dusk!).toBeGreaterThan(jan15.sunset);
    expect(jan15.dawn!).toBeLessThan(jan15.sunrise);
    for (const night of all) {
      for (const [a, b] of night.moonUp) {
        expect(a).toBeGreaterThanOrEqual(night.sunset - 0.01);
        expect(b).toBeLessThanOrEqual(night.sunrise + 0.01);
      }
    }
  });

  it('is empty under the midnight sun and unbroken in polar night', () => {
    const place = { lat: 70, lon: 25 };
    const oslo = new LocalClock('Europe/Oslo');
    const all = nights(days, sunDays(days, oslo, place), oslo, place);
    const june = all[171]!;
    expect(june.sunrise - june.sunset).toBeCloseTo(0, 1);
    expect(june.dusk).toBeNull();
    expect(june.moonUp).toEqual([]);
    const december = all[354]!;
    expect(december.sunrise - december.sunset).toBeCloseTo(24, 1);
  });

  it('gives summer nights at 55° N a sunset but no full darkness', () => {
    const place = { lat: 55, lon: -3 };
    const london = new LocalClock('Europe/London');
    const june = nights(days, sunDays(days, london, place), london, place)[171]!;
    expect(june.sunset).toBeGreaterThan(21);
    expect(june.dusk).toBeNull();
  });
});

describe('milkyWay', () => {
  it('finds the same windows as the calendar feed and drops lone nights', () => {
    const { hours, best } = milkyWay(days, clock, MADRID);
    const starts = hours.flatMap((h, i) => (h > 0 && !hours[i - 1] ? [formatDay(days[i]!)] : []));
    const ends = hours.flatMap((h, i) => (h > 0 && !hours[i + 1] ? [formatDay(days[i]!)] : []));
    expect(starts).toEqual(['MAY 2', 'MAY 29', 'JUN 25', 'JUL 25']);
    expect(ends).toEqual(['MAY 14', 'JUN 12', 'JUL 9', 'AUG 5']);
    expect(best).not.toBeNull();
  });

  it('finds none where the core never rises high enough', () => {
    expect(milkyWay(days, new LocalClock('Europe/Oslo'), { lat: 60, lon: 10 }).best).toBeNull();
  });

  it('fills the one night a year that the scan skips', () => {
    const places = [
      { lat: -34, lon: 151, tz: 'Australia/Sydney', year: 2026, skipped: 'JUL 18' },
      { lat: 33, lon: -112, tz: 'America/Phoenix', year: 2027, skipped: 'APR 9' },
    ];
    for (const { lat, lon, tz, year, skipped } of places) {
      const all = daysOfYear(year);
      const { hours } = milkyWay(all, new LocalClock(tz), { lat, lon });
      expect(hours[all.findIndex((d) => formatDay(d) === skipped)], tz).toBeGreaterThan(2);
    }
  });

  it('covers the southern season', () => {
    const { hours } = milkyWay(days, new LocalClock('Australia/Sydney'), { lat: -34, lon: 151 });
    expect(hours.filter((h) => h > 0).length).toBeGreaterThan(150);
  });

  it('finds no Milky Way nights in Ushuaia during December white nights', () => {
    // At 54.8°S in December the Sun never reaches -18° (zero astronomical darkness),
    // yet milkyWayWindowForNight inverts the sunHW === 12 check and reports ~28 nights.
    const ushuaia = { lat: -54.8, lon: -68.3 };
    const { hours } = milkyWay(days, new LocalClock('America/Argentina/Ushuaia'), ushuaia);
    const decemberHours = hours.filter((h, i) => new Date(days[i]!).getUTCMonth() === 11 && h > 0);
    expect(decemberHours).toEqual([]);
  });
});

describe('polar and antimeridian edge cases', () => {
  it('keeps consecutive solar noons ~24h apart and sunset <= sunrise near the antimeridian', () => {
    // When local noon sits on the ±π hourAngle branch cut, solarNoon jumps by ±24h
    // as the Equation of Time crosses zero, producing 48h/0h noon gaps and sunrise < sunset.
    for (const [place, tz] of [
      [{ lat: 0, lon: 180 }, 'UTC'],
      [{ lat: -90, lon: 0 }, 'Antarctica/McMurdo'],
    ] as const) {
      const zone = new LocalClock(tz);
      const suns = sunDays(days, zone, place);
      for (let i = 0; i < days.length; i++) {
        const diffHours = (suns[i + 1]!.noon - suns[i]!.noon) / 3_600_000;
        expect(diffHours, `${tz} day ${i}`).toBeGreaterThan(23);
        expect(diffHours, `${tz} day ${i}`).toBeLessThan(25);
      }
      const all = nights(days, suns, zone, place);
      for (let i = 0; i < all.length; i++) {
        expect(all[i]!.sunrise, `${tz} day ${i}`).toBeGreaterThanOrEqual(all[i]!.sunset - 0.01);
      }
    }
  });

  it('preserves sunset and astronomical darkness on polar transition days', () => {
    // sunCrossing discards both rise and set if either side does not cross the altitude.
    // At Tromsø (69.6°N, 18.9°E):
    // - On 2027-03-25 the Sun reaches -18.39° (real astronomical darkness), yet dusk/dawn are null.
    // - On 2027-07-25 the Sun sets below -0.833°, yet sunCrossing reports 'above' (24h daylight).
    const tromso = { lat: 69.6, lon: 18.9 };
    const oslo = new LocalClock('Europe/Oslo');
    const suns = sunDays(days, oslo, tromso);
    const all = nights(days, suns, oslo, tromso);
    const idx = (m: number, d: number) => days.indexOf(Date.UTC(2027, m - 1, d));

    const mar25 = all[idx(3, 25)]!;
    expect(mar25.dusk).not.toBeNull();
    expect(mar25.dawn).not.toBeNull();

    const jul25 = suns[idx(7, 25)]!;
    expect(jul25.sun).not.toBe('above');
  });
});

import { describe, it, expect } from 'vitest';
import type { CalendarEvent, CategorySlug } from '../models.ts';
import { LocalClock, formatDay } from './clock.ts';
import { fullMoonName, readYearEvents } from './events.ts';

const MADRID = { lat: 40, lon: -4 };
const clock = new LocalClock('Europe/Madrid');

function event(category: CategorySlug, uid: string, title: string, start: string, extra: Partial<CalendarEvent> = {}) {
  const allDay = !start.includes('T');
  return { uid, title, start, end: start, allDay, description: '', category, ...extra } satisfies CalendarEvent;
}

const read = (events: CalendarEvent[], place = MADRID, zone = clock, year = 2027) =>
  readYearEvents(events, year, zone, place);

describe('LocalClock', () => {
  it('converts across a daylight-saving change', () => {
    expect(clock.at(Date.UTC(2027, 0, 1), 21)).toBe(Date.UTC(2027, 0, 1, 20));
    expect(clock.at(Date.UTC(2027, 6, 1), 21)).toBe(Date.UTC(2027, 6, 1, 19));
    expect(clock.hoursAfter(Date.UTC(2027, 6, 1), Date.UTC(2027, 6, 1, 19))).toBe(21);
  });

  it('formats times and dates', () => {
    expect(clock.time(Date.UTC(2027, 0, 15, 6, 52))).toBe('7:52 AM');
    expect(clock.time(Date.UTC(2027, 0, 14, 23, 5))).toBe('12:05 AM');
    expect(clock.nearestHour(Date.UTC(2027, 7, 17, 7, 14))).toBe('9 AM');
    expect(formatDay(Date.UTC(2027, 11, 3))).toBe('DEC 3');
  });

  it('rounds to a whole hour across a 30-minute DST transition (Australia/Lord_Howe)', () => {
    // nearestHour rounds wall time, subtracts offset(ms), then re-applies offset(roundedMs)
    // in time(). Across Lord Howe's 30-minute DST shift this formats "1:30 AM" instead of a whole hour.
    const lordHowe = new LocalClock('Australia/Lord_Howe');
    expect(lordHowe.nearestHour(Date.UTC(2027, 3, 3, 14, 45))).toMatch(/^\d{1,2} [AP]M$/);
    expect(lordHowe.nearestHour(Date.UTC(2027, 9, 2, 15, 15))).toMatch(/^\d{1,2} [AP]M$/);
  });
});

describe('fullMoonName', () => {
  it('reads the name the calendar gives', () => {
    expect(fullMoonName('🌕 Full Moon — Wolf Moon (Supermoon)')).toBe('WOLF');
    expect(fullMoonName("🌕 Full Moon — Hunter's Moon")).toBe('HUNTER’S');
    expect(fullMoonName('🌕 Full Moon — Sturgeon Moon — Blue Moon')).toBe('BLUE');
    expect(fullMoonName('🌑 New Moon')).toBeNull();
  });
});

describe('readYearEvents', () => {
  it('puts timed events on their local date', () => {
    const { fullMoons, newMoons } = read([
      event('moon-phases', 'a', '🌕 Full Moon — Strawberry Moon', '2027-06-19T00:44:00.000Z'),
      event('moon-phases', 'b', '🌑 New Moon', '2027-07-04T03:02:00.000Z'),
      event('moon-phases', 'c', '🌑 New Moon', '2028-01-01T12:00:00.000Z'),
    ], { lat: 34, lon: -118 }, new LocalClock('America/Los_Angeles'));
    expect(fullMoons.map((m) => `${m.name} ${formatDay(m.day)}`)).toEqual(['STRAWBERRY JUN 18']);
    expect(newMoons.map(formatDay)).toEqual(['JUL 3']);
  });

  it('gives each shower the Moon of its peak night', () => {
    const shower = (slug: string, date: string) =>
      event('meteor-showers', `meteor-shower-${slug}-2027@space-calendar`, 'x', date);
    const { showers } = read([
      shower('quadrantids', '2027-01-04'), shower('delta-aquariids', '2027-07-30'), shower('geminids', '2027-12-14'),
    ]);
    expect(showers.map((s) => `${s.name} ${s.moonPercent}`)).toEqual([
      'QUADRANTIDS 7', 'DELTA AQUARIIDS 9', 'GEMINIDS 97',
    ]);
  });

  it('leaves out showers that do not rise at the place', () => {
    const all = ['quadrantids', 'perseids', 'geminids', 'ursids'].map((slug) =>
      event('meteor-showers', `meteor-shower-${slug}-2027@space-calendar`, 'x', '2027-12-14'));
    const names = (lat: number) => read(all, { lat, lon: 151 }).showers.map((s) => s.name);
    expect(names(52)).toEqual(['QUADRANTIDS', 'PERSEIDS', 'GEMINIDS', 'URSIDS']);
    expect(names(-34)).toEqual(['GEMINIDS']);
  });

  it('keeps the oppositions of naked-eye planets only', () => {
    const { oppositions } = read([
      event('oppositions', 'opposition-jupiter-2027-02-11@space-calendar', 'x', '2027-02-11'),
      event('oppositions', 'opposition-neptune-2027-09-29@space-calendar', 'x', '2027-09-29'),
    ]);
    expect(oppositions).toEqual([{ day: Date.UTC(2027, 1, 11), name: 'JUPITER' }]);
  });

  const lunar = (start: string, end: string, greatest: string) =>
    event('eclipses-lunar', 'e', '🌕 Penumbral Lunar Eclipse', start, {
      end, contactTimes: [{ label: 'Greatest eclipse', utc: greatest }],
    });

  it('decides which lunar eclipses can be seen from the place', () => {
    const { eclipses } = read([
      lunar('2027-02-20T21:14:00Z', '2027-02-21T01:14:00Z', '2027-02-20T23:14:00Z'),
      lunar('2027-07-18T15:59:00Z', '2027-07-18T16:09:00Z', '2027-07-18T16:04:00Z'),
      lunar('2027-08-17T05:25:00Z', '2027-08-17T09:03:00Z', '2027-08-17T07:14:00Z'),
    ]);
    // July's lasts ten minutes and cannot be seen from anywhere.
    expect(eclipses.map((e) => [formatDay(e.day), e.visible])).toEqual([['FEB 21', true], ['AUG 17', true]]);
    expect(eclipses.map((e) => e.when)).toEqual(['AROUND 12 AM', 'AT MOONSET']);
  });

  it('marks a lunar eclipse below the horizon as not visible', () => {
    const { eclipses } = read(
      [lunar('2027-08-17T05:25:00Z', '2027-08-17T09:03:00Z', '2027-08-17T07:14:00Z')],
      { lat: 28, lon: 77 },
      new LocalClock('Asia/Kolkata'),
    );
    expect(eclipses[0]!.visible).toBe(false);
    expect(eclipses[0]!.when).toBeUndefined();
  });

  it('decides which solar eclipses can be seen from the place', () => {
    const solar = [
      event('eclipses-solar', 's1', '🌑 Annular Solar Eclipse', '2027-02-06'),
      event('eclipses-solar', 's2', '🌑 Total Solar Eclipse', '2027-08-02'),
    ];
    const sydney = read(solar, { lat: -34, lon: 151 }, new LocalClock('Australia/Sydney'));
    expect(sydney.eclipses.map((e) => e.visible)).toEqual([false, false]);
    // Luxor is on the center line of the 2027 August total eclipse; Madrid is off it.
    const luxor = read(solar, { lat: 25.7, lon: 32.6 }, new LocalClock('Africa/Cairo')).eclipses[1]!;
    expect([luxor.visible, luxor.type]).toEqual([true, 'Total']);
    const madrid = read(solar).eclipses[1]!;
    expect([madrid.visible, madrid.type, formatDay(madrid.day)]).toEqual([true, 'Partial', 'AUG 2']);
  });

  it('detects central annularity even when greatest eclipse falls between 5-minute samples', () => {
    // Accra (5.56°N, 0.19°W) is inside the 2027-02-06 annular path (true min separation 0.0143°
    // at 17:52:30 UTC), but the coarse 5-minute grid samples 17:50 (0.0238°) and 17:55 (0.0247°)
    // and misclassifies it as Partial.
    const annular = [event('eclipses-solar', 's1', '🌑 Annular Solar Eclipse', '2027-02-06')];
    const accra = read(annular, { lat: 5.56, lon: -0.19 }, new LocalClock('Africa/Accra')).eclipses[0]!;
    expect([accra.visible, accra.type]).toEqual([true, 'Annular']);
  });

  it('keeps an eclipse that is still under way as the Sun sets', () => {
    // At 76°S 150°W the 2026-02-17 eclipse is closest just after sunset. The search must stop
    // at the horizon rather than refine to a moment when the Sun is already down.
    const annular = [event('eclipses-solar', 's1', '🌑 Annular Solar Eclipse', '2026-02-17')];
    const found = read(annular, { lat: -76, lon: -150 }, new LocalClock('UTC'), 2026).eclipses[0]!;
    expect([found.visible, found.type]).toEqual([true, 'Partial']);
  });

  it('does not misclassify an unnamed Full Moon as a New Moon', () => {
    // fullMoonName('🌕 Full Moon') returns '' (falsy), so readYearEvents pushes it into newMoons.
    const { fullMoons, newMoons } = read([
      event('moon-phases', 'a', '🌕 Full Moon', '2027-01-22T12:17:00.000Z'),
    ]);
    expect(fullMoons).toHaveLength(1);
    expect(newMoons).toHaveLength(0);
  });
});

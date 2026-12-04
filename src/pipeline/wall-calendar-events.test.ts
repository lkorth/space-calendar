import { describe, it, expect } from 'vitest';
import type { CalendarEvent, CategorySlug } from '../shared/models.ts';
import { wallCalendarYears, selectWallCalendarEvents } from './wall-calendar-events.ts';

const event = (uid: string, category: CategorySlug, start: string): CalendarEvent => ({
  uid, category, start, end: start, title: 't', allDay: true, description: 'long text', url: 'https://example.com',
});

describe('wallCalendarYears', () => {
  it('covers this calendar year and the next', () => {
    expect(wallCalendarYears(new Date('2026-11-25T00:00:00Z'))).toEqual([2026, 2027]);
  });
});

describe('selectWallCalendarEvents', () => {
  it('keeps whole years of the wall calendar categories, once each and in order', () => {
    const picked = selectWallCalendarEvents(
      [
        event('late', 'moon-phases', '2027-12-28'),
        event('early', 'moon-phases', '2026-01-03'),
        event('early', 'moon-phases', '2026-01-03'),
        event('outside', 'moon-phases', '2028-01-01'),
        event('launch', 'launches', '2027-01-01'),
      ],
      [2026, 2027],
    );
    expect(picked.map((e) => e.uid)).toEqual(['early', 'late']);
  });

  it('drops text a wall calendar does not print', () => {
    const [picked] = selectWallCalendarEvents([event('a', 'oppositions', '2027-02-11')], [2027]);
    expect(picked!.description).toBe('');
    expect(picked!.url).toBeUndefined();
  });

  it('keeps a lunar eclipse starting late Dec 31 UTC whose greatest eclipse falls on Jan 1 of a selected year', () => {
    // readYearEvents places a lunar eclipse on clock.dayOf(greatest), which is 2029-01-01 even in UTC,
    // but selectWallCalendarEvents checks new Date(e.start).getUTCFullYear() (2028) and drops it.
    const midnightEclipse: CalendarEvent = {
      uid: 'eclipse-lunar-2029-01-01@space-calendar',
      category: 'eclipses-lunar',
      title: '🌕 Total Lunar Eclipse',
      start: '2028-12-31T21:45:00Z',
      end: '2029-01-01T03:15:00Z',
      allDay: false,
      description: '',
      contactTimes: [{ label: 'Greatest eclipse', utc: '2029-01-01T00:30:00Z' }],
    };
    const picked = selectWallCalendarEvents([midnightEclipse], [2029, 2030]);
    expect(picked.map((e) => e.uid)).toContain(midnightEclipse.uid);
  });
});

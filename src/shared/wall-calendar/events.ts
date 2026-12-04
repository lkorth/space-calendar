/** The dated events on a wall calendar, read from the same calendar data the feed serves. Events are
 *  recognized by UID, which is stable, rather than by title, which is not. The one exception
 *  is a full moon's name, which only the title carries. */
import type { CalendarEvent, CategorySlug } from '../models.ts';
import { showerOf, showerVisibleFrom } from '../shower-visibility.ts';
import { DAY_MS, HOUR_MS } from './clock.ts';
import type { LocalClock } from './clock.ts';
import { moonAltitude, moonPhase, moonPosition, sunAltitude, sunMoonSeparation, sunPosition } from './sky.ts';
import type { Place } from './sky.ts';

/** Categories a wall calendar draws, kept for whole calendar years in data/wall-calendar-events.json. */
export const WALL_CALENDAR_CATEGORIES: readonly CategorySlug[] = [
  'moon-phases', 'eclipses-solar', 'eclipses-lunar', 'solstices-equinoxes', 'meteor-showers', 'oppositions',
];

/** Oppositions worth a label. Uranus and Neptune need a telescope. */
const OPPOSITION_PLANETS = new Set(['mars', 'jupiter', 'saturn']);

/** A shallower graze of Earth's outer shadow cannot be seen. */
const MIN_LUNAR_ECLIPSE_MS = HOUR_MS;

const SUN_RADIUS_KM = 696_000;
const MOON_RADIUS_KM = 1_737.4;
const EARTH_RADIUS_KM = 6_371;
const DEG = 180 / Math.PI;

export interface FullMoon { day: number; name: string }

export interface Eclipse {
  day: number;
  kind: 'lunar' | 'solar';
  /** Penumbral, Partial, Total, Annular or Hybrid */
  type: string;
  visible: boolean;
  /** "AROUND 3 AM", "AT MOONRISE", … Only when visible. */
  when?: string;
}

export interface Dated { day: number; name: string }
export interface Shower extends Dated { moonPercent: number }

export interface YearEvents {
  fullMoons: FullMoon[];
  newMoons: number[];
  eclipses: Eclipse[];
  /** Month 3, 6, 9 or 12 */
  seasons: { day: number; month: number }[];
  showers: Shower[];
  oppositions: Dated[];
}

export function readYearEvents(
  events: readonly CalendarEvent[],
  year: number,
  clock: LocalClock,
  place: Place,
): YearEvents {
  const out: YearEvents = { fullMoons: [], newMoons: [], eclipses: [], seasons: [], showers: [], oppositions: [] };
  const inYear = (day: number) => new Date(day).getUTCFullYear() === year;

  for (const event of [...events].sort((a, b) => a.start.localeCompare(b.start))) {
    // An all-day event already names its date; a timed one falls on a local date.
    const day = event.allDay ? Date.parse(event.start.slice(0, 10)) : clock.dayOf(Date.parse(event.start));

    if (event.category === 'eclipses-lunar') {
      const eclipse = lunarEclipse(event, clock, place);
      if (eclipse && inYear(eclipse.day)) out.eclipses.push(eclipse);
      continue;
    }
    if (event.category === 'eclipses-solar') {
      const eclipse = solarEclipse(event, day, clock, place);
      if (inYear(eclipse.day)) out.eclipses.push(eclipse);
      continue;
    }
    if (!inYear(day)) continue;

    if (event.category === 'moon-phases') {
      const name = fullMoonName(event.title);
      if (name !== null) out.fullMoons.push({ day, name });
      else out.newMoons.push(day);
    } else if (event.category === 'solstices-equinoxes') {
      out.seasons.push({ day, month: new Date(event.start).getUTCMonth() + 1 });
    } else if (event.category === 'meteor-showers') {
      const name = showerOf(event.uid);
      if (!name || !showerVisibleFrom(name, place.lat)) continue;
      // The Moon at 2 AM, in the hours when the shower is watched.
      const { fraction } = moonPhase(clock.at(day + DAY_MS, 2));
      out.showers.push({ day, name: name.replace(/-/g, ' ').toUpperCase(), moonPercent: Math.round(fraction * 100) });
    } else if (event.category === 'oppositions') {
      const planet = /^opposition-([a-z]+)-/.exec(event.uid)?.[1];
      if (planet && OPPOSITION_PLANETS.has(planet)) out.oppositions.push({ day, name: planet.toUpperCase() });
    }
  }
  return out;
}

/** "WOLF" from "🌕 Full Moon — Wolf Moon (Supermoon)", or null for a new moon. */
export function fullMoonName(title: string): string | null {
  if (!title.includes('Full Moon')) return null;
  if (title.includes('Blue Moon')) return 'BLUE';
  const name = /— (.+?) Moon/.exec(title)?.[1] ?? '';
  return name.toUpperCase().replace(/'/g, '’');
}

const eclipseType = (title: string) => /(Penumbral|Partial|Total|Annular|Hybrid)/.exec(title)?.[1] ?? 'Partial';

function lunarEclipse(event: CalendarEvent, clock: LocalClock, place: Place): Eclipse | null {
  const start = Date.parse(event.start);
  const end = Date.parse(event.end);
  if (end - start < MIN_LUNAR_ECLIPSE_MS) return null;
  const listed = event.contactTimes?.find(({ label }) => label.startsWith('Greatest'))?.utc;
  // The middle of the eclipse is the same moment to within a few minutes, so it stands in
  // when greatest eclipse is missing or falls outside the event.
  const parsed = listed ? Date.parse(listed) : NaN;
  const greatest = parsed >= start && parsed <= end ? parsed : (start + end) / 2;

  const up = (ms: number) => moonAltitude(ms, place) > 0;
  const visible = up(start) || up(greatest) || up(end);
  return {
    day: clock.dayOf(greatest),
    kind: 'lunar',
    type: eclipseType(event.title),
    visible,
    ...(visible && {
      when: up(greatest) ? `AROUND ${clock.nearestHour(greatest)}` : up(end) ? 'AT MOONRISE' : 'AT MOONSET',
    }),
  };
}

function solarEclipse(event: CalendarEvent, utcDay: number, clock: LocalClock, place: Place): Eclipse {
  // The event says only which UTC date; the Moon is near the Sun for a few hours of it.
  // Scan on a 5-minute grid, then refine the minimum separation to within a second so
  // central totality/annularity is never missed between coarse grid samples.
  const step = HOUR_MS / 12;
  let best: { ms: number; separation: number } | null = null;
  for (let ms = utcDay - 6 * HOUR_MS; ms <= utcDay + 30 * HOUR_MS; ms += step) {
    if (sunAltitude(ms, place) < -0.5) continue;
    const separation = sunMoonSeparation(ms, place);
    if (separation < 1.0 && (!best || separation < best.separation)) best = { ms, separation };
  }
  const type = eclipseType(event.title);
  if (!best) return { day: utcDay, kind: 'solar', type, visible: false };

  // Golden-section search on [best.ms - step, best.ms + step] for true closest approach.
  const phi = (Math.sqrt(5) - 1) / 2;
  let lo = best.ms - step;
  let hi = best.ms + step;
  let c = hi - phi * (hi - lo);
  let d = lo + phi * (hi - lo);
  let fc = sunMoonSeparation(c, place);
  let fd = sunMoonSeparation(d, place);
  for (let i = 0; i < 20; i++) {
    if (fc < fd) {
      hi = d;
      d = c;
      fd = fc;
      c = hi - phi * (hi - lo);
      fc = sunMoonSeparation(c, place);
    } else {
      lo = c;
      c = d;
      fc = fd;
      d = lo + phi * (hi - lo);
      fd = sunMoonSeparation(d, place);
    }
  }
  let ms = (lo + hi) / 2;
  // When greatest eclipse falls just below the horizon, the closest approach anyone sees is at
  // sunrise or sunset: bisect back toward the visible grid sample to find that moment.
  if (sunAltitude(ms, place) < -0.5) {
    let below = ms;
    let above = best.ms;
    for (let i = 0; i < 20; i++) {
      const mid = (below + above) / 2;
      if (sunAltitude(mid, place) < -0.5) below = mid;
      else above = mid;
    }
    ms = above;
  }
  const separation = sunMoonSeparation(ms, place);

  // Compare against actual topocentric apparent angular semidiameters at greatest eclipse.
  const sun = sunPosition(ms);
  const moon = moonPosition(ms);
  const altRad = (Math.max(0, sunAltitude(ms, place)) * Math.PI) / 180;
  const topoMoonDist = moon.distanceKm - EARTH_RADIUS_KM * Math.sin(altRad);
  const sunRadiusDeg = Math.asin(SUN_RADIUS_KM / sun.distanceKm) * DEG;
  const moonRadiusDeg = Math.asin(MOON_RADIUS_KM / topoMoonDist) * DEG;
  if (separation >= sunRadiusDeg + moonRadiusDeg) return { day: utcDay, kind: 'solar', type, visible: false };

  // Total or annular only along a narrow track; anywhere else it is partial.
  const central = separation < Math.abs(moonRadiusDeg - sunRadiusDeg);
  return {
    day: clock.dayOf(ms),
    kind: 'solar',
    type: central ? type : 'Partial',
    visible: true,
    when: `AROUND ${clock.nearestHour(ms)}`,
  };
}

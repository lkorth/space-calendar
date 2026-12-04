/** When the galactic core is worth looking at from a place: the rules behind both the
 *  Milky Way calendar category and the year wheel, shared so the two agree. */

// Galactic center (Sagittarius A*): RA 17h 45m 40s, Dec -29° 00' 28"
const GC_RA_H = 17 + 45 / 60 + 40 / 3600;
const GC_DEC_DEG = -(29 + 0 / 60 + 28 / 3600);

export const MIN_DARK_HOURS = 1.0;  // minimum moonless+dark+core overlap to count a night as good

const toRad = (d: number) => (d * Math.PI) / 180;

/** Minimum useful core altitude in degrees for a given latitude.
 *  At high latitudes the core never rises far, so a lower floor is used. */
export function minCoreAltDeg(lat: number): number {
  return Math.abs(lat) >= 43 ? 14 : 18;
}

/** Maximum transit altitude of the galactic core for an observer at `lat` degrees */
export function coreMaxAlt(lat: number): number {
  return 90 - Math.abs(lat - GC_DEC_DEG);
}

/** Hours per day that the galactic core is above `alt` degrees at `lat` degrees.
 *  Returns 0 if it never rises that high, 24 if circumpolar above that altitude. */
export function coreHoursAboveAlt(alt: number, lat: number): number {
  const cosHA =
    (Math.sin(toRad(alt)) - Math.sin(toRad(lat)) * Math.sin(toRad(GC_DEC_DEG))) /
    (Math.cos(toRad(lat)) * Math.cos(toRad(GC_DEC_DEG)));
  if (cosHA > 1) return 0;
  if (cosHA < -1) return 24;
  return (Math.acos(cosHA) * 2 * 180) / Math.PI / 15;
}

/** Hours of overlap between two windows on a 24h clock. Either window may wrap midnight. */
export function overlapHours(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  const step = 0.25;
  let overlap = 0;
  for (let h = 0; h < 24; h += step) {
    if (inWindow(h, aStart, aEnd) && inWindow(h, bStart, bEnd)) overlap += step;
  }
  return overlap;
}

export interface NightWindow {
  /** Total qualifying hours */
  hours: number;
  /** UTC hours from midnight of dateUTC when the window starts (may be > 24 if past midnight) */
  startHour: number;
  /** UTC hours from midnight of dateUTC when the window ends (may be > 24 if past midnight) */
  endHour: number;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function inWindow(h: number, s: number, e: number): boolean {
  if (s === e) return false;
  return s < e ? h >= s && h < e : h >= s || h < e;
}

function julianDate(year: number, month: number, day: number): number {
  if (month <= 2) { year--; month += 12; }
  const A = Math.floor(year / 100);
  const B = 2 - A + Math.floor(A / 4);
  return Math.floor(365.25 * (year + 4716)) + Math.floor(30.6001 * (month + 1)) + day + B - 1524.5;
}

function gmst0h(jd: number): number {
  const T = (Math.floor(jd + 0.5) - 0.5 - 2451545.0) / 36525;
  const gmst = 100.4606184 + 36000.77004 * T + 0.000387933 * T * T;
  return (((gmst / 15) % 24) + 24) % 24;
}

function sunPosition(jd: number): { ra: number; dec: number } {
  const n = jd - 2451545.0;
  const L = ((280.460 + 0.9856474 * n) % 360 + 360) % 360;
  const g = toRad(((357.528 + 0.9856003 * n) % 360 + 360) % 360);
  const lambda = toRad(L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g));
  const epsilon = toRad(23.439);
  return {
    ra: (((Math.atan2(Math.cos(epsilon) * Math.sin(lambda), Math.cos(lambda)) * 12) / Math.PI) + 24) % 24,
    dec: (Math.asin(Math.sin(epsilon) * Math.sin(lambda)) * 180) / Math.PI,
  };
}

// Low-precision moon position (~1° accuracy), sufficient for rise/set timing
function moonPosition(jd: number): { ra: number; dec: number } {
  const d = jd - 2451545.0;
  const Ldeg = ((218.316 + 13.176396 * d) % 360 + 360) % 360;
  const M = toRad(((134.963 + 13.064993 * d) % 360 + 360) % 360);
  const F = toRad(((93.272 + 13.229350 * d) % 360 + 360) % 360);
  const lon = toRad((Ldeg + 6.289 * Math.sin(M) + 360) % 360);
  const latMoon = toRad(5.128 * Math.sin(F));
  const epsilon = toRad(23.439);
  return {
    ra: (((Math.atan2(Math.cos(epsilon) * Math.sin(lon) - Math.tan(latMoon) * Math.sin(epsilon), Math.cos(lon)) * 12) / Math.PI) + 24) % 24,
    dec: (Math.asin(Math.sin(latMoon) * Math.cos(epsilon) + Math.cos(latMoon) * Math.sin(epsilon) * Math.sin(lon)) * 180) / Math.PI,
  };
}

// Sidereal time advances this much faster than UT; one sidereal hour is ~10 s shorter.
const SIDEREAL_RATE = 1.00273790935;

function transitUT(raHours: number, jd: number, lon: number): number {
  // gmst0h is sidereal time at 0h UT, so the sidereal hours until transit must be
  // converted to UT hours. Skipping this shifts transits late by up to ~4 minutes.
  return ((((raHours - gmst0h(jd) - lon / 15) % 24) + 24) % 24) / SIDEREAL_RATE;
}

// Returns the half-window in hours (0..12) for an object at `dec` to be above `alt` at `lat`.
// Returns null if the object never reaches `alt`, or 12 if always above it.
function hourAngleAtAlt(alt: number, lat: number, dec: number): number | null {
  const cosHA =
    (Math.sin(toRad(alt)) - Math.sin(toRad(lat)) * Math.sin(toRad(dec))) /
    (Math.cos(toRad(lat)) * Math.cos(toRad(dec)));
  if (cosHA > 1) return null;
  if (cosHA < -1) return 12;
  return (Math.acos(cosHA) * 180) / Math.PI / 15;
}

/** Compute the viewing window for a single night: the contiguous span where the galactic
 *  core is above the minimum altitude, it is astronomically dark, and the moon is below
 *  the horizon. dateUTC should be midnight UTC of the night in question.
 *
 *  The scan runs from local mean noon to the next local mean noon, so a window that spans
 *  midnight is found as a single block. startHour/endHour are UTC hours from midnight of
 *  dateUTC and may exceed 24 if the window extends into the following day.
 *
 *  Returns null if there is no qualifying overlap. */
export function milkyWayWindowForNight(dateUTC: Date, lat: number, lon: number): NightWindow | null {
  // Scan the 24h period starting at local mean solar noon of dateUTC so the scan window
  // is constant for a given longitude (never jumps by 24h when sidereal core transit crosses
  // 12h UTC) and always centers on local midnight.
  const scanStart = ((12 - lon / 15) % 24 + 24) % 24;
  const jd0h = julianDate(dateUTC.getUTCFullYear(), dateUTC.getUTCMonth() + 1, dateUTC.getUTCDate());
  // Evaluate solar and lunar positions at local midnight (the center of the scan) so
  // fast-moving lunar ephemeris is accurate for the actual night rather than up to 35h stale.
  const jd = jd0h + (scanStart + 12) / 24;

  const coreHW = hourAngleAtAlt(minCoreAltDeg(lat), lat, GC_DEC_DEG);
  if (coreHW === null || coreHW <= 0) return null;
  const coreAlwaysUp = coreHW >= 12;

  const sun = sunPosition(jd);
  const sunHW = hourAngleAtAlt(-18, lat, sun.dec);
  // sunHW === 12 means the Sun stays above -18° all day (white nights / midnight sun): no astronomical darkness.
  // sunHW === null means the Sun stays below -18° all day (24h polar astronomical night): dark all day.
  if (sunHW !== null && sunHW >= 12) return null;

  const moon = moonPosition(jd);
  const moonHW = hourAngleAtAlt(0, lat, moon.dec);
  const moonAlwaysUp = moonHW !== null && moonHW >= 12;
  if (moonAlwaysUp) return null;

  const moonNeverRises = moonHW === null;
  const moonTransit = transitUT(moon.ra, jd, lon);
  const moonRise = moonNeverRises ? -1 : ((moonTransit - moonHW!) % 24 + 24) % 24;
  const moonSet = moonNeverRises ? -1 : ((moonTransit + moonHW!) % 24 + 24) % 24;

  const sunTransit = transitUT(sun.ra, jd, lon);
  const darkStart = sunHW !== null ? ((sunTransit + sunHW) % 24 + 24) % 24 : 0;
  const darkEnd = sunHW !== null ? ((sunTransit - sunHW) % 24 + 24) % 24 : 24;

  const coreTransit = transitUT(GC_RA_H, jd, lon);
  const coreRise = coreAlwaysUp ? 0 : ((coreTransit - coreHW) % 24 + 24) % 24;
  const coreSet = coreAlwaysUp ? 24 : ((coreTransit + coreHW) % 24 + 24) % 24;

  const qualifies = (absoluteH: number): boolean => {
    const h = ((absoluteH % 24) + 24) % 24;
    const isDark = sunHW === null ? true : inWindow(h, darkStart, darkEnd);
    const coreUp = coreAlwaysUp ? true : inWindow(h, coreRise, coreSet);
    const moonDown = moonNeverRises ? true : !inWindow(h, moonRise, moonSet);
    return isDark && coreUp && moonDown;
  };

  // Find all contiguous qualifying segments in [scanStart, scanStart + 24) and take the
  // longest one so disconnected segments are never merged across a daylight/moonlight gap.
  const step = 0.25;
  const steps = Math.round(24 / step);
  let bestStart = -1;
  let bestEnd = -1;
  let bestCount = 0;
  let runStart = -1;
  let runCount = 0;

  for (let i = 0; i < steps; i++) {
    const absoluteH = scanStart + i * step;
    if (qualifies(absoluteH)) {
      if (runCount === 0) runStart = absoluteH;
      runCount++;
      if (runCount > bestCount) {
        bestCount = runCount;
        bestStart = runStart;
        bestEnd = absoluteH;
      }
    } else {
      runCount = 0;
    }
  }

  if (bestCount === 0) return null;

  // The scan only locates each edge to within one step; ending the window a full step
  // after the last dark sample could run it up to 15 minutes past astronomical dawn.
  // Bisect the step on each side to find where the condition actually flips.
  const scanEnd = scanStart + 24;
  const windowStart =
    bestStart <= scanStart || qualifies(bestStart - step)
      ? bestStart
      : findEdge(qualifies, bestStart, bestStart - step);
  const windowEnd =
    bestEnd + step >= scanEnd && qualifies(scanEnd - 1e-6)
      ? scanEnd
      : qualifies(bestEnd + step)
        ? bestEnd + step
        : findEdge(qualifies, bestEnd, bestEnd + step);
  const hours = windowEnd - windowStart;

  return { hours, startHour: windowStart, endHour: windowEnd };
}

/** Bisect between an hour where `test` holds and one where it does not, returning the
 *  crossing to within a second. */
function findEdge(test: (h: number) => boolean, inside: number, outside: number): number {
  while (Math.abs(outside - inside) > 1 / 3600) {
    const mid = (inside + outside) / 2;
    if (test(mid)) inside = mid;
    else outside = mid;
  }
  return (inside + outside) / 2;
}

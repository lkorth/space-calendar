/**
 * NASA GSFC per-eclipse central path tables.
 * Source: https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE{date}{type}path.html
 *
 * Parses the fixed-width central-line table and matches a curated city list
 * against the path of totality/annularity.
 */

export interface PathPoint {
  /** HH:MM UTC */
  utcHHMM: string;
  /** decimal degrees, positive = N */
  lat: number;
  /** decimal degrees, positive = E */
  lon: number;
  widthKm: number;
  durationSec: number;
}

export interface PathLocation {
  city: string;
  country: string;
  /** ISO 8601 UTC — moment of central eclipse */
  centralUTC: string;
  /** ISO 8601 UTC — start of totality/annularity (central − duration/2) */
  c2UTC: string;
  /** ISO 8601 UTC — end of totality/annularity (central + duration/2) */
  c3UTC: string;
  durationSec: number;
}

/** Major cities with [lat, lon] for matching against eclipse paths */
const CITIES: Array<{ city: string; country: string; lat: number; lon: number }> = [
  { city: 'Reykjavik',      country: 'Iceland',        lat:  64.13, lon: -21.93 },
  { city: 'Tórshavn',       country: 'Faroe Islands',  lat:  62.01, lon:  -6.77 },
  { city: 'Bergen',         country: 'Norway',         lat:  60.39, lon:   5.32 },
  { city: 'Oslo',           country: 'Norway',         lat:  59.91, lon:  10.75 },
  { city: 'Stockholm',      country: 'Sweden',         lat:  59.33, lon:  18.07 },
  { city: 'Helsinki',       country: 'Finland',        lat:  60.17, lon:  24.94 },
  { city: 'London',         country: 'UK',             lat:  51.51, lon:  -0.13 },
  { city: 'Paris',          country: 'France',         lat:  48.86, lon:   2.35 },
  { city: 'Amsterdam',      country: 'Netherlands',    lat:  52.37, lon:   4.90 },
  { city: 'Berlin',         country: 'Germany',        lat:  52.52, lon:  13.40 },
  { city: 'Madrid',         country: 'Spain',          lat:  40.42, lon:  -3.70 },
  { city: 'Barcelona',      country: 'Spain',          lat:  41.39, lon:   2.15 },
  { city: 'Lisbon',         country: 'Portugal',       lat:  38.72, lon:  -9.14 },
  { city: 'Rome',           country: 'Italy',          lat:  41.90, lon:  12.50 },
  { city: 'Valencia',       country: 'Spain',          lat:  39.47, lon:  -0.38 },
  { city: 'Palma',          country: 'Spain',          lat:  39.57, lon:   2.65 },
  { city: 'Algiers',        country: 'Algeria',        lat:  36.74, lon:   3.06 },
  { city: 'Tunis',          country: 'Tunisia',        lat:  36.82, lon:  10.17 },
  { city: 'Casablanca',     country: 'Morocco',        lat:  33.59, lon:  -7.62 },
  { city: 'Fes',            country: 'Morocco',        lat:  34.03, lon:  -5.00 },
  { city: 'Tripoli',        country: 'Libya',          lat:  32.90, lon:  13.18 },
  { city: 'Cairo',          country: 'Egypt',          lat:  30.04, lon:  31.24 },
  { city: 'Istanbul',       country: 'Turkey',         lat:  41.01, lon:  28.95 },
  { city: 'Athens',         country: 'Greece',         lat:  37.98, lon:  23.73 },
  { city: 'Ankara',         country: 'Turkey',         lat:  39.93, lon:  32.86 },
  { city: 'New York',       country: 'USA',            lat:  40.71, lon: -74.01 },
  { city: 'Toronto',        country: 'Canada',         lat:  43.65, lon: -79.38 },
  { city: 'Mexico City',    country: 'Mexico',         lat:  19.43, lon: -99.13 },
  { city: 'São Paulo',      country: 'Brazil',         lat: -23.55, lon: -46.63 },
  { city: 'Buenos Aires',   country: 'Argentina',      lat: -34.60, lon: -58.38 },
  { city: 'Dubai',          country: 'UAE',            lat:  25.20, lon:  55.27 },
  { city: 'Mumbai',         country: 'India',          lat:  19.08, lon:  72.88 },
  { city: 'Tokyo',          country: 'Japan',          lat:  35.69, lon: 139.69 },
  { city: 'Sydney',         country: 'Australia',      lat: -33.87, lon: 151.21 },
  { city: 'Nuuk',           country: 'Greenland',      lat:  64.18, lon: -51.74 },
  { city: 'Longyearbyen',   country: 'Svalbard',       lat:  78.22, lon:  15.63 },
];

const MONTH_ABBR = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

function typeCode(type: string): string {
  if (type === 'Total') return 'T';
  if (type === 'Annular') return 'A';
  if (type === 'Hybrid') return 'H';
  return 'P';
}

function parseDurationSec(s: string): number {
  const m = s.match(/(\d+)m([\d.]+)s/);
  if (!m) return 0;
  return Math.round(parseInt(m[1]!) * 60 + parseFloat(m[2]!));
}

function parseMinDir(minStr: string): { val: number; dir: string } {
  return { val: parseFloat(minStr.slice(0, -1)), dir: minStr.slice(-1) };
}

function toDecimal(deg: string, minDir: string): number {
  const d = parseInt(deg) + parseMinDir(minDir).val / 60;
  const dir = parseMinDir(minDir).dir;
  return dir === 'S' || dir === 'W' ? -d : d;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a = Math.sin(dLat / 2) ** 2 +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function addSeconds(isoBase: string, sec: number): string {
  return new Date(Date.parse(isoBase) + sec * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
}

function toISOSeconds(ms: number): string {
  return new Date(Math.round(ms / 1000) * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
}

export async function fetchEclipsePath(
  year: number, month: number, day: number, type: string,
): Promise<PathPoint[]> {
  if (type === 'Partial') return [];
  const mon = MONTH_ABBR[month - 1]!;
  const dd = String(day).padStart(2, '0');
  const tc = typeCode(type);
  const url = `https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE${year}${mon}${dd}${tc}path.html`;

  let text: string;
  try {
    const res = await fetch(url);
    if (!res.ok) return [];
    text = await res.text();
  } catch {
    return [];
  }

  const points: PathPoint[] = [];
  for (const line of text.split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p.length < 14) continue;
    if (!/^\d{2}:\d{2}$/.test(p[0]!)) continue;

    // The final 9 columns are always the central line + geometry regardless of whether
    // the northern limit, southern limit, or both are off Earth ("- -"):
    // C_latDeg(+0) C_latMin(+1) C_lonDeg(+2) C_lonMin(+3) ratio(+4) alt(+5) az(+6) width(+7) dur(+8)
    const off = p.length - 9;

    try {
      const lat = toDecimal(p[off]!, p[off + 1]!);
      const lon = toDecimal(p[off + 2]!, p[off + 3]!);
      // Layout after central lat/lon: ratio(+4) alt(+5) az(+6) width(+7) duration(+8)
      const widthKm = parseInt(p[off + 7]!);
      const durationSec = parseDurationSec(p[off + 8]!);
      if (isNaN(lat) || isNaN(lon) || isNaN(widthKm)) continue;
      points.push({ utcHHMM: p[0]!, lat, lon, widthKm, durationSec });
    } catch {
      continue;
    }
  }
  return points;
}

export function matchCitiesToPath(
  points: PathPoint[], eclipseDateStr: string,
): PathLocation[] {
  if (points.length === 0) return [];

  // Assign absolute UTC timestamps along the path, advancing by +1 day when HH:MM crosses 00:00 UTC.
  const baseDayMs = Date.parse(`${eclipseDateStr}T00:00:00Z`);
  const timed: Array<PathPoint & { ms: number }> = [];
  let dayOffset = 0;
  let prevMin = -1;
  for (const pt of points) {
    const [hh, mm] = pt.utcHHMM.split(':').map(Number);
    const min = hh! * 60 + mm!;
    if (prevMin >= 0 && min < prevMin - 720) dayOffset += 1;
    prevMin = min;
    timed.push({ ...pt, ms: baseDayMs + (dayOffset * 1440 + min) * 60_000 });
  }

  const results: PathLocation[] = [];
  for (const { city, country, lat, lon } of CITIES) {
    let minDist = Infinity;
    let bestMs = 0;
    let bestWidthKm = 0;
    let bestDurationSec = 0;

    if (timed.length === 1) {
      const pt = timed[0]!;
      minDist = haversineKm(lat, lon, pt.lat, pt.lon);
      bestMs = pt.ms;
      bestWidthKm = pt.widthKm;
      bestDurationSec = pt.durationSec;
    } else {
      // Check perpendicular distance to each segment between consecutive path samples so
      // cities inside the shadow path between 2-minute NASA vertices are not missed.
      for (let i = 0; i < timed.length - 1; i++) {
        const a = timed[i]!;
        const b = timed[i + 1]!;
        // Skip antimeridian-wrapping interpolation artifacts; fall back to endpoint check.
        const dLonSeg = b.lon - a.lon;
        let t = 0;
        if (Math.abs(dLonSeg) <= 180) {
          const cosLat = Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
          const dx = dLonSeg * cosLat;
          const dy = b.lat - a.lat;
          const len2 = dx * dx + dy * dy;
          if (len2 > 0) {
            const px = (lon - a.lon) * cosLat;
            const py = lat - a.lat;
            t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
          }
        } else {
          t = haversineKm(lat, lon, b.lat, b.lon) < haversineKm(lat, lon, a.lat, a.lon) ? 1 : 0;
        }
        const projLat = a.lat + t * (b.lat - a.lat);
        const projLon = a.lon + t * (b.lon - a.lon);
        const d = haversineKm(lat, lon, projLat, projLon);
        if (d < minDist) {
          minDist = d;
          bestMs = a.ms + t * (b.ms - a.ms);
          bestWidthKm = a.widthKm + t * (b.widthKm - a.widthKm);
          bestDurationSec = Math.round(a.durationSec + t * (b.durationSec - a.durationSec));
        }
      }
    }

    if (minDist > bestWidthKm / 2) continue;

    const centralUTC = toISOSeconds(bestMs);
    const halfSec = Math.round(bestDurationSec / 2);
    results.push({
      city, country,
      centralUTC,
      c2UTC: addSeconds(centralUTC, -halfSec),
      c3UTC: addSeconds(centralUTC, halfSec),
      durationSec: bestDurationSec,
    });
  }

  // Sort by c2 time (west-to-east path order)
  results.sort((a, b) => a.c2UTC.localeCompare(b.c2UTC));
  return results;
}

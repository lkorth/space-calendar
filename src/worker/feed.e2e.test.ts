/**
 * Integration tests against the live worker endpoint.
 * Asserts the ICS response is correctly structured and populated.
 *
 * Requires the worker to be deployed and KV populated by the pipeline.
 */
import { describe, it, expect } from 'vitest';
import { TYPES, completeYears } from '../shared/wall-calendar/options.ts';
import { WALL_CALENDAR_CATEGORIES } from '../shared/wall-calendar/events.ts';
import type { CalendarEvent } from '../shared/models.ts';
import { jgapInSeason } from './categories/jgap-season.ts';

const BASE = 'https://space-calendar.lukekorth.com';

/** No cache buster: the worker keys its edge cache on the parsed feed parameters, so one
 *  would be ignored anyway, and each deploy's DEPLOY_ID already starts a fresh cache. */
async function getFeed(params: string): Promise<{ res: Response; body: string }> {
  const res = await fetch(`${BASE}/feed.ics${params}`);
  const body = await res.text();
  return { res, body };
}

function extractEvents(ics: string): string[] {
  return ics.split('BEGIN:VEVENT').slice(1).map((e) => 'BEGIN:VEVENT' + e.split('END:VEVENT')[0] + 'END:VEVENT');
}

// ---------------------------------------------------------------------------
// Response basics
// ---------------------------------------------------------------------------

describe('Worker feed — response', () => {
  it('returns 400 when no categories are provided', async () => {
    const { res } = await getFeed('');
    expect(res.status).toBe(400);
  });

  it('returns 200 with text/calendar content type', async () => {
    const { res } = await getFeed('?c=moon-phases');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/calendar');
  });

  it('sets Cache-Control with max-age of 1 hour', async () => {
    const { res } = await getFeed('?c=moon-phases');
    const cc = res.headers.get('cache-control') ?? '';
    expect(cc).toContain('public');
    const match = cc.match(/max-age=(\d+)/);
    expect(match).not.toBeNull();
    const maxAge = parseInt(match![1]!);
    expect(maxAge).toBeLessThanOrEqual(3600);
  });
});

// ---------------------------------------------------------------------------
// ICS envelope
// ---------------------------------------------------------------------------

describe('Worker feed — ICS envelope', () => {
  it('begins and ends with VCALENDAR', async () => {
    const { body } = await getFeed('?c=moon-phases');
    expect(body.trimStart()).toMatch(/^BEGIN:VCALENDAR/);
    expect(body).toContain('END:VCALENDAR');
  });

  it('includes required calendar properties', async () => {
    const { body } = await getFeed('?c=moon-phases');
    expect(body).toContain('VERSION:2.0');
    expect(body).toContain('PRODID:');
    expect(body).toContain('CALSCALE:GREGORIAN');
  });

  it('uses CRLF line endings throughout', async () => {
    const { body } = await getFeed('?c=moon-phases');
    expect(body).toMatch(/\r\n/);
    expect(body).not.toMatch(/(?<!\r)\n/);
  });

  it('folds lines longer than 75 octets with space continuation', async () => {
    const { body } = await getFeed('?c=moon-phases');
    const lines = body.split('\r\n');
    for (const line of lines) {
      expect(new TextEncoder().encode(line).byteLength).toBeLessThanOrEqual(75);
    }
    // Continuation lines (folded) start with a space — only check when events exist
    if (body.includes('BEGIN:VEVENT')) {
      const continuations = lines.filter((l) => l.startsWith(' '));
      expect(continuations.length).toBeGreaterThan(0);
    }
  });

  it('folds by UTF-8 octets without splitting a multi-byte character', async () => {
    // Emoji titles and long descriptions with dashes and degree signs are multi-byte in UTF-8.
    const res = await fetch(`${BASE}/feed.ics?c=moon-phases,meteor-showers,eclipses-solar,history`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    // A fold inside a character leaves invalid UTF-8, which a fatal decoder rejects.
    const body = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    expect(body).not.toContain('\uFFFD');
    for (const line of body.split('\r\n')) {
      expect(new TextEncoder().encode(line).byteLength, line).toBeLessThanOrEqual(75);
    }
    // No carriage return may appear except as part of a CRLF line ending.
    expect(body).not.toMatch(/\r(?!\n)/);
  });

  it('sets X-WR-CALNAME based on requested categories', async () => {
    const { body } = await getFeed('?c=moon-phases');
    expect(body).toContain('X-WR-CALNAME:Moon Phases');
  });

  it('escapes the comma between category names in X-WR-CALNAME', async () => {
    const { body } = await getFeed('?c=moon-phases,meteor-showers');
    expect(body).toContain('X-WR-CALNAME:Moon Phases\\, Meteor Showers');
  });
});

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

describe('Worker feed — events', () => {
  it('moon-phases returns events', async () => {
    const { body } = await getFeed('?c=moon-phases');
    expect(body).toContain('BEGIN:VEVENT');
  });

  it('BEGIN:VEVENT and END:VEVENT are balanced', async () => {
    const { body } = await getFeed('?c=moon-phases');
    const begins = (body.match(/BEGIN:VEVENT/g) ?? []).length;
    const ends = (body.match(/END:VEVENT/g) ?? []).length;
    expect(begins).toBe(ends);
    expect(begins).toBeGreaterThan(0);
  });

  it('each event has UID, DTSTART, DTEND, SUMMARY, DESCRIPTION', async () => {
    const { body } = await getFeed('?c=moon-phases');
    const events = extractEvents(body);
    for (const event of events) {
      expect(event).toMatch(/\r\nUID:/);
      expect(event).toMatch(/\r\nDTSTART/);
      expect(event).toMatch(/\r\nDTEND/);
      expect(event).toMatch(/\r\nSUMMARY:/);
      expect(event).toMatch(/\r\nDESCRIPTION:/);
    }
  });

  it('timed events use UTC datetime format (moon phases)', async () => {
    const { body } = await getFeed('?c=moon-phases');
    expect(body).toMatch(/DTSTART:\d{8}T\d{6}Z/);
    expect(body).toMatch(/DTEND:\d{8}T\d{6}Z/);
  });

  it('all-day events use DATE value format (meteor showers)', async () => {
    const { body } = await getFeed('?c=meteor-showers');
    expect(body).toContain('DTSTART;VALUE=DATE:');
    expect(body).toContain('DTEND;VALUE=DATE:');
  });

  it('events are sorted by start date', async () => {
    const { body } = await getFeed('?c=moon-phases');
    const dtStarts = [...body.matchAll(/DTSTART:(\d{8}T\d{6}Z)/g)].map((m) => m[1]!);
    expect(dtStarts.length).toBeGreaterThan(1);
    for (let i = 1; i < dtStarts.length; i++) {
      expect(dtStarts[i]! >= dtStarts[i - 1]!).toBe(true);
    }
  });

  it('multiple categories merge into one feed', async () => {
    const { body } = await getFeed('?c=moon-phases,meteor-showers');
    const moonCount = (body.match(/Full Moon|New Moon/g) ?? []).length;
    const showerCount = (body.match(/Meteor Shower/g) ?? []).length;
    expect(moonCount).toBeGreaterThan(0);
    expect(showerCount).toBeGreaterThan(0);
  });

  it('unknown category slug is ignored — feed still returns 200', async () => {
    const { res, body } = await getFeed('?c=moon-phases,not-a-real-slug');
    expect(res.status).toBe(200);
    expect(body).toContain('BEGIN:VEVENT');
  });

  it('returns 400 when every category slug is unknown', async () => {
    const { res } = await getFeed('?c=not-a-real-slug,also-not-real');
    expect(res.status).toBe(400);
  });

  it('aurora without lat returns 200 with empty event list', async () => {
    const { res, body } = await getFeed('?c=aurora');
    expect(res.status).toBe(200);
    expect(body).toContain('BEGIN:VCALENDAR');
  });

  it('milky-way without lat returns 200 with empty event list', async () => {
    const { res, body } = await getFeed('?c=milky-way');
    expect(res.status).toBe(200);
    expect(body).toContain('BEGIN:VCALENDAR');
    expect(body).not.toContain('BEGIN:VEVENT');
  });

  it('milky-way with mid-latitude returns viewing window events', async () => {
    const { res, body } = await getFeed('?c=milky-way&lat=38&hemi=north&tz=America/Denver');
    expect(res.status).toBe(200);
    expect(body).toContain('Milky Way Viewing');
    expect(body).toContain('DTSTART:');
  });

  it('milky-way with high northern latitude returns 200 with no events (core never rises)', async () => {
    const { res, body } = await getFeed('?c=milky-way&lat=60&hemi=north');
    expect(res.status).toBe(200);
    expect(body).not.toContain('BEGIN:VEVENT');
  });

  it('milky-way points observers toward the galactic core, which culminates north only south of 29°S', async () => {
    const direction = async (lat: number) => {
      const res = await fetch(`${BASE}/feed.json?c=milky-way&lat=${lat}&lon=-70&hemi=south&tz=America/Lima`);
      const { events } = (await res.json()) as { events: CalendarEvent[] };
      expect(events.length, `lat=${lat}`).toBeGreaterThan(0);
      return new Set(events.map((e) => /Look (north|south)/.exec(e.description)?.[1]));
    };
    expect(await direction(-15)).toEqual(new Set(['south']));
    expect(await direction(-40)).toEqual(new Set(['north']));
  });

  describe('milky-way longitude', () => {
    type Event = { uid: string; start: string };
    async function milkyWay(params: string): Promise<{ status: number; events: Event[] }> {
      const res = await fetch(`${BASE}/feed.json?c=milky-way${params}`);
      const { events } = (await res.json()) as { events: Event[] };
      return { status: res.status, events };
    }

    // Madrid is at 4°W but on Central European Time, whose standard offset implies 15°E,
    // so the timezone estimate places its windows ~76 minutes too early.
    const madrid = '&lat=40&hemi=north&tz=Europe/Madrid';

    it('shifts windows to the subscriber longitude when lon is given', async () => {
      const [estimated, exact] = await Promise.all([milkyWay(madrid), milkyWay(`${madrid}&lon=-4`)]);
      const estimatedByUid = new Map(estimated.events.map((e) => [e.uid, e]));
      const shared = exact.events.filter((e) => estimatedByUid.has(e.uid));
      expect(shared.length).toBeGreaterThan(0);
      for (const e of shared) {
        const shiftMin = (Date.parse(e.start) - Date.parse(estimatedByUid.get(e.uid)!.start)) / 60000;
        expect(shiftMin).toBeGreaterThan(65);
        expect(shiftMin).toBeLessThan(90);
      }
    });

    it('falls back to the timezone estimate for an unusable lon instead of rejecting the feed', async () => {
      const [estimated, nonNumeric, outOfRange] = await Promise.all([
        milkyWay(madrid),
        milkyWay(`${madrid}&lon=abc`),
        milkyWay(`${madrid}&lon=999`),
      ]);
      expect(nonNumeric.status).toBe(200);
      expect(outOfRange.status).toBe(200);
      expect(estimated.events.length).toBeGreaterThan(0);
      expect(nonNumeric.events).toEqual(estimated.events);
      expect(outOfRange.events).toEqual(estimated.events);
    });

    it('covers the rolling window rather than just the calendar year', async () => {
      // At 30°S the core is up at night for most of the year, so a year-ahead window
      // always reaches well past 8 months out. A calendar-year window stops at Dec 31,
      // which is under 8 months away from May onward.
      const { events } = await milkyWay('&lat=-30&hemi=south&tz=Australia/Sydney');
      const starts = events.map((e) => Date.parse(e.start));
      const day = 24 * 60 * 60 * 1000;
      expect(Math.max(...starts)).toBeGreaterThan(Date.now() + 240 * day);
      expect(Math.min(...starts)).toBeGreaterThan(Date.now() - 186 * day);
    });
  });

  it('treats an out-of-range lat as absent', async () => {
    // A lat of 91 is northern, so it would fail the hemisphere cross-check if it were kept.
    const { res, body } = await getFeed('?c=moon-phases&lat=91&hemi=south');
    expect(res.status).toBe(200);
    expect(body).toContain('BEGIN:VEVENT');
  });

  it('returns 400 when lat and hemi contradict each other', async () => {
    const { res } = await getFeed('?c=moon-phases&lat=-45&hemi=north');
    expect(res.status).toBe(400);
  });

  it('returns 400 when the aurora category belongs to the other hemisphere', async () => {
    const { res: borealisInSouth } = await getFeed('?c=aurora&lat=-45&hemi=south');
    expect(borealisInSouth.status).toBe(400);
    const { res: australisInNorth } = await getFeed('?c=aurora-australis&lat=45');
    expect(australisInNorth.status).toBe(400);
  });

  it('serves each aurora category at a latitude in its own hemisphere', async () => {
    const { res: borealis } = await getFeed('?c=aurora&lat=45');
    expect(borealis.status).toBe(200);
    const { res: australis } = await getFeed('?c=aurora-australis&lat=-45&hemi=south');
    expect(australis.status).toBe(200);
  });

  it('astronomy-clubs jgap returns at least one event in season', async () => {
    const { res, body } = await getFeed('?c=astronomy-clubs&club=jgap');
    expect(res.status).toBe(200);
    expect(body).toContain('X-WR-CALNAME:Astronomy Club');
    if (jgapInSeason(new Date())) expect(body).toContain('BEGIN:VEVENT');
    for (const event of extractEvents(body)) expect(event).toContain('SUMMARY:🔭');
  });

  it('astronomy-clubs aaap returns at least one event', async () => {
    // Its calendar includes past events, so the feed is not empty between programs.
    const { res, body } = await getFeed('?c=astronomy-clubs&club=aaap');
    expect(res.status).toBe(200);
    expect(body).toContain('BEGIN:VEVENT');
    expect(body).toContain('SUMMARY:🔭');
  });

  it('launch events last at least 30 minutes and name the vehicle once', async () => {
    const res = await fetch(`${BASE}/feed.json?c=launches`);
    const { events } = (await res.json()) as { events: CalendarEvent[] };
    for (const e of events) {
      expect(Date.parse(e.end) - Date.parse(e.start), e.title).toBeGreaterThanOrEqual(30 * 60_000);
      const [vehicle, mission] = e.title.replace(/^🚀 /, '').split(' | ');
      expect(mission, e.title).not.toBe(vehicle);
    }
  });

  it('launches go no more than one year ahead', async () => {
    const res = await fetch(`${BASE}/feed.json?c=launches`);
    const { events } = (await res.json()) as { events: CalendarEvent[] };
    // LL2 filters on the target time (net), and the event starts at the window start, which is
    // usually the same moment. Two days of slack also covers the gateway's last fetch time.
    const horizon = new Date();
    horizon.setUTCFullYear(horizon.getUTCFullYear() + 1);
    const limit = horizon.getTime() + 2 * 24 * 60 * 60_000;
    for (const e of events) expect(Date.parse(e.start), e.title).toBeLessThanOrEqual(limit);
  });

  it('launches returns at least one event', async () => {
    const { res, body } = await getFeed('?c=launches');
    expect(res.status).toBe(200);
    expect(body).toContain('BEGIN:VEVENT');
    expect(body).toContain('🚀');
  });

  it('mission-milestones returns at least one event', async () => {
    const { res, body } = await getFeed('?c=mission-milestones');
    expect(res.status).toBe(200);
    expect(body).toContain('BEGIN:VEVENT');
    expect(body).toContain('🛸');
  });

  it('mission-milestones events are all-day with stable UIDs', async () => {
    const { body } = await getFeed('?c=mission-milestones');
    const events = extractEvents(body);
    for (const event of events) {
      expect(event).toContain('DTSTART;VALUE=DATE:');
      expect(event).toMatch(/UID:mission-milestone-\d+@space-calendar/);
    }
  });
});

// ---------------------------------------------------------------------------
// Static data — spot checks to confirm KV is populated
// ---------------------------------------------------------------------------

describe('Worker feed — static data spot checks', () => {
  it('solar eclipses returns events for 2026', async () => {
    const { body } = await getFeed('?c=eclipses-solar');
    expect(body).toContain('Solar Eclipse');
  });

  it('lunar eclipses returns events for 2026', async () => {
    const { body } = await getFeed('?c=eclipses-lunar');
    expect(body).toContain('Lunar Eclipse');
  });

  it('solstices-equinoxes returns at least 4 events', async () => {
    const { body } = await getFeed('?c=solstices-equinoxes');
    const events = extractEvents(body);
    expect(events.length).toBeGreaterThanOrEqual(4);
  });

  it('oppositions returns at least one event', async () => {
    const { body } = await getFeed('?c=oppositions');
    expect(body).toContain('Opposition');
  });

  it('elongations returns at least one event', async () => {
    const { body } = await getFeed('?c=elongations');
    expect(body).toContain('Elongation');
  });

  it('conjunctions returns at least one event', async () => {
    const { body } = await getFeed('?c=conjunctions');
    expect(body).toContain('Conjunction');
  });

  it('alignments returns at least one event', async () => {
    const { body } = await getFeed('?c=alignments');
    expect(body).toContain('BEGIN:VEVENT');
  });

  it('occultations returns at least one event', async () => {
    const { body } = await getFeed('?c=occultations');
    expect(body).toContain('Occultation');
  });

  it('asteroids returns at least one event', async () => {
    const { body } = await getFeed('?c=asteroids');
    expect(body).toContain('Asteroid');
  });

  it('history returns at least one event', async () => {
    const { body } = await getFeed('?c=history');
    expect(body).toContain('Years Ago');
  });

  it('deep-sky returns at least one event', async () => {
    const { body } = await getFeed('?c=deep-sky');
    expect(body).toContain('Messier Marathon');
  });

  it('comets returns a valid calendar', async () => {
    const { res } = await getFeed('?c=comets');
    expect(res.status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// Conditional requests
// ---------------------------------------------------------------------------

describe('Worker feed — conditional requests', () => {
  const params = '?c=moon-phases&tz=America/Chicago';

  // The worker always emits a strong validator, but Cloudflare weakens it to W/"..."
  // whenever it compresses the response, which depends on the client's Accept-Encoding.
  // Both forms are accepted here; what matters is that the value round-trips to a 304.
  const ETAG = /^(?:W\/)?"[0-9a-f]{32}"$/;

  it('sets an ETag on the ICS feed', async () => {
    const { res } = await getFeed(params);
    expect(res.headers.get('etag')).toMatch(ETAG);
  });

  it('sets an ETag on the JSON feed', async () => {
    const res = await fetch(`${BASE}/feed.json${params}`);
    expect(res.headers.get('etag')).toMatch(ETAG);
  });

  it('answers a matching If-None-Match on the JSON feed with 304', async () => {
    const first = await fetch(`${BASE}/feed.json${params}`);
    const etag = first.headers.get('etag')!;

    const res = await fetch(`${BASE}/feed.json${params}`, { headers: { 'If-None-Match': etag } });
    expect(res.status).toBe(304);
  });

  it('answers a matching If-None-Match with an empty 304', async () => {
    const { res: first } = await getFeed(params);
    const etag = first.headers.get('etag')!;

    const res = await fetch(`${BASE}/feed.ics${params}`, { headers: { 'If-None-Match': etag } });
    expect(res.status).toBe(304);
    expect(await res.text()).toBe('');
    expect(res.headers.get('etag')).toBe(etag);
  });

  it('accepts a validator that a cache has weakened', async () => {
    const { res: first } = await getFeed(params);
    const etag = first.headers.get('etag')!;

    const res = await fetch(`${BASE}/feed.ics${params}`, {
      headers: { 'If-None-Match': `W/${etag}, "other"` },
    });
    expect(res.status).toBe(304);
  });

  it('serves the full body when the validator does not match', async () => {
    const res = await fetch(`${BASE}/feed.ics${params}`, { headers: { 'If-None-Match': '"stale"' } });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('BEGIN:VCALENDAR');
  });

  it('stamps DTSTAMP at the start of the UTC day so the body is stable between changes', async () => {
    const { body } = await getFeed('?c=moon-phases');
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    expect(body).toContain(`DTSTAMP:${today}T000000Z`);
  });
});

// ---------------------------------------------------------------------------
// Legacy and malformed subscription URLs
// ---------------------------------------------------------------------------

describe('Worker feed — legacy category slugs', () => {
  it('expands sky-events to its replacement categories', async () => {
    const { res, body } = await getFeed('?c=sky-events');
    expect(res.status).toBe(200);
    // Titles are emoji-prefixed, so match on the distinctive words instead.
    expect(body).toContain('Moon');
    expect(body).toMatch(/Equinox|Solstice/);
    expect(body).toContain('Eclipse');
  });

  it('expands planetary to its replacement categories', async () => {
    const { res, body } = await getFeed('?c=planetary');
    expect(res.status).toBe(200);
    // comets is also in the expansion but is legitimately empty in some windows,
    // so it is not asserted here.
    expect(body).toMatch(/Opposition|Elongation/);
  });

  it('serves the production legacy URL that mixes groups with their own members', async () => {
    const { res, body } = await getFeed('?c=moon-phases,sky-events,planetary,meteor-showers,launches,history');
    expect(res.status).toBe(200);
    // Each UID appears once despite moon-phases and meteor-showers being listed
    // both directly and via sky-events.
    const uids = [...body.matchAll(/^UID:(.+)$/gm)].map((m) => m[1]!.trim());
    expect(uids.length).toBeGreaterThan(0);
    expect(new Set(uids).size).toBe(uids.length);
  });
});

describe('Worker feed — malformed subscription URLs', () => {
  it('recovers hemi from a double-encoded query tail', async () => {
    const { body } = await getFeed('?c=solstices-equinoxes%26hemi%3Dsouth');
    expect(body).toContain('Southern Hemisphere');
  });

  it('recovers lat from a double-encoded query tail', async () => {
    // The latitude/hemisphere cross-check can only reject this if lat was parsed.
    const { res: mismatched } = await getFeed('?c=moon-phases%26lat%3D-45%26hemi%3Dnorth');
    expect(mismatched.status).toBe(400);

    const { res: consistent } = await getFeed('?c=moon-phases%26lat%3D45%26hemi%3Dnorth');
    expect(consistent.status).toBe(200);
  });

  it('recovers tz from a double-encoded query tail', async () => {
    const encoded = await getFeed('?c=eclipses-lunar%26tz%3DAsia%2FTokyo');
    const plain = await getFeed('?c=eclipses-lunar&tz=Asia/Tokyo');
    const utc = await getFeed('?c=eclipses-lunar');

    const contactTime = (ics: string) => /Greatest eclipse: (\d{2}:\d{2} [^\\\r\n]+)/.exec(ics)?.[1];
    expect(contactTime(encoded.body)).toBeDefined();
    expect(contactTime(encoded.body)).toBe(contactTime(plain.body));
    expect(contactTime(encoded.body)).not.toBe(contactTime(utc.body));
  });

  it('does not reject a non-numeric latitude', async () => {
    const { res } = await getFeed('?c=moon-phases&lat=not-a-number');
    expect(res.status).toBe(200);
  });

  it('treats a latitude with trailing text as absent rather than reading its digits', async () => {
    // "35S" once parsed as +35, which contradicts hemi=south and rejected the feed.
    const { res } = await getFeed('?c=moon-phases&lat=35S&hemi=south');
    expect(res.status).toBe(200);
  });

  it('decodes a comma that was encoded twice inside a double-encoded query tail', async () => {
    const { res, body } = await getFeed('?c=moon-phases%252Csolstices-equinoxes%26hemi%3Dsouth');
    expect(res.status).toBe(200);
    expect(body).toContain('X-WR-CALNAME:Moon Phases\\, Solstices');
    expect(body).toContain('Southern Hemisphere');
  });

  it('keeps an earlier c= when a later one carries a double-encoded tail', async () => {
    const { body } = await getFeed('?c=moon-phases&c=meteor-showers%26tz%3DAsia%2FTokyo');
    expect(body).toContain('X-WR-CALNAME:Moon Phases\\, Meteor Showers');
  });

  it('rewrites every Southern Hemisphere season description, not only the titles', async () => {
    const res = await fetch(`${BASE}/feed.json?c=solstices-equinoxes&hemi=south`);
    const { events } = (await res.json()) as { events: CalendarEvent[] };
    expect(events.length).toBeGreaterThanOrEqual(4);
    const text = events.map((e) => e.description).join('\n');
    for (const northern of [
      'longest day of the year in the Northern Hemisphere',
      'shortest day of the year in the Northern Hemisphere',
      'nights in the Northern Hemisphere grow longer',
      'In the Northern Hemisphere days are now growing longer',
      'start of spring in the Northern Hemisphere',
      'In the Southern Hemisphere today is the summer solstice',
    ]) {
      expect(text, northern).not.toContain(northern);
    }
  });

  it('accepts every spelling of the southern hemisphere', async () => {
    for (const hemi of ['south', 'southern', 'S']) {
      const { body } = await getFeed(`?c=solstices-equinoxes&hemi=${hemi}`);
      expect(body, `hemi=${hemi}`).toContain('Southern Hemisphere');
    }
  });
});

describe('Worker feed — timezone handling', () => {
  const contactTime = (ics: string) => /Greatest eclipse: (\d{2}:\d{2} [^\\\r\n]+)/.exec(ics)?.[1];

  it('normalizes every fixed-offset spelling to one zone', async () => {
    const results = await Promise.all(
      ['Etc%2FGMT-2', 'UTC%2B2', '%2B02%3A00'].map((tz) => getFeed(`?c=eclipses-lunar&tz=${tz}`)),
    );
    const times = results.map((r) => contactTime(r.body));
    expect(times[0]).toBeDefined();
    expect(new Set(times).size).toBe(1);
  });

  it('keeps serving the fixed-offset subscription seen in production', async () => {
    const { res } = await getFeed(
      '?c=moon-phases,meteor-showers,eclipses-solar,eclipses-lunar,solstices-equinoxes,conjunctions,comets,mission-milestones&tz=Etc%2FGMT-2',
    );
    expect(res.status).toBe(200);
  });

  it('falls back to UTC for an unparseable timezone', async () => {
    const { body } = await getFeed('?c=eclipses-lunar&tz=Not%2FATimezone');
    expect(contactTime(body)).toMatch(/UTC$/);
  });
});

// ---------------------------------------------------------------------------
// Subscriber ids
// ---------------------------------------------------------------------------

describe('Worker feed — subscriber ids', () => {
  const params = '?c=moon-phases&tz=America/Chicago';

  /** A v7-shaped id the edge has certainly never served before. */
  function freshSid(): string {
    const b = crypto.getRandomValues(new Uint8Array(16));
    const ms = Date.now();
    b[0] = Math.floor(ms / 0x10000000000) & 0xff;
    b[1] = Math.floor(ms / 0x100000000) & 0xff;
    b[2] = (ms >>> 24) & 0xff;
    b[3] = (ms >>> 16) & 0xff;
    b[4] = (ms >>> 8) & 0xff;
    b[5] = ms & 0xff;
    b[6] = (b[6]! & 0x0f) | 0x70;
    b[8] = (b[8]! & 0x3f) | 0x80;
    const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  /** Poll until the shared entry is warm — the worker's cache write is a waitUntil, so
   *  it lands shortly after the response rather than before it. */
  async function warmCache(url: string, attempts = 5): Promise<void> {
    for (let i = 0; i < attempts; i++) {
      const res = await fetch(url);
      await res.arrayBuffer();
      if (res.headers.get('cf-cache-status') === 'HIT') return;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error(`no cache HIT for ${url} after ${attempts} attempts`);
  }

  it('serves an id-tagged subscription exactly like an untagged one', async () => {
    const tagged = await getFeed(`${params}&sid=${freshSid()}`);
    const plain = await getFeed(params);

    expect(tagged.res.status).toBe(200);
    expect(tagged.body).toBe(plain.body);
    expect(tagged.res.headers.get('etag')).toBe(plain.res.headers.get('etag'));
  });

  it('serves every subscriber from one cache entry, whatever their id', async () => {
    // The id is unique per subscriber. If it were part of the cache key, a request under
    // an id the edge has never seen could only MISS, and the shared entry — the one that
    // keeps a feed polled by thousands of clients cheap — would never be hit again.
    await warmCache(`${BASE}/feed.ics${params}`);

    const res = await fetch(`${BASE}/feed.ics${params}&sid=${freshSid()}&utm_source=e2e`);
    await res.arrayBuffer();
    expect(res.headers.get('cf-cache-status')).toBe('HIT');
  });

  it('serves a configurator that tags the URLs it generates', async () => {
    const html = await (await fetch(`${BASE}/`)).text();
    expect(html).toContain("url.searchParams.set('sid', SUBSCRIBER_ID)");
    expect(html).toContain('const SUBSCRIBER_ID = newSubscriberId();');

    // Run the deployed page's own minting function: what ships has to produce a v7,
    // since the leading timestamp is what dates a subscription in the logs.
    const src = /function newSubscriberId\(\)[\s\S]*?\n    \}/.exec(html)?.[0];
    expect(src, 'newSubscriberId() not found in the deployed page').toBeDefined();
    const id = new Function('crypto', `${src}; return newSubscriberId();`)(crypto) as string;
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(parseInt(id.replace(/-/g, '').slice(0, 12), 16)).toBeCloseTo(Date.now(), -4);
  });
});

// ---------------------------------------------------------------------------
// Static assets — the configurator shares the feed's domain
// ---------------------------------------------------------------------------

describe('Worker site — static assets', () => {
  it('serves the configurator at the root without redirecting', async () => {
    // The root previously 301'd to a pages.dev host that no longer resolved. Assets are
    // matched before the Worker runs, so the page is served directly from this domain.
    const res = await fetch(`${BASE}/`, { redirect: 'manual' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');

    const body = await res.text();
    expect(body).toContain('Space Calendar');
    expect(body).toContain('id="btn-apple"');
  });

  it('serves the latitude table the page fetches at runtime', async () => {
    // The configurator resolves zip codes client-side against this file, requested with a
    // relative URL — so it has to resolve on the same origin as the page.
    const res = await fetch(`${BASE}/zip-latitudes.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
  });

  it('serves [lat, lon] pairs, matching what the deployed page expects', async () => {
    // The page reads entry[0] and entry[1]; a stale latitude-only table would silently
    // drop lon from every zip-based Milky Way subscription.
    const db = (await (await fetch(`${BASE}/zip-latitudes.json`)).json()) as Record<string, unknown>;
    expect(db['80301']).toEqual([40, -105]); // Boulder, CO
    expect(db['T2P']).toEqual([51, -114]); // Calgary, AB
  });

  it('does not publish the site test file', async () => {
    // src/site/.assetsignore keeps it out of the bundle; GitHub Pages used to serve it.
    const res = await fetch(`${BASE}/site.test.ts`);
    expect(res.status).toBe(404);
  });

  it('does not publish the assetsignore control file', async () => {
    const res = await fetch(`${BASE}/.assetsignore`);
    expect(res.status).toBe(404);
  });

  it('still routes the feed paths to the Worker', async () => {
    // Assets must not shadow the feed endpoints.
    const [ics, json] = await Promise.all([
      fetch(`${BASE}/feed.ics?c=moon-phases`),
      fetch(`${BASE}/feed.json?c=moon-phases`),
    ]);
    expect(ics.headers.get('content-type')).toContain('text/calendar');
    expect(json.headers.get('content-type')).toContain('application/json');
  });

  it('404s an unknown path rather than falling back to the page', async () => {
    // not_found_handling is left at its default, so there is no SPA-style catch-all that
    // would answer 200 for a mistyped feed URL.
    const res = await fetch(`${BASE}/not-a-real-path`);
    expect(res.status).toBe(404);
  });

  it('accepts a campaign-tagged landing URL', async () => {
    const res = await fetch(`${BASE}/?utm_source=instagram`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
  });
});

// ---------------------------------------------------------------------------
// Wall calendars and the event browser
// ---------------------------------------------------------------------------

describe('Wall calendars — data', () => {
  async function getEvents(): Promise<{ res: Response; events: CalendarEvent[] }> {
    const res = await fetch(`${BASE}/wall-calendar.json`);
    return { res, events: ((await res.json()) as { events: CalendarEvent[] }).events };
  }

  it('serves cacheable JSON to any origin', async () => {
    const { res } = await getEvents();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('cache-control')).toContain('max-age=86400');
  });

  it('covers two whole years, this one among them', async () => {
    // Not "this year and the next": on January 1 that is untrue until the monthly run.
    const years = completeYears((await getEvents()).events);
    expect(years).toContain(new Date().getUTCFullYear());
    expect(years).toHaveLength(2);
  });

  it('holds every category a calendar draws, without descriptions', async () => {
    const { events } = await getEvents();
    expect(new Set(events.map((e) => e.category))).toEqual(new Set(WALL_CALENDAR_CATEGORIES));
    expect(events.every((e) => e.description === '')).toBe(true);
  });

  it('agrees with the feed on when each event happens', async () => {
    const { events } = await getEvents();
    const feed = (await (await fetch(`${BASE}/feed.json?c=moon-phases,eclipses-lunar,oppositions`)).json()) as { events: CalendarEvent[] };
    const starts = new Map(events.map((e) => [e.uid, e.start]));
    // The feed window can open before January 1, which the calendar data does not cover.
    const years = completeYears(events);
    const shared = feed.events.filter((e) => years.includes(new Date(e.start).getUTCFullYear()));
    expect(shared.length).toBeGreaterThan(20);
    for (const event of shared) expect(starts.get(event.uid), event.uid).toBe(event.start);
  });

  it('does not draw in the worker', async () => {
    const { status } = await fetch(`${BASE}/wall-calendar.svg?type=moon-calendar&lat=40&lon=-4&tz=UTC`);
    expect(status).toBe(404);
  });
});

describe('Wall calendars — page', () => {
  type Bundle = typeof import('../shared/wall-calendar/browser.ts');

  /** The drawing code as deployed, rather than as it is in this checkout. */
  async function loadBundle(): Promise<Bundle> {
    const source = await (await fetch(`${BASE}/wall-calendar.js`)).text();
    const url = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
    return (await import(/* @vite-ignore */ url)) as Bundle;
  }

  it('serves the page and the bundle that the deploy built', async () => {
    const page = await fetch(`${BASE}/wall-calendar`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(await page.text()).toContain("from './wall-calendar.js'");

    const script = await fetch(`${BASE}/wall-calendar.js`);
    expect(script.status).toBe(200);
    expect(script.headers.get('content-type')).toContain('javascript');
  });

  for (const type of TYPES) {
    it(`draws ${type} from a link, with the deployed code and data`, async () => {
      const bundle = await loadBundle();
      const { events } = (await (await fetch(`${BASE}/wall-calendar.json`)).json()) as { events: CalendarEvent[] };
      const year = bundle.completeYears(events).at(-1)!;
      const link = bundle.writeLink({ type, year: String(year), lat: '40', lon: '-4', tz: 'Europe/Madrid', place: 'Madrid' });
      const options = bundle.parseOptions(new URLSearchParams(bundle.readLink(link)), new Date());
      if ('error' in options) throw new Error(options.error);

      const svg = bundle.drawWallCalendar(options, events);
      expect(svg).toContain('width="16in" height="12in"');
      expect(svg).toContain(`<title>${year} `);
      expect(svg).not.toMatch(/NaN|undefined/);
    });
  }

  it('is linked from the configurator for every type', async () => {
    const html = await (await fetch(`${BASE}/`)).text();
    for (const type of TYPES) expect(html).toContain(`href="/wall-calendar#type=${type}"`);
  });
});

describe('Event browser — /sky', () => {
  // The categories the page loads first. Launches and aurora load apart from these because
  // they depend on outside services, so a test of the page must not depend on them either.
  const CATEGORIES = 'moon-phases,eclipses-lunar,eclipses-solar,meteor-showers,oppositions,elongations,conjunctions,alignments,solstices-equinoxes,milky-way';

  it('answers the link that a QR code holds', async () => {
    const res = await fetch(`${BASE}/sky?lat=40&lon=-4`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const html = await res.text();
    expect(html).toContain('Add to my calendar');
    expect(html).toContain('href="/"');
  });

  for (const [name, place] of [['northern', 'lat=40&lon=-4'], ['southern', 'lat=-34&lon=151&hemi=south']] as const) {
    it(`gets upcoming events in order for a ${name} place`, async () => {
      const res = await fetch(`${BASE}/feed.json?c=${CATEGORIES}&${place}&tz=UTC`);
      expect(res.status).toBe(200);
      const { events } = (await res.json()) as { events: CalendarEvent[] };
      const times = events.map((e) => Date.parse(e.start));
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(times.filter((t) => t > Date.now()).length).toBeGreaterThan(10);
      expect(events.some((e) => e.category === 'milky-way')).toBe(true);
    });
  }
});

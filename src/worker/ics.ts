import type { CalendarEvent } from '../shared/models.ts';

const PRODID = '-//Space Calendar//EN';
const CRLF = '\r\n';

function formatContactTime(utcISO: string, tz?: string): string {
  if (!tz) return utcISO.slice(11, 16) + ' UTC';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZoneName: 'short',
    }).formatToParts(new Date(utcISO));
    const time = (parts.find((p) => p.type === 'hour')?.value ?? '00') + ':' +
                 (parts.find((p) => p.type === 'minute')?.value ?? '00');
    const tzName = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'UTC';
    return `${time} ${tzName}`;
  } catch {
    return utcISO.slice(11, 16) + ' UTC';
  }
}

/** DTSTAMP marks when this revision of the calendar object was produced. A wall-clock value
 *  changes the body on every request, which defeats the response ETag and tells clients the
 *  calendar was revised on every poll, so it is truncated to keep the body byte-identical
 *  while the content is unchanged.
 *
 *  The truncation period is deliberately much longer than max-age. Each boundary crossing
 *  rewrites DTSTAMP and so invalidates the ETag with no content change behind it, and a
 *  client revalidating one hour after max-age expiry crosses every boundary of an
 *  hour-or-shorter period — giving it a 0% conditional-request hit rate. At a day, both a
 *  max-age-honoring client and one that polls every ten minutes hit >95%. Content changes
 *  are not carried by DTSTAMP at all: the ETag hashes the whole body, so a mid-day revision
 *  still invalidates it and the client refetches. */
function stampForDay(now: Date): Date {
  const stamp = new Date(now);
  stamp.setUTCHours(0, 0, 0, 0);
  return stamp;
}

export function buildICS(events: CalendarEvent[], calName: string, tz?: string, now: Date = new Date()): string {
  const dtstamp = formatDateTime(stampForDay(now));
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${PRODID}`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(calName)}`,
    'X-WR-TIMEZONE:UTC',
  ];

  for (const event of events) {
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${event.uid}`);
    lines.push('TRANSP:TRANSPARENT');
    lines.push(`DTSTAMP:${dtstamp}`);
    lines.push(`SUMMARY:${escapeText(event.title)}`);

    if (event.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${formatDate(event.start)}`);
      lines.push(`DTEND;VALUE=DATE:${formatDate(event.end)}`);
    } else {
      lines.push(`DTSTART:${formatDateTime(new Date(event.start))}`);
      lines.push(`DTEND:${formatDateTime(new Date(event.end))}`);
    }

    const descParts: string[] = [];
    if (event.description) descParts.push(event.description);
    if (event.contactTimes && event.contactTimes.length > 0) {
      descParts.push(event.contactTimes.map((ct) => `${ct.label}: ${formatContactTime(ct.utc, tz)}`).join('\n'));
    }
    if (event.pathLocations && event.pathLocations.length > 0) {
      const header = event.title.includes('Annular') ? 'PATH OF ANNULARITY' : 'PATH OF TOTALITY';
      const rows = event.pathLocations.map((loc) => {
        const c2 = formatContactTime(loc.c2UTC, tz);
        const c3 = formatContactTime(loc.c3UTC, tz);
        const mins = Math.floor(loc.durationSec / 60);
        const secs = String(loc.durationSec % 60).padStart(2, '0');
        return `${loc.city}, ${loc.country}: ${c2}–${c3} (${mins}m${secs}s)`;
      });
      descParts.push(`${header}\n${rows.join('\n')}`);
    }
    if (event.url) descParts.push(event.url);
    if (descParts.length > 0) {
      lines.push(`DESCRIPTION:${escapeText(descParts.join('\n\n'))}`);
    }
    if (event.url) {
      lines.push(`URL:${event.url}`);
    }

    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join(CRLF) + CRLF;
}

function formatDateTime(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
}

function formatDate(iso: string): string {
  return iso.split('T')[0]!.replace(/-/g, '');
}

function escapeText(text: string): string {
  return text
    .replace(/\r\n|\r/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

const utf8Encoder = new TextEncoder();

/** RFC 5545 line folding: lines must not exceed 75 UTF-8 octets, splitting only on code points */
function foldLine(line: string): string {
  if (utf8Encoder.encode(line).byteLength <= 75) return line;
  const result: string[] = [];
  let chunk = '';
  let chunkBytes = 0;
  let limit = 75;
  for (const ch of line) {
    const chBytes = utf8Encoder.encode(ch).byteLength;
    if (chunkBytes + chBytes > limit && chunk.length > 0) {
      result.push(result.length === 0 ? chunk : ' ' + chunk);
      chunk = ch;
      chunkBytes = chBytes;
      limit = 74;
    } else {
      chunk += ch;
      chunkBytes += chBytes;
    }
  }
  if (chunk.length > 0) {
    result.push(result.length === 0 ? chunk : ' ' + chunk);
  }
  return result.join(CRLF);
}

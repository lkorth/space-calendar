import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import type { CalendarEvent, Generator } from '../../shared/models.ts';

interface HistoryEntry {
  date: string;
  title: string;
  description: string;
  url: string;
}

const MILESTONE_INTERVALS = [20, 25, 50, 75, 100];

function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export const historyGenerator: Generator = {
  slug: 'history',
  schedule: 'monthly',

  async generate(year: number): Promise<CalendarEvent[]> {
    const raw = readFileSync('history.yaml', 'utf-8');
    const entries = (parse(raw) as HistoryEntry[] | null) ?? [];
    const events: CalendarEvent[] = [];
    const usedUids = new Set<string>();

    for (const entry of entries) {
      const originalYear = parseInt(entry.date.split('-')[0]!, 10);
      const age = year - originalYear;
      if (!MILESTONE_INTERVALS.includes(age)) continue;

      const [, month, day] = entry.date.split('-') as [string, string, string];
      const effectiveDay = month === '02' && day === '29' && !isLeapYear(year) ? '28' : day;
      const anniversaryDate = `${year}-${month}-${effectiveDay}`;
      const nextDay = new Date(anniversaryDate + 'T00:00:00Z');
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);

      // The UID is stable: subscribers' calendars already hold history-YYYYMMDD. Only a second
      // entry on the same original date gets its title appended, so the two do not collide.
      const base = `history-${entry.date.replace(/-/g, '')}`;
      let uid = `${base}@space-calendar`;
      if (usedUids.has(uid)) {
        const titleSlug = entry.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
        uid = `${base}-${titleSlug}@space-calendar`;
      }
      usedUids.add(uid);

      events.push({
        uid,
        title: `${age} Years Ago: ${entry.title} (${originalYear})`,
        start: anniversaryDate,
        end: nextDay.toISOString().split('T')[0]!,
        allDay: true,
        description: entry.description,
        url: entry.url,
        category: 'history',
      });
    }

    return events;
  },
};

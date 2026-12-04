import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'node:fs';
import { historyGenerator } from './history.ts';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, readFileSync: vi.fn(actual.readFileSync) };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('historyGenerator', () => {
  it('produces a valid calendar date for leap-day (02-29) entries on non-leap milestone years', async () => {
    // 25th, 50th, and 75th anniversaries of a leap-day event NEVER fall on a leap year.
    // Currently emits start: "2021-02-29" (invalid calendar date) and end: "2021-03-02".
    const yaml = `
- date: "1996-02-29"
  title: "Leap Day Milestone"
  description: "Test leap day."
  url: "https://example.com"
`;
    vi.mocked(fs.readFileSync).mockReturnValueOnce(yaml);
    const [event] = await historyGenerator.generate(2021);
    expect(event).toBeDefined();
    // start must be a real calendar date (round-trips through Date without rolling over)
    const parsedStart = new Date(`${event!.start}T00:00:00Z`);
    expect(parsedStart.toISOString().slice(0, 10)).toBe(event!.start);
    // Single-day all-day event: end must be exactly start + 1 day
    const parsedEnd = new Date(`${event!.end}T00:00:00Z`);
    expect(parsedEnd.getTime() - parsedStart.getTime()).toBe(24 * 60 * 60 * 1000);
  });

  it('assigns distinct UIDs to two history events sharing the same original date', async () => {
    const yaml = `
- date: "1976-07-20"
  title: "Viking 1 Lands on Mars"
  description: "First event."
  url: "https://example.com/1"
- date: "1976-07-20"
  title: "Second Event Same Date"
  description: "Second event."
  url: "https://example.com/2"
`;
    vi.mocked(fs.readFileSync).mockReturnValueOnce(yaml);
    const events2026 = await historyGenerator.generate(2026);
    expect(events2026.map((e) => e.uid)).toEqual([
      // The first keeps the UID that subscribers already have.
      'history-19760720@space-calendar',
      'history-19760720-second-event-same-date@space-calendar',
    ]);
  });
});

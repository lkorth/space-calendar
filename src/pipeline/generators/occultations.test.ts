import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'node:fs';
import { buildOccultationTitle, filterByYear, occultationsGenerator } from './occultations.ts';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, readFileSync: vi.fn(actual.readFileSync) };
});

afterEach(() => {
  vi.restoreAllMocks();
});

const SAMPLE_ENTRIES = [
  {
    date: '2026-02-02',
    target: 'Regulus',
    type: 'star' as const,
    magnitude: 1.4,
    visibility: 'Eastern North America',
    disappear: '08:45',
    reappear: '09:40',
    description: 'Test description.',
    url: 'https://example.com',
  },
  {
    date: '2026-06-17',
    target: 'Venus',
    type: 'planet' as const,
    magnitude: -4.5,
    visibility: 'US, Canada',
    disappear: '20:10',
    reappear: '21:05',
    description: 'Test description.',
    url: 'https://example.com',
  },
  {
    date: '2027-01-13',
    target: 'Mars',
    type: 'planet' as const,
    magnitude: -1.1,
    visibility: 'Europe',
    disappear: '22:50',
    reappear: '23:45',
    description: 'Test description.',
    url: 'https://example.com',
  },
];

describe('buildOccultationTitle', () => {
  it('formats a planet occultation title with emoji', () => {
    expect(buildOccultationTitle('Venus')).toBe('🌑 Lunar Occultation — Moon covers Venus');
  });

  it('formats a star occultation title with emoji', () => {
    expect(buildOccultationTitle('Regulus')).toBe('🌑 Lunar Occultation — Moon covers Regulus');
  });

  it('formats a Jupiter occultation title with emoji', () => {
    expect(buildOccultationTitle('Jupiter')).toBe('🌑 Lunar Occultation — Moon covers Jupiter');
  });
});

describe('filterByYear', () => {
  it('returns only entries matching the requested year', () => {
    const result = filterByYear(SAMPLE_ENTRIES, 2026);
    expect(result).toHaveLength(2);
    expect(result.every((e) => e.date.startsWith('2026'))).toBe(true);
  });

  it('returns 2027 entries when year is 2027', () => {
    const result = filterByYear(SAMPLE_ENTRIES, 2027);
    expect(result).toHaveLength(1);
    expect(result[0]!.target).toBe('Mars');
  });

  it('returns empty array when no entries match the year', () => {
    expect(filterByYear(SAMPLE_ENTRIES, 2030)).toHaveLength(0);
  });

  it('returns all entries when all match the year', () => {
    const only2026 = SAMPLE_ENTRIES.filter((e) => e.date.startsWith('2026'));
    expect(filterByYear(only2026, 2026)).toHaveLength(2);
  });
});

describe('occultationsGenerator', () => {
  it('advances end to the next UTC day when reappear crosses 00:00 UTC', async () => {
    const yaml = `
- date: "2027-02-10"
  target: "Spica"
  type: "star"
  magnitude: 1.0
  visibility: "Europe"
  disappear: "23:40"
  reappear: "00:35"
  description: "Midnight-crossing occultation."
  url: "https://example.com"
`;
    vi.mocked(fs.readFileSync).mockReturnValueOnce(yaml);
    const [event] = await occultationsGenerator.generate(2027);
    expect(event).toBeDefined();
    expect(event!.start).toBe('2027-02-10T23:40:00.000Z');
    expect(event!.end).toBe('2027-02-11T00:35:00.000Z');
    expect(new Date(event!.end).getTime()).toBeGreaterThan(new Date(event!.start).getTime());
  });
});

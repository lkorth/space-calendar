import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'node:fs';
import { cometsGenerator } from './comets.ts';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, readFileSync: vi.fn(actual.readFileSync) };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('cometsGenerator', () => {
  it('parses standard ISO 8601 UTC timestamps ending in Z without throwing RangeError', async () => {
    const yaml = `
- designation: "C/2027 A1"
  name: "C/2027 A1 (Test)"
  perihelion: "2027-03-15T00:00:00Z"
  closestApproach: "2027-04-01T12:00:00Z"
  url: "https://example.com"
`;
    vi.mocked(fs.readFileSync).mockReturnValueOnce(yaml);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    const events = await cometsGenerator.generate(2027);
    expect(events).toHaveLength(2);
    expect(events[0]!.start).toBe('2027-03-15T00:00:00.000Z');
    expect(events[1]!.start).toBe('2027-04-01T12:00:00.000Z');
  });

  it('handles partial JPL SBDB responses missing object/orbit_class without throwing TypeError', async () => {
    const yaml = `
- designation: "C/2027 B1"
  name: "C/2027 B1 (Partial)"
  perihelion: "2027-05-01T00:00"
  url: "https://example.com"
`;
    vi.mocked(fs.readFileSync).mockReturnValueOnce(yaml);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: 'not found' }), { status: 200 })));

    const events = await cometsGenerator.generate(2027);
    expect(events).toHaveLength(1);
    expect(events[0]!.title).toContain('C/2027 B1 (Partial)');
  });

  it('filters generated comet events to the requested year', async () => {
    const yaml = `
- designation: "C/2025 A1"
  name: "C/2025 A1 (Old)"
  perihelion: "2025-06-01T00:00"
  url: "https://example.com"
- designation: "C/2027 A1"
  name: "C/2027 A1 (Current)"
  perihelion: "2027-06-01T00:00"
  url: "https://example.com"
`;
    vi.mocked(fs.readFileSync).mockReturnValueOnce(yaml);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    const events = await cometsGenerator.generate(2027);
    expect(events.every((e) => e.start.startsWith('2027-'))).toBe(true);
  });
});

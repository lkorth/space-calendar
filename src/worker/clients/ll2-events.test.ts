import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchUpcomingEvents, isNotableEvent } from './ll2-events.ts';
import type { LL2Event } from './ll2-events.ts';

describe('isNotableEvent', () => {
  it('handles EVA events whose location is null without throwing', () => {
    // LL2 2.2.0 allows location: null on event records; calling .toLowerCase() crashes with TypeError.
    const evaWithNullLocation = {
      id: 1,
      slug: 'eva-1',
      name: 'Deep Space EVA',
      type: { id: 1, name: 'EVA' },
      date: '2026-08-01T12:00:00Z',
      date_precision: { id: 1, name: 'Minute', abbrev: 'MIN' },
      description: 'Test EVA',
      location: null as unknown as string,
      news_url: null,
      video_url: null,
      program: [],
    } satisfies LL2Event;

    expect(() => isNotableEvent(evaWithNullLocation)).not.toThrow();
  });
});

describe('fetchUpcomingEvents', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('returns every event, not only the notable ones', async () => {
    const event = (id: number, type: string) => ({
      id,
      slug: `e-${id}`,
      name: `Event ${id}`,
      type: { id, name: type },
      date: '2026-08-01T12:00:00Z',
      date_precision: { id: 1, name: 'Minute', abbrev: 'MIN' },
      description: '',
      location: 'Earth',
      news_url: null,
      video_url: null,
      program: [],
      feature_image: 'https://example.com/large.png',
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ count: 2, next: null, results: [event(1, 'Flyby'), event(2, 'Docking')] }),
    }));
    const result = await fetchUpcomingEvents();
    expect(result.ok && result.data.map((e) => e.id)).toEqual([1, 2]);
    expect(result.ok && result.data[0]).not.toHaveProperty('feature_image');
  });

  it('reports the Retry-After wait on 429', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 429, headers: { 'Retry-After': '90' } })));
    expect(await fetchUpcomingEvents()).toEqual({ ok: false, retryAfterMs: 90_000 });
  });
});

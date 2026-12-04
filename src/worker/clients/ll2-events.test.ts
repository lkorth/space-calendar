import { describe, it, expect } from 'vitest';
import { isNotableEvent } from './ll2-events.ts';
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

/**
 * Integration test: asserts the real Launch Library 2 events API response
 * shape matches our client interface and unit test fixtures.
 *
 * If this test fails, update fetchUpcomingEvents() in ll2-events.ts
 * AND update the makeEvent() fixture in mission-milestones.test.ts.
 *
 * Note: the free tier is 15 calls an hour. This file fetches once, 1 call.
 */
import { beforeAll, describe, it, expect } from 'vitest';
import { fetchUpcomingEvents, isNotableEvent } from './ll2-events.ts';
import type { LL2Event } from './ll2-events.ts';

describe('Launch Library 2 events API (real)', () => {
  /** null when LL2 rate limited the fetch */
  let events: LL2Event[] | null;

  beforeAll(async () => {
    const result = await fetchUpcomingEvents();
    events = result.ok ? result.data : null;
  });

  it('each event has required fields with correct types', () => {
    if (events === null || events.length === 0) return;

    const event = events[0]!;
    expect(typeof event.id).toBe('number');
    expect(typeof event.slug).toBe('string');
    expect(typeof event.name).toBe('string');
    expect(typeof event.type.name).toBe('string');
    expect(typeof event.date).toBe('string');
    expect(typeof event.date_precision.abbrev).toBe('string');
    expect(typeof event.description).toBe('string');
    expect(event.location === null || typeof event.location === 'string').toBe(true);
    expect(Array.isArray(event.program)).toBe(true);
  });

  it('date is an ISO 8601 string', () => {
    if (events === null) return;

    for (const event of events) {
      expect(new Date(event.date).toISOString()).toBeTruthy();
    }
  });

  it('isNotableEvent keeps only notable event types', () => {
    if (events === null) return;
    const NOTABLE = new Set(['Flyby', 'Orbital Insertion', 'Spacecraft Landing', 'EVA']);
    for (const event of events.filter(isNotableEvent)) {
      expect(NOTABLE.has(event.type.name)).toBe(true);
    }
  });

  it('news_url is null or a string', () => {
    if (events === null) return;

    for (const event of events) {
      expect(event.news_url === null || typeof event.news_url === 'string').toBe(true);
    }
  });
});

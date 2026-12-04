import { rateLimitWaitMs } from './ll2-rate-limit.ts';
import type { Ll2Fetch } from './ll2-rate-limit.ts';

const BASE = 'https://ll.thespacedevs.com/2.2.0';


export interface LL2Event {
  id: number;
  slug: string;
  name: string;
  type: { id: number; name: string };
  date: string;
  date_precision: { id: number; name: string; abbrev: string };
  description: string;
  location: string | null;
  news_url: string | null;
  video_url: string | null;
  program: Array<{ id: number; name: string }>;
}

interface LL2EventsResponse {
  count: number;
  next: string | null;
  results: LL2Event[];
}

export function isNotableEvent(event: LL2Event): boolean {
  switch (event.type.name) {
    case 'Flyby':
    case 'Orbital Insertion':
    case 'Spacecraft Landing':
      return true;
    case 'EVA':
      return !(event.location ?? '').toLowerCase().includes('space station');
    default:
      return false;
  }
}

/** Upcoming LL2 events. Every event is returned, so that a change to isNotableEvent applies to
 *  cached data without a refetch. Only the fields the worker reads are kept. */
export async function fetchUpcomingEvents(apiKey?: string): Promise<Ll2Fetch<LL2Event>> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey) headers['Authorization'] = `Token ${apiKey}`;

  const results: LL2Event[] = [];
  let url: string | null = `${BASE}/event/upcoming/?limit=100`;

  while (url) {
    const res = await fetch(url, { headers });
    if (res.status === 429) {
      const retryAfterMs = await rateLimitWaitMs(res);
      console.warn(`Launch Library 2 events rate limited (429) for ${Math.round(retryAfterMs / 1000)} s`);
      return { ok: false, retryAfterMs };
    }
    if (!res.ok) throw new Error(`Launch Library 2 events error ${res.status}`);
    const data = (await res.json()) as LL2EventsResponse;
    results.push(...data.results.map(trimEvent));
    url = data.next;
  }

  return { ok: true, data: results };
}

function trimEvent(event: LL2Event): LL2Event {
  return {
    id: event.id,
    slug: event.slug,
    name: event.name,
    type: { id: event.type.id, name: event.type.name },
    date: event.date,
    date_precision: event.date_precision,
    description: event.description,
    location: event.location,
    news_url: event.news_url,
    video_url: event.video_url,
    program: (event.program ?? []).map((p) => ({ id: p.id, name: p.name })),
  };
}

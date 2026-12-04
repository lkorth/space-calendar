import { isNotableEvent } from '../clients/ll2-events.ts';
import type { LL2Event } from '../clients/ll2-events.ts';
import type { CalendarEvent } from '../../shared/models.ts';
import type { Category, CategoryResult, Env, RequestParams } from '../types.ts';
import { readLl2 } from '../ll2.ts';

export const missionMilestonesCategory: Category = {
  slug: 'mission-milestones',

  async fetch(env: Env, _params: RequestParams): Promise<CategoryResult> {
    // Old data is still served when LL2 fails, but not stored at the edge or in clients.
    const { data, fresh } = await readLl2(env, 'events');
    return { events: data.filter(isNotableEvent).map(toCalendarEvent), cache: fresh };
  },
};

export function toCalendarEvent(event: LL2Event): CalendarEvent {
  const dateStr = event.date.slice(0, 10);
  const end = new Date(dateStr + 'T00:00:00Z');
  end.setUTCDate(end.getUTCDate() + 1);

  return {
    uid: `mission-milestone-${event.id}@space-calendar`,
    title: `🛸 ${event.name}`,
    start: dateStr,
    end: end.toISOString().slice(0, 10),
    allDay: true,
    description: buildDescription(event),
    url: event.news_url ?? undefined,
    category: 'mission-milestones',
  };
}

function buildDescription(event: LL2Event): string {
  const parts: string[] = [];
  if (event.description) parts.push(event.description);
  if (event.location) parts.push(`Location: ${event.location}`);
  return parts.join('\n\n');
}

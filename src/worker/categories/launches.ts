import { hasUsableDate, isNotable } from '../clients/launch-library.ts';
import type { LL2Launch } from '../clients/launch-library.ts';
import type { CalendarEvent } from '../../shared/models.ts';
import type { Category, CategoryResult, Env, RequestParams } from '../types.ts';
import { readLl2 } from '../ll2.ts';

export const launchesCategory: Category = {
  slug: 'launches',

  async fetch(env: Env, _params: RequestParams): Promise<CategoryResult> {
    // Old data is still served when LL2 fails, but not stored at the edge or in clients.
    const { data, fresh } = await readLl2(env, 'launches');
    const launches = data.filter((launch) => hasUsableDate(launch) && isNotable(launch));

    const MIN_WINDOW_MS = 30 * 60 * 1000;
    const events: CalendarEvent[] = launches.map((launch) => {
      const windowStart = new Date(launch.window_start || launch.net);
      const rawEnd = launch.window_end ? new Date(launch.window_end) : null;
      const windowEnd =
        rawEnd && rawEnd.getTime() - windowStart.getTime() >= MIN_WINDOW_MS
          ? rawEnd
          : new Date(windowStart.getTime() + MIN_WINDOW_MS); // 30-min minimum

      const vehicle = launch.rocket.configuration.name;
      const rawMission = launch.mission?.name ?? launch.name;
      const prefix = `${vehicle} | `;
      const mission = rawMission.startsWith(prefix) ? rawMission.slice(prefix.length) : rawMission;
      const webcast = launch.vidURLs?.[0]?.url;
      const infoUrl = launch.infoURLs?.[0]?.url;

      return {
        uid: `launch-${launch.id}@space-calendar`,
        title: `🚀 ${vehicle} | ${mission}`,
        start: windowStart.toISOString(),
        end: windowEnd.toISOString(),
        allDay: false,
        description: buildDescription(launch, webcast),
        url: infoUrl,
        category: 'launches',
      };
    });

    return { events, cache: fresh };
  },
};

function buildDescription(launch: LL2Launch, webcast?: string): string {
  const parts: string[] = [];
  if (launch.mission?.description) {
    parts.push(launch.mission.description);
  }
  const details = [
    `Vehicle: ${launch.rocket.configuration.full_name}`,
    `Provider: ${launch.launch_service_provider.name}`,
    `Pad: ${launch.pad.name}, ${launch.pad.location.name}`,
  ];
  if (webcast) details.push(`Webcast: ${webcast}`);
  parts.push(details.join('\n'));
  return parts.join('\n\n');
}

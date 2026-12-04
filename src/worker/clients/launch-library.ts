import { rateLimitWaitMs } from './ll2-rate-limit.ts';
import type { Ll2Fetch } from './ll2-rate-limit.ts';

const BASE = 'https://ll.thespacedevs.com/2.2.0';

export interface LL2Launch {
  id: string;
  name: string;
  status: { abbrev: string; name: string };
  net: string;
  net_precision?: { id: number; name: string; abbrev: string; description: string } | null;
  window_start: string;
  window_end: string | null;
  rocket: { configuration: { name: string; full_name: string } };
  mission: {
    name: string;
    description: string;
    type: string;
  } | null;
  launch_service_provider: { name: string; type: string };
  pad: { name: string; location: { name: string } };
  vidURLs?: Array<{ url: string; title: string }> | null;
  infoURLs?: Array<{ url: string; title: string }> | null;
}

export interface LL2Response {
  count: number;
  next: string | null;
  results: LL2Launch[];
}

/**
 * LL2 precision IDs run from 0 (Second) through 5 (Day), 6 (Week), 7 (Month), then
 * coarser buckets: quarters (8–11), halves (12–13), Year (14), Fiscal Year (15), Decade (16).
 * Coarse launches have their NET set to the last day of the period, which piles them onto
 * a single misleading date (e.g. June 30), so they are dropped until LL2 narrows the date.
 */
const MONTH_PRECISION_ID = 7;

/** Whether the launch date is known to at least the month */
export function hasUsableDate(launch: LL2Launch): boolean {
  if (!launch.net_precision) return true;
  return launch.net_precision.id <= MONTH_PRECISION_ID;
}

/** Criteria that make a launch notable enough to include */
export function isNotable(launch: LL2Launch): boolean {
  const rocketName = launch.rocket.configuration.full_name.toLowerCase();
  const missionType = launch.mission?.type?.toLowerCase() ?? '';

  const heavyLift = [
    'falcon heavy',
    'starship',
    'space launch system',
    'new glenn',
    'vulcan centaur',
  ].some((v) => rocketName.includes(v));

  const crewed = missionType.includes('human') || missionType.includes('crewed');

  const scienceMission = missionType === 'astrophysics' || missionType === 'planetary science';

  const flagshipPayload = [
    'flagship',
    'new frontiers',
    'discovery',
    'planetary science',
    'earth science large',
    'space telescope',
    'mars',
    'lunar',
    'moon',
    'europa',
    'asteroid sample',
  ].some((v) => (launch.mission?.description ?? '').toLowerCase().includes(v));

  const maidenFlight =
    launch.name.toLowerCase().includes('maiden') ||
    launch.name.toLowerCase().includes('first flight') ||
    launch.name.toLowerCase().includes('debut');

  return heavyLift || crewed || scienceMission || flagshipPayload || maidenFlight;
}

/** Upcoming launches with a NET up to `until`, in date order. Every launch is returned, so
 *  that a change to hasUsableDate or isNotable applies to cached data without a refetch.
 *  Only the fields the worker reads are kept, which keeps the cached copy small. */
export async function fetchUpcomingLaunches(apiKey: string | undefined, until: Date): Promise<Ll2Fetch<LL2Launch>> {
  const headers: Record<string, string> = { 'Accept': 'application/json' };
  if (apiKey) headers['Authorization'] = `Token ${apiKey}`;

  const results: LL2Launch[] = [];
  let url: string | null =
    `${BASE}/launch/upcoming/?limit=100&ordering=net&net__lte=${encodeURIComponent(until.toISOString())}`;

  while (url) {
    const res = await fetch(url, { headers });
    if (res.status === 429) {
      const retryAfterMs = await rateLimitWaitMs(res);
      console.warn(`Launch Library 2 rate limited (429) for ${Math.round(retryAfterMs / 1000)} s`);
      return { ok: false, retryAfterMs };
    }
    if (!res.ok) throw new Error(`Launch Library 2 error ${res.status}`);
    const data = (await res.json()) as LL2Response;
    results.push(...data.results.map(trimLaunch));
    url = data.next;
  }

  return { ok: true, data: results };
}

const link = (l: { url: string; title: string }) => ({ url: l.url, title: l.title });

function trimLaunch(launch: LL2Launch): LL2Launch {
  return {
    id: launch.id,
    name: launch.name,
    status: { abbrev: launch.status?.abbrev, name: launch.status?.name },
    net: launch.net,
    net_precision: launch.net_precision ?? null,
    window_start: launch.window_start,
    window_end: launch.window_end,
    rocket: {
      configuration: {
        name: launch.rocket.configuration.name,
        full_name: launch.rocket.configuration.full_name,
      },
    },
    mission: launch.mission
      ? { name: launch.mission.name, description: launch.mission.description, type: launch.mission.type }
      : null,
    launch_service_provider: {
      name: launch.launch_service_provider.name,
      type: launch.launch_service_provider.type,
    },
    pad: { name: launch.pad.name, location: { name: launch.pad.location.name } },
    vidURLs: launch.vidURLs?.map(link) ?? null,
    infoURLs: launch.infoURLs?.map(link) ?? null,
  };
}

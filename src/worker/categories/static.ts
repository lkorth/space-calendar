import type { CalendarEvent, CategorySlug } from '../../shared/models.ts';
import { showerOf, showerVisible } from '../../shared/shower-visibility.ts';
import type { Category, CategoryResult, Env, Hemisphere, RequestParams } from '../types.ts';

export function makeStaticCategory(slug: CategorySlug): Category {
  return {
    slug,
    async fetch(env: Env, _params: RequestParams): Promise<CategoryResult> {
      const json = await env.CALENDAR_KV.get(`static:${slug}`);
      const events = json ? (JSON.parse(json) as CalendarEvent[]) : [];
      return { events, cache: true };
    },
  };
}

/** Meteor showers, without those whose radiant does not rise for the subscriber. */
export const meteorShowersCategory: Category = {
  slug: 'meteor-showers',
  async fetch(env: Env, params: RequestParams): Promise<CategoryResult> {
    const { events, cache } = await makeStaticCategory('meteor-showers').fetch(env, params);
    const visible = events.filter((event) => {
      const shower = showerOf(event.uid);
      return shower === null || showerVisible(shower, params);
    });
    return { events: visible, cache };
  },
};

// ---------------------------------------------------------------------------
// Hemisphere-aware solstices/equinoxes
// The static data is generated with Northern Hemisphere labels.
// When hemisphere=southern, we rewrite titles and descriptions at serve time.
// ---------------------------------------------------------------------------

const SH_TITLE_MAP: Record<string, string> = {
  '🌸 March Equinox — Vernal Equinox (Northern Hemisphere)': '🍂 March Equinox — Autumnal Equinox (Southern Hemisphere)',
  '☀️ June Solstice — Summer Solstice (Northern Hemisphere)': '❄️ June Solstice — Winter Solstice (Southern Hemisphere)',
  '🍂 September Equinox — Autumnal Equinox (Northern Hemisphere)': '🌸 September Equinox — Vernal Equinox (Southern Hemisphere)',
  '❄️ December Solstice — Winter Solstice (Northern Hemisphere)': '☀️ December Solstice — Summer Solstice (Southern Hemisphere)',
};

// Full-sentence swaps for SH descriptions. Each pair is unique in the description corpus,
// so replacements are applied sequentially without risk of chaining conflicts.
const SH_DESC_SWAPS: [RegExp, string][] = [
  // March Equinox
  [
    /In the Northern Hemisphere this marks the astronomical start of spring; in the Southern Hemisphere, the start of autumn/g,
    'In the Southern Hemisphere this marks the astronomical start of autumn; in the Northern Hemisphere, the start of spring',
  ],
  // September Equinox
  [
    /In the Northern Hemisphere this marks the astronomical start of autumn; in the Southern Hemisphere, the start of spring/g,
    'In the Southern Hemisphere this marks the astronomical start of spring; in the Northern Hemisphere, the start of autumn',
  ],
  // June Solstice — day length
  [
    /the longest day of the year in the Northern Hemisphere and the shortest in the Southern/g,
    'the shortest day of the year in the Southern Hemisphere and the longest in the Northern',
  ],
  // June Solstice — tilt sentence
  [
    /today that tilt points the Northern Hemisphere most directly toward the Sun/g,
    'today that tilt points the Southern Hemisphere least directly toward the Sun',
  ],
  // December Solstice — day length
  [
    /the shortest day of the year in the Northern Hemisphere and the longest in the Southern/g,
    'the longest day of the year in the Southern Hemisphere and the shortest in the Northern',
  ],
  // December Solstice — lengthening days (legacy phrasing)
  [
    /After today, days begin lengthening again in the Northern Hemisphere/g,
    'After today, days begin shortening again in the Southern Hemisphere',
  ],
  // Current solstices-equinoxes.ts descriptions
  // March Equinox
  [
    /In the Northern Hemisphere days are now growing longer by about 3 minutes each day; in the Southern Hemisphere, shortening\./g,
    'In the Southern Hemisphere days are now growing shorter by about 3 minutes each day; in the Northern Hemisphere, lengthening.',
  ],
  [
    /This moment marks the astronomical start of spring in the Northern Hemisphere and autumn in the Southern\./g,
    'This moment marks the astronomical start of autumn in the Southern Hemisphere and spring in the Northern.',
  ],
  // September Equinox
  [
    /From today, nights in the Northern Hemisphere grow longer by about 3 minutes each day until the December solstice\./g,
    'From today, days in the Southern Hemisphere grow longer by about 3 minutes each day until the December solstice.',
  ],
  [
    /Many harvest festivals cluster around this time: across temperate cultures worldwide, the Sun's southward march reliably signaled the end of the growing season\./g,
    'In the Southern Hemisphere this marks the astronomical start of spring as the Sun climbs higher each day.',
  ],
  // June Solstice
  [
    /The Sun rises at its northernmost point on the horizon and follows its highest arc across the midday sky — today is the longest day of the year in the Northern Hemisphere\. North of the Arctic Circle the Sun doesn't set at all\. In the Southern Hemisphere this is the winter solstice and the shortest day\./g,
    "The Sun rises at its northernmost point on the horizon and follows its lowest arc across the midday sky in the Southern Hemisphere — today is the winter solstice and the shortest day of the year. South of the Antarctic Circle the Sun doesn't rise at all. In the Northern Hemisphere this is the summer solstice and the longest day.",
  ],
  [
    /After today, days begin shortening — slowly at first, then more rapidly\. Despite being the longest day, the hottest days of summer typically lag 4–6 weeks behind: land and ocean keep absorbing heat long after the solstice\./g,
    'After today, days begin lengthening again — slowly at first, then more rapidly. Despite being the shortest day, the coldest days of winter typically lag 4–6 weeks behind: land and ocean keep losing heat long after the solstice.',
  ],
  // December Solstice
  [
    /The Sun rises at its southernmost point on the horizon and follows its lowest arc across the midday sky — today is the shortest day of the year in the Northern Hemisphere\. Near the Arctic Circle only a few hours of pale twilight are visible\. After today, days begin growing longer again\./g,
    "The Sun rises at its southernmost point on the horizon and follows its highest arc across the midday sky in the Southern Hemisphere — today is the summer solstice and the longest day of the year. South of the Antarctic Circle the Sun doesn't set at all. After today, days begin shortening again.",
  ],
  [
    /In the Southern Hemisphere today is the summer solstice — the longest day of the year\./g,
    'In the Northern Hemisphere today is the winter solstice — the shortest day of the year.',
  ],
];

/** Rewrite season titles and descriptions for Southern Hemisphere subscribers */
export function applyHemisphere(event: CalendarEvent, hemisphere: Hemisphere): CalendarEvent {
  if (hemisphere !== 'southern') return event;
  const newTitle = SH_TITLE_MAP[event.title];
  if (!newTitle) return event;
  let desc = event.description;
  for (const [pattern, replacement] of SH_DESC_SWAPS) {
    desc = desc.replace(pattern, replacement);
  }
  return { ...event, title: newTitle, description: desc };
}

export function makeSolsticesCategory(hemisphere?: Hemisphere): Category {
  return {
    slug: 'solstices-equinoxes',
    async fetch(env: Env, _params: RequestParams): Promise<CategoryResult> {
      const json = await env.CALENDAR_KV.get('static:solstices-equinoxes');
      const raw = json ? (JSON.parse(json) as CalendarEvent[]) : [];
      const events = (!hemisphere || hemisphere === 'northern')
        ? raw
        : raw.map((e) => applyHemisphere(e, hemisphere));
      return { events, cache: true };
    },
  };
}

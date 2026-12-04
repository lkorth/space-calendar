/**
 * Meta tests ensuring every CategorySlug is represented in both the
 * configurator HTML and the e2e test suite.
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { STATIC_CATEGORIES, LIVE_CATEGORIES } from '../shared/models.ts';
import { TYPES, parseOptions, readLink } from '../shared/wall-calendar/options.ts';
import { moonPhase } from '../shared/wall-calendar/sky.ts';

// Both aurora slugs are represented by a single checkbox; getAuroraSlug() maps
// it to 'aurora' or 'aurora-australis' based on hemisphere.
const AURORA_EXCEPTIONS = new Set(['aurora', 'aurora-australis']);

const CONFIGURATOR_EXCEPTIONS = new Set([...AURORA_EXCEPTIONS]);

describe('configurator', () => {
  it('has an entry for every category slug', () => {
    const html = readFileSync('src/site/index.html', 'utf-8');
    const allSlugs = [...STATIC_CATEGORIES, ...LIVE_CATEGORIES];

    for (const slug of allSlugs) {
      if (CONFIGURATOR_EXCEPTIONS.has(slug)) continue;
      expect(html, `Missing value="${slug}" in index.html`).toContain(`value="${slug}"`);
    }
  });
});

describe('configurator hosting', () => {
  const wrangler = readFileSync('wrangler.toml', 'utf-8');

  it('serves the site as static assets from the worker domain', () => {
    // Same origin as the feed, so there is no redirect to keep in sync.
    expect(wrangler).toMatch(/\[assets\]/);
    expect(wrangler).toMatch(/directory\s*=\s*"\.\/src\/site"/);
  });

  it('does not run the worker ahead of static assets', () => {
    // run_worker_first would make every page load a billable Worker invocation.
    // Static asset requests are free and unlimited only while the Worker is not run first.
    expect(wrangler).not.toContain('run_worker_first');
  });

  it('keeps the test file out of the published bundle', () => {
    const ignore = readFileSync('src/site/.assetsignore', 'utf-8');
    expect(ignore).toContain('site.test.ts');
  });

  it('has no lingering reference to the old GitHub Pages host', () => {
    const worker = readFileSync('src/worker/index.ts', 'utf-8');
    expect(worker).not.toContain('lkorth.github.io');
    expect(worker).not.toContain('pages.dev');
  });
});

describe('configurator subscribe flow', () => {
  const html = readFileSync('src/site/index.html', 'utf-8');

  it('offers a webcal:// subscribe path for Apple Calendar', () => {
    // 54% of subscribers arrive via Apple Calendar, and webcal:// is the only one-tap
    // route into it. Losing this would silently regress the largest client segment.
    expect(html).toContain("'webcal:'");
    expect(html).toContain('function addToApple()');
  });

  it('offers both calendars unconditionally, ordered by platform', () => {
    // Both buttons are always present; only their order and emphasis vary, so nobody
    // is stuck when the user-agent guess does not match the calendar they actually use.
    expect(html).toContain('function addToGoogle()');
    expect(html).toContain('calendar.google.com/calendar/r?cid=');
    expect(html).toContain('function orderSubscribeButtons()');
  });

  it('falls back to a selectable URL when the clipboard is unavailable', () => {
    // In-app browsers (Instagram, Facebook) can withhold or reject the clipboard API.
    expect(html).toContain('function showUrlFallback(');
    expect(html).toMatch(/if \(!navigator\.clipboard\) return showUrlFallback/);
    expect(html).toContain('.catch(() => showUrlFallback(url))');
  });
});

describe('configurator campaign attribution', () => {
  const html = readFileSync('src/site/index.html', 'utf-8');

  // Run the real campaignSource() from the page against a stubbed location, so these
  // assert behavior rather than the presence of a string.
  function campaignSource(search: string): string | null {
    const src = /function campaignSource\(\)[\s\S]*?\n    \}/.exec(html)?.[0];
    expect(src, 'campaignSource() not found in index.html').toBeDefined();
    return new Function('location', `${src}; return campaignSource();`)({ search }) as string | null;
  }

  it('picks up utm_source from the landing URL', () => {
    expect(campaignSource('?utm_source=instagram')).toBe('instagram');
    expect(campaignSource('?utm_source=instagram-orionids')).toBe('instagram-orionids');
  });

  it('returns null when there is no campaign', () => {
    expect(campaignSource('')).toBeNull();
    expect(campaignSource('?utm_medium=cpc')).toBeNull();
    expect(campaignSource('?utm_source=')).toBeNull();
  });

  it('strips characters that should never reach a persisted feed URL', () => {
    // The value ends up in the subscriber's calendar client indefinitely.
    expect(campaignSource('?utm_source=insta%20gram')).toBe('instagram');
    expect(campaignSource('?utm_source=%3Cscript%3E')).toBe('script');
    expect(campaignSource('?utm_source=%26c%3Devil')).toBe('cevil');
    expect(campaignSource('?utm_source=%2E%2E%2F%2E%2E')).toBe('....');
  });

  it('caps the length so a crafted link cannot bloat every feed request', () => {
    expect(campaignSource(`?utm_source=${'a'.repeat(500)}`)).toHaveLength(32);
  });

  it('drops a value that sanitizes to nothing', () => {
    expect(campaignSource('?utm_source=%21%40%23%24')).toBeNull();
  });

  it('appends utm_source to the generated subscription URL', () => {
    expect(html).toContain("url.searchParams.set('utm_source', CAMPAIGN_SOURCE)");
  });
});

describe('configurator subscriber id', () => {
  const html = readFileSync('src/site/index.html', 'utf-8');

  // Run the page's own newSubscriberId() rather than assert on its source text. Date is
  // injected so the timestamp half can be checked against a value we chose.
  function newSubscriberId(now?: number): string {
    const src = /function newSubscriberId\(\)[\s\S]*?\n    \}/.exec(html)?.[0];
    expect(src, 'newSubscriberId() not found in index.html').toBeDefined();
    const dateStub = now === undefined ? Date : { now: () => now };
    return new Function('crypto', 'Date', `${src}; return newSubscriberId();`)(crypto, dateStub) as string;
  }

  /** The 48-bit big-endian millisecond timestamp a v7 UUID opens with. */
  function timestampOf(uuid: string): number {
    return parseInt(uuid.replace(/-/g, '').slice(0, 12), 16);
  }

  const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it('mints a v7 UUID', () => {
    expect(newSubscriberId()).toMatch(UUID_V7);
  });

  it('mints a different id every time', () => {
    // Fixing the clock leaves only the random tail to separate them, which is the half
    // that has to carry uniqueness for everyone who subscribes in the same millisecond.
    const ids = new Set(Array.from({ length: 50 }, () => newSubscriberId(1_772_000_000_000)));
    expect(ids.size).toBe(50);
  });

  it('encodes the mint time, so a log line dates the subscription', () => {
    for (const now of [1_772_000_000_000, 1_000_000_000_000, 2_500_000_000_000]) {
      expect(timestampOf(newSubscriberId(now))).toBe(now);
    }
    expect(timestampOf(newSubscriberId())).toBeCloseTo(Date.now(), -3);
  });

  it('orders ids by mint time', () => {
    // Sortable ids let a log query bucket subscribers by signup date without decoding.
    const earlier = newSubscriberId(1_772_000_000_000);
    const later = newSubscriberId(1_772_000_001_000);
    expect(earlier < later).toBe(true);
  });

  it('appends the id to the generated subscription URL', () => {
    expect(html).toContain("url.searchParams.set('sid', SUBSCRIBER_ID)");
  });

  it('mints the id once per visit, not once per URL built', () => {
    // The displayed, copied and subscribed-to URLs must agree, and a fresh id on every
    // checkbox toggle would count one visitor as dozens.
    expect(html).toContain('const SUBSCRIBER_ID = newSubscriberId();');
    const buildUrl = /function buildUrl\([\s\S]*?\n    \}/.exec(html)?.[0] ?? '';
    expect(buildUrl).toContain('SUBSCRIBER_ID');
    expect(buildUrl).not.toContain('newSubscriberId(');
  });

  it('leaves the id off the preview request', () => {
    // The preview is the page talking to itself; only URLs a calendar client polls
    // should carry an id, or every visitor counts as a subscriber.
    const buildPreviewUrl = /function buildPreviewUrl\([\s\S]*?\n    \}/.exec(html)?.[0] ?? '';
    expect(buildPreviewUrl).toContain('/feed.json');
    expect(buildPreviewUrl).not.toContain('sid');
  });
});

describe('configurator preview limits', () => {
  const html = readFileSync('src/site/index.html', 'utf-8');

  // Execute the page's own selection logic rather than assert on its source text.
  function select(starts: string[], now: string, allDay = false): string[] {
    const parts = [
      /const PREVIEW_MAX_EVENTS = \d+;/,
      /const PREVIEW_MAX_MONTHS = \d+;/,
      /function previewMonthKey\([\s\S]*?\n    \}/,
      /function selectPreviewEvents\([\s\S]*?\n    \}/,
    ].map((re) => {
      const m = re.exec(html);
      expect(m, `could not extract ${re}`).not.toBeNull();
      return m![0];
    });
    const events = starts.map((start) => ({ start, allDay }));
    const fn = new Function(
      'events',
      'now',
      'detectedTZ',
      `${parts.join('\n')}; return selectPreviewEvents(events, now).map(e => e.start);`,
    );
    return fn(events, new Date(now), 'UTC') as string[];
  }

  function monthsIn(starts: string[]): number {
    return new Set(starts.map((s) => s.slice(0, 7))).size;
  }

  it('stops after four month sections', () => {
    // One event a month for a year: the section limit bites first.
    const starts = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, 8 + i, 15)).toISOString());
    const picked = select(starts, '2026-09-01T00:00:00Z');
    expect(monthsIn(picked)).toBe(4);
    expect(picked).toHaveLength(4);
  });

  it('stops at twenty events when they are densely packed', () => {
    // 60 consecutive days spans only three months, so the count limit bites first.
    const starts = Array.from({ length: 60 }, (_, i) => {
      const d = new Date('2026-09-01T00:00:00Z');
      d.setUTCDate(d.getUTCDate() + i + 1);
      return d.toISOString();
    });
    const picked = select(starts, '2026-09-01T00:00:00Z');
    expect(picked).toHaveLength(20);
    expect(monthsIn(picked)).toBeLessThanOrEqual(4);
  });

  it('counts months that contain events, not calendar months from today', () => {
    // The eclipses-only case: nothing for five months, then sparse events. A rolling
    // four-month window would show nothing at all; four sections still previews them.
    const starts = [
      '2027-02-06T00:00:00Z', '2027-08-02T00:00:00Z',
      '2028-01-12T00:00:00Z', '2028-07-06T00:00:00Z', '2028-12-31T00:00:00Z',
    ];
    const picked = select(starts, '2026-09-01T00:00:00Z');
    expect(picked).toHaveLength(4);
    expect(picked[0]).toBe('2027-02-06T00:00:00Z');
    expect(picked.at(-1)).toBe('2028-07-06T00:00:00Z');
  });

  it('keeps every event within an included section', () => {
    // A busy fourth month must not be truncated mid-section by the month limit.
    const starts = [
      '2026-09-05T00:00:00Z', '2026-10-05T00:00:00Z', '2026-11-05T00:00:00Z',
      '2026-12-05T00:00:00Z', '2026-12-06T00:00:00Z', '2026-12-07T00:00:00Z',
      '2027-01-05T00:00:00Z',
    ];
    const picked = select(starts, '2026-09-01T00:00:00Z');
    expect(picked).toHaveLength(6);
    expect(picked).not.toContain('2027-01-05T00:00:00Z');
  });

  it('excludes events in the past', () => {
    const picked = select(['2026-08-31T23:00:00Z', '2026-09-02T00:00:00Z'], '2026-09-01T00:00:00Z');
    expect(picked).toEqual(['2026-09-02T00:00:00Z']);
  });

  it('returns nothing when the selection has no upcoming events', () => {
    expect(select([], '2026-09-01T00:00:00Z')).toEqual([]);
    expect(select(['2020-01-01T00:00:00Z'], '2026-09-01T00:00:00Z')).toEqual([]);
  });

  it('shares one month key between selection and rendering', () => {
    // Two definitions could disagree and draw a fifth heading.
    expect(html).toContain('const monthKey = previewMonthKey(ev);');
    expect(html.match(/function previewMonthKey\(/g)).toHaveLength(1);
  });
});

describe('configurator DOM wiring', () => {
  const html = readFileSync('src/site/index.html', 'utf-8');

  it('references only element ids that exist in the markup', () => {
    const declared = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!));
    const referenced = [...html.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]!);

    expect(referenced.length).toBeGreaterThan(0);
    for (const id of new Set(referenced)) {
      expect(declared, `getElementById('${id}') has no matching element`).toContain(id);
    }
  });

  it('binds every inline handler to a defined function', () => {
    const handlers = [...html.matchAll(/on(?:click|change|input)="([a-zA-Z_$][\w$]*)\(/g)]
      .map((m) => m[1]!);

    expect(handlers.length).toBeGreaterThan(0);
    for (const fn of new Set(handlers)) {
      if (fn === 'this') continue;
      expect(html, `handler ${fn}() is referenced but not defined`).toMatch(
        new RegExp(`function\\s+${fn}\\s*\\(`),
      );
    }
  });
});

describe('configurator sponsor link', () => {
  const html = readFileSync('src/site/index.html', 'utf-8');

  it('points at the GitHub Sponsors profile', () => {
    expect(html).toContain('https://github.com/sponsors/lkorth');
  });

  it('opens in a new tab without leaking the opener', () => {
    const anchor = /<a class="btn-sponsor"[^>]*>/.exec(html)?.[0] ?? '';
    expect(anchor).toContain('target="_blank"');
    expect(anchor).toContain('rel="noopener"');
  });
});

describe('configurator link preview', () => {
  const html = readFileSync('src/site/index.html', 'utf-8');
  const head = html.slice(0, html.indexOf('</head>'));

  function meta(attr: 'property' | 'name', key: string): string | undefined {
    const re = new RegExp(`<meta\\s+${attr}="${key}"\\s+content="([^"]*)"`);
    return re.exec(head)?.[1];
  }

  it('declares Open Graph title, description, url and image', () => {
    expect(meta('property', 'og:title')).toBe('Space Calendar');
    expect(meta('property', 'og:description')).toBeTruthy();
    expect(meta('property', 'og:url')).toBe('https://space-calendar.lukekorth.com/');
    expect(meta('property', 'og:type')).toBe('website');
    expect(meta('property', 'og:image')).toBeTruthy();
  });

  it('uses a large-image Twitter card', () => {
    expect(meta('name', 'twitter:card')).toBe('summary_large_image');
    expect(meta('name', 'twitter:image')).toBe(meta('property', 'og:image'));
  });

  it('points at the full-size cover photo with an absolute URL', () => {
    // Crawlers ignore relative image URLs. The photo is hotlinked from the portfolio
    // rather than copied into the repo, so it must be the full https address.
    expect(meta('property', 'og:image')).toBe(
      'https://lukekorth.com/photos/widefield-astrophotography/void.jpg',
    );
  });

  it('declares the image dimensions so the first share renders a card', () => {
    // Without them, Facebook renders the first share of a URL without the image.
    expect(meta('property', 'og:image:width')).toBe('1800');
    expect(meta('property', 'og:image:height')).toBe('1200');
  });

  it('has a plain meta description for search results', () => {
    expect(meta('name', 'description')).toBe(meta('property', 'og:description'));
  });
});

describe('configurator favicon', () => {
  const html = readFileSync('src/site/index.html', 'utf-8');

  it('is an inline SVG data URI wrapping an emoji, so there is no icon file to serve', () => {
    const href = /<link rel="icon" href="([^"]+)"/.exec(html)?.[1];
    expect(href, 'no <link rel="icon">').toBeTruthy();
    expect(href).toMatch(/^data:image\/svg\+xml,/);
    expect(href).toContain('<text');
    expect(href).toMatch(/\p{Extended_Pictographic}/u);
  });
});

describe('configurator hero', () => {
  const html = readFileSync('src/site/index.html', 'utf-8');

  it('hotlinks the hero background from the portfolio', () => {
    const src = /\.hero[^{]*\{[^}]*url\(([^)]+)\)/.exec(html)?.[1];
    expect(src).toBe('https://lukekorth.com/photos/widefield-astrophotography/void.webp');
  });

  it('credits the photographer', () => {
    expect(html).toContain('https://lukekorth.com/portfolio/widefield-astrophotography/');
  });
});

describe('e2e test coverage', () => {
  it('has a test for every category slug', () => {
    const e2e = readFileSync('src/worker/feed.e2e.test.ts', 'utf-8');
    const allSlugs = [...STATIC_CATEGORIES, ...LIVE_CATEGORIES];

    // aurora-australis is covered by the aurora test (hemisphere determines the slug)
    const E2E_EXCEPTIONS = new Set(['aurora-australis']);

    for (const slug of allSlugs) {
      if (E2E_EXCEPTIONS.has(slug)) continue;
      expect(e2e, `Missing e2e test for slug "${slug}" in feed.e2e.test.ts`).toContain(`c=${slug}`);
    }
  });
});

describe('configurator location', () => {
  const html = readFileSync('src/site/index.html', 'utf-8');

  function pageFunction(name: string, deps: Record<string, unknown>): (...args: unknown[]) => unknown {
    const src = new RegExp(`(async )?function ${name}\\([\\s\\S]*?\\n    \\}`).exec(html)?.[0];
    expect(src, `${name}() not found in index.html`).toBeDefined();
    return new Function(...Object.keys(deps), `${src}; return ${name};`)(...Object.values(deps));
  }

  const urlDeps = {
    WORKER_BASE: 'https://space-calendar.lukekorth.com',
    detectedTZ: 'America/New_York',
    CAMPAIGN_SOURCE: null,
    SUBSCRIBER_ID: 'sid',
  };

  for (const name of ['buildUrl', 'buildPreviewUrl']) {
    describe(name, () => {
      const build = (categories: string[], lat: number | null, lon: number | null) =>
        new URL(pageFunction(name, urlDeps)(categories, lat, lon, 'north', null) as string).searchParams;

      it('sends lon for Milky Way when the location is known', () => {
        const params = build(['milky-way'], 40, -83);
        expect(params.get('lat')).toBe('40');
        expect(params.get('lon')).toBe('-83');
      });

      it('omits lon when only the latitude is known, leaving the worker to use tz', () => {
        const params = build(['milky-way'], -34, null);
        expect(params.get('lat')).toBe('-34');
        expect(params.has('lon')).toBe(false);
      });

      it('omits lon when no selected category uses it', () => {
        // Aurora visibility depends on latitude alone; a finer location than a
        // category needs should not end up in the URL.
        expect(build(['aurora'], 45, -93).has('lon')).toBe(false);
        expect(build(['moon-phases'], 45, -93).has('lon')).toBe(false);
      });
    });
  }

  describe('wall calendar links', () => {
    const url = pageFunction('wallCalendarUrl', urlDeps) as (type: string, lat: number | null, lon: number | null) => string;

    it('open a finished calendar once the location is known', () => {
      const hash = url('year-wheel-night', 40, -4).replace('/wall-calendar', '');
      expect(readLink(hash)).toEqual({ type: 'year-wheel-night', lat: '40', lon: '-4', tz: 'America/New_York' });
      expect(parseOptions(new URLSearchParams(hash.slice(1)), new Date())).not.toHaveProperty('error');
    });

    it('open the form when it is not', () => {
      expect(url('moon-calendar', -34, null)).toBe('/wall-calendar#type=moon-calendar');
    });

    it('cover every type', () => {
      for (const type of TYPES) expect(html).toContain(`data-type="${type}" href="/wall-calendar#type=${type}"`);
    });
  });

  describe('wall calendar page', () => {
    const page = readFileSync('src/site/wall-calendar.html', 'utf-8');

    it('offers every type', () => {
      for (const type of TYPES) expect(page).toContain(`value="${type}"`);
      expect(page.match(/<option value=/g)).toHaveLength(TYPES.length);
    });

    it('offers the wheel options in links', () => {
      for (const name of ['circle', 'outward', 'qr']) expect(page).toContain(`type="checkbox" name="${name}"`);
      expect(page).toContain("shape: circle ? 'circle' : ''");
    });

    it('imports only what the bundle exports', () => {
      const names = (src: string, pattern: RegExp) => pattern.exec(src)![1]!.split(',').map((s) => s.trim());
      const imported = names(page, /import \{([^}]+)\} from '\.\/wall-calendar\.js'/);
      const exported = names(readFileSync('src/shared/wall-calendar/browser.ts', 'utf-8'), /export \{([^}]+)\}/);
      for (const name of imported) expect(exported).toContain(name);
    });

    it('is bundled by wrangler before each deploy', () => {
      expect(readFileSync('wrangler.toml', 'utf-8')).toMatch(/\[build\]\s+command = "npm run build:site"/);
    });
  });

  describe('event browser (sky.html)', () => {
    const sky = readFileSync('src/site/sky.html', 'utf-8');
    const skyFunction = (name: string, deps: Record<string, unknown> = {}) => {
      const src = new RegExp(`function ${name}\\([\\s\\S]*?\\n    \\}`).exec(sky)?.[0];
      return new Function(...Object.keys(deps), `${src}; return ${name};`)(...Object.values(deps));
    };

    it('reads the place a wall calendar links to', () => {
      const readPlace = skyFunction('readPlace');
      expect(readPlace('?lat=40&lon=-4')).toEqual({ lat: 40, lon: -4 });
      expect(readPlace('')).toBeNull();
      expect(readPlace('?lat=40')).toBeNull();
      expect(readPlace('?lat=95&lon=0')).toBeNull();
    });

    it('asks for local categories only with a place, and the aurora of its hemisphere', () => {
      const categoriesFor = skyFunction('categoriesFor');
      const groups = [{ categories: ['moon-phases'] }, { categories: ['aurora'], place: true }];
      expect(categoriesFor(null, groups)).toEqual(['moon-phases']);
      expect(categoriesFor({ lat: 40, lon: 0 }, groups)).toEqual(['moon-phases', 'aurora']);
      expect(categoriesFor({ lat: -40, lon: 0 }, groups)).toEqual(['moon-phases', 'aurora-australis']);
    });

    it('requests only categories that exist', () => {
      const known = new Set<string>([...STATIC_CATEGORIES, ...LIVE_CATEGORIES]);
      const listed = [...sky.matchAll(/categories: \[([^\]]+)\]/g)].flatMap((m) => m[1]!.match(/[a-z-]+/g)!);
      expect(listed.length).toBeGreaterThan(8);
      for (const slug of listed) expect(known.has(slug), slug).toBe(true);
    });

    it('sends the hemisphere with a southern latitude, which the worker requires', () => {
      const feedUrl = skyFunction('feedUrl', { FEED_BASE: 'https://example.com', tz: 'UTC' });
      expect(feedUrl('/feed.json', { lat: -40, lon: 170 }, ['milky-way']).searchParams.get('hemi')).toBe('south');
      expect(feedUrl('/feed.json', { lat: 40, lon: 170 }, ['milky-way']).searchParams.has('hemi')).toBe(false);
    });
  });

  describe('zip lookup', () => {
    const db = JSON.parse(readFileSync('src/site/zip-latitudes.json', 'utf-8')) as Record<string, unknown>;

    it('stores a whole-degree [lat, lon] pair for every code', () => {
      const invalid = Object.entries(db).filter(([, value]) => {
        if (!Array.isArray(value) || value.length !== 2) return true;
        const [lat, lon] = value as number[];
        return !Number.isInteger(lat) || Math.abs(lat!) > 90 || !Number.isInteger(lon) || Math.abs(lon!) > 180;
      });
      expect(Object.keys(db).length).toBeGreaterThan(40_000);
      expect(invalid).toEqual([]);
    });

    it('resolves US zip codes and Canadian FSAs to a location', async () => {
      let downloads = 0;
      const fetch = () => {
        downloads++;
        return Promise.resolve({ json: () => Promise.resolve(db) });
      };
      const lookupLocation = pageFunction('lookupLocation', { fetch, _zipDbPromise: null });
      expect(await lookupLocation('43215')).toEqual({ lat: 40, lon: -83 }); // Columbus, OH
      expect(await lookupLocation('T2P 1J9')).toEqual({ lat: 51, lon: -114 }); // Calgary, AB
      expect(await lookupLocation('00000')).toBeNull();
      // The database is downloaded once, not on every keystroke.
      expect(downloads).toBe(1);
    });

    it('handles southern-hemisphere US zip codes (e.g. McMurdo 96599) without producing a 400 URL', async () => {
      // Zip lookup is only offered under Northern Hemisphere, so negative-latitude US military/Antarctic
      // zips (e.g. 96599 McMurdo [-78, 167]) must emit hemi=south and aurora-australis.
      const lookupLocation = pageFunction('lookupLocation', {
        fetch: () => Promise.resolve({ json: () => Promise.resolve(db) }),
        _zipDbPromise: null,
      });
      const mcmurdo = (await lookupLocation('96599')) as { lat: number; lon: number };
      expect(mcmurdo.lat).toBeLessThan(0);

      for (const name of ['buildUrl', 'buildPreviewUrl']) {
        const build = pageFunction(name, urlDeps) as (
          cats: string[],
          lat: number,
          lon: number,
          hemi: string,
          club: null,
        ) => string;
        const params = new URL(build(['aurora', 'milky-way'], mcmurdo.lat, mcmurdo.lon, 'north', null)).searchParams;
        expect(params.get('hemi'), name).toBe('south');
        expect(params.get('c'), name).toContain('aurora-australis');
        expect(params.get('c')?.split(','), name).not.toContain('aurora');
      }
    });
  });

  describe('configurator correctness edge cases', () => {
    it('does not accept positive latitudes in Southern Hemisphere input or truncate decimals', () => {
      // Entering "45" in #lat-input (Southern Hemisphere) currently sets globalLat = 45, producing
      // ?c=aurora-australis&lat=45&hemi=south which the worker rejects with HTTP 400.
      // Entering "-45.8" is truncated by parseInt to -45 instead of rounded to -46.
      let globalLat: number | null = null;
      let globalLon: number | null = null;
      const src = /function onLatInput\([\s\S]*?\n    \}/.exec(html)?.[0];
      expect(src).toBeDefined();
      const run = new Function(
        'value',
        'update',
        `let globalLat = null, globalLon = null; ${src}; onLatInput(value); return globalLat;`,
      );
      expect(run('45', () => {})).toBeLessThanOrEqual(0);
      expect(run('-45.8', () => {})).toBe(-46);
      void globalLat;
      void globalLon;
    });

    it('keeps ongoing all-day and multi-day events in the preview', () => {
      // At 2026-06-09T01:00:00Z (June 8, 6 PM PDT), an all-day event on 2026-06-09..2026-06-10
      // has not even ended (or started locally), yet new Date("2026-06-09") < now drops it.
      const parts = [
        /const PREVIEW_MAX_EVENTS = \d+;/,
        /const PREVIEW_MAX_MONTHS = \d+;/,
        /function previewMonthKey\([\s\S]*?\n    \}/,
        /function selectPreviewEvents\([\s\S]*?\n    \}/,
      ].map((re) => re.exec(html)![0]);
      const fn = new Function(
        'events',
        'now',
        'detectedTZ',
        `${parts.join('\n')}; return selectPreviewEvents(events, now);`,
      );
      const picked = fn(
        [
          { start: '2026-06-09', end: '2026-06-10', allDay: true },
          { start: '2026-06-01', end: '2026-06-20', allDay: true },
        ],
        new Date('2026-06-09T01:00:00Z'),
        'America/Los_Angeles',
      ) as Array<{ start: string }>;
      expect(picked.map((e) => e.start)).toEqual(['2026-06-01', '2026-06-09']);
    });

    it('does not nest <select id="club-select"> inside <label for="astronomy-clubs">', () => {
      // Nesting #clubs-section / <select> inside <label for="astronomy-clubs"> is invalid HTML5
      // and clicking inside the section toggles the checkbox off.
      const labelBlock = /<label for="astronomy-clubs">[\s\S]*?<\/label>/.exec(html)?.[0] ?? '';
      expect(labelBlock).not.toContain('id="club-select"');
    });

    it('watches src/shared/shower-visibility.ts in wrangler.toml [build] watch_dir', () => {
      const wrangler = readFileSync('wrangler.toml', 'utf-8');
      // events.ts imports ../shower-visibility.ts, which is outside watch_dir = "src/shared/wall-calendar"
      expect(wrangler).not.toMatch(/watch_dir\s*=\s*"src\/shared\/wall-calendar"/);
    });
  });

  describe('curated occultations.yaml astronomical consistency', () => {
    interface OccultationRow {
      date: string;
      target: string;
      disappear: string;
      description: string;
    }
    const rows = parseYaml(readFileSync('occultations.yaml', 'utf-8')) as OccultationRow[];

    it('matches the actual lunar phase (waxing/waning and illumination) on each occultation date', () => {
      for (const row of rows) {
        const ms = Date.parse(`${row.date}T${row.disappear}:00Z`);
        const { fraction, waxing } = moonPhase(ms);
        const desc = row.description.toLowerCase();
        if (desc.includes('waning')) {
          expect(waxing, `${row.date} ${row.target} claims waning`).toBe(false);
        }
        if (desc.includes('waxing')) {
          expect(waxing, `${row.date} ${row.target} claims waxing`).toBe(true);
        }
        const pctMatch = /(\d+)%\s+illuminated/.exec(desc);
        if (pctMatch) {
          const claimed = Number(pctMatch[1]);
          expect(
            Math.abs(fraction * 100 - claimed),
            `${row.date} ${row.target}: claimed ${claimed}% illuminated, actual ${(fraction * 100).toFixed(0)}%`,
          ).toBeLessThan(15);
        }
      }
    });
  });
});

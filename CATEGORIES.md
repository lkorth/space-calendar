# Space Calendar — Event Categories

This document defines which event types are included in the calendar, which are explicitly excluded, and the reasoning behind each decision.

## Included Categories

### Celestial — Sky Events
> Retired slug: `sky-events` selected this whole table before it was split into one slug per
> event type. Subscription URLs that still request it are expanded to the five slugs below,
> so existing subscriptions keep working. Same for `planetary` and the Celestial — Planetary
> table. See `LEGACY_CATEGORY_ALIASES` in `src/worker/params.ts`.

Events visible to the naked eye that require no special equipment and broadly relevant to skywatchers worldwide. Add `&hemi=south` to your subscription URL for Southern Hemisphere season labeling.

| Emoji | Category | Description |
|-------|----------|-------------|
| 🌕 / 🌑 | Moon phases | Full moon (🌕) and new moon (🌑) — full moons include their traditional name (Wolf Moon, Harvest Moon, etc.), Blue Moon notation when a month contains two full moons, and Supermoon notation when the Moon is within 362,000 km of Earth |
| ☄️ | Meteor showers | Peak activity nights for annual showers. A shower is left out where its radiant stays under 10° above the horizon, such as the Ursids in the Southern Hemisphere |
| 🌸 ☀️ 🍂 ❄️ | Solstices & equinoxes | The four seasonal turning points — emojis and labels reflect the correct season for your hemisphere |
| 🌑 🌒 🌓 | Solar eclipses | 🌑 total, 🌒 annular, 🌓 partial — worldwide |
| 🔴 🌕 | Lunar eclipses | 🔴 total (blood moon), 🌕 partial and penumbral — worldwide |

### Lunar Occultations (🌑)
When the Moon passes directly in front of a naked-eye planet or 1st/2nd magnitude star, briefly hiding it from view. Occultations are among the most dramatic naked-eye events — the target disappears almost instantaneously and reappears just as suddenly. Only events visible from a significant land area (not just polar or oceanic regions) are included.

| Target type | Threshold |
|-------------|-----------|
| Planets | Mercury, Venus, Mars, Jupiter, Saturn |
| Stars | 1st and 2nd magnitude (e.g. Regulus, Antares) |

Events are curated in `occultations.yaml` and include approximate disappearance/reappearance times in UTC and visibility region.

### Planetary Alignments (🚀 / 🌟 / 🪐)
Three types of events covering rare or notable planetary geometry:

**Mars Transfer Windows** (🚀) — The ~30-day windows every 26 months when Earth and Mars are in the orbital geometry for a minimum-energy Hohmann transfer trajectory (~7-month trip). Every historical Mars mission has launched during one of these windows. Useful context for following Mars exploration news.

**Planet Parades** (🌟) — Periods when 3 or more naked-eye planets are simultaneously visible in the sky on the same night.

**Saturn Ring Plane Crossings** (🪐) — When Earth crosses Saturn's ring plane, making the rings appear edge-on (nearly invisible) from Earth. Happens roughly every 13–15 years (twice per Saturn orbit). The most recent crossing was March 23–24, 2025; the next will be around 2038–2040. Crossing dates are verified against JPL Horizons sub-observer latitude data.

Events are curated in `alignments.yaml`.

### Celestial — Planetary
Significant planetary viewing events. Emoji key: 🔴 Mars, 🪐 Jupiter/Saturn, 🔵 Uranus/Neptune, ☿ Mercury, ♀ Venus.

| Emoji | Category | Description |
|-------|----------|-------------|
| 🔴 🪐 🔵 | Planetary oppositions | When outer planets are closest and brightest — emoji varies by planet |
| ☿ ♀ | Mercury & Venus elongations | Best windows to spot inner planets in the evening or morning sky |
| 🪨 | Notable asteroid close approaches | Significant Earth flybys worth tracking |
| ☄️ | Comets | Naked-eye or binocular comets — perihelion passages, closest Earth approaches, and peak brightness windows |

### Aurora Forecasts (🌌)
Location-aware — requires the user to provide a latitude (US zip code, Canadian postal code, or southern hemisphere location). Events are generated only when NOAA's 3-day Kp forecast meets or exceeds the visibility threshold for the user's latitude. Updates every 3–4 hours.

- **Aurora Borealis** — shown when `&hemi=north` (default). Uses northern latitudes (positive).
- **Aurora Australis** — shown when `&hemi=south`. Uses southern latitudes (negative). The Kp visibility thresholds mirror the northern hemisphere by absolute latitude.

**Note shown in configurator:** Calendar apps sync every few hours at best. Aurora events forecasted 1–3 days out will appear in time, but same-day storms may not. For real-time alerts, supplement with [SpaceWeatherLive](https://www.spaceweatherlive.com/) or [NOAA SWPC](https://www.swpc.noaa.gov/).

| Latitude (°N) | Minimum Kp for visibility |
|---------------|--------------------------|
| 65+ | Kp 1 |
| 55–65 | Kp 3 |
| 50–55 | Kp 5 |
| 45–50 | Kp 6 |
| 40–45 | Kp 7 |
| 35–40 | Kp 8 |
| <35 | Kp 9 (extreme storms only) |

### Rocket Launches (🚀)
Not every launch — only those with broad public interest. The goal is signal, not noise. Includes:

- **Crewed missions** — any mission with humans aboard, any provider
- **Maiden flights** — the first launch of a new vehicle or a new launch provider's debut
- **Heavy-lift launches** — Falcon Heavy, Starship, SLS, New Glenn, Vulcan Centaur, and equivalent vehicles
- **Flagship science & exploration payloads** — NASA Discovery/New Frontiers/Flagship-class missions, major space telescopes, planetary probes, lunar and Mars landers, and international equivalents (ESA, JAXA, ISRO, CNSA)

Launches without a target month (only a quarter, half-year, year, or fiscal year) are excluded until their date firms up. Launches more than one year ahead are left out until they come within a year, the same look-ahead as the static categories.

### Mission Milestones (🛸)
Significant mid-mission events for active spacecraft — gravity assists, orbital insertions, arrivals, and major flybys. Not every mission event, only those with genuine public interest. Includes:

- **Gravity assists** — planetary flybys that reshape a spacecraft's trajectory; every major interplanetary mission uses them and they make good "on this date, Spacecraft X swung past Planet Y" events
- **Orbital insertions** — when a spacecraft fires its engines to enter orbit around a new body
- **Arrivals and rendezvous** — when a spacecraft reaches its primary target (asteroid, moon, planet)
- **Notable flybys** — close encounters with small bodies (asteroids, comets) that are the primary science objective of a flyby mission

Excludes: routine calibration burns, trajectory correction maneuvers, instrument deployments, and operational events with no public narrative.

Events are curated in `mission-milestones.yaml`. Add entries when a mission is confirmed to have a significant waypoint in the upcoming year.

---

### Space History Milestones (⭐)
Significant anniversaries of landmark moments in spaceflight and astronomy. Only milestone years are included — not every anniversary.

**Milestone years:** 20, 25, 50, 75, 100 years

Covers events such as:
- Human spaceflight firsts (first human in space, first Moon landing, first spacewalk, etc.)
- Robotic mission milestones (Voyager encounters, Hubble launch, JWST first light, Mars rover landings, etc.)
- Major program anniversaries (Apollo, Space Shuttle, ISS, etc.)

---

## Excluded Categories

### Planetary Conjunctions (✨)
Close approaches between naked-eye planets (Mercury, Venus, Mars, Jupiter, Saturn). Only events with ≤ 5° separation are included. Uranus and Neptune are excluded — they require dark skies and optical aid to identify.

Events are curated in `conjunctions.yaml` and updated annually. Criteria for inclusion:
- Both planets visible to the naked eye from a dark site
- Angular separation ≤ 5° (most included events are ≤ 2°)
- At least one planet brighter than magnitude +2

**Previously excluded** on signal-to-noise grounds; re-added as an opt-in category with tight filtering to ensure only genuinely notable events appear.

### Routine Rocket Launches
High-cadence, low-public-interest launches are excluded:
- **Starlink batches** — SpaceX launches dozens per year; individually unremarkable
- **Other satellite constellations** (OneWeb, etc.)
- **Routine GEO communications satellites**
- **Routine ISS cargo resupply** (crewed missions still qualify)

### Space History Disasters
Events such as Apollo 1, Challenger, and Columbia are excluded. These are significant, but a space calendar is primarily a forward-looking tool for skywatching and launch tracking. Memorial observances are better handled elsewhere.

### Space History Anniversaries Under 20 Years
Events less than 20 years old are excluded from the history milestone category. A 10-year anniversary of a recent mission lacks the retrospective weight that makes history milestones feel meaningful. The minimum threshold is 20 years.

### Aurora Forecasts (Excluded from general calendar)
Same-day and hour-scale aurora events cannot be delivered reliably via a subscribed ICS feed — Google Calendar syncs every 8–24 hours, Apple Calendar every 1–4 hours. Aurora is included as an opt-in location-aware category (see above), but only for events forecasted 1–3 days out from NOAA's Kp forecast. Users are notified in the configurator that real-time alerts require a dedicated app (SpaceWeatherLive, NOAA SWPC).

### ISS Visible Passes
Highly location-dependent (varies by city and viewing window) and changes daily. Not suitable for a general subscription calendar.

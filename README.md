# Gravel Atlas — Pacific Northwest

A map-first website for planning gravel rides in Oregon and Washington. It's a single static HTML page with no build step and nothing to install. Routes come from the sample data in [`data/routes.js`](data/routes.js).

Pick a theme (System, Light, Dark, Midnight, Sunset, Solarized Light/Dark, Dracula, Nord, Monokai, Gruvbox Dark, Tokyo Night, or High contrast) from the menu in the header; your choice is remembered. Switch **Units** between miles/feet and kilometers/meters in the header (display only; filters, links and exports stay imperial; remembered). Filter routes on a topo map by month, state, distance, climbing, gravel %, and drive time from Portland or Seattle. Use **Fit map to results** on the map (or Reset filters) to zoom to the routes that match. Hit **Surprise me** to spin the compass to a random match. Each route is labeled as a loop, out-and-back, or point-to-point, and each row shows its ride season (for example `Season: May–Oct`), water availability (`Reliable`, `Limited`, or `None`), and minimum suggested tire width (for example `Tires: 40 mm+`). Pick a route to fly the map to it and open a details drawer with an elevation profile, drive times from Seattle and Portland, surface, water, pass, and season info (with a plain-text line saying whether the route is in season today, for example `In season now (through Nov)`, or when its next window starts). The drawer also shows a fun-type rating (Chill to Legendary), a post-ride reward, and a badge to earn, plus buttons to copy a ride brief or a link, share the route through the system share sheet (Share appears only in browsers that support it, such as on phones), download an offline brief, or download an approximate GPX of the drawn path. A **Copy coordinates** button next to the Start's driving directions copies the trailhead's `lat, lon` as plain text for any maps app or GPS (approximate sample data). A **Similar rides** list in the drawer suggests up to three other routes (same region first, then same type, then closest distance); picking one opens it, loosening filters if needed. Prev/Next buttons in the drawer step through the routes matching your filters, in list order. Once you set **My tires** in a route drawer, a **Fits my tires** toggle in the list limits routes to ones that suit that tire width (session-only, like Saved and Not ridden). A **Copy saved list** button next to Saved copies your saved routes as a plain-text shortlist (name, distance, climbing, gravel %, and a link to each, in your units and list order). Saved and Ridden marks live in your browser, so use **Back up → Export** in the route list to download them as `gravel-atlas-routes.json` and **Import** to merge a backup into another browser or phone. Once you've marked a route as ridden, a **Badges earned: N of M** line in the route list expands to show the badges you've collected, plus a plain-text `Ridden: 3 routes · 126 mi · 11,400 ft climbed` total of your Ridden routes (in your units, regardless of filters).

Copied and downloaded ride briefs include the route's surface description; the downloaded brief also includes a pack list.

The URL tracks the selected route and any filters you've changed, for example `?route=iron-horse&month=10&origin=sea`. A non-default "Max fun type" is stored as `fun` (for example `fun=3`). The **Has water on route** toggle hides routes with no water and is stored as `water=1` only when on. The **No pass needed** toggle hides routes that list a pass and is stored as `nopass=1` only when on. The search box matches a route's name, start, region, area or reward stop (for example "Siuslaw" or "taproom") and ignores apostrophe differences (for example, `marys peak` also matches `Mary's Peak Backside`). The **Region** filter shows how many routes each region has, for example `Cascades (6)` (counts cover all routes and ignore other filters; "Any" shows the total). A non-default "Region" is stored as `region` (for example `region=Cascades`; unknown values are ignored). A search term is stored as `q` (for example `q=methow`) when the search box isn't empty. A non-default sort order is included too (`sort=miles`, `sort=miles-desc` for longest first, `sort=gain-desc` for most climbing, `sort=steep` for steepest per mile (gain ÷ miles), `sort=season` for routes in season now that close soonest first, then those that open soonest, `sort=name` for A–Z by route name). If no route is in season in the current month (for example in winter) and the link or your saved filters don't set a month, Atlas starts on **Any month** and says so in a short message; `?month=1` and other explicit months still apply. Active filters show as removable chips above the route list; click a chip's × to clear just that filter. Paste it in the club chat, and opening it brings back the same route and filters. If the linked route doesn't match the filters (say, it's out of season), Atlas loosens them so the route still shows. Link previews use [`variants/atlas/og-image.png`](variants/atlas/og-image.png).

> **Sample data.** The routes are realistic PNW gravel rides, but the geometry, mileage, climbing, drive times, and seasons are approximate. Don't navigate by them. Check closures, fire restrictions, and pass requirements with the land manager before you ride.

## Run locally

From the repo root:

```sh
python3 -m http.server 4173
```

Then open http://localhost:4173/variants/atlas/.

You can also open `variants/atlas/index.html` directly (`file://`). Leaflet and the IBM Plex fonts are self-hosted in [`vendor/`](vendor/), so only the OpenTopoMap tiles need an internet connection; without one, the route list still works.

### Offline

When served over http(s), a service worker ([`variants/atlas/sw.js`](variants/atlas/sw.js)) saves the page, route data, and the scripts, styles, and fonts it loaded, so a page you opened at home reopens at the trailhead with no signal. It also keeps up to 400 map tiles you've already viewed for 7 days, matching OpenTopoMap's cache headers. Nothing is prefetched. If the map library can't load, [`offline.js`](variants/atlas/offline.js) draws the route outlines as a simple SVG that still highlights the selected route, and a banner on the map says you're offline. There's no service worker on `file://`. A web app manifest ([`manifest.webmanifest`](variants/atlas/manifest.webmanifest)) lets you install Atlas to your home screen (for example Share → Add to Home Screen on iOS, or Install app in Chrome) and launch it full screen with its own icon.

## Check the route data

After editing `data/routes.js`, run the checker (plain Node, no install):

```sh
node scripts/check-routes.js
```

It reports **errors** (exit 1) for missing or malformed fields, an unknown `type`, months that aren't sorted 1–12, and a path that doesn't match its `type`. A `loop` must end where it starts, and an `out-and-back` or `point-to-point` must not. It reports **warnings** when the drawn line's length or the profile's total climbing is far off the stated `miles` or `gain`. The sample paths are rough sketches, so expect warnings. Add `--strict` to fail on warnings too.

Each route's `type` is `loop`, `out-and-back`, or `point-to-point`. Draw out-and-back paths one way only; `miles` is the round trip.

## Keyboard shortcuts

On phones and in browsers, Back closes the open route drawer (and Forward reopens it) instead of leaving Atlas.

Press `/` anywhere (outside a text field) to jump to the route search box; In the search box, `Esc` clears the text; otherwise it closes the details drawer or the route list.

Press `X` (outside a text field) to pick a random route, the same as **Surprise me**.

Press `?` (outside a text field) to open a list of these shortcuts; `Esc`, `?` or the Close button dismisses it. The "Keyboard shortcuts" button in the header does the same.

Press `j` / `k` (outside a text field) to select the next / previous route in the list, like the drawer's Next / Prev buttons. With nothing selected, `j` selects the first matching route.

## Tests

The site has no dependencies. Playwright is a dev-only dependency for browser smoke tests:

```sh
npm install
npx playwright install chromium
npm test
```

`npm test` serves the repo with `python3 -m http.server 4190` and loads `variants/atlas/index.html?demo` in Chromium at 1440×800 (light) and 390×844 (dark, mobile). It fails on page or console errors (map-tile and network failures are ignored), an empty route list, a details drawer that's covered by something else, or Esc not closing the drawer. It also loads the page so the service worker installs, goes offline, reloads, and checks the route list still renders. The date is pinned to mid-July so the month filter always matches routes.

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs the route data check and the smoke tests on every pull request and on pushes to `main`.

## Deploys and PR previews

[`.github/workflows/pages.yml`](.github/workflows/pages.yml) deploys to GitHub Pages on every push to `main`, and whenever a pull request from this repo is opened, updated, reopened, or closed. `main` is served at https://daviddossett.github.io/gravel-route-planner/, and each open pull request at `https://daviddossett.github.io/gravel-route-planner/pr-<number>/variants/atlas/`. The workflow posts that link as a comment on the pull request and keeps it current.

Every deploy rebuilds the whole site with [`scripts/build-pages.sh`](scripts/build-pages.sh), so a closed pull request's preview disappears on the next deploy. Pull requests from forks don't get previews. The workflow runs from `main`, so changes to it or to the scripts take effect only after they merge.

## Layout

```
data/routes.js               sample route data (window.PNW_ROUTES)
scripts/check-routes.js      route data checker
scripts/build-pages.sh       assembles the Pages site and PR previews
scripts/comment-previews.sh  posts preview links on pull requests
tests/                       Playwright smoke tests (dev only)
variants/atlas/              map-first planner (Leaflet + OpenTopoMap)
vendor/                      self-hosted Leaflet 1.9.4 and IBM Plex fonts, with licenses
```

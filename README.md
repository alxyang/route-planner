# Route planner

Follow a shared Google Maps list, or paste shops, say when you're there, and get the quickest order to visit them, reaching each one before it closes. One small Node server with no dependencies, for one person, behind a password. Trips are saved on the server, so every device shows the same ones. On an iPhone, open it in Safari and use **Share → Add to Home Screen**.

## Deploy on Railway

1. **New service → GitHub repo → `route-planner`.** It builds from the `Dockerfile`.
2. **Attach a volume** to the service, mount path `/data`. The app refuses to start on Railway without one, since each deploy would erase the plan.
3. **Variables:** set `APP_PASSWORD` (8 characters or more).
4. **Settings → Networking → Generate Domain**, then open it and sign in.

### Opening hours from Google (optional)

In [Google Cloud](https://console.cloud.google.com/google/maps-apis), create a project with billing on, enable **Places API (New)** and **Maps JavaScript API**, and make two keys:

| Variable | Key restrictions |
|---|---|
| `GOOGLE_PLACES_KEY` | API: Places API (New). Stays on the server. |
| `GOOGLE_MAPS_BROWSER_KEY` | API: Maps JavaScript API. Websites: your app's address, such as `https://route-planner-production.up.railway.app/*`. The browser can see this one, so the website restriction matters. |

Both are needed: Google only allows its place data on its own map. Without them the app uses OpenStreetMap and the hours you type.

**Cost.** Finding a shop's ID is free. Fetching its hours is a "Place Details Enterprise" call: 1,000 free a month, then $20 per 1,000 (December 2026). The app stops at `GOOGLE_MONTHLY_LOOKUPS` (default 900) and shows your own hours until the next month. Set a quota in Google Cloud too if anything else uses the project.

**What is stored.** Google's terms allow keeping place IDs but not hours, so only IDs are saved. Hours and positions are fetched for the day you open and held in memory for up to 24 hours; a restart or a sleeping service means fetching them again.

### Other variables

`DATA_DIR` (default: the Railway volume, else `./data`), `SESSION_SECRET` (default: made once and kept in the data folder), `COOKIE_SECURE`, `PORT`.

## Run and test

```
APP_PASSWORD=something-long npm start       # http://localhost:3000
npm test                                    # route maths, parser, server
node test/ui.test.mjs phone 390 844 dark    # browser checks, needs Playwright
```

## Layout

- `server.mjs`: sign-in, shared lists, the saved trips, one file each (the first is `plan.json`, the rest `trip-<id>.json`; a deleted one is renamed, not erased; each save names the version it replaces; a stale one is refused and the page asks which to keep), Google lookups.
- `public/solver.js`: travel times, the schedule, the route search and the list parser.
- `public/style.css`: the layout, and the Minimal theme: black, white and one yellow, used only for the next shop. On a phone the list slides over a fixed map and the next shop stays at the bottom; a computer gets the same list beside the map.
- `public/look.js` and `public/themes.css`: the themes (Minimal, Metro, Label, Signs, Zine), picked in the menu and kept on each device. A theme only restyles: same layout and controls, light and dark (Signs is always dark). `look.js` holds what CSS can't reach: map colours, fonts, local names for area signs, the icon. Each theme has its own `icon-<theme>.png` and `manifest-<theme>.webmanifest`; the home screen app opens in the theme it was added with. `signs.woff2` is Noto Sans TC Black (SIL Open Font License) cut down to the characters in those local names: when you add one, fetch it again from Google Fonts with `text=`.
- `public/app.js`: the page. `/#<trip id>` opens a trip. A shop's `own` values are yours and are saved; Google's are laid over them and never saved.

## Following a Google Maps list

Paste the link of a shared list into an empty trip (or into **Menu → Google Maps list** on any trip). The app reads it when you open the trip, come back to it, and every 10 minutes while it's open. When places were added or removed it says so and asks which to apply; nothing moves until you agree, and places you turn down are kept under **Not going**, to put back later. Notes from the list carry over by themselves.

Google has no official way to read a shared list, so this uses the address Google's own share page loads, which could change without warning. If it does, the app says it can't read the list and leaves the routes alone. A list has to be shared by link.

**Dates** holds your first day, the number of days and your free hours for each, with days off. Planning shares the shops out over those days by neighbourhood, keeps them off days they're closed (a shop that turns out to be closed on its day moves to one it's open, the soonest if starred), and says when they don't all fit. Only this shares everything out again; any other change moves just the shop you touched. **Re-plan all days** does it again after you've starred, struck out or added shops; ones you've ticked stay put.

**Star** a shop to have it planned earlier where that's nearly free. The bar then says what going early regardless would cost, such as "adds 24 min, the time of about 1 shop", with **Go early anyway**. When a day runs over, or you fall behind on the day itself, the app names the fewest unstarred shops to skip; each moves to a later day if it fits there, or waits at the bottom of the day to put back. **Day** (inside a shop) puts it on another day and keeps it there through later planning, until you tap **Let the app choose** or it turns out to be closed. **Not going** (inside a shop) strikes it out; it stays at the bottom of the day, to put back.

## Pasted lists it reads

```
**Day 1**
10 [Shop](https://www.google.com/maps/search/?api=1&query=Shop+1+High+St) · [Another](https://…) closes 7
Third Shop, 12 High St opens 11 optional
```

## Outside services

Without Google, map tiles and address lookup come from [OpenStreetMap](https://www.openstreetmap.org/copyright). Road times come from the [OSRM](https://project-osrm.org/) demo server, which is asked only about positions you entered or found on OpenStreetMap. Other legs use straight-line distance. Metro and bus hops are a rule of thumb: 12 minutes, plus distance at about 27 km/h. Travel times are estimates, not live traffic or timetables.

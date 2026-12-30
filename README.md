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

**Cost.** Finding a shop's ID is free. Fetching its hours is a "Place Details Enterprise" call: 1,000 free a month, then $20 per 1,000 (December 2026). The app stops at `GOOGLE_MONTHLY_LOOKUPS` (default 1200, so at most about $4 a month) until the next month; your route then stays as it is, with a note that its hours aren't confirmed. Set a quota in Google Cloud too if anything else uses the project.

**Instagram and website.** The website comes with the hours, in the same lookup, at no extra cost. Google doesn't have a shop's Instagram, so the server opens the shop's own website and looks for a link to one; many shops have no website, or don't link to it there. Type your own under **Edit** to add or replace either, or `none` to hide it. `links.mjs` does the looking: it only goes to public internet addresses, reads at most 2 MB, and keeps the account name for 30 days in `instagram.json`.

**What is stored.** Google's terms allow keeping place IDs but not hours or websites, so only IDs are saved. Hours and positions are held in the server's memory for up to 24 hours; a restart, an update or a sleeping service means fetching them again.

**When it looks things up.** Each shop is one lookup, unless the server still remembers it. Opening the app looks up the day on screen, and another day when you open it. **Re-plan all days**, changing your dates and sharing the whole trip look up every day; a star looks up the earlier days it could move to. A shop new on your list is matched to Google when it comes in, or when you next open its day. **Refresh hours** asks again for the day on screen, unless that was done in the last ten minutes. A day with shops whose hours aren't known keeps its order: nothing is planned around made-up hours unless you choose **Re-plan anyway**.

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
- `public/drag.js`: dragging a shop up or down the list.
- `links.mjs`: finds a shop's Instagram on its own website. `public/links.js` draws the line of links under a shop.
- `share.mjs`: share links, the only thing that answers without the password. `public/share.js` is the Share dialog, `public/shared.html` and `shared.js` the page a visitor gets, `map.js` the map both pages use, `share.css` the look of both.
- `public/solver.js`: travel times, the schedule, the route search and the list parser.
- `public/style.css`: the layout, and the Minimal theme: black, white and one yellow, used only for the next shop. On a phone the list slides over a fixed map and the next shop stays at the bottom; a computer gets the same list beside the map.
- `public/look.js` and `public/themes.css`: the themes (Minimal, Metro, Label, Signs, Zine), picked in the menu and kept on each device. A theme only restyles: same layout and controls, light and dark (Signs is always dark). `look.js` holds what CSS can't reach: map colours, fonts, local names for area signs, the icon. Each theme has its own `icon-<theme>.png` and `manifest-<theme>.webmanifest`; the home screen app opens in the theme it was added with. `signs.woff2` is Noto Sans TC Black (SIL Open Font License) cut down to the characters in those local names: when you add one, fetch it again from Google Fonts with `text=`.
- `public/app.js`: the page. `/#<trip id>` opens a trip. A shop's `own` values are yours and are saved; Google's are laid over them and never saved.

## Following a Google Maps list

Paste the link of a shared list into an empty trip (or into **Menu → Google Maps list** on any trip). The app reads it when you open the trip, come back to it, and every 10 minutes while it's open. When places were added or removed it says so and asks which to apply; nothing moves until you agree, and places you turn down are kept under **Not going**, to put back later. Notes from the list carry over by themselves.

Google has no official way to read a shared list, so this uses the address Google's own share page loads, which could change without warning. If it does, the app says it can't read the list and leaves the routes alone. A list has to be shared by link.

**Dates** holds your first day, the number of days and your free hours for each, with days off. Planning shares the shops out over those days by neighbourhood, keeps them off days they're closed (a shop that turns out to be closed on its day moves to one it's open, the soonest if starred), and says when they don't all fit. Only this shares everything out again; any other change moves just the shop you touched. **Re-plan all days** does it again after you've starred, struck out or added shops; ones you've ticked stay put.

**Your own order.** Hold a shop and drag it up or down its day (with a mouse, just drag), or tap **Reorder** for grips that move at once. While reordering, tap shops (or **Pick all** by an area's name) to move several together, up or down the day or to another day with the buttons in the bar. Any that are closed on that day stay where they are. A shop you've ticked can move too, to any day, past ones included, and stays ticked: handy when you went on another day than planned. The bar says what the change costs. That day then keeps your order, while the other days are still planned for you; **Find the best order again** hands it back.

**Been here** ticks a shop off where it stands: it keeps its place and number, and the rest is planned from the last one you ticked. **Undo** is in the bar at the bottom after any change, and remembers the last ten even if the phone reloads the page.

A route only leaves a neighbourhood and comes back later when that saves about 45 minutes or a shop would otherwise close. Shops a short walk apart, or close together with the same area name, count as one neighbourhood.

**Star** a shop to have it planned earlier where that's nearly free. The bar then says what going early regardless would cost, such as "adds 24 min, the time of about 1 shop", with **Go early anyway**. When a day runs over, or you fall behind on the day itself, the app names the fewest unstarred shops to skip; each moves to a later day if it fits there, or waits at the bottom of the day to put back. **Day** (inside a shop) puts it on another day and keeps it there through later planning, until you tap **Let the app choose** or it turns out to be closed. **Not going** (inside a shop) strikes it out; it stays at the bottom of the day, to put back.

## Sharing

**Share**, next to Menu, makes a private link to the day on screen or the whole trip. It opens without the password and shows the shops, times, map and Google Maps directions, and which shops are ticked. It can't change anything, and it follows your changes: an open page asks again every 15 seconds. **Turn off** ends a link for good; sharing again makes a new one. **Copy as text** gives the same day or trip as plain words for a chat. Your notes stay out of both unless you switch on **Show my notes**, which is kept for each link. The page opens in the theme you had on when you copied the link.

- **What a link gives away.** Only what the page shows. Left-out and skipped shops, stars, the Google list and your other trips are never sent. A link to a dated day follows that date, not the shops that were on it. Links are 192-bit random, kept in `shares.json`, marked `noindex`, and an unknown one gets the same "not found" as one that was turned off. Deleting a trip turns its links off.
- **Where the times come from.** Your own page works them out, as it needs Google's hours and road times, and sends the server only the results: which shop, from when to when, and how long the way there is. So a visitor sees the times you see. Times only count for the plan they were worked out for. When a day has changed since and your page hasn't sent new ones (you haven't opened that day, or closed the app right after), the server works that day out itself from your saved order, with the hours and positions it looks up for visitors anyway. Those times use straight-line distance, so they can shift a little when you open the day. After a change made without a signal, the link catches up once your page is online again.
- **Opening hours and links.** Each shop shows its hours for that day, the whole week when tapped, and its Instagram and website. Visitors use the same day-long memory as you do, so this mostly costs nothing. When it does need a lookup it counts towards `GOOGLE_MONTHLY_LOOKUPS`, but links can use at most a third of those a month and never the last ninth. After that a visitor sees the hours you typed, or none.
- **Where the pins come from.** Saved positions are used as they are. A shop only Google can place needs its position looked up: a "Place Details Essentials" call, with its own 10,000 free a month (December 2026). Visitors share each answer for a day, and the server stops at 2,000 a month; after that the shop is missing from the map, but its directions still work.
- **The map itself** is loaded with `GOOGLE_MAPS_BROWSER_KEY`, so anyone with a link can see that key and each visit counts as a map load (10,000 free a month). Keep its website restriction, and set a daily quota for map loads in Google Cloud if you share widely. Google's map script can see the address of the page it's on, link included.

## Pasted lists it reads

```
**Day 1**
10 [Shop](https://www.google.com/maps/search/?api=1&query=Shop+1+High+St) · [Another](https://…) closes 7
Third Shop, 12 High St opens 11 optional
```

## Outside services

Without Google, map tiles and address lookup come from [OpenStreetMap](https://www.openstreetmap.org/copyright). Road times come from the [OSRM](https://project-osrm.org/) demo server, which is asked only about positions you entered or found on OpenStreetMap. Other legs use straight-line distance. Metro and bus hops are a rule of thumb: 12 minutes, plus distance at about 27 km/h. Travel times are estimates, not live traffic or timetables.

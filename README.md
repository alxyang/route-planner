# Route planner

Paste a list of shops and get the quickest order to visit them, reaching each one before it closes. A static page: no build step, no server, no keys.

**https://alxyang.github.io/route-planner/**

- `index.html`, `style.css`, `app.js`: the page. Your plan is kept in your browser (localStorage).
- `solver.js`: travel times, the schedule, the route search (simulated annealing) and the list parser.
- `seed.json`: the starter list and its road times. Hours marked "assumed" are guesses.

## Lists it reads

```
**Day 1**
10 [Shop](https://www.google.com/maps/search/?api=1&query=Shop+1+High+St) · [Another](https://…) closes 7
Third Shop, 12 High St opens 11 optional
```

## Run and test

```
python3 -m http.server             # then open http://localhost:8000
node test/solver.test.js
node test/ui.test.js phone 390 844 dark   # needs Playwright; LIVE=1 also tries the map services
```

## Publishing

Settings → Pages → Deploy from a branch → `main`, `/ (root)`. Every push to `main` then updates the site.

## Outside services

Map tiles and address lookup come from [OpenStreetMap](https://www.openstreetmap.org/copyright), road times from the [OSRM](https://project-osrm.org/) demo server. Both are free, shared services for light use. Address lookups are kept to one a second. Travel times are estimates, not live traffic.

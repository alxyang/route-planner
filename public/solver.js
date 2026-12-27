// Route maths, free of any page code. Times are minutes after midnight.
(function (root) {
  const rad = Math.PI / 180;
  function metres(a, b) {
    const x = Math.sin((b.lat - a.lat) * rad / 2) ** 2 +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
    return 12742000 * Math.asin(Math.sqrt(x));
  }
  // A table of road times in seconds, looked up by position, so a moved pin never uses an old time.
  const spot = p => p.lat.toFixed(5) + ',' + p.lng.toFixed(5);
  const table = (points, dur) => ({ at: new Map(points.map((p, i) => [spot(p), i])), dur });
  function roadSecs(a, b, roads) {
    for (const t of roads || []) { const i = t.at.get(spot(a)), j = t.at.get(spot(b)); if (i != null && j != null && t.dur[i][j] != null) return t.dur[i][j]; }
    return null;
  }
  // Road times are only asked for by the shop's own pin, never by Google's position, so look them up by it when the two agree.
  const road = p => p.own && p.own.lat != null && metres(p, p.own) < 300 ? p.own : p;
  // One leg. Without a road time for the pair it uses straight-line distance x 1.35.
  function leg(a, b, set, roads) {
    const line = metres(a, b);
    const walk = line * 1.3 / 75;
    if (set.mode === 'transit') { // no timetable: 12 min to reach a station, wait and come out, then about 27 km/h
      const ride = line < 25 ? 99 : 12 + line * 1.3 / 450;
      return walk <= set.maxWalk || walk <= ride ? { mode: 'walk', min: walk } : { mode: 'ride', min: ride };
    }
    const secs = roadSecs(road(a), road(b), roads) ?? line * 1.35 / 8.3;
    const ride = line < 25 ? 99 : secs / 60 * set.traffic + set.pickup;
    return walk <= set.maxWalk || walk <= ride ? { mode: 'walk', min: walk } : { mode: 'ride', min: ride };
  }
  // Walks an order through the clock. from = {stop, at} when part of the day is already done.
  function schedule(order, start, set, roads, from) {
    let t = from ? from.at : start, prev = from ? from.stop : null, travel = 0, wait = 0, late = 0;
    const rows = order.map(s => {
      const l = prev ? leg(prev, s, set, roads) : null;
      if (l) { t += l.min; travel += l.min; }
      const arrive = t, begin = Math.max(t, s.open), leave = begin + s.dwell;
      wait += begin - arrive;
      const over = Math.max(0, leave - s.close);
      if (over > 0) late++;
      t = leave; prev = s;
      return { stop: s, leg: l, arrive, begin, leave, over };
    });
    return { rows, travel, wait, late, finish: t };
  }
  function rng(seed) { return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  // Which shops make one neighbourhood: a chain of short walks, or the same area name not too far apart. Gives each shop a number.
  function hoods(stops) {
    const of = stops.map((_, i) => i), top = i => { while (of[i] !== i) i = of[i]; return i; };
    stops.forEach((a, i) => { for (let j = 0; j < i; j++) { const b = stops[j], m = metres(a, b); if (m < 350 || m < 800 && a.area && a.area === b.area) of[top(i)] = top(j); } });
    return stops.map((_, i) => top(i));
  }

  // days: [{start, end, stops, first (id|null), from, fixed}]. Returns the best order for each day.
  // A stop's `on` gives its [open, close] on each day, null when shut. opt.cross lets stops change day (never in or out of a
  // `fixed` one); opt.balance also shares them out by how long each day is, instead of filling as few days as possible.
  // A `star` stop goes earlier when that's nearly free: an hour's wait is worth 3 minutes of travel, a day 10. With `rush` it goes early
  // even when that means crossing town (a minute per minute, two hours per day). Missing either costs triple.
  // Leaving a neighbourhood and coming back later counts as BACK minutes lost, so it only happens when it saves more than that or a shop would close. Coming back from a `rush` stop is free: you asked for that trip.
  // Simulated annealing over moves, reversals and swaps; closing times cost far more than travel.
  const BACK = 45;
  function solve(days, set, roads, opt = {}) {
    const all = []; days.forEach(d => d.stops.forEach(s => all.push(s)));
    days.forEach(d => { if (d.from) all.push(d.from.stop); });
    const n = all.length, at = new Map(); all.forEach((s, i) => { if (!at.has(s)) at.set(s, i); });
    const D = all.map(a => Float64Array.from(all, b => a === b ? 0 : leg(a, b, set, roads).min));
    const hrs = days.map((_, k) => all.map(s => s.on ? s.on[k] || [0, -1] : [s.open, s.close])), open = hrs.map(h => h.map(x => x[0])), close = hrs.map(h => h.map(x => x[1])), dwell = all.map(s => s.dwell), star = all.map(s => !!(s.star || s.rush)), rush = all.map(s => !!s.rush), pm = all.map(s => s.rush ? 1 : s.star ? 0.05 : 0), pd = all.map(s => s.rush ? 120 : s.star ? 10 : 0);
    const hood = hoods(all), seen = new Int32Array(all.length); let look = 0;
    const pin = days.map(d => { const f = !d.from && d.first != null ? d.stops.find(s => s.id === d.first) : null; return f ? at.get(f) : -1; });
    const cost = (r, k) => {
      const d = days[k]; let t = d.from ? d.from.at : d.start, p = d.from ? at.get(d.from.stop) : -1, tr = 0, pen = 0, t0 = d.from ? t : -1, busy = 0; const op = open[k], cl = close[k]; look++; let h = p >= 0 ? hood[p] : -1, sent = p >= 0 && rush[p]; if (h >= 0) seen[h] = look;
      for (let i = 0; i < r.length; i++) {
        const s = r[i]; if (hood[s] !== h) { h = hood[s]; if (seen[h] === look && !sent) pen += BACK; seen[h] = look; sent = false; } if (rush[s]) sent = true;
        if (p >= 0) { t += D[p][s]; tr += D[p][s]; }
        if (t < op[s]) t = op[s];
        if (t0 < 0) t0 = t;
        if (star[s]) pen += pm[s] * (t - d.start) + pd[s] * k;
        t += dwell[s]; busy += dwell[s];
        if (t > cl[s]) pen += (600 + 10 * (t - cl[s])) * (star[s] ? 3 : 1);
        p = s;
      }
      if (t > d.end) pen += (opt.balance ? 10 : 3) * (t - d.end);
      if (opt.balance) return r.length ? t - t0 + 0.5 * tr + pen + (busy + tr) ** 2 / Math.max(60, d.end - (d.from ? d.from.at : d.start)) : 0;
      return r.length ? t + 0.5 * tr + pen : 0;
    };
    const greedy = k => {
      const left = days[k].stops.map(s => at.get(s)), r = []; let p = days[k].from ? at.get(days[k].from.stop) : -1;
      if (pin[k] >= 0) { r.push(pin[k]); left.splice(left.indexOf(pin[k]), 1); p = pin[k]; }
      while (left.length) {
        let b = 0; for (let i = 1; i < left.length; i++) if (p >= 0 ? D[p][left[i]] < D[p][left[b]] : close[k][left[i]] < close[k][left[b]]) b = i;
        p = left.splice(b, 1)[0]; r.push(p);
      }
      return r;
    };
    const given = k => { const r = days[k].stops.map(s => at.get(s)); if (pin[k] >= 0) { r.splice(r.indexOf(pin[k]), 1); r.unshift(pin[k]); } return r; };
    let best = null, bestC = Infinity;
    const cross = opt.cross && days.length > 1, iters = opt.iters || 45000 * (cross ? 2 : 1);
    [greedy, given, greedy].forEach((init, run) => {
      const R = rng(run + 7);
      const cur = days.map((_, k) => init(k)), c = cur.map(cost); let sum = c.reduce((a, b) => a + b, 0);
      const keep = () => { if (sum < bestC - 1e-9) { bestC = sum; best = cur.map(r => r.slice()); } };
      keep();
      for (let i = 0; i < iters; i++) {
        const T = 25 * Math.pow(0.004, i / iters), k = R() * days.length | 0, r = cur[k], lo = pin[k] >= 0 ? 1 : 0;
        if (cross && R() < 0.3) {
          const j = R() * days.length | 0; if (j === k || r.length <= lo || days[j].fixed || days[k].fixed) continue;
          const q = cur[j], a = lo + (R() * (r.length - lo) | 0), lj = pin[j] >= 0 ? 1 : 0, b = lj + (R() * (q.length - lj + 1) | 0);
          const nr = r.slice(), nq = q.slice(); nq.splice(b, 0, nr.splice(a, 1)[0]);
          const ck = cost(nr, k), cj = cost(nq, j), dl = ck + cj - c[k] - c[j];
          if (dl <= 0 || R() < Math.exp(-dl / T)) { cur[k] = nr; cur[j] = nq; c[k] = ck; c[j] = cj; sum += dl; keep(); }
          continue;
        }
        const m = r.length - lo; if (m < 2) continue;
        let a = lo + (R() * m | 0), b = lo + (R() * m | 0); if (a === b) continue;
        const x = r.slice(), w = R();
        if (w < 0.45) { const len = Math.min(1 + (R() * 3 | 0), r.length - a), seg = x.splice(a, len); x.splice(Math.min(b, x.length), 0, ...seg); }
        else if (w < 0.85) { if (a > b) [a, b] = [b, a]; while (a < b) { const z = x[a]; x[a++] = x[b]; x[b--] = z; } }
        else { const z = x[a]; x[a] = x[b]; x[b] = z; }
        const nc = cost(x, k), dl = nc - c[k];
        if (dl <= 0 || R() < Math.exp(-dl / T)) { cur[k] = x; c[k] = nc; sum += dl; keep(); }
      }
    });
    return { orders: best.map(r => r.map(i => all[i])), cost: bestC, costOf: orders => orders.reduce((a, o, k) => a + cost(o.map(s => at.get(s)), k), 0) };
  }

  const clock = (h, m, ap) => { h = +h; m = +(m || 0); if (ap) { ap = ap.toLowerCase(); if (ap[0] === 'p' && h < 12) h += 12; if (ap[0] === 'a' && h === 12) h = 0; } return h > 24 || m > 59 ? null : h * 60 + m; };
  // Coordinates out of a Google Maps address or a typed "lat, lng".
  function coords(s) {
    const m = /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(s) || /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(s) ||
      /(?:query|q|destination|ll)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i.exec(s) || /^\s*(-?\d+\.\d+)[,\s]+(-?\d+\.\d+)\s*$/.exec(s);
    if (!m) return null; const lat = +m[1], lng = +m[2];
    return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
  }
  // Reads a pasted plan: day headings, [name](maps link) lists, bare links, or one "Name, address" per line.
  function parse(text) {
    const days = []; let day = null;
    const need = () => day || (days.push(day = { name: 'Day ' + (days.length + 1), start: null, firstHint: '', stops: [] }), day);
    const extras = (s, tail) => {
      const g = (re) => { const m = re.exec(tail); if (!m) return null; return clock(m[1], m[2], m[3]); };
      const c = g(/clos(?:es|ing|e)\s*(?:at)?\s*(\d{1,2})(?:[:.](\d{2}))?\s*([ap]m)?/i), o = g(/opens?\s*(?:at)?\s*(\d{1,2})(?:[:.](\d{2}))?\s*([ap]m)?/i);
      if (c != null) s.close = c < 600 ? c + 720 : c; // "closes7" is 7 pm
      if (o != null) s.open = o;
    };
    for (const raw of text.split(/\r?\n/)) {
      let line = raw.trim(); if (!line) continue;
      const bare = line.replace(/[*#_]/g, '').trim(), h = /^day\s*(\d+)\b[\s:.-]*(.*)$/i.exec(bare);
      if (h && !/\]\(/.test(line)) { days.push(day = { name: 'Day ' + h[1], start: null, firstHint: h[2].replace(/\bstart\b/i, '').trim(), stops: [] }); continue; }
      const d = need(), tm = /^(\d{1,2})(?::(\d{2}))?\s*([ap]m)?\s+(?=\D)/i.exec(line);
      const links = [...line.matchAll(/(optional\s+)?\[([^\]]+)\]\((\S+?)\)((?:(?!optional\s+\[)[^[])*)/gi)];
      if (links.length) {
        if (tm && d.start == null) d.start = clock(tm[1], tm[2], tm[3]);
        for (const m of links) {
          let q = ''; try { q = new URL(m[3]).searchParams.get('query') || ''; } catch (e) { }
          const s = { name: m[2].trim(), q: q || m[2].trim(), opt: !!m[1], ...coords(m[3]) };
          extras(s, m[4].replace(/optional\s*$/i, '')); d.stops.push(s);
        }
        continue;
      }
      line = line.replace(/^([-*•]|\d+[.)])\s+/, '');
      const url = /https?:\/\/\S+/.exec(line); let name = line.replace(/https?:\/\/\S+/, '').trim(), q = '';
      if (url) { try { const u = new URL(url[0]); q = u.searchParams.get('query') || u.searchParams.get('q') || ''; const p = /\/place\/([^/]+)/.exec(u.pathname); if (p) q = decodeURIComponent(p[1].replace(/\+/g, ' ')); } catch (e) { } }
      const opt = /\boptional\b/i.test(name), tail = name;
      name = name.replace(/\boptional\b/i, '').replace(/\b(opens?|clos(es|ing|e))\s*(at)?\s*\d{1,2}([:.]\d{2})?\s*([ap]m)?/gi, '').replace(/[\s,;·-]+$/, '').trim();
      if (!name && !q) { if (!url) continue; name = 'Pinned place'; }
      const s = { name: (name || q).split(/,|\s[-–|]\s/)[0].trim(), q: q || name, opt, ...(url ? coords(url[0]) : null) };
      extras(s, tail); d.stops.push(s);
    }
    return days.filter(d => d.stops.length);
  }
  root.Route = { table, roadSecs, metres, leg, schedule, solve, hoods, parse, coords };
})(typeof window === 'undefined' ? globalThis : window);

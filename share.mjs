// Share links: the only part of the server that answers without the password. Nothing here can be written from a shared page.
// A link shows one trip, or one of its days, put together from the saved plan and the times the owner's page last worked out. Each day's
// times are kept with a mark of the plan they were for. Once that day of the plan has changed they no longer count, and until the owner's
// page sends new ones the day is worked out here, so a link never lags behind the plan.
import { randomBytes, createHash } from 'node:crypto';
import './public/solver.js';

const ISO = /^\d{4}-\d\d-\d\d$/, NONE = { links: {}, times: {} };
const num = (v, max = 1e5) => Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v * 10) / 10 : null;
const hash = t => createHash('sha256').update(t).digest('hex');

// ---- one day of a saved plan
const dropped = (s, D) => s.drop === '*' || !!s.drop && s.drop === (D.date || D.name), pace = set => ({ traffic: 1.8, maxWalk: 12, pickup: 4, mode: 'driving', ...set });
function listed(plan, d) { // the shops on it, in order
  const order = plan.order?.[d] || [], at = new Map(order.map((id, i) => [id, i])), place = s => at.get(s.id) ?? order.length;
  return plan.stops.filter(s => s.day === d && !s.out && !dropped(s, plan.days[d]) && (s.done || !s.skip)).sort((a, b) => place(a) - place(b));
}
const markOf = (plan, d) => { const D = plan.days[d], { traffic, maxWalk, pickup, mode } = pace(plan.set); // everything the day's times depend on
  return hash(JSON.stringify([D.date, D.start, D.at, D.go, traffic, maxWalk, pickup, mode, listed(plan, d).map(s => [s.id, s.gid, s.dwell, s.done, s.doneAt, s.lat, s.lng, s.pin, s.open, s.close, s.src])])).slice(0, 16); };
function openOn(s, g, date) { // [open, close] as the app plans with them, or null when it can't be visited
  const own = [s.open ?? 0, s.close ?? 1440]; if (!g || s.src === 'you') return own; if (/^CLOSED/.test(g.status)) return null;
  if (date && date in g.dates) return g.dates[date]; if (!g.week) return own; if (date) return g.week[new Date(date + 'T12:00Z').getUTCDay()];
  const w = g.week.filter(Boolean), o = Math.max(...w.map(x => x[0])), c = Math.min(...w.map(x => x[1])); return c > o ? [o, c] : w[0] || own;
}
function workOut(plan, d, at) { // the same sums as evalDay in app.js, with straight lines for road times
  const D = plan.days[d], set = pace(plan.set), start = D.go && D.go.on === D.date ? Math.max(D.start ?? 600, D.go.at) : D.start ?? 600, { leg, schedule } = globalThis.Route, l = []; let last = null;
  for (const s of listed(plan, d)) {
    const f = at.get(s), span = openOn(s, f?.g, D.date), here = f?.lat != null && f?.lng != null; if (!span && !s.done || !here && !s.gid) continue;
    if (here) last = { lat: f.lat, lng: f.lng }; l.push({ s, here, ...last, done: !!s.done, doneAt: s.doneAt || 0, dwell: s.dwell ?? 12, open: span?.[0] ?? 0, close: span?.[1] ?? 1440 });
  }
  const first = l.find(x => x.here); l.forEach(x => { if (x.lat == null) Object.assign(x, { lat: first?.lat ?? 0, lng: first?.lng ?? 0 }); }); // one Google hasn't placed yet is still listed, with nothing said about the way there
  const done = l.filter(x => x.done).sort((a, b) => a.doneAt - b.doneAt), a = schedule(done, start, set), from = done.length ? { stop: done[done.length - 1], at: D.at ?? a.finish } : null, of = new Map([...a.rows, ...schedule(l.filter(x => !x.done), start, set, null, from).rows].map(r => [r.stop, r]));
  return l.map((x, i) => { const r = of.get(x), go = !x.here ? null : x.done ? i ? leg(l[i - 1], x, set) : null : r.leg; return [{ begin: num(r.begin), leave: num(r.leave), go: go?.mode || null, min: go ? num(go.min) : null, wait: x.done ? 0 : num(r.begin - r.arrive) }, x.s]; });
}

export function shares({ read, write, trips, fail, facts, webUrl, mapsKey }) {
  const kept = read('shares.json', NONE), save = () => write('shares.json', kept);
  const byHash = new Map(Object.keys(kept.links).map(t => [hash(t), t])); // looked up by hash, so how long an answer takes says nothing about a near miss
  const mine = trip => Object.entries(kept.links).filter(([, l]) => l.trip === trip).map(([token, l]) => ({ token, day: l.day, notes: l.notes, at: l.at }));
  const scope = d => d ? d.date || '#' + d.i : '*';
  // A link to a day with a date follows the date; one without follows its place in the trip
  const dayOf = (plan, d) => d.date ? plan.days.findIndex(D => D.date === d.date) : plan.days[d.i] ? d.i : -1;
  const drop = token => { byHash.delete(hash(token)); const { trip } = kept.links[token]; delete kept.links[token]; if (!mine(trip).length) { delete kept.times[trip]; delete kept.marks[trip]; } };
  kept.marks ||= {}; // not there in a file from before marks: such times count while they cover the same shops in the same order
  function timesFor(trip, plan, d) { // what the owner's page sent for this day as it is now, or null
    const times = kept.times[trip] || [], marks = kept.marks[trip]; if (marks) return times[marks.indexOf(markOf(plan, d))] || null;
    const l = times[d], now = listed(plan, d); return l?.length === now.length && l.every((r, i) => r.id === now[i].id) ? l : null;
  }

  function setTimes(trip, { rev, days, unsure }) { // what the owner's page shows: which shop when, and how to get there. Never Google's hours or positions.
    const t = trips.get(trip); if (!t || t.rev !== rev) throw fail(409, 'old_times');
    if (!Array.isArray(days) || days.length !== t.plan.days.length) throw fail(400, 'bad_times');
    const known = new Set(t.plan.stops.map(s => s.id));
    const clean = days.map(l => { if (!Array.isArray(l) || l.length > 1000) throw fail(400, 'bad_times');
      return l.filter(r => known.has(r?.id)).map(r => { const v = { id: r.id, begin: num(r.begin), leave: num(r.leave), go: r.go === 'walk' || r.go === 'ride' ? r.go : null, min: num(r.min), wait: num(r.wait) }; if (v.begin == null || v.leave == null) throw fail(400, 'bad_times'); return v; }); });
    // a day your page hasn't looked up since it was opened comes with guesses, which aren't used: the times it sent when it knew stay, if they're still for this plan
    if (Array.isArray(unsure)) clean.forEach((_, d) => { if (unsure.includes(d)) clean[d] = timesFor(trip, t.plan, d); });
    const marks = clean.map((l, d) => l && markOf(t.plan, d)), same = JSON.stringify([kept.times[trip], kept.marks[trip]]) === JSON.stringify([clean, marks]); kept.times[trip] = clean; kept.marks[trip] = marks; return !same;
  }

  async function manage(method, sub, trip, body) { // behind the password
    if (method === 'PUT' && sub === '/times') { if (mine(trip).length && setTimes(trip, body)) save(); return { ok: true }; }
    if (method === 'POST' && !sub) {
      const { day, notes } = body, d = day == null ? null : ISO.test(day.date) ? { date: day.date } : Number.isInteger(day.i) && day.i >= 0 ? { i: day.i } : undefined;
      if (d === undefined || !trips.has(trip) || d && dayOf(trips.get(trip).plan, d) < 0) throw fail(400, 'bad_day');
      const old = mine(trip); if (old.length >= 50) throw fail(400, 'too_many_links'); setTimes(trip, body);
      if (!old.some(l => scope(l.day) === scope(d))) { const token = randomBytes(24).toString('base64url'); kept.links[token] = { trip, day: d, notes: notes === true, at: Date.now() }; byHash.set(hash(token), token); }
      save(); return { shares: mine(trip) };
    }
    const l = typeof body.token === 'string' && Object.hasOwn(kept.links, body.token) && kept.links[body.token];
    if (sub || !l || l.trip !== trip) throw fail(404, 'not_found');
    if (method === 'PUT') l.notes = body.notes === true; else if (method === 'DELETE') drop(body.token); else throw fail(404, 'not_found');
    save(); return { shares: mine(trip) };
  }

  const has = token => !!trips.get(kept.links[byHash.get(hash(token))]?.trip);
  async function view(token) { // for anyone with the link; null when there's nothing to show. Every field here is one the page uses.
    const l = kept.links[byHash.get(hash(token))], t = l && trips.get(l.trip); if (!t) return null;
    const { plan } = t, stops = new Map(plan.stops.map(s => [s.id, s]));
    const only = l.day ? dayOf(plan, l.day) : null, use = l.day ? (only < 0 ? [] : [only]) : plan.days.map((_, d) => d);
    // the plan has the last word: a shop left out isn't shown, and a day changed since its times came in is worked out again
    const sent = use.map(d => timesFor(l.trip, plan, d)?.map(r => [r, stops.get(r.id)]).filter(([, s]) => s && s.day === d && !s.out && !dropped(s, plan.days[d])));
    const at = await facts(sent.flatMap((r, i) => r ? r.map(([, s]) => s) : listed(plan, use[i]))), rows = sent.map((r, i) => r || workOut(plan, use[i], at)); let google = false;
    // Hours for showing: yours if you typed them, otherwise Google's for that date and the usual week, otherwise any other you have
    const hours = (s, date) => { const g = at.get(s)?.g?.all, own = Number.isFinite(s.open) && Number.isFinite(s.close) && s.src && s.src !== 'assumed' ? { day: [[s.open, s.close]], week: null } : null;
      if (s.src === 'you' || !g?.week && !g?.dates[date]) return own; google = true; return { day: date ? g.dates[date] || g.week?.[new Date(date + 'T12:00Z').getUTCDay()] || null : null, week: g.week }; };
    const links = s => { const g = at.get(s)?.g, insta = s.insta || g?.insta || '', web = s.web || g?.web || ''; return { insta: /^[\w.]{2,30}$/.test(insta) && insta !== 'none' ? insta : '', web: webUrl(web) }; };
    const days = use.map((d, i) => ({
      name: String(plan.days[d].name || ''), date: plan.days[d].date || null, off: !!plan.days[d].off,
      shops: rows[i].map(([r, s]) => ({ name: s.name, q: s.q || s.name, gid: s.gid || null, area: s.area || null, lat: at.get(s)?.lat ?? null, lng: at.get(s)?.lng ?? null, begin: r.begin, leave: r.leave, go: r.go, min: r.min, wait: r.wait, done: !!s.done, hours: hours(s, plan.days[d].date), ...links(s), ...(l.notes && s.note ? { note: String(s.note) } : {}) })) }));
    return { name: String(plan.name || 'My trip'), whole: !l.day, mode: plan.set?.mode || 'driving', mapsKey, google, days };
  }
  return { mine, manage, has, view, forget: trip => { const l = mine(trip); l.forEach(x => drop(x.token)); if (l.length) save(); } };
}

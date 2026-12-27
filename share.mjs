// Share links: the only part of the server that answers without the password. Nothing here can be written from a shared page.
// A link shows one trip, or one of its days, put together from the saved plan and the times the owner's page last worked out.
import { randomBytes, createHash } from 'node:crypto';

const ISO = /^\d{4}-\d\d-\d\d$/, NONE = { links: {}, times: {} };
const num = (v, max = 1e5) => Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v * 10) / 10 : null;
const hash = t => createHash('sha256').update(t).digest('hex');

export function shares({ read, write, trips, fail, facts, webUrl, mapsKey }) {
  const kept = read('shares.json', NONE), save = () => write('shares.json', kept);
  const byHash = new Map(Object.keys(kept.links).map(t => [hash(t), t])); // looked up by hash, so how long an answer takes says nothing about a near miss
  const mine = trip => Object.entries(kept.links).filter(([, l]) => l.trip === trip).map(([token, l]) => ({ token, day: l.day, notes: l.notes, at: l.at }));
  const scope = d => d ? d.date || '#' + d.i : '*';
  // A link to a day with a date follows the date; one without follows its place in the trip
  const dayOf = (plan, d) => d.date ? plan.days.findIndex(D => D.date === d.date) : plan.days[d.i] ? d.i : -1;
  const drop = token => { byHash.delete(hash(token)); const { trip } = kept.links[token]; delete kept.links[token]; if (!mine(trip).length) delete kept.times[trip]; };

  function setTimes(trip, { rev, days, unsure }) { // what the owner's page shows: which shop when, and how to get there. Never Google's hours or positions.
    const t = trips.get(trip); if (!t || t.rev !== rev) throw fail(409, 'old_times');
    if (!Array.isArray(days) || days.length !== t.plan.days.length) throw fail(400, 'bad_times');
    const known = new Set(t.plan.stops.map(s => s.id));
    const clean = days.map(l => { if (!Array.isArray(l) || l.length > 1000) throw fail(400, 'bad_times');
      return l.filter(r => known.has(r?.id)).map(r => { const v = { id: r.id, begin: num(r.begin), leave: num(r.leave), go: r.go === 'walk' || r.go === 'ride' ? r.go : null, min: num(r.min), wait: num(r.wait) }; if (v.begin == null || v.leave == null) throw fail(400, 'bad_times'); return v; }); });
    // a day your page hasn't looked up since it was opened comes with guesses: the times it sent when it knew stay, as long as they cover its shops
    if (Array.isArray(unsure)) clean.forEach((l, d) => { const had = kept.times[trip]?.[d]; if (unsure.includes(d) && had?.length && l.every(r => had.some(x => x.id === r.id))) clean[d] = had; });
    const same = JSON.stringify(kept.times[trip]) === JSON.stringify(clean); kept.times[trip] = clean; return !same;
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
    const { plan } = t, times = kept.times[l.trip] || [], stops = new Map(plan.stops.map(s => [s.id, s]));
    const only = l.day ? dayOf(plan, l.day) : null, use = l.day ? (only < 0 ? [] : [only]) : plan.days.map((_, d) => d);
    // the plan has the last word: a shop taken out or moved since the times came in isn't shown
    const rows = use.map(d => (times[d] || []).map(r => [r, stops.get(r.id)]).filter(([, s]) => s && s.day === d && !s.out && s.drop !== '*' && s.drop !== (plan.days[d].date || plan.days[d].name)));
    const at = await facts(rows.flat().map(([, s]) => s)); let google = false;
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

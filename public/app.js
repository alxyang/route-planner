{
const $ = id => document.getElementById(id), KEY = 'route-planner-v2', DAY = 1440, phone = matchMedia('(max-width:760px)'), night = matchMedia('(prefers-color-scheme:dark)');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const hhmm = m => { m = Math.round(m); return String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const mins = v => { const m = /^(\d+):(\d+)/.exec(v); return m ? +m[1] * 60 + +m[2] : null; };
const dur = m => { m = Math.round(m); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : ''); };
const SRC = { assumed: 'unconfirmed', plan: 'from your plan', site: 'shop website', guide: 'from a guide', lookup: 'from OpenStreetMap', you: 'yours', google: '', googleAny: '' };
let S, trip = 'first', trips = [], roads = [], day = 0, openId = null, editing = false, peek = null, picking = null, undo = [], plans = [], map = null, frame = '';
let rev = 0, dirty = false, google = false, left = 0; // the server's copy, and Google lookups left this month
const G = new Map(), failed = new Map(); // Google's answers, kept only while the page is open; shops it gave none for, and why
const retry = () => failed.forEach((why, id) => { if (why !== 'gone') failed.delete(id); });

const NOPE = 'Not going';
const typing = box => box.contains(document.activeElement) && /^(date|time)$/.test(document.activeElement.type) ? document.activeElement : null, later = () => setTimeout(draw); // redrawing a date or time field closes the phone's picker, so wait until you leave it
const uid = () => 's' + Math.random().toString(36).slice(2, 9);
const act = d => S.stops.filter(s => s.day === d);
const placed = s => s.lat != null && s.lng != null;
const ordered = d => S.order[d].map(id => S.stops.find(s => s.id === id)).filter(s => s && s.day === d);
const lk = (x = '') => KEY + (trip === 'first' ? '' : ':' + trip) + x; // each trip's copy in this browser
const today = () => new Date().toLocaleDateString('en-CA'), nowMin = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };
const newDay = n => ({ name: 'Day ' + n, start: 600, end: 1260, first: null, at: null, date: null });
const fresh = (name = 'My trip') => ({ v: 1, name, stops: [], days: [newDay(1)], order: [[]], orig: [[]], manual: false, set: { traffic: 1.8, maxWalk: 12, pickup: 4, mode: 'driving', cross: false } });

// ---- your data and Google's. A shop's `own` holds what you typed or looked up elsewhere, and is all that gets saved.
// apply() lays Google's position and hours over it for the day's date. Hours and pins you set yourself win.
const OWN = ['lat', 'lng', 'pin', 'open', 'close', 'src'], KEEP = ['id', 'name', 'addr', 'q', 'gid', 'nog', 'dwell', 'day', 'opt', 'done', 'skip', 'area', 'note', 'out', 'lk', 'ownNote', 'star', 'rush', 'drop', 'stay', 'web', 'insta', 'doneAt', 'sought'];
const FLAGS = ['star', 'rush', 'stay', 'ownNote'], LAID = ['shut', 'off', 'dayOff', 'on', 'own', 'more']; // flags are always written out, so the server can tell "off" from "this page doesn't know about it"; LAID is worked out here and never saved
const pack = () => ({ ...S, manual: S.days.some(D => D.manual), stops: S.stops.map(s => ({ ...s.more, ...Object.fromEntries(KEEP.filter(k => s[k] != null).map(k => [k, s[k]])), ...Object.fromEntries(FLAGS.map(k => [k, !!s[k]])), lk: s.lk || false, ...s.own })) });
const unpack = p => ({ ...fresh(), ...p, days: p.days.map(D => ({ ...D, manual: D.manual ?? !!p.manual })), stops: p.stops.map(s => ({ ...s, ...(s.out === 'You left this one out' ? { out: NOPE } : {}), more: Object.fromEntries(Object.entries(s).filter(([k]) => ![...KEEP, ...OWN, ...LAID].includes(k))), own: Object.fromEntries(OWN.map(k => [k, s[k] ?? null])) })) }); // `manual` marks a day whose order you set yourself; it used to cover the whole trip. Then the old wording for a struck-out shop; `more`: anything a newer version of this app saved, passed back untouched
const shortDay = iso => new Date(iso + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });
const dayName = d => S.days[d].date ? shortDay(S.days[d].date) : S.days[d].name;
const longDay = iso => new Date(iso + 'T12:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
function gHours(g, date) {
  if (date && date in g.dates) return { span: g.dates[date] };
  if (!g.week) return null;
  if (date) return { span: g.week[new Date(date + 'T12:00').getDay()] };
  const w = g.week.filter(Boolean), o = Math.max(...w.map(x => x[0])), c = Math.min(...w.map(x => x[1])); // no date: hours that hold every open day
  return { span: c > o ? [o, c] : w[0], anyDay: true };
}
const dayKey = d => S.days[d].date || S.days[d].name; // a stop's `drop` is the day it was skipped on to save time, or '*' when no later day had room
const startOf = D => D.go && D.go.on === D.date ? Math.max(D.start, D.go.at) : D.start; // `go`: when a day that began late really got going
// One shop on one day: hours, or why it can't be visited
function hoursOn(s, d) {
  const g = G.get(s.gid), date = S.days[d].date, own = { open: s.own.open, close: s.own.close, src: s.own.src };
  if (s.out) return { ...own, shut: s.out }; if (s.drop && (s.drop === '*' || s.drop === dayKey(d))) return { ...own, shut: 'Skipped to save time' }; if (!g || s.own.src === 'you') return own;
  if (g.status === 'CLOSED_PERMANENTLY') return { ...own, shut: 'Google says it has closed for good' };
  if (g.status === 'CLOSED_TEMPORARILY') return { ...own, shut: 'Google says it’s temporarily closed' };
  const h = gHours(g, date); if (!h) return own;
  return h.span ? { open: h.span[0], close: h.span[1], src: h.anyDay ? 'googleAny' : 'google' } : { ...own, shut: 'Closed on ' + longDay(date), dayOff: true };
}
function apply() {
  for (const s of S.stops) {
    const g = G.get(s.gid); Object.assign(s, s.own, { shut: '', off: '', dayOff: false }, hoursOn(s, s.day)); if (!g) continue;
    if (s.own.pin !== 'y' && g.lat != null) Object.assign(s, { lat: g.lat, lng: g.lng, pin: 'g' });
    if (s.own.src !== 'you' && !S.days[s.day].date && g.week) s.off = g.week.map((h, i) => h ? '' : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i]).filter(Boolean).join(', ');
  }
}
// A shop that's closed on its day goes to a day it's open: a starred one to the soonest, any other to the day nearest to it on the map
function rehome() {
  const moved = [];
  for (const s of S.stops) {
    if (!s.dayOff || s.done || s.out || !placed(s)) continue;
    const near = d => Math.min(1e6, ...act(d).filter(x => !x.out && placed(x)).map(x => Route.metres(x, s))), to = S.days.map((_, d) => d).filter(d => free(d) && !hoursOn(s, d).shut); if (!to.length) continue;
    const d = s.star ? to[0] : to.sort((a, b) => near(a) - near(b))[0], from = s.day; moved.push(`${s.name} is closed on ${dayName(from)}, so it’s now on ${dayName(d)}.`);
    if (S.days[from].first === s.id) S.days[from].first = null; S.orig = S.orig.map(o => o.filter(id => id !== s.id)); S.order = S.order.map(o => o.filter(id => id !== s.id)); s.day = d; s.stay = false; S.orig[d].push(s.id); insert(s, d);
  }
  if (moved.length) { apply(); brief(moved.length > 2 ? `${moved.length} shops are closed on the day they were planned, so they moved to days they’re open.` : moved.join(' ')); }
}
function insert(s, d) { const l = ordered(d).filter(x => placed(x) && !x.shut && x !== s), at = placed(s) ? slot(s, d, l.filter(x => !x.done), true) : null, next = at && l.filter(x => !x.done)[at.i], i = next ? S.order[d].indexOf(next.id) : S.order[d].length; S.order[d].splice(i, 0, s.id); } // into the best gap, in case that day's order stays as it is
const over = D => !!D.date && D.date < today(), free = d => !S.days[d].off && !over(S.days[d]);
// Only the day on screen is looked up, so other days' hours are often unknown. A day with a shop like that keeps its order: nothing is planned around made-up hours.
const pending = s => s.gid && !G.has(s.gid) && !failed.has(s.gid), going = s => !s.done && !s.out;
const unsure = s => google && s.gid && !G.has(s.gid) && failed.get(s.gid) !== 'gone' && s.own.src !== 'you', held = d => act(d).some(s => going(s) && unsure(s));

// ---- planning
// A ticked shop keeps its place in the list. What the plan goes by is the order you ticked them in: the last one is where you are.
const visited = d => ordered(d).filter(s => s.done && placed(s)).sort((a, b) => (a.doneAt || 0) - (b.doneAt || 0));
function evalDay(d) { // `rows` is the day as listed, `run` as travelled
  const o = ordered(d).filter(placed), D = S.days[d], done = visited(d), rest = o.filter(s => !s.done && !s.skip && !s.shut);
  const a = Route.schedule(done, startOf(D), S.set, roads);
  const from = done.length ? { stop: done[done.length - 1], at: D.at ?? a.finish } : null;
  const b = Route.schedule(rest, startOf(D), S.set, roads, from);
  const run = [...a.rows, ...b.rows], of = new Map(run.map(r => [r.stop, r])), rows = o.filter(s => of.has(s)).map((s, i, l) => s.done ? { ...of.get(s), leg: i ? Route.leg(l[i - 1], s, S.set, roads) : null } : of.get(s));
  return { rows, run, travel: a.travel + b.travel, late: b.late, finish: b.finish, skipped: o.filter(s => (s.skip || s.shut) && !s.done), last: from && from.at };
}
// `stay` marks a shop you put on a day yourself: planning leaves it there, for as long as that day is free and the shop is open
const toSolve = (cross, hold, may) => S.days.map((D, d) => {
  const can = s => cross ? S.days.some((_, k) => free(k) && !hoursOn(s, k).shut) : !s.shut, o = ordered(d).filter(placed), done = visited(d), rest = hold[d] ? [] : o.filter(s => !s.done && !s.skip && can(s)), start = startOf(D);
  if (cross) rest.forEach(s => s.on = S.days.map((_, k) => { if ((s.stay || may && !may.has(s.id)) && k !== s.day && free(s.day)) return null; const h = hoursOn(s, k); return h.shut ? null : [h.open, h.close]; })); else rest.forEach(s => delete s.on);
  return { fixed: !free(d) || hold[d], start, end: D.end, first: D.first, stops: rest, done, from: done.length ? { stop: done[done.length - 1], at: D.at ?? Route.schedule(done, start, S.set, roads).finish } : null };
});
// Only planning all days (`all`) shares every shop out again. Anything else keeps shops on their day, apart from those in `may`, so one change never reshuffles the trip.
function optimise(all = false, may = [], guess = false) { // `guess`: you asked for it even without Google's hours
  may = all ? null : new Set(S.set.cross ? may.map(x => x.id || x) : []); const cross = all || may.size > 0, balance = all || S.set.cross;
  const hold = S.days.map((D, d) => !!D.manual || !guess && held(d)); S.stops.forEach(s => { if (!hold[s.day]) s.skip = false; });
  if (all) { const to = S.days.findIndex((_, d) => free(d)); S.stops.forEach(s => { if (!s.done && !free(s.day)) { s.day = to; s.stay = false; } }); S.order = S.days.map((_, d) => [...S.order[d].filter(id => S.stops.some(s => s.id === id && s.day === d)), ...act(d).filter(s => !S.order[d].includes(s.id)).map(s => s.id)]); apply(); }
  for (let pass = 0; pass < 2; pass++) {
    const days = toSolve(cross, hold, may);
    const r = Route.solve(days, S.set, roads, { cross, balance, iters: all ? 120000 : 0 });
    r.orders.forEach((o, d) => { o.forEach(s => { if (s.day !== d) S.days.forEach(D => { if (D.first === s.id) D.first = null; }); s.day = d; }); }); if (cross) apply();
    r.orders.forEach((o, d) => { if (hold[d]) return; const todo = o.slice(), mine = new Set(o), l = ordered(d).flatMap(s => s.done ? [s] : mine.has(s) ? [todo.shift()] : []), got = new Set([...l, ...todo].map(s => s.id)); S.order[d] = [...got, ...act(d).filter(s => !got.has(s.id)).map(s => s.id)]; }); // the rest is put in order around the ticked ones
    // optional shops give way when they would be reached too late or run past the end of the day
    let cut = 0; S.days.forEach((D, d) => !hold[d] && evalDay(d).rows.forEach(r => { if (r.stop.opt && !r.stop.done && (r.over > 0 || r.leave > D.end)) { r.stop.skip = true; cut++; } }));
    if (!cut) break;
  }
}
// What a star is worth. A plain star is only followed where it's nearly free; this works out what going early regardless would cost.
const inWords = l => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1];
const outFor = (rows, from) => rows.length ? rows[rows.length - 1].leave - (from ? from.at : rows[0].begin) : 0; // minutes from the first shop to the last
function early(id) {
  const hold = S.days.map((D, d) => !!D.manual || held(d)); if (hold[S.stops.find(x => x.id === id).day]) return null;
  const cross = S.set.cross, s = S.stops.find(x => x.id === id), one = d => !hold[d] && (cross || d === s.day), days = toSolve(cross, hold, new Set([id])), use = days.map((_, d) => d).filter(one);
  const trial = Route.solve(use.map(d => ({ ...days[d], stops: days[d].stops.map(x => x.id === id ? { ...x, rush: true } : x) })), S.set, roads, { cross, balance: cross }).orders;
  let was = 0, now = 0, at = null, shops = 0; const p = plans[s.day].rows.find(r => r.stop.id === id); if (!p) return null;
  use.forEach((d, i) => {
    const rows = plans[d].rows.filter(r => !r.stop.done); was += outFor(rows, days[d].from); shops += rows.length;
    const q = Route.schedule(trial[i].map(x => x.on ? { ...x, open: x.on[d]?.[0] ?? 0, close: x.on[d]?.[1] ?? 0 } : x), days[d].start, S.set, roads, days[d].from).rows; now += outFor(q, days[d].from);
    const r = q.find(x => x.stop.id === id); if (r) at = { day: d, begin: r.begin };
  });
  return { from: { day: s.day, begin: p.begin }, to: at, min: Math.max(0, Math.round(now - was)), each: was / shops, sooner: at.day < s.day || at.day === s.day && at.begin < p.begin - 15 };
}
const when = (x, other) => `${other == null || x.day !== other ? dayName(x.day) + ' at ' : ''}${hhmm(x.begin)}`;
let tip = null; // what the bar says about the shop just starred
function weigh(id) {
  const mine = S, e = early(id), s = S.stops.find(x => x.id === id), n = e ? Math.round(e.min / e.each) : 0;
  if (!e) { const r = plans[s.day].rows.find(x => x.stop.id === id); tip = r && { id, head: `${s.name}: ${when({ day: s.day, begin: r.begin })}`, text: S.days[s.day].manual ? 'You’ve set this day’s order yourself, so the star changes nothing until you tap “Find the best order again”.' : held(s.day) ? 'Starred. Google’s hours for this day aren’t here, so its order stays as it is.' : 'Starred. It goes earlier where that’s nearly free.' }; }
  else tip = { id, head: `${s.name}: ${when(e.from)}`, ...(!e.sooner ? { text: 'There’s no better time earlier on.' } : { can: true, text: `Going early (${when(e.to, e.from.day)}) adds ${e.min < 4 ? 'almost no time' : `${dur(e.min)}${n ? `, the time of ${n === 1 ? 'about 1 shop' : `about ${n} shops`}` : ''}`}.` }) };
  if (mine === S) drawNext(plans[day]);
}
const star = id => { change(() => { const s = S.stops.find(x => x.id === id); s.star = !s.star; s.rush = false; if (s.star) s.opt = s.skip = false; }, 'auto', [id]); if (S.stops.find(x => x.id === id).star) setTimeout(() => S && weighed(id)); }; // draw first, then do the sums
async function weighed(id) { // going earlier can mean an earlier day, so those days' hours are needed too
  const n = undo.length, s = S.stops.find(x => x.id === id), l = S.set.cross && s ? S.days.map((_, d) => d).filter(d => d < s.day && free(d) && held(d)) : []; if (l.length) await hours(l, { may: [id] });
  if (S && undo.length === n && S.stops.find(x => x.id === id)?.star) weigh(id);
}
function rush(id, on) {
  change(() => { S.stops.find(x => x.id === id).rush = on; }, 'auto', [id]); const s = S.stops.find(x => x.id === id), r = plans[s.day].rows.find(x => x.stop.id === id);
  if (r) { tip = { id, head: `${s.name}: ${when({ day: s.day, begin: r.begin })}`, text: on ? 'Going early, even if it’s out of the way.' : 'Back to going early only where it’s nearly free.' }; drawNext(plans[day]); }
}

// Putting a shop on a day yourself
const outAll = () => plans.reduce((a, p) => a + outFor(p.run, null), 0);
function moveTo(ids, to) { // one shop, or several picked together
  const all = ids.map(id => S.stops.find(x => x.id === id)), stuck = all.length > 1 ? all.filter(s => noGo(s, to)) : [], shut = noDay(stuck, to) === 'closed' ? stuck : [], l = all.filter(s => !stuck.includes(s)); if (!l.length) return;
  if (l.every(s => s.done && s.day === to)) return; // it's there already
  const from = l[0].day, been = l.filter(s => s.done), go = l.filter(s => !s.done), last = [from, to].map(d => visited(d).pop()), was = outAll(), hadTime = l.every(s => plans[from].rows.some(r => r.stop === s)); ids = l.map(s => s.id); picked.clear(); sorting = false;
  change(() => {
    [S.order, S.orig].forEach(o => o.forEach((x, d) => { o[d] = x.filter(k => !ids.includes(k)); })); S.days.forEach(D => { if (ids.includes(D.first)) D.first = null; });
    l.forEach(s => Object.assign(s, { day: to, stay: true, drop: null, skip: false })); apply();
    const there = evalDay(to).rows.map(r => r.stop).filter(x => !l.includes(x)), at = go.length && go.every(s => placed(s) && !s.shut) ? slot(go, to, there.filter(x => !x.done), true) : null; // into the best gap, for when you've set the order yourself
    const o = there.map(x => x.id), next = at && there.filter(x => !x.done)[at.i]; o.splice(next ? o.indexOf(next.id) : o.length, 0, ...go.map(s => s.id));
    been.sort((a, b) => (a.doneAt || 0) - (b.doneAt || 0)).forEach(s => { const prev = S.stops.filter(x => x.done && o.includes(x.id) && (x.doneAt || 0) <= (s.doneAt || 0)).sort((a, b) => (a.doneAt || 0) - (b.doneAt || 0) || o.indexOf(a.id) - o.indexOf(b.id)).pop(); o.splice(prev ? o.indexOf(prev.id) + 1 : 0, 0, s.id); }); // one you've been to goes after those you ticked before it
    S.order[to] = [...o, ...S.order[to].filter(k => !o.includes(k))]; [from, to].forEach((d, i) => { if (visited(d).pop() !== last[i]) leftAt(d); }); S.orig[to].push(...ids);
  });
  if (!go.length) {
    tip = { id: ids[0], move: true, head: `${l.length > 1 ? count(l.length, 'shops') : l[0].name}: ${dayName(to)}`, text: [`Moved from ${dayName(from)}, still ticked.`, stuck.length ? stayed(stuck, shut.length, to) : ''].filter(Boolean).join(' '), jump: to !== day };
    return drawNext(plans[day]);
  }
  const rows = plans[to].rows.filter(v => go.some(s => s.id === v.stop.id)), r = rows[0], late = rows.filter(v => v.over > 0).length, by = Math.round(outAll() - was), over = plans[to].finish - S.days[to].end, blind = held(to), n = l.length, name = go[0].name;
  tip = { id: ids[0], move: true, head: n > 1 ? `${n} shops: ${dayName(to)}` : `${name}: ${r && !blind ? when({ day: to, begin: r.begin }) : dayName(to)}`, text: [from === to ? 'It stays on this day from now on.' : `Moved from ${dayName(from)}.`, stuck.length ? stayed(stuck, shut.length, to) : '',
    blind ? (to === day ? '' : `Open that day to see ${n > 1 ? 'their times' : 'its time'}.`) : r && hadTime && from !== to && !held(from) ? costs(by) : '', blind ? '' : late ? n > 1 ? `${late === 1 ? 'One of them closes' : late + ' of them close'} before you’d finish there.` : 'It closes before you’d finish there.' : over > 5 ? `${dayName(to)} now runs ${dur(over)} over.` : ''].filter(Boolean).join(' '), jump: to !== day };
  drawNext(plans[day]);
}
const stayed = (l, shut, to) => shut ? `${inWords(l.map(s => s.name))} ${l.length > 1 ? 'are' : 'is'} closed on ${dayName(to)}, so ${l.length > 1 ? 'they' : 'it'} stayed.` : 'Shops you haven’t visited stayed.';
const costs = by => Math.abs(by) < 4 ? 'Your total time barely changes.' : by > 0 ? `That adds ${dur(by)} in all.` : `That saves ${dur(-by)} in all.`;
// Setting a day's order yourself: `ids` is the day's route, first to last
function setOrder(ids) { const D = S.days[day]; S.order[day] = [...ids, ...S.order[day].filter(x => !ids.includes(x))]; if (D.first && D.first !== ids.find(id => !S.stops.find(s => s.id === id).done)) D.first = null; D.manual = true; }
const picked = new Set(), along = id => picked.has(id) ? plans[day].rows.map(r => r.stop.id).filter(x => picked.has(x)) : [id]; // shops picked to move together, and those that go with one
function shift(id, by) { const l = plans[day].rows.map(x => x.stop.id), ids = along(id), r = l.filter(x => !ids.includes(x)), i = l.slice(0, l.indexOf(ids[0])).filter(x => !ids.includes(x)).length + by; if (i < 0 || i > r.length) return; r.splice(i, 0, ...ids); change(() => setOrder(r), 'keep'); }
function place(ids, before) { // dropped above the shop `before`, or at the end
  const p = plans[day], l = p.rows.map(x => x.stop.id), r = l.filter(x => !ids.includes(x)), i = before ? r.indexOf(before) : r.length, was = outFor(p.run, null), mine = S.days[day].manual; if (i < 0 || r.length + ids.length !== l.length) return draw();
  r.splice(i, 0, ...ids); if (r.join() === l.join()) return draw(); picked.clear(); change(() => setOrder(r), 'keep');
  const q = plans[day], went = q.rows.filter(v => ids.includes(v.stop.id)), go = went.filter(v => !v.stop.done), x = go[0], known = !held(day), bad = known ? go.filter(v => v.over > 0).length : 0, over = q.finish - S.days[day].end, others = known ? q.late - bad : 0, many = ids.length > 1;
  if (!x) { tip = { id: ids[0], move: true, head: many ? `${ids.length} shops moved` : `${went[0].stop.name} moved`, text: 'Already visited, so your times stay the same.' }; return drawNext(q); }
  tip = { id: x.stop.id, move: true, head: `${many ? count(ids.length, 'shops') + ', from' : x.stop.name + ':'} ${hhmm(x.begin)}`, text: [costs(Math.round(outFor(q.run, null) - was)), bad ? many ? `${bad === 1 ? 'One of them closes' : bad + ' of them close'} before you’d finish there.` : 'It closes before you’d finish there.' : others ? `${others === 1 ? 'One shop' : others + ' shops'} would close before you’re done there.` : over > 5 ? `The day now runs ${dur(over)} over.` : '', mine ? '' : 'This day now keeps your order.'].filter(Boolean).join(' ') };
  drawNext(q);
}
// The gap on day k where a shop, or a list of them kept together, adds least; `any` takes one even if the day then runs over
function slot(s, k, l, any) {
  const E = S.days[k], put = [s].flat().map(x => { const h = hoursOn({ ...x, drop: null }, k); return { ...x, open: h.open, close: h.close }; }), done = visited(k), from = done.length ? { stop: done[done.length - 1], at: evalDay(k).last } : null, t0 = Route.schedule(l, startOf(E), S.set, roads, from).finish; let best = null;
  for (let i = 0; i <= l.length; i++) { const q = Route.schedule([...l.slice(0, i), ...put, ...l.slice(i)], startOf(E), S.set, roads, from), add = q.finish - t0 + (any ? 1000 * q.late : 0); if ((any || !q.late && q.finish <= E.end) && (!best || add < best.add)) best = { k, i, add }; }
  return best;
}

// Running late: the fewest shops to leave out, never a starred one, so the day still ends on time
const kept = new Set();
function relief(d) {
  const p = plans[d], D = S.days[d], go = p.rows.filter(r => !r.stop.done); if (!go.length || act(d).some(s => going(s) && pending(s)) || !free(d) || kept.has(dayKey(d))) return null;
  const next = go[0], behind = D.date === today() ? Math.max(0, nowMin() - next.leave) : 0, begin = next.begin + behind, last = visited(d).pop();
  const from = last ? { stop: last, at: behind ? begin - next.leg.min : p.last } : null, start = behind ? begin : startOf(D);
  const bad = l => { const q = Route.schedule(l, start, S.set, roads, from); return l.length ? Math.max(0, q.finish - D.end) + q.rows.reduce((a, r) => a + r.over, 0) : 0; };
  let left = go.map(r => r.stop), was = bad(left); const total = was, cut = []; if (was <= 5) return null;
  while (was > 5) {
    const c = left.filter(s => !s.star && !(behind && s === next.stop)).map(s => ({ s, b: bad(left.filter(x => x !== s)) - (s.opt ? 20 : 0) })).reverse().sort((a, b) => a.b - b.b)[0];
    if (!c || bad(left.filter(x => x !== c.s)) >= was) break; left = left.filter(x => x !== c.s); cut.push(c.s); was = bad(left);
  }
  for (const s of cut.slice()) { const back = go.map(r => r.stop).filter(x => x === s || left.includes(x)); if (bad(back) <= 5) { left = back; cut.splice(cut.indexOf(s), 1); } } // one skipped early on may not be needed after all
  return { total, behind, cut, was, late: go.some(r => r.over > 0), stars: left.filter(s => s.star).length, from, start };
}
function drawSlow() {
  const x = S && relief(day), D = S?.days[day]; if (!x) return $('slow').hidden = true;
  const names = x.cut.length > 4 ? count(x.cut.length, 'shops') : inWords(x.cut.map(s => s.name));
  const html = `<b>${x.behind > 5 ? `You’re about ${dur(x.behind)} behind` : x.late ? 'Some shops close before you’d get there' : `This day runs ${dur(x.total)} over`}</b> ${x.cut.length ? `Skip ${esc(names)} ${x.was <= 5 ? `and you’d still finish by ${hhmm(D.end)}` : 'to get closer, though it still wouldn’t all fit'}.${x.stars ? ' Your starred shops stay.' : ''}` : 'Only starred shops are left, so choose what to drop.'}${x.behind > 5 ? ' If you’ve been to some already, tick them.' : ''}
    <div class="acts">${x.cut.length ? `<button id="b-skip" class="main">Skip ${x.cut.length === 1 ? 'it' : count(x.cut.length, 'shops')}</button>` : ''}<button id="b-keep">${x.cut.length ? 'Keep everything' : 'OK'}</button></div>`;
  if ($('slow').hidden || $('slow').dataset.was !== html) { $('slow').innerHTML = $('slow').dataset.was = html; $('slow').hidden = false; }
}
function skipSome() {
  const x = relief(day), d = day, D = S.days[d], went = []; if (!x?.cut.length) return drawSlow();
  change(() => {
    if (x.behind) { if (x.from) D.at = Math.round(x.from.at); else D.go = { on: D.date, at: Math.round(x.start) }; } // plan the rest from the real time
    for (const s of x.cut) {
      s.drop = '*'; s.stay = false; let best = null; if (D.first === s.id) D.first = null;
      for (let k = d + 1; k < S.days.length; k++) { // the later day it adds least to, if it fits there
        if (!free(k) || unsure(s) || hoursOn({ ...s, drop: null }, k).shut) continue; const b = slot(s, k, evalDay(k).rows.filter(r => !r.stop.done).map(r => r.stop)); if (b && (!best || b.add < best.add)) best = b;
      }
      if (best) { s.drop = dayKey(d); [S.order, S.orig].forEach(o => { o[d] = o[d].filter(id => id !== s.id); o[best.k] = [...o[best.k]]; o[best.k].splice(best.i, 0, s.id); }); s.day = best.k; apply(); }
      went.push([s, !!best]);
    }
  });
  const moved = went.filter(w => w[1]).map(([s]) => `${s.name} is now on ${dayName(s.day)}`), gone = went.filter(w => !w[1]).map(([s]) => s.name);
  brief([moved.length ? inWords(moved) + '.' : '', gone.length ? `${inWords(gone)} ${gone.length > 1 ? 'are' : 'is'} skipped. Tap Put back if you find time.` : ''].filter(Boolean).join(' '));
}
function change(fn, how = 'auto', may, guess) {
  tip = null;
  undo.push(JSON.stringify(S)); if (undo.length > 40) undo.shift();
  fn(); apply(); rehome();
  S.order = S.days.map((_, d) => { const known = new Set(S.order[d]); return [...S.order[d].filter(id => S.stops.some(s => s.id === id && s.day === d)), ...act(d).filter(s => !known.has(s.id)).map(s => s.id)]; });
  if (how === 'force') S.days[day].manual = false; if (how !== 'keep') optimise(false, may, guess); // a day whose order you set yourself is left as it is, unless you ask for the best one
  save(); draw(); wantRoads(); if (!busy && act(day).some(pending)) show();
}
// Your own order given up for the best one. That takes Google's hours, unless you say to go ahead without.
async function best() {
  const d = day; if (held(d)) { if (busy) return; retry(); await hours([d]); } if (!S || day !== d) return;
  if (held(d)) say(`Google’s hours for ${lacking(act(d))} aren’t available, so the order stays as it was.`, [['Find it anyway', () => { say(''); if (day === d) change(() => { }, 'force', [], true); }]]); else change(() => { }, 'force');
}
const lacking = l => { const n = l.filter(s => going(s) && unsure(s)).length; return count(n, n === 1 ? 'shop' : 'shops'); };

// ---- saving: on the server, with a copy in this browser for when there's no signal
let app = '', stale = false; // which version of this page the server has now, and whether that's still the one running here
// A page left open for days would keep saving with old code, so it reloads when you come back to it, once nothing is unsaved or half typed
function renew() { if (!stale || dirty || writing || asking || busy || drag?.on || sorting || document.querySelector('dialog[open]') || document.activeElement?.closest?.('.edit')) return false; try { sessionStorage.setItem(KEY + '-day', trip + ':' + day); } catch (e) { } location.reload(); return true; }
class ApiError extends Error { constructor(status, code, body) { super(code); Object.assign(this, { status, code, body }); } }
async function api(path, method = 'GET', body) {
  let r; try { r = await fetch('api/' + path, { method, headers: { 'X-Planner': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60000) }); } catch (e) { throw new ApiError(0, 'offline'); }
  const j = await r.json().catch(() => ({})), v = r.headers.get('X-App'); if (v) { app ||= v; stale = v !== app; } if (!r.ok) throw new ApiError(r.status, j.error || 'conflict', j); return j;
}
const keepLocal = () => { try { localStorage.setItem(lk(), JSON.stringify({ rev, dirty, plan: pack() })); localStorage.setItem(lk('-undo'), JSON.stringify({ rev, undo: undo.slice(-10) })); } catch (e) { } }; // the last few undos too: phones reload a page you come back to
let timer, writing = null, asking = false;
function save() { dirty = true; keepLocal(); clearTimeout(timer); timer = setTimeout(push, 600); }
function push() {
  if (writing) return writing.then(push); if (!dirty || asking) return Promise.resolve();
  return writing = (async () => {
    dirty = false; const sent = pack();
    try { rev = (await api('plan?trip=' + trip, 'PUT', { base: rev, plan: sent })).rev; keepLocal(); setTimeout(sharing.send); if (saidOffline) { saidOffline = false; say(''); } }
    catch (e) { dirty = true; keepLocal(); if (e.status === 409) conflict(e.body); else if (e.status === 401) login(); else { saidOffline = true; say('Not saved to the server yet. Your changes are kept on this device and sent when it’s back.'); clearTimeout(timer); timer = setTimeout(push, 20000); } }
    finally { writing = null; }
  })();
}
let saidOffline = false;
const valid = x => x && x.v === 1 && Array.isArray(x.stops) && Array.isArray(x.days) && x.days.length > 0 && x.days.length === x.order?.length;
function take(j) { tip = null; S = valid(j.plan) ? unpack(j.plan) : fresh(); rev = j.rev; dirty = false; undo = []; retry(); day = Math.min(day, S.days.length - 1); apply(); keepLocal(); draw(); show(); }
function conflict(j) { asking = true; const end = f => () => { asking = false; say(''); f(); }; say('The plan was also changed on another device.', [['Use that version', end(() => take(j))], ['Keep this one', end(() => { rev = j.rev; push(); })]]); }
async function refresh() { // coming back to the page: pick up what another device saved
  if (document.hidden || writing || asking || $('login').open) return;
  if (dirty) return push();
  try { const j = await api('plan?trip=' + trip); left = j.left; trips = j.trips; if (renew()) return; if (j.trip !== trip) return go(j.trip); sharing.links(j.shares); if (j.rev !== rev && !dirty && !document.activeElement?.closest?.('.edit,dialog')) take(j); else if (!busy && held(day)) show(); checkList(); } catch (e) { if (e.status === 401) login(); }
}
function login() { if (!$('login').open) $('login').showModal(); }

function brief(t) { say(t); setTimeout(() => { if ($('msg').textContent === t) say(''); }, 8000); }
function say(t, acts = []) { const m = $('msg'); m.hidden = !t; m.textContent = t; acts.forEach(([l, f]) => { const b = document.createElement('button'); b.textContent = l; b.onclick = f; m.append(document.createElement('br'), b); }); }

// ---- drawing
const nextRow = p => p.rows.find(r => !r.stop.done);
function draw() {
  day = Math.min(day, S.days.length - 1); plans = S.days.map((_, d) => evalDay(d));
  const p = plans[day], D = S.days[day], n = p.rows.length, togo = p.rows.filter(r => !r.stop.done).length;
  document.title = S.name; $('btn-trip').textContent = S.name;
  $('tabs').innerHTML = S.days.map((x, d) => `<button role="tab" id="tab-${d}" data-d="${d}" aria-selected="${d === day}">${esc(x.date ? shortDay(x.date) : x.name).replace(/^(\S+) (\S+)$/, '<span>$1</span> <b>$2</b>')}</button>`).join('') + (S.stops.length ? '<button id="b-add" aria-haspopup="dialog" aria-label="Add a day">+</button>' : '');
  $('tools').innerHTML = (S.days.length > 1 && S.stops.some(s => !s.done && !s.out) ? '<button id="b-replan">Re-plan all days</button>' : '') + '<button id="b-day" aria-haspopup="dialog">Dates and hours</button>';
  const twin = D.date ? S.days.findIndex((x, i) => i !== day && x.date === D.date) : -1;
  $('btn-day').innerHTML = `<span><b>${D.date ? esc(longDay(D.date)) : esc(D.name)}</b><span class="sub">${n ? `${togo < n ? togo + ' of ' + n + ' shops to go' : n + (n === 1 ? ' shop' : ' shops')}, ${hhmm(p.run[0].begin)}–${hhmm(p.finish)}, ${dur(p.travel)} travel` : D.off ? 'Day off' : 'No shops on the route yet'}</span>${n && togo && p.finish > D.end + 1 ? `<span class="sub warn">Runs ${dur(p.finish - D.end)} past ${hhmm(D.end)}</span>` : ''}${p.late ? `<span class="sub warn">${p.late} reached too late</span>` : ''}${twin >= 0 ? `<span class="sub warn">${esc(S.days[twin].name)} has this date too</span>` : ''}</span><span class="edge">Edit</span>`;
  $('when').innerHTML = S.stops.length && !S.days.some(x => x.date) ? '<span><b>When are you there?</b> Set your dates and free hours.</span><button id="b-when">Set dates</button>' : '';
  $('btn-undo').disabled = !undo.length;
  const any = p.rows.some(r => r.stop.done);
  $('day-h').textContent = D.name;
  const busyBar = typing($('bar')); if (busyBar) busyBar.addEventListener('blur', later, { once: true });
  else $('bar').innerHTML = `<label for="d-date" class="wide">Date<input type="date" id="d-date" value="${esc(D.date || '')}"></label><label for="d-start">Start<input type="time" id="d-start" value="${hhmm(D.start)}"></label><label for="d-end">Be done by<input type="time" id="d-end" value="${hhmm(D.end)}"></label>
    <label for="d-first" class="wide">First shop<select id="d-first"><option value="">Best choice</option>${ordered(day).filter(placed).map(s => `<option value="${esc(s.id)}"${s.id === D.first ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
    ${any ? `<label for="d-at">Leaving last ticked shop at<input type="time" id="d-at" value="${hhmm(p.last)}"></label><button id="b-now">It’s that time now</button>` : ''}`;
  if (n < 2) sorting = false; if (!sorting) picked.clear(); for (const id of picked) if (!p.rows.some(r => r.stop.id === id)) picked.delete(id); $('again').innerHTML = (n > 1 && !sorting ? `<button id="b-sort">${GRIP}Reorder</button>` : '') + (D.manual ? '<button id="b-opt">Find the best order again</button>' : '');
  drawFollow(); drawGoogle(); drawLost(); drawList(p); drawLinks(p); drawMap(p); drawNext(p); drawSlow(); sharing.soon();
  const st = S.set; $('s-traffic').value = st.traffic; $('s-walk').value = st.maxWalk; $('s-mode').value = st.mode; $('s-pickup').value = st.pickup; $('s-cross').checked = st.cross;
  for (const id of ['s-traffic', 's-pickup']) $(id).parentElement.hidden = st.mode === 'transit';
}
// Shops you can walk between make one group; a ride starts the next.
function groups(rows) { const g = []; rows.forEach((r, i) => { if (!i || r.leg?.mode === 'ride') g.push([]); g[g.length - 1].push(r); }); return g; }
function areaName(rows) { const n = {}; rows.forEach(r => { if (r.stop.area) n[r.stop.area] = (n[r.stop.area] || 0) + 1; }); return Object.keys(n).sort((a, b) => n[b] - n[a]).slice(0, 2).join(' and '); }
const RIDE = { transit: 'Metro or bus, about', driving: 'Ride', 'two-wheeler': 'Ride' };
function closedToday() {
  if (!S.days[day].date) return ''; const l = S.stops.filter(s => !s.done && !s.out && placed(s) && hoursOn(s, day).dayOff); if (!l.length) return '';
  return `<li class="group"><h2>Closed on ${esc(dayName(day))}</h2><ol>${l.map(s => s.day === day ? row({ stop: s }, null) : `<li><button class="moved" data-jump="${esc(s.id)}"><span class="nm">${esc(s.name)}</span><span class="sub${s.dayOff ? ' warn' : ''}">${s.dayOff ? 'Closed on every day you’re free' : 'Planned for ' + esc(dayName(s.day))}</span></button></li>`).join('')}</ol></li>`;
}
let sorting = false, late = false, drag; // whether the grips show, and whether the list changed while a shop was being dragged
function drawList(p) {
  if (drag?.on) return void (late = true);
  const at = typing($('list')); if (at) return at.addEventListener('blur', later, { once: true });
  let i = 0;
  $('list').innerHTML = groups(p.rows).map((g, k) => {
    const from = i + 1, l = g[0].leg, wait = g[0].stop.done ? 0 : g[0].begin - g[0].arrive, a = areaName(g), near = Look.local(a.split(' and ')[0]), head = a ? esc(a) : g.length > 1 ? `Shops ${from} to ${from + g.length - 1}` : 'Shop ' + from;
    return `<li class="group area a${k % 5}">${l?.mode === 'ride' ? `<p class="ride">${RIDE[S.set.mode]} ${Math.round(l.min)} min${waits(wait)}</p>` : ''}<h2><b>${head}</b>${near ? `<i lang="zh-Hant">${near}</i>` : ''}${sorting && g.length > 1 ? `<button data-all="${esc(g.map(r => r.stop.id).join(' '))}">${g.every(r => picked.has(r.stop.id)) ? 'Unpick' : 'Pick all'}</button>` : `<span>${g.length > 1 ? g.length + ' on foot' : ''}</span>`}<em aria-hidden="true">${near || (a ? esc(a.split(' and ')[0]) : head)}</em></h2><ol>${g.map(r => row(r, i++)).join('')}</ol></li>`;
  }).join('') + closedToday() + [['Not on this day’s route', p.skipped.filter(s => !struck(s) && !s.dayOff)], ['Not going', p.skipped.filter(struck)]].map(([h, l]) => l.length ? `<li class="group"><h2>${h}</h2><ol>${l.map(s => row({ stop: s }, null)).join('')}</ol></li>` : '').join('') + (S.stops.length ? '' : '<li class="empty"><p>No shops yet.</p><button class="main" id="b-paste">Paste a list</button></li>');
}
const struck = s => s.out === NOPE;
const STAR = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1L3.2 9.6l6.1-.8z"/></svg>';
const GRIP = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 8h14M5 12h14M5 16h14"/></svg>';
const waits = w => w >= 1 ? `, then wait ${dur(w)} for opening` : '';
const linksOf = s => { const g = G.get(s.gid); return { name: s.name, insta: s.insta || g?.insta, web: s.web || g?.web }; }; // yours win; Google's website is never saved
function row(r, i) {
  const s = r.stop, src = SRC[s.src], next = i != null && !s.done && nextRow(plans[day])?.stop === s;
  const l = r.leg?.mode === 'walk' ? `<p class="leg">Walk ${Math.max(1, Math.round(r.leg.min))} min${waits(s.done ? 0 : r.begin - r.arrive)}</p>` : '';
  const at = i == null || s.done || s.shut || struck(s) ? '' : `<b class="t">${hhmm(r.begin)}</b> `;
  const mov = i != null, pick = sorting && mov && picked.has(s.id);
  return `<li${mov ? ` data-row="${esc(s.id)}"` : ''} class="${r.over > 0 ? 'late' : ''} ${s.done ? 'done' : ''} ${next ? 'next' : ''} ${struck(s) ? 'struck' : ''} ${pick ? 'picked' : ''}">${l}<div class="stop${at ? ' timed' : ''}"><span class="n">${i == null ? '–' : pick ? '✓' : i + 1}</span>
    <button id="o-${esc(s.id)}" data-open="${esc(s.id)}" ${sorting && mov ? `aria-pressed="${pick}"` : `aria-expanded="${openId === s.id}"`}>${at}<span class="nm">${esc(s.name)}</span>${s.opt ? ' <span class="tag">optional</span>' : ''}${s.rush ? ' <span class="tag">going early</span>' : ''}${s.stay && !s.done && !s.out ? ' <span class="tag">your day</span>' : ''}
    ${struck(s) || s.done && s.shut ? '' : s.shut ? `<span class="sub warn">${esc(s.shut)}${s.dayOff && S.days.length > 1 ? ', and on every other day you’re free' : ''}</span>` : `<span class="sub">${i == null || s.done ? '' : `<b>${hhmm(r.begin)}</b> `}Open ${hhmm(s.open)}–${hhmm(s.close)}${src ? ` (${src})` : ''}${s.off ? `, closed ${s.off}` : ''}</span>`}${s.note ? `<span class="sub note1">“${esc(s.note)}”</span>` : ''}${s.pin === 'a' ? '<span class="sub">Pin is approximate</span>' : ''}${i == null && s.skip && !s.shut ? '<span class="sub">Optional, and there’s no time for it</span>' : ''}${r.over > 0 ? `<span class="sub warn">Closes ${dur(r.over)} before you’d finish here</span>` : ''}</button>
    ${struck(s) || s.shut && s.drop ? `<button class="back" data-back="${esc(s.id)}" aria-label="Put ${esc(s.name)} back">Put back</button>` : sorting && mov ? `<button class="grip" id="g-${esc(s.id)}" aria-label="Move ${esc(s.name)}: drag, or use the arrow keys">${GRIP}</button>` : `<button class="star" id="s-${esc(s.id)}" data-star="${esc(s.id)}" aria-pressed="${!!s.star}" aria-label="Priority: ${esc(s.name)}">${STAR}</button><label class="tick"><input type="checkbox" id="t-${esc(s.id)}" data-done="${esc(s.id)}" aria-label="Visited ${esc(s.name)}"${s.done ? ' checked' : ''}></label>`}</div>${struck(s) || sorting ? '' : ShopLinks.line(linksOf(s))}${openId === s.id ? editor(s, i, r) : ''}</li>`;
}
// The bar at the bottom: where to go next, or the pin you tapped
const back = () => undo.length ? '<button class="undo" data-act="undo">Undo</button>' : '';
function drawNext(p) {
  if (sorting) {
    $('next').hidden = false; $('next').innerHTML = `<div class="who" role="status"><span><b>${picked.size ? `${count(picked.size, picked.size === 1 ? 'shop' : 'shops')} picked` : tip ? esc(tip.head) : 'Drag shops into the order you want'}</b><span class="sub">${picked.size ? picked.size === 1 ? 'Tap others to move them together.' : 'Drag any of them and the rest come along.' : tip ? esc(tip.text) : 'To move several together, tap them first.'}</span></span></div>${groupDays()}
    <div class="acts"><button class="main" data-act="sorted">Done</button>${picked.size ? '<button data-act="unpick">Clear</button>' : back()}</div>`; return;
  }
  if (tip) {
    $('next').hidden = false; $('next').innerHTML = `<div class="who" role="status">${tip.move ? '' : `<span class="n star" aria-hidden="true">${STAR}</span>`}<span><b>${esc(tip.head)}</b><span class="sub">${esc(tip.text)}</span></span></div>
    <div class="acts">${tip.move ? `${tip.jump ? `<button class="main" data-jump="${esc(tip.id)}">Show ${esc(dayName(S.stops.find(x => x.id === tip.id).day))}</button>` : '<button class="main" data-act="untip">OK</button>'}<button data-act="undo">Undo</button>` : tip.can ? `<button class="main" data-act="untip">Leave it there</button><button data-act="rush" data-id="${esc(tip.id)}">Go early anyway</button>` : '<button class="main" data-act="untip">OK</button>' + back()}</div>`; return;
  }
  const r = p.rows.find(x => x.stop.id === peek) || nextRow(p), s = r?.stop; if (peek && s?.id !== peek) peek = null;
  $('next').hidden = !p.rows.length; if (!p.rows.length) return;
  if (!s) { $('next').innerHTML = `<div class="who"><b>All ${p.rows.length} done</b><span class="sub">${S.days[day + 1] ? `${esc(S.days[day + 1].name)} is next.` : 'That was the last day.'}</span></div>${undo.length ? `<div class="acts">${back()}</div>` : ''}`; return; }
  const i = p.rows.indexOf(r), how = r.leg ? (r.leg.mode === 'walk' ? 'Walk' : RIDE[S.set.mode]) + ` ${Math.max(1, Math.round(r.leg.min))} min` : `Start at ${hhmm(r.begin)}`;
  $('next').innerHTML = `<button class="who" data-goto="${esc(s.id)}"><span class="n">${i + 1}</span><span><b>${esc(s.name)}</b><span class="sub${r.over > 0 ? ' warn' : ''}">${s.done ? 'Visited' : `${how}, closes ${hhmm(s.close)}`}</span></span></button>
    <div class="acts"><a class="go main" target="_blank" rel="noopener" href="${esc(dirs(s, r.leg))}">Directions</a>${peek ? '<button data-act="unpeek">Close</button>' : `<button data-act="been" data-id="${esc(s.id)}">Been here</button>`}${back()}</div>`;
}
const gurl = s => { const u = G.get(s.gid)?.url || ''; return u.startsWith('https://') ? u : gmap(s.q); };
const gmap = q => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
const dirs = (s, leg) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(s.q)}${s.gid ? '&destination_place_id=' + encodeURIComponent(s.gid) : ''}&travelmode=${!leg || leg.mode === 'walk' ? 'walking' : S.set.mode}`; // from wherever the phone is
const closedOn = (s, k) => !!hoursOn({ ...s, drop: null }, k).shut, noGo = (s, k) => s.done ? '' : S.days[k].off ? 'day off' : over(S.days[k]) ? 'past' : closedOn(s, k) ? 'closed' : '', noDay = (l, k) => l.length && l.every(s => noGo(s, k)) ? noGo(l[0], k) : ''; // why these shops can't go to day k. One you've been to can go to any day, past ones too
const dayBtn = (k, no, on) => `<button data-move="${k}"${on == null ? '' : ` aria-pressed="${on}"`}${no ? ' disabled' : ''}>${esc(dayName(k))}${no ? `<span>${no}</span>` : ''}</button>`;
function groupDays() { // for the shops picked while reordering
  const l = S.stops.filter(s => picked.has(s.id)); if (!l.length || S.days.length < 2) return '';
  return `<div class="days" role="group" aria-label="Move to another day"><span class="sub">Move to</span><div class="acts">${S.days.map((_, k) => k === day ? '' : dayBtn(k, noDay(l, k))).join('')}</div></div>`;
}
function dayPick(s) {
  if (S.days.length < 2 || s.out || !s.done && s.shut && !s.dayOff && !s.drop) return '';
  return `<div class="days" role="group" aria-label="Day for ${esc(s.name)}"><span class="sub">${s.done ? 'Day you went' : 'Day'}</span><div class="acts">${S.days.map((_, k) => dayBtn(k, noDay([s], k), k === s.day && !s.drop)).join('')}</div>${s.stay && !s.done ? '<p class="sub">You chose this day, so planning leaves it here. <button class="link" data-act="unstay">Let the app choose</button></p>' : ''}</div>`;
}
function editor(s, i, r) {
  const f = (k, label, html) => `<label for="e-${k}">${label}${html}</label>`;
  return `<div class="edit" data-id="${esc(s.id)}"><p class="sub">${esc(s.addr || G.get(s.gid)?.address || s.q)}</p>
    <div class="acts"><a class="go main" target="_blank" rel="noopener" href="${esc(dirs(s, r.leg))}">Directions</a><a class="go" href="${esc(gurl(s))}" target="_blank" rel="noopener">Google Maps</a>${i == null || s.done ? '' : '<button data-act="up">Move up</button><button data-act="down">Move down</button>'}${s.star && !s.done && !s.shut ? `<button data-act="${s.rush ? 'calm' : 'weigh'}">${s.rush ? 'Stop going early' : 'Go early'}</button>` : ''}${s.done ? '' : s.out ? '<button data-act="out">Put back</button>' : '<button data-act="out">Not going</button>'}<button data-act="edit" aria-expanded="${editing}">Edit</button></div>${dayPick(s)}
    ${!editing ? '' : `<div class="grid">${f('name', 'Name', `<input id="e-name" value="${esc(s.name)}">`)}${f('area', 'Area', `<input id="e-area" value="${esc(s.area || '')}">`)}${f('addr', 'Address', `<input id="e-addr" value="${esc(s.addr || '')}">`)}${f('note', 'Note', `<input id="e-note" value="${esc(s.note || '')}">`)}
    ${f('insta', 'Instagram', `<input id="e-insta" value="${esc(s.insta || '')}" placeholder="${esc(G.get(s.gid)?.insta || '@shop')}" autocapitalize="none" autocomplete="off">`)}${f('web', 'Website', `<input id="e-web" inputmode="url" value="${esc(s.web || '')}" placeholder="${esc(G.get(s.gid)?.web || 'shop.com')}" autocapitalize="none" autocomplete="off">`)}
    ${f('open', 'Opens', `<input type="time" id="e-open" value="${hhmm(s.open)}">`)}${f('close', 'Closes', `<input type="time" id="e-close" value="${hhmm(s.close)}">`)}
    ${f('dwell', 'Minutes there', `<input type="number" id="e-dwell" min="0" max="600" inputmode="numeric" value="${s.dwell}">`)}</div>
    <p class="sub">Links come from Google and the shop’s website. Type your own to replace one, or “none” to hide it.</p>
    ${f('pos', 'Position: coordinates or a full Google Maps link', `<input id="e-pos" value="${placed(s) ? s.lat + ', ' + s.lng : ''}">`)}
    ${G.has(s.gid) ? `<div>Matched on Google to <b>${esc(G.get(s.gid).name)}</b>, ${esc(G.get(s.gid).address)}. <button data-act="nog">Not this shop</button></div>` : ''}${s.own.src === 'you' && G.has(s.gid) ? '<button data-act="ghours">Use Google’s hours</button>' : ''}
    <label class="check"><input type="checkbox" id="e-opt"${s.opt ? ' checked' : ''}> Optional, skip if time runs out</label>
    <div class="acts"><button data-act="pick">${picking === s.id ? 'Now tap the map' : 'Set pin on map'}</button><button data-act="all">Use these hours for all unconfirmed</button><button data-act="del" class="warn">Remove</button></div>`}</div>`;
}
function drawLost() {
  const l = act(day).filter(s => !placed(s) && !pending(s));
  $('lost').innerHTML = l.length ? `<p><b>${l.length} not on the map yet</b>, so not in the route. Look them up, or open one to paste its coordinates or tap its place on the map.</p><button id="b-find"${finding || busy ? ' disabled' : ''}>${finding || busy ? 'Looking up…' : 'Look up ' + (l.length === 1 ? 'its address' : 'their addresses')}</button>
    <ol style="list-style:none;padding:0;margin:8px 0 0">${l.map(s => row({ stop: s }, null)).join('')}</ol>` : '';
}
function drawLinks(p) {
  const r = p.rows.filter(x => !x.stop.done), parts = [];
  // 3 stops between ends is the most Google allows in a phone browser. Its metro directions take none, so there each link is one walk.
  for (const g of S.set.mode === 'transit' ? groups(r) : [r]) for (let i = 0; i < g.length - 1; i += 4) parts.push(g.slice(i, i + 5));
  const no = x => p.rows.indexOf(x) + 1;
  $('maps').innerHTML = parts.length ? `<h2>Open in Google Maps</h2><div class="acts">${parts.map(c => {
    const e = x => encodeURIComponent(x.stop.q), walk = c.slice(1).every(x => x.leg.mode === 'walk');
    const u = `https://www.google.com/maps/dir/?api=1&origin=${e(c[0])}&destination=${e(c[c.length - 1])}${c.length > 2 ? '&waypoints=' + c.slice(1, -1).map(e).join('%7C') : ''}&travelmode=${walk ? 'walking' : S.set.mode}`;
    return `<a class="go" target="_blank" rel="noopener" href="${esc(u)}">Shops ${no(c[0])}–${no(c[c.length - 1])}${walk ? ', walking' : ''}</a>`; }).join('')}</div>` : '';
}
function drawMap(p) {
  if (!map) return;
  const pts = p.rows.map(r => ({ lat: r.stop.lat, lng: r.stop.lng })), f = day + ':' + p.rows.map(r => r.stop.id + r.stop.lat).sort().join(), fit = pts.length && f !== frame; frame = f;
  const nx = nextRow(p)?.stop, look = Look.map(), walk = groups(p.rows).flatMap((g, k) => g.map(() => k));
  const pins = p.rows.map((r, i) => { const on = openId === r.stop.id || peek === r.stop.id, [color, text, edge] = r.over > 0 ? look.late : r.stop.done ? look.done : r.stop === nx ? look.next : look.pin(walk[i]);
    return { at: pts[i], n: i + 1, name: r.stop.name, on, top: on || r.stop === nx, color, text, edge, face: look.face, sign: look.sign, click: () => { tip = null; if (phone.matches) { peek = r.stop.id; draw(); } else goto(r.stop.id); } }; });
  const pt = r => ({ lat: r.stop.lat, lng: r.stop.lng }), legs = p.run.slice(1).map((r, i) => ({ a: pt(p.run[i]), b: pt(r), faint: r.stop.done, ...look.leg(r.leg.mode === 'walk', walk[p.rows.findIndex(x => x.stop === r.stop)]) }));
  map(pins, legs, fit ? { top: phone.matches ? 76 : 40, left: 32, right: 32, bottom: 40 } : null);
}
function drawLooks() {
  $('looks').innerHTML = Look.list.map(([k, n]) => `<label class="look"><input type="radio" name="look" value="${k}"${k === Look.id ? ' checked' : ''}>${Look.scene(k)}<span>${n}</span></label>`).join(''); lookIcon();
}
const lookIcon = () => { $('look-icon').src = Look.icon(); };
Look.onchange(() => { lookIcon(); map?.look?.(); if (S) draw(); });
function goto(id) { tip = null; openId = id; editing = false; peek = null; draw(); $('o-' + id)?.scrollIntoView({ block: 'center' }); }
function mapSize(full) { document.body.classList.toggle('full', full); $('grab').setAttribute('aria-label', full ? 'Show the list' : 'Show more of the map'); scrollTo(0, 0); frame = ''; setTimeout(() => S && drawMap(plans[day]), 60); }
const clicked = (lat, lng) => { if (!picking) return; const s = S.stops.find(x => x.id === picking); picking = null; if (s) change(() => Object.assign(s.own, { lat: +lat.toFixed(6), lng: +lng.toFixed(6), pin: 'y' })); };
async function startMap(key) {
  try { map = await RouteMap({ box: $('map'), key, tapped: clicked, refused: () => say('Google refused the map key. Check that Maps JavaScript API is on and that the key allows this site’s address.') }); frame = ''; drawMap(plans[day]); }
  catch (e) { $('map').textContent = 'The map didn’t load. The route still works.'; }
}

// ---- Google's hours and positions, through the server
const WHY = { cap: 'This month’s Google lookups are used up, so this route stays as it is. Lookups start again next month.', google_refused: 'Google refused the lookup. Check that Places API (New) is on and that the server key allows it.', google_busy: 'Google is busy. Try again in a minute.', offline: 'No connection, so this route stays as it is.' };
const why = e => WHY[e] || 'Google’s hours aren’t available right now, so this route stays as it is.';
let busy = '';
const unlinked = () => act(day).filter(s => !s.gid && !s.nog && !s.done && !s.out);
function drawGoogle() {
  const n = google ? unlinked().length : 0, l = google ? act(day).filter(s => s.gid && !s.out) : [], lack = held(day) && !l.some(pending);
  $('goog').innerHTML = !google ? '' : busy ? esc(busy) : (n ? `<button id="b-link"${left ? '' : ' disabled'}>Get Google hours for ${n} shop${n > 1 ? 's' : ''}</button>${left || lack ? '' : esc(WHY.cap)}` : '')
    + (lack ? `<span id="lack">Hours for ${lacking(l)} aren’t confirmed. ${esc(why(failed.get(l.find(unsure).gid)))}</span><button id="b-hours">Try again</button>` : '');
  const at = Math.min(...l.map(s => G.get(s.gid)?.at || Infinity)), t = new Date(at); $('credit').innerHTML = l.some(s => G.has(s.gid)) ? 'Hours from Google Maps' + (at < Infinity ? `, checked ${t.toDateString() === new Date().toDateString() ? 'at' : 'yesterday at'} ${hhmm(t.getHours() * 60 + t.getMinutes())}` : '') + (lack || busy ? '' : ' <button id="b-hours">Refresh hours</button>') : '';
}
// After new facts arrive: re-plan if they matter, save only a real change
function settle(may) { const was = JSON.stringify(pack()); apply(); rehome(); optimise(false, may); if (JSON.stringify(pack()) !== was) save(); redraw(); sharing.soon(); }
const PASSING = ['offline', 'google_busy', 'google_unreachable']; // worth asking again the next time you look
// Fetch what Google knows about the linked shops on these days. `again` asks even for those already here. Each shop is one lookup, unless the server still remembers it. Returns what went wrong, or ''.
async function hours(days, { again = false, may } = {}) {
  let wrong = ''; if (!google) return wrong;
  for (const d of days) {
    const ids = [...new Set(act(d).filter(s => s.gid && !s.out).map(s => s.gid))].filter(id => again || !G.has(id) && (!failed.has(id) || PASSING.includes(failed.get(id)))); if (!ids.length) continue;
    busy = 'Getting hours from Google…'; drawGoogle(); drawLost(); const mine = S; let code;
    try { const r = await api('places/details', 'POST', { ids, ...(again && { fresh: true }) }); r.places.forEach(p => G.set(p.id, p)); left = r.left; code = r.error; }
    catch (e) { if (e.status === 401) { busy = ''; login(); return e.code; } code = e.code; }
    busy = ''; if (code) wrong = code; ids.forEach(id => { if (G.has(id)) failed.delete(id); else failed.set(id, code || 'gone'); });
    if (mine !== S) { if (S) show(); return wrong; } settle(may); drawGoogle(); drawLost(); if (code && (again || !held(day))) say(why(code)); // the day's own note says it otherwise
  }
  socials(); return wrong;
}
const show = async () => { await hours([day]); await seek([day]); }; // only the day on screen: opening every day each time would use up the month's lookups
// Shops from your list that were never matched to Google, say because there was no signal when they came in. One that Google doesn't know is looked for once.
async function seek(days) {
  if (!google || !left || busy || !S) return; const l = days.flatMap(act).filter(s => s.lk && !s.gid && !s.nog && !s.sought && going(s)); if (l.length) await link(l);
}
async function again() { if (busy) return; const n = undo.length; if (!await hours([day], { again: true }) && S && undo.length === n) brief('Hours are up to date.'); }
const looked = new Set();
async function socials() { // Google doesn't know a shop's Instagram, so the server looks for it on the shop's own website
  const ids = [...G.values()].filter(g => g.web && !g.insta && !looked.has(g.id)).map(g => g.id).slice(0, 100); if (!ids.length) return; ids.forEach(id => looked.add(id));
  try { const { insta } = await api('places/insta', 'POST', { ids }); for (const id in insta) if (G.has(id)) G.get(id).insta = insta[id]; if (Object.keys(insta).length && S) redraw(); } catch (e) { } // it's an extra: say nothing
  socials();
}
async function link(list) { // match shops to Google places
  const mine = trip, found = [], tried = []; let error = ''; while (busy) await pause(200); if (mine !== trip) return; // hours may be loading: wait for them, or these shops would be forgotten
  list = list.map(s => S.stops.find(x => x.id === s.id)).filter(s => s && !s.gid && !s.nog); if (!list.length) return;
  for (const [i, s] of list.entries()) {
    busy = `Finding ${i + 1} of ${list.length} on Google: ${s.name}`; drawGoogle(); drawLost();
    const near = placed(s) ? s : S.stops.find(x => x !== s && placed(x)), at = near && { lat: near.lat, lng: near.lng };
    try { let r = await api('places/find', 'POST', { q: s.q, near: at });
      if (s.lk && placed(s)) { const off = p => !p || p.lat == null || Route.metres(p, s) > 120; if (off(r.place) && s.q !== s.name) r = await api('places/find', 'POST', { q: s.name, near: at }); if (off(r.place)) r.place = null; } // somewhere else: not this shop
      left = r.left; if (r.place) { G.set(r.place.id, r.place); found.push([s.id, r.place.id]); } tried.push(s.id); }
    catch (e) { if (e.status === 401) { login(); } if (e.code === 'cap') left = 0; error = e.code; if (e.code !== 'gone') break; tried.push(s.id); }
    if (mine !== trip) return void (busy = '');
  }
  busy = ''; socials(); S.stops.forEach(s => { if (tried.includes(s.id)) s.sought = true; }); if (tried.length) save(); if (found.length) change(() => found.forEach(([id, gid]) => { const s = S.stops.find(x => x.id === id); if (s) s.gid = gid; })); else { drawGoogle(); drawLost(); }
  say((error ? why(error) + ' ' : '') + `Matched ${found.length} of ${list.length}. Open a shop to check Google has the right one.`);
}

// ---- your dates and free hours
let draft = null;
const addDays = (iso, n) => { const x = new Date(iso + 'T12:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA'); };
// Dates only ever run forward: a day without one, or not after the day before it, takes the next date
const inOrder = l => { for (let i = 1; i < l.length; i++) if (l[i - 1].date && !(l[i].date > l[i - 1].date)) l[i].date = addDays(l[i - 1].date, 1); return l; };
const nextDay = l => { const z = l[l.length - 1]; return { was: null, start: z.start, end: z.end, off: false, date: z.date ? addDays(z.date, 1) : null }; };
function openPlan(add) {
  document.querySelectorAll('dialog[open]:not(#login)').forEach(d => d.close());
  draft = S.days.map((D, i) => ({ was: i, start: D.start, end: D.end, off: !!D.off, date: D.date || null }));
  const k = draft.findIndex(D => D.date); for (let i = k - 1; i >= 0; i--) draft[i].date = addDays(draft[k].date, i - k); inOrder(draft); if (add === true) draft.push(nextDay(draft));
  $('p-from').value = hhmm(draft[0].start); $('p-to').value = hhmm(draft[0].end); $('p-msg').textContent = ''; drawPlan(); $('plan').showModal(); if (add === true) $('p-days').lastElementChild.scrollIntoView({ block: 'nearest' });
}
function drawPlan() {
  const set = (id, v) => { const x = $(id); if (x && x !== document.activeElement) x.value = v; }; set('p-date', draft[0].date || ''); set('p-n', draft.length);
  if (typing($('p-days'))) return draft.forEach((D, i) => { set('p-d' + i, D.date || ''); set('p-s' + i, hhmm(D.start)); set('p-e' + i, hhmm(D.end)); });
  $('p-days').innerHTML = draft.map((D, i) => { const n = 'Day ' + (i + 1), f = (k, id, type, v, l) => `<input type="${type}" id="p-${id}${i}" data-i="${i}" data-f="${k}" aria-label="${n}, ${l}" value="${v}">`;
    return `<li><input type="checkbox" id="p-f${i}" data-i="${i}" data-f="on" aria-label="Free on ${n}"${D.off ? '' : ' checked'}><label for="p-f${i}">${D.date ? esc(shortDay(D.date)) : n}</label>${D.date ? f('date', 'd', 'date', D.date, 'date') : '<span></span>'}${draft.length > 1 ? `<button type="button" data-drop="${i}" aria-label="Remove ${n}">Remove</button>` : '<span></span>'}
      ${D.off ? '<span class="sub times">Day off</span>' : `<span class="times">${f('start', 's', 'time', hhmm(D.start), 'from')}<span>to</span>${f('end', 'e', 'time', hhmm(D.end), 'until')}</span>`}</li>`; }).join('');
}
function planEdit(e) {
  const t = e.target, i = +t.dataset.i, D = draft[i], v = t.value; $('p-msg').textContent = '';
  if (t.id === 'p-n') { const n = Math.min(21, Math.max(1, Math.round(+v) || 1)); t.value = n; while (draft.length < n) draft.push(nextDay(draft)); draft.length = n; }
  else if (t.id === 'p-date') { const by = v && draft[0].date ? Math.round((new Date(v + 'T12:00') - new Date(draft[0].date + 'T12:00')) / 864e5) : 0; draft.forEach((x, j) => x.date = !v ? null : j && x.date ? addDays(x.date, by) : j ? null : v); inOrder(draft); }
  else if (t.id === 'p-from' || t.id === 'p-to') { const m = mins(v); if (m != null) draft.forEach(x => x[t.id === 'p-from' ? 'start' : 'end'] = m); }
  else if (t.dataset.f === 'on') D.off = !t.checked;
  else if (t.dataset.f === 'date') { if (!v || i && v <= draft[i - 1].date) { $('p-msg').textContent = i ? `Day ${i + 1} has to come after ${longDay(draft[i - 1].date)}.` : ''; t.value = D.date; } else { D.date = v; inOrder(draft); } }
  else if (D) { const m = mins(v); if (m != null) D[t.dataset.f] = m; }
  drawPlan(); if (t.dataset.f === 'on') $(t.id)?.focus({ preventScroll: true });
}
async function submitPlan(e) {
  e.preventDefault(); const bad = m => { $('p-msg').textContent = m; };
  if (draft.some(D => !D.off && D.end <= D.start)) return bad('Each day has to end after it starts.');
  if (!draft.some(D => !D.off && !over(D))) return bad(draft.every(over) ? 'Those dates are already over.' : 'Keep at least one day free.');
  const to = new Map(draft.map((D, i) => [D.was, i])), lost = S.stops.find(s => s.done && !to.has(s.day)); if (lost) return bad(`You’ve already ticked ${lost.name} on ${dayName(lost.day)}, so that day has to stay.`);
  $('plan').close(); const was = { days: S.days, order: S.order, orig: S.orig };
  change(() => {
    S.days = draft.map((D, i) => { const o = was.days[D.was] || newDay(i + 1); return { ...o, name: 'Day ' + (i + 1), start: D.start, end: D.end, off: D.off || undefined, date: D.date, at: o.date === D.date ? o.at : null }; });
    S.order = draft.map(D => was.order[D.was]?.slice() || []); S.orig = draft.map(D => was.orig[D.was]?.slice() || []);
    S.stops.forEach(s => { if (!to.has(s.day)) s.stay = false; s.day = to.get(s.day) ?? Math.min(s.day, draft.length - 1); }); retry(); day = Math.max(0, S.days.findIndex((_, d) => free(d))); openId = peek = null;
  }, 'keep');
  await planDays();
}
function replan() { // share everything still to visit out again over the free days
  if (!S.days.some((_, d) => free(d))) return say('None of your days are free or still to come.', [['Set dates', openPlan]]);
  change(() => { openId = peek = null; }, 'keep'); return planDays();
}
async function planDays(guess) {
  const mine = trip; say('Planning your days…'); while (busy) await pause(200); if (mine !== trip) return; if (!guess) { retry(); const all = S.days.map((_, d) => d); await seek(all); if (mine !== trip) return; await hours(all); } if (mine !== trip) return;
  if (!guess && S.stops.some(s => going(s) && unsure(s))) return say(`Google’s hours for ${lacking(S.stops)} aren’t available, so your shops stay where they were.`, [['Re-plan anyway', () => planDays(true)]]);
  S.days.forEach(D => { D.first = null; D.manual = false; }); S.stops.forEach(s => { s.drop = null; }); kept.clear(); apply(); optimise(true, [], guess); S.orig = S.order.map(o => o.slice()); save(); draw(); wantRoads();
  const late = plans.map((p, d) => [d, Math.max(p.rows.some(r => !r.stop.done) ? p.finish - S.days[d].end : 0, p.late ? 1 : 0)]).filter(x => x[1] > 1 || plans[x[0]].late), n = S.stops.filter(s => !s.done && placed(s) && !s.shut).length, used = plans.filter(p => p.rows.some(r => !r.stop.done)).length;
  const shut = S.stops.filter(s => s.dayOff && !s.done && !s.out).map(s => s.name);
  (late.length || shut.length ? say : brief)(`Planned ${count(n, n === 1 ? 'shop' : 'shops')} over ${count(used, used === 1 ? 'day' : 'days')}.` + (late.length ? ` That’s more than fits: ${late.map(([d]) => dayName(d)).join(', ')} ${late.length > 1 ? 'run' : 'runs'} over. Add a day, free up more time, or mark some shops optional.` : '') + (shut.length ? ` Closed on every day you’re free: ${shut.join(', ')}.` : ''));
}

// ---- following a shared Google Maps list. S.list remembers every place already dealt with (`known`: its key and note), so only news is reported.
const LISTWHY = { list_gone: 'Google Maps doesn’t show this list any more. Check that it’s still shared.', list_unreadable: 'Google changed how lists work, so this app can’t read yours right now. Your routes are untouched.', list_unreachable: 'Couldn’t reach Google Maps. Try again in a minute.', not_a_list: 'That link isn’t a shared Google Maps list.', offline: 'No connection, so your list couldn’t be checked.' };
const FAR = 30000, norm = s => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '');
let seen = null, checking = false; // the list as Google shows it now
const mid = l => { const m = k => { const v = l.map(x => x[k]).sort((a, b) => a - b); return v[v.length >> 1]; }; return l.length ? { lat: m('lat'), lng: m('lng') } : null; };
function news() {
  if (!S?.list || !seen || seen.id !== S.list.id) return null;
  const now = new Map(seen.places.map(p => [p.key, p])), added = [...now.values()].filter(p => !(p.key in S.list.known)), gone = seen.whole ? S.stops.filter(s => s.lk && !now.has(s.lk)) : [];
  return added.length || gone.length ? { added, gone } : null;
}
const sameShop = p => { const a = norm(p.name); return S.stops.find(x => !x.lk && (norm(x.name) === a || placed(x) && Route.metres(x, p) < 150 && norm(x.name) && (a.includes(norm(x.name)) || norm(x.name).includes(a)))); };
// Shops that lost their tie to the list (an older copy of this page, left open, could drop it) get it back, along with their notes
function retie(v) {
  const tied = new Set(S.stops.map(s => s.lk)); let n = 0;
  for (const p of v.places) { if (tied.has(p.key) || !(p.key in S.list.known)) continue; const s = sameShop(p); if (!s) continue; s.lk = p.key; n++; if (!s.ownNote && (!s.note || s.note === S.list.known[p.key])) s.note = p.note || null; }
  return n;
}
async function checkList(fresh) {
  if (!S?.list || checking || !$('changes') || $('changes').open) return; const mine = trip, id = S.list.id; checking = true; drawFollow();
  try {
    const v = await api('list', 'POST', { id, fresh }); if (mine !== trip || S?.list?.id !== id) return; seen = { ...v, at: new Date() };
    // notes changed on Google Maps carry over by themselves, unless you wrote your own here
    const tied = retie(v), turned = v.places.filter(p => p.key in S.list.known && S.list.known[p.key] !== p.note);
    if (tied || turned.length || S.list.name !== v.name) { S.list = { ...S.list, name: v.name, known: { ...S.list.known, ...Object.fromEntries(turned.map(p => [p.key, p.note])) } };
      turned.forEach(p => { const s = S.stops.find(x => x.lk === p.key); if (s && !s.ownNote) s.note = p.note || null; }); save(); redraw(); }
  } catch (e) { if (mine === trip) { if (e.status === 401) login(); else seen = { ...(seen?.id === id ? seen : { id, places: [], whole: false, none: true }), error: LISTWHY[e.code] || LISTWHY.list_unreachable, code: e.code }; } }
  finally { checking = false; drawFollow(); }
}
const count = (n, w) => n + ' ' + w;
function drawFollow() {
  const n = seen?.none ? null : news(), L = S.list, lost = L && seen?.id === L.id && seen.code === 'list_gone';
  $('listbar').innerHTML = n ? `<span><b>Your Google Maps list changed.</b> ${[n.added.length && count(n.added.length, 'new'), n.gone.length && count(n.gone.length, 'removed')].filter(Boolean).join(', ')}.</span><button id="b-news">Review</button>` : lost ? `<span>${esc(seen.error)}</span><button id="b-stoplist">OK, stop checking</button>` : '';
  const t = checking ? 'Checking…' : seen?.id === L?.id && seen?.error ? seen.error : n ? 'It has changes to review.' : seen?.id === L?.id && seen?.at ? `Up to date, checked at ${hhmm(seen.at.getHours() * 60 + seen.at.getMinutes())}.` : 'Not checked yet.';
  if (!$('listbox').contains(document.activeElement) || L) $('listbox').innerHTML = L ? `<p><b>${esc(L.name)}</b><span class="sub">${esc(t)}</span></p><div class="acts">${n ? '<button id="b-news2" class="main">Review changes</button>' : `<button id="b-check"${checking ? ' disabled' : ''}>Check now</button>`}<a class="go" target="_blank" rel="noopener" href="https://www.google.com/maps/placelists/list/${encodeURIComponent(L.id)}">Open list</a><button id="b-unfollow">Stop following</button></div>`
    : '<p class="sub">Plan this trip from a shared list, and hear about it when the list changes.</p><form id="follow" class="inline"><label for="f-link">Link to the list<input id="f-link" type="url" inputmode="url" placeholder="https://maps.app.goo.gl/…" autocomplete="off"></label><button type="submit">Follow</button></form><p id="f-msg" class="sub warn"></p>';
}
async function follow(link) { // returns what went wrong, or nothing
  const mine = trip; let v; try { v = await api('list', 'POST', { link, fresh: true }); } catch (e) { return e.status === 401 ? 'Sign in again first.' : LISTWHY[e.code] || LISTWHY.list_unreachable; }
  if (mine !== trip) return; if (!v.places.length) return 'That list has no places in it yet.';
  change(() => { // shops already here that are on the list are matched up, not added twice
    S.list = { id: v.id, name: v.name, known: {} }; S.stops.forEach(s => s.lk = null);
    for (const p of v.places) { const s = sameShop(p); if (s) { s.lk = p.key; S.list.known[p.key] = p.note; if (!s.note && p.note) s.note = p.note; } }
    if (S.name === 'My trip' && !S.stops.length) S.name = v.name.slice(0, 60);
  }, 'keep');
  seen = { ...v, at: new Date() }; draw(); document.querySelectorAll('dialog[open]').forEach(d => d.close()); if (news()) review(); else say('Following your list. It matches this trip already.');
}
let offer = null;
function review() {
  const n = news(); if (!n) return; offer = n; const first = !S.stops.length, c = mid(first ? n.added : S.stops.filter(placed)); $('menu').close();
  const item = (k, i, on, name, sub) => `<label class="check"><input type="checkbox" id="ch-${k}${i}" data-k="${k}" data-i="${i}"${on ? ' checked' : ''}><span><b>${esc(name)}</b>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</span></label>`;
  const add = n.added.map((p, i) => { const far = c ? Route.metres(p, c) : 0, by = !first && far < FAR && home(p); return [far >= FAR, item('a', i, far < FAR, p.name, [far >= FAR ? `${Math.round(far / 1000)} km from the rest` : by ? [dayName(by.day), by.area].filter(Boolean).join(', ') : '', p.note && `“${p.note}”`].filter(Boolean).join(' · '))]; });
  $('ch-h').textContent = first ? 'Plan from your list' : 'Your list changed'; $('ch-go').textContent = first ? 'Next: your dates' : 'Update routes';
  $('ch-body').innerHTML = (add.length ? `<h3>${first ? 'Places' : 'New'}</h3>${add.sort((a, b) => a[0] - b[0]).map(x => x[1]).join('')}` : '') + (n.gone.length ? `<h3>No longer on the list: take off the route</h3>${n.gone.map((s, i) => item('g', i, !s.done, s.name, s.done ? 'You’ve already been' : dayName(s.day))).join('')}` : '');
  $('ch-note').textContent = add.length ? 'Places you leave unticked are kept under “Not going”, so you can put them back later.' : 'Shops you leave unticked stay on the route.'; $('changes').showModal();
}
// Where a new shop belongs: with its nearest neighbour, on a day that isn't over
function home(p) {
  const open = S.days.map((D, d) => !(D.date && D.date < today()) && (!act(d).length || act(d).some(s => !s.done))), l = S.stops.filter(s => placed(s) && open[s.day]), near = l.sort((a, b) => Route.metres(a, p) - Route.metres(b, p))[0];
  return { near, day: near ? near.day : Math.max(0, open.indexOf(true)), area: near && Route.metres(near, p) < 800 && near.area || /([^,\d]+) District\b/.exec(p.addr)?.[1].trim() || null };
}
// Splits a new trip into days: one route through everything, cut near even lengths where the gap between shops is widest
function splitDays(stops, k) {
  const o = Route.solve([{ start: 0, end: 1e6, first: null, stops: stops.map(s => ({ ...s, open: 0, close: 1e6, ref: s })) }], S.set, []).orders[0], cuts = [0], n = o.length;
  for (let i = 1; i < k; i++) { const c = Math.round(i * n / k), w = Math.floor(n / k / 5); let b = c, g = -1; for (let j = Math.max(cuts[i - 1] + 1, c - w); j <= Math.min(n - 1, c + w); j++) { const m = Route.metres(o[j - 1], o[j]); if (m > g) { g = m; b = j; } } cuts.push(b); }
  o.forEach((x, i) => x.ref.day = cuts.filter(c => c <= i).length - 1);
}
function applyNews() {
  const n = offer, on = (k, i) => $(`ch-${k}${i}`).checked, first = !S.stops.length, fresh = []; $('changes').close(); if (!n) return; offer = null;
  const goneOn = n.gone.map((_, i) => on('g', i)), addOn = n.added.map((_, i) => on('a', i));
  change(() => {
    const known = { ...S.list.known }; S.list = { ...S.list, known };
    n.gone.forEach((g, i) => { const s = S.stops.find(x => x.id === g.id); delete known[g.lk]; if (!s) return; if (!goneOn[i]) { s.lk = null; return; } S.stops = S.stops.filter(x => x !== s); S.days.forEach(d => { if (d.first === s.id) d.first = null; }); });
    n.added.forEach((p, i) => { known[p.key] = p.note;
      const h = home(p), a = h.near?.own.src === 'assumed' ? h.near.own : { open: 600, close: 1260 };
      fresh.push({ id: uid(), name: p.name, addr: p.addr, q: p.addr ? p.name + ', ' + p.addr : p.name, lk: p.key, note: p.note || null, area: h.area, day: h.day, dwell: h.near?.dwell ?? 15, opt: false, done: false, out: addOn[i] ? null : NOPE, own: { lat: p.lat, lng: p.lng, pin: 'h', open: a.open, close: a.close, src: 'assumed' } }); });
    const going = fresh.filter(s => !s.out);
    if (first && fresh.length) { const c = Math.max(1, Math.ceil(going.length / 18)); while (S.days.length < c) S.days.push(newDay(S.days.length + 1)); S.days.length = c; S.order = S.days.map(() => []); fresh.forEach(s => Object.assign(s, s.own)); if (going.length) splitDays(going, c); fresh.forEach(s => { if (s.out) s.day = 0; }); S.orig = S.days.map(() => []); }
    S.stops.push(...fresh); fresh.forEach(s => S.orig[s.day].push(s.id)); retry(); day = first ? 0 : fresh.length ? fresh[0].day : day; openId = peek = null;
  }, 'force', fresh);
  const did = [addOn.filter(Boolean).length && 'added ' + addOn.filter(Boolean).length, goneOn.filter(Boolean).length && 'removed ' + goneOn.filter(Boolean).length].filter(Boolean).join(' and '); say(did ? `Routes updated: ${did}.` : 'Your routes stay as they are.');
  if (first && fresh.length) openPlan();
  const ids = new Set(fresh.filter(s => !s.out).map(s => s.id)), then = () => show();
  if (ids.size && google && left) link(S.stops.filter(s => ids.has(s.id))).then(then); else then();
}

// ---- live lookups: addresses from OpenStreetMap's Nominatim, road times from OSRM
const getJson = async u => { const r = await fetch(u, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw Error(r.status); return r.json(); };
const pause = ms => new Promise(f => setTimeout(f, ms));
async function lookup(q, near) {
  const p = new URLSearchParams({ q, format: 'jsonv2', limit: 1, addressdetails: 1, extratags: 1 });
  if (near) { p.set('viewbox', [near.lng - .3, near.lat + .3, near.lng + .3, near.lat - .3].join()); p.set('bounded', 1); }
  return (await getJson('https://nominatim.openstreetmap.org/search?' + p))[0];
}
let finding = false;
async function find() {
  if (finding) return; finding = true; drawLost();
  const l = act(day).filter(s => !placed(s)), near = S.stops.find(placed), hits = []; let failed = false;
  for (const [i, s] of l.entries()) {
    say(`Looking up ${i + 1} of ${l.length}: ${s.name}`);
    const street = /\b\d+[A-Za-z]?\s+\D.*/.exec(s.q)?.[0]; // the address without the shop's name
    try {
      for (const q of new Set([s.q, street].filter(Boolean))) {
        const h = await lookup(q, near); await pause(1100); // the service allows one request a second
        if (h) { hits.push([s.id, h]); break; }
      }
    } catch (e) { failed = true; break; }
  }
  finding = false;
  if (hits.length) change(() => hits.forEach(([id, h]) => { const s = S.stops.find(x => x.id === id); if (!s || placed(s)) return;
    Object.assign(s.own, { lat: +h.lat, lng: +h.lon, pin: h.address?.house_number ? 'h' : 'a' }); if (!s.addr) s.addr = h.display_name.split(', ').slice(0, 3).join(', ');
    const o = /^(?:Mo-Su\s+)?(\d\d:\d\d)-(\d\d:\d\d)$/.exec(h.extratags?.opening_hours || ''); // only hours that are the same every day
    if (o && s.own.src === 'assumed' && mins(o[2]) > mins(o[1])) Object.assign(s.own, { open: mins(o[1]), close: mins(o[2]), src: 'lookup' }); }));
  else drawLost();
  say(failed ? 'The address lookup isn’t answering. Try again later, or place shops by hand.' : `Placed ${hits.length} of ${l.length}. ${hits.length < l.length ? 'Place the rest by hand. ' : ''}Check new pins on the map.`);
}
let roadTimer, roadTried = '';
function wantRoads() { clearTimeout(roadTimer); roadTimer = setTimeout(getRoads, 800); }
async function getRoads() {
  if (S.set.mode === 'transit') return; const mine = S;
  const pts = S.stops.filter(s => s.own.lat != null && !s.out).map(s => ({ lat: s.own.lat, lng: s.own.lng, day: s.day })), key = pts.map(s => s.lat + ',' + s.lng).sort().join(';');
  const missing = S.days.some((_, d) => { const l = pts.filter(s => s.day === d || S.set.cross); return l.some(a => l.some(b => Route.roadSecs(a, b, roads) == null)); });
  if (!missing || pts.length < 2 || pts.length > 100 || key === roadTried) return; roadTried = key; // the service takes 100 places at most
  try {
    const j = await getJson(`https://router.project-osrm.org/table/v1/driving/${pts.map(s => s.lng + ',' + s.lat).join(';')}?annotations=duration`);
    if (j.code !== 'Ok' || mine !== S && mine.name !== S.name) return; roads = [Route.table(pts, j.durations)];
    try { localStorage.setItem(lk('-roads'), JSON.stringify({ pts: pts.map(({ lat, lng }) => ({ lat, lng })), dur: j.durations })); } catch (e) { }
    settle();
  } catch (e) { } // straight-line estimates stay in use
}
const redraw = () => { if (!document.activeElement?.closest?.('.edit,dialog:not(#share)')) draw(); };

// ---- importing and copying
function bring(text, how) {
  const got = Route.parse(text); if (!got.length) return false;
  const old = new Map(); S.stops.forEach(s => old.set(s.q.toLowerCase(), s));
  const make = (g, d) => { const e = old.get(g.q.toLowerCase()), s = { id: uid(), addr: e?.addr || '', gid: e?.gid, nog: e?.nog, web: e?.web, insta: e?.insta, dwell: e?.dwell ?? 12, done: false }, w = { lat: null, lng: null, pin: null, open: 600, close: 1260, src: 'assumed', ...e?.own }; s.own = w;
    Object.assign(s, { name: g.name, q: g.q, opt: g.opt, day: d }); if (g.lat != null) Object.assign(w, { lat: g.lat, lng: g.lng, pin: 'y' });
    if (g.open != null) { w.open = g.open; w.src = 'plan'; } if (g.close != null) { w.close = g.close; w.src = 'plan'; } if (w.close <= w.open) w.close = Math.min(DAY - 1, w.open + 60); return s; };
  change(() => {
    if (how === 'add') { const n = got.flatMap(g => g.stops).map(g => make(g, day)); S.stops.push(...n); S.orig[day].push(...n.map(s => s.id)); return; }
    S.stops = []; S.days = []; S.orig = [];
    got.forEach((g, d) => { const n = g.stops.map(x => make(x, d)); S.stops.push(...n); S.orig.push(n.map(s => s.id));
      const f = g.firstHint && n.find(s => s.name.toLowerCase() === g.firstHint.toLowerCase()); S.days.push({ ...newDay(d + 1), name: g.name, start: g.start ?? 600, first: f ? f.id : null }); });
    S.order = S.orig.map(x => x.slice()); retry(); day = 0; openId = null;
  }, 'force');
  show(); return true;
}
// Share: share.js draws the dialog and sends the times shown here to the server for anyone with a link
const hoursFor = async d => { while (busy) await pause(200); const l = (d == null ? S.days.map((_, k) => k) : [d]).filter(held); if (l.length) await hours(l); }; // what's shared needs real hours: one day's, or all of them
const sharing = Sharing({ $, esc, api, hhmm, longDay, count, now: () => S && { trip, day, name: S.name, rev, days: S.days, unsure: S.days.map((_, d) => d).filter(held), busy: dirty || !!writing || asking || !!busy || !rev, plans: S.days.map((_, d) => evalDay(d)) },
  hoursFor, safe: async d => { await hoursFor(d); if (!rev) dirty = true; clearTimeout(timer); await push(); return !dirty; } });

// ---- trips
async function go(id) { // open another trip, once this one's changes are safe
  if (asking) return say2('Choose which version of this trip to keep first.');
  if (S && id !== trip) { clearTimeout(timer); await push(); if (asking) return; keepLocal(); }
  trip = id; sharing.links([]); undo = []; seen = offer = null; openId = peek = picking = null; editing = false; retry(); roads = []; roadTried = ''; saidOffline = false; clearTimeout(roadTimer); say(''); await load();
}
const say2 = t => { document.querySelectorAll('dialog[open]:not(#login)').forEach(d => d.close()); say(t); };
function drawTrips() { $('trip-list').innerHTML = [...trips].sort((a, b) => b.at - a.at).map(t => `<li><button data-trip="${esc(t.id)}" aria-current="${t.id === trip}"><b>${esc(t.id === trip ? S.name : t.name)}</b><span class="sub">${t.id === trip ? S.stops.length : t.shops} shops${t.id === trip ? ', open now' : ''}</span></button></li>`).join(''); $('trip-name').value = S.name; $('b-deltrip').hidden = trips.length < 2; }
async function newTrip(name) {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'trip', id = trips.some(t => t.id === base) || base === 'first' ? base + '-' + Math.random().toString(36).slice(2, 6) : base;
  try { await api('plan?trip=' + id, 'PUT', { base: 0, plan: fresh(name) }); } catch (e) { return say2(e.status === 401 ? 'Sign in again first.' : 'Couldn’t make the trip. Check your connection and try again.'); }
  $('trips').close(); await go(id);
}
async function deleteTrip() {
  if (!confirm(`Delete “${S.name}” and its ${S.stops.length} shops?`)) return;
  const gone = trip; clearTimeout(timer); if (writing) await writing;
  try { await api('plan?trip=' + gone, 'DELETE'); } catch (e) { return say2('Couldn’t delete the trip. Try again when you have a connection.'); }
  localStorage.removeItem(lk()); localStorage.removeItem(lk('-roads')); localStorage.removeItem(lk('-undo')); S = null; $('trips').close(); await go(trips.find(t => t.id !== gone)?.id || 'first');
}

// Ticking a shop. On the day itself the rest is planned from the time on your phone.
function visit(id, on) { change(() => { const s = S.stops.find(x => x.id === id); s.done = on; s.doneAt = on ? Date.now() : null; s.skip = false; peek = null; leftAt(day); }); }
function leftAt(d) { const D = S.days[d], t = new Date(visited(d).pop()?.doneAt || 0); D.at = D.date === today() && t.toLocaleDateString('en-CA') === D.date ? t.getHours() * 60 + t.getMinutes() : null; }
function wire() {
  drag = Drag($('list'), { edges: () => [Math.max(0, document.querySelector('.stick').getBoundingClientRect().bottom), $('next').hidden ? innerHeight : $('next').getBoundingClientRect().top], along, drop: (ids, before) => { if (ids) place(ids, before); else if (late) draw(); late = false; } });
  $('list').addEventListener('keydown', e => { const g = e.target.closest('.grip'), by = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (!g || !by) return; e.preventDefault(); shift(g.closest('[data-row]').dataset.row, by); $(g.id)?.focus(); });
  document.querySelectorAll('dialog:not(#login)').forEach(d => d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); }));
  $('btn-trip').onclick = () => { drawTrips(); $('trips').showModal(); }; $('btn-menu').onclick = () => { drawLooks(); $('menu').showModal(); }; $('looks').onchange = e => Look.set(e.target.value); $('btn-day').onclick = () => { $('d-msg').textContent = ''; $('dayd').showModal(); }; $('when').onclick = e => { if (e.target.id === 'b-when') openPlan(); }; $('pl').onsubmit = submitPlan; $('pl').addEventListener('change', planEdit); $('pl').addEventListener('click', e => { if (e.target.id === 'p-add') { draft.push(nextDay(draft)); drawPlan(); } const x = e.target.dataset?.drop; if (x != null) { draft.splice(+x, 1); $('p-msg').textContent = ''; drawPlan(); } }); $('p-days').addEventListener('focusout', () => setTimeout(() => $('plan').open && drawPlan()));
  $('trip-list').onclick = e => { const b = e.target.closest('[data-trip]'); if (b) { $('trips').close(); if (b.dataset.trip !== trip) go(b.dataset.trip); } };
  $('trip-new').onsubmit = e => { e.preventDefault(); const v = $('new-name').value.trim(); if (v) { $('new-name').value = ''; newTrip(v); } };
  $('trip-name').onchange = e => { const v = e.target.value.trim(); if (v) change(() => S.name = v, 'keep'); drawTrips(); }; $('b-deltrip').onclick = deleteTrip;
  $('grab').onclick = () => mapSize(!document.body.classList.contains('full')); phone.addEventListener('change', () => { frame = ''; draw(); });
  $('tabs').onclick = e => { const b = e.target.closest('[data-d]'); if (b) { tip = null; day = +b.dataset.d; openId = peek = picking = null; editing = false; draw(); $('tab-' + day).focus({ preventScroll: true }); show(); return; } if (e.target.id === 'b-add') openPlan(true); };
  $('tools').onclick = e => { if (e.target.id === 'b-day') openPlan(); if (e.target.id === 'b-replan') replan(); };
  const goBack = () => { if (undo.length) { tip = null; S = JSON.parse(undo.pop()); apply(); save(); draw(); show(); } }; $('btn-undo').onclick = goBack;
  const paste = () => { $('menu').close(); $('imp-msg').textContent = ''; $('dlg').showModal(); };
  $('btn-share').onclick = sharing.open; $('btn-import').onclick = paste; $('imp-x').onclick = () => $('dlg').close();
  $('listbar').onclick = $('listbox').onclick = e => { const id = e.target.id; if (id === 'b-news' || id === 'b-news2') review(); if (id === 'b-check') checkList(true); if (id === 'b-unfollow' || id === 'b-stoplist') change(() => { S.list = null; S.stops.forEach(s => s.lk = null); }, 'keep'); };
  $('listbox').addEventListener('submit', async e => { e.preventDefault(); const v = $('f-link').value.trim(); if (!v) return; $('f-msg').textContent = 'Reading the list…'; const bad = await follow(v); if (bad && $('f-msg')) $('f-msg').textContent = bad; });
  $('ch').onsubmit = e => { e.preventDefault(); applyNews(); };
  setInterval(async () => { if (document.hidden) return; await checkList(); renew(); }, 10 * 60e3); setInterval(() => { if (!document.hidden && S && plans?.length) drawSlow(); }, 60e3);
  $('imp').onsubmit = async e => { e.preventDefault(); const only = /^(https:\/\/(?:maps\.app\.goo\.gl|www\.google\.com)\/\S+)$/.exec($('txt').value.trim())?.[1];
    if (only && !Route.coords(only)) { $('imp-msg').textContent = 'Reading the list…'; const bad = await follow(only); if (!bad) { $('txt').value = ''; return; } if (bad !== LISTWHY.not_a_list) return $('imp-msg').textContent = bad; }
    if (bring($('txt').value, e.submitter?.value || 'replace')) { $('txt').value = ''; $('dlg').close(); } else $('imp-msg').textContent = 'No shops found. Put one per line, or paste Google Maps links.'; };
  document.addEventListener('click', e => {
    const g = e.target.closest('[data-goto]'); if (g) return goto(g.dataset.goto); if (e.target.id === 'b-paste') return paste();
    const st = e.target.closest('[data-star]'); if (st) { star(st.dataset.star); $(st.id)?.focus({ preventScroll: true }); return; }
    const bk = e.target.closest('[data-back]'); if (bk) return change(() => { const x = S.stops.find(x => x.id === bk.dataset.back); x.out = x.drop = null; if (S.days[x.day]) kept.add(dayKey(x.day)); }, 'auto', [bk.dataset.back]);
    const j = e.target.closest('[data-jump]'); if (j) { day = S.stops.find(x => x.id === j.dataset.jump).day; goto(j.dataset.jump); return void show(); }
    const mv = e.target.closest('[data-move]'); if (mv) return moveTo(sorting ? along([...picked][0]) : [openId], +mv.dataset.move);
    const al = e.target.closest('[data-all]'); if (al) { const l = al.dataset.all.split(' '), on = !l.every(x => picked.has(x)); l.forEach(x => on ? picked.add(x) : picked.delete(x)); tip = null; return draw(); }
    const o = e.target.closest('[data-open]'); if (o && sorting && o.hasAttribute('aria-pressed')) { const id = o.dataset.open; picked.has(id) ? picked.delete(id) : picked.add(id); tip = null; draw(); $(o.id)?.focus({ preventScroll: true }); return; }
    if (o) { tip = null; openId = openId === o.dataset.open ? null : o.dataset.open; picking = null; editing = false; peek = null; draw(); $(o.id)?.focus({ preventScroll: true }); return; }
    if (e.target.id === 'b-sort') { sorting = true; tip = openId = peek = picking = null; editing = false; return draw(); }
    if (e.target.id === 'b-opt') return void best(); if (e.target.id === 'b-hours') return void again();
    if (e.target.id === 'b-skip') return skipSome(); if (e.target.id === 'b-keep') { kept.add(dayKey(day)); return drawSlow(); }
    if (e.target.id === 'b-now') { return change(() => S.days[day].at = nowMin(), 'force'); }
    if (e.target.id === 'b-find') return void (google && left ? link(act(day).filter(s => !placed(s))) : find());
    if (e.target.id === 'b-link') return void link(unlinked());
    const a = e.target.dataset?.act; if (!a) return; if (a === 'been') return visit(e.target.dataset.id, true); if (a === 'unpeek') { peek = null; return draw(); } if (a === 'undo') return goBack(); if (a === 'unpick') { picked.clear(); return draw(); } if (a === 'sorted') { sorting = false; tip = null; return draw(); } if (a === 'untip') { tip = null; return drawNext(plans[day]); } if (a === 'rush') return rush(e.target.dataset.id, true); if (a === 'edit') { editing = !editing; return draw(); } const s = S.stops.find(x => x.id === openId); if (!s) return;
    if (a === 'unstay') { change(() => { s.stay = false; }, 'auto', [s.id]); return; }
    if (a === 'weigh') return weigh(s.id); if (a === 'calm') return rush(s.id, false);
    if (a === 'pick') { picking = picking ? null : s.id; draw(); if (picking && phone.matches) mapSize(true); }
    if (a === 'del') change(() => { S.stops = S.stops.filter(x => x !== s); S.days.forEach(d => { if (d.first === s.id) d.first = null; }); openId = null; });
    if (a === 'all') change(() => S.stops.forEach(x => { if (x.own.src === 'assumed') Object.assign(x.own, { open: s.open, close: s.close, src: s.own.src === 'you' ? 'you' : 'assumed' }); }));
    if (a === 'out') change(() => { s.out = s.out ? null : NOPE; if (s.out) { s.star = s.rush = false; openId = null; } S.days.forEach(d => { if (d.first === s.id) d.first = null; }); });
    if (a === 'nog') change(() => { s.gid = null; s.nog = true; });
    if (a === 'ghours') change(() => { s.own.src = 'assumed'; });
    if (a === 'up' || a === 'down') shift(s.id, a === 'up' ? -1 : 1);
  });
  document.addEventListener('change', e => {
    if (!S) return;
    const t = e.target, D = S.days[day], v = mins(t.value);
    if (t.dataset.done) return visit(t.dataset.done, t.checked);
    if (t.id === 'd-date') { const before = S.days.slice(0, day).map(x => x.date).filter(Boolean).pop(), bad = t.value && before && t.value <= before; $('d-msg').textContent = bad ? `${D.name} has to come after ${longDay(before)}.` : ''; if (bad) return draw(); return change(() => { D.date = t.value || null; if (D.date) inOrder(S.days); }); }
    if (t.id === 'd-start') return v == null ? draw() : change(() => D.start = v);
    if (t.id === 'd-end') return v == null ? draw() : change(() => D.end = v);
    if (t.id === 'd-at') return v == null ? draw() : change(() => D.at = v);
    if (t.id === 'd-first') return change(() => D.first = t.value || null, 'force');
    if (t.id === 's-cross') return change(() => S.set.cross = t.checked);
    const st = { 's-traffic': 'traffic', 's-walk': 'maxWalk', 's-pickup': 'pickup', 's-mode': 'mode' }[t.id];
    if (st) return change(() => S.set[st] = st === 'mode' ? t.value : +t.value);
    const s = S.stops.find(x => x.id === openId); if (!s || !t.closest('.edit')) return;
    const f = t.id.slice(2);
    if (f === 'name' || f === 'addr') return change(() => { s[f] = t.value.trim() || s[f]; }, 'keep');
    if (f === 'open' || f === 'close') { const n = { open: s.open, close: s.close, [f]: v }; if (v == null || n.close <= n.open) { say('Closing time has to be after opening time. For a shop open past midnight, use 23:59.'); return draw(); } say(''); return change(() => Object.assign(s.own, n, { src: 'you' })); }
    if (f === 'insta' || f === 'web') { const v = ShopLinks[f](t.value); if (v === undefined) { say(f === 'insta' ? 'That isn’t an Instagram name. Type it as @shop or paste a link to the account.' : 'That isn’t a web address.'); return draw(); } say(''); return change(() => { s[f] = v; }, 'keep'); }
    if (f === 'area' || f === 'note') return change(() => { s[f] = t.value.trim() || null; if (f === 'note') s.ownNote = true; }, 'keep');
    if (f === 'dwell') return change(() => s.dwell = Math.min(600, Math.max(0, +t.value || 0)));
    if (f === 'opt') return change(() => { s.opt = t.checked; if (s.opt) s.star = s.rush = false; });
    if (f === 'pos') { const c = Route.coords(t.value); if (!c) { say('That has no coordinates in it. Short maps.app.goo.gl links don’t carry them; open the link and copy the long address, or tap the map.'); return draw(); } say(''); return change(() => Object.assign(s.own, c, { pin: 'y' })); }
  });
  $('imp-file').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return; let p; try { p = JSON.parse(await f.text()); } catch (x) { }
    if (!valid(p) || p.stops.some(s => typeof s.q !== 'string' || typeof s.id !== 'string' || !(s.day in p.days))) return $('imp-msg').textContent = 'That isn’t a plan file saved from this app.';
    undo.push(JSON.stringify(S)); S = unpack({ name: S.name, ...p }); retry(); G.clear(); day = 0; openId = null; apply(); save(); draw(); show(); wantRoads(); $('dlg').close();
  };
  $('btn-file').onclick = () => { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(pack(), null, 1)], { type: 'application/json' })), download: 'route-plan.json' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  $('btn-out').onclick = async () => { $('menu').close(); await push(); if (dirty) return say('Your last changes aren’t saved to the server yet, so you’re still signed in. Try again when you have a connection.'); const mine = Object.keys(localStorage).filter(k => k.startsWith(KEY)); if (mine.some(k => { try { return JSON.parse(localStorage[k]).dirty; } catch (e) { } })) return say('Another trip has changes that aren’t saved to the server yet. Open it while you have a connection, then sign out.');
    try { await api('logout', 'POST'); mine.forEach(k => localStorage.removeItem(k)); } catch (e) { return say('Couldn’t sign out. Try again when you have a connection.'); } location.reload(); };
  document.addEventListener('visibilitychange', refresh); addEventListener('online', refresh);
}
async function boot() {
  $('login').addEventListener('cancel', e => e.preventDefault());
  $('lf').onsubmit = async e => {
    e.preventDefault(); $('lf-msg').textContent = '';
    try { await api('login', 'POST', { password: $('pw').value }); $('pw').value = ''; $('login').close(); S ? refresh() : load(); }
    catch (x) { $('lf-msg').textContent = x.code === 'wrong_password' ? 'That’s not the password.' : x.code === 'locked' ? 'Too many tries. Wait 15 minutes.' : 'Can’t reach the server. Try again.'; }
  };
  try { trip = /^#([a-z0-9-]{1,40})$/.exec(location.hash)?.[1] || localStorage.getItem(KEY + '-trip') || 'first'; } catch (e) { }
  addEventListener('hashchange', () => { const id = location.hash.slice(1); if (S && /^[a-z0-9-]{1,40}$/.test(id) && id !== trip) go(id); });
  await load();
}
let wired = false;
async function load() {
  let here, j; const own = () => { try { here = JSON.parse(localStorage.getItem(lk())); } catch (e) { } if (!valid(here?.plan)) here = null; }; own();
  try { j = await api('plan?trip=' + trip); } catch (e) { if (e.status === 401) return login(); if (!here) return say('Can’t reach the server. Check your connection and reload.'); }
  if (j) { google = j.google; left = j.left; trips = j.trips; if (j.trip !== trip) { trip = j.trip; own(); } } sharing.links(j?.shares || []);
  try { localStorage.setItem(KEY + '-trip', trip); if (location.hash.slice(1) !== trip) history.replaceState(null, '', '#' + trip); } catch (e) { }
  try { const r = JSON.parse(localStorage.getItem(lk('-roads'))); if (r) roads = [Route.table(r.pts, r.dur)]; } catch (e) { }
  if (here && (!j || here.dirty)) { S = unpack(here.plan); rev = here.rev; dirty = here.dirty; }
  else { S = valid(j.plan) ? unpack(j.plan) : fresh(); rev = j.rev; dirty = false; }
  undo = []; try { const u = JSON.parse(localStorage.getItem(lk('-undo'))); if (u?.rev === rev && u.undo.every(x => valid(JSON.parse(x)))) undo = u.undo; } catch (e) { } // only while nothing else has changed the trip
  day = Math.max(0, S.days.findIndex(d => d.date === today())); frame = '';
  try { const [t, d] = (sessionStorage.getItem(KEY + '-day') || '').split(':'); sessionStorage.removeItem(KEY + '-day'); if (t === trip && S.days[+d]) day = +d; } catch (e) { }
  $('about').textContent = (google ? 'Hours and pins come from Google Maps. ' : '') + 'Travel times are estimates, not live traffic or timetables. Your trips are saved on this app’s server.';
  apply(); if (!wired) wire(); draw(); keepLocal();
  if (!j) say('No connection. Showing the copy on this device.'); else if (dirty) { if (j.rev === rev) push(); else conflict(j); }
  if (!wired) startMap(j?.mapsKey); wired = true; show(); wantRoads(); checkList();
}
boot();
}

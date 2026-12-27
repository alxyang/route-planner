{
const $ = id => document.getElementById(id), KEY = 'route-planner-v2', DAY = 1440, phone = matchMedia('(max-width:760px)'), night = matchMedia('(prefers-color-scheme:dark)');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const hhmm = m => { m = Math.round(m); return String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const mins = v => { const m = /^(\d+):(\d+)/.exec(v); return m ? +m[1] * 60 + +m[2] : null; };
const dur = m => { m = Math.round(m); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : ''); };
const SRC = { assumed: 'unconfirmed', plan: 'from your plan', site: 'shop website', guide: 'from a guide', lookup: 'from OpenStreetMap', you: 'yours', google: '', googleAny: '' };
let S, trip = 'first', trips = [], roads = [], day = 0, openId = null, editing = false, peek = null, picking = null, undo = [], plans = [], map = null, frame = '';
let rev = 0, dirty = false, google = false, left = 0; // the server's copy, and Google lookups left this month
const G = new Map(), tried = new Set(); // Google's answers, kept only while the page is open; days already asked about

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
const OWN = ['lat', 'lng', 'pin', 'open', 'close', 'src'], KEEP = ['id', 'name', 'addr', 'q', 'gid', 'nog', 'dwell', 'day', 'opt', 'done', 'skip', 'area', 'note', 'out'];
const pack = () => ({ ...S, stops: S.stops.map(s => ({ ...Object.fromEntries(KEEP.filter(k => s[k] != null).map(k => [k, s[k]])), ...s.own })) });
const unpack = p => ({ ...fresh(), ...p, stops: p.stops.map(s => ({ ...s, own: Object.fromEntries(OWN.map(k => [k, s[k] ?? null])) })) });
const longDay = iso => new Date(iso + 'T12:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
function gHours(g, date) {
  if (date && date in g.dates) return { span: g.dates[date] };
  if (!g.week) return null;
  if (date) return { span: g.week[new Date(date + 'T12:00').getDay()] };
  const w = g.week.filter(Boolean), o = Math.max(...w.map(x => x[0])), c = Math.min(...w.map(x => x[1])); // no date: hours that hold every open day
  return { span: c > o ? [o, c] : w[0], anyDay: true };
}
function apply() {
  for (const s of S.stops) {
    const g = G.get(s.gid), date = S.days[s.day].date; Object.assign(s, s.own, { shut: s.out || '', off: '' }); if (!g) continue;
    if (s.own.pin !== 'y' && g.lat != null) Object.assign(s, { lat: g.lat, lng: g.lng, pin: 'g' });
    if (s.own.src === 'you') continue;
    if (g.status === 'CLOSED_PERMANENTLY') s.shut = s.out || 'Google says it has closed for good';
    else if (g.status === 'CLOSED_TEMPORARILY') s.shut = s.out || 'Google says it’s temporarily closed';
    if (!date && g.week) s.off = g.week.map((h, i) => h ? '' : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i]).filter(Boolean).join(', ');
    const h = gHours(g, date); if (!h) continue;
    if (h.span) Object.assign(s, { open: h.span[0], close: h.span[1], src: h.anyDay ? 'googleAny' : 'google' }); else s.shut = s.shut || 'Closed on ' + longDay(date);
  }
}
const held = d => google && !tried.has(d) && act(d).some(s => s.gid && !G.has(s.gid)); // hours still to come: leave its order alone

// ---- planning
function evalDay(d) {
  const o = ordered(d).filter(placed), D = S.days[d], done = o.filter(s => s.done), rest = o.filter(s => !s.done && !s.skip && !s.shut);
  const a = Route.schedule(done, D.start, S.set, roads);
  const from = done.length ? { stop: done[done.length - 1], at: D.at ?? a.finish } : null;
  const b = Route.schedule(rest, D.start, S.set, roads, from);
  return { rows: [...a.rows, ...b.rows], travel: a.travel + b.travel, late: b.late, finish: b.finish, skipped: o.filter(s => (s.skip || s.shut) && !s.done), last: from && from.at };
}
function optimise() {
  const hold = S.days.map((_, d) => held(d)); S.stops.forEach(s => { if (!hold[s.day]) s.skip = false; });
  for (let pass = 0; pass < 2; pass++) {
    const days = S.days.map((D, d) => { const o = ordered(d).filter(placed), done = o.filter(s => s.done), rest = hold[d] ? [] : o.filter(s => !s.done && !s.skip && !s.shut);
      return { start: D.start, end: D.end, first: D.first, stops: rest, done, from: done.length ? { stop: done[done.length - 1], at: D.at ?? Route.schedule(done, D.start, S.set, roads).finish } : null }; });
    const r = Route.solve(days, S.set, roads, { cross: S.set.cross && !hold.some(Boolean) });
    r.orders.forEach((o, d) => { o.forEach(s => s.day = d); });
    r.orders.forEach((o, d) => { if (hold[d]) return; const got = new Set([...days[d].done, ...o].map(s => s.id)); S.order[d] = [...got, ...act(d).filter(s => !got.has(s.id)).map(s => s.id)]; });
    // optional shops give way when they would be reached too late or run past the end of the day
    let cut = 0; S.days.forEach((D, d) => !hold[d] && evalDay(d).rows.forEach(r => { if (r.stop.opt && !r.stop.done && (r.over > 0 || r.leave > D.end)) { r.stop.skip = true; cut++; } }));
    if (!cut) break;
  }
  S.manual = false;
}
function change(fn, how = 'auto') {
  undo.push(JSON.stringify(S)); if (undo.length > 40) undo.shift();
  fn(); apply();
  S.order = S.days.map((_, d) => { const known = new Set(S.order[d]); return [...S.order[d].filter(id => S.stops.some(s => s.id === id && s.day === d)), ...act(d).filter(s => !known.has(s.id)).map(s => s.id)]; });
  if (how === 'force' || (how === 'auto' && !S.manual)) optimise();
  save(); draw(); wantRoads();
}

// ---- saving: on the server, with a copy in this browser for when there's no signal
class ApiError extends Error { constructor(status, code, body) { super(code); Object.assign(this, { status, code, body }); } }
async function api(path, method = 'GET', body) {
  let r; try { r = await fetch('api/' + path, { method, headers: { 'X-Planner': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60000) }); } catch (e) { throw new ApiError(0, 'offline'); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new ApiError(r.status, j.error || 'conflict', j); return j;
}
const keepLocal = () => { try { localStorage.setItem(lk(), JSON.stringify({ rev, dirty, plan: pack() })); } catch (e) { } };
let timer, writing = null, asking = false;
function save() { dirty = true; keepLocal(); clearTimeout(timer); timer = setTimeout(push, 600); }
function push() {
  if (writing) return writing.then(push); if (!dirty || asking) return Promise.resolve();
  return writing = (async () => {
    dirty = false; const sent = pack();
    try { rev = (await api('plan?trip=' + trip, 'PUT', { base: rev, plan: sent })).rev; keepLocal(); if (saidOffline) { saidOffline = false; say(''); } }
    catch (e) { dirty = true; keepLocal(); if (e.status === 409) conflict(e.body); else if (e.status === 401) login(); else { saidOffline = true; say('Not saved to the server yet. Your changes are kept on this device and sent when it’s back.'); clearTimeout(timer); timer = setTimeout(push, 20000); } }
    finally { writing = null; }
  })();
}
let saidOffline = false;
const valid = x => x && x.v === 1 && Array.isArray(x.stops) && Array.isArray(x.days) && x.days.length > 0 && x.days.length === x.order?.length;
function take(j) { S = valid(j.plan) ? unpack(j.plan) : fresh(); rev = j.rev; dirty = false; undo = []; tried.clear(); day = Math.min(day, S.days.length - 1); apply(); keepLocal(); draw(); show(); }
function conflict(j) { asking = true; const end = f => () => { asking = false; say(''); f(); }; say('The plan was also changed on another device.', [['Use that version', end(() => take(j))], ['Keep this one', end(() => { rev = j.rev; push(); })]]); }
async function refresh() { // coming back to the page: pick up what another device saved
  if (document.hidden || writing || asking || $('login').open) return;
  if (dirty) return push();
  try { const j = await api('plan?trip=' + trip); left = j.left; trips = j.trips; if (j.trip !== trip) return go(j.trip); if (j.rev !== rev && !dirty && !document.activeElement?.closest?.('.edit,dialog')) take(j); } catch (e) { if (e.status === 401) login(); }
}
function login() { if (!$('login').open) $('login').showModal(); }

function say(t, acts = []) { const m = $('msg'); m.hidden = !t; m.textContent = t; acts.forEach(([l, f]) => { const b = document.createElement('button'); b.textContent = l; b.onclick = f; m.append(document.createElement('br'), b); }); }

// ---- drawing
const nextRow = p => p.rows.find(r => !r.stop.done);
function draw() {
  day = Math.min(day, S.days.length - 1); plans = S.days.map((_, d) => evalDay(d));
  const p = plans[day], D = S.days[day], n = p.rows.length, togo = p.rows.filter(r => !r.stop.done).length;
  document.title = S.name; $('btn-trip').textContent = S.name;
  $('tabs').innerHTML = S.days.map((x, d) => `<button role="tab" id="tab-${d}" data-d="${d}" aria-selected="${d === day}">${esc(x.name)}</button>`).join('') + '<button id="b-day" aria-label="Add a day">+</button>';
  $('btn-day').innerHTML = `<span><b>${D.date ? esc(longDay(D.date)) : 'Set the date'}</b><span class="sub">${n ? `${togo < n ? togo + ' of ' + n + ' shops to go' : n + (n === 1 ? ' shop' : ' shops')}, ${hhmm(p.rows[0].begin)}–${hhmm(p.finish)}, ${dur(p.travel)} travel` : 'No shops on the route yet'}</span>${p.late ? `<span class="sub warn">${p.late} reached too late</span>` : ''}</span><span class="edge">Edit</span>`;
  $('btn-undo').disabled = !undo.length;
  const any = p.rows.some(r => r.stop.done);
  $('day-h').textContent = D.name;
  $('bar').innerHTML = `<label for="d-date" class="wide">Date<input type="date" id="d-date" value="${esc(D.date || '')}"></label><label for="d-start">Start<input type="time" id="d-start" value="${hhmm(D.start)}"></label><label for="d-end">Be done by<input type="time" id="d-end" value="${hhmm(D.end)}"></label>
    <label for="d-first" class="wide">First shop<select id="d-first"><option value="">Best choice</option>${ordered(day).filter(placed).map(s => `<option value="${esc(s.id)}"${s.id === D.first ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
    ${any ? `<label for="d-at">Leaving last ticked shop at<input type="time" id="d-at" value="${hhmm(p.last)}"></label><button id="b-now">It’s that time now</button>` : ''}
    ${!act(day).length && S.days.length > 1 ? '<button id="b-noday" class="wide">Remove this day</button>' : ''}`;
  $('again').innerHTML = S.manual ? '<button id="b-opt">Find the best order again</button>' : '';
  drawGoogle(); drawLost(); drawList(p); drawLinks(p); drawMap(p); drawNext(p);
  const st = S.set; $('s-traffic').value = st.traffic; $('s-walk').value = st.maxWalk; $('s-mode').value = st.mode; $('s-pickup').value = st.pickup; $('s-cross').checked = st.cross;
  for (const id of ['s-traffic', 's-pickup']) $(id).parentElement.hidden = st.mode === 'transit';
}
// Shops you can walk between make one group; a ride starts the next.
function groups(rows) { const g = []; rows.forEach((r, i) => { if (!i || r.leg?.mode === 'ride') g.push([]); g[g.length - 1].push(r); }); return g; }
function areaName(rows) { const n = {}; rows.forEach(r => { if (r.stop.area) n[r.stop.area] = (n[r.stop.area] || 0) + 1; }); return Object.keys(n).sort((a, b) => n[b] - n[a]).slice(0, 2).join(' and '); }
const RIDE = { transit: 'Metro or bus, about', driving: 'Ride', 'two-wheeler': 'Ride' };
function drawList(p) {
  let i = 0;
  $('list').innerHTML = groups(p.rows).map(g => {
    const from = i + 1, l = g[0].leg, wait = g[0].begin - g[0].arrive, a = areaName(g);
    return `<li class="group">${l?.mode === 'ride' ? `<p class="ride">${RIDE[S.set.mode]} ${Math.round(l.min)} min${waits(wait)}</p>` : ''}<h2>${a ? esc(a) : g.length > 1 ? `Shops ${from} to ${from + g.length - 1}` : 'Shop ' + from}<span>${g.length > 1 ? g.length + ' on foot' : ''}</span></h2><ol>${g.map(r => row(r, i++)).join('')}</ol></li>`;
  }).join('') + (p.skipped.length ? `<li class="group"><h2>Not on this day’s route</h2><ol>${p.skipped.map(s => row({ stop: s }, null)).join('')}</ol></li>` : '') + (S.stops.length ? '' : '<li class="empty"><p>No shops yet.</p><button class="main" id="b-paste">Paste a list</button></li>');
}
const waits = w => w >= 1 ? `, then wait ${dur(w)} for opening` : '';
function row(r, i) {
  const s = r.stop, src = SRC[s.src], next = i != null && !s.done && nextRow(plans[day])?.stop === s;
  const l = r.leg?.mode === 'walk' ? `<p class="leg">Walk ${Math.max(1, Math.round(r.leg.min))} min${waits(r.begin - r.arrive)}</p>` : '';
  return `<li class="${r.over > 0 ? 'late' : ''} ${s.done ? 'done' : ''} ${next ? 'next' : ''}">${l}<div class="stop"><span class="n">${i == null ? '–' : i + 1}</span>
    <button id="o-${esc(s.id)}" data-open="${esc(s.id)}" aria-expanded="${openId === s.id}"><span class="nm">${esc(s.name)}</span>${s.opt ? ' <span class="tag">optional</span>' : ''}
    ${s.shut ? `<span class="sub warn">${esc(s.shut)}</span>` : `<span class="sub">${i == null || s.done ? '' : `<b>${hhmm(r.begin)}</b> `}Open ${hhmm(s.open)}–${hhmm(s.close)}${src ? ` (${src})` : ''}${s.off ? `, closed ${s.off}` : ''}</span>`}${s.note ? `<span class="sub note1">“${esc(s.note)}”</span>` : ''}${s.pin === 'a' ? '<span class="sub">Pin is approximate</span>' : ''}${i == null && s.skip && !s.shut ? '<span class="sub">Optional, and there’s no time for it</span>' : ''}${r.over > 0 ? `<span class="sub warn">Closes ${dur(r.over)} before you’d finish here</span>` : ''}</button>
    <label class="tick"><input type="checkbox" id="t-${esc(s.id)}" data-done="${esc(s.id)}" aria-label="Visited ${esc(s.name)}"${s.done ? ' checked' : ''}></label></div>${openId === s.id ? editor(s, i, r) : ''}</li>`;
}
// The bar at the bottom: where to go next, or the pin you tapped
function drawNext(p) {
  const r = p.rows.find(x => x.stop.id === peek) || nextRow(p), s = r?.stop; if (peek && s?.id !== peek) peek = null;
  $('next').hidden = !p.rows.length; if (!p.rows.length) return;
  if (!s) { $('next').innerHTML = `<div class="who"><b>All ${p.rows.length} done</b><span class="sub">${S.days[day + 1] ? `${esc(S.days[day + 1].name)} is next.` : 'That was the last day.'}</span></div>`; return; }
  const i = p.rows.indexOf(r), how = r.leg ? (r.leg.mode === 'walk' ? 'Walk' : RIDE[S.set.mode]) + ` ${Math.max(1, Math.round(r.leg.min))} min` : `Start at ${hhmm(r.begin)}`;
  $('next').innerHTML = `<button class="who" data-goto="${esc(s.id)}"><span class="n">${i + 1}</span><span><b>${esc(s.name)}</b><span class="sub${r.over > 0 ? ' warn' : ''}">${s.done ? 'Visited' : `${how}, closes ${hhmm(s.close)}`}</span></span></button>
    <div class="acts"><a class="go main" target="_blank" rel="noopener" href="${esc(dirs(s, r.leg))}">Directions</a>${peek ? '<button data-act="unpeek">Close</button>' : `<button data-act="been" data-id="${esc(s.id)}">Been here</button>`}</div>`;
}
const gurl = s => { const u = G.get(s.gid)?.url || ''; return u.startsWith('https://') ? u : gmap(s.q); };
const gmap = q => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
const dirs = (s, leg) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(s.q)}${s.gid ? '&destination_place_id=' + encodeURIComponent(s.gid) : ''}&travelmode=${!leg || leg.mode === 'walk' ? 'walking' : S.set.mode}`; // from wherever the phone is
function editor(s, i, r) {
  const f = (k, label, html) => `<label for="e-${k}">${label}${html}</label>`;
  return `<div class="edit" data-id="${esc(s.id)}"><p class="sub">${esc(s.addr || G.get(s.gid)?.address || s.q)}</p>
    <div class="acts"><a class="go main" target="_blank" rel="noopener" href="${esc(dirs(s, r.leg))}">Directions</a><a class="go" href="${esc(gurl(s))}" target="_blank" rel="noopener">Google Maps</a>${i == null || s.done ? '' : '<button data-act="up">Earlier</button><button data-act="down">Later</button>'}${s.done ? '' : s.out ? '<button data-act="out">Put back on the route</button>' : '<button data-act="out">Leave out</button>'}<button data-act="edit" aria-expanded="${editing}">Edit</button></div>
    ${!editing ? '' : `<div class="grid">${f('name', 'Name', `<input id="e-name" value="${esc(s.name)}">`)}${f('area', 'Area', `<input id="e-area" value="${esc(s.area || '')}">`)}${f('addr', 'Address', `<input id="e-addr" value="${esc(s.addr || '')}">`)}${f('note', 'Note', `<input id="e-note" value="${esc(s.note || '')}">`)}
    ${f('open', 'Opens', `<input type="time" id="e-open" value="${hhmm(s.open)}">`)}${f('close', 'Closes', `<input type="time" id="e-close" value="${hhmm(s.close)}">`)}
    ${f('dwell', 'Minutes there', `<input type="number" id="e-dwell" min="0" max="600" inputmode="numeric" value="${s.dwell}">`)}${f('day', 'Day', `<select id="e-day">${S.days.map((d, k) => `<option value="${k}"${k === s.day ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}</select>`)}</div>
    ${f('pos', 'Position: coordinates or a full Google Maps link', `<input id="e-pos" value="${placed(s) ? s.lat + ', ' + s.lng : ''}">`)}
    ${G.has(s.gid) ? `<div>Matched on Google to <b>${esc(G.get(s.gid).name)}</b>, ${esc(G.get(s.gid).address)}. <button data-act="nog">Not this shop</button></div>` : ''}${s.own.src === 'you' && G.has(s.gid) ? '<button data-act="ghours">Use Google’s hours</button>' : ''}
    <label class="check"><input type="checkbox" id="e-opt"${s.opt ? ' checked' : ''}> Optional, skip if time runs out</label>
    <div class="acts"><button data-act="pick">${picking === s.id ? 'Now tap the map' : 'Set pin on map'}</button><button data-act="all">Use these hours for all unconfirmed</button><button data-act="del" class="warn">Remove</button></div>`}</div>`;
}
function drawLost() {
  const l = act(day).filter(s => !placed(s) && !(s.gid && !tried.has(day)));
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
  const nx = nextRow(p)?.stop, [ink, paper] = night.matches ? ['#fff', '#111'] : ['#111', '#fff'];
  const pins = p.rows.map((r, i) => { const on = openId === r.stop.id || peek === r.stop.id, [color, text] = r.over > 0 ? ['#d92b1c', '#fff'] : r.stop.done ? ['#8b8b8b', '#fff'] : r.stop === nx ? ['#ffd400', '#111'] : [ink, paper];
    return { at: pts[i], n: i + 1, name: r.stop.name, on, top: on || r.stop === nx, color, text, edge: r.stop === nx ? '#111' : paper, click: () => { if (phone.matches) { peek = r.stop.id; draw(); } else goto(r.stop.id); } }; });
  const legs = p.rows.slice(1).map((r, i) => ({ a: pts[i], b: pts[i + 1], walk: r.leg.mode === 'walk', faint: r.stop.done }));
  map(pins, legs, fit ? { top: phone.matches ? 76 : 40, left: 32, right: 32, bottom: 40 } : null);
}
function goto(id) { openId = id; editing = false; peek = null; draw(); $('o-' + id)?.scrollIntoView({ block: 'center' }); }
function mapSize(full) { document.body.classList.toggle('full', full); $('grab').setAttribute('aria-label', full ? 'Show the list' : 'Show more of the map'); scrollTo(0, 0); frame = ''; setTimeout(() => S && drawMap(plans[day]), 60); }
const clicked = (lat, lng) => { if (!picking) return; const s = S.stops.find(x => x.id === picking); picking = null; if (s) change(() => Object.assign(s.own, { lat: +lat.toFixed(6), lng: +lng.toFixed(6), pin: 'y' })); };
const script = src => new Promise((ok, no) => { const e = document.createElement('script'); e.src = src; e.onload = ok; e.onerror = no; document.head.append(e); });
async function startMap(key) {
  try { map = key ? await googleMap(key) : await openMap(); frame = ''; drawMap(plans[day]); }
  catch (e) { $('map').textContent = 'The map didn’t load. The route still works.'; }
}
const LINE = () => night.matches ? '#fff' : '#111';
const STYLE = () => night.matches ? [{ stylers: [{ saturation: -100 }] }, { elementType: 'geometry', stylers: [{ color: '#232323' }] }, { elementType: 'labels.text.fill', stylers: [{ color: '#9a9a9a' }] }, { elementType: 'labels.text.stroke', stylers: [{ color: '#191919' }] }, { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#383838' }] }, { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#111111' }] }, { featureType: 'poi', stylers: [{ visibility: 'off' }] }]
  : [{ stylers: [{ saturation: -100 }, { lightness: 12 }] }, { featureType: 'poi', stylers: [{ visibility: 'off' }] }, { featureType: 'transit.station', elementType: 'labels', stylers: [{ visibility: 'on' }] }];
async function googleMap(key) {
  window.gm_authFailure = () => say('Google refused the map key. Check that Maps JavaScript API is on and that the key allows this site’s address.');
  await new Promise((ok, no) => { window.mapReady = ok; script('https://maps.googleapis.com/maps/api/js?v=quarterly&loading=async&callback=mapReady&key=' + encodeURIComponent(key)).catch(no); });
  const g = google_(), m = new g.Map($('map'), { center: { lat: 20, lng: 112 }, zoom: 3, styles: STYLE(), zoomControl: !phone.matches, cameraControl: false, fullscreenControl: false, mapTypeControl: false, streetViewControl: false, gestureHandling: 'greedy', clickableIcons: false });
  let on = []; m.addListener('click', e => clicked(e.latLng.lat(), e.latLng.lng()));
  return (pins, legs, pad) => {
    on.forEach(x => x.setMap(null)); on = [];
    for (const l of legs) on.push(new g.Polyline({ map: m, path: [l.a, l.b], strokeColor: LINE(), strokeWeight: 4, strokeOpacity: l.walk ? 0 : l.faint ? .3 : .85, clickable: false, ...(l.walk ? { icons: [{ icon: { path: g.SymbolPath.CIRCLE, scale: 2, fillColor: LINE(), fillOpacity: l.faint ? .3 : 1, strokeOpacity: 0 }, repeat: '9px' }] } : {}) }));
    for (const p of pins) { const k = new g.Marker({ map: m, position: p.at, title: p.name, zIndex: p.top ? 999 : 500 - p.n, label: { text: String(p.n), color: p.text, fontSize: '13px', fontWeight: '600' }, icon: { path: g.SymbolPath.CIRCLE, scale: p.on ? 17 : 13, fillColor: p.color, fillOpacity: 1, strokeColor: p.edge, strokeWeight: 2 } }); k.addListener('click', p.click); on.push(k); }
    if (pad) { const b = new g.LatLngBounds(); pins.forEach(p => b.extend(p.at)); if (pins.length > 1) m.fitBounds(b, pad); else { m.setCenter(pins[0].at); m.setZoom(16); } }
  };
}
const google_ = () => window.google.maps;
async function openMap() {
  const cdn = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min', css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: cdn + '.css' });
  await Promise.all([new Promise((ok, no) => { css.onload = ok; css.onerror = no; document.head.append(css); }), script(cdn + '.js')]);
  const m = L.map('map', { zoomSnap: .5, maxZoom: 18, minZoom: 2, zoomControl: !phone.matches }).setView([20, 112], 3), layer = L.layerGroup().addTo(m); m.attributionControl.setPrefix('Leaflet');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m);
  m.on('click', e => clicked(e.latlng.lat, e.latlng.lng));
  new ResizeObserver(() => m.invalidateSize()).observe($('map'));
  return (pins, legs, pad) => {
    layer.clearLayers();
    for (const l of legs) L.polyline([l.a, l.b], { color: LINE(), weight: 4, opacity: l.faint ? .3 : .85, dashArray: l.walk ? '2 7' : null }).addTo(layer);
    for (const p of pins) L.marker(p.at, { icon: L.divIcon({ className: '', html: `<div class="pin ${p.on ? 'on' : ''}" style="background:${p.color};color:${p.text};border-color:${p.edge}">${p.n}</div>`, iconSize: [28, 28] }), title: p.name, alt: `${p.n} ${p.name}`, zIndexOffset: p.top ? 2000 : -p.n }).on('click', p.click).addTo(layer);
    if (pad) m.fitBounds(L.latLngBounds(pins.map(p => p.at)), { paddingTopLeft: [pad.left, pad.top], paddingBottomRight: [pad.right, pad.bottom], maxZoom: 16 });
  };
}

// ---- Google's hours and positions, through the server
const WHY = { cap: 'This month’s Google lookups are used up, so your own hours are shown. They start again next month.', google_refused: 'Google refused the lookup. Check that Places API (New) is on and that the server key allows it.', google_busy: 'Google is busy. Try again in a minute.', offline: 'No connection, so Google’s hours aren’t showing.' };
const why = e => WHY[e] || 'Google’s hours aren’t available right now, so your own are shown.';
let busy = '';
const unlinked = () => act(day).filter(s => !s.gid && !s.nog && !s.done);
function drawGoogle() {
  const n = google ? unlinked().length : 0;
  $('goog').innerHTML = !google ? '' : busy ? esc(busy) : n ? `<button id="b-link"${left ? '' : ' disabled'}>Get Google hours for ${n} shop${n > 1 ? 's' : ''}</button>${left ? '' : esc(WHY.cap)}` : '';
  $('credit').textContent = act(day).some(s => G.has(s.gid)) ? 'Hours from Google Maps' : '';
}
// After new facts arrive: re-plan if they matter, save only a real change
function settle() { const was = JSON.stringify(pack()); apply(); if (!S.manual) optimise(); if (JSON.stringify(pack()) !== was) save(); redraw(); }
async function show() { // the day on screen: fetch what Google knows about its linked shops
  if (!google) return;
  const days = S.set.cross ? S.days.map((_, d) => d) : [day];
  for (const d of days) {
    if (tried.has(d)) continue; const ids = act(d).map(s => s.gid).filter(x => x && !G.has(x));
    if (ids.length) {
      busy = 'Getting hours from Google…'; drawGoogle(); drawLost(); const mine = S;
      try { const r = await api('places/details', 'POST', { ids }); r.places.forEach(p => G.set(p.id, p)); left = r.left; if (r.error) say(why(r.error)); }
      catch (e) { if (e.status === 401) { busy = ''; return login(); } say(why(e.code)); }
      busy = ''; if (mine !== S) return show();
    }
    tried.add(d); settle(); drawGoogle(); drawLost();
  }
}
async function link(list) { // match shops to Google places
  if (busy) return; const found = []; let error = '';
  for (const [i, s] of list.entries()) {
    busy = `Finding ${i + 1} of ${list.length} on Google: ${s.name}`; drawGoogle(); drawLost();
    const near = S.stops.find(x => x !== s && placed(x));
    try { const r = await api('places/find', 'POST', { q: s.q, near: near && { lat: near.lat, lng: near.lng } }); left = r.left; if (r.place) { G.set(r.place.id, r.place); found.push([s.id, r.place.id]); } }
    catch (e) { if (e.status === 401) { login(); } if (e.code === 'cap') left = 0; error = e.code; if (e.code !== 'gone') break; }
  }
  busy = ''; if (found.length) change(() => found.forEach(([id, gid]) => { const s = S.stops.find(x => x.id === id); if (s) s.gid = gid; })); else { drawGoogle(); drawLost(); }
  say((error ? why(error) + ' ' : '') + `Matched ${found.length} of ${list.length}. Open a shop to check Google has the right one.`);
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
  const pts = S.stops.filter(s => s.own.lat != null).map(s => ({ lat: s.own.lat, lng: s.own.lng, day: s.day })), key = pts.map(s => s.lat + ',' + s.lng).sort().join(';');
  const missing = S.days.some((_, d) => { const l = pts.filter(s => s.day === d || S.set.cross); return l.some(a => l.some(b => Route.roadSecs(a, b, roads) == null)); });
  if (!missing || pts.length < 2 || pts.length > 100 || key === roadTried) return; roadTried = key; // the service takes 100 places at most
  try {
    const j = await getJson(`https://router.project-osrm.org/table/v1/driving/${pts.map(s => s.lng + ',' + s.lat).join(';')}?annotations=duration`);
    if (j.code !== 'Ok' || mine !== S && mine.name !== S.name) return; roads = [Route.table(pts, j.durations)];
    try { localStorage.setItem(lk('-roads'), JSON.stringify({ pts: pts.map(({ lat, lng }) => ({ lat, lng })), dur: j.durations })); } catch (e) { }
    settle();
  } catch (e) { } // straight-line estimates stay in use
}
const redraw = () => { if (!document.activeElement?.closest?.('.edit,dialog')) draw(); };

// ---- importing and copying
function bring(text, how) {
  const got = Route.parse(text); if (!got.length) return false;
  const old = new Map(); S.stops.forEach(s => old.set(s.q.toLowerCase(), s));
  const make = (g, d) => { const e = old.get(g.q.toLowerCase()), s = { id: uid(), addr: e?.addr || '', gid: e?.gid, nog: e?.nog, dwell: e?.dwell ?? 12, done: false }, w = { lat: null, lng: null, pin: null, open: 600, close: 1260, src: 'assumed', ...e?.own }; s.own = w;
    Object.assign(s, { name: g.name, q: g.q, opt: g.opt, day: d }); if (g.lat != null) Object.assign(w, { lat: g.lat, lng: g.lng, pin: 'y' });
    if (g.open != null) { w.open = g.open; w.src = 'plan'; } if (g.close != null) { w.close = g.close; w.src = 'plan'; } if (w.close <= w.open) w.close = Math.min(DAY - 1, w.open + 60); return s; };
  change(() => {
    if (how === 'add') { const n = got.flatMap(g => g.stops).map(g => make(g, day)); S.stops.push(...n); S.orig[day].push(...n.map(s => s.id)); return; }
    S.stops = []; S.days = []; S.orig = [];
    got.forEach((g, d) => { const n = g.stops.map(x => make(x, d)); S.stops.push(...n); S.orig.push(n.map(s => s.id));
      const f = g.firstHint && n.find(s => s.name.toLowerCase() === g.firstHint.toLowerCase()); S.days.push({ ...newDay(d + 1), name: g.name, start: g.start ?? 600, first: f ? f.id : null }); });
    S.order = S.orig.map(x => x.slice()); tried.clear(); day = 0; openId = null;
  }, 'force');
  show(); return true;
}
async function copy() {
  const t = S.days.map((D, d) => `**${D.name}**\n` + plans[d].rows.map(r => `${hhmm(r.begin)} [${r.stop.name}](${gmap(r.stop.q)})`).join('\n')).join('\n\n');
  try { await navigator.clipboard.writeText(t); $('btn-copy').textContent = 'Copied'; setTimeout(() => $('btn-copy').textContent = 'Copy plan', 1800); } catch (e) { $('txt').value = t; $('imp-msg').textContent = 'Copying was blocked. Select the text above to copy it.'; $('dlg').showModal(); }
}

// ---- trips
async function go(id) { // open another trip, once this one's changes are safe
  if (asking) return say2('Choose which version of this trip to keep first.');
  if (S && id !== trip) { clearTimeout(timer); await push(); if (asking) return; keepLocal(); }
  trip = id; undo = []; openId = peek = picking = null; editing = false; tried.clear(); roads = []; roadTried = ''; saidOffline = false; clearTimeout(roadTimer); say(''); await load();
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
  localStorage.removeItem(lk()); localStorage.removeItem(lk('-roads')); S = null; $('trips').close(); await go(trips.find(t => t.id !== gone)?.id || 'first');
}

// Ticking a shop. On the day itself the rest is planned from the time on your phone.
function visit(id, on) { change(() => { const D = S.days[day], s = S.stops.find(x => x.id === id); s.done = on; s.skip = false; peek = null; D.at = on && D.date === today() ? nowMin() : null;
  const o = S.order[day], dn = o.filter(k => k !== id && S.stops.find(x => x.id === k)?.done); S.order[day] = [...dn, ...(on ? [id] : []), ...o.filter(k => !dn.includes(k) && (!on || k !== id))]; }); }
function wire() {
  document.querySelectorAll('dialog:not(#login)').forEach(d => d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); }));
  $('btn-trip').onclick = () => { drawTrips(); $('trips').showModal(); }; $('btn-menu').onclick = () => $('menu').showModal(); $('btn-day').onclick = () => $('dayd').showModal();
  $('trip-list').onclick = e => { const b = e.target.closest('[data-trip]'); if (b) { $('trips').close(); if (b.dataset.trip !== trip) go(b.dataset.trip); } };
  $('trip-new').onsubmit = e => { e.preventDefault(); const v = $('new-name').value.trim(); if (v) { $('new-name').value = ''; newTrip(v); } };
  $('trip-name').onchange = e => { const v = e.target.value.trim(); if (v) change(() => S.name = v, 'keep'); drawTrips(); }; $('b-deltrip').onclick = deleteTrip;
  $('grab').onclick = () => mapSize(!document.body.classList.contains('full')); phone.addEventListener('change', () => { frame = ''; draw(); });
  $('tabs').onclick = e => { const b = e.target.closest('[data-d]'); if (b) { day = +b.dataset.d; openId = peek = picking = null; editing = false; draw(); $('tab-' + day).focus({ preventScroll: true }); show(); return; }
    if (e.target.id === 'b-day') change(() => { S.days.push(newDay(S.days.length + 1)); S.order.push([]); S.orig.push([]); day = S.days.length - 1; openId = null; }, 'keep'); };
  $('btn-undo').onclick = () => { if (undo.length) { S = JSON.parse(undo.pop()); apply(); save(); draw(); show(); } };
  const paste = () => { $('menu').close(); $('imp-msg').textContent = ''; $('dlg').showModal(); };
  $('btn-copy').onclick = copy; $('btn-import').onclick = paste; $('imp-x').onclick = () => $('dlg').close();
  $('imp').onsubmit = e => { e.preventDefault(); if (bring($('txt').value, e.submitter?.value || 'replace')) { $('txt').value = ''; $('dlg').close(); } else $('imp-msg').textContent = 'No shops found. Put one per line, or paste Google Maps links.'; };
  document.addEventListener('click', e => {
    const g = e.target.closest('[data-goto]'); if (g) return goto(g.dataset.goto); if (e.target.id === 'b-paste') return paste();
    const o = e.target.closest('[data-open]'); if (o) { openId = openId === o.dataset.open ? null : o.dataset.open; picking = null; editing = false; peek = null; draw(); $(o.id)?.focus({ preventScroll: true }); return; }
    if (e.target.id === 'b-opt') return change(() => { }, 'force');
    if (e.target.id === 'b-now') { return change(() => S.days[day].at = nowMin(), 'force'); }
    if (e.target.id === 'b-find') return void (google && left ? link(act(day).filter(s => !placed(s))) : find());
    if (e.target.id === 'b-link') return void link(unlinked());
    if (e.target.id === 'b-noday') return change(() => { const d = day; S.days.splice(d, 1); S.order.splice(d, 1); S.orig.splice(d, 1); S.stops.forEach(s => { if (s.day > d) s.day--; }); tried.clear(); day = Math.max(0, d - 1); $('dayd').close(); }, 'keep');
    const a = e.target.dataset?.act; if (!a) return; if (a === 'been') return visit(e.target.dataset.id, true); if (a === 'unpeek') { peek = null; return draw(); } if (a === 'edit') { editing = !editing; return draw(); } const s = S.stops.find(x => x.id === openId); if (!s) return;
    if (a === 'pick') { picking = picking ? null : s.id; draw(); if (picking && phone.matches) mapSize(true); }
    if (a === 'del') change(() => { S.stops = S.stops.filter(x => x !== s); S.days.forEach(d => { if (d.first === s.id) d.first = null; }); openId = null; });
    if (a === 'all') change(() => S.stops.forEach(x => { if (x.own.src === 'assumed') Object.assign(x.own, { open: s.open, close: s.close, src: s.own.src === 'you' ? 'you' : 'assumed' }); }));
    if (a === 'out') change(() => { s.out = s.out ? null : 'You left this one out'; });
    if (a === 'nog') change(() => { s.gid = null; s.nog = true; });
    if (a === 'ghours') change(() => { s.own.src = 'assumed'; });
    if (a === 'up' || a === 'down') change(() => { const r = plans[day].rows.map(x => x.stop.id), i = r.indexOf(s.id), j = i + (a === 'up' ? -1 : 1);
      if (j < 0 || j >= r.length || S.stops.find(x => x.id === r[j]).done) return; [r[i], r[j]] = [r[j], r[i]]; S.order[day] = [...r, ...S.order[day].filter(x => !r.includes(x))]; S.manual = true; }, 'keep');
  });
  document.addEventListener('change', e => {
    if (!S) return;
    const t = e.target, D = S.days[day], v = mins(t.value);
    if (t.dataset.done) return visit(t.dataset.done, t.checked);
    if (t.id === 'd-date') return change(() => D.date = t.value || null);
    if (t.id === 'd-start') return v == null ? draw() : change(() => D.start = v);
    if (t.id === 'd-end') return v == null ? draw() : change(() => D.end = v);
    if (t.id === 'd-at') return v == null ? draw() : change(() => D.at = v);
    if (t.id === 'd-first') return change(() => D.first = t.value || null, 'force');
    if (t.id === 's-cross') return change(() => S.set.cross = t.checked, 'force');
    const st = { 's-traffic': 'traffic', 's-walk': 'maxWalk', 's-pickup': 'pickup', 's-mode': 'mode' }[t.id];
    if (st) return change(() => S.set[st] = st === 'mode' ? t.value : +t.value);
    const s = S.stops.find(x => x.id === openId); if (!s || !t.closest('.edit')) return;
    const f = t.id.slice(2);
    if (f === 'name' || f === 'addr') return change(() => { s[f] = t.value.trim() || s[f]; }, 'keep');
    if (f === 'open' || f === 'close') { const n = { open: s.open, close: s.close, [f]: v }; if (v == null || n.close <= n.open) { say('Closing time has to be after opening time. For a shop open past midnight, use 23:59.'); return draw(); } say(''); return change(() => Object.assign(s.own, n, { src: 'you' })); }
    if (f === 'area' || f === 'note') return change(() => { s[f] = t.value.trim() || null; }, 'keep');
    if (f === 'dwell') return change(() => s.dwell = Math.min(600, Math.max(0, +t.value || 0)));
    if (f === 'opt') return change(() => s.opt = t.checked);
    if (f === 'day') return change(() => { const to = +t.value; S.days[s.day].first === s.id && (S.days[s.day].first = null); s.day = to; s.done = false; tried.delete(to); S.orig.forEach((o, d) => S.orig[d] = o.filter(id => id !== s.id)); S.orig[to].push(s.id); });
    if (f === 'pos') { const c = Route.coords(t.value); if (!c) { say('That has no coordinates in it. Short maps.app.goo.gl links don’t carry them; open the link and copy the long address, or tap the map.'); return draw(); } say(''); return change(() => Object.assign(s.own, c, { pin: 'y' })); }
  });
  $('imp-file').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return; let p; try { p = JSON.parse(await f.text()); } catch (x) { }
    if (!valid(p) || p.stops.some(s => typeof s.q !== 'string' || typeof s.id !== 'string' || !(s.day in p.days))) return $('imp-msg').textContent = 'That isn’t a plan file saved from this app.';
    undo.push(JSON.stringify(S)); S = unpack({ name: S.name, ...p }); tried.clear(); G.clear(); day = 0; openId = null; apply(); save(); draw(); show(); wantRoads(); $('dlg').close();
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
  if (j) { google = j.google; left = j.left; trips = j.trips; if (j.trip !== trip) { trip = j.trip; own(); } }
  try { localStorage.setItem(KEY + '-trip', trip); if (location.hash.slice(1) !== trip) history.replaceState(null, '', '#' + trip); } catch (e) { }
  try { const r = JSON.parse(localStorage.getItem(lk('-roads'))); if (r) roads = [Route.table(r.pts, r.dur)]; } catch (e) { }
  if (here && (!j || here.dirty)) { S = unpack(here.plan); rev = here.rev; dirty = here.dirty; }
  else { S = valid(j.plan) ? unpack(j.plan) : fresh(); rev = j.rev; dirty = false; }
  day = Math.max(0, S.days.findIndex(d => d.date === today())); frame = '';
  $('about').textContent = (google ? 'Hours and pins come from Google Maps. ' : '') + 'Travel times are estimates, not live traffic or timetables. Your trips are saved on this app’s server.';
  apply(); if (!wired) wire(); draw(); keepLocal();
  if (!j) say('No connection. Showing the copy on this device.'); else if (dirty) { if (j.rev === rev) push(); else conflict(j); }
  if (!wired) startMap(j?.mapsKey); wired = true; show(); wantRoads();
}
boot();
}

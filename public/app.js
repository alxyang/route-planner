{
const $ = id => document.getElementById(id), KEY = 'route-planner-v2', DAY = 1440;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const hhmm = m => { m = Math.round(m); return String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const mins = v => { const m = /^(\d+):(\d+)/.exec(v); return m ? +m[1] * 60 + +m[2] : null; };
const dur = m => { m = Math.round(m); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 : ''); };
const SRC = { assumed: 'assumed, check', plan: 'from your plan', site: 'shop website', guide: 'from a guide', lookup: 'from OpenStreetMap', you: 'yours', google: 'Google', googleAny: 'Google, set a date to be exact' };
let S, roads = [], day = 0, openId = null, picking = null, undo = [], plans = [], map = null, frame = '';
let rev = 0, dirty = false, google = false, left = 0; // the server's copy, and Google lookups left this month
const G = new Map(), tried = new Set(); // Google's answers, kept only while the page is open; days already asked about

const uid = () => 's' + Math.random().toString(36).slice(2, 9);
const act = d => S.stops.filter(s => s.day === d);
const placed = s => s.lat != null && s.lng != null;
const ordered = d => S.order[d].map(id => S.stops.find(s => s.id === id)).filter(s => s && s.day === d);
const newDay = n => ({ name: 'Day ' + n, start: 600, end: 1260, first: null, at: null, date: null });
const fresh = () => ({ v: 1, stops: [], days: [newDay(1)], order: [[]], orig: [[]], manual: false, set: { traffic: 1.8, maxWalk: 12, pickup: 4, mode: 'driving', cross: false } });

// ---- your data and Google's. A shop's `own` holds what you typed or looked up elsewhere, and is all that gets saved.
// apply() lays Google's position and hours over it for the day's date. Hours and pins you set yourself win.
const OWN = ['lat', 'lng', 'pin', 'open', 'close', 'src'], KEEP = ['id', 'name', 'addr', 'q', 'gid', 'nog', 'dwell', 'day', 'opt', 'done', 'skip'];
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
    const g = G.get(s.gid), date = S.days[s.day].date; Object.assign(s, s.own, { shut: '' }); if (!g) continue;
    if (s.own.pin !== 'y' && g.lat != null) Object.assign(s, { lat: g.lat, lng: g.lng, pin: 'g' });
    if (s.own.src === 'you') continue;
    if (g.status === 'CLOSED_PERMANENTLY') s.shut = 'Google says it has closed for good';
    else if (g.status === 'CLOSED_TEMPORARILY') s.shut = 'Google says it’s temporarily closed';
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
const keepLocal = () => { try { localStorage.setItem(KEY, JSON.stringify({ rev, dirty, plan: pack() })); } catch (e) { } };
let timer, writing = null, asking = false;
function save() { dirty = true; keepLocal(); clearTimeout(timer); timer = setTimeout(push, 600); }
function push() {
  if (writing) return writing.then(push); if (!dirty || asking) return Promise.resolve();
  return writing = (async () => {
    dirty = false; const sent = pack();
    try { rev = (await api('plan', 'PUT', { base: rev, plan: sent })).rev; keepLocal(); if (saidOffline) { saidOffline = false; say(''); } }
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
  try { const j = await api('plan'); left = j.left; if (j.rev !== rev && !dirty && !document.activeElement?.closest?.('.edit')) take(j); } catch (e) { if (e.status === 401) login(); }
}
function login() { if (!$('login').open) $('login').showModal(); }

function say(t, acts = []) { const m = $('msg'); m.hidden = !t; m.textContent = t; acts.forEach(([l, f]) => { const b = document.createElement('button'); b.textContent = l; b.onclick = f; m.append(document.createElement('br'), b); }); }

// ---- drawing
function draw() {
  day = Math.min(day, S.days.length - 1); plans = S.days.map((_, d) => evalDay(d));
  const p = plans[day], D = S.days[day];
  $('tabs').innerHTML = S.days.map((x, d) => `<button role="tab" id="tab-${d}" data-d="${d}" aria-selected="${d === day}">${esc(x.name)} (${act(d).length})</button>`).join('') + '<button id="b-day">Add a day</button>';
  const o = S.orig[day].map(id => S.stops.find(s => s.id === id)).filter(s => s && s.day === day && placed(s) && !s.skip && !s.shut);
  const same = o.length === p.rows.length, base = same && !p.rows.some(r => r.stop.done) ? Route.schedule(o, D.start, S.set, roads) : null;
  const saved = base ? base.travel - p.travel : 0;
  $('figs').innerHTML = [[p.rows.length ? hhmm(p.finish) : '–', 'finish'], [p.rows.length, 'shops on route'], [dur(p.travel), 'travelling'],
    ...(saved >= 1 ? [[dur(saved), 'less travel than your list order']] : []), ...(p.late ? [[p.late, 'reached too late']] : [])].map(([v, l]) => `<div><dt>${l}</dt><dd>${esc(v)}</dd></div>`).join('');
  $('btn-undo').disabled = !undo.length;
  const any = p.rows.some(r => r.stop.done);
  $('bar').innerHTML = `<label for="d-date">Date<input type="date" id="d-date" value="${esc(D.date || '')}"></label><label for="d-start">Start<input type="time" id="d-start" value="${hhmm(D.start)}"></label><label for="d-end">Be done by<input type="time" id="d-end" value="${hhmm(D.end)}"></label>
    <label for="d-first">First shop<select id="d-first"><option value="">Best choice</option>${ordered(day).filter(placed).map(s => `<option value="${esc(s.id)}"${s.id === D.first ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
    ${any ? `<label for="d-at">Leaving last ticked shop at<input type="time" id="d-at" value="${hhmm(p.last)}"></label><button id="b-now">It’s that time now</button>` : ''}
    ${S.manual ? '<button id="b-opt">Find the best order again</button>' : ''}${!act(day).length && S.days.length > 1 ? '<button id="b-noday">Remove this day</button>' : ''}`;
  drawGoogle();
  drawLost();
  $('list').innerHTML = p.rows.map((r, i) => row(r, i)).join('') + (p.skipped.length ? `<li><p class="note">Not on this day’s route:</p></li>` + p.skipped.map(s => row({ stop: s }, null)).join('') : '') + (S.stops.length ? '' : '<li class="empty">No shops yet. Use “Paste a list” to add them, or load a saved plan file there.</li>');
  drawLinks(p); drawMap(p);
  const st = S.set; $('s-traffic').value = st.traffic; $('s-walk').value = st.maxWalk; $('s-mode').value = st.mode; $('s-pickup').value = st.pickup; $('s-cross').checked = st.cross;
}
function row(r, i) {
  const s = r.stop, wait = r.begin - r.arrive, src = SRC[s.src];
  const l = r.leg ? `<div class="leg ${r.leg.mode}">${r.leg.mode === 'walk' ? 'Walk' : 'Ride'} ${Math.max(1, Math.round(r.leg.min))} min${wait >= 1 ? ` <span class="wait">then wait ${dur(wait)} for opening</span>` : ''}</div>` : '';
  const pin = s.pin === 'a' ? ' · pin is approximate' : '';
  return `<li class="${r.over > 0 ? 'late' : ''} ${s.done ? 'done' : ''}">${l}<div class="stop"><span class="n">${i == null ? '–' : i + 1}</span>
    <button id="o-${esc(s.id)}" data-open="${esc(s.id)}" aria-expanded="${openId === s.id}">${i == null ? '' : `<span class="tm">${hhmm(r.begin)}–${hhmm(r.leave)}</span>`}<span class="nm">${esc(s.name)}</span>${s.opt ? ' <span class="sub" style="display:inline">optional</span>' : ''}
    <span class="sub">${esc(s.addr || G.get(s.gid)?.address || s.q)}${pin}</span>${s.shut ? `<span class="sub warn">${esc(s.shut)}</span>` : `<span class="sub">Open ${hhmm(s.open)}–${hhmm(s.close)}${src ? ` (${src})` : ''}</span>`}${i == null && s.skip && !s.shut ? '<span class="sub">Optional, and there’s no time for it</span>' : ''}${r.over > 0 ? `<span class="sub warn">Closes ${dur(r.over)} before you’d finish here</span>` : ''}</button>
    <label class="tick"><input type="checkbox" id="t-${esc(s.id)}" data-done="${esc(s.id)}" aria-label="Visited ${esc(s.name)}"${s.done ? ' checked' : ''}></label></div>${openId === s.id ? editor(s, i) : ''}</li>`;
}
const gurl = s => { const u = G.get(s.gid)?.url || ''; return u.startsWith('https://') ? u : gmap(s.q); };
const gmap = q => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
function editor(s, i) {
  const f = (k, label, html) => `<label for="e-${k}">${label}${html}</label>`;
  return `<div class="edit" data-id="${esc(s.id)}"><div class="grid">${f('name', 'Name', `<input id="e-name" value="${esc(s.name)}">`)}${f('addr', 'Address', `<input id="e-addr" value="${esc(s.addr || '')}">`)}</div>
    <div class="grid">${f('open', 'Opens', `<input type="time" id="e-open" value="${hhmm(s.open)}">`)}${f('close', 'Closes', `<input type="time" id="e-close" value="${hhmm(s.close)}">`)}
    ${f('dwell', 'Minutes there', `<input type="number" id="e-dwell" min="0" max="600" inputmode="numeric" value="${s.dwell}">`)}${f('day', 'Day', `<select id="e-day">${S.days.map((d, k) => `<option value="${k}"${k === s.day ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}</select>`)}</div>
    ${f('pos', 'Position: paste coordinates or a full Google Maps link', `<input id="e-pos" value="${placed(s) ? s.lat + ', ' + s.lng : ''}">`)}
    ${G.has(s.gid) ? `<div>Matched on Google to <b>${esc(G.get(s.gid).name)}</b>, ${esc(G.get(s.gid).address)}. <button data-act="nog">Not this shop</button></div>` : ''}${s.own.src === 'you' && G.has(s.gid) ? '<button data-act="ghours">Use Google’s hours</button>' : ''}
    <label class="check"><input type="checkbox" id="e-opt"${s.opt ? ' checked' : ''}> Optional, skip if time runs out</label>
    <div class="acts"><a class="go" href="${esc(gurl(s))}" target="_blank" rel="noopener">Check hours on Google Maps</a><button data-act="pick">${picking === s.id ? 'Now tap the map' : 'Set pin on map'}</button>
    ${i == null || s.done ? '' : '<button data-act="up">Earlier</button><button data-act="down">Later</button>'}<button data-act="all">Use these hours for all assumed</button><button data-act="del">Remove</button></div></div>`;
}
function drawLost() {
  const l = act(day).filter(s => !placed(s) && !(s.gid && !tried.has(day)));
  $('lost').innerHTML = l.length ? `<p><b>${l.length} not on the map yet</b>, so not in the route. Look them up, or open one to paste its coordinates or tap its place on the map.</p><button id="b-find"${finding || busy ? ' disabled' : ''}>${finding || busy ? 'Looking up…' : 'Look up ' + (l.length === 1 ? 'its address' : 'their addresses')}</button>
    <ol style="list-style:none;padding:0;margin:8px 0 0">${l.map(s => row({ stop: s }, null)).join('')}</ol>` : '';
}
function drawLinks(p) {
  const r = p.rows.filter(x => !x.stop.done), parts = [];
  for (let i = 0; i < r.length - 1; i += 4) parts.push(r.slice(i, i + 5)); // 3 stops between ends is the most Google allows in a phone browser
  const all = p.rows.length - r.length;
  $('maps').innerHTML = parts.length ? `<h2>Open in Google Maps</h2><div class="acts">${parts.map((c, j) => {
    const e = x => encodeURIComponent(x.stop.q), walk = c.slice(1).every(x => x.leg.mode === 'walk');
    const u = `https://www.google.com/maps/dir/?api=1&origin=${e(c[0])}&destination=${e(c[c.length - 1])}${c.length > 2 ? '&waypoints=' + c.slice(1, -1).map(e).join('%7C') : ''}&travelmode=${walk ? 'walking' : S.set.mode}`;
    return `<a class="go" target="_blank" rel="noopener" href="${esc(u)}">Shops ${all + j * 4 + 1}–${all + j * 4 + c.length}${walk ? ', walking' : ''}</a>`; }).join('')}</div>` : '';
}
function drawMap(p) {
  if (!map) return;
  const pts = p.rows.map(r => ({ lat: r.stop.lat, lng: r.stop.lng })), f = day + ':' + p.rows.map(r => r.stop.id + r.stop.lat).sort().join(), fit = pts.length && f !== frame; frame = f;
  const pins = p.rows.map((r, i) => ({ at: pts[i], n: i + 1, name: r.stop.name, on: openId === r.stop.id, done: r.stop.done, color: r.over > 0 ? '#d92b1c' : r.stop.done ? '#7b8796' : '#0b4ea2',
    click: () => { openId = r.stop.id; draw(); $('o-' + r.stop.id)?.scrollIntoView({ block: 'center' }); } }));
  const legs = p.rows.slice(1).map((r, i) => ({ a: pts[i], b: pts[i + 1], walk: r.leg.mode === 'walk', faint: r.stop.done }));
  map(pins, legs, fit ? { top: 40, left: 40, right: 40, bottom: innerWidth > 760 ? Math.max(40, $('map').getBoundingClientRect().bottom - innerHeight + 40) : 40 } : null);
}
const clicked = (lat, lng) => { if (!picking) return; const s = S.stops.find(x => x.id === picking); picking = null; if (s) change(() => Object.assign(s.own, { lat: +lat.toFixed(6), lng: +lng.toFixed(6), pin: 'y' })); };
const script = src => new Promise((ok, no) => { const e = document.createElement('script'); e.src = src; e.onload = ok; e.onerror = no; document.head.append(e); });
async function startMap(key) {
  try { map = key ? await googleMap(key) : await openMap(); frame = ''; drawMap(plans[day]); }
  catch (e) { $('map').textContent = 'The map didn’t load. The route still works.'; }
}
async function googleMap(key) {
  window.gm_authFailure = () => say('Google refused the map key. Check that Maps JavaScript API is on and that the key allows this site’s address.');
  await new Promise((ok, no) => { window.mapReady = ok; script('https://maps.googleapis.com/maps/api/js?v=quarterly&loading=async&callback=mapReady&key=' + encodeURIComponent(key)).catch(no); });
  const g = google_(), m = new g.Map($('map'), { center: { lat: 10.785, lng: 106.7 }, zoom: 12, mapTypeControl: false, streetViewControl: false, gestureHandling: 'greedy', clickableIcons: false });
  let on = []; m.addListener('click', e => clicked(e.latLng.lat(), e.latLng.lng()));
  return (pins, legs, pad) => {
    on.forEach(x => x.setMap(null)); on = [];
    for (const l of legs) on.push(new g.Polyline({ map: m, path: [l.a, l.b], strokeColor: '#0b4ea2', strokeWeight: 4, strokeOpacity: l.walk ? 0 : l.faint ? .3 : .85, clickable: false, ...(l.walk ? { icons: [{ icon: { path: g.SymbolPath.CIRCLE, scale: 2, fillColor: '#0b4ea2', fillOpacity: l.faint ? .3 : 1, strokeOpacity: 0 }, repeat: '9px' }] } : {}) }));
    for (const p of pins) { const k = new g.Marker({ map: m, position: p.at, title: p.name, zIndex: p.on ? 999 : 500 - p.n, label: { text: String(p.n), color: '#fff', fontSize: '13px', fontWeight: '600' }, icon: { path: g.SymbolPath.CIRCLE, scale: 14, fillColor: p.color, fillOpacity: 1, strokeColor: p.on ? '#ffb400' : '#fff', strokeWeight: p.on ? 4 : 2 } }); k.addListener('click', p.click); on.push(k); }
    if (pad) { const b = new g.LatLngBounds(); pins.forEach(p => b.extend(p.at)); if (pins.length > 1) m.fitBounds(b, pad); else { m.setCenter(pins[0].at); m.setZoom(16); } }
  };
}
const google_ = () => window.google.maps;
async function openMap() {
  const cdn = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min', css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: cdn + '.css' });
  await Promise.all([new Promise((ok, no) => { css.onload = ok; css.onerror = no; document.head.append(css); }), script(cdn + '.js')]);
  const m = L.map('map', { zoomSnap: .5, maxZoom: 18, minZoom: 3 }).setView([10.785, 106.70], 12), layer = L.layerGroup().addTo(m); m.attributionControl.setPrefix('Leaflet');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m);
  m.on('click', e => clicked(e.latlng.lat, e.latlng.lng));
  return (pins, legs, pad) => {
    layer.clearLayers();
    for (const l of legs) L.polyline([l.a, l.b], { color: '#0b4ea2', weight: 4, opacity: l.faint ? .3 : .85, dashArray: l.walk ? '2 7' : null }).addTo(layer);
    for (const p of pins) L.marker(p.at, { icon: L.divIcon({ className: '', html: `<div class="pin ${p.on ? 'on' : ''}" style="background:${p.color}">${p.n}</div>`, iconSize: [28, 28] }), title: p.name, alt: `${p.n} ${p.name}`, zIndexOffset: p.on ? 2000 : -p.n }).on('click', p.click).addTo(layer);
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
  $('goog').innerHTML = !google ? '' : busy ? esc(busy) : n ? `<button id="b-link"${left ? '' : ' disabled'}>Get Google hours for ${n} shop${n > 1 ? 's' : ''}</button>${left ? '' : esc(WHY.cap)}` : act(day).some(s => G.has(s.gid)) ? 'Hours from Google Maps' : '';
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
  const pts = S.stops.filter(s => s.own.lat != null).map(s => ({ lat: s.own.lat, lng: s.own.lng, day: s.day })), key = pts.map(s => s.lat + ',' + s.lng).sort().join(';');
  const missing = S.days.some((_, d) => { const l = pts.filter(s => s.day === d || S.set.cross); return l.some(a => l.some(b => Route.roadSecs(a, b, roads) == null)); });
  if (!missing || pts.length < 2 || pts.length > 100 || key === roadTried) return; roadTried = key; // the service takes 100 places at most
  try {
    const j = await getJson(`https://router.project-osrm.org/table/v1/driving/${pts.map(s => s.lng + ',' + s.lat).join(';')}?annotations=duration`);
    if (j.code !== 'Ok') return; roads = [Route.table(pts, j.durations)];
    try { localStorage.setItem(KEY + '-roads', JSON.stringify({ pts: pts.map(({ lat, lng }) => ({ lat, lng })), dur: j.durations })); } catch (e) { }
    settle();
  } catch (e) { } // straight-line estimates stay in use
}
const redraw = () => { if (!document.activeElement?.closest?.('.edit')) draw(); };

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

function wire() {
  $('tabs').onclick = e => { const b = e.target.closest('[data-d]'); if (b) { day = +b.dataset.d; openId = null; picking = null; draw(); $('tab-' + day).focus(); show(); return; }
    if (e.target.id === 'b-day') change(() => { S.days.push(newDay(S.days.length + 1)); S.order.push([]); S.orig.push([]); day = S.days.length - 1; openId = null; }, 'keep'); };
  $('btn-undo').onclick = () => { if (undo.length) { S = JSON.parse(undo.pop()); apply(); save(); draw(); show(); } };
  $('btn-copy').onclick = copy; $('btn-import').onclick = () => { $('imp-msg').textContent = ''; $('dlg').showModal(); }; $('imp-x').onclick = () => $('dlg').close();
  $('imp').onsubmit = e => { e.preventDefault(); if (bring($('txt').value, e.submitter?.value || 'replace')) { $('txt').value = ''; $('dlg').close(); } else $('imp-msg').textContent = 'No shops found. Put one per line, or paste Google Maps links.'; };
  $('side').addEventListener('click', e => {
    const o = e.target.closest('[data-open]'); if (o) { openId = openId === o.dataset.open ? null : o.dataset.open; picking = null; draw(); $(o.id)?.focus({ preventScroll: true }); return; }
    if (e.target.id === 'b-opt') return change(() => { }, 'force');
    if (e.target.id === 'b-now') { const n = new Date(); return change(() => S.days[day].at = n.getHours() * 60 + n.getMinutes(), 'force'); }
    if (e.target.id === 'b-find') return void (google && left ? link(act(day).filter(s => !placed(s))) : find());
    if (e.target.id === 'b-link') return void link(unlinked());
    if (e.target.id === 'b-noday') return change(() => { const d = day; S.days.splice(d, 1); S.order.splice(d, 1); S.orig.splice(d, 1); S.stops.forEach(s => { if (s.day > d) s.day--; }); tried.clear(); day = Math.max(0, d - 1); }, 'keep');
    const a = e.target.dataset.act; if (!a) return; const s = S.stops.find(x => x.id === openId); if (!s) return;
    if (a === 'pick') { picking = picking ? null : s.id; draw(); if (picking) $('map').scrollIntoView({ block: 'nearest' }); }
    if (a === 'del') change(() => { S.stops = S.stops.filter(x => x !== s); S.days.forEach(d => { if (d.first === s.id) d.first = null; }); openId = null; });
    if (a === 'all') change(() => S.stops.forEach(x => { if (x.own.src === 'assumed') Object.assign(x.own, { open: s.open, close: s.close, src: s.own.src === 'you' ? 'you' : 'assumed' }); }));
    if (a === 'nog') change(() => { s.gid = null; s.nog = true; });
    if (a === 'ghours') change(() => { s.own.src = 'assumed'; });
    if (a === 'up' || a === 'down') change(() => { const r = plans[day].rows.map(x => x.stop.id), i = r.indexOf(s.id), j = i + (a === 'up' ? -1 : 1);
      if (j < 0 || j >= r.length || S.stops.find(x => x.id === r[j]).done) return; [r[i], r[j]] = [r[j], r[i]]; S.order[day] = [...r, ...S.order[day].filter(x => !r.includes(x))]; S.manual = true; }, 'keep');
  });
  $('side').addEventListener('change', e => {
    const t = e.target, D = S.days[day], v = mins(t.value);
    if (t.dataset.done) return change(() => { const s = S.stops.find(x => x.id === t.dataset.done); s.done = t.checked; s.skip = false; D.at = null;
      const o = S.order[day], dn = o.filter(id => id !== s.id && S.stops.find(x => x.id === id).done); if (t.checked) S.order[day] = [...dn, s.id, ...o.filter(id => id !== s.id && !dn.includes(id))]; else S.order[day] = [...dn, ...o.filter(id => !dn.includes(id))]; });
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
    if (f === 'dwell') return change(() => s.dwell = Math.min(600, Math.max(0, +t.value || 0)));
    if (f === 'opt') return change(() => s.opt = t.checked);
    if (f === 'day') return change(() => { const to = +t.value; S.days[s.day].first === s.id && (S.days[s.day].first = null); s.day = to; s.done = false; tried.delete(to); S.orig.forEach((o, d) => S.orig[d] = o.filter(id => id !== s.id)); S.orig[to].push(s.id); });
    if (f === 'pos') { const c = Route.coords(t.value); if (!c) { say('That has no coordinates in it. Short maps.app.goo.gl links don’t carry them; open the link and copy the long address, or tap the map.'); return draw(); } say(''); return change(() => Object.assign(s.own, c, { pin: 'y' })); }
  });
  $('imp-file').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return; let p; try { p = JSON.parse(await f.text()); } catch (x) { }
    if (!valid(p) || p.stops.some(s => typeof s.q !== 'string' || typeof s.id !== 'string' || !(s.day in p.days))) return $('imp-msg').textContent = 'That isn’t a plan file saved from this app.';
    undo.push(JSON.stringify(S)); S = unpack(p); tried.clear(); G.clear(); day = 0; openId = null; apply(); save(); draw(); show(); wantRoads(); $('dlg').close();
  };
  $('btn-file').onclick = () => { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(pack(), null, 1)], { type: 'application/json' })), download: 'route-plan.json' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  $('btn-out').onclick = async () => { await push(); if (dirty) return say('Your last changes aren’t saved to the server yet, so you’re still signed in. Try again when you have a connection.'); try { await api('logout', 'POST'); localStorage.removeItem(KEY); localStorage.removeItem(KEY + '-roads'); } catch (e) { return say('Couldn’t sign out. Try again when you have a connection.'); } location.reload(); };
  document.addEventListener('visibilitychange', refresh); addEventListener('online', refresh);
}
async function boot() {
  $('login').addEventListener('cancel', e => e.preventDefault());
  $('lf').onsubmit = async e => {
    e.preventDefault(); $('lf-msg').textContent = '';
    try { await api('login', 'POST', { password: $('pw').value }); $('pw').value = ''; $('login').close(); S ? refresh() : load(); }
    catch (x) { $('lf-msg').textContent = x.code === 'wrong_password' ? 'That’s not the password.' : x.code === 'locked' ? 'Too many tries. Wait 15 minutes.' : 'Can’t reach the server. Try again.'; }
  };
  await load();
}
async function load() {
  let here, j; try { here = JSON.parse(localStorage.getItem(KEY)); } catch (e) { } if (!valid(here?.plan)) here = null;
  try { const r = JSON.parse(localStorage.getItem(KEY + '-roads')); if (r) roads = [Route.table(r.pts, r.dur)]; } catch (e) { }
  try { j = await api('plan'); } catch (e) { if (e.status === 401) return login(); if (!here) return say('Can’t reach the server. Check your connection and reload.'); }
  if (j) { google = j.google; left = j.left; }
  if (here && (!j || here.dirty)) { S = unpack(here.plan); rev = here.rev; dirty = here.dirty; }
  else { S = valid(j.plan) ? unpack(j.plan) : fresh(); rev = j.rev; }
  $('about').textContent = (google ? 'Hours and pins come from Google Maps; ride times' : 'Ride times') + ' use OpenStreetMap roads scaled for traffic, not live traffic, or straight-line distance where no road time is known. Your plan is saved on this app’s server.';
  apply(); wire(); draw(); keepLocal();
  if (!j) say('No connection. Showing the copy on this device.'); else if (dirty) { if (j.rev === rev) push(); else conflict(j); }
  startMap(j?.mapsKey); show(); wantRoads();
}
boot();
}

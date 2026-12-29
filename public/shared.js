// The page behind a share link. It only ever reads: one address, asked again every 15 seconds while the page is in view.
{
const $ = id => document.getElementById(id), esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';'), phone = matchMedia('(max-width:760px)');
const hhmm = m => { m = Math.round(m); return String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }, dur = m => { m = Math.round(m); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : ''); };
const fmt = (iso, o) => new Date(iso + 'T12:00').toLocaleDateString('en-GB', o), shortDay = D => D.date ? fmt(D.date, { weekday: 'short', day: 'numeric' }) : D.name, longDay = D => D.date ? fmt(D.date, { weekday: 'long', day: 'numeric', month: 'long' }) : D.name;
const RIDE = { transit: 'Metro or bus, about', driving: 'Ride', 'two-wheeler': 'Ride' }, path = location.pathname.replace(/\/+$/, '');
let T = null, raw = '', day = 0, pick = null, map = null, frame = '', app = '', at = null, loading = false;

// ---- Google Maps links. They open from wherever the visitor's phone is.
const enc = encodeURIComponent, dirs = s => `https://www.google.com/maps/dir/?api=1&destination=${enc(s.q)}${s.gid ? '&destination_place_id=' + enc(s.gid) : ''}&travelmode=${s.go !== 'ride' ? 'walking' : T.mode}`;
const groups = l => { const g = []; l.forEach((s, i) => { if (!i || s.go === 'ride') g.push([]); g[g.length - 1].push(s); }); return g; };
function links(shops) { // the most stops Google takes in a phone browser is 3 between the ends, and none by metro
  const l = shops.filter(s => !s.done), parts = [], no = s => shops.indexOf(s) + 1; for (const g of T.mode === 'transit' ? groups(l) : [l]) for (let i = 0; i < g.length - 1; i += 4) parts.push(g.slice(i, i + 5));
  return parts.length ? `<h2>Open in Google Maps</h2><div class="acts">${parts.map(c => { const walk = c.slice(1).every(s => s.go === 'walk'), z = c[c.length - 1];
    return `<a class="go" target="_blank" rel="noopener" href="${esc(`https://www.google.com/maps/dir/?api=1&origin=${enc(c[0].q)}&destination=${enc(z.q)}${c.length > 2 ? '&waypoints=' + c.slice(1, -1).map(s => enc(s.q)).join('%7C') : ''}&travelmode=${walk ? 'walking' : T.mode}`)}">Shops ${no(c[0])}–${no(z)}${walk ? ', walking' : ''}</a>`; }).join('')}</div>` : '';
}

// ---- opening hours: the day's, and the whole week when you tap them
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], spans = l => !l.length ? 'Closed' : l.map(([a, b]) => b - a >= 1439 ? '24 hours' : hhmm(a) + '–' + hhmm(b)).join(', ');
function hours(s, D, k) {
  const h = s.hours; if (!h) return ''; const at = D.date ? new Date(D.date + 'T12:00').getDay() : -1, head = h.day ? h.day.length ? 'Open ' + spans(h.day) : 'Closed that day' : 'Opening hours'; if (!h.week) return `<span class="hrs">${head}</span>`;
  const odd = h.day && spans(h.day) !== spans(h.week[at]); // a holiday, say
  return `<details class="hrs" data-k="${k}"><summary>${head}</summary><table>${[1, 2, 3, 4, 5, 6, 0].map(d => `<tr${d === at ? ' class="at"' : ''}><th scope="row">${DAYS[d]}</th><td>${spans(h.week[d]).split(', ').map(x => `<span>${x}</span>`).join(', ')}</td></tr>`).join('')}</table>${odd ? `<p>${esc(longDay(D))} is different: ${h.day.length ? spans(h.day) : 'closed'}.</p>` : ''}</details>`;
}

// ---- drawing
const area = g => { const n = {}; g.forEach(s => { if (s.area) n[s.area] = (n[s.area] || 0) + 1; }); return Object.keys(n).sort((a, b) => n[b] - n[a]).slice(0, 2).join(' and '); };
const waits = w => w >= 1 ? `, then wait ${dur(w)} for opening` : '';
function draw() {
  const D = T.days[day], l = D?.shops || [], next = l.find(s => !s.done); document.title = T.name; $('name').textContent = T.name;
  $('tabs').parentElement.hidden = T.days.length < 2; $('tabs').innerHTML = T.days.map((x, d) => `<button role="tab" id="tab-${d}" data-d="${d}" aria-selected="${d === day}">${esc(shortDay(x)).replace(/^(\S+) (\S+)$/, '<span>$1</span> <b>$2</b>')}</button>`).join('');
  $('sum').innerHTML = !D ? 'This day is no longer in the plan.' : `<b>${esc(longDay(D))}</b><br>${D.off && !l.length ? 'Day off' : l.length ? `${l.length} ${l.length > 1 ? 'shops' : 'shop'}, ${hhmm(Math.min(...l.map(s => s.begin)))}–${hhmm(Math.max(...l.map(s => s.leave)))}` : 'No shops planned yet.'}`;
  const open = new Set([...document.querySelectorAll('.hrs[open]')].map(x => x.dataset.k)); let i = 0; const lost = l.filter(s => s.lat == null).length;
  $('list').innerHTML = groups(l).map((g, w) => { const a = area(g), n = i + 1, first = a.split(' and ')[0], near = Look.local(first), head = a ? esc(a) : g.length > 1 ? `Shops ${n} to ${n + g.length - 1}` : 'Shop ' + n;
    return `<li class="group area a${w % 5}">${g[0].go === 'ride' ? `<p class="ride">${RIDE[T.mode] || 'Ride'} ${Math.round(g[0].min)} min${waits(g[0].wait)}</p>` : ''}<h2><b>${head}</b>${near ? `<i lang="zh-Hant">${near}</i>` : ''}<span>${g.length > 1 ? g.length + ' on foot' : ''}</span><em aria-hidden="true">${near || (a ? esc(first) : head)}</em></h2><ol>${g.map(s => { const k = i++;
      return `<li id="shop-${k}" class="${s.done ? 'done' : ''} ${s === next ? 'next' : ''} ${pick === k ? 'on' : ''}">${s.go === 'walk' ? `<p class="leg">Walk ${Math.max(1, Math.round(s.min))} min${waits(s.wait)}</p>` : ''}<div class="stop${s.done ? '' : ' timed'}"><span class="n">${k + 1}</span><div class="what" data-open>${s.done ? '' : `<b class="t">${hhmm(s.begin)}</b> `}<span class="nm">${esc(s.name)}</span><span class="sub">${s.done ? 'Visited' : `<b>${hhmm(s.begin)}</b>until ${hhmm(s.leave)}`}</span>${s.note ? `<span class="sub note1">“${esc(s.note)}”</span>` : ''}</div><a class="go" target="_blank" rel="noopener" href="${esc(dirs(s))}" aria-label="Directions to ${esc(s.name)}">Directions</a></div>${ShopLinks.line(s, hours(s, D, day + ':' + s.name))}</li>`; }).join('')}</ol></li>`; }).join('');
  document.querySelectorAll('.hrs[data-k]').forEach(x => { x.open = open.has(x.dataset.k); });
  $('maps').innerHTML = links(l); $('about').textContent = (T.google ? 'Opening hours from Google Maps. ' : '') + (lost ? `${lost} of these ${lost > 1 ? 'aren’t' : 'isn’t'} on the map, but Directions still ${lost > 1 ? 'work' : 'works'}. ` : '') + 'Times are estimates and can change. You can look at this plan but not change it.'; drawMap();
}
const status = t => { $('state').textContent = t; };
function gone() { T = null; raw = ''; document.title = 'Link not found'; document.body.classList.add('alone'); $('map').hidden = true; $('side').innerHTML = '<div id="gone"><h1>This link doesn’t work</h1><p>It may have been turned off, or part of it is missing. Ask the person who sent it for a new one.</p></div>'; }

async function load() {
  if (loading || document.hidden || !$('state')) return; loading = true;
  try {
    const r = await fetch(path + '/plan', { signal: AbortSignal.timeout(14000), credentials: 'omit' }), v = r.headers.get('X-App'); if (r.status === 404) return gone(); if (!r.ok) throw 0;
    const t = await r.text(); if (v) { if (app && v !== app) return location.reload(); app = v; } at = new Date(); status('');
    if (t === raw) return; raw = t; const first = !T, was = T?.days[day]?.date; T = JSON.parse(t);
    if (first) { day = Math.max(0, T.days.findIndex(D => D.date === new Date().toLocaleDateString('en-CA'))); draw(); startMap(T.mapsKey); return; }
    const same = was ? T.days.findIndex(D => D.date === was) : day; day = Math.max(0, Math.min(same, T.days.length - 1)); pick = null; draw();
  } catch (e) { if (T) status(`No connection. This is the plan as of ${hhmm(at.getHours() * 60 + at.getMinutes())}.`); else { $('name').textContent = 'Can’t load the plan'; status('Check your connection. It tries again by itself.'); } }
  finally { loading = false; }
}

// ---- the map, from map.js, drawn as in the app
function drawMap() {
  if (!map || !T) return; const l = T.days[day]?.shops || [], next = l.find(s => !s.done), walk = groups(l).flatMap((g, k) => g.map(() => k)), look = Look.map(), on = l.map((s, i) => ({ s, i, at: { lat: s.lat, lng: s.lng } })).filter(x => x.s.lat != null);
  const f = day + ':' + on.map(x => x.s.lat + ',' + x.s.lng).sort().join(), fit = on.length && f !== frame; frame = f;
  map(on.map(({ s, i, at }) => { const [color, text, edge] = s === next ? look.next : s.done ? look.done : look.pin(walk[i]);
    return { at, n: i + 1, name: s.name, on: pick === i, top: s === next || pick === i, color, text, edge, face: look.face, sign: look.sign, click: () => { pick = i; draw(); $('shop-' + i)?.scrollIntoView({ block: phone.matches ? 'start' : 'center' }); } }; }),
    [...on.filter(x => x.s.done), ...on.filter(x => !x.s.done)].map((x, k, run) => ({ a: run[k - 1]?.at, b: x.at, faint: x.s.done, ...look.leg(x.s.go === 'walk', walk[x.i]) })).slice(1), fit ? { top: 40, left: 32, right: 32, bottom: 40 } : null);
}
async function startMap(key) { try { map = await RouteMap({ box: $('map'), key }); frame = ''; drawMap(); } catch (e) { $('map').textContent = 'The map didn’t load. The plan is still here.'; } }
Look.onchange(() => { map?.look?.(); if (T) draw(); });
$('tabs').onclick = e => { const b = e.target.closest('[data-d]'); if (b) { day = +b.dataset.d; pick = null; draw(); $('tab-' + day).focus({ preventScroll: true }); } };
document.addEventListener('visibilitychange', load); for (const e of ['online', 'pageshow', 'focus']) addEventListener(e, load); /* phones don't always say a page is back in view */ setInterval(load, 15e3); load();
}

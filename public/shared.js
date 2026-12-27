// The page behind a share link. It only ever reads: one address, asked again every minute while the page is in view.
{
const $ = id => document.getElementById(id), esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';'), phone = matchMedia('(max-width:760px)'), night = matchMedia('(prefers-color-scheme:dark)');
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

// ---- drawing
const area = g => { const n = {}; g.forEach(s => { if (s.area) n[s.area] = (n[s.area] || 0) + 1; }); return Object.keys(n).sort((a, b) => n[b] - n[a]).slice(0, 2).join(' and '); };
const waits = w => w >= 1 ? `, then wait ${dur(w)} for opening` : '';
function draw() {
  const D = T.days[day], l = D?.shops || [], next = l.find(s => !s.done); document.title = T.name; $('name').textContent = T.name;
  $('tabs').parentElement.hidden = T.days.length < 2; $('tabs').innerHTML = T.days.map((x, d) => `<button role="tab" id="tab-${d}" data-d="${d}" aria-selected="${d === day}">${esc(shortDay(x))}</button>`).join('');
  $('sum').innerHTML = !D ? 'This day is no longer in the plan.' : `<b>${esc(longDay(D))}</b><br>${D.off && !l.length ? 'Day off' : l.length ? `${l.length} ${l.length > 1 ? 'shops' : 'shop'}, ${hhmm(l[0].begin)}–${hhmm(l[l.length - 1].leave)}` : 'No shops planned yet.'}`;
  let i = 0; const lost = l.filter(s => s.lat == null).length;
  $('list').innerHTML = groups(l).map(g => { const a = area(g), n = i + 1;
    return `<li class="group">${g[0].go === 'ride' ? `<p class="ride">${RIDE[T.mode] || 'Ride'} ${Math.round(g[0].min)} min${waits(g[0].wait)}</p>` : ''}<h2>${a ? esc(a) : g.length > 1 ? `Shops ${n} to ${n + g.length - 1}` : 'Shop ' + n}<span>${g.length > 1 ? g.length + ' on foot' : ''}</span></h2><ol>${g.map(s => { const k = i++;
      return `<li id="shop-${k}" class="${s.done ? 'done' : ''} ${s === next ? 'next' : ''} ${pick === k ? 'on' : ''}">${s.go === 'walk' ? `<p class="leg">Walk ${Math.max(1, Math.round(s.min))} min${waits(s.wait)}</p>` : ''}<div class="stop"><span class="n">${k + 1}</span><div class="what"><span class="nm">${esc(s.name)}</span><span class="sub">${s.done ? 'Visited' : `<b>${hhmm(s.begin)}</b>until ${hhmm(s.leave)}`}</span>${s.note ? `<span class="sub note1">“${esc(s.note)}”</span>` : ''}</div><a class="go" target="_blank" rel="noopener" href="${esc(dirs(s))}" aria-label="Directions to ${esc(s.name)}">Directions</a></div></li>`; }).join('')}</ol></li>`; }).join('');
  $('maps').innerHTML = links(l); $('about').textContent = (lost ? `${lost} of these ${lost > 1 ? 'aren’t' : 'isn’t'} on the map, but Directions still ${lost > 1 ? 'work' : 'works'}. ` : '') + 'Times are estimates and can change. You can look at this plan but not change it.'; drawMap();
}
const status = t => { $('state').textContent = t; };
function gone() { T = null; raw = ''; document.title = 'Link not found'; document.body.classList.add('alone'); $('map').hidden = true; $('side').innerHTML = '<div id="gone"><h1>This link doesn’t work</h1><p>It may have been turned off, or part of it is missing. Ask the person who sent it for a new one.</p></div>'; }

async function load() {
  if (loading || document.hidden || !$('state')) return; loading = true;
  try {
    const r = await fetch(path + '/plan', { signal: AbortSignal.timeout(30000), credentials: 'omit' }), v = r.headers.get('X-App'); if (r.status === 404) return gone(); if (!r.ok) throw 0;
    const t = await r.text(); if (v) { if (app && v !== app) return location.reload(); app = v; } at = new Date(); status('');
    if (t === raw) return; raw = t; const first = !T, was = T?.days[day]?.date; T = JSON.parse(t);
    if (first) { day = Math.max(0, T.days.findIndex(D => D.date === new Date().toLocaleDateString('en-CA'))); draw(); startMap(T.mapsKey); return; }
    const same = was ? T.days.findIndex(D => D.date === was) : day; day = Math.max(0, Math.min(same, T.days.length - 1)); pick = null; draw();
  } catch (e) { if (T) status(`No connection. This is the plan as of ${hhmm(at.getHours() * 60 + at.getMinutes())}.`); else { $('name').textContent = 'Can’t load the plan'; status('Check your connection. It tries again by itself.'); } }
  finally { loading = false; }
}

// ---- the map: Google's when the app uses Google, otherwise OpenStreetMap
const LINE = () => getComputedStyle(document.body).color;
const paper = () => getComputedStyle(document.body).backgroundColor;
function drawMap() {
  if (!map || !T) return; const l = T.days[day]?.shops || [], next = l.find(s => !s.done), on = l.map((s, i) => ({ s, i })).filter(x => x.s.lat != null), f = day + ':' + on.map(x => x.s.lat + ',' + x.s.lng).sort().join(), fit = on.length && f !== frame; frame = f;
  const go = getComputedStyle(document.documentElement).getPropertyValue('--go').trim() || '#ffd400', ink = LINE(), bg = paper();
  map(on.map(({ s, i }) => { const [color, text] = s === next ? [go, '#111'] : s.done ? ['#8b8b8b', '#fff'] : [ink, bg]; return { at: { lat: s.lat, lng: s.lng }, n: i + 1, name: s.name, on: pick === i, top: s === next || pick === i, color, text, edge: s === next ? '#111' : bg, click: () => { pick = i; draw(); $('shop-' + i)?.scrollIntoView({ block: phone.matches ? 'start' : 'center' }); } }; }),
    on.slice(1).map((x, k) => ({ a: { lat: on[k].s.lat, lng: on[k].s.lng }, b: { lat: x.s.lat, lng: x.s.lng }, walk: x.s.go === 'walk', faint: x.s.done })), fit);
}
const script = src => new Promise((ok, no) => { const e = document.createElement('script'); e.src = src; e.onload = ok; e.onerror = no; document.head.append(e); });
async function startMap(key) { try { map = key ? await googleMap(key) : await openMap(); frame = ''; drawMap(); } catch (e) { $('map').textContent = 'The map didn’t load. The plan is still here.'; } }
const GREY = () => night.matches ? [{ stylers: [{ saturation: -100 }] }, { elementType: 'geometry', stylers: [{ color: '#232323' }] }, { elementType: 'labels.text.fill', stylers: [{ color: '#9a9a9a' }] }, { elementType: 'labels.text.stroke', stylers: [{ color: '#191919' }] }, { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#383838' }] }, { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#111111' }] }, { featureType: 'poi', stylers: [{ visibility: 'off' }] }] : [{ stylers: [{ saturation: -100 }, { lightness: 12 }] }, { featureType: 'poi', stylers: [{ visibility: 'off' }] }];
async function googleMap(key) {
  await new Promise((ok, no) => { window.mapReady = ok; script('https://maps.googleapis.com/maps/api/js?v=quarterly&loading=async&callback=mapReady&key=' + enc(key)).catch(no); });
  const g = window.google.maps, m = new g.Map($('map'), { center: { lat: 20, lng: 112 }, zoom: 3, styles: GREY(), zoomControl: !phone.matches, cameraControl: false, fullscreenControl: false, mapTypeControl: false, streetViewControl: false, gestureHandling: 'greedy', clickableIcons: false }); let on = [];
  night.addEventListener('change', () => { m.setOptions({ styles: GREY() }); drawMap(); });
  return (pins, legs, fit) => {
    on.forEach(x => x.setMap(null)); on = []; const ink = LINE();
    for (const l of legs) on.push(new g.Polyline({ map: m, path: [l.a, l.b], strokeColor: ink, strokeWeight: 4, strokeOpacity: l.walk ? 0 : l.faint ? .3 : .85, clickable: false, ...(l.walk ? { icons: [{ icon: { path: g.SymbolPath.CIRCLE, scale: 2, fillColor: ink, fillOpacity: l.faint ? .3 : 1, strokeOpacity: 0 }, repeat: '9px' }] } : {}) }));
    for (const p of pins) { const k = new g.Marker({ map: m, position: p.at, title: p.name, zIndex: p.top ? 999 : 500 - p.n, label: { text: String(p.n), color: p.text, fontSize: '13px', fontWeight: '600' }, icon: { path: g.SymbolPath.CIRCLE, scale: p.on ? 17 : 13, fillColor: p.color, fillOpacity: 1, strokeColor: p.edge, strokeWeight: 2 } }); k.addListener('click', p.click); on.push(k); }
    if (fit) { const b = new g.LatLngBounds(); pins.forEach(p => b.extend(p.at)); if (pins.length > 1) m.fitBounds(b, 40); else { m.setCenter(pins[0].at); m.setZoom(16); } }
  };
}
async function openMap() {
  const cdn = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min', css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: cdn + '.css' });
  await Promise.all([new Promise((ok, no) => { css.onload = ok; css.onerror = no; document.head.append(css); }), script(cdn + '.js')]);
  const m = L.map('map', { zoomSnap: .5, maxZoom: 18, minZoom: 2, zoomControl: !phone.matches }).setView([20, 112], 3), layer = L.layerGroup().addTo(m); m.attributionControl.setPrefix('Leaflet');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m); new ResizeObserver(() => m.invalidateSize()).observe($('map')); night.addEventListener('change', drawMap);
  return (pins, legs, fit) => {
    layer.clearLayers(); for (const l of legs) L.polyline([l.a, l.b], { color: LINE(), weight: 4, opacity: l.faint ? .3 : .85, dashArray: l.walk ? '2 7' : null }).addTo(layer);
    for (const p of pins) L.marker(p.at, { icon: L.divIcon({ className: '', html: `<div class="pin ${p.on ? 'on' : ''}" style="background:${p.color};color:${p.text};border-color:${p.edge}">${p.n}</div>`, iconSize: [28, 28] }), title: p.name, alt: `${p.n} ${p.name}`, zIndexOffset: p.top ? 2000 : -p.n }).on('click', p.click).addTo(layer);
    if (fit) m.fitBounds(L.latLngBounds(pins.map(p => p.at)), { padding: [40, 40], maxZoom: 16 });
  };
}
$('tabs').onclick = e => { const b = e.target.closest('[data-d]'); if (b) { day = +b.dataset.d; pick = null; draw(); $('tab-' + day).focus({ preventScroll: true }); } };
document.addEventListener('visibilitychange', load); addEventListener('online', load); setInterval(load, 60e3); load();
}

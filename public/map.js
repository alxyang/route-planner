// The map, for the app and the shared page: Google's when there's a key, otherwise OpenStreetMap. Gives back a function that draws pins and legs, in the theme's colours.
function RouteMap({ box, key, tapped = () => { }, refused = () => { } }) {
const phone = matchMedia('(max-width:760px)'), night = matchMedia('(prefers-color-scheme:dark)');
const script = src => new Promise((ok, no) => { const e = document.createElement('script'); e.src = src; e.onload = ok; e.onerror = no; document.head.append(e); });
const STYLE = () => Look.tiles() || (night.matches ? [{ stylers: [{ saturation: -100 }] }, { elementType: 'geometry', stylers: [{ color: '#232323' }] }, { elementType: 'labels.text.fill', stylers: [{ color: '#9a9a9a' }] }, { elementType: 'labels.text.stroke', stylers: [{ color: '#191919' }] }, { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#383838' }] }, { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#111111' }] }, { featureType: 'poi', stylers: [{ visibility: 'off' }] }]
  : [{ stylers: [{ saturation: -100 }, { lightness: 12 }] }, { featureType: 'poi', stylers: [{ visibility: 'off' }] }, { featureType: 'transit.station', elementType: 'labels', stylers: [{ visibility: 'on' }] }]);
async function googleMap(key) {
  window.gm_authFailure = () => refused();
  await new Promise((ok, no) => { window.mapReady = ok; script('https://maps.googleapis.com/maps/api/js?v=quarterly&loading=async&callback=mapReady&key=' + encodeURIComponent(key)).catch(no); });
  const g = window.google.maps, m = new g.Map(box, { center: { lat: 20, lng: 112 }, zoom: 3, styles: STYLE(), zoomControl: !phone.matches, cameraControl: false, fullscreenControl: false, mapTypeControl: false, streetViewControl: false, gestureHandling: 'greedy', clickableIcons: false });
  let on = []; m.addListener('click', e => tapped(e.latLng.lat(), e.latLng.lng()));
  const paint = (pins, legs, pad) => {
    on.forEach(x => x.setMap(null)); on = [];
    for (const l of legs) { const o = l.faint ? .3 : 1, icon = l.kind === 'dots' ? { path: g.SymbolPath.CIRCLE, scale: 2, fillColor: l.color, fillOpacity: o, strokeOpacity: 0 } : { path: 'M0,-1 0,1', scale: 4, strokeColor: l.color, strokeWeight: l.width, strokeOpacity: o };
      on.push(new g.Polyline({ map: m, path: [l.a, l.b], strokeColor: l.color, strokeWeight: l.width, strokeOpacity: l.kind === 'line' ? l.faint ? .3 : .9 : 0, clickable: false, ...(l.kind === 'line' ? {} : { icons: [{ icon, repeat: l.kind === 'dots' ? '9px' : '14px' }] }) })); }
    for (const p of pins) { const k = new g.Marker({ map: m, position: p.at, title: p.name, zIndex: p.top ? 999 : 500 - p.n, label: { text: String(p.n), color: p.text, fontSize: '13px', fontWeight: '600', ...(p.face ? { fontFamily: p.face + ', sans-serif' } : {}) }, icon: { path: p.sign ? 'M-9,-13H9Q11,-13 11,-11V11Q11,13 9,13H-9Q-11,13 -11,11V-11Q-11,-13 -9,-13Z' : g.SymbolPath.CIRCLE, scale: (p.on ? 1.3 : 1) * (p.sign ? 1 : 13), fillColor: p.color, fillOpacity: 1, strokeColor: p.edge, strokeWeight: 2 } }); k.addListener('click', p.click); on.push(k); }
    if (pad) { const b = new g.LatLngBounds(); pins.forEach(p => b.extend(p.at)); if (pins.length > 1) m.fitBounds(b, pad); else { m.setCenter(pins[0].at); m.setZoom(16); } }
  };
  return Object.assign(paint, { look: () => m.setOptions({ styles: STYLE() }) });
}
async function openMap() {
  const cdn = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min', css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: cdn + '.css' });
  await Promise.all([new Promise((ok, no) => { css.onload = ok; css.onerror = no; document.head.append(css); }), script(cdn + '.js')]);
  const m = L.map(box, { zoomSnap: .5, maxZoom: 18, minZoom: 2, zoomControl: !phone.matches }).setView([20, 112], 3), layer = L.layerGroup().addTo(m); m.attributionControl.setPrefix('Leaflet');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m);
  m.on('click', e => tapped(e.latlng.lat, e.latlng.lng));
  new ResizeObserver(() => m.invalidateSize()).observe(box);
  return (pins, legs, pad) => {
    layer.clearLayers();
    for (const l of legs) L.polyline([l.a, l.b], { color: l.color, weight: l.width, opacity: l.faint ? .3 : .9, dashArray: { dots: '1 8', dash: '9 7' }[l.kind] }).addTo(layer);
    for (const p of pins) L.marker(p.at, { icon: L.divIcon({ className: '', html: `<div class="pin ${p.on ? 'on' : ''} ${p.sign ? 'sign' : ''}" style="background:${p.color};color:${p.text};border-color:${p.edge}">${p.n}</div>`, iconSize: [28, 28] }), title: p.name, alt: `${p.n} ${p.name}`, zIndexOffset: p.top ? 2000 : -p.n }).on('click', p.click).addTo(layer);
    if (pad) m.fitBounds(L.latLngBounds(pins.map(p => p.at)), { paddingTopLeft: [pad.left, pad.top], paddingBottomRight: [pad.right, pad.bottom], maxZoom: 16 });
  };
}
return key ? googleMap(key) : openMap();
}

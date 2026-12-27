// The themes: which one this device uses, and what CSS can't reach (the map's colours, the fonts, the home screen icon). Loaded in the head, so the page never flashes another theme. The rest is in themes.css.
const Look = (() => {
  const KEY = 'route-planner-look', root = document.documentElement, night = matchMedia('(prefers-color-scheme:dark)');
  const F = 'https://fonts.googleapis.com/css2?display=swap&', only = t => '&text=' + encodeURIComponent(t), LATIN = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('') + '’‘“”–—…·éèàùâêîôûçñäöü';
  // Local names for the area signs. A new character here also has to go into signs.woff2 (see the README). An area that isn't here shows as you wrote it.
  const ZH = { 'Chifeng St': '赤峰街', 'Zhongxiao Dunhua': '忠孝敦化', 'Zhongxiao Fuxing': '忠孝復興', 'Dihua St': '迪化街', Dadaocheng: '大稻埕', Xinyi: '信義', Songjiang: '松江', Ximending: '西門町', Minsheng: '民生社區', 'Da’an': '大安', 'South Da’an': '大安南', 'East District': '東區', Zhongshan: '中山', Yongkang: '永康街', Gongguan: '公館', Shida: '師大', Shilin: '士林', Songshan: '松山', Fujin: '富錦街', Datong: '大同', Wanhua: '萬華', Neihu: '內湖', Beitou: '北投', Tianmu: '天母', Tamsui: '淡水' };
  // Each colour that depends on light or dark is [light, dark]. A pin is [fill, number, edge].
  const NAVY = '#0D1B2A', LINES = [['#0A5AD6', '#3F86F5'], ['#D6361F', '#E8523C'], ['#0B7A4B', '#1C9A64'], ['#7A3FC0', '#9A66DB'], ['#B45309', '#C96A1B']], SIGNS = ['#D62A31', '#0B7F57', '#2F62E6', '#C2298A', '#8450E0'];
  const ALL = {
    minimal: { name: 'Minimal', bar: ['#ffffff', '#111111'] },
    metro: { name: 'Metro', bar: ['#ffffff', '#0F1B29'], font: F + 'family=Barlow:wght@400;500;600;700', face: 'Barlow', land: ['#E9EEF1', '#16232F'], road: ['#CBD5DC', '#2B3B49'], water: ['#B9DBEA', '#0C2D45'], text: ['#51606E', '#93A4B3'],
      line: [NAVY, '#F1F5F8'], walk: 'line', ride: 'dots', width: 7, lines: LINES, pin: (c, d) => [d ? '#0F1B29' : '#ffffff', d ? '#ffffff' : NAVY, c], next: () => ['#FFD21F', NAVY, NAVY], late: () => ['#B3261E', '#ffffff', '#ffffff'] },
    label: { name: 'Label', bar: ['#C6CBCD', '#0E0F10'], font: F + 'family=IBM+Plex+Mono:wght@400;500;700', face: 'IBM Plex Mono', land: ['#B9C0C3', '#1C1E1F'], road: ['#F4F5F5', '#3A3D3F'], water: ['#A2B0B6', '#121B20'], text: ['#3C4245', '#A5A8A8'],
      line: ['#C1121F', '#F0484A'], walk: 'dash', ride: 'line', width: 3, pin: (c, d) => d ? ['#1B1C1D', '#F2F1EE', '#F2F1EE'] : ['#FBFBFA', '#1A1A1A', '#1A1A1A'], next: () => ['#C1121F', '#ffffff', '#ffffff'], late: () => ['#1A1A1A', '#FFC93C', '#FFC93C'] },
    signs: { name: 'Signs', bar: ['#14131F', '#14131F'], font: F + 'family=Dela+Gothic+One' + only(LATIN), face: 'Dela Gothic One', land: ['#1D1B2E'], road: ['#39365A'], water: ['#101a3c'], text: ['#A7A2C6'],
      line: ['#FFD84A'], walk: 'dots', ride: 'line', width: 4, sign: true, lines: SIGNS.map(c => [c]), pin: c => [c, '#ffffff', '#F5F2FF'], next: () => ['#FFD84A', '#14131F', '#F5F2FF'], late: () => ['#F5F2FF', '#B3151B', '#B3151B'] },
    zine: { name: 'Zine', bar: ['#ffffff', '#12134A'], font: F + 'family=Bricolage+Grotesque:opsz,wght@12..96,400..800', face: 'Bricolage Grotesque', land: ['#FF9DB8', '#1C1E68'], road: ['#ffffff', '#3A3DA0'], water: ['#C9CBF2', '#0B0C33'], text: ['#1C1F8C', '#FFB3C8'],
      line: ['#1C1F8C', '#FF7FA3'], walk: 'dots', ride: 'line', width: 6, pin: (c, d) => d ? ['#12134A', '#FFD3DF', '#FF7FA3'] : ['#ffffff', '#1C1F8C', '#1C1F8C'], next: (c, d) => d ? ['#FF7FA3', '#12134A', '#ffffff'] : ['#1C1F8C', '#ffffff', '#ffffff'], late: () => ['#A80038', '#ffffff', '#ffffff'] },
  };
  let id = 'minimal', heard = () => { };
  const pick = v => night.matches && v[1] || v[0], one = s => document.head.querySelector(s);
  function wear() {
    const t = ALL[id], end = id === 'minimal' ? '' : '-' + id;
    if (end) root.dataset.theme = id; else delete root.dataset.theme;
    const f = t.font; if (f && ![...document.head.querySelectorAll('link')].some(l => l.href === new URL(f).href)) document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: f }));
    document.head.querySelectorAll('[name=theme-color]').forEach((m, i) => m.content = t.bar[i]);
    for (const [r, f] of [['manifest', `manifest${end}.webmanifest`], ['icon', `icon${end}.png`], ['apple-touch-icon', `icon${end}.png`]]) { const l = one(`[rel=${r}]`); if (l) l.setAttribute('href', l.getAttribute('href').replace(/[^/]*$/, f)); } // the shared page has no manifest, and sits in a folder
  }
  // The home screen app keeps its own storage, so its address carries the theme it was added with.
  try { id = [localStorage.getItem(KEY), new URLSearchParams(location.search).get('look')].find(x => Object.hasOwn(ALL, x)) || id; } catch (e) { }
  wear(); night.addEventListener('change', () => heard());
  addEventListener('storage', e => { if (e.key === KEY && Object.hasOwn(ALL, e.newValue)) { id = e.newValue; wear(); heard(); } });
  const rect = (x, y, w, h, c, r = 1.5) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}"/>`, row = (y, ink, soft, x = 18) => rect(x, y, 26, 4, ink) + rect(x, y + 6, 18, 2.5, soft);
  const wire = (c, w, dash = '') => `<path d="M12 27L26 19H40L54 10" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${dash}"/>`, dots = (f, e, n) => [[12, 27], [26, 19], [40, 19]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3" fill="${f}" stroke="${e}" stroke-width="1.6"/>`).join('') + `<circle cx="54" cy="10" r="4.5" fill="${n}" stroke="${e}" stroke-width="1.6"/>`;
  const SCENE = {
    minimal: d => { const [bg, ink, soft, map] = d ? ['#111', '#f4f4f4', '#777', '#2b2b2b'] : ['#fff', '#111', '#b5b5b5', '#ececec']; return rect(0, 0, 66, 96, bg, 0) + rect(0, 0, 66, 34, map, 0) + wire(ink, 2, '.1 4') + dots(ink, ink, '#ffd400') + rect(6, 40, 14, 4, ink) + rect(6, 46, 14, 1.5, ink, 0) + rect(24, 40, 14, 4, soft) + [54, 67].map((y, i) => `<circle cx="10" cy="${y + 4}" r="4" fill="${i ? ink : '#ffd400'}"/>` + row(y, ink, soft)).join('') + rect(6, 82, 26, 9, ink, 3) + rect(35, 82, 25, 9, soft, 3); },
    metro: d => { const [bg, ink, soft, map] = d ? ['#0F1B29', '#F1F5F8', '#5E7183', '#22313F'] : ['#fff', NAVY, '#A9B7C2', '#E1E8EC'], b = LINES[0][+d], r = LINES[1][+d]; return rect(0, 0, 66, 96, bg, 0) + rect(0, 0, 66, 34, map, 0) + wire(r, 4) + dots('#fff', NAVY, '#FFD21F') + rect(6, 39, 30, 8, b, 2) + rect(8.5, 54, 3, 14, r) + `<circle cx="10" cy="55" r="3.6" fill="${bg}" stroke="${r}" stroke-width="2"/><circle cx="10" cy="68" r="3.6" fill="${bg}" stroke="${r}" stroke-width="2"/>` + row(51, ink, soft) + row(64, ink, soft) + rect(0, 78, 66, 18, d ? '#1E3145' : NAVY, 0) + rect(6, 83, 26, 8, '#FFD21F', 2); },
    label: d => { const [bg, ink, soft, map, page] = d ? ['#1B1C1D', '#F2F1EE', '#77787A', '#2B2E2F', '#000'] : ['#FBFBFA', '#1A1A1A', '#A7A9A9', '#B4BBBE', '#C6CBCD'], c = d ? '#F0484A' : '#C1121F'; return rect(0, 0, 66, 96, page, 0) + rect(0, 0, 66, 34, map, 0) + wire(c, 2, '4 3') + dots(bg, ink, c) + rect(5, 39, 56, 36, bg, 1) + rect(9, 42, 8, 1.6, c, 0) + rect(49, 42, 8, 1.6, c, 0) + rect(9, 47, 24, 4, ink) + rect(9, 54, 48, 1.6, ink, 0) + rect(9, 59, 7, 7, c, 1) + row(58, ink, soft, 21) + rect(0, 80, 66, 16, bg, 0) + rect(5, 84, 26, 8, ink, 0); },
    signs: () => { const sign = (y, h, c) => `<rect x="6" y="${y}" width="12" height="${h}" rx="2" fill="${c}" stroke="#F5F2FF" stroke-width="1.4"/>`; return rect(0, 0, 66, 96, '#14131F', 0) + rect(0, 0, 66, 34, '#26233C', 0) + wire('#FFD84A', 2) + [[12, 27], [26, 19], [40, 19]].map(([x, y]) => `<rect x="${x - 3.5}" y="${y - 4.5}" width="7" height="9" rx="1" fill="#E8343A" stroke="#F5F2FF"/>`).join('') + rect(50, 5, 8, 10, '#FFD84A') + sign(39, 14, '#0B7F57') + sign(57, 19, '#E8343A') + row(42, '#F5F2FF', '#77728F', 24) + row(57, '#F5F2FF', '#77728F', 24) + row(68, '#F5F2FF', '#77728F', 24) + rect(0, 80, 66, 16, '#FFD84A', 0) + rect(6, 84, 26, 8, '#14131F', 2); },
    zine: d => { const [bg, ink] = d ? ['#12134A', '#FFD3DF'] : ['#fff', '#1C1F8C'], p = '#FF7FA3'; return rect(0, 0, 66, 96, bg, 0) + rect(0, 0, 66, 34, d ? '#2A2C86' : p, 0) + wire(d ? p : ink, 3) + dots('#fff', d ? p : ink, d ? p : ink) + rect(6, 39, 34, 8, ink, 1) + `<circle cx="11" cy="58" r="6.5" fill="${p}"/>` + rect(6, 50, 54, 1.4, ink, 0) + row(55, ink, ink, 24) + rect(6, 66, 54, 1.4, ink, 0) + row(70, ink, ink, 24) + rect(6, 71, 12, 4, ink) + rect(0, 80, 66, 16, p, 0) + rect(6, 84, 26, 8, '#1C1F8C', 4); },
  };
  return {
    get id() { return id; }, list: Object.entries(ALL).map(([k, t]) => [k, t.name]), icon: () => one('[rel=icon]').getAttribute('href'), local: a => ZH[String(a).replace(/'/g, '’')] || '',
    scene: k => `<svg viewBox="0 0 66 96" aria-hidden="true">${SCENE[k](night.matches)}</svg>`,
    set(k) { id = k; try { localStorage.setItem(KEY, k); } catch (e) { } wear(); heard(); }, onchange(f) { heard = f; },
    map() { // how the route is drawn: pins and lines for the k-th walk of the day
      const t = ALL[id], d = night.matches, [ink, paper] = d ? ['#fff', '#111'] : ['#111', '#fff'], c = k => t.lines ? pick(t.lines[k % t.lines.length]) : t.line ? pick(t.line) : ink;
      return { face: t.face, sign: !!t.sign, pin: k => t.pin ? t.pin(c(k), d) : [ink, paper, paper], next: t.next ? t.next(0, d) : ['#ffd400', '#111', '#111'], late: t.late ? t.late() : ['#d92b1c', '#fff', paper], done: ['#8b8b8b', '#fff', t.land ? '#fff' : paper],
        leg: (walk, k) => ({ color: t.lines && t.walk === 'line' && walk ? c(k) : t.line ? pick(t.line) : ink, width: t.width || 4, kind: t[walk ? 'walk' : 'ride'] || (walk ? 'dots' : 'line') }) };
    },
    tiles() { // Google's map colours, or null for the plain grey ones
      const t = ALL[id]; if (!t.land) return null; const on = (featureType, elementType, color) => ({ featureType, elementType, stylers: [{ color }] });
      return [{ elementType: 'geometry', stylers: [{ color: pick(t.land) }] }, { elementType: 'labels.text.fill', stylers: [{ color: pick(t.text) }] }, { elementType: 'labels.text.stroke', stylers: [{ color: pick(t.land) }] }, { elementType: 'labels.icon', stylers: [{ saturation: -100 }, { lightness: night.matches || !t.land[1] ? -45 : 0 }] },
        on('road', 'geometry', pick(t.road)), on('road', 'labels.text.stroke', pick(t.road)), on('transit.line', 'geometry', pick(t.road)), on('water', 'geometry', pick(t.water)), { featureType: 'road', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] }, { featureType: 'poi', stylers: [{ visibility: 'off' }] }, { featureType: 'administrative', elementType: 'geometry', stylers: [{ visibility: 'off' }] }];
    },
  };
})();

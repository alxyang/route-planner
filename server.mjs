// The whole server: sign-in, the saved trips, shared Google Maps lists, and Google Places lookups. No dependencies.
import { createServer } from 'node:http';
import { createHmac, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join, extname } from 'node:path';
import { shares } from './share.mjs';
import { finder, webUrl, isInsta, handleIn } from './links.mjs';

const env = process.env;
const PASSWORD = env.APP_PASSWORD || '';
const DATA = env.DATA_DIR || env.RAILWAY_VOLUME_MOUNT_PATH || './data';
const PLACES = env.GOOGLE_PLACES_KEY || '', MAPS = env.GOOGLE_MAPS_BROWSER_KEY || '';
const GOOGLE = !!(PLACES && MAPS); // Google's place data may only be shown on Google's map, so it takes both keys
const CAP = Number(env.GOOGLE_MONTHLY_LOOKUPS ?? 1200);
const API = env.GOOGLE_PLACES_BASE || 'https://places.googleapis.com/v1';
const SECURE = env.COOKIE_SECURE ? env.COOKIE_SECURE !== 'false' : !!env.RAILWAY_ENVIRONMENT_NAME;

if (PASSWORD.length < 8) stop('Set APP_PASSWORD to at least 8 characters.');
if (!Number.isInteger(CAP) || CAP < 0) stop('GOOGLE_MONTHLY_LOOKUPS must be a whole number.');
if (env.RAILWAY_ENVIRONMENT_NAME && !env.RAILWAY_VOLUME_MOUNT_PATH) stop('Attach a volume to this service (mount path /data). Without one, every deploy would erase the plan.');
function stop(why) { console.error('Not starting: ' + why); process.exit(1); }

mkdirSync(DATA, { recursive: true });
const file = n => join(DATA, n);
const read = (n, or) => existsSync(file(n)) ? JSON.parse(readFileSync(file(n), 'utf8')) : or; // a damaged file stops the server rather than being replaced
const write = (n, v) => { writeFileSync(file(n) + '.tmp', JSON.stringify(v), { mode: 0o600 }); renameSync(file(n) + '.tmp', file(n)); };
let secret = env.SESSION_SECRET || read('secret.json', null);
if (!secret) write('secret.json', secret = randomBytes(32).toString('hex'));
let used = read('google-usage.json', { month: '', n: 0 });

// ---- trips: one file each. The first keeps the name it had before there could be more than one.
const FIRST = 'first', fileOf = id => id === FIRST ? 'plan.json' : `trip-${id}.json`, trips = new Map();
for (const f of readdirSync(DATA)) { const id = f === 'plan.json' ? FIRST : /^trip-([a-z0-9-]{1,40})\.json$/.exec(f)?.[1]; if (id) trips.set(id, read(f)); }
const latest = () => [...trips].sort((a, b) => (b[1].at || 0) - (a[1].at || 0))[0]?.[0] || FIRST;
const list = () => [...trips].map(([id, t]) => ({ id, name: String(t.plan?.name || 'My trip'), shops: t.plan?.stops?.length || 0, at: t.at || 0 }));
const tripId = v => { if (!/^[a-z0-9-]{1,40}$/.test(v)) throw fail(400, 'bad_trip'); return v; };

// ---- sign-in: a signed, expiring cookie. Changing the password signs everyone out.
const sign = v => createHmac('sha256', secret + '\0' + PASSWORD).update(v).digest('hex');
const same = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
const signedIn = req => { const m = /(?:^|;\s*)rp=(\d+)\.([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || ''); return !!m && +m[1] > Date.now() && same(sign(m[1]), m[2]); };
const cookie = (v, age) => `rp=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${SECURE ? '; Secure' : ''}`;
let misses = []; // recent wrong passwords: 10 per address and 200 in all, each 15 minutes
const who = req => String(req.headers['x-real-ip'] || req.socket.remoteAddress);
const locked = ip => { misses = misses.filter(m => m.t > Date.now() - 15 * 60e3); return misses.length >= 200 || misses.filter(m => m.ip === ip).length >= 10; };

// ---- Google Places. Only place IDs are ever written to disk; hours and positions live in memory for a day.
const cache = new Map(), DAY = 864e5;
const month = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit' }).format(); // Google's billing month
const left = () => Math.max(0, CAP - (used.month === month() ? used.n : 0));
const SHARED_CAP = Math.floor(CAP / 3), KEPT = Math.floor(CAP / 9), sharedLeft = () => Math.min(left() - KEPT, SHARED_CAP - (used.month === month() ? used.shared || 0 : 0)); // the part of those that people with a link can set off, never the last KEPT
function spend(shared) { if ((shared ? sharedLeft() : left()) < 1) throw fail(429, 'cap'); const now = used.month === month() ? used : {}; used = { month: month(), n: (now.n || 0) + 1, shared: (now.shared || 0) + (shared ? 1 : 0) }; write('google-usage.json', used); }
const fail = (status, code) => Object.assign(Error(code), { status, code });
async function google(path, fields, body) {
  let r; try { r = await fetch(API + path, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(10000), headers: { 'X-Goog-Api-Key': PLACES, 'X-Goog-FieldMask': fields, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); }
  catch { throw fail(502, 'google_unreachable'); }
  if (r.ok) return r.json();
  console.error('Google Places answered', r.status, (await r.text()).slice(0, 300).replaceAll(PLACES, '[key]'));
  throw fail(502, r.status === 404 ? 'gone' : r.status === 429 ? 'google_busy' : r.status === 400 || r.status === 403 ? 'google_refused' : 'google_unreachable');
}
const mins = p => p.hour * 60 + (p.minute || 0);
// Opening times as one [open, close] span a day, in minutes; null means closed. A close after midnight stops at 23:59.
function hours(d, now = Date.now()) {
  const span = (list, p) => { const o = mins(p.open), c = !p.close || p.close.day !== p.open.day ? 1439 : mins(p.close); return list ? [Math.min(list[0], o), Math.max(list[1], c)] : [o, c]; };
  const reg = d.regularOpeningHours?.periods, cur = d.currentOpeningHours?.periods; let week = null, dates = {};
  if (reg?.length) { week = Array(7).fill(null);
    if (reg.length === 1 && !reg[0].close) week.fill([0, 1439]); else for (const p of reg) week[p.open.day] = span(week[p.open.day], p); }
  if (cur?.length && cur.every(p => p.open?.date)) { // the coming week, holidays included
    const iso = x => `${x.year}-${String(x.month).padStart(2, '0')}-${String(x.day).padStart(2, '0')}`, local = now + (d.utcOffsetMinutes || 0) * 60e3;
    for (let i = 0; i < 7; i++) dates[new Date(local + i * DAY).toISOString().slice(0, 10)] = null;
    if (cur.length === 1 && !cur[0].close) for (const k in dates) dates[k] = [0, 1439];
    else for (const p of cur) { const k = iso(p.open.date); if (k in dates) dates[k] = span(dates[k], p); }
  }
  return { week, dates, all: everyHour(reg, cur, dates) };
}
// The same in full, for showing: every opening of a day, lunch breaks included. A close after midnight runs past 1440.
function everyHour(reg, cur, dates) {
  const spans = (l, mine) => l.length === 1 && !l[0].close ? [[0, 1440]] : l.filter(mine).map(p => { const o = mins(p.open), c = p.close ? mins(p.close) + (p.close.day !== p.open.day ? 1440 : 0) : 1440; return [o, c]; }).sort((a, b) => a[0] - b[0]);
  const iso = x => `${x.year}-${String(x.month).padStart(2, '0')}-${String(x.day).padStart(2, '0')}`;
  return { week: reg?.length ? Array.from({ length: 7 }, (_, d) => spans(reg, p => p.open.day === d)) : null, dates: Object.fromEntries(Object.keys(dates).map(k => [k, spans(cur, p => iso(p.open.date) === k)])) };
}
const FIELDS = 'id,displayName,formattedAddress,location,regularOpeningHours.periods,currentOpeningHours.periods,utcOffsetMinutes,businessStatus,googleMapsUri,websiteUri';
const asking = new Map(), insta = finder({ read, write, base: env.SITES_BASE });
async function details(id, shared, fresh) { // `fresh`: you tapped Refresh hours, so only an answer from the last ten minutes will do
  const c = cache.get(id); if (c && c.at > Date.now() - (fresh ? 6e5 : DAY)) return c.v; if (!fresh) cache.delete(id); if (asking.has(id)) return asking.get(id); // two askers share one lookup
  const p = (async () => {
    spend(shared); const d = await google('/places/' + encodeURIComponent(id), FIELDS), site = webUrl(d.websiteUri || ''), own = isInsta(site);
    const v = { id, at: Date.now(), name: d.displayName?.text || '', address: d.formattedAddress || '', lat: d.location?.latitude ?? null, lng: d.location?.longitude ?? null, status: d.businessStatus || '', url: d.googleMapsUri || '', web: own ? '' : site, insta: own ? handleIn(site) : '', ...hours(d) };
    cache.set(id, { at: Date.now(), v }); return v;
  })().finally(() => asking.delete(id)); asking.set(id, p); return p;
}
const withInsta = v => ({ ...v, insta: v.insta || insta.known(v.id) || '' });

// What Google knows about the shops on a shared page. Visitors use the same day-long memory as the app, so they mostly cost nothing; past
// SHARED_CAP they get what is in memory. A shop with no saved position then still needs one: asking for that alone is a separate, cheaper
// kind of lookup (10,000 free a month), counted and capped on its own.
const PINCAP = 2000, spots = new Map(), missed = new Map(); let pinned = read('google-pins.json', { month: '', n: 0 });
function spot(id) { // a promise, so visitors who arrive together share one lookup; a failure is remembered for ten minutes
  const c = spots.get(id); if (c && c.until > Date.now()) return c.p; const n = pinned.month === month() ? pinned.n : 0; if (n >= PINCAP) return null;
  pinned = { month: month(), n: n + 1 }; write('google-pins.json', pinned); const e = { until: Date.now() + DAY };
  e.p = google('/places/' + encodeURIComponent(id), 'location').then(d => d.location ? { lat: d.location.latitude, lng: d.location.longitude } : null, () => { e.until = Date.now() + 6e5; return null; });
  spots.set(id, e); return e.p;
}
async function known(id) { // a shop's details for a visitor, or null. One that failed isn't asked about again for an hour.
  const c = cache.get(id); if (!(c && c.at > Date.now() - DAY) && !asking.has(id) && (missed.get(id) > Date.now() || sharedLeft() < 1)) return null;
  try { const v = await details(id, true); insta.find(id, v.insta ? '' : v.web); return withInsta(v); } catch (e) { if (!e.code) throw e; missed.set(id, Date.now() + (e.code === 'gone' ? DAY : 36e5)); return null; }
}
async function facts(stops) { // answers within 8 seconds with what it has; the page asks again in a minute
  const own = s => s.lat != null && s.lng != null ? { lat: s.lat, lng: s.lng } : null, at = new Map(stops.map(s => [s, { ...own(s) }])), todo = GOOGLE ? stops.filter(s => s.gid) : [];
  const work = Promise.all(Array.from({ length: 5 }, async () => { for (let s; s = todo.shift();) { const g = await known(s.gid), need = !own(s) || s.pin === 'a'; at.set(s, { ...own(s), ...(need && (g?.lat != null ? { lat: g.lat, lng: g.lng } : await spot(s.gid))), g }); } }));
  let t; await Promise.race([work, new Promise(ok => { t = setTimeout(ok, 8000); })]).finally(() => clearTimeout(t)); return at;
}
const share = shares({ read, write, trips, fail, facts, webUrl, mapsKey: GOOGLE ? MAPS : null });
setInterval(() => { for (const [k, c] of spots) if (c.until < Date.now()) spots.delete(k); for (const [k, t] of missed) if (t < Date.now()) missed.delete(k); for (const [k, c] of cache) if (c.at < Date.now() - DAY) cache.delete(k); }, 36e5).unref();

// ---- shared Google Maps lists. Google has no official way to read one, so this asks the address its own share page uses.
// If Google changes that, the check fails with list_unreadable and nobody's plan is touched.
const LISTS = env.GOOGLE_LISTS_BASE || 'https://www.google.com', SHORT = env.GOOGLE_SHORT_BASE || 'https://maps.app.goo.gl', lists = new Map();
const listIn = s => /\/placelists\/list\/([\w-]{10,80})/.exec(s)?.[1] || /!11m\d+!2s([\w-]{10,80})/.exec(s)?.[1];
const fetchList = async (url, o) => { try { return await fetch(url, { signal: AbortSignal.timeout(12000), ...o }); } catch { throw fail(502, 'list_unreachable'); } };
async function listId(link) { // only ever fetches Google's own short links, and doesn't follow where they lead
  let u; try { u = new URL(link); } catch { throw fail(400, 'not_a_list'); }
  if (u.hostname === 'maps.app.goo.gl' && /^\/[\w-]{5,60}$/.test(u.pathname)) { const id = listIn((await fetchList(SHORT + u.pathname, { redirect: 'manual' })).headers.get('location') || ''); if (id) return id; }
  else if (/^(www|maps)\.google\.com$/.test(u.hostname)) { const id = listIn(decodeURIComponent(u.pathname)); if (id) return id; }
  throw fail(400, 'not_a_list');
}
async function readList(id, fresh) {
  const c = lists.get(id); if (c && c.at > Date.now() - (fresh ? 5e3 : 120e3)) return c.v;
  const r = await fetchList(`${LISTS}/maps/preview/entitylist/getlist?authuser=0&hl=en&gl=us&pb=${encodeURIComponent(`!1m1!1s${id}!2e2!3e2!4i500!16b1`)}`);
  if (r.status === 404 || r.status === 403 || r.status === 400) throw fail(404, 'list_gone'); if (!r.ok) throw fail(502, 'list_unreachable');
  let v; try {
    const t = await r.text(), all = JSON.parse(t.slice(t.indexOf('['))), d = all[0]; if (d === null && all[2]?.[1] === id) throw 'gone'; if (d[0][0] !== id || typeof d[4] !== 'string') throw 0;
    const str = (x, n) => typeof x === 'string' ? x.trim().slice(0, n) : '';
    const places = (d[8] || []).map(i => { const a = i[1], lat = a[5]?.[2], lng = a[5]?.[3]; if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      return { key: Array.isArray(a[6]) ? a[6].join(':').slice(0, 80) : lat.toFixed(5) + ',' + lng.toFixed(5), name: str(i[2], 200) || 'Pinned place', addr: str(a[4], 300), note: str(i[3], 500), lat, lng }; }).filter(Boolean);
    v = { id, name: str(d[4], 200), places, whole: d[12] === places.length }; // when some are missing, nothing is reported as removed
  } catch (e) { if (e === 'gone') throw fail(404, 'list_gone'); console.error('A shared list came back in a shape this app doesn’t know.'); throw fail(502, 'list_unreadable'); }
  if (lists.size > 200) lists.clear(); lists.set(id, { at: Date.now(), v }); return v;
}

// ---- requests
const PUB = new URL('./public/', import.meta.url);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const files = new Map(readdirSync(PUB).filter(f => TYPES[extname(f)]).map(f => ['/' + f, { body: readFileSync(new URL(f, PUB)), type: TYPES[extname(f)] }])); files.set('/', files.get('/index.html'));
const SHARED = files.get('/shared.html').body; // the shared page, the same for every link: it holds nothing about the trip
const VERSION = createHash('sha256').update(Buffer.concat([...files.values()].map(f => f.body))).digest('hex').slice(0, 12); // sent with every answer, so a page from before an update knows to reload
const G = 'https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.googleusercontent.com';
const CSP = GOOGLE
  ? `default-src 'self'; script-src 'self' 'unsafe-eval' blob: ${G}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: ${G}; connect-src 'self' data: blob: ${G} https://router.project-osrm.org https://nominatim.openstreetmap.org; frame-src https://*.google.com; worker-src blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`
  : `default-src 'self'; script-src 'self' https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://tile.openstreetmap.org https://cdnjs.cloudflare.com; connect-src 'self' https://router.project-osrm.org https://nominatim.openstreetmap.org; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`;
const HEAD = { 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', ...(SECURE ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}) };
async function json(req) {
  let n = 0; const parts = []; for await (const c of req) { if ((n += c.length) > 2e6) throw fail(413, 'too_big'); parts.push(c); }
  try { return JSON.parse(Buffer.concat(parts).toString()) ?? {}; } catch { throw fail(400, 'bad_json'); }
}
async function route(req, path, query, send) {
  const is = (m, p) => req.method === m && path === p;
  if (is('GET', '/api/health')) return send(200, { ok: true });
  if (path.startsWith('/s/')) { // share links: read only. An unknown link, one that was turned off and a mistyped one all get the same answer.
    const [, token, data] = /^\/s\/([\w-]{1,100})(\/plan)?$/.exec(path) || [], ok = !!token && ['GET', 'HEAD'].includes(req.method) && share.has(token), hide = { 'X-Robots-Tag': 'noindex, nofollow' };
    return data ? send(ok ? 200 : 404, ok ? await share.view(token) : { error: 'not_found' }, hide) : send(ok ? 200 : 404, SHARED, { ...hide, 'Content-Type': TYPES['.html'] });
  }
  if (!path.startsWith('/api/')) { const f = files.get(path); if (!f || !['GET', 'HEAD'].includes(req.method)) return send(404, { error: 'not_found' }); return send(200, f.body, { 'Content-Type': f.type, 'Cache-Control': 'no-cache' }); }
  if (req.method !== 'GET' && req.headers['x-planner'] !== '1') throw fail(403, 'csrf'); // other sites can't add this header
  if (is('POST', '/api/login')) {
    if (locked(who(req))) throw fail(429, 'locked');
    if (!same(String((await json(req)).password ?? ''), PASSWORD)) { misses.push({ t: Date.now(), ip: who(req) }); throw fail(401, 'wrong_password'); }
    const until = String(Date.now() + 90 * DAY); return send(200, { ok: true }, { 'Set-Cookie': cookie(until + '.' + sign(until), 90 * 86400) });
  }
  if (is('POST', '/api/logout')) return send(200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
  if (!signedIn(req)) throw fail(401, 'signed_out');
  if (is('GET', '/api/plan')) { // a trip that isn't there (deleted on another device, say) gives the latest one instead; `trip` says which
    const ask = query.get('trip') ?? FIRST, trip = trips.has(ask) ? ask : latest(), t = trips.get(trip);
    return send(200, { rev: t?.rev || 0, plan: t?.plan || null, trip, trips: list(), google: GOOGLE, mapsKey: GOOGLE ? MAPS : null, left: left(), shares: share.mine(trip) });
  }
  if (is('PUT', '/api/plan')) {
    const id = tripId(query.get('trip') ?? FIRST), { base, plan } = await json(req), saved = trips.get(id) || { rev: 0, plan: null };
    if (plan?.v !== 1 || !Array.isArray(plan.stops) || plan.stops.length > 1000 || !Array.isArray(plan.days) || !plan.days.length) throw fail(400, 'bad_plan');
    if (base !== saved.rev) return send(409, saved); // another device saved first: the page asks which to keep
    if (!trips.has(id) && trips.size >= 100) throw fail(400, 'too_many_trips');
    // A page from before one of these fields existed leaves it out entirely (a current one always writes it), so what was saved stands
    const old = new Map((saved.plan?.stops || []).map(s => [s.id, s])), sameList = plan.list && plan.list.id === saved.plan?.list?.id;
    for (const s of plan.stops) { const o = old.get(s?.id); if (o) for (const k of ['star', 'rush', 'stay', 'ownNote', ...(sameList ? ['lk'] : [])]) if (!(k in s) && o[k]) s[k] = o[k]; }
    const next = { rev: saved.rev + 1, at: Date.now(), plan }; write(fileOf(id), next); trips.set(id, next); return send(200, { rev: next.rev });
  }
  if (is('DELETE', '/api/plan')) { // out of the list, but the file stays on the volume in case it was a mistake
    const id = tripId(query.get('trip') ?? ''); if (!trips.has(id)) throw fail(404, 'not_found');
    share.forget(id); renameSync(file(fileOf(id)), file(`deleted-${Date.now()}-${id}.json`)); trips.delete(id); return send(200, { ok: true });
  }
  if (/^\/api\/shares(\/times)?$/.test(path) && req.method !== 'GET') return send(200, await share.manage(req.method, path.slice(11), tripId(query.get('trip') ?? FIRST), await json(req)));
  if (is('POST', '/api/list')) {
    const { id, link, fresh } = await json(req); if (id != null && !/^[\w-]{10,80}$/.test(id)) throw fail(400, 'not_a_list');
    return send(200, await readList(id ?? await listId(String(link ?? '')), !!fresh));
  }
  if (path.startsWith('/api/places/') && !GOOGLE) throw fail(404, 'google_off');
  if (is('POST', '/api/places/find')) {
    const { q, near } = await json(req); if (typeof q !== 'string' || !q.trim() || q.length > 300) throw fail(400, 'bad_query');
    const bias = Number.isFinite(near?.lat) && Number.isFinite(near?.lng) ? { locationBias: { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: 30000 } } } : {};
    if (!left()) throw fail(429, 'cap');
    const r = await google('/places:searchText', 'places.id', { textQuery: q, pageSize: 1, ...bias }), id = r.places?.[0]?.id; // asking for IDs alone is free
    return send(200, { place: id ? withInsta(await details(id)) : null, left: left() });
  }
  if (is('POST', '/api/places/details')) {
    const { ids, fresh } = await json(req); if (!Array.isArray(ids) || ids.length > 100 || ids.some(x => typeof x !== 'string' || !/^[\w-]{5,300}$/.test(x))) throw fail(400, 'bad_ids');
    const todo = [...new Set(ids)], places = []; let error = null;
    await Promise.all(Array.from({ length: 5 }, async () => { for (let id; !(error && error !== 'gone') && (id = todo.shift());) try { places.push(withInsta(await details(id, false, fresh === true))); } catch (e) { if (!e.code) throw e; if (e.code !== 'gone') error = e.code; } }));
    return send(200, { places, error, left: left() });
  }
  if (is('POST', '/api/places/insta')) { // looks at the shops' own websites; apart from the hours, so those never wait for it
    const { ids } = await json(req); if (!Array.isArray(ids) || ids.length > 100 || ids.some(x => typeof x !== 'string')) throw fail(400, 'bad_ids');
    const todo = ids.map(id => cache.get(id)?.v).filter(v => v && !v.insta), out = {}; await Promise.all(Array.from({ length: 8 }, async () => { for (let v; v = todo.shift();) { const h = await insta.find(v.id, v.web); if (h) out[v.id] = h; } }));
    return send(200, { insta: out });
  }
  throw fail(404, 'not_found');
}
createServer((req, res) => {
  const send = (status, body, head = {}) => { const raw = Buffer.isBuffer(body); res.writeHead(status, { ...HEAD, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-App': VERSION, ...head }); res.end(req.method === 'HEAD' ? '' : raw ? body : JSON.stringify(body)); };
  route(req, req.url.split('?')[0], new URLSearchParams(req.url.split('?')[1]), send).catch(e => { if (!e.status) console.error(e); if (!res.headersSent) send(e.status || 500, { error: e.code && e.status ? e.code : 'server_error' }); });
}).listen(Number(env.PORT || 3000), () => console.log(`Route planner on port ${env.PORT || 3000}. Google hours: ${GOOGLE ? `on, up to ${CAP} lookups a month` : PLACES || MAPS ? 'off, both Google keys are needed' : 'off'}.`));
process.on('SIGTERM', () => process.exit(0));

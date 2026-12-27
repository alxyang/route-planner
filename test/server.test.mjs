import test from 'node:test'; import A from 'node:assert/strict'; import { readdirSync, readFileSync, writeFileSync } from 'node:fs'; import { join } from 'node:path';
import { start, client, fakeGoogle, everyDay, dir, LIST } from './start.mjs';
const plan = n => ({ v: 1, stops: [{ id: n }], days: [{}] });
test('sign-in, CSRF, files and headers', async t => {
  const s = await start(); t.after(s.stop); const c = client(s.url);
  A.equal((await c('/api/plan')).status, 401); A.equal((await c.login('nope')).status, 401); A.equal((await c.login()).status, 200); A.match(c.set, /HttpOnly; SameSite=Lax/);
  const g = await c('/api/plan'); A.deepEqual([g.status, g.body.rev, g.body.plan, g.body.google, g.body.mapsKey], [200, 0, null, false, null]);
  A.equal((await c('/api/plan', 'PUT', { base: 0, plan: plan('a') }, {})).status, 403);
  for (const p of ['/server.mjs', '/..%2fserver.mjs', '/package.json', '/data/plan.json', '/api/nope']) A.equal((await c(p)).status, 404, p);
  const h = await fetch(s.url + '/'); A.equal(h.status, 200); A.match(h.headers.get('content-security-policy'), /frame-ancestors 'none'/); A.doesNotMatch(h.headers.get('content-security-policy'), /script-src[^;]*unsafe/);
  A.equal((await fetch(s.url + '/api/plan', { headers: { cookie: `rp=${Date.now() + 1e9}.${'0'.repeat(64)}` } })).status, 401);
  A.equal((await c('/api/places/find', 'POST', { q: 'x' })).body.error, 'google_off');
});
test('ten wrong passwords lock that address out', async t => { const s = await start(); t.after(s.stop); const c = client(s.url); for (let i = 0; i < 10; i++) A.equal((await c.login('bad')).status, 401); A.equal((await c.login()).status, 429); });
test('saves, refuses stale saves and bad plans, survives a restart', async () => {
  const s = await start(), c = client(s.url); await c.login();
  A.equal((await c('/api/plan', 'PUT', { base: 0, plan: plan('a') })).body.rev, 1); const x = await c('/api/plan', 'PUT', { base: 0, plan: plan('b') }); A.equal(x.status, 409); A.equal(x.body.plan.stops[0].id, 'a');
  A.equal((await c('/api/plan', 'PUT', { base: 1, plan: { v: 2 } })).status, 400); A.equal((await c('/api/plan', 'PUT', '{')).status, 400); A.equal((await c('/api/plan', 'PUT', 'x'.repeat(2100000))).status, 413);
  await s.stop(); const s2 = await start({}, s.data), kept = await fetch(s2.url + '/api/plan', { headers: { cookie: c.set.split(';')[0] } }); A.equal((await kept.json()).plan.stops[0].id, 'a'); await s2.stop();
  const s3 = await start({ APP_PASSWORD: 'another password' }, s.data); A.equal((await fetch(s3.url + '/api/plan', { headers: { cookie: c.set.split(';')[0] } })).status, 401, 'a new password signs everyone out'); await s3.stop();
});
test('a page from before an update can’t drop what it doesn’t know about', async t => {
  const s = await start(); t.after(s.stop); const c = client(s.url); await c.login(); const p = (x, list = { id: 'L' }) => ({ ...plan('a'), stops: [{ id: 'a', ...x }], list }), put = async (base, plan) => { A.equal((await c('/api/plan', 'PUT', { base, plan })).status, 200); return (await c('/api/plan')).body.plan.stops[0]; };
  await put(0, p({ lk: '9:1', star: true, note: 'x' })); A.deepEqual(await put(1, p({ note: 'x' })), { id: 'a', note: 'x', star: true, lk: '9:1' }); A.deepEqual(await put(2, p({ star: false, lk: false })), { id: 'a', star: false, lk: false }, 'switched off on purpose');
  await put(3, p({ lk: '9:1' })); A.equal((await put(4, p({}, null))).lk, undefined, 'no longer following');
});
test('several trips: kept apart, found again after a restart, deleted without losing the file', async () => {
  const s = await start(), c = client(s.url); await c.login(); await c('/api/plan', 'PUT', { base: 0, plan: plan('a') });
  A.equal((await c('/api/plan?trip=taipei', 'PUT', { base: 0, plan: { ...plan('t'), name: 'Taipei' } })).body.rev, 1); A.equal((await c('/api/plan?trip=taipei', 'PUT', { base: 0, plan: plan('x') })).status, 409, 'an id in use is never overwritten');
  for (const bad of ['../x', 'A', '', 'a/b', '%2e%2e']) A.equal((await c('/api/plan?trip=' + bad, 'PUT', { base: 0, plan: plan('x') })).status, 400, bad);
  A.equal((await c('/api/plan')).body.plan.stops[0].id, 'a', 'no trip named means the first'); const gone = (await c('/api/plan?trip=nope')).body; A.equal(gone.trip, 'taipei', 'the latest stands in'); A.deepEqual(gone.trips.map(t => [t.id, t.name, t.shops]), [['first', 'My trip', 1], ['taipei', 'Taipei', 1]]);
  await s.stop(); const s2 = await start({}, s.data), d = client(s2.url); await d.login(); A.equal((await d('/api/plan?trip=taipei')).body.plan.stops[0].id, 't');
  A.equal((await d('/api/plan?trip=taipei', 'DELETE', undefined, {})).status, 403); A.equal((await d('/api/plan?trip=taipei', 'DELETE')).status, 200); A.equal((await d('/api/plan?trip=taipei')).body.trip, 'first'); A.ok(readdirSync(s.data).some(f => /^deleted-\d+-taipei\.json$/.test(f))); await s2.stop();
});
test('refuses to start when it would lose data or have no lock', async () => {
  for (const [env, re] of [[{ APP_PASSWORD: '' }, /APP_PASSWORD/], [{ RAILWAY_ENVIRONMENT_NAME: 'production' }, /volume/]]) { const s = await start(env); A.equal(s.kid.exitCode, 1); A.match(s.log(), re); }
  const d = dir(); writeFileSync(join(d, 'plan.json'), '{broken'); const s = await start({}, d); A.notEqual(s.kid.exitCode, null); A.equal(readFileSync(join(d, 'plan.json'), 'utf8'), '{broken');
});
test('Google hours: normalised, cached, capped, never written to disk', async t => {
  const now = new Date(Date.now() + 420 * 60e3), iso = now.toISOString().slice(0, 10), [year, month, day] = iso.split('-').map(Number), date = { year, month, day };
  const g = await fakeGoogle({ place_AAA: { match: 'alpha', name: 'Alpha Shop', address: 'UNIQUEADDR', lat: 10.7712345, lng: 106.69, periods: everyDay(9, 18, [1]), current: [{ open: { day: now.getUTCDay(), hour: 11, minute: 30, date }, close: { day: now.getUTCDay(), hour: 15, minute: 0, date } }] }, place_BBB: { match: 'beta', name: 'B', address: 'b', lat: 1, lng: 1, periods: [{ open: { day: 0, hour: 0, minute: 0 } }] }, place_CCC: { match: 'late', name: 'C', address: 'c', lat: 1, lng: 1, periods: [{ open: { day: 5, hour: 18, minute: 0 }, close: { day: 6, hour: 2, minute: 0 } }] } });
  t.after(g.stop); const s = await start({ ...g.env, GOOGLE_MONTHLY_LOOKUPS: '3' }); const c = client(s.url); await c.login();
  const f = await c('/api/places/find', 'POST', { q: 'Alpha 1 St' }), p = f.body.place; A.equal(p.name, 'Alpha Shop'); A.equal(p.week[1], null); A.deepEqual(p.week[2], [540, 1080]); A.deepEqual(p.dates[iso], [690, 900]); A.equal(Object.keys(p.dates).length, 7); A.equal(f.body.left, 2);
  const d = await c('/api/places/details', 'POST', { ids: ['place_AAA', 'place_BBB', 'place_CCC', 'place_gone'] }); A.equal(g.calls.details, 3); A.equal(d.body.places.length, 3); A.equal(d.body.error, 'cap');
  A.deepEqual(d.body.places.find(x => x.id === 'place_BBB').week[3], [0, 1439]); A.deepEqual(d.body.places.find(x => x.id === 'place_CCC').week[5], [1080, 1439]);
  A.equal((await c('/api/places/find', 'POST', { q: 'beta' })).status, 429); A.deepEqual([...g.calls.masks], ['places.id'], 'searches ask for IDs only, which is free'); A.equal((await c('/api/places/details', 'POST', { ids: ['../x'] })).status, 400);
  A.doesNotMatch(readdirSync(s.data).map(n => readFileSync(join(s.data, n), 'utf8')).join(), /UNIQUEADDR|10\.77123|Alpha/); A.doesNotMatch(JSON.stringify((await c('/api/plan')).body), /server-key/);
  await s.stop(); const s2 = await start({ ...g.env, GOOGLE_MONTHLY_LOOKUPS: '3' }, s.data); t.after(s2.stop); const c2 = client(s2.url); await c2.login(); A.equal((await c2('/api/plan')).body.left, 0, 'the count survives a restart');
});
test('shared lists: only Google links, news read as it is, odd answers never look like an empty list', async t => {
  const g = await fakeGoogle(); t.after(g.stop); const s = await start(g.lists); t.after(s.stop); const c = client(s.url), get = b => c('/api/list', 'POST', b); A.equal((await get({ id: LIST })).status, 401); await c.login();
  g.list.places = [{ key: '11', name: 'One', addr: '1 St', note: ' bags? ', lat: 25.05, lng: 121.52 }]; const r = await get({ link: 'https://maps.app.goo.gl/short1?g_st=i' }); A.equal(r.status, 200); A.deepEqual(r.body, { id: LIST, name: 'My list', whole: true, places: [{ key: '11:1', name: 'One', addr: '1 St', note: 'bags?', lat: 25.05, lng: 121.52 }] });
  A.equal((await get({ link: `https://www.google.com/maps/placelists/list/${LIST}?x` })).body.id, LIST); A.equal((await get({ link: `https://www.google.com/maps/@24,120,9z/data=!4m2!11m1!2s${LIST}?entry=ttu` })).body.id, LIST); A.equal(g.calls.lists, 1, 'kept for two minutes');
  for (const link of ['http://169.254.169.254/latest', 'https://evil.example/maps/placelists/list/' + LIST, 'https://maps.app.goo.gl/../x', 'https://www.google.com/maps/place/X/@1,2,3z', 'nonsense', '']) A.equal((await get({ link })).body.error, 'not_a_list', link); A.equal((await get({ id: '../../x' })).status, 400);
  const s2 = await start(g.lists); t.after(s2.stop); const d = client(s2.url); await d.login(); const ask = () => d('/api/list', 'POST', { id: LIST });
  for (const [set, code] of [[{ gone: true }, 'list_gone'], [{ gone: false, raw: '<html>sign in</html>' }, 'list_unreadable'], [{ raw: ")]}'\n[[1]]" }, 'list_unreadable']]) { Object.assign(g.list, set); A.equal((await ask()).body.error, code); }
  Object.assign(g.list, { raw: '', missing: 3 }); A.equal((await ask()).body.whole, false, 'a part of a list is never taken for the whole');
});

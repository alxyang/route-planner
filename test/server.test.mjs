import test from 'node:test'; import A from 'node:assert/strict'; import { readdirSync, readFileSync, writeFileSync } from 'node:fs'; import { join } from 'node:path'; import { createServer } from 'node:http';
import { handleIn, isPublic, finder } from '../links.mjs';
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
test('share links: open without the password, hold only what the page shows, and can be turned off', async t => {
  const s = await start(); t.after(s.stop); const c = client(s.url), out = client(s.url), day = (name, date) => ({ name, date, start: 600, end: 1260 }), shop = (id, d, x = {}) => ({ id, name: 'Shop ' + id, q: id + ' St', day: d, lat: 1, lng: 2, note: 'SECRETNOTE', star: true, open: 601, close: 1201, src: 'you', own: 1, ...x });
  const p = { v: 1, name: 'Trip', list: { id: 'LISTSECRET' }, set: { mode: 'transit', x: 1 }, stops: [shop('a', 0), shop('b', 0, { out: 'Not going' }), shop('c', 1), shop('d', 1)], days: [day('Day 1', '2030-01-09'), day('Day 2', '2030-01-10')], order: [['a', 'b'], ['c', 'd']] };
  const row = (id, begin) => ({ id, begin, leave: begin + 15, go: 'walk', min: 5.26, wait: 0, open: 540, lat: 9 }), days = [[row('a', 600), row('b', 620)], [row('c', 600), row('d', 640)]], body = { rev: 1, days, day: null };
  A.equal((await out('/api/shares', 'POST', body)).status, 401); await c.login(); A.equal((await c('/api/shares', 'POST', body)).status, 400, 'nothing saved yet');
  await c('/api/plan', 'PUT', { base: 0, plan: p }); await c('/api/plan?trip=other', 'PUT', { base: 0, plan: { ...plan('z'), name: 'OTHERTRIP' } });
  A.equal((await c('/api/shares', 'POST', body, {})).status, 403); A.equal((await c('/api/shares', 'POST', { ...body, rev: 7 })).status, 409); A.equal((await c('/api/shares', 'POST', { ...body, day: { date: '2031-01-01' } })).status, 400);
  const [all] = (await c('/api/shares', 'POST', body)).body.shares; A.match(all.token, /^[\w-]{32}$/); A.equal((await c('/api/shares', 'POST', body)).body.shares[0].token, all.token, 'one link for each thing shared');
  const two = (await c('/api/shares', 'POST', { ...body, day: { date: '2030-01-10' } })).body.shares.find(l => l.day), at = t => out(`/s/${t}/plan`); A.deepEqual((await c('/api/plan')).body.shares.length, 2); A.deepEqual((await c('/api/plan?trip=other')).body.shares, []);
  const v = await at(all.token); A.equal(v.status, 200); A.match(v.head.get('x-robots-tag'), /noindex/); A.equal(v.head.get('cache-control'), 'no-store');
  A.deepEqual(v.body, { name: 'Trip', whole: true, mode: 'transit', mapsKey: null, google: false, days: [{ name: 'Day 1', date: '2030-01-09', off: false, shops: [['a', 600]] }, { name: 'Day 2', date: '2030-01-10', off: false, shops: [['c', 600], ['d', 640]] }].map(D => ({ ...D, shops: D.shops.map(([id, begin]) => ({ name: 'Shop ' + id, q: id + ' St', gid: null, area: null, lat: 1, lng: 2, begin, leave: begin + 15, go: 'walk', min: 5.3, wait: 0, done: false, hours: { day: [[601, 1201]], week: null }, insta: '', web: '' })) })) }, 'every field, and nothing else');
  A.deepEqual((await at(two.token)).body.days.map(d => d.name), ['Day 2'], 'one day only');
  const page = await fetch(`${s.url}/s/${all.token}`); A.equal(page.status, 200); A.match(await page.text(), /noindex/); A.match(page.headers.get('x-robots-tag'), /noindex/); A.equal(page.headers.get('set-cookie'), null);
  // notes only when switched on, by the owner, for that link
  A.equal((await out('/api/shares', 'PUT', { token: all.token, notes: true })).status, 401); await c('/api/shares', 'PUT', { token: all.token, notes: true }); A.equal((await at(all.token)).body.days[0].shops[0].note, 'SECRETNOTE'); A.doesNotMatch(JSON.stringify((await at(two.token)).body), /SECRETNOTE/); A.equal((await c('/api/shares?trip=other', 'PUT', { token: all.token, notes: false })).status, 404);
  // it follows the plan: a shop left out goes at once, new times come with the owner's page, old ones are refused
  await c('/api/plan', 'PUT', { base: 1, plan: { ...p, days: [day('Day 1', '2030-01-10'), day('Day 2', '2030-01-11')], stops: p.stops.map(x => x.id === 'a' ? { ...x, out: 'Not going' } : x) } }); A.deepEqual((await at(two.token)).body.days.map(d => [d.name, d.shops.length]), [['Day 1', 0]], 'the link follows its date');
  A.equal((await c('/api/shares/times', 'PUT', { rev: 1, days })).status, 409); A.equal((await c('/api/shares/times', 'PUT', { rev: 2, days: [[], [row('d', 700)]] })).status, 200); A.deepEqual((await at(all.token)).body.days[1].shops.map(x => [x.name, x.begin]), [['Shop d', 700]]); for (const bad of [null, [[]], [[], [{ id: 'd', begin: 'x' }]]]) A.equal((await c('/api/shares/times', 'PUT', { rev: 2, days: bad })).status, 400);
  // a day the owner's page hasn't looked up comes with guesses: they're never used, and the times it sent when it knew stay while the day is the same
  const send = (l, unsure) => c('/api/shares/times', 'PUT', { rev: 2, days: [[], l], unsure }), begins = async () => (await at(all.token)).body.days[1].shops.map(x => [x.name, x.begin]);
  await send([row('d', 780)], [1]); A.deepEqual(await begins(), [['Shop d', 700]]); await send([row('c', 780), row('d', 800)], [1]); A.deepEqual(await begins(), [['Shop d', 700]]); await send([row('d', 700)], []); A.deepEqual(await begins(), [['Shop d', 700]]);
  // nothing can be written through a link
  for (const m of ['POST', 'PUT', 'DELETE']) for (const x of ['', '/plan']) A.equal((await out(`/s/${all.token}${x}`, m, m === 'POST' ? {} : undefined)).status, 404); A.equal((await out('/api/plan')).status, 401);
  // off, unknown and mistyped links can't be told apart
  await s.stop(); const s2 = await start({}, s.data); t.after(s2.stop); const d = client(s2.url); await d.login(); A.equal((await d(`/s/${all.token}/plan`)).status, 200, 'links survive a restart'); A.equal((await d('/api/shares', 'DELETE', { token: all.token })).body.shares.length, 1);
  const seen = async x => { const r = await fetch(s2.url + x); return [r.status, await r.text(), ...['content-type', 'x-robots-tag', 'cache-control'].map(h => r.headers.get(h))]; }; for (const x of ['', '/plan']) { const off = await seen(`/s/${all.token}${x}`); A.equal(off[0], 404); for (const t of ['A'.repeat(32), 'x', '__proto__', 'constructor', all.token.slice(1)]) A.deepEqual(await seen(`/s/${t}${x}`), off, t); }
  A.equal((await d('/api/shares', 'DELETE', { token: all.token })).status, 404); await d('/api/plan?trip=first', 'DELETE'); A.equal((await d(`/s/${two.token}/plan`)).status, 404, 'deleting the trip turns its links off'); A.equal((await d('/api/plan?trip=first', 'PUT', { base: 0, plan: p })).status, 200); A.equal((await d(`/s/${two.token}/plan`)).status, 404, 'for good');
});
test('a share link follows every change, also on days the owner’s page knows nothing about', async t => {
  const names = ['a1', 'a2', 'b1', 'b2', 'b3'], g = await fakeGoogle(Object.fromEntries(names.map((n, i) => ['gid_' + n, { match: n, name: n, address: n, lat: 25.0123456 + i * .01, lng: 121.5, periods: everyDay(n === 'b3' ? 12 : 10, 21, n === 'b2' ? [5] : []) }]))); t.after(g.stop);
  const s = await start(g.env); t.after(s.stop); const c = client(s.url), out = client(s.url); await c.login(); let rev = 0;
  const p = { v: 1, name: 'T', stops: names.map(n => ({ id: n, name: n, q: n, gid: 'gid_' + n, day: n[0] === 'a' ? 0 : 1, dwell: 15, open: 600, close: 1260, src: 'assumed' })), days: ['2030-01-09', '2030-01-10'].map((date, i) => ({ name: 'Day ' + (i + 1), start: 600, end: 1260, date, at: null })), order: [['a1', 'a2'], ['b1', 'b2', 'b3']], set: { traffic: 1.8, maxWalk: 12, pickup: 4, mode: 'driving' } }, st = n => p.stops.find(x => x.id === n);
  const save = async () => { const r = await c('/api/plan', 'PUT', { base: rev, plan: p }); A.equal(r.status, 200); rev = r.body.rev; }, row = (id, begin) => ({ id, begin, leave: begin + 15, go: 'ride', min: 9, wait: 0 }), times = (days, unsure) => c('/api/shares/times', 'PUT', { rev, days, unsure });
  await save(); const sent = [[row('a1', 600), row('a2', 633)], [row('b1', 601), row('b2', 634), row('b3', 720)]], { token } = (await c('/api/shares', 'POST', { rev, day: null, days: sent, unsure: [] })).body.shares[0], see = async () => (await out(`/s/${token}/plan`)).body.days.map(D => D.shops), ids = l => l.map(x => x.name).join();
  let [one, two] = await see(); A.deepEqual(two.map(x => x.begin), [601, 634, 720], 'as the owner’s page sent them'); const n = g.calls.details;
  // moved to a day the page hasn't looked up: all it has for that day is the shop it moved
  st('a2').day = 1; p.order = [['a1'], ['b1', 'a2', 'b2', 'b3']]; await save(); [one, two] = await see(); A.equal(ids(one), 'a1'); A.equal(ids(two), 'b1,a2,b2,b3', 'right away, before any times come in');
  await times([[row('a1', 600)], [row('a2', 600)]], [1]); [one, two] = await see(); A.equal(ids(two), 'b1,a2,b2,b3', 'and the page’s guesses don’t hide the rest'); A.deepEqual([two[0].begin, two[0].go, two[3].begin], [600, null, 720], 'worked out around Google’s hours'); A.ok(two.every((x, i) => !i || x.begin >= two[i - 1].leave && x.go && x.min > 0));
  // another order, another start, a longer stay, a tick
  p.order[1] = ['a2', 'b1', 'b2', 'b3']; p.days[1].start = 660; st('a2').dwell = 40; await save(); await times([[row('a1', 600)], []], [1]); [, two] = await see(); A.equal(ids(two), 'a2,b1,b2,b3'); A.deepEqual([two[0].begin, two[0].leave], [660, 700]);
  Object.assign(st('b3'), { done: true, doneAt: 5 }); p.days[1].at = 800; await save(); [, two] = await see(); A.equal(ids(two), 'a2,b1,b2,b3', 'a ticked shop keeps its place'); A.ok(two[0].begin > 800, 'and the rest goes on from there'); A.equal(two[3].done, true); Object.assign(st('b3'), { done: false, doneAt: null }); p.days[1].at = null; p.days[1].start = 600; st('a2').dwell = 15;
  // a day put in front: times go with their day, not with its place
  st('a2').day = 0; p.order = [['a1', 'a2'], ['b1', 'b2', 'b3']]; await save(); await times(sent, []); p.days.unshift({ name: 'New', start: 600, end: 1260, date: '2030-01-08', at: null }); p.order.unshift([]); p.stops.forEach(x => x.day++); await save(); A.deepEqual((await see()).map(l => l.map(x => x.begin)), [[], [600, 633], [601, 634, 720]]);
  // shut that day, left out, skipped
  p.days[2].date = '2030-01-11'; await save(); A.equal(ids((await see())[2]), 'b1,b3', 'closed on Fridays'); st('b1').skip = true; await save(); A.equal(ids((await see())[2]), 'b3'); st('b1').skip = false; p.days[2].date = '2030-01-10'; await save(); A.deepEqual((await see())[2].map(x => x.begin), [601, 634, 720], 'put back: the times sent before are right again');
  A.equal(g.calls.details, n, 'none of it cost a lookup'); A.doesNotMatch(readdirSync(s.data).map(f => readFileSync(join(s.data, f), 'utf8')).join(), /25\.0[1-5]23456/, 'and Google’s positions stay out of the files');
  // a file from before days were marked
  await s.stop(); const f = join(s.data, 'shares.json'), old = JSON.parse(readFileSync(f, 'utf8')); delete old.marks; old.times.first = [[], sent[0], [row('b1', 601)]]; writeFileSync(f, JSON.stringify(old)); const s2 = await start(g.env, s.data); t.after(s2.stop); const last = (await client(s2.url)(`/s/${token}/plan`)).body.days; A.deepEqual(last[1].shops.map(x => x.begin), [600, 633]); A.equal(ids(last[2].shops), 'b1,b2,b3', 'times that miss a shop don’t count');
});
test('a share link shows full hours and links, shares each lookup, and can only use up a third of them', async t => {
  const at = (day, hour, minute = 0, date) => ({ day, hour, minute, ...(date ? { date } : {}) }), lunch = [2, 3].flatMap(d => [{ open: at(d, 11), close: at(d, 14) }, { open: at(d, 17, 30), close: at(d + 1, 1) }]);
  const g = await fakeGoogle({ place_AAA: { match: 'alpha', name: 'G Alpha', address: 'UNIQUEADDR', lat: 10.7712345, lng: 106.69, periods: lunch, web: 'https://alpha.example/', page: '<a href="https://www.instagram.com/p/xyz">a</a><a href="https://instagram.com/Alpha.Shop/?hl=en">b</a>' }, place_BBB: { match: 'b', name: 'B', address: 'b', lat: 7, lng: 7, periods: everyDay(9, 18), web: 'https://www.instagram.com/b_shop' }, place_DDD: { match: 'd', name: 'D', address: 'd', lat: 8, lng: 8, periods: everyDay(9, 18), web: 'javascript:alert(1)' } });
  t.after(g.stop); const env = { ...g.env, GOOGLE_MONTHLY_LOOKUPS: '12' }, s = await start(env); t.after(s.stop); const c = client(s.url), out = client(s.url); await c.login();
  const st = (id, x) => ({ id, name: id, q: id, day: 0, open: 600, close: 1260, src: 'assumed', ...x }), stops = [st('a', { gid: 'place_AAA' }), st('b', { gid: 'place_BBB', lat: 5, lng: 6, pin: 'h', src: 'you', web: 'https://mine.example/' }), st('c', { gid: 'place_gone' }), st('d', { gid: 'place_DDD', insta: 'none' }), st('e', { lat: 1, lng: 1, web: 'javascript:alert(1)', insta: 'x"><b>' })];
  await c('/api/plan', 'PUT', { base: 0, plan: { v: 1, name: 'T', days: [{ name: 'Day 1', date: '2030-01-08' }], stops } }); // a Tuesday
  const body = { rev: 1, day: null, days: [stops.map((x, i) => ({ id: x.id, begin: 600 + i, leave: 610 }))] }, { token } = (await c('/api/shares', 'POST', body)).body.shares[0], ask = async () => (await out(`/s/${token}/plan`)).body, many = await Promise.all(Array.from({ length: 20 }, ask)), [a, b, gone, d, e] = many[7].days[0].shops;
  A.deepEqual(a.hours.day, [[660, 840], [1050, 1500]], 'the lunch break and the late close both show'); A.deepEqual(a.hours.week.map(x => x.length), [0, 0, 2, 2, 0, 0, 0]); A.deepEqual([a.lat, b.lat, gone.lat], [10.7712345, 5, null]);
  A.deepEqual(b.hours, { day: [[600, 1260]], week: null }, 'your own hours win'); A.deepEqual([b.web, b.insta], ['https://mine.example/', 'b_shop']); A.equal(gone.hours, null, 'a guess isn’t shown as fact'); A.deepEqual([d.web, d.insta, e.web, e.insta], ['', '', '', '']); A.equal(many[7].google, true);
  A.equal(g.calls.details, 5, 'three found, one gone, and one more try for its position'); A.equal((await c('/api/plan')).body.left, 8); let later; for (let i = 0; i < 40 && !later?.days[0].shops[0].insta; i++) { if (i) await new Promise(ok => setTimeout(ok, 50)); later = await ask(); } /* found in the background */ A.equal(later.days[0].shops[0].insta, 'alpha.shop', 'read off the shop’s site'); A.equal(g.calls.sites, 1); A.equal(g.calls.details, 5, 'asking again costs nothing');
  const disk = () => readdirSync(s.data).map(n => readFileSync(join(s.data, n), 'utf8')).join(); A.doesNotMatch(JSON.stringify(later), /server-key|UNIQUEADDR|G Alpha/); A.doesNotMatch(disk(), /10\.77123|alpha\.example|1050/); A.match(disk(), /alpha\.shop/);
  // every restart forgets what Google said: the links run out of their share, and the owner still has the rest
  await s.stop(); for (let i = 0; i < 3; i++) { const r = await start(env, s.data); t.after(r.stop); await client(r.url)(`/s/${token}/plan`); await r.stop(); }
  const s2 = await start(env, s.data); t.after(s2.stop); const c2 = client(s2.url), v = (await c2(`/s/${token}/plan`)).body.days[0].shops; await c2.login(); A.equal((await c2('/api/plan')).body.left, 8, 'never below two thirds'); A.equal(v[0].hours, null); A.equal(v[0].lat, 10.7712345, 'still on the map'); A.equal((await c2('/api/places/details', 'POST', { ids: ['place_AAA'] })).body.places[0].insta, 'alpha.shop', 'remembered'); A.equal(g.calls.sites, 1);
  // late in the month, when you've used most of them yourself, visitors can't take the last ones
  await s2.stop(); const f = join(s.data, 'google-usage.json'), u = JSON.parse(readFileSync(f, 'utf8')); writeFileSync(f, JSON.stringify({ month: u.month, n: 11, shared: 0 })); const s3 = await start(env, s.data); t.after(s3.stop); const c3 = client(s3.url); await c3.login(); await c3(`/s/${token}/plan`); A.equal((await c3('/api/plan')).body.left, 1);
});
test('a shop’s Instagram: the right account from its page, and never a request into a private network', async () => {
  A.equal(handleIn('<a href="https:\\/\\/www.instagram.com\\/shop_tw\\/"> instagram.com/explore instagram.com/other instagram.com/shop_tw?x=1'), 'shop_tw'); A.equal(handleIn('//www.instagram.com/embed.js https://instagram.com/shopify instagram.com/reel/abc'), ''); A.equal(handleIn('no links'), '');
  for (const ip of ['8.8.8.8', '2606:4700::1111']) A.equal(isPublic(ip), true, ip); for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fd12:3456::1', 'fe80::1', '::ffff:10.0.0.1', '2002:a00:1::', '64:ff9b::a00:1', 'x']) A.equal(isPublic(ip), false, ip);
  const srv = createServer((q, r) => { hits++; r.end('instagram.com/inside'); }).listen(0); let hits = 0; await new Promise(f => srv.on('listening', f)); const f = finder({ read: (_, or) => structuredClone(or), write() { } });
  for (const [i, u] of [`http://127.0.0.1:${srv.address().port}/`, `http://localhost:${srv.address().port}/`, 'http://localhost/', 'http://localhost.localdomain/', 'http://[::1]/', 'file:///etc/passwd', 'http://169.254.169.254/'].entries()) A.equal(await f.find('id' + i, u), '', u); A.equal(hits, 0); srv.close();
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

test('hours are looked up again only when asked, and not twice in ten minutes', async t => {
  const g = await fakeGoogle({ gid_a: { match: 'a', name: 'A', address: 'A', lat: 1, lng: 2, periods: everyDay(9, 18) } }), at = dir() + '/clock'; t.after(g.stop); writeFileSync(at, '0');
  const clock = `import{readFileSync as r}from'node:fs';const n=Date.now;Date.now=()=>n()+Number(r('${at}','utf8'))*6e4`; // minutes added to the server's clock
  const s = await start({ ...g.env, GOOGLE_MONTHLY_LOOKUPS: '2', NODE_OPTIONS: `--import="data:text/javascript,${encodeURIComponent(clock)}"` }); t.after(s.stop); const c = client(s.url); await c.login();
  const ask = async (minutes, fresh) => { writeFileSync(at, String(minutes)); const { body } = await c('/api/places/details', 'POST', { ids: ['gid_a'], fresh }); return [g.calls.details, body.places.length, body.error, body.left]; };
  A.deepEqual(await ask(0), [1, 1, null, 1]); A.deepEqual(await ask(9, true), [1, 1, null, 1], 'just checked'); A.deepEqual(await ask(60), [1, 1, null, 1], 'remembered for the day'); A.deepEqual(await ask(60, true), [2, 1, null, 0], 'asked again');
  A.deepEqual(await ask(90, true), [2, 0, 'cap', 0], 'none left'); A.deepEqual(await ask(90), [2, 1, null, 0], 'and what was known is still there');
});

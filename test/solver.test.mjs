import test from 'node:test'; import A from 'node:assert/strict'; import '../public/solver.js';
const R = globalThis.Route, set = { traffic: 1.8, maxWalk: 12, pickup: 4 };
let seed = 1; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const shop = (i, x = {}) => ({ id: 's' + i, name: 'S' + i, lat: 10.76 + rnd() * .05, lng: 106.67 + rnd() * .06, open: 600, close: 1260, dwell: 12, ...x });
const perms = function* (a, n = a.length) { if (n < 2) yield a; else for (let i = 0; i < n; i++) { yield* perms(a, n - 1); const k = n % 2 ? 0 : i; [a[n - 1], a[k]] = [a[k], a[n - 1]]; } };
test('finds the true best order on small days', () => {
  for (let c = 0; c < 6; c++) { const st = Array.from({ length: 8 }, (_, i) => shop(i, { open: 540 + (rnd() * 180 | 0), close: 720 + (rnd() * 300 | 0) })), r = R.solve([{ start: 600, end: 1260, first: null, stops: st }], set);
    let b = 1e9; for (const p of perms(st.slice())) b = Math.min(b, r.costOf([p])); A.ok(r.cost - b < 1e-6); }
});
test('keeps the first shop, every shop, and an early closing time', () => {
  const st = Array.from({ length: 25 }, (_, i) => shop(i)); st[20].close = 660; const o = R.solve([{ start: 600, end: 1260, first: 's3', stops: st }], set).orders[0];
  A.equal(o[0].id, 's3'); A.equal(new Set(o).size, 25); A.equal(R.schedule(o, 600, set).late, 0);
});
test('road times follow the shop’s own pin', () => {
  const a = { lat: 10.7, lng: 106.6 }, b = { lat: 10.75, lng: 106.65 }, roads = [R.table([a, b], [[0, 600], [600, 0]])], at = (p, d, own) => ({ lat: p.lat + d, lng: p.lng, own });
  A.equal(R.leg(at(a, .0005, a), at(b, .0005, b), set, roads).min, 22); A.notEqual(R.leg(at(a, .02, a), at(b, 0, b), set, roads).min, 22);
});
test('reads pasted lists', () => {
  const m = q => `https://www.google.com/maps/search/?api=1&query=${q}`, p = R.parse(`**Day1 Alpha start**\n10 [Alpha](${m('Alpha+9B')})\n11 [B](${m('x+y')}) · [67%](${m('67+P')})\n\n**Day2**\n9 [AAA](${m('AAA')}) closes7\n5:30 [C](${m('C')}) · optional [F](${m('F')})`);
  A.equal(p.length, 2); A.equal(p[0].stops.length, 3); A.equal(p[0].start, 600); A.equal(p[0].firstHint, 'Alpha'); A.equal(p[0].stops[0].q, 'Alpha 9B'); A.equal(p[1].stops[0].close, 1140); A.deepEqual(p[1].stops.map(s => s.opt), [false, false, true]);
  const q = R.parse('Shop A, 12 High St closes 6pm\n- Shop B\nhttps://www.google.com/maps/place/Caf%C3%A9+X/@10.5,106.5,17z/data=!3d10.51!4d106.52')[0].stops; A.equal(q.length, 3); A.equal(q[0].close, 1080); A.equal(q[0].name, 'Shop A'); A.equal(q[2].lat, 10.51);
});

test('sharing shops over days: never on a day a shop is shut, spread over the free ones, neighbours together', () => {
  const S = globalThis.Route, set = { mode: 'transit', maxWalk: 18 }, stops = Array.from({ length: 16 }, (_, i) => ({ id: i, lat: 25 + (i % 2) * .05 + i * .0004, lng: 121.5, dwell: 15, on: [i === 0 ? null : [600, 1200], i === 1 ? null : [600, 1200], [600, 1200]] }));
  const r = S.solve([{ start: 600, end: 1200, stops }, { start: 600, end: 1200, stops: [] }, { start: 600, end: 1200, stops: [], fixed: true }], set, [], { cross: true, balance: true });
  A.equal(r.orders[2].length, 0, 'a fixed day stays as it is'); A.equal(r.orders[0].length + r.orders[1].length, 16); A.ok(!r.orders[0].some(s => s.id === 0) && !r.orders[1].some(s => s.id === 1)); A.ok(Math.min(r.orders[0].length, r.orders[1].length) >= 6);
  const mixed = r.orders.slice(0, 2).map(o => Math.min(o.filter(s => s.id % 2).length, o.filter(s => !(s.id % 2)).length)); A.ok(mixed.every(n => n <= 1), 'each day keeps to one side of town');
});

test('a shop told to go early does, but never at the price of missing another', () => {
  const S = globalThis.Route, set = { mode: 'transit', maxWalk: 18 }, line = Array.from({ length: 8 }, (_, i) => ({ id: i, lat: 25 + i * .001, lng: 121.5, open: 600, close: 1260, dwell: 15 })), day = (stops, first = 0) => S.solve([{ start: 600, end: 1260, stops, first }], set, []).orders[0].map(s => s.id);
  A.equal(day(line).at(-1), 7); A.equal(day(line.map(s => ({ ...s, rush: s.id === 7 })), null)[0], 7); const mid = day(line.map(s => ({ ...s, rush: s.id === 5 }))); A.ok(mid.indexOf(5) <= 2, 'after a fixed first shop'); 
  const tight = line.map(s => ({ ...s, rush: s.id === 7, close: s.id === 0 ? 616 : 1260 })); A.equal(day(tight, null)[0], 0, 'one that shuts at once still goes first');
  const two = S.solve([0, 1].map(k => ({ start: 600, end: 1260, stops: k ? line.map(s => ({ ...s, rush: s.id < 2 })) : [] })), set, [], { cross: true, balance: true }).orders; A.ok(two[0].some(s => s.id < 2) && !two[1].some(s => s.id < 2), 'stars take the first day');
});

test('a plain star goes first where that is free, and does not cross town for it', () => {
  const S = globalThis.Route, set = { mode: 'driving', maxWalk: 12, traffic: 1.8, pickup: 4 }, at = (id, lat, x) => ({ id, lat, lng: 121.5, open: 600, close: 1260, dwell: 15, ...x }), run = (stops, first = null) => { const o = S.solve([{ start: 600, end: 1260, stops, first }], set, []).orders[0]; return { o: o.map(s => s.id), travel: S.schedule(o, 600, set, []).travel }; };
  const town = x => run([...Array(12)].map((_, i) => at('a' + i, 25 + i * .001)).concat([...Array(4)].map((_, i) => at('b' + i, 25.06 + i * .001, i === 1 ? x : {}))), 'a0');
  const none = town({}), light = town({ star: true }), hard = town({ rush: true }); A.ok(light.travel - none.travel < 5, 'nearly free'); A.ok(light.o.indexOf('b1') >= 12, 'it waits for its neighbourhood'); A.ok(hard.o.indexOf('b1') <= 2, 'going early anyway crosses town'); A.ok(hard.travel - none.travel > 10);
  A.equal(run([0, 1, 2, 3].map(i => at(i, 25 + i * .001, { star: i === 3 }))).o[0], 3, 'same street: the star goes first');
});
test('doesn’t leave a neighbourhood and come back to save a few minutes, but does when a shop would close', () => {
  const at = (id, area, lat, lng, open = 600, close = 1260) => ({ id, area, lat, lng, open, close, dwell: 15 }), day = stops => [{ start: 660, end: 1260, first: null, from: null, stops }], set = { mode: 'transit', maxWalk: 12 };
  const runs = stops => Route.solve(day(stops), set, []).orders[0].reduce((r, s) => (r.at(-1) !== s.area && r.push(s.area), r), []);
  const west = (late, close) => [...[0, 1, 2].map(i => at('w' + i, 'West', 25.056 + i * .001, 121.5095)), ...[3, 4].map(i => at('w' + i, 'West', 25.056 + i * .001, 121.5095, late, close))], east = (open, close) => [0, 1, 2, 3].map(i => at('e' + i, 'East', 25.054 + i * .0005, 121.5205, open, close));
  A.deepEqual(runs([...west(735), ...east(600, 780)]).sort(), ['East', 'West'], 'waiting a little beats two extra trips'); A.equal(runs([...west(960), ...east(600, 780)]).length, 2);
  const split = runs([...west(960).map(s => s.open === 960 ? s : { ...s, close: 720 }), ...east(720, 900)]); A.deepEqual(split, ['West', 'East', 'West'], 'three close early and two open late');
  const h = Route.hoods([at('a', 'X', 25, 121), at('b', 'X', 25.006, 121), at('c', 'Y', 25.012, 121), at('d', null, 25.0122, 121)]); A.equal(h[0], h[1], 'the same area name'); A.notEqual(h[1], h[2]); A.equal(h[2], h[3], 'next door');
});
test('going early anyway still crosses town when that means coming back', () => {
  const at = (id, lat, x) => ({ id, lat, lng: 121.52, open: 600, close: 1260, dwell: 12, ...x }), near = [...Array(8)].map((_, i) => at('n' + i, 25.05 + i * .001)), ride = { mode: 'driving', maxWalk: 12, traffic: 1.8, pickup: 4 };
  const day = x => R.solve([{ start: 600, end: 1260, stops: [...near, at('far', 25.11), at('fox', 25.111, x)], first: 'n0' }], ride, []).orders[0].map(s => s.id);
  for (const x of [{}, { star: true }]) A.ok(day(x).indexOf('fox') >= 8, 'not by itself'); A.ok(day({ star: true, rush: true }).indexOf('fox') <= 2, 'when you say so');
});

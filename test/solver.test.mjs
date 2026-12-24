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

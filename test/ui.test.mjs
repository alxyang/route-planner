// Browser checks. Needs Playwright. usage: node test/ui.test.mjs <name> <width> <height> <light|dark>. Google, road times and address lookup are faked; the map library and tiles are real.
import { createRequire } from 'node:module'; import { execSync } from 'node:child_process'; import A from 'node:assert/strict'; import { tmpdir } from 'node:os'; import { readFileSync } from 'node:fs';
import { start, fakeGoogle, everyDay } from './start.mjs';
let pw; try { pw = createRequire(import.meta.url)('playwright'); } catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
const [name = 'desk', w = 1280, h = 800, scheme = 'light'] = process.argv.slice(2), b = await pw.chromium.launch(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost' } } : {}), bad = [], stops = [];
const GM = `(()=>{const on=globalThis.gm={markers:0,fits:0};class O{constructor(o={}){this.o=o;if(o.position){on.markers++}}setMap(m){if(!m&&this.o.position)on.markers--}addListener(n,f){if(this.constructor.name==='Map')on[n]=f}fitBounds(){on.fits++}setCenter(){}setZoom(){}extend(){}}
class Map extends O{constructor(e){super();e.dataset.g=1}}window.google={maps:{Map,Marker:class extends O{},Polyline:class extends O{},LatLngBounds:class extends O{},SymbolPath:{CIRCLE:0}}};mapReady()})()`;
async function device(url) {
  const x = await b.newContext({ viewport: { width: +w, height: +h }, colorScheme: scheme }); const p = await x.newPage(); p.setDefaultTimeout(8000);
  p.on('pageerror', e => bad.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/401|409|ERR_FAILED/.test(m.text())) bad.push(m.text()); });
  await x.route(u => !u.href.startsWith(url), r => { const u = r.request().url(); if (u.includes('/maps/api/js')) return r.fulfill({ contentType: 'text/javascript', body: GM });
    if (u.includes('router.project-osrm')) { const n = u.split('/driving/')[1].split('?')[0].split(';').length; device.osrm = u; return r.fulfill({ json: { code: 'Ok', durations: Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => i === j ? 0 : 300)) }, headers: { 'access-control-allow-origin': '*' } }); }
    if (u.includes('nominatim')) return r.fulfill({ json: /Lost/.test(u) ? [] : [{ lat: '10.78', lon: '106.70', display_name: 'X, Y', address: {}, extratags: { opening_hours: '09:00-20:00' } }], headers: { 'access-control-allow-origin': '*' } });
    return /cdnjs\.cloudflare\.com|tile\.openstreetmap|fonts\./.test(u) ? r.continue() : r.abort(); });
  await p.goto(url); await p.fill('#pw', 'wrong'); await p.click('#lf button'); await p.waitForFunction(() => /not the password/.test(document.querySelector('#lf-msg').textContent)); await p.fill('#pw', 'correct horse'); await p.click('#lf button'); await p.waitForSelector('#d-date'); return p;
}
const fits = p => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), names = p => p.locator('#list .nm').allTextContents(), shot = (p, n) => p.screenshot({ path: `${tmpdir()}/${name}-${n}.png` });
const paste = async (p, t, how) => { await p.click('#btn-import'); await p.fill('#txt', t); await p.click(`button[value=${how}]`); };
const synced = async (p, s) => { for (let i = 0; i < 40; i++) { if (await p.evaluate(() => !JSON.parse(localStorage['route-planner-v2']).dirty)) return; await p.waitForTimeout(100); } A.fail('not saved ' + s); };
try {
  { // with Google
    const g = await fakeGoogle({ gid_alpha: { match: 'alpha', name: 'Alpha', address: '1 A St', lat: 10.77, lng: 106.69, periods: everyDay(9, 21) }, gid_beta: { match: 'beta', name: 'Beta', address: '2 B St', lat: 10.79, lng: 106.72, periods: everyDay(10, 11) }, gid_gamma: { match: 'gamma', name: 'Gamma', address: '3 C St', lat: 10.771, lng: 106.691, periods: everyDay(9, 21, [1]) }, gid_shut: { match: 'delta', name: 'Delta', address: '4', lat: 10.772, lng: 106.692, status: 'CLOSED_PERMANENTLY' } });
    const s = await start(g.env); stops.push(s.stop, g.stop); const p = await device(s.url); A.ok(await p.locator('.empty').count());
    await paste(p, 'Day 1\n10 [Alpha](https://www.google.com/maps/search/?api=1&query=Alpha) · [Gamma](https://www.google.com/maps/search/?api=1&query=Gamma) · [Beta](https://www.google.com/maps/search/?api=1&query=Beta) · [Delta](https://www.google.com/maps/search/?api=1&query=Delta) · [Nowhere](https://www.google.com/maps/search/?api=1&query=Nowhere)', 'replace');
    await p.click('#b-link'); await p.waitForFunction(() => /Matched 4 of 5/.test(document.querySelector('#msg').textContent));
    A.equal(await p.locator('#lost .stop').count(), 1); A.equal((await names(p))[0], 'Beta', 'Beta closes at 11, so it goes first'); A.match(await p.locator('#list').textContent(), /closed for good/); A.equal(await p.evaluate(() => gm.markers), 3);
    await p.fill('#d-date', '2030-01-07'); await p.locator('#d-date').blur(); await p.waitForFunction(() => /Closed on Monday/.test(document.querySelector('#list').textContent)); await p.fill('#d-date', '2030-01-08'); await p.locator('#d-date').blur(); await p.waitForFunction(() => !/Closed on/.test(document.querySelector('#list').textContent));
    await p.locator('#list button', { hasText: 'Alpha' }).click(); await p.fill('#e-close', '18:00'); await p.locator('#e-close').blur(); A.match(await p.locator('#list').textContent(), /–18:00 \(yours\)/); await synced(p, 'google');
    const disk = readFileSync(s.data + '/plan.json', 'utf8'); A.match(disk, /gid_alpha/); A.doesNotMatch(disk, /10\.79|106\.72|"shut"|"google"/, 'no Google data saved'); A.equal(device.osrm, undefined, 'Google positions never go to the road service');
    const n = g.calls.details; await p.reload(); await p.waitForFunction(() => /–18:00 \(yours\)/.test(document.querySelector('#list').textContent) && window.gm?.markers === 3); A.equal(g.calls.details, n, 'reload uses the server’s cache'); A.equal((await names(p))[0], 'Beta');
    A.ok(await fits(p)); await shot(p, 'google');
  }
  { // without Google; two devices
    const s = await start(); stops.push(s.stop); const p = await device(s.url), q = await device(s.url);
    const plan = process.env.PLAN; if (plan) { await p.click('#btn-import'); await p.setInputFiles('#imp-file', plan); await p.waitForFunction(() => document.querySelectorAll('#list .stop').length === 25); A.ok(await fits(p)); await p.waitForFunction(() => document.querySelectorAll('.pin').length === 25); await synced(p, 'file'); await shot(p, 'plan'); }
    await paste(p, 'Day 1\nAlpha, 1 A St\n<img src=x onerror=alert(1)> shop, 5 Road closes 7\nLost Shop\nDay 2\nOmega', 'replace'); A.equal(await p.locator('#side img').count(), 0); A.equal(await p.locator('#lost .stop').count(), 3);
    await p.click('#b-find'); await p.waitForFunction(() => /Placed 2 of 3/.test(document.querySelector('#msg').textContent), null, { timeout: 15000 }); A.match(await p.locator('#list').textContent(), /09:00–20:00 \(from OpenStreetMap\)/);
    await p.locator('#lost [data-open]').click(); await p.fill('#e-pos', '10.80, 106.72'); await p.locator('#e-pos').blur(); A.equal(await p.locator('#list .stop').count(), 3); await p.waitForFunction(() => localStorage['route-planner-v2-roads']);
    await p.locator('[data-done]').first().click(); await synced(p, 'tick'); A.equal(await p.locator('#d-at').count(), 1);
    await q.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await q.waitForFunction(() => document.querySelectorAll('li.done').length === 1); A.equal(await q.locator('#list .stop').count(), 3, 'the other device sees it');
    await p.fill('#d-start', '09:00'); await p.locator('#d-start').blur(); await synced(p, 'start'); await q.fill('#d-end', '18:00'); await q.locator('#d-end').blur(); await q.waitForFunction(() => /changed on another device/.test(document.querySelector('#msg').textContent)); await q.click('#msg button:has-text("Keep this one")'); await synced(q, 'conflict');
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForFunction(() => document.querySelector('#d-end').value === '18:00');
    await p.click('#b-day'); A.equal(await p.locator('#tabs [role=tab]').count(), 3); await p.click('#b-noday'); A.equal(await p.locator('#tabs [role=tab]').count(), 2); await p.click('#btn-undo'); A.equal(await p.locator('#tabs [role=tab]').count(), 3); await synced(p, 'undo');
    A.ok(await fits(p)); await s.stop(); stops.pop(); await p.click('#tab-0'); await p.locator('[data-done]').nth(1).click(); await p.waitForFunction(() => /Not saved to the server/.test(document.querySelector('#msg').textContent)); await p.click('#settings summary'); await p.click('#btn-out'); await p.waitForFunction(() => /still signed in/.test(document.querySelector('#msg').textContent)); A.ok(await p.evaluate(() => localStorage['route-planner-v2']));
  }
  A.deepEqual(bad.filter(e => !/Failed to load resource/.test(e)), []); console.log(name, 'passed');
} catch (e) { console.error(name, 'FAILED', e.message, bad); process.exitCode = 1; } finally { await b.close(); for (const f of stops) await f(); }

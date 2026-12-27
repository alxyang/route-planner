// Starts the app on a free port with an empty data folder, and a stand-in for Google Places.
import { spawn } from 'node:child_process'; import { createServer } from 'node:http'; import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
export const dir = () => mkdtempSync(join(tmpdir(), 'rp-'));
const port = () => new Promise(ok => { const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); });
export async function start(env = {}, data = dir()) {
  const PORT = await port(), kid = spawn(process.execPath, [new URL('../server.mjs', import.meta.url).pathname], { env: { PATH: process.env.PATH, PORT, DATA_DIR: data, APP_PASSWORD: 'correct horse', ...env } });
  let out = ''; kid.stdout.on('data', d => out += d); kid.stderr.on('data', d => out += d); const gone = new Promise(ok => kid.on('exit', ok));
  for (let i = 0; i < 100 && kid.exitCode === null; i++) { try { await fetch(`http://localhost:${PORT}/api/health`); break; } catch { await new Promise(f => setTimeout(f, 50)); } }
  return { url: `http://localhost:${PORT}`, data, kid, log: () => out, stop: () => { kid.kill(); return gone; } };
}
export function client(url) { let cookie = ''; const c = async (path, method = 'GET', body, headers = { 'X-Planner': '1' }) => { const r = await fetch(url + path, { method, headers: { ...headers, cookie }, body: body && (typeof body === 'string' ? body : JSON.stringify(body)) }); const k = r.headers.get('set-cookie'); if (k) { cookie = k.split(';')[0]; c.set = k; } return { status: r.status, head: r.headers, body: await r.json().catch(() => null) }; }; c.login = p => c('/api/login', 'POST', { password: p ?? 'correct horse' }); return c; }
const at = (day, hour, minute = 0) => ({ day, hour, minute });
export const LIST = 'LISTxxxxxxxxxxxxxxxxxxxx';
export async function fakeGoogle(places = {}) {
  const list = { name: 'My list', places: [] }, calls = { lists: 0, search: 0, details: 0, sites: 0, keys: new Set(), masks: new Set(), fields: new Set() };
  const srv = createServer(async (q, r) => {
    let b = ''; for await (const c of q) b += c; calls.keys.add(q.headers['x-goog-api-key']); const send = (s, v) => { r.writeHead(s); r.end(JSON.stringify(v)); };
    if (q.url === '/short1') { r.writeHead(302, { location: 'https://www.google.com/maps/placelists/list/' + LIST + '?x=1' }); return r.end(); }
    if (q.url.startsWith('/maps/preview/entitylist')) { calls.lists++; r.writeHead(200); if (list.raw) return r.end(list.raw); return r.end(")]}'\n" + JSON.stringify(list.gone ? [null, null, [4, LIST]] : [Object.assign(Array(13).fill(null), { 0: [LIST, 1], 4: list.name, 8: list.places.map(p => [null, [null, null, '', null, p.addr || '', [null, null, p.lat, p.lng], [p.key, '1']], p.name, p.note || '']), 12: list.places.length + (list.missing || 0) })])); }
    if (q.url === '/places:searchText') { calls.search++; calls.masks.add(q.headers['x-goog-fieldmask']); const t = JSON.parse(b).textQuery.toLowerCase(), id = Object.keys(places).find(k => t.includes(places[k].match)); return send(200, id ? { places: [{ id }] } : {}); }
    if (q.url.startsWith('/site?u=')) { calls.sites++; const u = decodeURIComponent(q.url.slice(8)), w = Object.values(places).find(x => x.web === u); return r.writeHead(200).end(w?.page || '<p>Hello'); }
    calls.details++; calls.fields.add(q.headers['x-goog-fieldmask']); const id = decodeURIComponent(q.url.split('/').pop()), p = places[id]; return p ? send(200, { id, displayName: { text: p.name }, formattedAddress: p.address, location: { latitude: p.lat, longitude: p.lng }, businessStatus: p.status || 'OPERATIONAL', utcOffsetMinutes: 420, websiteUri: p.web, regularOpeningHours: { periods: p.periods }, ...(p.current ? { currentOpeningHours: { periods: p.current } } : {}) }) : send(404, {});
  }).listen(0); await new Promise(f => srv.on('listening', f));
  const base = `http://localhost:${srv.address().port}`;
  return { calls, places, list, lists: { GOOGLE_LISTS_BASE: base, GOOGLE_SHORT_BASE: base }, env: { SITES_BASE: base, GOOGLE_LISTS_BASE: base, GOOGLE_SHORT_BASE: base, GOOGLE_PLACES_BASE: `http://localhost:${srv.address().port}`, GOOGLE_PLACES_KEY: 'server-key', GOOGLE_MAPS_BROWSER_KEY: 'browser-key' }, stop: () => srv.close() };
}
export const everyDay = (o, c, but = []) => [0, 1, 2, 3, 4, 5, 6].filter(d => !but.includes(d)).map(d => ({ open: at(d, o), close: at(d, c) }));

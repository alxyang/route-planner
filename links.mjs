// A shop's Instagram, read off its own website, since Google doesn't give one. Fetches pages at addresses this app doesn't control,
// so it only goes to public internet hosts on the usual ports, checks the address it really connects to, and reads a limited amount.
import http from 'node:http'; import https from 'node:https'; import { lookup } from 'node:dns'; import { BlockList, isIP } from 'node:net'; import { createGunzip, createInflate, createBrotliDecompress } from 'node:zlib';

const inside = new BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) inside.addSubnet(a, n, 'ipv4');
const outside6 = new BlockList(), tunnels = new BlockList(); outside6.addSubnet('2000::', 3, 'ipv6'); for (const [a, n] of [['2001::', 32], ['2002::', 16], ['2001:db8::', 32]]) tunnels.addSubnet(a, n, 'ipv6');
export const isPublic = ip => isIP(ip) === 4 ? !inside.check(ip, 'ipv4') : isIP(ip) === 6 && outside6.check(ip, 'ipv6') && !tunnels.check(ip, 'ipv6');
const safeLookup = (host, o, done) => lookup(host, { ...o, all: true }, (e, l) => {
  if (!e && (!l.length || !l.every(x => isPublic(x.address)))) e = Error('not a public address'); if (e) return done(e); return o.all ? done(null, l) : done(null, l[0].address, l[0].family); });

const NOTSHOPS = new Set(['p', 'reel', 'reels', 'explore', 'stories', 'accounts', 'tv', 'share', 'embed', 'embed.js', 'developer', 'about', 'legal', 'direct', 'web', 'instagram', 'shopify', 'wix', 'squarespace', 'wordpressdotcom', 'weebly', 'shopline_tw', 'cyberbiz.co', 'yourusername', 'username']);
export function handleIn(text) { // the account a page links to most, or the first of them
  const n = new Map(); for (const [, h] of String(text).matchAll(/instagram\.com(?:\\?\/|%2F)+(?:_u\\?\/)?@?([A-Za-z0-9._]{2,30})(?![A-Za-z0-9._])/gi)) { const k = h.toLowerCase().replace(/\.+$/, ''); if (k.length > 1 && !NOTSHOPS.has(k)) n.set(k, (n.get(k) || 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}
export const webUrl = v => { try { const u = new URL(v); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') && !u.username ? u.href : ''; } catch { return ''; } };
export const isInsta = u => /^https?:\/\/(?:[\w-]+\.)?instagram\.com\//i.test(u);
const noUse = /(^|\.)(facebook|fb|google|goo|line|shopee|foodpanda|ubereats|twitter|x|tiktok|youtube)\.\w+(\.\w+)?$/i; // pages that never show it, or only to people signed in

function get(url, hops = 4) {
  return new Promise((ok, no) => {
    const u = new URL(url); if (!webUrl(url) || u.port || isIP(u.hostname.replace(/[[\]]/g, ''))) return no(Error('not a web page'));
    const r = (u.protocol === 'https:' ? https : http).get(u, { lookup: safeLookup, agent: false, signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; link check)', Accept: 'text/html', 'Accept-Encoding': 'gzip, br' } }, a => {
      if (a.statusCode >= 300 && a.statusCode < 400 && a.headers.location) { a.destroy(); if (!hops) return no(Error('too many redirects')); let to; try { to = new URL(a.headers.location, u).href; } catch (e) { return no(e); } return isInsta(to) ? ok(to) : get(to, hops - 1).then(ok, no); }
      if (a.statusCode !== 200 || !/html/.test(a.headers['content-type'] || '')) { a.destroy(); return no(Error('no page')); }
      const z = { gzip: createGunzip, br: createBrotliDecompress, deflate: createInflate }[a.headers['content-encoding']]?.(), s = z ? a.pipe(z) : a, parts = []; let n = 0; const end = () => { a.destroy(); ok(Buffer.concat(parts).toString()); };
      a.on('error', no); s.on('error', no); s.on('end', end); s.on('data', c => { parts.push(c); if ((n += c.length) > 2e6) { s.removeAllListeners('data'); end(); } });
    }); r.on('error', no);
  });
}

// Remembers what each shop's site said (a public account name, by place ID) for 30 days, and a site that didn't answer for one.
export function finder({ read, write, base }) {
  const DAY = 864e5, FILE = 'instagram.json', kept = read(FILE, {}), going = new Map(); for (const k in kept) if (kept[k].until < Date.now()) delete kept[k];
  const page = base ? async u => (await fetch(`${base}/site?u=${encodeURIComponent(u)}`)).text() : get;
  const known = id => Object.hasOwn(kept, id) && kept[id].until > Date.now() ? kept[id].v : null;
  function find(id, web) { // '' when the site doesn't link to one
    const k = known(id); if (k != null) return k; if (!web || noUse.test(new URL(web).hostname)) return ''; if (going.has(id)) return going.get(id);
    const p = page(web).then(t => [handleIn(t), 30], () => ['', 1]).then(([v, days]) => { kept[id] = { v, until: Date.now() + days * DAY }; write(FILE, kept); going.delete(id); return v; }).catch(e => { console.error(e); return ''; });
    going.set(id, p); return p;
  }
  return { known, find };
}

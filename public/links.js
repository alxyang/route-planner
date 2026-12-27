// The small line under a shop: its Instagram and website, and on a shared page its opening hours. Used by both pages.
const ShopLinks = (() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const svg = d => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IG = svg('<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.3 6.7h.01"/>'), WEB = svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>');
  const link = (href, icon, word, name) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer" aria-label="${word}: ${esc(name)}" title="${word}">${icon}<span class="w">${word}</span></a>`;
  const safe = u => /^https?:\/\//i.test(u || '') ? u : '';
  return {
    line({ name, insta, web }, hours = '') { // nothing at all for a shop with nothing to show
      const l = (/^[\w.]{2,30}$/.test(insta || '') && insta !== 'none' ? link(`https://www.instagram.com/${insta}/`, IG, 'Instagram', name) : '') + (safe(web) ? link(web, WEB, /\/\/([\w-]+\.)*facebook\.com\//i.test(web) ? 'Facebook' : 'Website', name) : '');
      return l || hours ? `<div class="links"><div>${hours}${l}</div></div>` : '';
    },
    // What you type in the editor: null when empty, 'none' to show nothing, undefined when it can't be read
    insta(v) { v = v.trim(); if (!v) return null; if (/^none$/i.test(v)) return 'none'; return (/instagram\.com\/@?([\w.]{2,30})(?=[/?#]|$)/i.exec(v) || /^@?([\w.]{2,30})$/.exec(v))?.[1].toLowerCase(); },
    web(v) { v = v.trim(); if (!v) return null; if (/^none$/i.test(v)) return 'none'; try { const u = new URL(/^https?:\/\//i.test(v) ? v : 'https://' + v); return /^[^.\s]+(\.[^.\s]+)+$/.test(u.hostname) ? u.href : undefined; } catch (e) { } },
  };
})();

// Dragging a row up or down a list. With a mouse, press and move; with a finger, hold for a moment first, so a swipe still scrolls.
// A `.grip` starts at once either way. The other rows slide apart to show where it will land.
// Rows carry data-row; `along(id)` names the rows that move together with one, itself included. `drop(ids, before)` gets them and the row they landed above
// (null: the end), or nothing when they stayed put.
// `edges` gives the top and bottom of the part of the screen the list shows in: near them the page scrolls along.
function Drag(list, { edges, along, drop }) {
  let d = null, quiet = 0;
  function lift() {
    clearTimeout(d.timer); const { li } = d; if (!li.isConnected) return void (d = null); d.on = true;
    const a = document.activeElement; if (a?.closest?.('.edit')) a.blur(); // saves what was being typed
    try { li.setPointerCapture(d.pointer); navigator.vibrate?.(10); } catch (e) { }
    d.ids = along(d.id); d.rest = [...list.querySelectorAll('[data-row]')].filter(x => x !== li && d.ids.includes(x.dataset.row));
    const stop = li.querySelector('.stop'), was = stop.getBoundingClientRect().top; d.rest.forEach(x => { x.hidden = true; }); if (d.rest.length) li.dataset.count = d.ids.length + ' shops';
    const leg = li.querySelector('.leg'), gap = leg?.offsetHeight || 0; if (leg) { leg.hidden = true; li.style.marginTop = gap + 'px'; } // the walk there stays behind
    li.classList.add('lifted'); document.body.classList.add('dragging'); d.leg = leg; d.high = li.offsetHeight + gap; d.from = was - stop.getBoundingClientRect().top - scrollY; // it stays under the finger, whatever the list above it did
    // a heading without a box of its own moves by its parts
    const all = [...list.querySelectorAll('.ride,h2,[data-row]:not([hidden])')].flatMap(x => getComputedStyle(x).display === 'contents' ? [...x.children].filter(y => y.localName !== 'em') : [x]); d.at = all.indexOf(li); all.splice(d.at, 1); // measured once: nothing redraws the list while a row is up
    d.all = all.map(el => { const r = el.getBoundingClientRect(); return { el, id: el.dataset.row, mid: r.top + r.height / 2 + scrollY }; }); d.rows = d.all.filter(x => x.id != null); d.before = d.next = d.rows.find(x => d.all.indexOf(x) >= d.at)?.id ?? null; frame();
  }
  function frame() {
    if (!d?.on) return; const [top, bottom] = edges(), pull = Math.min(0, d.y - top - 48) || Math.max(0, d.y - bottom + 48);
    if (pull) scrollBy(0, Math.max(-14, Math.min(14, pull / 4)));
    d.li.style.transform = `translateY(${d.from + d.y - d.y0 + scrollY}px)`;
    const k = d.rows.findIndex(x => d.y + scrollY < x.mid), i = k < 0 ? Infinity : d.all.indexOf(d.rows[k]), u = k ? d.all.indexOf(d.rows.at(k < 0 ? -1 : k - 1)) : -1; d.before = k < 0 ? null : d.rows[k].id;
    d.all.forEach((x, n) => { const by = n >= i && n < d.at ? d.high : n >= d.at && n <= u ? -d.high : 0; if (by !== (x.by || 0)) x.el.style.transform = (x.by = by) ? `translateY(${by}px)` : ''; });
    requestAnimationFrame(frame);
  }
  function end(ok) {
    if (!d) return; clearTimeout(d.timer); const { li, on, ids, rest, before, next, moved, leg, all } = d; d = null; if (!on) return;
    document.body.classList.remove('dragging'); li.classList.remove('lifted'); delete li.dataset.count; rest.forEach(x => { x.hidden = false; }); li.style.transform = li.style.marginTop = ''; if (leg) leg.hidden = false; all.forEach(x => { x.el.style.transform = ''; }); if (moved) quiet = performance.now() + 150;
    ok && moved && (rest.length || before !== next) ? drop(ids, before) : drop();
  }
  list.addEventListener('pointerdown', e => {
    const li = e.target.closest('[data-row]'), grip = e.target.closest('.grip'); if (d || e.button || !e.isPrimary || !li || !e.target.closest('.stop')) return;
    d = { li, id: li.dataset.row, pointer: e.pointerId, mouse: e.pointerType === 'mouse', x: e.clientX, y0: e.clientY, y: e.clientY };
    if (grip) lift(); else if (!d.mouse) d.timer = setTimeout(lift, 350);
  });
  addEventListener('pointermove', e => {
    if (e.pointerId !== d?.pointer) return; d.y = e.clientY; if (Math.hypot(e.clientX - d.x, e.clientY - d.y0) < 7) return;
    if (d.on) d.moved = true; else if (d.mouse) { lift(); if (d) d.moved = true; } else end(false);
  });
  addEventListener('pointerup', e => { if (e.pointerId === d?.pointer) end(true); }); addEventListener('pointercancel', e => { if (e.pointerId === d?.pointer) end(false); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && d?.on) { e.preventDefault(); end(false); } });
  list.addEventListener('touchmove', e => { if (d?.on) e.preventDefault(); }, { passive: false }); // once lifted, the finger moves the row and not the page
  list.addEventListener('contextmenu', e => { if (d && !d.mouse) e.preventDefault(); });
  addEventListener('click', e => { if (performance.now() < quiet) { quiet = 0; e.preventDefault(); e.stopPropagation(); } }, true); // letting go isn't a tap
  addEventListener('pointerdown', () => { quiet = 0; }, true); // but the next press is
  return { get on() { return !!d?.on; } };
}

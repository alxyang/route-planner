// The Share dialog, and keeping shared links up to date. Used by app.js, which passes in what it needs.
function Sharing({ $, esc, api, hhmm, longDay, count, now, safe, hoursFor }) {
  let links = [], all = false, notes = false, sent = '', timer, msg = '', busy = false;
  const base = location.origin + '/s/', urlOf = l => base + l.token + (Look.id === 'minimal' ? '' : '?look=' + Look.id), nameOf = D => D.date ? longDay(D.date) : D.name;
  const isDay = (l, n, d = n.day) => !!l.day && (l.day.date ? n.days.findIndex(D => D.date === l.day.date) === d : l.day.i === d);
  const scope = n => all || n.days.length < 2 ? null : n.days[n.day].date ? { date: n.days[n.day].date } : { i: n.day };
  const current = n => links.find(l => scope(n) ? isDay(l, n) : !l.day);
  // What visitors see of the plan's timing. Google's hours and positions stay out of it.
  const times = n => n.plans.map(p => p.rows.map(r => ({ id: r.stop.id, begin: r.begin, leave: r.leave, go: r.leg?.mode || null, min: r.leg?.min ?? null, wait: r.stop.done ? 0 : r.begin - r.arrive })));

  async function send() { // after a save, or when times change without one (Google's hours or road times came in)
    clearTimeout(timer); const n = now(); if (!links.length || !n) return; if (n.busy) return void (timer = setTimeout(send, 1000)); const days = times(n), key = keyOf(n, days); if (key === sent) return;
    sent = key; try { await api('shares/times?trip=' + n.trip, 'PUT', { rev: n.rev, days, unsure: n.unsure }); }
    catch (e) { if (sent !== key) return; sent = ''; if (now()?.rev !== n.rev) soon(); else if (!e.status || e.status >= 500) { clearTimeout(timer); timer = setTimeout(send, 20000); } } // 409: another device has saved since, and sends its own
  }
  const keyOf = (n, days) => n.trip + JSON.stringify([n.rev, days, n.unsure]); // each saved version is sent once, even when its times are the same: the server only uses times that are for the plan it has
  const soon = () => { if (!links.length) return; clearTimeout(timer); timer = setTimeout(send, 800); };

  function draw() {
    const n = now(); if (!n) return; const l = current(n), D = n.days[n.day], many = n.days.length > 1, whole = !scope(n), rest = links.filter(x => x !== l), on = l ? l.notes : notes, had = document.activeElement?.id;
    const label = x => { const d = x.day && n.days.findIndex((_, i) => isDay(x, n, i)); return !x.day ? 'Whole trip' : d >= 0 ? nameOf(n.days[d]) : x.day.date ? longDay(x.day.date) + ', no longer in this trip' : `Day ${x.day.i + 1}, no longer in this trip`; };
    $('share').innerHTML = `<h2 id="sh-h">Share</h2>
      ${many ? `<div class="acts pick" role="group" aria-label="What to share"><button id="sh-day" aria-pressed="${!whole}">${esc(nameOf(D))}</button><button id="sh-all" aria-pressed="${whole}">Whole trip</button></div>` : ''}
      <label class="check"><input type="checkbox" id="sh-notes"${on ? ' checked' : ''}${busy ? ' disabled' : ''}> Show my notes</label>
      ${l ? `<label for="sh-url">Private link<input id="sh-url" readonly value="${esc(urlOf(l))}"></label><p class="note">Anyone with this link can look, without a password, but not change anything. It follows your changes.</p>
        <div class="acts"><button id="sh-copy" class="main">Copy link</button>${navigator.share ? '<button id="sh-send">Send…</button>' : ''}<a class="go" href="${esc(urlOf(l))}" target="_blank" rel="noopener">Open</a><button class="warn" data-off="${esc(l.token)}"${busy ? ' disabled' : ''}>Turn off</button></div>`
    : `<p class="note">A link lets anyone who has it see the shops, times and map, without a password. They can’t change anything, and you can turn it off.</p><div class="acts"><button id="sh-make" class="main"${busy ? ' disabled' : ''}>${busy ? 'Making the link…' : 'Make a link'}</button></div>`}
      <div class="acts text"><button id="sh-text">Copy as text</button></div>
      <p class="sub" id="sh-msg" role="status">${esc(msg)}</p><textarea id="sh-out" rows="6" readonly aria-label="The plan as text" hidden></textarea>
      ${rest.length ? `<h3>Other links that are on</h3><ul>${rest.map(x => `<li><span>${esc(label(x))}</span><button class="warn" data-off="${esc(x.token)}" aria-label="Turn off ${esc(label(x))}"${busy ? ' disabled' : ''}>Turn off</button></li>`).join('')}</ul>` : ''}
      <div class="acts end"><button class="main" data-close>Done</button></div>`;
    if (had) $(had)?.focus({ preventScroll: true });
  }
  const tell = t => { msg = t; if ($('sh-msg')) $('sh-msg').textContent = t; };
  const why = e => e.status === 401 ? 'Sign in again first.' : e.status === 404 ? 'That link is already off.' : e.status ? 'That didn’t work. Try again in a moment.' : 'No connection. Try again when you’re back online.';
  async function ask(method, body) {
    if (busy) return; busy = true; msg = ''; draw();
    try { const n = now(), r = await api('shares?trip=' + n.trip, method, body); if (now().trip === n.trip) links = r.shares; return true; }
    catch (e) { msg = why(e); if (e.status === 404) links = links.filter(l => l.token !== body.token); } finally { busy = false; draw(); }
  }
  async function make() {
    if (busy) return; const trip = now().trip, day = scope(now()); busy = true; msg = ''; draw();
    try {
      if (!await safe(day ? now().day : null)) { msg = 'Your last changes aren’t saved to the server yet. Try again when you have a connection.'; return; }
      const n = now(); if (n.trip !== trip) return; const days = times(n), r = await api('shares?trip=' + trip, 'POST', { rev: n.rev, days, unsure: n.unsure, day, notes }); links = r.shares; sent = keyOf(n, days);
    } catch (e) { msg = why(e); } finally { busy = false; draw(); }
  }
  const copy = async (t, ok) => { try { await navigator.clipboard.writeText(t); tell(ok); return true; } catch (e) { return false; } };
  function text(n) { // plain words, for a chat
    const l = current(n), on = l ? l.notes : notes, use = scope(n) ? [n.day] : n.days.map((_, d) => d).filter(d => n.plans[d].rows.length);
    return [n.name, ...use.map(d => `${n.days.length > 1 || n.days[d].date ? nameOf(n.days[d]) + '\n' : ''}${n.plans[d].rows.map(r => `${r.stop.done ? 'Done ' : hhmm(r.begin)} ${r.stop.name}${on && r.stop.note ? ` (${r.stop.note})` : ''}`).join('\n') || 'No shops yet'}`)].join('\n\n');
  }
  async function copyText() {
    await hoursFor(scope(now()) ? now().day : null); const n = now(), t = text(n); if (await copy(t, `Copied ${count(t.split('\n').length, 'lines')}. Paste it into a chat.`)) return; const o = $('sh-out'); o.hidden = false; o.value = t; o.select(); tell('Copying was blocked. Copy the text below.');
  }
  $('share').addEventListener('change', async e => { if (e.target.id !== 'sh-notes') return; const on = e.target.checked, l = current(now()); if (l) await ask('PUT', { token: l.token, notes: on }); else notes = on; });
  $('share').addEventListener('click', async e => {
    const b = e.target.closest('button,input'), id = b?.id, n = now(), l = n && current(n); if (!b) return;
    if (id === 'sh-day' || id === 'sh-all') { all = id === 'sh-all'; msg = ''; notes = false; return draw(); }
    if (id === 'sh-make') return make(); if (id === 'sh-text') return copyText();
    if (id === 'sh-url') return b.select(); if (id === 'sh-copy') { if (!await copy(urlOf(l), 'Link copied.')) { $('sh-url').select(); tell('Copying was blocked. The link is selected, so you can copy it.'); } return; }
    if (id === 'sh-send') return void navigator.share({ title: n.name, url: urlOf(l) }).catch(() => { });
    if (b.dataset.off && confirm('Turn off this link? It stops working for everyone who has it, and a new one will be different.') && await ask('DELETE', { token: b.dataset.off })) tell('The link is off.');
  });
  return { soon, send, open: () => { if (!now()) return; msg = ''; notes = false; draw(); $('share').showModal(); }, links: l => { links = l || []; sent = ''; if ($('share').open) draw(); soon(); } };
}

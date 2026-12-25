// Who is in a trip and what it includes: the share & settings sheet, the tab
// picker, and the screen you land on when you open an invite link.
//
// The owner (whoever made the trip) can make invite links, remove people, hand the
// trip over, choose the tabs and delete it. Members can see who's in and leave.
// The server enforces all of that; this only decides what to show.

const Share = (() => {
  // The tab names the server stores, and the view each one opens.
  const TABS = [['where', 'Where'], ['when', 'When'], ['plan', 'Itinerary'], ['map', 'Map']];

  // What each tab is for, shown when choosing a new trip's tabs.
  const TAB_INFO = {
    where: { icon: 'globe',    color: '#1a86ff', blurb: 'For groups: everyone votes on the places they\'d go, and the overlap wins.' },
    when:  { icon: 'calendar', color: '#ff8a1f', blurb: 'For groups: everyone marks the days they\'re free, and the shared days show.' },
    plan:  { icon: 'list',     color: '#8b5cf6', blurb: 'Lay out each day, hour by hour.' },
    map:   { icon: 'pin',      color: '#16b364', blurb: 'See every stop and stay on a map.' },
  };

  let info = null; // { id, name, tabs, role, members } for the open trip

  const overlayEl = document.getElementById('share-modal-overlay');
  const contentEl = document.getElementById('share-content');
  const titleEl   = document.getElementById('share-title');

  function h(tag, props = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v);
    }
    el.append(...kids.flat().filter(k => k != null));
    return el;
  }

  // Ask the server; returns { ok, data }. A 401 hands off to sign-in.
  async function call(method, path, body) {
    const res = await fetch(`${API_BASE}${path}`, {
      method, headers: apiHeaders(false), body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) Auth.lost();
    return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
  }

  async function load() {
    try {
      const { ok, data } = await call('GET', `/api/trips/${encodeURIComponent(tripId)}`);
      info = ok ? data : null;
    } catch { /* offline: keep whatever we had */ }
    return info;
  }

  // Pills for choosing tabs. `selected` is a list of names; onChange gets the new list.
  function tabPicks(selected, onChange) {
    const wrap = h('div', { class: 'tab-picks' });
    const draw = current => {
      wrap.replaceChildren(...TABS.map(([key, label]) => {
        const on = current.includes(key);
        const btn = h('button', { type: 'button', class: 'tab-pick' + (on ? ' on' : ''), 'aria-pressed': String(on) }, label);
        btn.addEventListener('click', () => {
          const next = on ? current.filter(k => k !== key) : TABS.map(t => t[0]).filter(k => k === key || current.includes(k));
          if (!next.length) { toast('A trip needs at least one tab.'); return; }
          draw(next);
          onChange(next);
        });
        return btn;
      }));
    };
    draw(selected);
    return wrap;
  }

  // The sheet that pops up when making a trip: its name, and a big tile per tab.
  // `create({ name, tabs })` does the actual work and returns { error } or { ok: true };
  // an error is shown in the sheet and it stays open. Backing out leaves it untouched.
  function newTrip(create) {
    const overlay  = document.getElementById('tabs-modal-overlay');
    const tiles    = document.getElementById('tabs-tiles');
    const nameEl   = document.getElementById('tabs-name');
    const errEl    = document.getElementById('tabs-error');
    const createEl = document.getElementById('tabs-create');
    const backEl   = document.getElementById('tabs-back');
    const whoEl    = document.getElementById('tabs-who');
    const hintEl   = document.getElementById('tabs-hint');
    const ALL = TABS.map(t => t[0]);
    const SOLO = ['plan', 'map']; // Where and When are for a group to decide together
    let chosen = ALL;

    // "Just me" and "A group" are shortcuts for which tabs are on; they follow the tiles.
    const syncWho = () => {
      const solo = !chosen.includes('where') && !chosen.includes('when');
      whoEl.querySelectorAll('.who-tile').forEach(t => t.classList.toggle('on', (t.dataset.who === 'solo') === solo));
      hintEl.textContent = solo
        ? 'Where and When help a group agree on a place and dates, so they\'re off. Turn them on any time.'
        : 'Where and When are for deciding together. Planning alone? Choose "Just me".';
    };
    whoEl.querySelectorAll('.who-tile').forEach(btn => { btn.onclick = () => {
      chosen = btn.dataset.who === 'solo' ? SOLO : ALL;
      draw(); hydrateIcons(tiles); syncWho();
    }; });

    nameEl.value = '';
    errEl.classList.add('hidden');
    const draw = () => tiles.replaceChildren(...TABS.map(([key, label]) => {
      const meta = TAB_INFO[key];
      const tile = h('button', { type: 'button', class: 'tab-tile' + (chosen.includes(key) ? ' on' : ''), 'aria-pressed': String(chosen.includes(key)), style: `--tile:${meta.color}` },
        h('span', { class: 'tab-tile-icon', 'data-icon': meta.icon, 'data-size': '22' }),
        h('strong', {}, label),
        h('small', {}, meta.blurb),
        h('span', { class: 'tab-tile-check', 'data-icon': 'check', 'data-size': '14' }));
      tile.addEventListener('click', () => {
        const on = chosen.includes(key);
        if (on && chosen.length === 1) { toast('A trip needs at least one tab.'); return; }
        chosen = TABS.map(t => t[0]).filter(k => (k === key ? !on : chosen.includes(k)));
        tile.classList.toggle('on', !on);
        tile.setAttribute('aria-pressed', String(!on));
        syncWho();
        Motion.pop(tile);
      });
      return tile;
    }));
    draw();
    syncWho();
    hydrateIcons(tiles);
    hydrateIcons(whoEl);
    overlay.classList.remove('hidden');
    Motion.enter('#tabs-tiles .tab-tile');
    setTimeout(() => nameEl.focus(), 60);

    const close = () => {
      overlay.classList.add('hidden');
      createEl.onclick = backEl.onclick = overlay.onclick = nameEl.onkeydown = null;
      document.removeEventListener('keydown', onKey);
    };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);

    const submit = async () => {
      const name = nameEl.value.trim();
      if (!name) { errEl.textContent = 'Give the trip a name.'; errEl.classList.remove('hidden'); nameEl.focus(); return; }
      errEl.classList.add('hidden');
      createEl.disabled = true;
      let result;
      try { result = await create({ name, tabs: chosen }); }
      catch { result = { error: 'Could not reach the server. Try again.' }; }
      createEl.disabled = false;
      if (result?.error) { errEl.textContent = result.error; errEl.classList.remove('hidden'); return; }
      close();
    };
    createEl.onclick  = submit;
    nameEl.onkeydown  = e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
    backEl.onclick    = close;
    overlay.onclick   = e => { if (e.target === overlay) close(); };
  }

  // A button that asks "sure?" on the first press and acts on the second.
  function sureButton(label, sure, className, act) {
    const btn = h('button', { type: 'button', class: className }, label);
    let timer;
    btn.addEventListener('click', () => {
      if (btn.dataset.armed) { clearTimeout(timer); act(); return; }
      btn.dataset.armed = '1';
      btn.textContent = sure;
      timer = setTimeout(() => { delete btn.dataset.armed; btn.textContent = label; }, 3500);
    });
    return btn;
  }

  const inviteUrl = token => `${location.origin}${location.pathname}?join=${token}`;

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('Invite link copied.'); }
    catch { window.prompt('Copy this invite link:', text); }
  }

  function daysLeft(iso) {
    const d = Math.max(1, Math.ceil((new Date(iso) - Date.now()) / 86400000));
    return d === 1 ? 'Expires today' : `Expires in ${d} days`;
  }

  // ── The sheet ──

  async function draw() {
    const owner = info.role === 'owner';
    titleEl.textContent = owner ? 'Share & settings' : 'People';

    const people = h('section', { class: 'share-section' },
      h('h4', {}, 'People'),
      h('div', { class: 'share-people' }, info.members.map(m => {
        const row = h('div', { class: 'share-person' },
          h('span', { class: 'share-avatar' }, (m.name || '?').charAt(0).toUpperCase()),
          h('span', { class: 'share-person-name' }, m.name, m.you ? h('em', {}, ' (you)') : null,
            m.email && !m.you ? h('small', {}, m.email) : null),
          h('span', { class: 'share-role' + (m.role === 'owner' ? ' owner' : '') }, m.role === 'owner' ? 'Owner' : 'Member'));
        if (owner && !m.you) {
          row.append(
            sureButton('Make owner', 'Hand over?', 'btn-quiet', async () => {
              const { ok, data } = await call('POST', `/api/trips/${tripId}/owner`, { userId: m.userId });
              if (!ok) return toast(data.error || 'Could not hand over the trip.');
              await load(); Share.onChange?.(info); draw();
              toast(`${m.name} owns this trip now.`);
            }),
            sureButton('Remove', 'Remove?', 'btn-quiet danger', async () => {
              const { ok, data } = await call('DELETE', `/api/trips/${tripId}/members/${m.userId}`);
              if (!ok) return toast(data.error || 'Could not remove them.');
              await load(); draw();
              toast(`${m.name} was removed.`);
            }));
        }
        return row;
      })));

    const parts = [people];

    if (owner) {
      parts.push(h('section', { class: 'share-section' },
        h('h4', {}, 'Invite people'),
        h('p', { class: 'share-hint' }, 'Add them under People (the two-people button at the top). They get an email with a link to make an account and join.')));

      parts.push(h('section', { class: 'share-section' },
        h('h4', {}, 'Tabs'),
        h('p', { class: 'share-hint' }, 'Show only what this group needs.'),
        tabPicks(info.tabs, async tabs => {
          const { ok, data } = await call('PATCH', `/api/trips/${tripId}`, { tabs });
          if (!ok) { toast(data.error || 'Could not change the tabs.'); await load(); draw(); return; }
          info.tabs = tabs;
          Share.onChange?.(info);
        })));

      parts.push(h('section', { class: 'share-section' },
        sureButton('Delete trip', 'Delete it for everyone?', 'btn-quiet danger', async () => {
          const { ok, data } = await call('DELETE', `/api/trips/${tripId}`);
          if (!ok) return toast(data.error || 'Could not delete the trip.');
          location.href = location.pathname;
        })));
    } else {
      parts.push(h('section', { class: 'share-section' },
        sureButton('Leave trip', 'Leave this trip?', 'btn-quiet danger', async () => {
          const me = info.members.find(m => m.you);
          const { ok, data } = await call('DELETE', `/api/trips/${tripId}/members/${me.userId}`);
          if (!ok) return toast(data.error || 'Could not leave the trip.');
          location.href = location.pathname;
        })));
    }
    contentEl.replaceChildren(...parts);
  }

  // ── For the People screen (owner only) ──

  // Open invites for this trip: who each is for, where it was emailed, and its link.
  async function openInvites() {
    const { ok, data } = await call('GET', `/api/trips/${tripId}/invites`);
    return ok ? data.invites : [];
  }

  // Invite a person from the plan. With an email it's sent there; either way you get a link back.
  async function invitePerson(person, email) {
    const { ok, data } = await call('POST', `/api/trips/${tripId}/invites`, {
      personId: person.id, personName: person.name, email: email || undefined,
    });
    return ok ? { ok: true, ...data } : { ok: false, error: data.error || 'Could not make the invite.' };
  }

  async function open() {
    await load();
    if (!info) return toast('Could not load the trip.');
    await draw();
    overlayEl.classList.remove('hidden');
  }

  function close() { overlayEl.classList.add('hidden'); }
  document.getElementById('share-done').addEventListener('click', close);
  overlayEl.addEventListener('click', e => { if (e.target === overlayEl) close(); });

  // ── Opening an invite link ──
  // Resolves with the trip to open, or null if the person chose not to join.
  async function join(token) {
    const view  = document.getElementById('join-view');
    const title = document.getElementById('join-title');
    const body  = document.getElementById('join-body');
    const go    = document.getElementById('join-accept');
    const skip  = document.getElementById('join-skip');
    view.classList.remove('hidden');

    const as     = document.getElementById('join-as');
    const swap   = document.getElementById('join-switch');
    const me     = Auth.user;
    const { ok, data } = await call('GET', `/api/invites/${encodeURIComponent(token)}`);
    as.textContent = '';
    swap.classList.add('hidden');
    if (!ok) {
      title.textContent = 'That link has run out';
      body.textContent = data.error || 'This invite link isn\'t valid any more. Ask for a new one.';
      go.classList.add('hidden');
      skip.textContent = 'See my trips';
    } else {
      // Say who you'd be joining as, so it's clear this needs your own account. An invite is
      // for one email address; if you're signed in as someone else, offer to switch.
      const wrongAccount = data.email && me?.email && data.email.toLowerCase() !== me.email.toLowerCase();
      title.textContent = data.inviterName ? `${data.inviterName} invited you` : 'You\'re invited';
      body.textContent = data.tripName;
      as.textContent = wrongAccount
        ? `This invite was sent to ${data.email}, but you're signed in as ${me.name} (${me.email}).`
        : `You'll join as ${me?.name || 'yourself'} (${me?.email}).`;
      go.classList.remove('hidden');
      go.textContent = wrongAccount ? `Join as ${me.name} anyway` : 'Join trip';
      go.classList.toggle('btn-primary', !wrongAccount);
      go.classList.toggle('btn-ghost', wrongAccount);
      swap.textContent = wrongAccount ? `Use ${data.email}` : 'Not you? Use a different account';
      swap.classList.remove('hidden');
      swap.classList.toggle('btn-primary', wrongAccount);
      swap.classList.toggle('btn-ghost', !wrongAccount);
      swap.onclick = () => Auth.switchAccount();
      skip.textContent = 'Not now';
    }
    if (typeof Motion !== 'undefined') Motion.enter('#join-card > *');

    return new Promise(resolve => {
      skip.onclick = () => { view.classList.add('hidden'); resolve(null); };
      go.onclick = async () => {
        go.disabled = true;
        const r = await call('POST', `/api/invites/${encodeURIComponent(token)}/accept`);
        go.disabled = false;
        if (!r.ok) { toast(r.data.error || 'Could not join. Try the link again.'); return; }
        view.classList.add('hidden');
        if (r.data.personId == null) toast('You\'re already part of this trip.');
        resolve({ tripId: r.data.tripId, personId: r.data.personId });
      };
    });
  }

  return {
    TABS, load, open, join, tabPicks, newTrip, openInvites, invitePerson, inviteUrl, copyInvite: token => copy(inviteUrl(token)), daysLeft, onChange: null,
    get info() { return info; },
  };
})();

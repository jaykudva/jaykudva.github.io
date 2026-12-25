// ── where2meet + when2meet ───────────────────────────────────────────────────
// Before there is a plan: everyone marks places on a globe, then the days they
// could go and how much time off they have. Answers are stored one row per
// person (/api/meet) so simultaneous answers don't overwrite each other.
//
// Loaded before app.js; app globals (state, save, API_BASE…) are only touched
// inside functions, after boot.

const Meet = (() => {
  const CDN = 'https://cdn.jsdelivr.net/npm/';
  const LIBS = [
    'd3-array@3.2.4/dist/d3-array.min.js', // must precede d3-geo
    'd3-geo@3.1.1/dist/d3-geo.min.js',
    'topojson-client@3.1.0/dist/topojson-client.min.js',
  ];
  const USA = 'United States of America';
  const MONTHS_AHEAD = 12;
  // How someone feels about a place. Unmarked places mean "no opinion yet".
  const FEELINGS = [
    { id: 'love', label: 'Love to',    color: '--cat-activity' },
    { id: 'open', label: 'Fine by me', color: '--accent' },
    { id: 'no',   label: 'Rather not', color: '--danger' },
  ];

  let prefs = {};          // personId → { places: {key: feeling}, dates: [], daysOff: null }
  let brush = 'love';      // the feeling a globe click applies
  let active = null;       // 'where' | 'when' | null
  let scope = 'mine';      // 'mine' | 'all'
  let dirtyId = null;      // person whose edits haven't reached the server yet
  let saveTimer = null;
  let pollTimer = null;

  // ── Data ───────────────────────────────────────────────────────────────────

  const meKey = () => `trip-me-${tripId}`;
  const me = () => (state.people || []).find(p => p.id === localStorage.getItem(meKey())) || null;
  // With nobody selected there is no "mine" — you're looking at the group.
  const showing = () => me() ? scope : 'all';
  const blank = () => ({ places: {}, dates: [], daysOff: null });
  // Early answers were a plain list of places; read those as "love".
  const asFeelings = places => Array.isArray(places) ? Object.fromEntries(places.map(k => [k, 'love'])) : places || {};
  const mine = () => (me() && (prefs[me().id] ||= blank())) || blank();
  const answered = field => (state.people || []).filter(p => Object.keys(prefs[p.id]?.[field] || {}).length);

  async function load() {
    try {
      const res = await fetch(`${API_BASE}/api/meet`, { headers: apiHeaders() });
      if (!res.ok) return;
      const data = await res.json();
      for (const row of data.prefs) {
        if (row.personId === dirtyId) continue; // ours is newer
        prefs[row.personId] = { places: asFeelings(row.places), dates: row.dates, daysOff: row.daysOff };
      }
      if (active) render();
    } catch { /* offline — keep what we have */ }
  }

  function queueSave() {
    const person = me();
    if (!person) return;
    dirtyId = person.id;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => flush(person.id), 600);
  }

  async function flush(personId) {
    clearTimeout(saveTimer);
    saveTimer = null;
    setSyncStatus('Saving…');
    try {
      const res = await fetch(`${API_BASE}/api/meet/${encodeURIComponent(personId)}`, {
        method: 'PUT', headers: apiHeaders(), body: JSON.stringify(prefs[personId]),
      });
      if (!res.ok) throw new Error(res.status);
      if (!saveTimer) dirtyId = null;
      setSyncStatus('Saved', 'saved');
    } catch {
      setSyncStatus('Save failed', 'error');
      toast('Couldn’t save your answer.', { action: 'Retry', onAction: () => flush(personId) });
    }
  }

  function setActive(tab) {
    active = tab;
    scope = 'mine';
    clearInterval(pollTimer);
    if (!tab) { stopSpin(); return; }
    load();
    pollTimer = setInterval(load, 15_000);
  }

  // ── Shared panel pieces ────────────────────────────────────────────────────

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };

  const faces = people => {
    const wrap = el('span', 'event-people-initials');
    people.forEach(p => {
      const face = el('span', 'person-initial', p.name.charAt(0));
      face.style.background = p.color;
      face.title = p.name;
      wrap.appendChild(face);
    });
    return wrap;
  };

  // "Who are you?" — rebuilt only when the list or the selection changes, so a
  // half-typed name survives background refreshes.
  function renderWho(host) {
    const current = me();
    const signature = JSON.stringify([state.people, current?.id]);
    if (host.dataset.signature === signature) return;
    host.dataset.signature = signature;
    host.innerHTML = '';
    host.appendChild(el('h3', 'meet-sub', current ? 'Answering as' : 'Who are you?'));
    const chips = el('div', 'people-chips');
    (state.people || []).forEach(p => {
      const chip = el('button', `person-chip${current?.id === p.id ? ' selected' : ''}`, p.name);
      chip.style.setProperty('--chip-color', p.color);
      chip.setAttribute('aria-pressed', String(current?.id === p.id));
      // tapping your own name again steps back to the group view
      chip.addEventListener('click', () => pickMe(current?.id === p.id ? null : p.id));
      chips.appendChild(chip);
    });
    const input = el('input', 'field meet-name');
    input.placeholder = 'Add your name';
    input.maxLength = 30;
    input.setAttribute('aria-label', 'Add your name');
    input.addEventListener('keydown', e => {
      const name = input.value.trim();
      if (e.key !== 'Enter' || !name) return;
      let id = slugify(name), n = 1;
      while (state.people.some(p => p.id === id)) id = `${slugify(name)}_${n++}`;
      state.people.push({ id, name, color: nextPersonColor() });
      save();
      pickMe(id);
    });
    chips.appendChild(input);
    host.appendChild(chips);
    if (current) host.appendChild(el('p', 'meet-hint meet-who-hint', 'Tap your name again to see the group.'));
  }

  function pickMe(id) {
    if (saveTimer && dirtyId) flush(dirtyId);
    if (id) localStorage.setItem(meKey(), id); else localStorage.removeItem(meKey());
    scope = id ? 'mine' : 'all';
    brush = 'love'; // each person starts on the positive choice
    render();
    Motion.pop(`#${active}-view .meet-who .person-chip.selected`);
  }

  // Block edits until we know whose they are.
  function needMe() {
    if (me()) return false;
    toast('Pick your name first.');
    document.querySelector(`#${active}-view .meet-name`)?.focus({ preventScroll: false });
    return true;
  }

  function scopeControl(host) {
    const seg = el('div', 'seg meet-scope');
    [['mine', 'Mine'], ['all', 'Everyone']].forEach(([value, label]) => {
      const btn = el('button', showing() === value ? 'active' : '', label);
      btn.dataset.scope = value;
      btn.addEventListener('click', () => {
        if (value === 'mine' && needMe()) return;
        scope = value;
        render();
      });
      seg.appendChild(btn);
    });
    host.appendChild(seg);
  }

  function syncScope(view) {
    const seg = view.querySelector('.meet-scope');
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.scope === showing()));
    moveSegThumb(seg);
  }

  // ── where2meet ─────────────────────────────────────────────────────────────

  let geo = null;       // { coarse, fine, states, labels }
  let geoPromise = null;
  let canvas, ctx, projection, hover = null, zoom = 1, rotation = [95, -32, 0];
  let spinFrame = null, drawQueued = false;

  const placeLabel = key => key.startsWith('US:') ? `${key.slice(3)}, US` : key;

  const script = src => new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = src; tag.onload = resolve; tag.onerror = reject;
    document.head.appendChild(tag);
  });

  function loadGeo() {
    return geoPromise ||= (async () => {
      for (const lib of LIBS) await script(CDN + lib);
      const json = path => fetch(CDN + path).then(r => r.json());
      const [coarse, fine, us] = await Promise.all([
        json('world-atlas@2.0.2/countries-110m.json'),
        json('world-atlas@2.0.2/countries-50m.json'),
        json('us-atlas@3.0.1/states-10m.json'),
      ]);
      const features = (topo, name) => topojson.feature(topo, topo.objects[name]).features;
      geo = {
        coarse: features(coarse, 'countries'), // drawn while moving
        fine:   features(fine, 'countries'),   // drawn at rest, and used for clicks
        states: features(us, 'states'),
        labels: new Map(),                     // search label → place key
      };
      geo.fine.forEach(f => geo.labels.set(f.properties.name, f.properties.name));
      geo.states.forEach(f => geo.labels.set(`${f.properties.name}, US`, `US:${f.properties.name}`));
    })().catch(err => { geoPromise = null; throw err; });
  }

  function featureFor(key) {
    return key.startsWith('US:')
      ? geo.states.find(f => f.properties.name === key.slice(3))
      : geo.fine.find(f => f.properties.name === key);
  }

  function buildWhere(view) {
    view.innerHTML = `
      <div class="meet">
        <div class="meet-stage globe-stage">
          <canvas class="globe" aria-label="Globe. Drag to turn it, click a country to pick it. The search box does the same."></canvas>
          <div class="globe-hover hidden"></div>
          <div class="globe-zoom">
            <button class="btn-icon" data-zoom="1.4" aria-label="Zoom in">+</button>
            <button class="btn-icon" data-zoom="0.714" aria-label="Zoom out">−</button>
          </div>
          <div class="globe-loading">Loading the globe…</div>
        </div>
        <aside class="meet-panel">
          <h2>Where should we go?</h2>
          <p class="meet-lede">Everyone marks the places they would travel to. The places the group agrees on rise to the top.</p>
          <ol class="meet-steps">
            <li>Choose your name below.</li>
            <li>Click places on the globe: love to, fine by me, or rather not.</li>
            <li>Switch to Everyone to see the overlap, then pick a winner.</li>
          </ol>
          <div class="meet-who"></div>
          <div>
            <h3 class="meet-sub">Clicking a place marks it as</h3>
            <div class="seg meet-brush"></div>
          </div>
          <input class="field meet-search" list="place-list" placeholder="Search a country or US state" aria-label="Search a country or US state" />
          <datalist id="place-list"></datalist>
          <div class="meet-mine"></div>
          <div class="meet-results"></div>
          <button class="btn-primary meet-next">${tabAllowed('when') ? 'Next: when' : 'Start planning'}</button>
        </aside>
      </div>`;
    scopeControl(view.querySelector('.globe-stage'));
    const brushes = view.querySelector('.meet-brush');
    FEELINGS.forEach(f => {
      const btn = el('button', brush === f.id ? 'active' : '', f.label);
      btn.dataset.brush = f.id;
      btn.prepend(dot(f));
      btn.addEventListener('click', () => { brush = f.id; scope = 'mine'; render(); });
      brushes.appendChild(btn);
    });
    view.querySelector('.meet-next').addEventListener('click', () => setTab(tabAllowed('when') ? 'when' : 'calendar'));

    const search = view.querySelector('.meet-search');
    search.addEventListener('change', () => {
      const text = search.value.trim().toLowerCase();
      const hit = [...(geo?.labels || [])].find(([label]) => label.toLowerCase() === text);
      if (!hit || needMe()) return;
      search.value = '';
      scope = 'mine';
      mark(hit[1], brush);
      flyTo(hit[1]);
    });

    canvas = view.querySelector('.globe');
    ctx = canvas.getContext('2d');
    bindGlobe(view);
    new ResizeObserver(queueDraw).observe(canvas);

    loadGeo().then(() => {
      view.querySelector('.globe-loading').remove();
      const list = view.querySelector('#place-list');
      [...geo.labels.keys()].sort().forEach(label => list.appendChild(new Option(label)));
      projection = d3.geoOrthographic().clipAngle(90).precision(0.4);
      render();
    }).catch(() => {
      view.querySelector('.globe-loading').textContent = 'Couldn’t load the globe. Check your connection and reopen this tab.';
      view.dataset.built = '';
    });
  }

  const dot = feeling => {
    const node = el('span', 'who-dot');
    node.style.background = `var(${feeling.color})`;
    return node;
  };

  // Set how I feel about a place; null clears it.
  function mark(key, feeling) {
    if (needMe()) return;
    const places = mine().places;
    if (feeling) places[key] = feeling; else delete places[key];
    queueSave();
    render();
    if (feeling) Motion.pop(`.meet-mine [data-key="${CSS.escape(key)}"]`);
  }

  // place → { love: [people], open: [people], no: [people] }
  function votes() {
    const map = new Map();
    answered('places').forEach(person => Object.entries(prefs[person.id].places).forEach(([key, feeling]) => {
      if (!map.has(key)) map.set(key, { love: [], open: [], no: [] });
      map.get(key)[feeling]?.push(person);
    }));
    return map;
  }

  function renderWherePanel(view) {
    renderWho(view.querySelector('.meet-who'));
    const brushes = view.querySelector('.meet-brush');
    brushes.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.brush === brush));
    moveSegThumb(brushes);

    const mineHost = view.querySelector('.meet-mine');
    mineHost.innerHTML = '';
    const places = mine().places;
    view.querySelector('.meet-steps').classList.toggle('is-done', !!me() && Object.keys(places).length > 0);
    if (me() && !Object.keys(places).length) {
      mineHost.appendChild(el('p', 'meet-hint', 'Click the globe to mark places. Click one again to clear it.'));
    }
    FEELINGS.forEach(feeling => {
      const keys = Object.keys(places).filter(k => places[k] === feeling.id);
      if (!me() || !keys.length) return;
      const heading = el('h3', 'meet-sub', feeling.label);
      heading.prepend(dot(feeling));
      const wrap = el('div', 'people-chips');
      keys.forEach(key => {
        const chip = el('button', 'chip-btn', placeLabel(key));
        chip.dataset.key = key;
        chip.insertAdjacentHTML('beforeend', icon('close', 13));
        chip.setAttribute('aria-label', `Clear ${placeLabel(key)}`);
        chip.addEventListener('click', () => mark(key, null));
        wrap.appendChild(chip);
      });
      mineHost.append(heading, wrap);
    });

    const results = view.querySelector('.meet-results');
    results.innerHTML = '';
    const tally = [...votes()];
    // Anyone's "rather not" takes a place out of the running.
    const ranked = tally.filter(([, v]) => !v.no.length)
      .sort(([a, x], [b, y]) => y.love.length - x.love.length || y.open.length - x.open.length || a.localeCompare(b))
      .slice(0, 8);
    if (ranked.length) results.appendChild(el('h3', 'meet-sub', 'Front runners'));
    ranked.forEach(([key, v]) => {
      const winner = state.destination?.label === placeLabel(key);
      const row = el('div', `meet-row${winner ? ' is-winner' : ''}`);
      const name = el('button', 'meet-row-main', placeLabel(key));
      name.title = 'Show on the globe';
      name.addEventListener('click', () => flyTo(key));
      name.appendChild(el('span', 'meet-hint', countLabel(v)));
      const pick = el('button', 'chip-btn', winner ? 'Winner' : 'Pick winner');
      if (winner) pick.insertAdjacentHTML('afterbegin', icon('check', 13));
      pick.title = 'Make this the trip destination';
      pick.addEventListener('click', () => pickWinner(key));
      row.append(name, faces([...v.love, ...v.open]), pick);
      results.appendChild(row);
    });
    const out = tally.filter(([, v]) => v.no.length);
    if (!out.length) return;
    results.appendChild(el('h3', 'meet-sub', 'Ruled out'));
    out.forEach(([key, v]) => {
      const row = el('div', 'meet-row meet-row-out');
      const name = el('button', 'meet-row-main', placeLabel(key));
      name.addEventListener('click', () => flyTo(key));
      row.append(name, el('span', 'meet-hint', 'rather not:'), faces(v.no));
      results.appendChild(row);
    });
  }

  const countLabel = v =>
    [v.love.length && `${v.love.length} love`, v.open.length && `${v.open.length} fine`, v.no.length && `${v.no.length} rather not`]
      .filter(Boolean).join(', ');

  // Opens the destination sheet filled in (including the place's timezone) so it can be confirmed.
  // Coordinates come from the globe itself — no paid lookup.
  function pickWinner(key) {
    openDestinationModal();
    document.getElementById('dest-label').value = placeLabel(key);
    document.getElementById('dest-address').value = placeLabel(key);
    // The timezone of the place that won, not of whoever is picking.
    const tz = PLACE_TIMEZONES[key];
    if (tz) {
      if (![...destTzEl.options].some(o => o.value === tz)) destTzEl.add(new Option(tz, tz));
      destTzEl.value = tz;
    }
    const feature = geo && featureFor(key);
    if (!feature) return;
    // Centre the map on the place straight away (no lookup to press): the middle of the
    // country or state, zoomed out far enough to show most of it.
    const [lng, lat] = d3.geoCentroid(feature);
    const [[west, south], [east, north]] = d3.geoBounds(feature);
    const span = Math.max(east >= west ? east - west : 360 - (west - east), (north - south) * 1.6, 1);
    const zoom = Math.max(2, Math.min(8, Math.round(Math.log2(1400 / (span * 1.3)))));
    pendingDestLocation = { lat, lng, address: placeLabel(key), zoom };
    destLocStatus.className = 'location-status ok';
    destLocStatus.textContent = `The map will start centered on ${placeLabel(key)}. Change the address any time and press the pin to re-center it.`;
  }

  // ── Globe drawing and gestures ─────────────────────────────────────────────

  function queueDraw(moving = false) {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => { drawQueued = false; draw(moving === true); });
  }

  function draw(moving) {
    if (!geo || !projection || !canvas.clientWidth) return;
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    projection.translate([w / 2, h / 2]).scale(Math.min(w, h) * 0.44 * zoom).rotate(rotation);
    const path = d3.geoPath(projection, ctx);
    const css = getComputedStyle(document.body);
    const token = name => css.getPropertyValue(name).trim();
    const dark = document.body.classList.contains('dark');

    const fill = (shape, color, alpha = 1) => {
      ctx.beginPath(); path(shape);
      ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1;
    };
    const stroke = (shape, color, width) => {
      ctx.beginPath(); path(shape);
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
    };

    fill({ type: 'Sphere' }, dark ? '#14233a' : '#dcefff');
    stroke(d3.geoGraticule10(), dark ? '#ffffff12' : '#ffffffb0', 1);

    const tally = votes();
    const voters = answered('places').length;
    const colorOf = id => token(FEELINGS.find(f => f.id === id).color);
    const places = me() ? mine().places : {};
    // Mine: my three colours. Everyone: any "rather not" wins, then how much love.
    const paint = key => {
      if (showing() === 'mine') return places[key] ? [colorOf(places[key]), 0.92] : null;
      const v = tally.get(key);
      if (!v) return null;
      const share = n => 0.3 + 0.65 * (n / Math.max(voters, 1));
      if (v.no.length) return [colorOf('no'), share(v.no.length)];
      if (v.love.length) return [colorOf('love'), share(v.love.length)];
      return [colorOf('open'), share(v.open.length)];
    };

    const land = dark ? '#33363f' : '#ffffff';
    const border = dark ? '#14233a' : '#b9d3ea';
    (moving ? geo.coarse : geo.fine).forEach(f => {
      fill(f, land);
      const p = paint(f.properties.name);
      if (p) fill(f, p[0], p[1]);
      stroke(f, border, 0.7);
    });
    geo.states.forEach(f => {
      const p = paint(`US:${f.properties.name}`);
      if (p) fill(f, p[0], p[1]);
      if (!moving) stroke(f, border, 0.5);
    });
    const hovered = hover && !moving && featureFor(hover);
    if (hovered) stroke(hovered, token('--text'), 1.6);
    stroke({ type: 'Sphere' }, border, 1.5);
  }

  function placeAt(x, y) {
    const [cx, cy] = projection.translate();
    if (Math.hypot(x - cx, y - cy) > projection.scale()) return null; // off the globe
    const point = projection.invert([x, y]);
    const state_ = geo.states.find(f => d3.geoContains(f, point));
    if (state_) return `US:${state_.properties.name}`;
    const country = geo.fine.find(f => d3.geoContains(f, point));
    return country && country.properties.name !== USA ? country.properties.name : null;
  }

  function stopSpin() { cancelAnimationFrame(spinFrame); spinFrame = null; }

  function flyTo(key) {
    const feature = geo && featureFor(key);
    if (!feature) return;
    stopSpin();
    const [lon, lat] = d3.geoCentroid(feature);
    const from = rotation.slice();
    const turn = ((-lon - from[0]) % 360 + 540) % 360 - 180; // shortest way round
    const start = performance.now();
    const step = now => {
      const t = Math.min(1, (now - start) / 700);
      const k = 1 - Math.pow(1 - t, 4);
      rotation = [from[0] + turn * k, from[1] + (-lat - from[1]) * k, 0];
      draw(t < 1);
      spinFrame = t < 1 ? requestAnimationFrame(step) : null;
    };
    spinFrame = requestAnimationFrame(step);
  }

  function setZoom(next) {
    zoom = Math.max(0.8, Math.min(8, next));
    queueDraw();
  }

  function bindGlobe(view) {
    const label = view.querySelector('.globe-hover');
    const pointers = new Map();
    let moved = 0, pinch = 0, velocity = [0, 0], lastMove = 0;

    view.querySelectorAll('[data-zoom]').forEach(btn =>
      btn.addEventListener('click', () => setZoom(zoom * Number(btn.dataset.zoom))));
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      setZoom(zoom * Math.exp(-e.deltaY * 0.0015));
    }, { passive: false });

    const turn = (dx, dy) => {
      const k = 57.3 / projection.scale(); // degrees per pixel at the equator
      rotation = [rotation[0] + dx * k, Math.max(-85, Math.min(85, rotation[1] - dy * k)), 0];
    };

    canvas.addEventListener('pointerdown', e => {
      if (!projection) return;
      stopSpin();
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (pointers.size === 1) { moved = 0; velocity = [0, 0]; }
      else { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); moved = 99; }
      label.classList.add('hidden');
    });

    canvas.addEventListener('pointermove', e => {
      if (!projection) return;
      const last = pointers.get(e.pointerId);
      if (!last) {
        if (e.pointerType !== 'mouse') return;
        const next = placeAt(e.offsetX, e.offsetY);
        label.classList.toggle('hidden', !next);
        if (next) {
          const v = showing() === 'all' && votes().get(next);
          label.textContent = v ? `${placeLabel(next)}: ${countLabel(v)}` : placeLabel(next);
          label.style.transform = `translate(${e.offsetX + 14}px, ${e.offsetY + 14}px)`;
        }
        if (next !== hover) { hover = next; queueDraw(); }
        return;
      }
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const distance = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch) setZoom(zoom * distance / pinch);
        pinch = distance;
        return;
      }
      const dx = e.clientX - last[0], dy = e.clientY - last[1];
      moved += Math.abs(dx) + Math.abs(dy);
      velocity = [dx, dy];
      lastMove = performance.now();
      turn(dx, dy);
      queueDraw(true);
    });

    const release = e => {
      if (!pointers.delete(e.pointerId) || pointers.size) return;
      if (e.type === 'pointercancel') { queueDraw(); return; }
      if (moved < 6) {
        const key = placeAt(e.offsetX, e.offsetY);
        if (key) { scope = 'mine'; mark(key, mine().places[key] === brush ? null : brush); }
        return;
      }
      // flick: keep turning, decaying — unless the pointer paused before lifting
      if (performance.now() - lastMove > 80) { queueDraw(); return; }
      const glide = () => {
        velocity = [velocity[0] * 0.93, velocity[1] * 0.93];
        turn(...velocity);
        const going = Math.hypot(...velocity) > 0.4;
        draw(going);
        spinFrame = going ? requestAnimationFrame(glide) : null;
      };
      spinFrame = requestAnimationFrame(glide);
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('pointerleave', () => { label.classList.add('hidden'); hover = null; queueDraw(); });
  }

  // ── when2meet ──────────────────────────────────────────────────────────────

  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const shortDate = s => parseLocalDate(s).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

  // The next 12 months, each with its selectable (not yet past) dates.
  function monthList() {
    const now = new Date();
    const today = iso(now);
    return Array.from({ length: MONTHS_AHEAD }, (_, i) => {
      const first = new Date(now.getFullYear(), now.getMonth() + i, 1);
      const length = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
      const all = Array.from({ length }, (_, d) => iso(new Date(first.getFullYear(), first.getMonth(), d + 1)));
      return { first, all, open: all.filter(d => d >= today) };
    });
  }

  // Best stretches for a group. A window may use at most `budget` weekdays
  // (weekends are free; holidays aren't known). Ranked by how many people are
  // free for all of it, then by length. `people` is [{ person, free: Set }].
  function bestWindows(days, people, budget, limit = 3) {
    const found = [];
    for (let s = 0; s < days.length; s++) {
      let free = people, weekdays = 0, best = null;
      for (let e = s; e < Math.min(days.length, s + 30); e++) {
        const dow = parseLocalDate(days[e]).getDay();
        if (dow !== 0 && dow !== 6) weekdays++;
        if (weekdays > budget) break;
        free = free.filter(p => p.free.has(days[e]));
        if (!free.length) break;
        const length = e - s + 1;
        if (length < 2) continue;
        if (!best || free.length > best.who.length || (free.length === best.who.length && length > best.length)) {
          best = { start: days[s], end: days[e], length, weekdays, who: free.map(p => p.person) };
        }
      }
      if (best) found.push(best);
    }
    found.sort((a, b) => b.who.length - a.who.length || b.length - a.length || a.weekdays - b.weekdays || a.start.localeCompare(b.start));
    const picked = [];
    for (const w of found) {
      if (picked.every(p => w.end < p.start || w.start > p.end)) picked.push(w);
      if (picked.length === limit) break;
    }
    return picked;
  }

  // Phones and touch screens get the light version: no bounce, and a tap only repaints the
  // day itself. The side panel (who's free, best windows) catches up once taps pause.
  const lite = () => matchMedia('(max-width: 860px), (pointer: coarse)').matches;
  let catchUp = null;

  function setDates(dates, on) {
    if (needMe()) return;
    viewMonth ??= 0; // stay put once someone starts editing
    const set = new Set(mine().dates);
    dates.forEach(d => on ? set.add(d) : set.delete(d));
    mine().dates = [...set].sort();
    const wasGroup = showing() === 'all'; // the grid shows everyone's dots, not mine, so repaint it fully
    scope = 'mine';
    queueSave();
    const cells = dates.map(d => document.querySelector(`#when-view .day[data-date="${d}"]`)).filter(Boolean);
    if (lite() && !wasGroup) {
      cells.forEach(day => {
        day.classList.toggle('on', on);
        day.setAttribute('aria-pressed', String(on));
      });
      clearTimeout(catchUp);
      catchUp = setTimeout(render, 400);
      return;
    }
    render();
    Motion.pop(cells);
  }

  const toggleDates = dates => setDates(dates, !dates.every(d => mine().dates.includes(d)));

  let viewMonth = null; // index into monthList()

  function buildWhen(view) {
    view.innerHTML = `
      <div class="meet">
        <div class="meet-stage cal-stage">
          <div class="cal-toolbar"></div>
          <section class="month-card">
            <header class="month-head">
              <button class="btn-icon" data-move="-1" aria-label="Previous month"><span data-icon="back"></span></button>
              <h3 class="month-name" aria-live="polite"></h3>
              <button class="btn-icon month-next" data-move="1" aria-label="Next month"><span data-icon="back"></span></button>
            </header>
            <div class="weeks"></div>
            <footer class="month-foot">
              <span class="meet-hint month-hint"></span>
              <button class="chip-btn month-all"></button>
            </footer>
          </section>
          <div class="month-strip" aria-label="Jump to a month"></div>
        </div>
        <aside class="meet-panel">
          <h2>When can you go?</h2>
          <p class="meet-lede">Everyone marks the days they could travel. The days you all share become your best dates.</p>
          <ol class="meet-steps">
            <li>Choose your name below.</li>
            <li>Click or drag across the days you are free.</li>
            <li>Say how many days off you could take to see the best stretches.</li>
          </ol>
          <div class="meet-who"></div>
          <h3 class="meet-sub">Days you can take off</h3>
          <div class="stepper">
            <button class="btn-icon" data-step="-1" aria-label="One day fewer">−</button>
            <label><input type="number" min="0" max="60" inputmode="numeric" placeholder="–" aria-label="Days you can take off" />work days</label>
            <button class="btn-icon" data-step="1" aria-label="One day more">+</button>
          </div>
          <div class="meet-results"></div>
          <button class="btn-primary meet-next">Start planning</button>
        </aside>
      </div>`;
    hydrateIcons(view);
    scopeControl(view.querySelector('.cal-toolbar'));
    view.querySelector('.meet-next').addEventListener('click', () => setTab('calendar'));

    const input = view.querySelector('.stepper input');
    const setDaysOff = value => {
      if (needMe()) return;
      mine().daysOff = value;
      queueSave();
      render();
    };
    input.addEventListener('change', () =>
      setDaysOff(input.value === '' ? null : Math.max(0, Math.min(60, Math.round(Number(input.value))))));
    view.querySelectorAll('[data-step]').forEach(btn => btn.addEventListener('click', () => {
      const current = mine().daysOff;
      setDaysOff(current == null ? 5 : Math.max(0, Math.min(60, current + Number(btn.dataset.step))));
      if (me()) Motion.roll(view.querySelector('.stepper input'), -Number(btn.dataset.step));
    }));

    view.querySelectorAll('[data-move]').forEach(btn => btn.addEventListener('click', () => {
      viewMonth = Math.max(0, Math.min(MONTHS_AHEAD - 1, viewMonth + Number(btn.dataset.move)));
      render();
    }));
    view.querySelector('.month-all').addEventListener('click', () => toggleDates(monthList()[viewMonth ?? 0].open)); // null until someone navigates or answers: the first month

    const strip = view.querySelector('.month-strip');
    monthList().forEach((month, i) => {
      const tile = el('button', 'month-tile', month.first.toLocaleDateString('en-US', { month: 'short' }));
      tile.appendChild(el('small'));
      tile.addEventListener('click', () => { viewMonth = i; render(); });
      strip.appendChild(tile);
    });
    bindPainting(view.querySelector('.weeks'));
  }

  // The grid for one month; rebuilt only when the month changes.
  function drawMonth(view, month) {
    const weeks = view.querySelector('.weeks');
    const before = weeks.dataset.month;
    if (before === month.all[0]) return;
    weeks.dataset.month = month.all[0];
    weeks.innerHTML = '';
    weeks.appendChild(el('span'));
    'SMTWTFS'.split('').forEach((d, i) => weeks.appendChild(el('span', `dow${i % 6 ? '' : ' weekend'}`, d)));
    const today = iso(new Date());
    const cells = Array(month.first.getDay()).fill(null).concat(month.all);
    for (let i = 0; i < cells.length; i += 7) {
      const week = cells.slice(i, i + 7);
      const open = week.filter(d => d && month.open.includes(d));
      const pick = el('button', 'week-pick', '›');
      pick.title = 'Select this week';
      pick.setAttribute('aria-label', 'Select this week');
      pick.disabled = !open.length;
      pick.addEventListener('click', () => toggleDates(open));
      weeks.appendChild(pick);
      for (let c = 0; c < 7; c++) {
        const date = week[c];
        if (!date) { weeks.appendChild(el('span')); continue; }
        const day = el('button', `day${c % 6 ? '' : ' weekend'}${date === today ? ' today' : ''}`);
        day.dataset.date = date;
        day.disabled = !month.open.includes(date);
        day.append(el('span', '', String(Number(date.slice(8)))), el('span', 'day-dots'));
        weeks.appendChild(day);
      }
    }
    const name = view.querySelector('.month-name');
    name.textContent = month.first.toLocaleDateString('en-US', { month: 'long' });
    name.append(' ', el('span', 'month-year', String(month.first.getFullYear())));
    if (before) {
      const direction = month.all[0] > before ? 1 : -1;
      Motion.roll(name, direction);
      Motion.sweep(weeks.querySelectorAll('.day'), direction);
    }
  }

  // Jump to a window's month and make its days hop.
  function showOnCalendar({ start, end }) {
    viewMonth = Math.max(0, monthList().findIndex(m => m.all.includes(start)));
    render();
    document.querySelectorAll('#when-view .day').forEach(day => {
      if (day.dataset.date < start || day.dataset.date > end) return;
      day.classList.remove('shown');
      void day.offsetWidth; // restart the animation if it is already running
      day.classList.add('shown');
      day.addEventListener('animationend', () => day.classList.remove('shown'), { once: true });
    });
    document.querySelector('#when-view .month-card').scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }

  // Mouse/pen: drag across days to paint. Touch and keyboard: click toggles, so
  // the list still scrolls under a finger.
  function bindPainting(grid) {
    let painted = false;
    grid.addEventListener('pointerdown', down => {
      const first = down.target.closest('.day:not(:disabled)');
      if (!first || down.button !== 0 || needMe()) return;
      const touch = down.pointerType === 'touch';
      const on = !mine().dates.includes(first.dataset.date);
      // A touch is a tap until it slides onto another day; then it paints, starting with the first.
      let started = false;
      if (!touch) { down.preventDefault(); painted = true; setDates([first.dataset.date], on); started = true; }
      const move = e => {
        const day = document.elementFromPoint(e.clientX, e.clientY)?.closest('.day:not(:disabled)');
        if (!day) return;
        if (!started) {
          if (day === first) return;
          started = true; painted = true;
          setDates([first.dataset.date], on);
        }
        if (mine().dates.includes(day.dataset.date) !== on) setDates([day.dataset.date], on);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        setTimeout(() => { painted = false; }, 0);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
    grid.addEventListener('click', e => {
      const day = e.target.closest('.day:not(:disabled)');
      if (day && !painted) toggleDates([day.dataset.date]);
    });
  }

  function renderWhen(view) {
    renderWho(view.querySelector('.meet-who'));
    const person = me();
    const own = new Set(mine().dates);
    view.querySelector('.meet-steps').classList.toggle('is-done', !!person && own.size > 0);
    const people = answered('dates');
    const months = monthList();
    const group = showing() === 'all';

    // Open on the first month that has an answer in it, once answers have arrived.
    if (viewMonth == null) {
      const first = people.flatMap(p => prefs[p.id].dates).filter(d => d >= months[0].open[0]).sort()[0];
      const found = months.findIndex(m => m.all.includes(first));
      if (found >= 0) viewMonth = found;
    }
    const index = viewMonth ?? 0;
    const month = months[index];
    drawMonth(view, month);
    view.querySelector('[data-move="-1"]').disabled = index === 0;
    view.querySelector('[data-move="1"]').disabled = index === MONTHS_AHEAD - 1;
    const whole = month.open.every(d => own.has(d));
    view.querySelector('.month-all').textContent = whole && !group ? 'Clear this month' : 'I’m free all month';
    view.querySelector('.month-hint').textContent = group
      ? (people.length ? 'Dots show who’s free. Green means everyone.' : 'No dates marked yet.')
      : 'Tap days, or drag across them. Weekends cost no time off.';

    const freeOn = date => people.filter(p => prefs[p.id].dates.includes(date));
    // a filled tile: mine when I've marked it, the group's when everyone is free
    const filled = date => group ? people.length > 1 && freeOn(date).length === people.length : own.has(date);
    const step = (date, n) => { const d = parseLocalDate(date); d.setDate(d.getDate() + n); return iso(d); };

    view.querySelectorAll('.day').forEach(day => {
      const date = day.dataset.date;
      const free = freeOn(date);
      const isFilled = !day.disabled && filled(date);
      const dow = parseLocalDate(date).getDay();
      const joins = other => isFilled && other.slice(0, 7) === date.slice(0, 7) && filled(other) && month.open.includes(other);
      day.classList.toggle('on', !group && isFilled);
      day.classList.toggle('full', group && isFilled);
      day.classList.toggle('join-prev', dow !== 0 && joins(step(date, -1)));
      day.classList.toggle('join-next', dow !== 6 && joins(step(date, 1)));
      day.style.setProperty('--on', group ? 'var(--cat-activity)' : person?.color || 'var(--accent)');
      const heat = group && free.length ? free.length / people.length : 0;
      day.classList.toggle('heat', heat > 0);
      day.classList.toggle('strong', heat >= 0.6);
      day.style.setProperty('--heat', `${Math.round(18 + heat * 72)}%`);
      const dots = day.querySelector('.day-dots');
      dots.innerHTML = '';
      if (group) {
        free.slice(0, 5).forEach(p => { dots.appendChild(el('i')).style.background = p.color; });
        if (free.length > 5) dots.append(`+${free.length - 5}`);
      }
      day.title = group && free.length ? `Free: ${free.map(p => p.name).join(', ')}` : '';
      day.setAttribute('aria-pressed', String(!group && isFilled));
    });

    // Strip: each month fills up with how free it is, and says how many days.
    view.querySelectorAll('.month-tile').forEach((tile, i) => {
      const open = months[i].open;
      const count = open.filter(filled).length;
      const share = group
        ? open.reduce((sum, d) => sum + freeOn(d).length, 0) / Math.max(1, open.length * people.length)
        : count / Math.max(1, open.length);
      tile.querySelector('small').textContent = count ? `${count} ${group ? 'all free' : count === 1 ? 'day' : 'days'}` : '';
      tile.classList.toggle('active', i === index);
      tile.style.setProperty('--share', `${Math.round(share * 100)}%`);
    });

    const input = view.querySelector('.stepper input');
    if (document.activeElement !== input) input.value = mine().daysOff ?? '';

    const results = view.querySelector('.meet-results');
    results.innerHTML = '';
    if (!people.length) return;

    results.appendChild(el('h3', 'meet-sub', 'Answered'));
    people.forEach(p => {
      const row = el('div', 'meet-row');
      const off = prefs[p.id].daysOff;
      row.append(
        faces([p]),
        el('span', 'meet-row-main', p.name),
        el('span', 'meet-hint', `${prefs[p.id].dates.length} days free${off == null ? '' : `, ${off} off`}`),
      );
      results.appendChild(row);
    });

    // The group can only travel as long as the tightest time-off allows.
    const budgets = people.map(p => prefs[p.id].daysOff).filter(n => n != null);
    results.appendChild(el('h3', 'meet-sub', 'Best windows'));
    if (!budgets.length) {
      results.appendChild(el('p', 'meet-hint', 'Add days off to see the best windows.'));
      return;
    }
    const days = monthList().flatMap(m => m.open);
    const windows = bestWindows(days, people.map(p => ({ person: p, free: new Set(prefs[p.id].dates) })), Math.min(...budgets));
    if (!windows.length) {
      results.appendChild(el('p', 'meet-hint', 'No stretch of two days or more fits yet.'));
      return;
    }
    windows.forEach((w, i) => {
      const card = el('div', `window-card${i ? '' : ' best'}`);
      card.appendChild(el('strong', '', `${shortDate(w.start)} – ${shortDate(w.end)}`));
      const tags = el('div', 'window-tags');
      [`${w.length} days`, `${w.weekdays} off work`, `${w.who.length} of ${people.length} free`]
        .forEach(text => tags.appendChild(el('span', '', text)));
      const bottom = el('div', 'window-foot');
      const show = el('button', 'chip-btn', 'Show');
      show.addEventListener('click', () => showOnCalendar(w));
      const use = el('button', 'chip-btn window-use', 'Use these dates');
      use.addEventListener('click', () => useDates(w));
      bottom.append(faces(w.who), show, use);
      card.append(tags, bottom);
      results.appendChild(card);
    });
    results.appendChild(el('p', 'meet-hint', `Uses the smallest time-off answer (${Math.min(...budgets)}). Public holidays aren’t counted.`));
  }

  function useDates({ start, end }) {
    const before = { startDate: state.startDate, endDate: state.endDate, events: structuredClone(state.events) };
    state.startDate = start;
    state.endDate = end;
    const n = getDayCount();
    state.events.forEach(e => { if (e.day != null && e.day > n) { e.day = null; e.hour = null; } });
    save();
    setTab('calendar');
    Motion.confetti();
    toast(`Trip set to ${shortDate(start)} – ${shortDate(end)}`, {
      action: 'Undo',
      onAction: () => { Object.assign(state, before); save(); render_(); },
    });
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  function render() {
    if (!active) return;
    const view = document.getElementById(`${active}-view`);
    if (!view.dataset.built) {
      view.dataset.built = '1';
      (active === 'where' ? buildWhere : buildWhen)(view);
    }
    syncScope(view);
    if (active === 'where') { renderWherePanel(view); queueDraw(); }
    else renderWhen(view);
  }

  // app.js's render(), which this module's own render() shadows
  const render_ = () => window.render();

  return { load, render, setActive, bestWindows };
})();

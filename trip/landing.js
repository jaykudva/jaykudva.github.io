// The landing page's demo: a small trip building itself in four scenes (Where, When,
// Itinerary, Map) so a visitor sees what the planner does before making an account.
//
// Each scene is built fresh when it plays (mount) and returns a paused GSAP timeline,
// so jumping between scenes never has to undo anything. Nothing here talks to the
// server; the people, places and dates are made up.

const Landing = (() => {
  const CDN = 'https://cdn.jsdelivr.net/npm/';
  const GEO_LIBS = ['d3-array@3.2.4/dist/d3-array.min.js', 'd3-geo@3.1.1/dist/d3-geo.min.js', 'topojson-client@3.1.0/dist/topojson-client.min.js'];

  const PEOPLE = [
    { name: 'Maya', color: '#ff8a1f' },
    { name: 'Dev',  color: '#8b5cf6' },
    { name: 'Ines', color: '#ee4c8b' },
    { name: 'Jo',   color: '#16b364' },
  ];

  // Where: who picks what, and where the globe looks while they do. Each tally row is
  // listed in its final order so nothing has to move when the votes come in.
  const PLACES = {
    Portugal: { at: [-8, 39.5] }, Japan: { at: [138, 36.5] }, Italy: { at: [12.5, 42.5] },
    Mexico: { at: [-102, 23.5] }, Morocco: { at: [-6.5, 32] },
  };
  const WINNER = 'Portugal';
  const VOTES = [ // [person, place]
    [2, 'Mexico'],
    [0, 'Portugal'], [1, 'Portugal'], [2, 'Portugal'], [1, 'Italy'], [3, 'Morocco'],
    [0, 'Japan'], [3, 'Japan'],
  ];

  // When: October, Mondays first, the 1st on a Wednesday. Everyone is free on 15 to 19.
  const FIRST_COLUMN = 2;
  const FREE = [
    [[8, 12], [15, 20], [25, 27]],
    [[10, 19], [24, 26]],
    [[5, 7], [14, 21]],
    [[12, 22], [28, 30]],
  ];
  const ALL_FREE = [15, 19];

  // Itinerary and Map: three days in Lisbon.
  const DAYS = [
    { name: 'Day 1', date: 'Oct 15', stops: [{ t: '10:00', n: 'Pastéis de Belém', c: 'food' }, { t: '12:30', n: 'Tram 28', c: 'activity' }], walk: '12 min by tram' },
    { name: 'Day 2', date: 'Oct 16', stops: [{ t: '17:30', n: 'Alfama sunset', c: 'activity' }, { t: '20:00', n: 'Time Out Market', c: 'food' }], walk: '9 min walk' },
    { name: 'Day 3', date: 'Oct 17', stops: [{ t: '11:00', n: 'LX Factory', c: 'shopping' }, { t: '21:30', n: 'Fado night', c: 'drinks' }], walk: '18 min by taxi' },
  ];
  const PINS = [[110, 118], [205, 172], [300, 108], [392, 168], [482, 116], [555, 188]];

  const CAPTIONS = {
    where: 'Everyone picks the places they would love. The overlap wins, and the trip gets its time zone.',
    when:  'Everyone marks the days they are free. The days all of you share light up.',
    plan:  'Drop places into days. Travel time between stops is worked out for you.',
    map:   'See the whole trip on one map, joined in the order you will visit.',
  };
  const ORDER = ['where', 'when', 'plan', 'map'];
  const HOLD = 1.6; // seconds a finished scene stays before the next one starts
  const SPEED = 2;  // the scenes are written at a readable pace; this plays them faster
  const WORDS = ['the group chat', 'Excel', 'gcal', 'Notes', 'email threads', 'a shared doc'];

  const $ = (sel, root = document) => root.querySelector(sel);
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const initial = n => n[0];
  const dotHtml = p => `<i class="dot" style="--c:${p.color}"></i>`;

  let started = false, current = -1, tl = null, auto = !reduceMotion, onScreen = true, geo = null;
  let els = {};

  // ── The globe's data (country shapes); the scene still works without them ──
  const loadScript = src => new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = src; tag.onload = resolve; tag.onerror = reject;
    document.head.appendChild(tag);
  });
  let geoPromise = null;
  function loadGeo() {
    return geoPromise ||= (async () => {
      try {
        if (!(window.d3?.geoOrthographic && window.topojson)) for (const lib of GEO_LIBS) await loadScript(CDN + lib);
        const topo = await fetch(CDN + 'world-atlas@2.0.2/countries-110m.json').then(r => r.json());
        const features = topojson.feature(topo, topo.objects.countries).features;
        geo = { features, byName: new Map(features.map(f => [f.properties.name, f])) };
      } catch { geo = null; }
      return geo;
    })();
  }

  // ── Where: a globe on a canvas ──
  function globeScene(root) {
    root.innerHTML = `
      <div class="sc-where">
        <canvas class="demo-globe" aria-label="A globe with each person's picks"></canvas>
        <div class="where-side">
          <ul class="tally">${Object.keys(PLACES).sort((a, b) => count(b) - count(a)).map(name =>
            `<li data-place="${name}"><span class="t-name">${name}</span><span class="t-dots"></span><span class="t-win">Winner</span></li>`).join('')}</ul>
          <p class="where-result">${WINNER}<small>It is ${new Date().toLocaleTimeString([], { timeZone: 'Europe/Lisbon', hour: 'numeric', minute: '2-digit' })} there now. Trip time zone set.</small></p>
        </div>
      </div>`;
    const canvas = $('canvas', root), ctx = canvas.getContext('2d');
    const g = { lon: -60, lat: 22, win: 0, pulse: 0 };
    const pins = VOTES.map(([p, place], i) => ({
      color: PEOPLE[p].color, place, k: 0,
      slot: VOTES.slice(0, i).filter(v => v[1] === place).length,
    }));

    function draw() {
      const dpr = window.devicePixelRatio || 1;
      const size = canvas.clientWidth;
      if (!size) return;
      if (canvas.width !== Math.round(size * dpr)) { canvas.width = canvas.height = Math.round(size * dpr); }
      const dark = document.body.classList.contains('dark');
      const water = dark ? ['#17304d', '#0c1a2b'] : ['#dcedff', '#b4d6fb'];
      const land = dark ? '#27456b' : '#ffffff', edge = dark ? '#3a5f8f' : '#a9c8ec';
      const accent = dark ? '59,155,255' : '26,134,255';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);
      const r = size / 2 - 5;
      const projection = d3.geoOrthographic().rotate([-g.lon, -g.lat]).translate([size / 2, size / 2]).scale(r).clipAngle(90);
      const path = d3.geoPath(projection, ctx);
      const grad = ctx.createRadialGradient(size * .38, size * .32, r * .1, size / 2, size / 2, r);
      grad.addColorStop(0, water[0]); grad.addColorStop(1, water[1]);
      ctx.beginPath(); path({ type: 'Sphere' }); ctx.fillStyle = grad; ctx.fill();
      ctx.beginPath(); path(d3.geoGraticule10()); ctx.strokeStyle = dark ? 'rgba(255,255,255,.07)' : 'rgba(255,255,255,.7)'; ctx.lineWidth = 1; ctx.stroke();
      if (geo) {
        ctx.beginPath(); geo.features.forEach(path); ctx.fillStyle = land; ctx.fill();
        ctx.lineWidth = .6; ctx.strokeStyle = edge; ctx.stroke();
        for (const name of Object.keys(PLACES)) {
          const f = geo.byName.get(name);
          const votes = pins.filter(p => p.place === name).reduce((n, p) => n + Math.min(p.k, 1), 0);
          const strength = name === WINNER ? Math.max(votes * .32, g.win * .9) : votes * .32;
          if (!f || strength <= 0) continue;
          ctx.beginPath(); path(f); ctx.fillStyle = `rgba(${accent},${Math.min(strength, .92)})`; ctx.fill();
        }
      }
      // A ring that spreads out of the winner.
      if (g.win > 0 && g.pulse > 0 && g.pulse < 1) {
        const p = projection(PLACES[WINNER].at);
        ctx.beginPath(); ctx.arc(p[0], p[1], 8 + g.pulse * 46, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${accent},${.55 * (1 - g.pulse)})`; ctx.lineWidth = 3; ctx.stroke();
      }
      ctx.beginPath(); path({ type: 'Sphere' }); ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.stroke();
      // Pins drop onto the country, side by side when several people picked it.
      for (const pin of pins) {
        if (pin.k <= 0) continue;
        const at = PLACES[pin.place].at;
        if (d3.geoDistance(at, [g.lon, g.lat]) > 1.35) continue;
        const total = pins.filter(p => p.place === pin.place).length;
        const [x, y] = projection(at);
        const px = x + (pin.slot - (total - 1) / 2) * 11, py = y - (1 - Math.min(pin.k, 1.15)) * 26;
        ctx.beginPath(); ctx.arc(px, py, 6 * Math.min(pin.k, 1.2), 0, Math.PI * 2);
        ctx.fillStyle = pin.color; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = '#fff'; ctx.stroke();
      }
    }

    const tl = gsap.timeline({ paused: true, onUpdate: draw });
    let lon = g.lon;
    const lookAt = (place, at, dur) => {
      const [tLon, tLat] = PLACES[place].at;
      const to = lon + (((tLon - lon + 540) % 360) - 180); // the short way round
      lon = to;
      tl.to(g, { lon: to, lat: tLat * .6 + 8, duration: dur, ease: 'power2.inOut' }, at);
    };
    const vote = (i, at) => {
      const li = $(`.tally li[data-place="${pins[i].place}"]`, root);
      const row = $('.t-dots', li);
      // A place only appears in the tally once someone votes for it.
      if (VOTES.findIndex(v => v[1] === pins[i].place) === i) {
        tl.fromTo(li, { autoAlpha: 0, y: 10, scale: .97 }, { autoAlpha: 1, y: 0, scale: 1, duration: .4, ease: 'back.out(1.6)' }, at);
      }
      tl.to(pins[i], { k: 1, duration: .55, ease: 'back.out(2.2)' }, at);
      tl.call(() => row.insertAdjacentHTML('beforeend', dotHtml({ color: pins[i].color })), null, at + .05);
    };
    lookAt('Mexico', 0.2, 1);
    vote(0, 1.3);
    lookAt('Portugal', 2.2, 1.2);
    vote(1, 3.5); vote(2, 3.8); vote(3, 4.1); vote(4, 4.5); vote(5, 4.8);
    lookAt('Japan', 5.5, 1.3);
    vote(6, 6.9); vote(7, 7.2);
    lookAt('Portugal', 8, 1.3);
    tl.to(g, { win: 1, duration: .6, ease: 'power2.out' }, 9.4);
    tl.fromTo(g, { pulse: 0 }, { pulse: 1, duration: 1.1, ease: 'power1.out', repeat: 1 }, 9.4);
    tl.call(() => $(`.tally li[data-place="${WINNER}"]`, root).classList.add('is-win'), null, 9.4);
    tl.fromTo($('.where-result', root), { autoAlpha: 0, y: 8 }, { autoAlpha: 1, y: 0, duration: .45, ease: 'power3.out' }, 9.7);
    draw();
    new ResizeObserver(draw).observe(canvas); // the globe is sized by CSS
    return tl;
  }
  const count = name => VOTES.filter(v => v[1] === name).length;

  // ── When: a month with everyone's free days ──
  function whenScene(root) {
    const free = PEOPLE.map((_, i) => {
      const days = new Set();
      FREE[i].forEach(([a, b]) => { for (let d = a; d <= b; d++) days.add(d); });
      return days;
    });
    const cells = [];
    for (let i = 0; i < FIRST_COLUMN; i++) cells.push('<span class="cell blank"></span>');
    for (let d = 1; d <= 31; d++) {
      const mine = PEOPLE.map((p, i) => free[i].has(d) ? `<i class="bar" data-p="${i}" style="--c:${p.color}"></i>` : '').join('');
      const weekend = (FIRST_COLUMN + d - 1) % 7 >= 5;
      cells.push(`<span class="cell${weekend ? ' weekend' : ''}" data-d="${d}"><b>${d}</b><span class="bars">${mine}</span></span>`);
    }
    root.innerHTML = `
      <div class="sc-when">
        <div class="cal">
          <div class="cal-head">October</div>
          <div class="cal-days">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<span>${d}</span>`).join('')}</div>
          <div class="cal-grid">${cells.join('')}</div>
        </div>
        <div class="when-side">
          <ul class="legend">${PEOPLE.map((p, i) => `<li data-p="${i}"><span class="avatar" style="--c:${p.color}">${initial(p.name)}</span><span>${p.name}</span><em>${free[i].size} days free</em></li>`).join('')}</ul>
          <p class="when-result"><small>Everyone is free</small>Oct ${ALL_FREE[0]} to ${ALL_FREE[1]}<small>3 days off from work</small></p>
        </div>
      </div>`;
    const tl = gsap.timeline({ paused: true });
    tl.from($$('.cell:not(.blank)', root), { opacity: 0, y: 6, duration: .35, stagger: .008, ease: 'power2.out' }, 0);
    PEOPLE.forEach((_, i) => {
      const at = .7 + i * 1.05;
      tl.from($$(`.bar[data-p="${i}"]`, root), { scaleX: 0, transformOrigin: 'left center', duration: .3, stagger: .035, ease: 'power2.out' }, at);
      tl.from($(`.legend li[data-p="${i}"]`, root), { opacity: 0, x: 10, duration: .4, ease: 'power3.out' }, at);
    });
    const shared = $$('.cell', root).filter(c => +c.dataset.d >= ALL_FREE[0] && +c.dataset.d <= ALL_FREE[1]);
    tl.call(() => shared.forEach(c => c.classList.add('all')), null, 5);
    tl.fromTo(shared, { scale: 1 }, { scale: 1.12, duration: .22, yoyo: true, repeat: 1, stagger: .06, ease: 'power2.out' }, 5);
    tl.fromTo($('.when-result', root), { autoAlpha: 0, y: 8 }, { autoAlpha: 1, y: 0, duration: .45, ease: 'power3.out' }, 5.3);
    return tl;
  }
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  // ── Itinerary: places drop into days ──
  function planScene(root) {
    root.innerHTML = `<div class="sc-plan">${DAYS.map(day => `
      <div class="plan-day">
        <div class="plan-head"><strong>${day.name}</strong><span>${day.date}</span></div>
        <div class="plan-card cat-${day.stops[0].c}"><time>${day.stops[0].t}</time>${day.stops[0].n}</div>
        <div class="plan-travel"><span data-icon="walk"></span>${day.walk}</div>
        <div class="plan-card cat-${day.stops[1].c}"><time>${day.stops[1].t}</time>${day.stops[1].n}</div>
      </div>`).join('')}</div>`;
    if (typeof hydrateIcons === 'function') hydrateIcons(root);
    const tl = gsap.timeline({ paused: true });
    $$('.plan-head', root).forEach((el, i) => tl.from(el, { opacity: 0, y: -6, duration: .35, ease: 'power2.out' }, i * .12));
    let t = .5;
    $$('.plan-day', root).forEach(day => {
      const [a, travel, b] = [...day.children].slice(1);
      tl.from(a, { opacity: 0, y: -22, scale: .96, duration: .5, ease: 'back.out(1.5)' }, t);
      tl.from(travel, { opacity: 0, scaleY: .6, duration: .3, ease: 'power2.out' }, t + .4);
      tl.from(b, { opacity: 0, y: -22, scale: .96, duration: .5, ease: 'back.out(1.5)' }, t + .65);
      t += .75;
    });
    return tl;
  }

  // ── Map: the stops joined by a line that draws itself ──
  function mapScene(root) {
    const stops = DAYS.flatMap(d => d.stops);
    const route = PINS.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
    root.innerHTML = `
      <div class="sc-map">
        <svg viewBox="0 0 640 320" role="img" aria-label="Six stops joined by a route">
          <rect class="m-land" width="640" height="320" rx="16"/>
          <path class="m-park" d="M60 230c40-34 96-26 118 4s-8 66-58 64-90-34-60-68z"/>
          <path class="m-park" d="M430 40c36-14 84 0 92 30s-30 44-64 34-58-48-28-64z"/>
          <path class="m-road" d="M0 90C140 70 250 130 380 90S560 60 640 100M120 0c20 90 10 180 60 320M330 0c-20 80 30 170 10 320M520 0c10 110 60 170 40 320"/>
          <path class="m-water" d="M-10 262C110 224 210 300 330 270S550 196 660 232"/>
          <path class="m-route" d="${route}" pathLength="1"/>
          ${PINS.map(([x, y], i) => `<g class="m-pin" data-i="${i}"><circle cx="${x}" cy="${y}" r="15" style="fill: var(--cat-${stops[i].c})"/><text x="${x}" y="${y + 5}" text-anchor="middle">${i + 1}</text></g>`).join('')}
        </svg>
        <p class="map-chip"><span data-icon="pin"></span>Lisbon<small>6 stops over 3 days</small></p>
      </div>`;
    if (typeof hydrateIcons === 'function') hydrateIcons(root);
    const line = $('.m-route', root);
    const tl = gsap.timeline({ paused: true });
    tl.fromTo(line, { strokeDasharray: 1, strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 3, ease: 'power1.inOut' }, .4);
    $$('.m-pin', root).forEach((pin, i) => {
      const [x, y] = PINS[i];
      tl.from(pin, { scale: 0, svgOrigin: `${x} ${y}`, duration: .45, ease: 'back.out(2.4)' }, .4 + (3 * i) / (PINS.length - 1) * .92);
    });
    tl.fromTo($('.map-chip', root), { autoAlpha: 0, y: 8 }, { autoAlpha: 1, y: 0, duration: .45, ease: 'power3.out' }, 3.6);
    return tl;
  }

  const SCENES = { where: globeScene, when: whenScene, plan: planScene, map: mapScene };

  // ── Playing the scenes in turn ──
  async function play(i) {
    tl?.kill();
    current = i;
    const name = ORDER[i];
    if (name === 'where') await loadGeo();
    if (current !== i) return; // someone chose another scene while the globe data loaded
    ORDER.forEach(n => {
      $(`.demo-scene[data-scene="${n}"]`).classList.toggle('is-active', n === name);
      const tab = $(`.demo-tabs [data-scene="${n}"]`);
      tab.classList.toggle('is-active', n === name);
      tab.setAttribute('aria-selected', n === name);
      if (n !== name) tab.style.setProperty('--p', 0);
    });
    els.caption.textContent = CAPTIONS[name];
    const scene = SCENES[name]($(`.demo-scene[data-scene="${name}"]`));
    scene.to({}, { duration: auto ? HOLD : 0 }); // a short rest on the finished scene
    scene.timeScale(SPEED);
    const redraw = scene.eventCallback('onUpdate'); // the globe scene redraws its canvas here
    const tab = $(`.demo-tabs [data-scene="${name}"]`);
    scene.eventCallback('onUpdate', () => { redraw?.(); tab.style.setProperty('--p', scene.progress()); });
    tl = scene;
    if (reduceMotion) { tl.progress(1); return; }
    tl.eventCallback('onComplete', () => { if (auto) play((i + 1) % ORDER.length); });
    if (onScreen && !document.hidden) tl.play();
  }

  function setPlaying(on) {
    auto = on;
    els.toggle.textContent = on ? 'Pause' : 'Play';
    if (!tl) return;
    if (!on) { tl.pause(); return; }
    if (tl.progress() >= 1) play((current + 1) % ORDER.length);
    else if (onScreen) tl.play();
  }

  function pauseWhenAway() {
    const run = onScreen && !document.hidden;
    if (!tl) return;
    if (!run) tl.pause();
    else if (auto || tl.progress() < 1) tl.play();
  }

  function start() {
    if (started) { if (current >= 0 && auto && tl && tl.paused()) pauseWhenAway(); return; }
    started = true;
    document.body.classList.toggle('dark', localStorage.getItem('trip-theme') === 'dark');
    els = { caption: $('#demo-caption-text'), toggle: $('#demo-toggle') };
    $('.demo-people').innerHTML = PEOPLE.map(p => `<span class="avatar" style="--c:${p.color}">${initial(p.name)}</span>`).join('');
    $$('.demo-tabs [data-scene]').forEach(tab => tab.addEventListener('click', () => {
      els.toggle.textContent = 'Play'; auto = false;
      play(ORDER.indexOf(tab.dataset.scene));
    }));
    els.toggle.addEventListener('click', () => setPlaying(!auto));
    if (reduceMotion) els.toggle.hidden = true;
    new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; pauseWhenAway(); }, { threshold: .25 }).observe($('.demo'));
    document.addEventListener('visibilitychange', pauseWhenAway);
    if (!reduceMotion && typeof gsap !== 'undefined') {
      gsap.from('.lp-hero > *', { opacity: 0, y: 14, duration: .6, stagger: .09, ease: 'power3.out', clearProps: 'all' });
    }
    if (typeof gsap === 'undefined') { $('.demo-window').hidden = true; return; }
    els.toggle.textContent = auto ? 'Pause' : 'Play';
    rotate();
    play(0);
  }

  // The headline's last words turn over like a rolodex: the old one slides up and out,
  // the next rises in, and the window resizes so the full stop stays right after it.
  let rotateCall = null;
  function rotate() {
    const win = $('.rot-win');
    if (!win || reduceMotion || typeof gsap === 'undefined') return;
    win.innerHTML = WORDS.map(w => `<span class="rot-word">${w}</span>`).join('');
    const words = [...win.children];
    gsap.set(words.slice(1), { yPercent: 115 });
    const fit = () => gsap.set(win, { width: words[0].offsetWidth });
    fit();
    document.fonts?.ready.then(fit);
    let i = 0;
    const step = () => {
      const next = (i + 1) % words.length;
      gsap.to(words[i], { yPercent: -115, duration: .6, ease: 'power3.inOut' });
      gsap.fromTo(words[next], { yPercent: 115 }, { yPercent: 0, duration: .6, ease: 'power3.inOut' });
      gsap.to(win, { width: words[next].offsetWidth, duration: .6, ease: 'power3.inOut' });
      i = next;
      rotateCall = gsap.delayedCall(2.4, step);
    };
    rotateCall = gsap.delayedCall(2.4, step);
  }

  function stop() { tl?.kill(); tl = null; rotateCall?.kill(); }

  return { start, stop };
})();

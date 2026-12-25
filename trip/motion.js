// ── Motion: the bounce. A thin layer over GSAP ──────────────────────────────
// Everything here is decoration: without GSAP, or with reduced motion on, each
// call does nothing and the app works the same.

const Motion = (() => {
  const gsap = window.gsap;
  const on = () => gsap && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Phones and touch screens get the light version: things appear, they don't bounce.
  const lite = () => window.matchMedia('(max-width: 860px), (pointer: coarse)').matches;
  const list = target => typeof target === 'string' ? [...document.querySelectorAll(target)]
    : target instanceof Element ? [target] : [...(target || [])];

  // Things arriving on screen: a short rise with a little overshoot.
  function enter(target) {
    const nodes = list(target);
    if (!on() || !nodes.length || lite()) return;
    gsap.set(nodes, { transition: 'none' });
    gsap.from(nodes, {
      y: 18, scale: .95, opacity: 0, duration: .55, ease: 'back.out(1.8)',
      stagger: { amount: .25 }, overwrite: 'auto', clearProps: 'transform,opacity,transition',
    });
  }

  // Something was just chosen.
  function pop(target) {
    const nodes = list(target);
    if (!on() || !nodes.length || lite()) return;
    gsap.fromTo(nodes, { scale: .72 }, {
      scale: 1, duration: .6, ease: 'elastic.out(1, .45)',
      stagger: { amount: Math.min(.3, nodes.length * .02) }, overwrite: 'auto', clearProps: 'transform',
    });
  }

  // A value changed: the new one drops in from the direction of travel.
  function roll(node, direction = 1) {
    if (!on() || !node || lite()) return;
    gsap.fromTo(node, { y: 18 * direction, opacity: 0 }, {
      y: 0, opacity: 1, duration: .4, ease: 'back.out(2.2)', overwrite: 'auto', clearProps: 'transform,opacity',
    });
  }

  // A page of items (a month of days) swiping in from one side.
  function sweep(target, direction = 1) {
    const nodes = list(target);
    if (!on() || !nodes.length || lite()) return;
    gsap.from(nodes, {
      x: 28 * direction, scale: .8, opacity: 0, duration: .42, ease: 'back.out(1.7)',
      stagger: { amount: .16, from: direction > 0 ? 'start' : 'end' }, overwrite: 'auto', clearProps: 'transform,opacity',
    });
  }

  // Saved for the rare moments: a destination or a set of dates is decided.
  function confetti() {
    if (!on() || lite()) return;
    const colors = ['#1a86ff', '#16b364', '#ff8a1f', '#8b5cf6', '#ee4c8b', '#ffd23f'];
    const layer = document.createElement('div');
    layer.className = 'confetti';
    document.body.appendChild(layer);
    const done = gsap.timeline({ onComplete: () => layer.remove() });
    for (let i = 0; i < 70; i++) {
      const piece = layer.appendChild(document.createElement('i'));
      piece.style.background = colors[i % colors.length];
      const x = gsap.utils.random(-340, 340), peak = gsap.utils.random(-460, -180);
      done.to(piece, { x, duration: 1.5, ease: 'power1.out' }, 0)
        .to(piece, { y: peak, rotation: gsap.utils.random(-260, 260), duration: .6, ease: 'power3.out' }, 0)
        .to(piece, { y: peak + 620, rotation: '+=360', opacity: 0, duration: .9, ease: 'power2.in' }, .6);
    }
  }

  // Every button squashes under the finger and springs back. Calendar days are
  // left out: they pop when their value changes instead.
  const PRESSABLE = 'button:not(.day):not(:disabled), a.btn-icon, .trip-card, .agenda-row';
  if (gsap && !lite()) { // on a phone the CSS :active press is used instead
    document.documentElement.classList.add('has-motion');
    document.addEventListener('pointerdown', e => {
      const node = e.target.closest?.(PRESSABLE);
      if (!node || !on()) return;
      gsap.to(node, { scale: .9, duration: .1, ease: 'power2.out', overwrite: 'auto' });
      const release = () => {
        window.removeEventListener('pointerup', release);
        window.removeEventListener('pointercancel', release);
        gsap.to(node, { scale: 1, duration: .6, ease: 'elastic.out(1.1, .4)', overwrite: 'auto', clearProps: 'transform' });
      };
      window.addEventListener('pointerup', release);
      window.addEventListener('pointercancel', release);
    });
  }

  return { enter, pop, roll, sweep, confetti };
})();

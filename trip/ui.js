// ── Small UI kit: icons, toasts, segmented-control thumb ─────────────────────
// Loaded before meet.js and app.js; nothing here depends on trip state.

const ICON_PATHS = {
  plus:    '<path d="M12 5v14M5 12h14"/>',
  plane:   '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  list:    '<path d="M8 6h13M8 12h13M8 18h13M3.500 6h.01M3.500 12h.01M3.500 18h.01"/>',
  share:   '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.600 13.500 6.800 4M15.400 6.500l-6.800 4"/>',
  signout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  lock:    '<rect x="4" y="11" width="16" height="10" rx="3"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  sun:     '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon:    '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  globe:   '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.500 2.700 3.800 5.700 3.800 9S14.500 18.300 12 21c-2.500-2.700-3.800-5.700-3.800-9S9.500 5.700 12 3z"/>',
  home:    '<path d="m3 10.5 9-7.500 9 7.500V19a2 2 0 0 1-2 2h-4v-6H9v6H5a2 2 0 0 1-2-2z"/>',
  people:  '<circle cx="9" cy="8" r="3.500"/><path d="M2.500 20a6.500 6.500 0 0 1 13 0M16 4.800a3.500 3.500 0 0 1 0 6.400M18 14.500a6.500 6.500 0 0 1 3.500 5.500"/>',
  pin:     '<path d="M19 10c0 5.500-7 11-7 11s-7-5.500-7-11a7 7 0 0 1 14 0z"/><circle cx="12" cy="10" r="2.500"/>',
  walk:    '<circle cx="13" cy="4" r="1.800"/><path d="m7 22 3-7M15 22l-2-6-3-3 1-5 3 3 3 1M11 8 7 10v4"/>',
  car:     '<path d="M5 17H3v-5l2.500-5h11L20 12h1v5h-2"/><path d="M4 12h16M9 17h6"/><circle cx="7" cy="17.500" r="1.800"/><circle cx="17" cy="17.500" r="1.800"/>',
  back:    '<path d="m15 5-7 7 7 7"/>',
  close:   '<path d="M6 6l12 12M18 6 6 18"/>',
  check:   '<path d="m5 12.500 4.500 4.500L19 7.500"/>',
  search:  '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.500-3.500"/>',
};

function icon(name, size = 16) {
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;
}

function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach(el => {
    el.innerHTML = icon(el.dataset.icon, Number(el.dataset.size) || 16);
  });
}

// One toast at a time, bottom-centre, with an optional action (usually Undo).
let _toastTimer = null;
function toast(message, { action, onAction, duration = 4500 } = {}) {
  const host = document.getElementById('toast');
  clearTimeout(_toastTimer);
  host.innerHTML = '';
  const text = document.createElement('span');
  text.textContent = message;
  host.appendChild(text);
  if (action) {
    const btn = document.createElement('button');
    btn.textContent = action;
    btn.addEventListener('click', () => { host.classList.remove('show'); onAction?.(); });
    host.appendChild(btn);
  }
  host.classList.add('show');
  _toastTimer = setTimeout(() => host.classList.remove('show'), duration);
}

// Slide the pill behind the active button of a segmented control.
function moveSegThumb(seg) {
  const active = seg.querySelector('.active');
  let thumb = seg.querySelector('.seg-thumb');
  if (!thumb) {
    thumb = document.createElement('span');
    thumb.className = 'seg-thumb';
    seg.prepend(thumb);
  }
  if (!active || !active.offsetWidth) return;
  thumb.style.width = active.offsetWidth + 'px';
  thumb.style.transform = `translateX(${active.offsetLeft}px)`;
  // Enable the transition only after the first placement, so it doesn't fly in.
  requestAnimationFrame(() => thumb.classList.add('ready'));
}

hydrateIcons();
window.addEventListener('resize', () => document.querySelectorAll('.seg').forEach(moveSegThumb));
document.fonts?.ready.then(() => document.querySelectorAll('.seg').forEach(moveSegThumb));

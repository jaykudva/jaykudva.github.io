// Accounts: the sign-in / sign-up splash and the saved session.
//
// The page only starts once someone is signed in: app.js waits on Auth.ready().
// The session (an access token that lasts an hour, plus a refresh token) lives in
// localStorage and rides along on every API call as "Authorization: Bearer ...".

const Auth = (() => {
  const KEY = 'trip-session';
  const REFRESH_EVERY_MS = 20 * 60 * 1000;
  const EXPIRING_SOON_S  = 10 * 60;

  let session = null; // { accessToken, refreshToken, expiresAt, user }
  try { session = JSON.parse(localStorage.getItem(KEY)); } catch { /* nothing saved */ }
  if (!session?.accessToken || !session?.refreshToken) session = null;

  const viewEl  = document.getElementById('auth-view');   // the landing page
  const modalEl = document.getElementById('auth-modal');  // the sign-in / sign-up pop-up
  const inviteBanner = document.getElementById('lp-invite');
  const formEl  = document.getElementById('auth-form');
  const errEl   = document.getElementById('auth-error');
  const nameRow = document.getElementById('auth-name-row');
  const nameEl  = document.getElementById('auth-name');
  const emailEl = document.getElementById('auth-email');
  const passEl  = document.getElementById('auth-password');
  const submitEl = document.getElementById('auth-submit');
  const switchEl = document.getElementById('auth-switch');
  const switchLabelEl = document.getElementById('auth-switch-label');
  const titleEl = document.getElementById('auth-title');
  const taglineEl = document.getElementById('auth-tagline');
  let invite = null; // { tripName, inviterName, email, personName } when arriving from an invite link

  let mode = 'in'; // 'in' | 'up'
  let resolveReady = null;

  const nowS = () => Math.floor(Date.now() / 1000);

  function save(payload) {
    session = { ...payload.session, user: payload.user };
    localStorage.setItem(KEY, JSON.stringify(session));
  }
  function clear() {
    session = null;
    localStorage.removeItem(KEY);
  }

  async function post(path, body) {
    const res = await fetch(`${API_BASE}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  // Swap the refresh token for a fresh access token. false = the session is over.
  let refreshing = null;
  function refresh() {
    if (!session) return Promise.resolve(false);
    refreshing ??= (async () => {
      try {
        const { ok, status, data } = await post('/api/auth/refresh', { refreshToken: session.refreshToken });
        if (ok) { save(data); return true; }
        if (status === 401) clear();   // only a clear "no" ends the session, not a bad connection
        return false;
      } catch { return false; }
      finally { refreshing = null; }
    })();
    return refreshing;
  }

  function headers() {
    return session ? { Authorization: `Bearer ${session.accessToken}` } : {};
  }

  // ── Splash ──
  function setMode(next) {
    mode = next;
    const up = mode === 'up';
    nameRow.classList.toggle('hidden', !up);
    titleEl.textContent = invite ? `Join ${invite.tripName}` : up ? 'Make an account' : 'Welcome back';
    taglineEl.textContent = invite
      ? `${invite.inviterName || 'A friend'} invited you. ${up ? 'Make a free account to join.' : 'Sign in to join.'}`
      : 'Plan the next one together.';
    submitEl.textContent = up ? (invite ? 'Create account & join' : 'Create account') : (invite ? 'Sign in & join' : 'Sign in');
    switchLabelEl.textContent = up ? 'Already have an account?' : 'New here?';
    switchEl.textContent = up ? 'Sign in' : 'Make an account';
    passEl.autocomplete = up ? 'new-password' : 'current-password';
    errEl.classList.add('hidden');
  }

  // The landing page is always behind the pop-up. Someone with an invite link gets the
  // pop-up straight away, on "make an account".
  function showSplash() {
    viewEl.classList.remove('hidden');
    setMode(mode);
    if (typeof Landing !== 'undefined') Landing.start();
    if (invite) {
      document.getElementById('lp-invite-text').textContent = `${invite.inviterName || 'A friend'} invited you to ${invite.tripName}.`;
      inviteBanner.classList.remove('hidden');
      openModal('up');
    }
  }

  let opener = null;
  function openModal(next) {
    opener = document.activeElement;
    setMode(next || mode);
    modalEl.classList.add('is-open');
    modalEl.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-lock');
    setTimeout(() => (mode === 'up' && !nameEl.value ? nameEl : emailEl.value ? passEl : emailEl).focus(), 80);
  }
  function closeModal() {
    modalEl.classList.remove('is-open');
    modalEl.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('modal-lock');
    opener?.focus?.();
  }

  function showError(msg) {
    errEl.textContent = msg;
    errEl.classList.remove('hidden');
  }

  async function submit(e) {
    e.preventDefault();
    errEl.classList.add('hidden');
    const body = { email: emailEl.value.trim(), password: passEl.value };
    if (mode === 'up') body.name = nameEl.value.trim();
    submitEl.disabled = true;
    try {
      const { ok, data } = await post(mode === 'up' ? '/api/auth/signup' : '/api/auth/login', body);
      if (!ok) { showError(data.error || 'Something went wrong. Try again.'); return; }
      save(data);
      passEl.value = '';
      closeModal();
      viewEl.classList.add('hidden');
      if (typeof Landing !== 'undefined') Landing.stop();
      startKeepAlive();
      resolveReady?.(session.user);
      resolveReady = null;
    } catch {
      showError('Could not reach the server. Try again.');
    } finally {
      submitEl.disabled = false;
    }
  }

  formEl.addEventListener('submit', submit);
  // Anything on the landing page marked data-auth="in" or "up" opens the pop-up.
  document.addEventListener('click', e => {
    const trigger = e.target.closest('[data-auth]');
    if (trigger && !viewEl.classList.contains('hidden')) openModal(trigger.dataset.auth);
  });
  document.getElementById('auth-close').addEventListener('click', closeModal);
  modalEl.addEventListener('pointerdown', e => { if (e.target === modalEl) closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && modalEl.classList.contains('is-open')) closeModal(); });
  switchEl.addEventListener('click', () => { setMode(mode === 'up' ? 'in' : 'up'); (mode === 'up' ? nameEl : emailEl).focus(); });

  // ── Keeping the session alive ──
  let keepAliveTimer = null;
  function startKeepAlive() {
    clearInterval(keepAliveTimer);
    keepAliveTimer = setInterval(() => { if (session) refresh(); }, REFRESH_EVERY_MS);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && session && session.expiresAt - nowS() < EXPIRING_SOON_S) refresh();
  });

  // ── Public ──

  // Arriving from an invite link without an account: start on "make an account" with
  // what they're joining, and their name and email filled in.
  function setInvite(info) {
    invite = info;
    mode = 'up';
    if (info.email) emailEl.value = info.email;
    if (info.personName) nameEl.value = info.personName;
  }

  // Resolves with the signed-in person; shows the splash until there is one.
  async function ready() {
    if (session) {
      if (session.expiresAt - nowS() < EXPIRING_SOON_S) await refresh(); // a definite "no" clears the session
      // A saved session that couldn't be checked (offline) is let through; the first API call settles it.
      if (session) { startKeepAlive(); return session.user; }
    }
    return new Promise(resolve => { resolveReady = resolve; showSplash(); });
  }

  // An API call came back 401. Try once to renew; if that fails, back to the splash.
  async function lost() {
    if (await refresh()) return true;
    // Reloading re-runs the bootstrap, which lands on the splash and returns to this same URL.
    if (!session) location.reload();
    return false;
  }

  function signOut() {
    clear();
    clearInterval(keepAliveTimer);
    location.href = location.pathname; // the trips list is behind sign-in too
  }

  return {
    ready, lost, signOut, headers, setInvite,
    get user() { return session?.user || null; },
    get signedIn() { return !!session; },
  };
})();

// ── Constants ─────────────────────────────────────────────────────────────────

// Backend API — local dev vs deployed. Update PROD_API_BASE when you deploy the server.
const IS_LOCAL    = ['localhost', '127.0.0.1'].includes(window.location.hostname);
const API_BASE    = IS_LOCAL ? 'http://localhost:3001' : 'https://trips-api-lime.vercel.app';

// Which trip we're viewing — null means show the landing page.
const tripId    = new URLSearchParams(window.location.search).get('t');
const joinToken = new URLSearchParams(window.location.search).get('join'); // an invite link

const STORAGE_KEY = tripId ? `trip-planner-${tripId}` : 'trip-planner-v2';
const START_HOUR  = 0;
const END_HOUR    = 23;
const N_HOURS     = END_HOUR - START_HOUR + 1; // 24
const HOURS       = Array.from({ length: N_HOURS }, (_, i) => i + START_HOUR);
const FIXED_COL_W = 180;
// Starting duration (hours) for a new event, by category — editable per event.
const DEFAULT_DURATION = { activity: 2, food: 1.5, drinks: 1.5, shopping: 1.5, other: 1 }; // px for >7 days

const CAT_COLOR    = { activity: '#16b364', food: '#ff8a1f', drinks: '#8b5cf6', shopping: '#ee4c8b', accommodation: '#1a86ff', transport: '#8b5cf6', other: '#7c8494' };
const PERSON_COLORS = ['#f97316','#ec4899','#22c55e','#3b82f6','#a855f7','#eab308','#ef4444','#14b8a6','#f43f5e','#0ea5e9'];
const CAT_LABEL    = { food: 'Food & Drink', activity: 'Activity', accommodation: 'Stay', transport: 'Transport', other: 'Other' };

// ── State ─────────────────────────────────────────────────────────────────────

function defaultState() {
  return { tripName: 'My Trip', startDate: '', endDate: '', events: [], home: null, flights: [], people: [], homeDays: {}, dayTitles: {}, destination: null };
}

// Run after loading state — adds new fields and migrates legacy hardcoded people.
function migrateState() {
  if (!state.flights)  state.flights  = [];
  if (!state.people)   state.people   = [];
  if (!state.homeDays) state.homeDays = {};
  if (!state.dayTitles) state.dayTitles = {};
  // Homes are per-day now (carrying forward) — fold the old global home into Day 1.
  if (state.home?.lat != null && state.homeDays['1']?.lat == null) state.homeDays['1'] = state.home;
  state.home = null;
  if (!('destination' in state)) state.destination = null;
  delete state.groups; // no longer used

  // Legacy trips were all CDMX — if flights carry the old CDMX-only field names
  // and no destination is set yet, backfill it.
  if (state.destination == null && state.flights.some(f => f.depHourCDMX != null || f.arrHourCDMX != null)) {
    state.destination = { label: 'CDMX', tz: 'America/Mexico_City', lat: 19.4195, lng: -99.1617 };
  }
  for (const f of state.flights) {
    if (f.depHourCDMX != null) { f.depHourTrip = f.depHourCDMX; delete f.depHourCDMX; }
    if (f.arrHourCDMX != null) { f.arrHourTrip = f.arrHourCDMX; delete f.arrHourCDMX; }
  }

  // Legacy flights stored a single fractional hour per leg (no explicit date/tz
  // pairing) — synthesize full ISO datetimes from f.date + the trip timezone so
  // flightRenderInfo() has a single source of truth to work from. An arrival
  // hour earlier than the departure hour implies an overnight leg.
  for (const f of state.flights) {
    if (f.depIso == null && f.depHourTrip != null && f.date) {
      f.depIso = buildIsoInTz(f.date, hourToTimeStr(f.depHourTrip), tripTz());
    }
    if (f.arrIso == null && f.arrHourTrip != null && f.date) {
      const overnight = f.depHourTrip != null && f.arrHourTrip < f.depHourTrip;
      const arrDate   = overnight ? addDaysToDateStr(f.date, 1) : f.date;
      f.arrIso = buildIsoInTz(arrDate, hourToTimeStr(f.arrHourTrip), tripTz());
    }
    delete f.depHourTrip;
    delete f.arrHourTrip;
  }

  // If no people defined yet but events/flights reference old hardcoded IDs, auto-migrate.
  if (state.people.length === 0) {
    const allIds = new Set([
      ...state.events.flatMap(e => e.people || []),
      ...(state.flights || []).flatMap(f => f.people || []),
    ]);
    if (allIds.size > 0) {
      for (const id of allIds) {
        if (!state.people.some(p => p.id === id))
          state.people.push({ id, name: id.charAt(0).toUpperCase() + id.slice(1), color: nextPersonColor() });
      }
    }
  }
  // Strip any leftover groupId fields
  for (const p of state.people) delete p.groupId;
}

// ── People helpers ────────────────────────────────────────────────────────────

function getPersonName(personId) {
  return (state.people || []).find(p => p.id === personId)?.name || personId;
}
function getPersonColor(personId) {
  return (state.people || []).find(p => p.id === personId)?.color || '#64748b';
}
function nextPersonColor() {
  const used = new Set((state.people || []).map(p => p.color));
  return PERSON_COLORS.find(c => !used.has(c)) || PERSON_COLORS[(state.people || []).length % PERSON_COLORS.length];
}
function slugify(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || uid();
}

// ── Home helpers ──────────────────────────────────────────────────────────────

// A day's stay is only what's set on that day. `key` identifies the place (address,
// else name) so consecutive days at the same place can be drawn as one joined bar.
function getStayForDay(day) {
  const h = state.homeDays?.[String(day)];
  if (!h || !(h.lat != null || h.name || h.address)) return null;
  const key = (h.address || h.name || '').trim().toLowerCase();
  return { source: day, home: h, key };
}

// Pastel per distinct place, assigned in order of first appearance (so neighbours differ).
const STAY_HUES = [345, 28, 48, 100, 160, 200, 250, 300];
function stayColors(key) {
  const keys = [];
  for (let d = 1; d <= getDayCount(); d++) {
    const k = getStayForDay(d)?.key;
    if (k && !keys.includes(k)) keys.push(k);
  }
  const hue = STAY_HUES[Math.max(0, keys.indexOf(key)) % STAY_HUES.length];
  return { bg: `hsl(${hue} 62% 84%)`, fg: `hsl(${hue} 38% 24%)` };
}

// Home used for distance indicators — needs coordinates.
function getHomeForDay(day) {
  const home = getStayForDay(day)?.home;
  return home?.lat != null ? home : null;
}

// Editable name first (handy when the address is in a script you can't read), else the address.
function stayName(h) {
  return h?.name?.trim() || h?.address?.split(',')[0]?.trim() || 'Home';
}

let state = (() => {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || defaultState(); }
  catch { return defaultState(); }
})();
migrateState();

function save() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  scheduleSyncSave();
}
function uid()  { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }

// ── API sync & auth ──────────────────────────────────────────────────────────

const SYNC_INTERVAL_MS = 15_000;
let lastSyncedAt   = null;   // ISO string of the server's last updated_at we've applied
let syncSaveTimer  = null;
let syncPollTimer  = null;
let syncStatusEl   = null;   // set after DOM ready

// Headers for any call that needs a signed-in person. `inTrip` adds which trip.
function apiHeaders(inTrip = true) {
  return { 'Content-Type': 'application/json', ...Auth.headers(), ...(inTrip ? { 'X-Trip-Id': tripId } : {}) };
}

function setSyncStatus(msg, cls = '') {
  if (!syncStatusEl) return;
  syncStatusEl.textContent = msg;
  syncStatusEl.className   = 'sync-status' + (cls ? ' ' + cls : '');
  if (cls === 'saved') setTimeout(() => { if (syncStatusEl.textContent === msg) syncStatusEl.textContent = ''; }, 2500);
}

async function syncLoad() {
  try {
    const res = await fetch(`${API_BASE}/api/state`, { headers: apiHeaders() });
    if (res.status === 401) { Auth.lost(); return false; }
    if (!res.ok) return false;
    const { state: remote, updatedAt } = await res.json();
    if (remote) {
      state = remote;
      migrateState();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
    lastSyncedAt = updatedAt;
    return true;
  } catch { return false; }
}

async function syncSave() {
  clearTimeout(syncSaveTimer);
  syncSaveTimer = null;
  setSyncStatus('Saving…');
  try {
    const res = await fetch(`${API_BASE}/api/state`, {
      method: 'PUT',
      headers: apiHeaders(),
      body: JSON.stringify({ state }),
    });
    if (res.status === 401) { Auth.lost(); return; }
    if (!res.ok) { setSyncStatus('Save failed', 'error'); return; }
    const { updatedAt } = await res.json();
    lastSyncedAt = updatedAt;
    setSyncStatus('Saved', 'saved');
  } catch { setSyncStatus('Save failed', 'error'); }
}

function scheduleSyncSave() {
  clearTimeout(syncSaveTimer);
  syncSaveTimer = setTimeout(syncSave, 1500);
}

async function syncPoll() {
  try {
    const res = await fetch(`${API_BASE}/api/state`, { headers: apiHeaders() });
    if (!res.ok) return;
    const { state: remote, updatedAt } = await res.json();
    if (remote && updatedAt && updatedAt !== lastSyncedAt) {
      // Someone else saved — only accept if we're not mid-edit
      if (!syncSaveTimer && !pointerBusy) {
        state = remote;
        migrateState();
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        lastSyncedAt = updatedAt;
        render();
        setSyncStatus('Updated', 'saved');
      }
    }
  } catch { /* ignore poll errors */ }
}

function startSyncPoll() {
  clearInterval(syncPollTimer);
  syncPollTimer = setInterval(syncPoll, SYNC_INTERVAL_MS);
}

// ── UI state (not persisted) ──────────────────────────────────────────────────

let viewFilter = 'all';          // 'all' | a person id
let activeTab  = 'calendar';     // 'calendar' | 'map'
let leafletMap   = null;
let mapTileLayer = null;
let mapMarkers   = [];
let mapDayFilter = null;   // null = all, integer = specific day
let isDark       = localStorage.getItem('trip-theme') === 'dark';
let agendaDay    = null;   // mobile agenda's selected day — lazily defaulted to "today" on first render

const mobileMQ = window.matchMedia('(max-width: 640px)');
function isMobile() { return mobileMQ.matches; }

// Default agendaDay to today (if within the trip's range) else day 1.
function defaultAgendaDay() {
  if (state.startDate) {
    const today = new Date();
    const diff = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()) - parseLocalDate(state.startDate)) / 86400000) + 1;
    if (diff >= 1 && diff <= getDayCount()) return diff;
  }
  return 1;
}

// ── Derived helpers ───────────────────────────────────────────────────────────

// Parse a YYYY-MM-DD string in LOCAL time (avoids UTC-rollback bug).
function parseLocalDate(str) {
  const [y, m, d] = str.split('-').map(Number);
  return new Date(y, m - 1, d);
}

// Return "YYYY-MM-DD" n days after the given date string.
function addDaysToDateStr(str, n) {
  const d = parseLocalDate(str);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getDayCount() {
  if (!state.startDate || !state.endDate) return 0;
  const diff = Math.round((parseLocalDate(state.endDate) - parseLocalDate(state.startDate)) / 86400000) + 1;
  return Math.max(1, diff);
}

function getDayDate(day) {
  if (!state.startDate) return null;
  const d = parseLocalDate(state.startDate);
  d.setDate(d.getDate() + day - 1);
  return d;
}

function getDayLabel(day) {
  const d = getDayDate(day);
  const title = state.dayTitles?.[String(day)] || '';
  if (!d) return { num: day, title, dow: '', date: `Day ${day}` };
  return {
    num:  day,
    title,
    dow:  d.toLocaleDateString('en-US', { weekday: 'short' }),
    date: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
  };
}

function formatHour(h) {
  if (h > 24) return formatHour(h - 24);
  const total = Math.round(h * 60) % (24 * 60);
  const whole = Math.floor(total / 60);
  const mins  = total % 60 ? `:${String(total % 60).padStart(2, '0')}` : '';
  if (whole === 0)  return `12${mins} AM`;
  if (whole === 12) return `12${mins} PM`;
  return whole < 12 ? `${whole}${mins} AM` : `${whole - 12}${mins} PM`;
}

function getHourHeight() {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hour-height')) || 64;
}

function getDayHeaderH() {
  return parseInt(getComputedStyle(document.documentElement).getPropertyValue('--day-header-h')) || 52;
}

// ── Flight / timezone helpers ─────────────────────────────────────────────────

// state.destination is the source of truth for trip timezone/label; fall back
// gracefully for trips that haven't set one yet.
function tripTz() {
  return state.destination?.tz || Intl.DateTimeFormat().resolvedOptions().timeZone;
}
function tripLabel() {
  return state.destination?.label || 'destination';
}

// Convert an ISO datetime string to a fractional hour in trip time (e.g. 14.5 = 2:30 PM)
function toTripHour(isoStr) {
  if (!isoStr) return null;
  const d = new Date(isoStr);
  if (isNaN(d)) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tripTz(), hour: 'numeric', minute: 'numeric', hour12: false,
  }).formatToParts(d);
  let h = parseInt(parts.find(p => p.type === 'hour')?.value  ?? '0', 10);
  const m = parseInt(parts.find(p => p.type === 'minute')?.value ?? '0', 10);
  if (h === 24) h = 0;
  return h + m / 60;
}

// Return "YYYY-MM-DD" for an ISO datetime in trip time
function toTripDateStr(isoStr) {
  if (!isoStr) return null;
  return new Date(isoStr).toLocaleDateString('en-CA', { timeZone: tripTz() });
}

// Return trip day number (1-based) for an ISO datetime interpreted in trip time, or null
// if it falls outside the trip's date range.
function isoToTripDay(isoStr) {
  const diff = isoToTripDayUnclamped(isoStr);
  return diff != null && diff >= 1 && diff <= getDayCount() ? diff : null;
}

// Same as isoToTripDay but returns the day number even when it's outside the
// trip's range (e.g. a flight that departed the day before the trip starts).
function isoToTripDayUnclamped(isoStr) {
  const dateStr = toTripDateStr(isoStr);
  if (!dateStr || !state.startDate) return null;
  const start = parseLocalDate(state.startDate);
  const target = parseLocalDate(dateStr);
  return Math.round((target - start) / 86400000) + 1;
}

// Does this flight match the current view filter?
function flightMatchesView(flight) {
  if (viewFilter === 'all') return true;
  return (flight.people || []).includes(viewFilter);
}

// A departure flight leaves FROM the trip destination; an arrival flight lands there.
// Prefer the explicitly stored direction (set on save, user-correctable); fall back
// to the old tz-comparison heuristic for flights saved before direction existed.
function isTripDeparture(f) {
  if (f.direction) return f.direction === 'outbound';
  return f.departure?.tz === tripTz();
}

// Compute the visible (in-range) rendering segment for a flight, or null if none
// of it falls within the trip's date range. Inbound flights anchor on arrival
// (you're "not here yet" before landing); outbound flights anchor on departure
// (you're "gone" after leaving). Overnight legs get clamped to the visible day,
// with clampedStart/clampedEnd marking that the other end continues off-screen.
function flightRenderInfo(f) {
  if (!f.depIso || !f.arrIso) return null;
  const depHour = toTripHour(f.depIso);
  const arrHour = toTripHour(f.arrIso);
  const depDay  = isoToTripDayUnclamped(f.depIso);
  const arrDay  = isoToTripDayUnclamped(f.arrIso);
  if (depHour == null || arrHour == null || depDay == null || arrDay == null) return null;

  const n = getDayCount();

  if (isTripDeparture(f)) {
    if (depDay < 1 || depDay > n) return null;
    const clampedEnd = arrDay !== depDay;
    return {
      day: depDay,
      grayFrom: depHour, grayTo: 24,
      cardStart: depHour, cardEnd: clampedEnd ? 24 : arrHour,
      clampedStart: false, clampedEnd,
    };
  } else {
    if (arrDay < 1 || arrDay > n) return null;
    const clampedStart = depDay !== arrDay;
    return {
      day: arrDay,
      grayFrom: 0, grayTo: arrHour,
      cardStart: clampedStart ? 0 : depHour, cardEnd: arrHour,
      clampedStart, clampedEnd: false,
    };
  }
}

// " · from SEA Nov 5" — the departure date as it was at the departure airport
// (not trip time, where an evening departure may already read as the next day).
function flightFromSuffix(f) {
  const d = new Date(f.depIso).toLocaleDateString('en-US', { timeZone: f.departure.tz || tripTz(), month: 'short', day: 'numeric' });
  return ` · from ${f.departure.iata} ${d}`;
}

// Flight legs as virtual point-events for a given trip day, used by travel-time
// gap detection and home-distance indicators. Hour = the moment you're at that
// airport within the visible segment (arrival for inbound, departure for outbound).
function flightVirtualEventsForDay(day) {
  return (state.flights || [])
    .filter(f => flightMatchesView(f))
    .flatMap(f => {
      const info = flightRenderInfo(f);
      if (!info || info.day !== day) return [];
      if (isTripDeparture(f)) {
        if (f.departure?.lat == null) return [];
        return [{ id: `__flight_dep_${f.id}`, _isDep: true, hour: info.cardStart, duration: 0, location: { lat: f.departure.lat, lng: f.departure.lng } }];
      } else {
        if (f.arrival?.lat == null) return [];
        return [{ id: `__flight_${f.id}`, _isDep: false, hour: info.cardEnd, duration: 0, location: { lat: f.arrival.lat, lng: f.arrival.lng } }];
      }
    });
}

// Sorted list of point-in-time items (events + flight virtual events with coords)
// for a day — the shared input to travel-gap and home-distance calculations.
function dayTravelItems(day) {
  return [
    ...state.events.filter(e => e.day === day && e.hour != null && e.location?.lat != null),
    ...flightVirtualEventsForDay(day),
  ].sort((a, b) => a.hour - b.hour);
}

// Given a day's sorted travel items, decide which consecutive pairs are close
// enough (≤30 min gap) to need a between-event travel pill, and which items'
// unpaired ends need a home-distance pill. Shared by the desktop calendar's
// absolutely-positioned indicators and the mobile agenda's inline pills.
function computeTravelPairs(dayEvents, home) {
  const pairs = [];
  for (let i = 0; i < dayEvents.length - 1; i++) {
    const a = dayEvents[i], b = dayEvents[i + 1];
    const gap = b.hour - (a.hour + (a.duration ?? 1));
    if (gap <= 0.5) pairs.push({ a, b });
  }

  const homeBefore = []; // items needing a home → item pill
  const homeAfter  = []; // items needing an item → home pill
  if (home) {
    for (const evt of dayEvents) {
      const isFlightArrival   = evt.id.startsWith('__flight_') && !evt._isDep;
      const isFlightDeparture = evt._isDep === true;
      const hasPred = dayEvents.some(o =>
        o.id !== evt.id && (evt.hour - (o.hour + (o.duration ?? 1))) <= 0.5 && o.hour <= evt.hour
      );
      const hasSucc = dayEvents.some(o =>
        o.id !== evt.id && (o.hour - (evt.hour + (evt.duration ?? 1))) <= 0.5 && o.hour >= evt.hour
      );
      if (!hasPred && !isFlightArrival)   homeBefore.push(evt);
      if (!hasSucc && !isFlightDeparture) homeAfter.push(evt);
    }
  }
  return { pairs, homeBefore, homeAfter };
}

// ── View filter helpers ───────────────────────────────────────────────────────

// Should this event show in the current viewFilter?
// Events with no people are solid in "all" view, faded in person views.
function eventMatchesView(evt) {
  if (viewFilter === 'all') return true;
  const people = evt.people || [];
  if (people.length === 0) return false;
  return people.includes(viewFilter);
}

// ── DOM refs ──────────────────────────────────────────────────────────────────

const tripNameEl   = document.getElementById('trip-name');
const startDateEl  = document.getElementById('start-date');
const endDateEl    = document.getElementById('end-date');
const btnAddEvent      = document.getElementById('btn-add-event');
const btnAddFlight     = document.getElementById('btn-add-flight');
const btnTheme         = document.getElementById('btn-theme');
const btnHome          = document.getElementById('btn-home');
const homeLabel        = document.getElementById('home-label');
const homeModalOverlay = document.getElementById('home-modal-overlay');
const homeAddressEl    = document.getElementById('home-address');
const homeNameEl       = document.getElementById('home-name');
const homeLocStatus    = document.getElementById('home-location-status');
const homeModalClear   = document.getElementById('home-modal-clear');
const homeModalCancel  = document.getElementById('home-modal-cancel');
const homeModalSave    = document.getElementById('home-modal-save');
const tabBtns      = document.querySelectorAll('.tab-btn');
const calendarView = document.getElementById('calendar-view');
const mapView      = document.getElementById('map-view');
const mapLegend         = document.getElementById('map-legend');
const calZoomControl    = document.getElementById('cal-zoom-control');
const btnHomeTravelCtrl = document.getElementById('btn-home-travel');
const mapNoCoordsEl  = document.getElementById('map-no-coords');
const mapDayStrip    = document.getElementById('map-day-strip');
const usBar        = document.getElementById('unscheduled-bar');
const toggleUs     = document.getElementById('toggle-unscheduled');
const usCount      = document.getElementById('us-count');
const pool         = document.getElementById('pool');
const calContainer = document.getElementById('calendar-container');
const calScroll    = document.getElementById('calendar-scroll');
const daysArea     = document.getElementById('days-area');
const timeGutter   = document.getElementById('time-gutter');
const agendaView   = document.getElementById('agenda-view');
const modalOverlay = document.getElementById('modal-overlay');
const modalTitle   = document.getElementById('modal-title');
const evtTitle     = document.getElementById('evt-title');
const evtCategory  = document.getElementById('evt-category');
const evtDay       = document.getElementById('evt-day');
const evtTime      = document.getElementById('evt-time');
const evtDuration  = document.getElementById('evt-duration');
const evtPlace     = document.getElementById('evt-place');
const placeInfoEl  = document.getElementById('place-info');
const evtNotes     = document.getElementById('evt-notes');
const resNo        = document.getElementById('res-no');
const resYes       = document.getElementById('res-yes');
const resGroup     = document.getElementById('reservation-details-group');
const evtRes       = document.getElementById('evt-reservation');
const modalDelete  = document.getElementById('modal-delete');
const modalCancel  = document.getElementById('modal-cancel');
const modalSave    = document.getElementById('modal-save');
const locStatus    = document.getElementById('location-status');

// ── Layout / sizing ───────────────────────────────────────────────────────────

const calZoomEl = document.getElementById('cal-zoom');

function updateHourHeight() {
  const usable   = calContainer.clientHeight - getDayHeaderH();
  const isMobile = window.innerWidth <= 640;
  // On mobile, enforce a minimum that ensures the day is always taller than
  // the viewport (so vertical scroll always works). 44 px/hr × 24 hrs ≈ 1056 px.
  const minHH  = isMobile ? 44 : Math.max(20, usable / N_HOURS);
  // max: show ~10 hours at most before scrolling kicks in
  const maxHH  = isMobile ? 88 : Math.max(minHH, usable / 10);

  const pct = parseInt(calZoomEl.value, 10) / 100;
  const hh  = minHH + pct * (maxHH - minHH);

  // Scroll only when zoomed in beyond the point of fitting everything
  calScroll.style.overflowY = hh > usable / N_HOURS + 0.5 ? 'auto' : 'hidden';

  document.documentElement.style.setProperty('--hour-height', hh + 'px');
}

// Restore saved zoom before first render (default 50 = halfway)
calZoomEl.value = localStorage.getItem('trip-cal-zoom') ?? '50';

calZoomEl.addEventListener('input', () => {
  localStorage.setItem('trip-cal-zoom', calZoomEl.value);
  updateHourHeight();
  repositionAllCards();
  // Travel indicators use CSS calc — they reposition automatically
});

function updateColumnWidths() {
  const n = getDayCount();
  document.querySelectorAll('.day-col').forEach(col => {
    // flex:1 always, so columns stretch to fill; minWidth makes >7 days scroll instead of squish
    col.style.flex     = '1';
    col.style.minWidth = n > 7 ? FIXED_COL_W + 'px' : '';
  });
}

// ── Render ────────────────────────────────────────────────────────────────────

function render() {
  showTripName();
  updateSetup();
  startDateEl.value = state.startDate || '';
  endDateEl.value   = state.endDate || '';

  renderFilterBar();
  renderUnscheduled();

  if (activeTab === 'where' || activeTab === 'when') { Meet.render(); return; }
  if (activeTab === 'map') { renderMapDayStrip(); renderMap(); return; }

  const mobileAgenda = isMobile();
  calContainer.classList.toggle('hidden', mobileAgenda);
  agendaView.classList.toggle('hidden', !mobileAgenda);

  if (mobileAgenda) {
    const n = getDayCount();
    if (agendaDay == null || agendaDay < 1 || agendaDay > n) agendaDay = defaultAgendaDay();
    renderAgenda();
    renderAgendaTravelTimes();
  } else {
    renderTimeGutter();
    renderDays();
    updateHourHeight();
    updateColumnWidths();
  }

  // Async: fetch travel times and inject indicators after render settles
  if (!mobileAgenda) renderTravelTimes();
}

function renderTimeGutter() {
  timeGutter.querySelectorAll('.hour-label').forEach(el => el.remove());
  HOURS.forEach(h => {
    const el = document.createElement('div');
    el.className   = 'hour-label';
    el.textContent = formatHour(h);
    timeGutter.appendChild(el);
  });
}

function renderDays() {
  daysArea.innerHTML = '';
  const n = getDayCount();
  if (n === 0) {
    daysArea.innerHTML = `<div style="flex:1;display:flex;align-items:center;justify-content:center;color:var(--text-muted);font-size:14px;padding:40px;">Set a date range above to get started.</div>`;
    return;
  }
  for (let d = 1; d <= n; d++) daysArea.appendChild(makeDayCol(d));
}

// Lodging pill for a day. Consecutive days at the same place (same address) are drawn
// as one joined bar: squared-off touching ends, with the name drawn once on the first
// day and centered across the whole run.
function makeStayBar(day) {
  const stay = getStayForDay(day);
  const bar  = document.createElement('div');
  bar.className = 'stay-bar';
  if (!stay) {
    bar.classList.add('empty');
    bar.textContent = '＋ stay';
    bar.title = 'Add where you are staying';
    bar.addEventListener('click', () => openStaysModal(day));
    return bar;
  }
  const n = getDayCount();
  const joinsPrev = day > 1 && getStayForDay(day - 1)?.key === stay.key;
  const joinsNext = day < n && getStayForDay(day + 1)?.key === stay.key;
  bar.classList.toggle('join-prev', joinsPrev);
  bar.classList.toggle('join-next', joinsNext);
  const { bg, fg } = stayColors(stay.key);
  bar.style.setProperty('--stay-bg', bg);
  bar.style.setProperty('--stay-fg', fg);
  bar.title = [stayName(stay.home), stay.home.address].filter(Boolean).join('\n') + '\n(click to edit)';
  if (!joinsPrev) {
    // Run length, so the label can be centered over every night of the stay.
    let run = 1;
    while (day + run <= n && getStayForDay(day + run)?.key === stay.key) run++;
    const label = document.createElement('span');
    label.className = 'stay-label';
    label.innerHTML = `${icon('home', 12)}<span>${escHtml(stayName(stay.home))}</span>`;
    label.style.width = `calc(${run * 100}% + ${(run - 1)}px)`;
    bar.appendChild(label);
    if (run > 1) bar.dataset.multi = '1';
  }
  bar.addEventListener('click', () => openStaysModal(day));
  return bar;
}

// Swap a day header's title for an input; Enter/blur saves (empty resets to "Day N"), Esc cancels.
function editDayTitle(el, day) {
  if (el.querySelector('input')) return;
  const input = document.createElement('input');
  input.className   = 'day-title-input';
  input.value       = state.dayTitles?.[String(day)] || '';
  input.placeholder = `Day ${day}`;
  input.maxLength   = 40;
  el.textContent = '';
  el.appendChild(input);
  input.focus();
  let done = false;
  const finish = commit => {
    if (done) return;
    done = true;
    if (commit) {
      if (!state.dayTitles) state.dayTitles = {};
      const v = input.value.trim();
      if (v) state.dayTitles[String(day)] = v; else delete state.dayTitles[String(day)];
      save();
    }
    render();
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter')  finish(true);
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

function makeDayCol(day) {
  const col = document.createElement('div');
  col.className  = 'day-col';
  col.dataset.day = day;
  if (getDayDate(day)?.toDateString() === new Date().toDateString()) col.classList.add('is-today');

  // Header
  const head = document.createElement('div');
  head.className = 'day-head';
  const lbl = getDayLabel(day);
  head.innerHTML = `
    <div class="day-head-num" title="Click to rename this day">${escHtml(lbl.title || `Day ${lbl.num}`)}</div>
    <div class="day-head-date">${lbl.date}</div>
    <div class="day-head-dow">${lbl.dow}</div>
  `;
  head.querySelector('.day-head-num').addEventListener('click', e => editDayTitle(e.currentTarget, day));

  const homeBtn = document.createElement('button');
  homeBtn.className   = 'day-head-home' + (state.homeDays?.[String(day)]?.lat != null ? ' is-set' : '');
  homeBtn.innerHTML = icon('home', 13);
  homeBtn.title       = state.homeDays?.[String(day)]?.lat != null ? 'Home changes on this day' : (getHomeForDay(day) ? 'Home carried over — click to change from this day' : 'Set home');
  homeBtn.addEventListener('click', e => { e.stopPropagation(); openHomeModal(day); });
  head.appendChild(homeBtn);
  // Lodging row sits above the day header and sticks with it.
  const stayCell = document.createElement('div');
  stayCell.className = 'stay-cell';
  const stayBar = makeStayBar(day);
  stayCell.appendChild(stayBar);
  // The stay label spills over the following days' cells, so lift this one above its neighbours.
  if (stayBar.dataset.multi) stayCell.classList.add('stay-start');
  col.appendChild(stayCell);
  col.appendChild(head);

  // Hour cells
  HOURS.forEach(h => {
    const cell = document.createElement('div');
    cell.className    = 'hour-cell';
    cell.dataset.day  = day;
    cell.dataset.hour = h;
    cell.addEventListener('click', onCellClick);
    col.appendChild(cell);
  });

  col.addEventListener('pointerdown', onColumnPointerDown);

  // Place events — only those with a time; day+no-time appear in the unscheduled bar
  // Events running past midnight are clipped here and continue on the next day.
  const segments = eventSegmentsForDay(day);
  const layout   = computeDayLayout(segments);
  segments.forEach(seg => {
    const card             = makeEventCard(seg.evt, seg);
    const { col: c, cols } = layout.get(seg.id) || { col: 0, cols: 1 };
    positionCard(card, seg.hour, seg.duration, c, cols);
    col.appendChild(card);
  });

  // Place flight blocks for this day — only the segment that falls in range renders.
  (state.flights || []).forEach(f => {
    if (!flightMatchesView(f)) return;
    const info = flightRenderInfo(f);
    if (!info || info.day !== day) return;

    if (info.grayTo > info.grayFrom) {
      const grayout = document.createElement('div');
      grayout.className = 'flight-grayout';
      grayout.style.top    = `calc(var(--day-header-h) + ${info.grayFrom - START_HOUR} * var(--hour-height))`;
      grayout.style.height = `calc(${info.grayTo - info.grayFrom} * var(--hour-height))`;
      const lbl = document.createElement('div');
      lbl.className = 'flight-grayout-label';
      lbl.textContent = isTripDeparture(f) ? `Left ${tripLabel()}` : `Not in ${tripLabel()} yet`;
      grayout.appendChild(lbl);
      col.appendChild(grayout);
    }

    // Flight card — clamped to the visible portion of the leg on this day
    const dur = Math.max(0.5, info.cardEnd - info.cardStart);
    const fcard = document.createElement('div');
    fcard.className = 'event-card flight-card';
    fcard.dataset.flightId = f.id;
    fcard.style.top    = `calc(var(--day-header-h) + ${info.cardStart - START_HOUR} * var(--hour-height))`;
    fcard.style.height = `calc(${dur} * var(--hour-height) - 4px)`;

    // Overnight arrivals: the departure happened on a previous (possibly out-of-
    // range) day, so surface where/when it left from since the card alone can't show it.
    let titleText = f.number;
    if (info.clampedStart && f.departure?.iata) {
      titleText += flightFromSuffix(f);
    }

    fcard.innerHTML = `
      <div class="event-card-title">${icon('plane', 13)}<span>${escHtml(titleText)}</span></div>
      <div class="event-card-meta">
        <span class="event-time-label">${f.departure.iata} → ${f.arrival.iata}</span>
      </div>
    `;
    fcard.addEventListener('click', () => openFlightModal(f.id));
    col.appendChild(fcard);
  });

  return col;
}

// Calendar segments for a day: its own timed events clipped at midnight, plus
// the spill-over (isCont) of the previous day's events that run past 24:00.
// Segments are {id, evt, hour, duration, isCont, spills} so they can feed computeDayLayout.
function eventSegmentsForDay(day) {
  const segs = [];
  for (const evt of state.events) {
    if (evt.hour == null) continue;
    const end = evt.hour + (evt.duration || 1);
    if (evt.day === day) {
      segs.push({ id: evt.id, evt, hour: evt.hour, duration: Math.min(end, 24) - evt.hour, isCont: false, spills: end > 24 });
    } else if (evt.day === day - 1 && end > 24) {
      segs.push({ id: evt.id, evt, hour: 0, duration: Math.min(end - 24, 24), isCont: true, spills: false });
    }
  }
  return segs;
}

// Compute side-by-side column layout for overlapping events in a day.
// Returns Map<id, { col, cols }> where col is 0-based index and cols is total concurrent columns.
function computeDayLayout(events) {
  const sorted = [...events].sort((a, b) => a.hour - b.hour);
  const colEnds = []; // colEnds[i] = end time of last event placed in column i
  const result  = new Map();

  for (const evt of sorted) {
    const start = evt.hour;
    const end   = start + (evt.duration || 1);
    let c = colEnds.findIndex(e => e <= start);
    if (c === -1) c = colEnds.length;
    colEnds[c] = end;
    result.set(evt.id, { col: c });
  }

  // For each event, cols = max(col index + 1) among all events that overlap it
  for (const evt of sorted) {
    const start = evt.hour;
    const end   = start + (evt.duration || 1);
    let maxCol  = result.get(evt.id).col;
    for (const other of sorted) {
      const os = other.hour;
      const oe = os + (other.duration || 1);
      if (os < end && oe > start) maxCol = Math.max(maxCol, result.get(other.id).col);
    }
    result.get(evt.id).cols = maxCol + 1;
  }

  return result;
}

function positionCard(card, hour, dur, colIdx = 0, totalCols = 1) {
  const offset = hour - START_HOUR;
  card.style.top    = `calc(var(--day-header-h) + ${offset} * var(--hour-height))`;
  card.style.height = `calc(${dur} * var(--hour-height) - 4px)`;

  if (totalCols > 1) {
    const pct        = 100 / totalCols;
    card.style.left  = `calc(${colIdx * pct}% + 2px)`;
    card.style.width = `calc(${pct}% - 4px)`;
    card.style.right = 'unset';
  } else {
    card.style.left  = '';
    card.style.width = '';
    card.style.right = '';
  }
}

// Scroll the calendar so that `hour` is vertically centered in the viewport.
function scrollToHour(hour) {
  requestAnimationFrame(() => {
    const hh     = getHourHeight();
    const target = getDayHeaderH() + (hour - START_HOUR) * hh - calContainer.clientHeight / 2;
    calScroll.scrollTop = Math.max(0, target);
  });
}

function repositionAllCards() {
  // Cards auto-reposition via CSS calc; only travel indicators need a refresh.
  document.querySelectorAll('.travel-indicator').forEach(el => el.remove());
  renderTravelTimes();
}

function makeEventCard(evt, seg = null) {
  const isCont = !!seg?.isCont;
  const card = document.createElement('div');
  card.className  = `event-card cat-${evt.category}`;
  card.tabIndex   = 0;
  // Continuation segments are display-only: no data-id so drag/travel lookups skip them.
  if (isCont) card.classList.add('continuation');
  else        card.dataset.id = evt.id;

  if (!eventMatchesView(evt)) card.classList.add('filtered-out');

  if (/\[tbd\]/i.test(evt.title)) {
    card.classList.add('bracket-tbd');
  } else if (/\[.+\]/.test(evt.title)) {
    card.classList.add('bracket-note');
  }

  const isCompact = (evt.duration || 1) < 1;

  const titleEl = document.createElement('div');
  titleEl.className = 'event-card-title';

  const titleText = document.createElement('span');
  titleText.textContent = isCont ? `${evt.title} (cont.)` : evt.title;
  titleEl.appendChild(titleText);

  // For compact cards: show pin inline in the title row, skip the meta entirely
  if (isCompact && evt.location?.lat != null) {
    const pin = document.createElement('span');
    pin.className = 'pin-mark';
    pin.innerHTML = icon('pin', 11);
    titleEl.appendChild(pin);
  }

  const meta = document.createElement('div');
  meta.className = 'event-card-meta';

  if (!isCompact) {
    if (evt.hour != null) {
      const tEl = document.createElement('span');
      tEl.className   = 'event-time-label';
      tEl.textContent = isCont
        ? `until ${formatHour(evt.hour + (evt.duration || 1) - 24)}`
        : `${formatHour(evt.hour)}–${formatHour(evt.hour + (evt.duration || 1))}`;
      meta.appendChild(tEl);
    }

    if (evt.people && evt.people.length) {
      const ppl = document.createElement('div');
      ppl.className = 'event-people-initials';
      evt.people.forEach(p => {
        const init = document.createElement('div');
        init.className = 'person-initial';
        init.style.background = getPersonColor(p);
        init.textContent = getPersonName(p)[0].toUpperCase();
        init.title = getPersonName(p);
        ppl.appendChild(init);
      });
      meta.appendChild(ppl);
    }

    if (evt.hasReservation) {
      const res = document.createElement('span');
      res.className   = 'event-has-res';
      res.textContent = 'RES';
      meta.appendChild(res);
    }

    if (evt.location?.lat != null) {
      const pin = document.createElement('span');
      pin.className = 'pin-mark';
      pin.innerHTML = icon('pin', 11);
      meta.appendChild(pin);
    }

    // Show "Closed" badge if we have hours data and the event time falls outside them
    if (evt.placeInfo?.hours?.periods?.length && evt.day != null && evt.hour != null && state.startDate) {
      const base = parseLocalDate(state.startDate);
      base.setDate(base.getDate() + evt.day - 1);
      const dow    = base.getDay();
      const status = hoursStatusAt(evt.placeInfo.hours.periods, dow, evt.hour);
      if (!status.open) {
        const badge = document.createElement('span');
        badge.className   = 'evt-closed-badge';
        badge.textContent = status.closedToday ? 'Closed today' : 'Closed';
        meta.appendChild(badge);
      }
    }
  }

  card.addEventListener('keydown', e => { if (e.key === 'Enter') openModal(evt.id); });
  if (isCont) {
    card.addEventListener('click', () => openModal(evt.id));
    card.append(titleEl, meta);
    return card;
  }
  const resizeHandle = document.createElement('div');
  resizeHandle.className = 'resize-handle';
  resizeHandle.addEventListener('pointerdown', e => startResize(e, card, evt));
  resizeHandle.addEventListener('click', e => e.stopPropagation());
  card.append(titleEl, meta, resizeHandle);
  makeDraggable(card, evt.id);
  return card;
}

function renderUnscheduled() {
  pool.innerHTML = '';
  // "Unscheduled" = missing a day, a time, or both — it needs both to land on the calendar.
  const unscheduled = state.events.filter(e => e.day == null || e.hour == null);
  usCount.textContent = unscheduled.length;

  if (unscheduled.length === 0) {
    const hint = document.createElement('span');
    hint.className   = 'chip-tag';
    hint.textContent = 'Drag events here to park them';
    pool.appendChild(hint);
    return;
  }

  unscheduled.forEach(evt => {
    const chip = document.createElement('div');
    chip.className  = `event-chip${eventMatchesView(evt) ? '' : ' dimmed'}`;
    chip.tabIndex   = 0;
    chip.dataset.id = evt.id;

    const dot = document.createElement('span');
    dot.className = `chip-dot cat-dot-${evt.category}`;
    chip.appendChild(dot);
    chip.appendChild(document.createTextNode(evt.title));

    // Tag whichever half (day, time) is already set — an unscheduled chip is
    // always missing at least one of the two, so these never both show.
    if (evt.day != null) {
      const lbl = getDayLabel(evt.day);
      const tag = document.createElement('span');
      tag.className = 'chip-tag';
      tag.textContent   = `${lbl.dow} ${lbl.date}`;
      chip.appendChild(tag);
    }
    if (evt.hour != null) {
      const tag = document.createElement('span');
      tag.className = 'chip-tag';
      tag.textContent   = formatHour(evt.hour);
      chip.appendChild(tag);
    }

    chip.addEventListener('keydown', e => { if (e.key === 'Enter') openModal(evt.id); });
    makeDraggable(chip, evt.id);
    pool.appendChild(chip);
  });
}

// ── Drag, resize and draw-to-create ──────────────────────────────────────────
// All pointer events (no HTML5 drag and drop): the card lifts and follows the
// pointer 1:1, a placeholder shows the snapped time, and release settles it.

const SNAP = 0.25; // hours
const snapHour = h => Math.round(h / SNAP) * SNAP;
let pointerBusy = false;   // true mid-gesture, so sync polling doesn't redraw underneath
let suppressClick = false; // swallows the click that follows a drag

function hourAtY(col, clientY) {
  return START_HOUR + (clientY - col.getBoundingClientRect().top - getDayHeaderH()) / getHourHeight();
}

function makePlaceholder() {
  const el = document.createElement('div');
  el.className = 'drop-placeholder';
  return el;
}

function showPlaceholder(el, col, hour, duration) {
  const shown = Math.min(duration, 24 - hour);
  el.style.top    = `calc(var(--day-header-h) + ${hour - START_HOUR} * var(--hour-height))`;
  el.style.height = `calc(${shown} * var(--hour-height) - 4px)`;
  el.textContent  = `${formatHour(hour)} – ${formatHour(hour + duration)}`;
  if (el.parentElement !== col) col.appendChild(el);
}

function endGesture() {
  pointerBusy = false;
  document.body.classList.remove('is-dragging');
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 0);
}

// Cards and unscheduled chips. A click edits; a drag (or a long press on touch) moves.
function makeDraggable(el, id) {
  el.addEventListener('click', () => { if (!suppressClick) openModal(id); });

  el.addEventListener('pointerdown', down => {
    if (down.button !== 0 || down.target.closest('.resize-handle')) return;
    const touch = down.pointerType === 'touch';
    const isChip = el.classList.contains('event-chip');
    const origin = el.getBoundingClientRect();
    const grabX = down.clientX - origin.left;
    const grabY = down.clientY - origin.top;
    let x = down.clientX, y = down.clientY;
    let ghost = null, placeholder = null, target = null, holdTimer = null, frame = null;

    const lift = () => {
      pointerBusy = true;
      document.body.classList.add('is-dragging');
      ghost = el.cloneNode(true);
      ghost.classList.add('drag-ghost');
      Object.assign(ghost.style, {
        left: origin.left + 'px', top: origin.top + 'px', right: 'auto',
        width: origin.width + 'px', height: origin.height + 'px',
        transform: 'scale(1.03)',
      });
      document.body.appendChild(ghost);
      el.classList.add('dragging');
      placeholder = makePlaceholder();
      if (touch) navigator.vibrate?.(8);
      place();
      frame = requestAnimationFrame(autoScroll);
    };

    // Position the ghost and work out what's underneath it.
    const place = () => {
      ghost.style.left = x - grabX + 'px';
      ghost.style.top  = y - grabY + 'px';
      const under = document.elementFromPoint(x, y);
      const col = under?.closest('.day-col');
      const onPool = !!under?.closest('#unscheduled-bar');
      pool.classList.toggle('drag-over', onPool);
      target = null;
      if (col) {
        const evt = state.events.find(e => e.id === id);
        const top = isChip ? y - 8 : y - grabY;
        const hour = Math.max(START_HOUR, Math.min(24 - SNAP, snapHour(hourAtY(col, top))));
        target = { day: Number(col.dataset.day), hour };
        showPlaceholder(placeholder, col, hour, evt?.duration || 1);
      } else {
        placeholder.remove();
        if (onPool) target = { day: null, hour: null };
      }
    };

    // Scroll the grid when the pointer rests near its top or bottom edge.
    const autoScroll = () => {
      const box = calScroll.getBoundingClientRect();
      const top = box.top + getDayHeaderH();
      const speed = y > box.bottom - 56 && y < box.bottom ? 9 : y < top + 40 && y > top - 24 ? -9 : 0;
      if (speed) { calScroll.scrollTop += speed; place(); }
      frame = requestAnimationFrame(autoScroll);
    };

    const move = e => {
      x = e.clientX; y = e.clientY;
      if (ghost) return place();
      const far = Math.hypot(x - down.clientX, y - down.clientY);
      if (touch) { if (far > 8) cleanup(); } // it's a scroll, not a drag
      else if (far > 4) lift();
    };

    // Fly the ghost to where the card ends up, then swap the real one back in.
    const settle = (rect, landed) => {
      const g = ghost;
      g.classList.add('settling');
      Object.assign(g.style, {
        left: rect.left + 'px', top: rect.top + 'px',
        width: rect.width + 'px', height: rect.height + 'px', transform: 'none',
      });
      setTimeout(() => { g.remove(); landed(); }, 230);
    };

    const finish = commit => {
      cleanup();
      if (!ghost) return;
      endGesture();
      placeholder.remove();
      pool.classList.remove('drag-over');
      const evt = state.events.find(e => e.id === id);
      if (!commit || !target || !evt) {
        settle(origin, () => el.classList.remove('dragging'));
        return;
      }
      evt.day = target.day;
      if (target.hour != null) evt.hour = target.hour;
      else evt.hour = null;
      save();
      render();
      const next = document.querySelector(`.event-card[data-id="${id}"], .event-chip[data-id="${id}"]`);
      if (!next) { ghost.remove(); return; }
      next.style.visibility = 'hidden';
      settle(next.getBoundingClientRect(), () => { next.style.visibility = ''; next.classList.add('landed'); });
    };

    const up     = () => finish(true);
    const cancel = () => finish(false);
    const key    = e => { if (e.key === 'Escape') cancel(); };
    const block  = e => { if (ghost) e.preventDefault(); };

    function cleanup() {
      clearTimeout(holdTimer);
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
      window.removeEventListener('touchmove', block);
    }

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key);
    window.addEventListener('touchmove', block, { passive: false });
    if (touch) holdTimer = setTimeout(lift, 280);
    else down.preventDefault();
  });
}

function startResize(down, card, evt) {
  if (down.button !== 0) return;
  down.stopPropagation();
  down.preventDefault();
  const startY = down.clientY;
  const startDur = evt.duration || 1;
  const label = card.querySelector('.event-time-label');
  pointerBusy = true;
  document.body.classList.add('is-dragging');
  document.body.style.cursor = 'ns-resize';

  const move = e => {
    const next = snapHour(startDur + (e.clientY - startY) / getHourHeight());
    evt.duration = Math.min(24, Math.max(SNAP, next));
    // Visible height stops at midnight; the rest shows as a next-day continuation on release.
    card.style.height = `calc(${Math.min(evt.duration, 24 - evt.hour)} * var(--hour-height) - 4px)`;
    if (label) label.textContent = `${formatHour(evt.hour)}–${formatHour(evt.hour + evt.duration)}`;
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    document.body.style.cursor = '';
    endGesture();
    save();
    render();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

// Drag across empty slots to draw an event of that length (mouse and pen only).
function onColumnPointerDown(down) {
  if (down.button !== 0 || down.pointerType === 'touch' || !down.target.classList.contains('hour-cell')) return;
  down.preventDefault();
  const col = down.currentTarget;
  const day = Number(col.dataset.day);
  const anchor = Math.floor(hourAtY(col, down.clientY) * 2) / 2;
  let range = null;
  const placeholder = makePlaceholder();

  const move = e => {
    if (!range && Math.abs(e.clientY - down.clientY) < 6) return;
    pointerBusy = true;
    document.body.classList.add('is-dragging');
    const now = snapHour(hourAtY(col, e.clientY));
    const from = Math.max(START_HOUR, Math.min(anchor, now));
    const to = Math.min(24, Math.max(anchor + 0.5, now));
    range = { hour: from, duration: to - from };
    showPlaceholder(placeholder, col, range.hour, range.duration);
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    placeholder.remove();
    if (!range) return; // plain click — onCellClick handles it
    endGesture();
    openModal(null, { day, ...range });
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

// ── Travel times ─────────────────────────────────────────────────────────────

let showHomeTravel = localStorage.getItem('trip-show-home-travel') !== 'false';

const btnHomeTravelEl = document.getElementById('btn-home-travel');
function applyHomeTravelToggle() {
  btnHomeTravelEl.classList.toggle('is-on', showHomeTravel);
  btnHomeTravelEl.title = showHomeTravel ? 'Hide home distances' : 'Show home distances';
}
applyHomeTravelToggle();

btnHomeTravelEl.addEventListener('click', () => {
  showHomeTravel = !showHomeTravel;
  localStorage.setItem('trip-show-home-travel', showHomeTravel);
  applyHomeTravelToggle();
  // Remove existing home indicators and re-render
  document.querySelectorAll('[data-travel-key^="home-"]').forEach(el => el.remove());
  if (showHomeTravel) renderTravelTimes();
});

// Copy the horizontal position of an event card to a travel indicator,
// so that pills in multi-column layouts align with their associated event.
function matchCardHorizPos(indicator, col, evtId) {
  const card = col.querySelector(`[data-id="${evtId}"]`);
  if (!card || !card.style.left) return; // full-width default from CSS
  indicator.style.left  = card.style.left;
  indicator.style.width = card.style.width;
  indicator.style.right = 'unset';
}

function makeHomeTravelIndicator(col, key, topOffset, labelHtml, warn, evtId) {
  col.querySelector(`[data-travel-key="${key}"]`)?.remove();
  const ind = document.createElement('div');
  ind.className = 'travel-indicator';
  ind.dataset.travelKey = key;
  ind.style.top = `calc(var(--day-header-h) + ${topOffset} * var(--hour-height) - 10px)`;
  if (evtId) {
    matchCardHorizPos(ind, col, evtId);
    const evtObj = [...(state.events || [])].find(e => e.id === evtId);
    if (evtObj && (evtObj.duration ?? 1) < 1) ind.dataset.compact = '1';
  }
  const bdg = document.createElement('span');
  bdg.className = `travel-badge travel-badge-home${warn ? ' travel-badge-warn' : ''}`;
  bdg.innerHTML = labelHtml;
  ind.appendChild(bdg);
  col.appendChild(ind);
}

// In-memory session cache — avoids redundant server round-trips within one page
// load. DB (Supabase via /api/route) is the sole persistent store; no localStorage.
const _routeMemCache = new Map();

// Abortable sleep — rejects with AbortError if signal fires during the wait.
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
  });
}

// Counts DB-miss API calls in the current renderTravelTimes pass —
// used to stagger GraphHopper queries so we don't blow the rate limit.
let _routeCallCount = 0;
const ROUTE_STAGGER_MS = 125; // 40 misses × 125 ms ≈ 5 s

async function getDrivingInfo(from, to, signal) {
  const key = routeKey(from, to);

  // 1. In-memory hit (same page session, no network)
  if (_routeMemCache.has(key)) return _routeMemCache.get(key);

  // 2. Stagger before hitting the server so GraphHopper isn't flooded.
  //    (Server returns instantly for DB-cached routes; delay only matters for misses.)
  const delay = _routeCallCount++ * ROUTE_STAGGER_MS;
  if (delay > 0) {
    try { await sleep(delay, signal); } catch { return null; }
  }
  if (signal?.aborted) return null;

  // 3. Ask the server — it checks Supabase first, then GraphHopper on a miss,
  //    and writes the result back to Supabase before responding.
  try {
    const url = `${API_BASE}/api/route?fromLat=${from.lat}&fromLng=${from.lng}&toLat=${to.lat}&toLng=${to.lng}`;
    const res  = await fetch(url, { signal });
    if (!res.ok) return null;
    const data = await res.json();
    _routeMemCache.set(key, data);
    return data;
  } catch (err) {
    if (err.name === 'AbortError') return null;
    return null; // no fallback — show nothing rather than a wrong approximation
  }
}

let _travelAbort = null;

function routeKey(from, to) {
  return `${from.lat.toFixed(5)},${from.lng.toFixed(5)}->${to.lat.toFixed(5)},${to.lng.toFixed(5)}`;
}

// Render travel time indicators for back-to-back events on each day.
// "Back-to-back" = event B starts within 30 min of event A ending.
// Collect every route key needed across all days (grid + agenda both call this),
// then fetch all DB-cached ones in a single round-trip. Only true misses (not in
// DB) fall through to per-call GraphHopper lookups, staggered by getDrivingInfo.
async function prefetchAllRouteKeys(signal) {
  const n = getDayCount();
  const neededKeys = new Set();

  for (let day = 1; day <= n; day++) {
    const home = showHomeTravel ? getHomeForDay(day) : null;
    const dayEvents = dayTravelItems(day);
    const { pairs, homeBefore, homeAfter } = computeTravelPairs(dayEvents, home);

    for (const { a, b } of pairs) neededKeys.add(routeKey(a.location, b.location));
    for (const evt of homeBefore) neededKeys.add(routeKey(home, evt.location));
    for (const evt of homeAfter)  neededKeys.add(routeKey(evt.location, home));
  }

  const uncachedKeys = [...neededKeys].filter(k => !_routeMemCache.has(k));
  if (uncachedKeys.length === 0) return;

  try {
    const res = await fetch(`${API_BASE}/api/routes/bulk`, {
      method: 'POST',
      headers: apiHeaders(),
      body: JSON.stringify({ keys: uncachedKeys }),
      signal,
    });
    if (res.ok) {
      const { results } = await res.json();
      for (const [key, val] of Object.entries(results)) _routeMemCache.set(key, val);
      console.log(`[bulk] pre-warmed ${Object.keys(results).length}/${uncachedKeys.length} routes from DB`);
    }
  } catch (err) {
    // non-fatal (including AbortError) — individual getDrivingInfo calls still work
  }
}

async function renderTravelTimes() {
  if (_travelAbort) _travelAbort.abort();
  _travelAbort = new AbortController();
  const signal = _travelAbort.signal;
  _routeCallCount = 0; // reset stagger counter for this render pass

  const n = getDayCount();
  if (n === 0) return;

  await prefetchAllRouteKeys(signal);
  if (signal.aborted) return;

  for (let day = 1; day <= n; day++) {
    if (signal.aborted) return;
    const col = daysArea.querySelector(`.day-col[data-day="${day}"]`);
    if (!col) continue;

    // Inject flight virtual events for home-travel distance calculation.
    // Arrival flights  → virtual event at arrival airport (→ show airport→home pill).
    // Departure flights → virtual event at departure airport (→ show home→airport pill).
    const dayEvents = dayTravelItems(day);
    const home = showHomeTravel ? getHomeForDay(day) : null;
    const { pairs, homeBefore, homeAfter } = computeTravelPairs(dayEvents, home);

    for (const { a, b } of pairs) {
      if (signal.aborted) return;
      const aEndHour = a.hour + (a.duration ?? 1);

      const info = await getDrivingInfo(a.location, b.location, signal);
      if (!info) continue;

      const { driveMin, walkMin } = info;
      if (walkMin < 1) continue;

      const showWalk = walkMin <= 25;
      const isWarn   = walkMin > 10;
      const label    = showWalk
        ? `${icon('walk', 12)} ${walkMin}m · ${icon('car', 12)} ${driveMin}m`
        : `${icon('car', 12)} ${driveMin}m`;

      const midOffset = aEndHour - START_HOUR;

      const existingKey = `travel-${a.id}-${b.id}`;
      col.querySelector(`[data-travel-key="${existingKey}"]`)?.remove();

      const indicator = document.createElement('div');
      indicator.className = 'travel-indicator';
      indicator.dataset.travelKey = existingKey;
      indicator.style.top = `calc(var(--day-header-h) + ${midOffset} * var(--hour-height) - 10px)`;
      if ((a.duration ?? 1) < 1 || (b.duration ?? 1) < 1) indicator.dataset.compact = '1';
      matchCardHorizPos(indicator, col, a.id);

      const badge = document.createElement('span');
      badge.className = `travel-badge${isWarn ? ' travel-badge-warn' : ''}`;
      badge.innerHTML = label;
      indicator.appendChild(badge);
      col.appendChild(indicator);
    }

    // ── Home distance indicators ──────────────────────────────────────────
    // homeBefore: events not back-to-back with a predecessor → show home → event.
    // homeAfter:  events not back-to-back with a successor   → show event → home.
    if (!home) continue;

    for (const evt of homeBefore) {
      if (signal.aborted) return;
      const info = await getDrivingInfo(home, evt.location, signal);
      if (info && !signal.aborted) {
        const { driveMin, walkMin } = info;
        if (walkMin >= 1) {
          const label = walkMin <= 25
            ? `${icon('home', 12)}→ ${icon('walk', 12)} ${walkMin}m · ${icon('car', 12)} ${driveMin}m`
            : `${icon('home', 12)}→ ${icon('car', 12)} ${driveMin}m`;
          makeHomeTravelIndicator(col, `home-to-${evt.id}`, evt.hour - START_HOUR, label, walkMin > 10, evt.id);
        }
      }
    }

    for (const evt of homeAfter) {
      if (signal.aborted) return;
      const info = await getDrivingInfo(evt.location, home, signal);
      if (info && !signal.aborted) {
        const { driveMin, walkMin } = info;
        if (walkMin >= 1) {
          const label = walkMin <= 25
            ? `${icon('walk', 12)} ${walkMin}m · ${icon('car', 12)} ${driveMin}m →${icon('home', 12)}`
            : `${icon('car', 12)} ${driveMin}m →${icon('home', 12)}`;
          // Use ?? 1 (not || 1) so duration=0 for flight arrivals places the
          // indicator right at arrival time, not 1 hour later.
          const endOffset = evt.hour + (evt.duration ?? 1) - START_HOUR;
          makeHomeTravelIndicator(col, `home-from-${evt.id}`, endOffset, label, walkMin > 10, evt.id);
        }
      }
    }
  }
}

// ── Mobile agenda view ───────────────────────────────────────────────────────
// Desktop keeps the calendar grid; phones get a day-at-a-time list instead —
// drag/resize don't work on touch, and a 24-hour grid doesn't fit a narrow screen.

function switchAgendaDay(d) {
  agendaDay = d;
  renderAgenda();
  renderAgendaTravelTimes();
}

// Swipe left/right anywhere in the agenda list to change days (no drag on mobile).
function attachAgendaSwipe(el) {
  let startX = null, startY = null;
  el.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
  }, { passive: true });
  el.addEventListener('touchend', e => {
    if (startX == null) return;
    const dx = (e.changedTouches[0]?.clientX ?? startX) - startX;
    const dy = (e.changedTouches[0]?.clientY ?? startY) - startY;
    startX = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return; // not a horizontal swipe
    const n = getDayCount();
    if (dx < 0 && agendaDay < n) switchAgendaDay(agendaDay + 1);
    else if (dx > 0 && agendaDay > 1) switchAgendaDay(agendaDay - 1);
  }, { passive: true });
}

function makeAgendaGrayRow(text) {
  const row = document.createElement('div');
  row.className = 'agenda-gray-row';
  row.textContent = text;
  return row;
}

function makeAgendaEmptyRow() {
  const row = document.createElement('div');
  row.className = 'agenda-empty-row';
  row.textContent = 'Nothing scheduled yet. Tap + to add something.';
  return row;
}

function makeAgendaEventRow(evt) {
  const el = document.createElement('div');
  el.className = 'agenda-row';
  el.dataset.travelId = evt.id;
  if (!eventMatchesView(evt)) el.classList.add('filtered-out');

  const time = document.createElement('div');
  time.className = 'agenda-row-time';
  time.textContent = `${formatHour(evt.hour)}–${formatHour(evt.hour + (evt.duration || 1))}`;
  el.appendChild(time);

  const body = document.createElement('div');
  body.className = 'agenda-row-body';

  const titleRow = document.createElement('div');
  titleRow.className = 'agenda-row-title';
  const dot = document.createElement('span');
  dot.className = `chip-dot cat-dot-${evt.category}`;
  titleRow.appendChild(dot);
  const titleText = document.createElement('span');
  titleText.textContent = evt.title;
  titleRow.appendChild(titleText);
  body.appendChild(titleRow);

  const meta = document.createElement('div');
  meta.className = 'agenda-row-meta';
  if (evt.people && evt.people.length) {
    const ppl = document.createElement('div');
    ppl.className = 'event-people-initials';
    evt.people.forEach(p => {
      const init = document.createElement('div');
      init.className = 'person-initial';
      init.style.background = getPersonColor(p);
      init.textContent = getPersonName(p)[0].toUpperCase();
      init.title = getPersonName(p);
      ppl.appendChild(init);
    });
    meta.appendChild(ppl);
  }
  if (evt.hasReservation) {
    const res = document.createElement('span');
    res.className = 'event-has-res';
    res.textContent = 'RES';
    meta.appendChild(res);
  }
  if (evt.location?.lat != null) {
    const pin = document.createElement('span');
    pin.className = 'pin-mark';
    pin.innerHTML = icon('pin', 12);
    meta.appendChild(pin);
  }
  if (evt.placeInfo?.hours?.periods?.length && evt.day != null && state.startDate) {
    const base = parseLocalDate(state.startDate);
    base.setDate(base.getDate() + evt.day - 1);
    const status = hoursStatusAt(evt.placeInfo.hours.periods, base.getDay(), evt.hour);
    if (!status.open) {
      const badge = document.createElement('span');
      badge.className = 'evt-closed-badge';
      badge.textContent = status.closedToday ? 'Closed today' : 'Closed';
      meta.appendChild(badge);
    }
  }
  if (meta.children.length) body.appendChild(meta);

  el.appendChild(body);
  el.addEventListener('click', () => openModal(evt.id));
  return el;
}

function makeAgendaFlightRow(f, info) {
  const el = document.createElement('div');
  el.className = 'agenda-row agenda-row-flight';
  el.dataset.travelId = isTripDeparture(f) ? `__flight_dep_${f.id}` : `__flight_${f.id}`;

  const time = document.createElement('div');
  time.className = 'agenda-row-time';
  time.textContent = `${formatHour(info.cardStart)}–${formatHour(info.cardEnd)}`;
  el.appendChild(time);

  const body = document.createElement('div');
  body.className = 'agenda-row-body';

  let titleText = f.number;
  if (info.clampedStart && f.departure?.iata) {
    titleText += flightFromSuffix(f);
  }
  const titleRow = document.createElement('div');
  titleRow.className = 'agenda-row-title';
  titleRow.innerHTML = `${icon('plane', 14)}<span>${escHtml(titleText)}</span>`;
  body.appendChild(titleRow);

  const meta = document.createElement('div');
  meta.className = 'agenda-row-meta';
  meta.textContent = `${f.departure.iata} → ${f.arrival.iata}`;
  body.appendChild(meta);

  el.appendChild(body);
  el.addEventListener('click', () => openFlightModal(f.id));
  return el;
}

function makeAgendaUntimedChip(evt) {
  const chip = document.createElement('div');
  chip.className = `event-chip${eventMatchesView(evt) ? '' : ' dimmed'}`;
  const dot = document.createElement('span');
  dot.className = `chip-dot cat-dot-${evt.category}`;
  chip.appendChild(dot);
  chip.appendChild(document.createTextNode(evt.title));
  chip.addEventListener('click', () => openModal(evt.id));
  return chip;
}

function renderAgenda() {
  agendaView.innerHTML = '';
  const n = getDayCount();
  if (n === 0) {
    const empty = document.createElement('div');
    empty.className = 'agenda-empty-row';
    empty.textContent = 'Set a date range above to get started.';
    agendaView.appendChild(empty);
    return;
  }

  // ── Day switcher ──
  const switcher = document.createElement('div');
  switcher.className = 'agenda-day-switcher';
  for (let d = 1; d <= n; d++) {
    const lbl = getDayLabel(d);
    const btn = document.createElement('button');
    btn.className = `map-day-btn${agendaDay === d ? ' active' : ''}`;
    btn.textContent = `${lbl.dow} ${lbl.date}`;
    btn.addEventListener('click', () => switchAgendaDay(d));
    switcher.appendChild(btn);
  }
  agendaView.appendChild(switcher);

  const scroll = document.createElement('div');
  scroll.className = 'agenda-scroll';
  attachAgendaSwipe(scroll);
  agendaView.appendChild(scroll);

  const list = document.createElement('div');
  list.className = 'agenda-list';
  scroll.appendChild(list);

  const timedEvents = state.events.filter(e => e.day === agendaDay && e.hour != null);
  const flights = (state.flights || [])
    .filter(f => flightMatchesView(f))
    .map(f => ({ f, info: flightRenderInfo(f) }))
    .filter(x => x.info && x.info.day === agendaDay);

  // Leading grayout — inbound flights not yet landed cover 0..arrival
  flights
    .filter(x => !isTripDeparture(x.f))
    .forEach(() => list.appendChild(makeAgendaGrayRow(`Not in ${tripLabel()} yet`)));

  const rows = [
    ...timedEvents.map(evt => ({ type: 'event', evt, hour: evt.hour })),
    ...flights.map(({ f, info }) => ({ type: 'flight', f, info, hour: info.cardStart })),
  ].sort((a, b) => a.hour - b.hour);

  if (rows.length === 0 && flights.length === 0) list.appendChild(makeAgendaEmptyRow());

  rows.forEach(row => {
    list.appendChild(row.type === 'flight' ? makeAgendaFlightRow(row.f, row.info) : makeAgendaEventRow(row.evt));
  });

  // Trailing grayout — outbound flights already gone cover departure..end of day
  flights
    .filter(x => isTripDeparture(x.f))
    .forEach(() => list.appendChild(makeAgendaGrayRow(`Left ${tripLabel()}`)));

  // ── Untimed "sometime today" section ──
  const untimed = state.events.filter(e => e.day === agendaDay && e.hour == null);
  if (untimed.length) {
    const header = document.createElement('div');
    header.className = 'agenda-section-header';
    header.textContent = 'Sometime today';
    list.appendChild(header);
    const pool = document.createElement('div');
    pool.className = 'agenda-untimed-pool';
    untimed.forEach(evt => pool.appendChild(makeAgendaUntimedChip(evt)));
    list.appendChild(pool);
  }

  // ── Add-event FAB ──
  const fab = document.createElement('button');
  fab.className = 'agenda-fab';
  fab.innerHTML = icon('plus', 24);
  fab.setAttribute('aria-label', 'Add event');
  fab.title = 'Add event';
  fab.addEventListener('click', () => openModal(null, { day: agendaDay }));
  agendaView.appendChild(fab);
}

let _agendaTravelAbort = null;

// Fetch driving-time labels for the day's travel pills and splice them into the
// already-rendered row list. Split from renderAgenda() so day switches paint
// immediately and pills fill in as they resolve, same as the desktop grid.
async function renderAgendaTravelTimes() {
  if (_agendaTravelAbort) _agendaTravelAbort.abort();
  _agendaTravelAbort = new AbortController();
  const signal = _agendaTravelAbort.signal;
  const day = agendaDay;

  await prefetchAllRouteKeys(signal);
  if (signal.aborted || day !== agendaDay) return;

  const list = agendaView.querySelector('.agenda-list');
  if (!list) return;

  const dayEvents = dayTravelItems(day);
  const home = showHomeTravel ? getHomeForDay(day) : null;
  const { pairs, homeBefore, homeAfter } = computeTravelPairs(dayEvents, home);

  const makePillEl = (info, extraClass, label) => {
    const isWarn = info.walkMin > 10;
    const row = document.createElement('div');
    row.className = `agenda-travel-pill${extraClass ? ' ' + extraClass : ''}`;
    const badge = document.createElement('span');
    badge.className = `travel-badge${extraClass ? ' travel-badge-home' : ''}${isWarn ? ' travel-badge-warn' : ''}`;
    badge.innerHTML = label;
    row.appendChild(badge);
    return row;
  };

  for (const { a, b } of pairs) {
    if (signal.aborted || day !== agendaDay) return;
    const info = await getDrivingInfo(a.location, b.location, signal);
    if (!info || info.walkMin < 1) continue;
    const rowA = list.querySelector(`[data-travel-id="${a.id}"]`);
    if (!rowA) continue;
    const label = info.walkMin <= 25 ? `${icon('walk', 12)} ${info.walkMin}m · ${icon('car', 12)} ${info.driveMin}m` : `${icon('car', 12)} ${info.driveMin}m`;
    rowA.insertAdjacentElement('afterend', makePillEl(info, '', label));
  }

  for (const evt of homeBefore) {
    if (signal.aborted || day !== agendaDay) return;
    const info = await getDrivingInfo(home, evt.location, signal);
    if (!info || info.walkMin < 1) continue;
    const row = list.querySelector(`[data-travel-id="${evt.id}"]`);
    if (!row) continue;
    const label = info.walkMin <= 25 ? `${icon('home', 12)}→ ${icon('walk', 12)} ${info.walkMin}m · ${icon('car', 12)} ${info.driveMin}m` : `${icon('home', 12)}→ ${icon('car', 12)} ${info.driveMin}m`;
    row.insertAdjacentElement('beforebegin', makePillEl(info, 'agenda-travel-pill-home', label));
  }

  for (const evt of homeAfter) {
    if (signal.aborted || day !== agendaDay) return;
    const info = await getDrivingInfo(evt.location, home, signal);
    if (!info || info.walkMin < 1) continue;
    const row = list.querySelector(`[data-travel-id="${evt.id}"]`);
    if (!row) continue;
    const label = info.walkMin <= 25 ? `${icon('walk', 12)} ${info.walkMin}m · ${icon('car', 12)} ${info.driveMin}m →${icon('home', 12)}` : `${icon('car', 12)} ${info.driveMin}m →${icon('home', 12)}`;
    row.insertAdjacentElement('afterend', makePillEl(info, 'agenda-travel-pill-home', label));
  }
}

// ── Click empty cell ──────────────────────────────────────────────────────────

function onCellClick(e) {
  if (e.target !== e.currentTarget || suppressClick) return;
  openModal(null, { day: parseInt(e.currentTarget.dataset.day), hour: parseInt(e.currentTarget.dataset.hour) });
}

// ── View filter ───────────────────────────────────────────────────────────────

function renderFilterBar() {
  // Reset viewFilter if person was removed
  if (viewFilter !== 'all' && !(state.people || []).some(p => p.id === viewFilter)) {
    viewFilter = 'all';
  }
  const container = document.querySelector('.view-filters');
  container.innerHTML = '';

  const items = [{ id: 'all', name: 'All' }, ...(state.people || [])];
  for (const item of items) {
    const btn = document.createElement('button');
    btn.className = `filter-btn${viewFilter === item.id ? ' active' : ''}`;
    btn.dataset.view = item.id;
    btn.textContent = item.name;
    if (item.color) {
      const dot = document.createElement('span');
      dot.className = 'who-dot';
      dot.style.background = item.color;
      btn.prepend(dot);
    }
    btn.addEventListener('click', () => {
      viewFilter = item.id;
      container.querySelectorAll('.filter-btn').forEach(b => b.classList.toggle('active', b === btn));
      render();
    });
    container.appendChild(btn);
  }
}

// ── People chips ──────────────────────────────────────────────────────────────

// Renders people chips into container; selectedClass is 'selected' (events) or 'active' (flights).
function renderPeopleChips(containerId, selectedIds = [], selectedClass = 'selected') {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.innerHTML = '';
  const people = state.people || [];
  if (!people.length) {
    const hint = document.createElement('span');
    hint.className = 'no-people-hint';
    hint.textContent = 'No people yet. Add them with the people button up top.';
    container.appendChild(hint);
    return;
  }
  for (const p of people) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'person-chip';
    chip.dataset.person = p.id;
    chip.textContent = p.name;
    chip.style.setProperty('--chip-color', p.color || '#64748b');
    if (selectedIds.includes(p.id)) chip.classList.add(selectedClass);
    chip.addEventListener('click', () => chip.classList.toggle(selectedClass));
    container.appendChild(chip);
  }
}

// ── Tab switching ─────────────────────────────────────────────────────────────

const whereView = document.getElementById('where-view');
const whenView  = document.getElementById('when-view');

// What bounces in when you arrive on each tab.
const ARRIVALS = {
  calendar: '#calendar-view .day-head, #calendar-view .event-card, #calendar-view .agenda-row',
  where:    '#where-view .meet-panel > *',
  when:     '#when-view .month-card, #when-view .month-tile, #when-view .meet-panel > *',
  map:      '#map-day-strip > *',
};
let arrivedOn = null;

function setTab(tab) {
  if (!tabAllowed(tab)) tab = firstAllowedTab(); // a tab this trip doesn't use
  activeTab = tab;
  tabBtns.forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  moveSegThumb(document.querySelector('.header-tabs'));

  const meeting = tab === 'where' || tab === 'when';
  calendarView.classList.toggle('hidden', tab !== 'calendar');
  mapView.classList.toggle('hidden',      tab !== 'map');
  whereView.classList.toggle('hidden',    tab !== 'where');
  whenView.classList.toggle('hidden',     tab !== 'when');
  document.getElementById('filter-bar').classList.toggle('hidden', meeting);
  btnAddEvent.classList.toggle('hidden', meeting);
  btnAddFlight.classList.toggle('hidden', meeting);
  mapLegend.classList.toggle('hidden',         tab !== 'map');
  calZoomControl.classList.toggle('hidden',    tab !== 'calendar' || isMobile());
  btnHomeTravelCtrl.classList.toggle('hidden', tab !== 'calendar');
  Meet.setActive(meeting ? tab : null);

  if (tab === 'map') {
    // Leaflet needs the container visible before init
    setTimeout(() => { initMap(); leafletMap.invalidateSize(); render(); }, 50);
  } else {
    render();
    if (tab === 'calendar' && !isMobile()) scrollToHour(17);
  }
  if (arrivedOn !== tab) Motion.enter(ARRIVALS[tab]);
  arrivedOn = tab;
}

tabBtns.forEach(btn => btn.addEventListener('click', () => setTab(btn.dataset.tab)));

// ── Map day strip ─────────────────────────────────────────────────────────────

function renderMapDayStrip() {
  mapDayStrip.innerHTML = '';
  const n = getDayCount();

  // Always show "All" button
  const allBtn = document.createElement('button');
  allBtn.className   = `map-day-btn${mapDayFilter === null ? ' active' : ''}`;
  allBtn.textContent = 'All';
  allBtn.addEventListener('click', () => { mapDayFilter = null; renderMapDayStrip(); renderMap(); });
  mapDayStrip.appendChild(allBtn);

  if (n === 0) return;

  for (let d = 1; d <= n; d++) {
    const lbl = getDayLabel(d);
    const btn = document.createElement('button');
    btn.className   = `map-day-btn${mapDayFilter === d ? ' active' : ''}`;
    btn.textContent = lbl.date ? `${lbl.dow} ${lbl.date}` : `Day ${d}`;
    btn.dataset.day = d;
    btn.addEventListener('click', () => { mapDayFilter = d; renderMapDayStrip(); renderMap(); });
    mapDayStrip.appendChild(btn);
  }
}

// ── Map ───────────────────────────────────────────────────────────────────────

// Basemap: OpenFreeMap vector tiles (no key, no account), drawn by MapLibre
// inside Leaflet so markers and popups stay as they are.
const MAP_STYLE = theme => `https://tiles.openfreemap.org/styles/${theme}`;
const MAP_ATTR  = '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://openmaptiles.org">OpenMapTiles</a> Data from <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>';
const MAPLIBRE  = 'https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.2/dist/maplibre-gl';
const MAPLIBRE_LEAFLET = 'https://cdn.jsdelivr.net/npm/@maplibre/maplibre-gl-leaflet@0.1.4/leaflet-maplibre-gl.js';

// Center priority: destination coords → home coords → world view.
function defaultMapView() {
  if (state.destination?.lat != null) return { center: [state.destination.lat, state.destination.lng], zoom: state.destination.zoom || 14 };
  const home1 = getHomeForDay(1);
  if (home1)        return { center: [home1.lat, home1.lng], zoom: 14 };
  return { center: [20, 0], zoom: 2 };
}

function initMap() {
  if (leafletMap) return;
  const { center, zoom } = defaultMapView();
  leafletMap = L.map('leaflet-map', {
    center, zoom,
    zoomControl: true,
    maxZoom: 19,
  });
  addBasemap();
}

const loadScript = src => new Promise((resolve, reject) => {
  const tag = document.createElement('script');
  tag.src = src; tag.onload = resolve; tag.onerror = reject;
  document.head.appendChild(tag);
});

// Loaded on the first visit to Map; markers don't wait for it.
async function addBasemap() {
  try {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = `${MAPLIBRE}.css`;
    document.head.appendChild(css);
    await loadScript(`${MAPLIBRE}.js`);
    await loadScript(MAPLIBRE_LEAFLET);
    mapTileLayer = L.maplibreGL({ style: MAP_STYLE(isDark ? 'dark' : 'positron') }).addTo(leafletMap);
    leafletMap.attributionControl.addAttribution(MAP_ATTR);
  } catch (err) {
    // no WebGL, or the library didn't load: plain OpenStreetMap tiles
    console.warn('vector basemap unavailable', err);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 19,
    }).addTo(leafletMap);
  }
}

function swapMapTiles() {
  mapTileLayer?.getMaplibreMap()?.setStyle(MAP_STYLE(isDark ? 'dark' : 'positron'));
}

function renderMap() {
  if (!leafletMap) return;

  mapMarkers.forEach(m => m.remove());
  mapMarkers = [];

  // Home marker — show per-day home if a day is filtered, else default
  const homeForMap = getHomeForDay(mapDayFilter ?? 1);
  if (homeForMap?.lat != null) {
    const homeIcon = L.divIcon({
      html: `<div class="home-marker-icon">${icon('home', 14)}</div>`,
      className: '',
      iconSize:   [32, 32],
      iconAnchor: [16, 16],
      popupAnchor:[0, -18],
    });
    const hm = L.marker([homeForMap.lat, homeForMap.lng], { icon: homeIcon });
    hm.bindPopup(`
      <div class="map-popup-title">Home Base</div>
      <div class="map-popup-meta">${escHtml(homeForMap.address || '')}</div>
    `);
    hm.addTo(leafletMap);
    mapMarkers.push(hm);
  }

  // Event markers
  const eventsWithCoords = state.events
    .filter(e =>
      e.location?.lat != null && e.location?.lng != null &&
      eventMatchesView(e) &&
      (mapDayFilter === null || e.day === mapDayFilter)
    )
    .sort((a, b) => {
      const dayA = a.day ?? Infinity;
      const dayB = b.day ?? Infinity;
      if (dayA !== dayB) return dayA - dayB;
      return (a.hour ?? Infinity) - (b.hour ?? Infinity);
    });

  eventsWithCoords.forEach((evt, idx) => {
    const color  = CAT_COLOR[evt.category] || CAT_COLOR.other;
    const num    = idx + 1;
    const pinIcon = L.divIcon({
      html: `<div style="width:26px;height:26px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:#fff">${num}</div>`,
      className: '',
      iconSize:   [26, 26],
      iconAnchor: [13, 13],
      popupAnchor:[0, -16],
    });
    const marker = L.marker([evt.location.lat, evt.location.lng], { icon: pinIcon });

    const dayLbl  = evt.day != null ? getDayLabel(evt.day) : null;
    const dayStr  = dayLbl ? `Day ${dayLbl.num} · ${dayLbl.dow} ${dayLbl.date}` : 'Unscheduled';
    const timeStr = evt.hour != null ? formatHour(evt.hour) : '';
    const people  = (evt.people || []).map(p => getPersonName(p)).join(', ');

    marker.bindPopup(`
      <div class="map-popup-title"><span class="map-popup-num">${num}.</span> ${escHtml(evt.title)}</div>
      <div class="map-popup-meta">
        ${dayStr}${timeStr ? ' · ' + timeStr : ''}<br>
        ${CAT_LABEL[evt.category] || evt.category}
        ${people ? '<br>' + people : ''}
        ${evt.location.address ? '<br><em>' + escHtml(evt.location.address) + '</em>' : ''}
      </div>
    `);

    marker.addTo(leafletMap);
    mapMarkers.push(marker);
  });

  // ── Flight airport markers ──────────────────────────────────────────────────
  (state.flights || []).forEach(f => {
    if (!flightMatchesView(f)) return;
    const fDay = flightRenderInfo(f)?.day ?? null;
    if (mapDayFilter !== null && fDay !== mapDayFilter) return;

    const departing = isTripDeparture(f);

    // Only show the trip-destination airport: departure airport for outbound, arrival for inbound.
    // This keeps origin airports off the map since the trip isn't there.
    const pts = [];
    if (departing && f.departure?.lat != null)
      pts.push({ airport: f.departure, label: `Departs ${f.departure.iata}` });
    else if (!departing && f.arrival?.lat != null)
      pts.push({ airport: f.arrival, label: `Arrives ${f.arrival.iata}` });

    pts.forEach(({ airport, label }) => {
      const planeIcon = L.divIcon({
        html: `<div style="width:28px;height:28px;border-radius:50%;background:#475569;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;color:#fff">${icon('plane', 14)}</div>`,
        className: '',
        iconSize:   [28, 28],
        iconAnchor: [14, 14],
        popupAnchor:[0, -17],
      });
      const m = L.marker([airport.lat, airport.lng], { icon: planeIcon });
      m.isAirport = true;
      const dayLbl = fDay != null ? getDayLabel(fDay) : null;
      const dayStr = dayLbl ? `Day ${dayLbl.num} · ${dayLbl.dow} ${dayLbl.date}` : '';
      const people = (f.people || []).map(p => getPersonName(p)).join(', ');
      m.bindPopup(`
        <div class="map-popup-title">${label}</div>
        <div class="map-popup-meta">
          ${f.number}${dayStr ? ' · ' + dayStr : ''}
          ${people ? '<br>' + people : ''}
        </div>
      `);
      m.addTo(leafletMap);
      mapMarkers.push(m);
    });
  });

  const hasAnyMarker = mapMarkers.length > 0;
  mapNoCoordsEl.classList.toggle('hidden', hasAnyMarker);

  if (hasAnyMarker) {
    // Zoom to where the plans are. A far-off airport would zoom the map out to
    // a continent, so airports only count when there is nothing else.
    const places = mapMarkers.filter(m => !m.isAirport);
    const group = L.featureGroup(places.length ? places : mapMarkers);
    leafletMap.fitBounds(group.getBounds().pad(0.15), { maxZoom: 15 });
  } else {
    // No home, no events: fall back to destination → home → world view
    const { center, zoom } = defaultMapView();
    leafletMap.setView(center, zoom);
  }
}

// ── Geocoding ─────────────────────────────────────────────────────────────────

// Try to extract lat/lng from a Google Maps URL or page source string.
function parseGoogleMapsUrl(str) {
  if (!str) return null;
  let m;
  // @lat,lng,zoom  (standard place URL)
  m = str.match(/@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/);
  if (m) return { lat: parseFloat(m[1]), lng: parseFloat(m[2]) };
  // !3d{lat}!4d{lng}  (Google data encoding in share links)
  m = str.match(/!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/);
  if (m) return { lat: parseFloat(m[1]), lng: parseFloat(m[2]) };
  // ?ll=lat,lng
  m = str.match(/[?&]ll=(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/);
  if (m) return { lat: parseFloat(m[1]), lng: parseFloat(m[2]) };
  // ?q=lat,lng
  m = str.match(/[?&]q=(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/);
  if (m) return { lat: parseFloat(m[1]), lng: parseFloat(m[2]) };
  return null;
}

// Resolve coordinates from any Google Maps URL, including short links.
// Short links (maps.app.goo.gl) are expanded server-side to avoid CORS issues.
async function resolveGoogleMapsCoords(url) {
  if (!url) return null;

  // Non-short URL: parse coordinates directly from the URL string
  if (!/goo\.gl|maps\.app\.goo\.gl/i.test(url)) {
    return parseGoogleMapsUrl(url);
  }

  // Short URL — ask the server to expand it
  try {
    console.log(`[resolveCoords] expanding short URL via server: ${url}`);
    const res  = await fetch(`${API_BASE}/api/resolve-url?url=${encodeURIComponent(url)}`);
    const data = await res.json();
    if (!res.ok) { console.warn('[resolveCoords] server error:', data); return null; }
    console.log(`[resolveCoords] resolved:`, data);
    return { lat: data.lat, lng: data.lng };
  } catch (err) {
    console.error('[resolveCoords] fetch failed:', err);
    return null;
  }
}

// Geocode a free-text address via the server (Google Geocoding API).
async function geocodeAddress(text) {
  console.log(`[geocode] "${text}"`);
  try {
    const res  = await fetch(`${API_BASE}/api/geocode?address=${encodeURIComponent(text)}`);
    console.log(`[geocode] status: ${res.status}`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      console.warn(`[geocode] server error:`, err);
      return null;
    }
    const data = await res.json();
    console.log(`[geocode] result:`, data);
    return { lat: data.lat, lng: data.lng, address: data.formattedAddress };
  } catch (err) {
    console.error(`[geocode] fetch failed:`, err);
    return null;
  }
}

async function resolvePlace(val) {
  if (!val) return;
  locStatus.className   = 'location-status info';
  currentLocationData   = null;

  try {
    if (isGoogleMapsUrl(val)) {
      // For Maps URLs, the backend returns name + coords + hours.
      // fetchAndShowPlaceInfo sets currentPlaceInfo and calls renderPlaceInfoPanel.
      locStatus.textContent = 'Looking up place…';
      await fetchAndShowPlaceInfo(val);
      if (currentPlaceInfo?.lat != null) {
        currentLocationData = { lat: currentPlaceInfo.lat, lng: currentPlaceInfo.lng, address: currentPlaceInfo.address };
        locStatus.className   = 'location-status ok';
        locStatus.textContent = currentPlaceInfo.name;
      } else if (!currentPlaceInfo) {
        locStatus.className   = 'location-status err';
        locStatus.textContent = 'Place not found. Try the full Google Maps URL.';
      }
    } else {
      // Plain address — geocode via Nominatim
      locStatus.textContent = 'Geocoding…';
      console.log(`[resolvePlace] geocoding address: "${val}"`);
      const result = await geocodeAddress(val);
      if (result) {
        console.log(`[resolvePlace] geocode success:`, result);
        currentLocationData = { ...result, address: val };
        locStatus.className   = 'location-status ok';
        locStatus.textContent = `Found: ${result.lat.toFixed(5)}, ${result.lng.toFixed(5)}`;
      } else {
        console.warn(`[resolvePlace] geocode returned null for "${val}"`);
        locStatus.className   = 'location-status err';
        locStatus.textContent = 'Location not found. Try a more specific address.';
      }
      currentPlaceInfo = null;
      placeInfoEl.classList.add('hidden');
    }
  } catch (err) {
    console.error(`[resolvePlace] unexpected error:`, err);
    currentLocationData = null;
    locStatus.className   = 'location-status err';
    locStatus.textContent = 'Lookup failed. Check your connection.';
  }
}

// ── Place info (Google Maps → hours/rating via backend) ───────────────────────

function isGoogleMapsUrl(str) {
  return /google\.com\/maps|maps\.app\.goo\.gl|goo\.gl\/maps/i.test(str);
}

// Given Google Places periods and a JS day-of-week (0=Sun) + hour (int),
// return { open: bool, closedToday: bool, closesAt: "HH:MM" | null, opensAt: "HH:MM" | null }
function hoursStatusAt(periods, dowJS, hour) {
  for (const p of periods) {
    if (p.open.day !== dowJS) continue;
    const openH = parseInt(p.open.time.slice(0, 2), 10);
    const openM = parseInt(p.open.time.slice(2, 4), 10);
    let closeH, closeM;
    if (!p.close) {
      closeH = 24; closeM = 0;
    } else if (p.close.day !== p.open.day) {
      // Closes after midnight (next calendar day) — add 24 so comparison works
      // e.g. close.time "0200" → closeH = 26, meaning 2 AM next day
      closeH = parseInt(p.close.time.slice(0, 2), 10) + 24;
      closeM = parseInt(p.close.time.slice(2, 4), 10);
    } else {
      closeH = parseInt(p.close.time.slice(0, 2), 10);
      closeM = parseInt(p.close.time.slice(2, 4), 10);
    }
    if (hour * 60 >= openH * 60 + openM && hour * 60 < closeH * 60 + closeM) {
      // For display, unwrap the +24 offset back to real clock hour
      const displayH = p.close ? (closeH >= 24 ? closeH - 24 : closeH) : null;
      return { open: true, closedToday: false, closesAt: displayH != null ? formatHour(displayH) : null };
    }
  }
  // Find next open window to report "opens at"
  const todayPeriods = periods.filter(p => p.open.day === dowJS);
  if (todayPeriods.length) {
    const next = todayPeriods.sort((a, b) => parseInt(a.open.time) - parseInt(b.open.time))[0];
    const oh = parseInt(next.open.time.slice(0, 2), 10);
    return { open: false, closedToday: false, opensAt: formatHour(oh) };
  }
  return { open: false, closedToday: true, opensAt: null };
}

let currentPlaceInfo = null; // set when a Maps link is resolved in the modal
let _placeDebounce   = null;

async function fetchAndShowPlaceInfo(url) {
  if (!isGoogleMapsUrl(url)) {
    placeInfoEl.classList.add('hidden');
    currentPlaceInfo = null;
    return;
  }

  placeInfoEl.className = 'place-info loading';

  try {
    const res  = await fetch(`${API_BASE}/api/place?url=${encodeURIComponent(url)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    currentPlaceInfo = data;
    // If backend returned geometry, use it as the authoritative location
    if (data.lat != null && data.lng != null) {
      currentLocationData = { lat: data.lat, lng: data.lng, address: data.address };
    }
    renderPlaceInfoPanel();
  } catch (err) {
    currentPlaceInfo = null;
    placeInfoEl.className = 'place-info';
    placeInfoEl.innerHTML = `<span style="color:var(--text-muted);font-style:italic;">⚠️ ${escHtml(err.message)}</span>`;
  }
}

// Re-render the place info panel — called on fetch completion AND when day/time selects change
function renderPlaceInfoPanel() {
  if (!currentPlaceInfo) { placeInfoEl.classList.add('hidden'); return; }

  const info = currentPlaceInfo;
  placeInfoEl.className = 'place-info';

  const ratingHtml = info.rating     != null ? `⭐ ${info.rating}` : '';
  const priceHtml  = info.priceLevel != null ? '$'.repeat(info.priceLevel) : '';
  const metaParts  = [ratingHtml, priceHtml].filter(Boolean).join(' · ');

  // ── Hours for the selected day ──
  let todayHoursHtml = '';
  let warningHtml    = '';
  let weekdayIdx     = null;

  const dayVal  = evtDay.value !== '' ? parseInt(evtDay.value, 10) : null;
  const hourVal = timeInputToHour(evtTime.value);

  if (info.hours?.weekdayText?.length && dayVal != null && state.startDate) {
    const base = parseLocalDate(state.startDate);
    base.setDate(base.getDate() + dayVal - 1);
    const dow   = base.getDay(); // 0=Sun
    weekdayIdx  = (dow + 6) % 7; // weekday_text is Mon-indexed

    const dayHoursText = info.hours.weekdayText[weekdayIdx] ?? '';
    const hoursOnly    = dayHoursText.replace(/^[^:]+:\s*/, '');
    todayHoursHtml = `<div class="place-hours-day">${escHtml(hoursOnly)}</div>`;

    if (hourVal != null && info.hours.periods?.length) {
      const status = hoursStatusAt(info.hours.periods, dow, hourVal);
      if (!status.open) {
        const hint = status.opensAt ? ` (opens ${status.opensAt})` : '';
        const msg  = status.closedToday ? 'Closed today' : `Closed at this time${hint}`;
        warningHtml = `<div class="place-hours-warn">⚠️ ${escHtml(msg)}</div>`;
      } else {
        const dur       = parseFloat(evtDuration.value) || 1;
        const endStatus = hoursStatusAt(info.hours.periods, dow, Math.floor(hourVal + dur));
        if (!endStatus.open && status.closesAt) {
          warningHtml = `<div class="place-hours-soft-warn">⚠️ May close before event ends (closes ${escHtml(status.closesAt)})</div>`;
        }
      }
    }
  }

  // ── Full week hours (collapsible) ──
  let allHoursHtml = '';
  if (info.hours?.weekdayText?.length) {
    const rows = info.hours.weekdayText.map((line, i) => {
      const isToday = i === weekdayIdx;
      return `<div class="place-hours-row${isToday ? ' place-hours-today' : ''}">${escHtml(line)}</div>`;
    }).join('');
    allHoursHtml = `
      <details class="place-hours-details">
        <summary>All hours</summary>
        <div class="place-hours-week">${rows}</div>
      </details>`;
  }

  placeInfoEl.innerHTML = `
    <div class="place-info-row">
      <span class="place-info-name">${escHtml(info.name)}</span>
      ${info.typeLabel ? `<span class="place-info-type">${escHtml(info.typeLabel)}</span>` : ''}
      ${metaParts ? `<span class="place-info-meta">${escHtml(metaParts)}</span>` : ''}
    </div>
    ${todayHoursHtml}
    ${warningHtml}
    ${allHoursHtml}
  `;
}

// Maps URLs pasted into the field are looked up straight away; a plain address is found
// when the event is saved (see locateEventPlace).
evtPlace.addEventListener('input', () => {
  placeLookupFailed = false;
  const val = evtPlace.value.trim();
  if (isGoogleMapsUrl(val)) {
    clearTimeout(_placeDebounce);
    _placeDebounce = setTimeout(() => resolvePlace(val), 600);
  } else {
    // Clear stale place info when user edits to a non-URL value
    currentPlaceInfo = null;
    placeInfoEl.classList.add('hidden');
  }
});

// Re-check hours when day or time changes (no re-fetch needed)
evtDay.addEventListener('change', renderPlaceInfoPanel);
evtTime.addEventListener('change', renderPlaceInfoPanel);
evtDuration.addEventListener('input', renderPlaceInfoPanel);
// A new event's duration follows its category until the user types their own.
let durationTouched = false;
evtDuration.addEventListener('input', () => { durationTouched = true; });
evtCategory.addEventListener('change', () => {
  if (editingId || durationTouched) return;
  evtDuration.value = DEFAULT_DURATION[evtCategory.value] ?? 1;
  renderPlaceInfoPanel();
});
document.getElementById('evt-time-clear').addEventListener('click', () => {
  evtTime.value = '';
  renderPlaceInfoPanel();
});

// ── Modal ─────────────────────────────────────────────────────────────────────

let editingId           = null;
let currentLocationData = null; // { lat, lng, address } for the typed location
let placeLookupFailed = false;  // the address couldn't be found; the next Save keeps it as text
let _modalPlaceInfo     = null; // placeInfo to persist when saving

function populateDayOptions() {
  while (evtDay.options.length > 1) evtDay.remove(1);
  const n = getDayCount();
  for (let d = 1; d <= n; d++) {
    const lbl = getDayLabel(d);
    evtDay.appendChild(new Option(`Day ${lbl.num} · ${lbl.dow} ${lbl.date}`, d));
  }
}

function openModal(id = null, prefill = {}) {
  editingId           = id;
  currentLocationData = null;
  placeLookupFailed   = false;
  _modalPlaceInfo     = null;
  currentPlaceInfo    = null;
  placeInfoEl.classList.add('hidden');
  populateDayOptions();
  locStatus.textContent = '';
  locStatus.className   = 'location-status';

  if (id) {
    const evt = state.events.find(e => e.id === id);
    modalTitle.textContent = 'Edit Event';
    evtTitle.value         = evt.title || '';
    evtCategory.value      = evt.category || 'food';
    evtDay.value           = evt.day != null ? evt.day : '';
    evtTime.value          = evt.hour != null ? hourToTimeStr(evt.hour) : '';
    evtDuration.value      = evt.duration || 1;
    // Prefer showing the Maps URL (most informative); fall back to saved address
    evtPlace.value         = evt.link || evt.location?.address || '';
    evtNotes.value         = evt.notes || '';
    if (evt.placeInfo) { currentPlaceInfo = evt.placeInfo; renderPlaceInfoPanel(); }
    else if (evt.link && isGoogleMapsUrl(evt.link)) fetchAndShowPlaceInfo(evt.link);
    evtRes.value           = evt.reservationDetails || '';
    resYes.checked         = !!evt.hasReservation;
    resNo.checked          = !evt.hasReservation;
    resGroup.classList.toggle('hidden', !evt.hasReservation);
    renderPeopleChips('people-chips', evt.people || []);
    if (evt.location?.lat != null) {
      currentLocationData   = evt.location;
      locStatus.className   = 'location-status ok';
      locStatus.textContent = `Saved: ${evt.location.lat.toFixed(5)}, ${evt.location.lng.toFixed(5)}`;
    }
    modalDelete.classList.remove('hidden');
  } else {
    modalTitle.textContent = 'Add Event';
    evtTitle.value         = '';
    evtCategory.value      = 'food';
    evtDay.value           = prefill.day != null ? prefill.day : '';
    evtTime.value          = prefill.hour != null ? hourToTimeStr(prefill.hour) : '';
    durationTouched        = false;
    evtDuration.value      = prefill.duration ?? DEFAULT_DURATION[evtCategory.value] ?? 1;
    durationTouched        = prefill.duration != null;
    evtPlace.value         = '';
    evtNotes.value         = '';
    evtRes.value           = '';
    resNo.checked          = true;
    resGroup.classList.add('hidden');
    renderPeopleChips('people-chips', (state.people || []).map(p => p.id));
    modalDelete.classList.add('hidden');
  }

  modalOverlay.classList.remove('hidden');
  setTimeout(() => evtTitle.focus(), 50);
}

function closeModal() {
  modalOverlay.classList.add('hidden');
  editingId = null;
  currentLocationData = null;
}


[resNo, resYes].forEach(r => r.addEventListener('change', () => resGroup.classList.toggle('hidden', !resYes.checked)));
modalCancel.addEventListener('click', closeModal);
modalOverlay.addEventListener('click', e => { if (e.target === modalOverlay) closeModal(); });
modalOverlay.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeModal();
  if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') modalSave.click();
});

// Find the typed address on the map before saving, so nobody has to press a button for it.
// Returns false (and says why) if it couldn't be found; saving again keeps it as plain text.
async function locateEventPlace() {
  const val = evtPlace.value.trim();
  if (!val || placeLookupFailed) return true;
  const located = currentLocationData?.lat != null && (isGoogleMapsUrl(val) || currentLocationData.address === val);
  if (located) return true;
  modalSave.disabled = true;
  locStatus.className = 'location-status info';
  locStatus.textContent = 'Finding it on the map…';
  await resolvePlace(val);
  modalSave.disabled = false;
  if (currentLocationData?.lat != null) return true;
  placeLookupFailed = true;
  locStatus.className = 'location-status err';
  locStatus.textContent = 'We couldn’t find that on the map. Check it, or press Save again to keep it as text.';
  return false;
}

modalSave.addEventListener('click', async () => {
  const title = evtTitle.value.trim();
  if (!title) { evtTitle.focus(); evtTitle.classList.add('needs'); setTimeout(() => evtTitle.classList.remove('needs'), 1200); return; }
  if (!(await locateEventPlace())) return;

  const people  = [...document.querySelectorAll('#people-chips .person-chip.selected')].map(c => c.dataset.person);
  const dayVal  = evtDay.value !== ''  ? parseInt(evtDay.value, 10)  : null;
  const hourVal = timeInputToHour(evtTime.value);

  const fields = {
    title,
    category: evtCategory.value,
    day: dayVal, hour: hourVal,
    duration: Math.min(24, Math.max(0.25, parseFloat(evtDuration.value) || 1)),
    location: currentLocationData || (editingId ? (state.events.find(e => e.id === editingId)?.location || null) : null),
    link: isGoogleMapsUrl(evtPlace.value.trim()) ? evtPlace.value.trim() : '',
    placeInfo: currentPlaceInfo || (editingId ? (state.events.find(e => e.id === editingId)?.placeInfo ?? null) : null),
    notes: evtNotes.value.trim(),
    people,
    hasReservation: resYes.checked,
    reservationDetails: resYes.checked ? evtRes.value.trim() : '',
  };

  if (editingId) {
    Object.assign(state.events.find(e => e.id === editingId), fields);
  } else {
    state.events.push({ id: uid(), ...fields });
  }

  save(); closeModal(); render();
});

modalDelete.addEventListener('click', () => {
  if (!editingId) return;
  const index = state.events.findIndex(e => e.id === editingId);
  if (index === -1) return;
  const [removed] = state.events.splice(index, 1);
  save(); closeModal(); render();
  toast(`Deleted “${removed.title}”`, {
    action: 'Undo',
    onAction: () => { state.events.splice(index, 0, removed); save(); render(); },
  });
});

// ── Unscheduled bar toggle ────────────────────────────────────────────────────

toggleUs.addEventListener('click', () => {
  usBar.classList.toggle('open');
  updateHourHeight();
  repositionAllCards();
});

// ── Header controls ───────────────────────────────────────────────────────────

let renameTimer = null;
tripNameEl.addEventListener('input', () => {
  state.tripName = tripNameEl.value;
  document.title = (state.tripName || 'My Trip') + ' — Trip Planner';
  save();
  clearTimeout(renameTimer);
  renameTimer = setTimeout(renameOnList, 800);
});
// Leaving the field (including by heading back to the list) sends it right away.
tripNameEl.addEventListener('change', () => {
  renameOnList();
  if (!tripNameEl.value.trim()) showTripName();
});
tripNameEl.addEventListener('keydown', e => { if (e.key === 'Enter') tripNameEl.blur(); });

// The trips list keeps its own copy of the name; keep it in step.
async function renameOnList() {
  clearTimeout(renameTimer);
  const name = tripNameEl.value.trim();
  if (!name || name === listName) return;
  try {
    const res = await fetch(`${API_BASE}/api/trips/${encodeURIComponent(tripId)}`, {
      method: 'PATCH', headers: apiHeaders(), body: JSON.stringify({ name }), keepalive: true,
    });
    if (!res.ok) throw new Error(res.status);
    listName = name;
  } catch {
    toast('Couldn’t rename the trip on your list.', { action: 'Retry', onAction: renameOnList });
  }
}

startDateEl.addEventListener('change', () => {
  state.startDate = startDateEl.value;
  if (state.endDate && state.endDate < state.startDate) { state.endDate = state.startDate; endDateEl.value = state.startDate; }
  const n = getDayCount();
  state.events.forEach(e => { if (e.day != null && e.day > n) { e.day = null; e.hour = null; } });
  save(); render();
});

endDateEl.addEventListener('change', () => {
  state.endDate = endDateEl.value;
  const n = getDayCount();
  state.events.forEach(e => { if (e.day != null && e.day > n) { e.day = null; e.hour = null; } });
  save(); render();
});

btnAddEvent.addEventListener('click', () => openModal());

// ── Setting up the itinerary ──────────────────────────────────────────────────
// On the itinerary, a trip with no dates yet is walked through three steps in order:
// pick the dates, set the destination, add the first place. The thing to do next gets
// an outline and a soft glow, with a line saying why.

const setupBanner = document.getElementById('setup-banner');
const setupText   = document.getElementById('setup-text');
const setupAction = document.getElementById('setup-action');
const headerDatesEl = document.querySelector('.header-dates');

function askForDates() {
  setTab('calendar');
  (startDateEl.value ? endDateEl : startDateEl).focus();
  try { (startDateEl.value ? endDateEl : startDateEl).showPicker?.(); } catch { /* needs a click; the glow still points at it */ }
}

function updateSetup() {
  const targets = [headerDatesEl, btnDestination, btnAddEvent];
  targets.forEach(t => t.classList.remove('nudge'));
  setupBanner.classList.add('hidden');
  if (activeTab !== 'calendar') return;

  let step = null;
  if (!state.startDate || !state.endDate) {
    step = {
      target: headerDatesEl, button: 'Pick dates', act: askForDates,
      text: state.startDate ? '<strong>Step 1 of 3.</strong> Now pick your last day.' : '<strong>Step 1 of 3.</strong> When are you going? Pick your trip dates to get started.',
    };
  } else if (!state.destination) {
    step = {
      target: btnDestination, button: 'Set destination', act: openDestinationModal,
      text: '<strong>Step 2 of 3.</strong> Where are you going? The map and travel times start from here.',
    };
  } else if (!state.events.length && !state.flights.length) {
    step = {
      target: btnAddEvent, button: 'Add a place', act: () => openModal(),
      text: '<strong>Step 3 of 3.</strong> Add the first place or event. You can drag it around later.',
    };
  }
  if (!step) return;
  step.target.classList.add('nudge');
  setupText.innerHTML = step.text;
  setupAction.textContent = step.button;
  setupAction.onclick = step.act;
  setupBanner.classList.remove('hidden');
}

// ── Resize ────────────────────────────────────────────────────────────────────

window.addEventListener('resize', () => {
  updateHourHeight();
  repositionAllCards();
  updateColumnWidths();
  if (leafletMap) leafletMap.invalidateSize();
});

// Switch between the desktop grid and the mobile agenda when crossing the breakpoint
// (e.g. rotating a tablet, or resizing a desktop window past 640px).
mobileMQ.addEventListener('change', () => {
  if (activeTab === 'calendar') render();
});

// ── Helpers ───────────────────────────────────────────────────────────────────

function escHtml(str) {
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ── Home base ────────────────────────────────────────────────────────────────

let pendingHomeLocation = null;
let homeSelectedDay     = 1; // day whose home is being edited

function updateHomeButton() {
  const homes = Object.values(state.homeDays || {}).filter(h => h && (h.lat != null || h.name || h.address));
  btnHome.classList.toggle('is-set', homes.length > 0);
  homeLabel.textContent = homes.length === 0 ? 'Set home'
    : homes.length === 1 ? stayName(homes[0])
    : 'Homes (per day)';
}

function openHomeModal(day = 1) {
  homeSelectedDay = day;
  const daySelect = document.getElementById('home-day-select');

  // Populate day options
  daySelect.innerHTML = '';
  const n = getDayCount();
  for (let d = 1; d <= n; d++) {
    const lbl = getDayLabel(d);
    const opt = document.createElement('option');
    opt.value = d;
    opt.textContent = `${lbl.title ? lbl.title : `Day ${lbl.num}`} · ${lbl.dow} ${lbl.date}`;
    daySelect.appendChild(opt);
  }
  daySelect.value = String(Math.min(Math.max(day || 1, 1), Math.max(n, 1)));

  function loadForSelectedDay() {
    const d = parseInt(daySelect.value) || 1;
    homeSelectedDay = d;
    const home = state.homeDays?.[String(d)] || null;
    pendingHomeLocation = home ? { ...home } : null;
    homeLookupFailed = false;
    homeAddressEl.value = home?.address || '';
    homeNameEl.value    = home?.name || '';
    homeLocStatus.textContent = '';
    homeLocStatus.className = 'location-status';
    if (home?.lat != null) {
      homeLocStatus.className   = 'location-status ok';
      homeLocStatus.textContent = `Saved: ${home.lat.toFixed(5)}, ${home.lng.toFixed(5)}`;
    }
    homeModalClear.classList.toggle('hidden', !home);
  }

  loadForSelectedDay();
  daySelect.onchange = loadForSelectedDay;
  homeModalOverlay.classList.remove('hidden');
  setTimeout(() => homeAddressEl.focus(), 50);
}

btnHome.addEventListener('click', () => openStaysModal());

// ── Stays (all days at once) ──────────────────────────────────────────────────

const staysOverlay = document.getElementById('stays-modal-overlay');
const staysRows    = document.getElementById('stays-rows');
const staysStatus  = document.getElementById('stays-status');
const staysSave    = document.getElementById('stays-save');

// One row per day: name + address/Maps link. Each day is its own entry; ↓ copies the
// row above into this one (so a 4-night hotel is typed once). Days at the same address
// are joined on the calendar.
function openStaysModal(focusDay = null) {
  staysRows.innerHTML = '';
  staysStatus.textContent = '';
  const n = getDayCount();
  document.getElementById('stays-hint').classList.toggle('hidden', n === 0);
  staysSave.classList.toggle('hidden', n === 0);
  if (n === 0) {
    // Nights come from the trip dates, so there is nothing to fill in yet.
    staysRows.innerHTML = `<div class="stays-empty"><p><strong>Pick your trip dates first.</strong> Then you can add where you're staying for each night.</p><button type="button" class="btn-primary" id="stays-pick-dates">Pick trip dates</button></div>`;
    document.getElementById('stays-pick-dates').addEventListener('click', () => { staysOverlay.classList.add('hidden'); askForDates(); });
  }
  for (let d = 1; d <= n; d++) {
    const lbl = getDayLabel(d);
    const own = state.homeDays?.[String(d)];
    const row = document.createElement('div');
    row.className = 'stays-row';
    row.dataset.day = d;
    row.innerHTML = `
      <div class="stays-day">${escHtml(lbl.title || `Day ${lbl.num}`)}<span>${escHtml(`${lbl.dow} ${lbl.date}`)}</span></div>
      <input class="stays-name"    type="text" placeholder="Name" />
      <input class="stays-address" type="text" placeholder="Address or Google Maps link" />
      <button type="button" class="stays-copy" title="Same as the day above" ${d === 1 ? 'disabled' : ''}>↓</button>
    `;
    const nameEl = row.querySelector('.stays-name');
    const addrEl = row.querySelector('.stays-address');
    nameEl.value = own?.name || '';
    addrEl.value = own?.address || '';
    row.dataset.origAddress = own?.address || '';
    row.querySelector('.stays-copy').addEventListener('click', () => {
      const above = row.previousElementSibling;
      if (!above) return;
      nameEl.value = above.querySelector('.stays-name').value;
      addrEl.value = above.querySelector('.stays-address').value;
    });
    staysRows.appendChild(row);
  }
  staysOverlay.classList.remove('hidden');
  if (focusDay != null) {
    const row = staysRows.querySelector(`.stays-row[data-day="${focusDay}"]`);
    row?.scrollIntoView({ block: 'center' });
    row?.querySelector('.stays-name').focus();
  }
}

// Coordinates for an address or Maps link, or null if it can't be resolved.
async function locateStay(val) {
  try {
    if (isGoogleMapsUrl(val)) {
      const res  = await fetch(`${API_BASE}/api/place?url=${encodeURIComponent(val)}`);
      const data = await res.json();
      return res.ok && data.lat != null ? { lat: data.lat, lng: data.lng } : null;
    }
    const r = await geocodeAddress(val);
    return r ? { lat: r.lat, lng: r.lng } : null;
  } catch { return null; }
}

staysSave.addEventListener('click', async () => {
  staysSave.disabled = true;
  staysStatus.textContent = 'Saving…';
  const rows = [...staysRows.querySelectorAll('.stays-row')];
  const homeDays = {};
  await Promise.all(rows.map(async row => {
    const d       = row.dataset.day;
    const name    = row.querySelector('.stays-name').value.trim();
    const address = row.querySelector('.stays-address').value.trim();
    if (!name && !address) return;
    const prev = state.homeDays?.[d];
    let coords = { lat: null, lng: null };
    if (address && address === row.dataset.origAddress && prev?.lat != null) coords = { lat: prev.lat, lng: prev.lng };
    else if (address) coords = (await locateStay(address)) || coords;
    homeDays[d] = { name, address, ...coords };
  }));
  state.homeDays = homeDays;
  save();
  updateHomeButton();
  staysOverlay.classList.add('hidden');
  staysSave.disabled = false;
  render();
});
document.getElementById('stays-cancel').addEventListener('click', () => staysOverlay.classList.add('hidden'));
staysOverlay.addEventListener('click', e => { if (e.target === staysOverlay) staysOverlay.classList.add('hidden'); });

let homeLookupFailed = false; // the next Save keeps the address as text, without a map location
homeAddressEl.addEventListener('input', () => { homeLookupFailed = false; });

homeModalSave.addEventListener('click', async () => {
  const addressText = homeAddressEl.value.trim();
  const nameText    = homeNameEl.value.trim();
  // Find the address on the map for them (an address or a Google Maps link).
  const known = pendingHomeLocation?.lat != null && pendingHomeLocation.address === addressText;
  if (addressText && !known && !homeLookupFailed) {
    homeModalSave.disabled = true;
    homeLocStatus.className   = 'location-status info';
    homeLocStatus.textContent = 'Finding it on the map…';
    const found = await locateStay(addressText);
    homeModalSave.disabled = false;
    if (found) {
      pendingHomeLocation = { ...found, address: addressText };
    } else {
      homeLookupFailed = true;
      pendingHomeLocation = null;
      homeLocStatus.className   = 'location-status err';
      homeLocStatus.textContent = 'We couldn’t find that on the map. Check it, or press Save again to keep it as text.';
      return;
    }
  }
  let val = null;
  if (pendingHomeLocation && (!addressText || pendingHomeLocation.address === addressText)) {
    val = { ...pendingHomeLocation, address: addressText || pendingHomeLocation.address };
  } else if (addressText || nameText) {
    val = { address: addressText, lat: null, lng: null };
  }
  if (val) val.name = nameText;
  if (!state.homeDays) state.homeDays = {};
  state.homeDays[String(homeSelectedDay)] = val;
  save();
  updateHomeButton();
  homeModalOverlay.classList.add('hidden');
  render();
});

homeModalClear.addEventListener('click', () => {
  if (state.homeDays) delete state.homeDays[String(homeSelectedDay)];
  save();
  updateHomeButton();
  homeModalOverlay.classList.add('hidden');
  render();
});

homeModalCancel.addEventListener('click', () => homeModalOverlay.classList.add('hidden'));
homeModalOverlay.addEventListener('click', e => { if (e.target === homeModalOverlay) homeModalOverlay.classList.add('hidden'); });
homeModalOverlay.addEventListener('keydown', e => {
  if (e.key === 'Escape') homeModalOverlay.classList.add('hidden');
  if (e.key === 'Enter')  homeModalSave.click();
});

// ── Destination ───────────────────────────────────────────────────────────────

const btnDestination   = document.getElementById('btn-destination');
const destinationLabel = document.getElementById('destination-label');
const destModalOverlay = document.getElementById('destination-modal-overlay');
const destLabelEl      = document.getElementById('dest-label');
const destTzEl         = document.getElementById('dest-tz');
const destAddressEl    = document.getElementById('dest-address');
const destLocStatus    = document.getElementById('dest-location-status');
const destModalClear   = document.getElementById('destination-modal-clear');
const destModalCancel  = document.getElementById('destination-modal-cancel');
const destModalSave    = document.getElementById('destination-modal-save');

let pendingDestLocation = null;

function updateDestinationButton() {
  const d = state.destination;
  btnDestination.classList.toggle('is-set', !!d);
  destinationLabel.textContent = d?.label || 'Set destination';
}

// The time zone at a point on the map (a small offline lookup, loaded when first needed).
let tzLookupPromise = null;
function loadTzLookup() {
  return tzLookupPromise ||= new Promise(resolve => {
    if (typeof window.tzlookup === 'function') return resolve(window.tzlookup);
    const tag = document.createElement('script');
    tag.src = 'https://cdn.jsdelivr.net/npm/tz-lookup@6.1.25/tz.js';
    tag.onload = () => resolve(typeof window.tzlookup === 'function' ? window.tzlookup : null);
    tag.onerror = () => resolve(null);
    document.head.appendChild(tag);
  });
}
async function timezoneAt(lat, lng) {
  try {
    // Never hold up saving for a slow download: give it a few seconds, then fall back.
    const lookup = await Promise.race([loadTzLookup(), new Promise(r => setTimeout(() => r(null), 4000))]);
    return lookup?.(lat, lng) || null;
  } catch { return null; }
}
const localTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const AUTO_TZ_LABEL = 'Automatic (from the destination)';

function populateTimezoneOptions() {
  if (destTzEl.options.length) return; // populate once
  destTzEl.appendChild(new Option(AUTO_TZ_LABEL, ''));
  const tzs = typeof Intl.supportedValuesOf === 'function'
    ? Intl.supportedValuesOf('timeZone')
    : [Intl.DateTimeFormat().resolvedOptions().timeZone];
  for (const tz of tzs) destTzEl.appendChild(new Option(tz, tz));
}

function openDestinationModal() {
  populateTimezoneOptions();
  const d = state.destination;
  destLabelEl.value   = d?.label || '';
  // Blank means "work it out from the destination"; a saved zone only sticks if it was chosen by hand.
  const byHand = !!d && !!d.tz && d.tzAuto === false;
  destTzEl.options[0].textContent = d?.tz && !byHand ? `Automatic (${d.tz})` : AUTO_TZ_LABEL;
  destTzEl.value       = byHand ? d.tz : '';
  destAddressEl.value  = d?.address || '';
  pendingDestLocation  = d?.lat != null ? { lat: d.lat, lng: d.lng, address: d.address, zoom: d.zoom ?? null, query: d.address || '' } : null;
  destLookupFailed     = false;
  destLocStatus.className   = d?.lat != null ? 'location-status ok' : 'location-status';
  destLocStatus.textContent = d?.lat != null ? `Saved: ${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}` : '';
  destModalClear.classList.toggle('hidden', !d);
  destModalOverlay.classList.remove('hidden');
  setTimeout(() => destLabelEl.focus(), 50);
}

btnDestination.addEventListener('click', openDestinationModal);

// A lookup that failed; the next Save keeps what was typed without coordinates.
let destLookupFailed = false;
[destLabelEl, destAddressEl].forEach(input => input.addEventListener('input', () => { destLookupFailed = false; }));

destModalSave.addEventListener('click', async () => {
  const labelText = destLabelEl.value.trim();
  const addr      = destAddressEl.value.trim();
  // Find the place on the map for them: the address, or failing that the name ("Tokyo").
  const known = pendingDestLocation?.lat != null && (pendingDestLocation.query === addr || pendingDestLocation.address === addr);
  const keepsName = !addr && pendingDestLocation?.lat != null && labelText === state.destination?.label;
  const query = addr || (keepsName ? '' : labelText);
  if (query && !known && !destLookupFailed) {
    destModalSave.disabled = true;
    destLocStatus.className   = 'location-status info';
    destLocStatus.textContent = 'Finding it on the map…';
    const result = await geocodeAddress(query);
    destModalSave.disabled = false;
    if (result) {
      pendingDestLocation = { ...result, query };
    } else {
      destLookupFailed = true;
      pendingDestLocation = null;
      destLocStatus.className   = 'location-status err';
      destLocStatus.textContent = 'We couldn’t find that on the map. Check the spelling, or press Save again to keep it without a map location.';
      return;
    }
  }
  const label = labelText || 'destination';
  if (activeTab === 'where' && label !== state.destination?.label) Motion.confetti();
  // The time zone: the one they picked, else the one at the destination, else the local one.
  const picked = destTzEl.value;
  let tz = picked;
  if (!tz && pendingDestLocation?.lat != null) tz = await timezoneAt(pendingDestLocation.lat, pendingDestLocation.lng);
  if (!tz) tz = (typeof PLACE_TIMEZONES !== 'undefined' && PLACE_TIMEZONES[labelText]) || localTimezone();
  state.destination = {
    label, tz, tzAuto: !picked,
    lat: pendingDestLocation?.lat ?? null,
    lng: pendingDestLocation?.lng ?? null,
    // How far to zoom when the map opens: a whole country or state, or (unset) a street address.
    zoom: pendingDestLocation ? (pendingDestLocation.zoom ?? null) : null,
    address: pendingDestLocation?.address ?? addr ?? null,
  };
  save();
  updateDestinationButton();
  destModalOverlay.classList.add('hidden');
  if (activeTab === 'map') renderMap();
  render();
});

destModalClear.addEventListener('click', () => {
  state.destination = null;
  save();
  updateDestinationButton();
  destModalOverlay.classList.add('hidden');
  if (activeTab === 'map') renderMap();
  render();
});

destModalCancel.addEventListener('click', () => destModalOverlay.classList.add('hidden'));
destModalOverlay.addEventListener('click', e => { if (e.target === destModalOverlay) destModalOverlay.classList.add('hidden'); });
destModalOverlay.addEventListener('keydown', e => {
  if (e.key === 'Escape') destModalOverlay.classList.add('hidden');
  if (e.key === 'Enter')  destModalSave.click();
});

// ── People manager ────────────────────────────────────────────────────────────

const peopleModalOverlay = document.getElementById('people-modal-overlay');
const peopleManagerContent = document.getElementById('people-manager-content');

// Open invites for this trip, by person id. Only the owner can see or make them.
let peopleInvites = [];
const isOwner = () => Share.info?.role === 'owner';

function renderPeopleManager() {
  peopleManagerContent.innerHTML = '';
  const people = state.people || [];
  const owner = isOwner();

  const list = document.createElement('div');
  list.className = 'pm-list';
  if (!people.length) {
    const hint = document.createElement('p');
    hint.className = 'no-people-hint';
    hint.textContent = 'No one here yet. Add the people coming on this trip.';
    list.appendChild(hint);
  }
  for (const person of people) list.appendChild(personRow(person, owner));
  peopleManagerContent.appendChild(list);

  // Add person: a name and an email. They're emailed an invite right away. Only the owner can.
  if (!owner) {
    const note = document.createElement('p');
    note.className = 'share-hint';
    note.textContent = 'Only the trip owner can add people.';
    peopleManagerContent.appendChild(note);
    return;
  }
  const form = document.createElement('div');
  form.className = 'pm-add';
  const nameInput = document.createElement('input');
  nameInput.type = 'text'; nameInput.placeholder = 'Name'; nameInput.className = 'pm-add-input'; nameInput.maxLength = 40;
  nameInput.setAttribute('aria-label', 'Name');
  const emailInput = document.createElement('input');
  emailInput.type = 'email'; emailInput.placeholder = 'Email'; emailInput.className = 'pm-add-input'; emailInput.autocomplete = 'off';
  emailInput.setAttribute('aria-label', 'Email');
  const addBtn = document.createElement('button');
  addBtn.className = 'btn-primary pm-add-btn';
  addBtn.textContent = 'Add & invite';
  form.append(nameInput, emailInput, addBtn);
  const hint = document.createElement('p');
  hint.className = 'share-hint';
  hint.textContent = 'They get an email with a link to make an account and join this trip.';

  const doAdd = async () => {
    const name = nameInput.value.trim();
    const email = emailInput.value.trim();
    if (!name) { nameInput.focus(); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { toast('Add their email address so they can be invited.'); emailInput.focus(); return; }
    const base = slugify(name) || 'person';
    let id = base, n = 1;
    while (state.people.some(p => p.id === id)) id = `${base}_${n++}`;
    const person = { id, name, color: nextPersonColor() };
    state.people.push(person);
    save();
    nameInput.value = ''; emailInput.value = '';
    renderPeopleManager();
    await sendInvite(person, email);
  };
  addBtn.addEventListener('click', doAdd);
  form.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
  peopleManagerContent.append(form, hint);
}

// Make (or replace) someone's invite, email it if there's an address, and say what happened.
async function sendInvite(person, email) {
  const result = await Share.invitePerson(person, email);
  if (!result.ok) toast(result.error);
  else if (result.emailed) toast(`Invite sent to ${email}.`);
  else toast(`${person.name} is added, but the email didn’t send. Copy their link instead.`);
  peopleInvites = await Share.openInvites();
  renderPeopleManager();
  return result;
}

function personRow(person, owner) {
  const row = document.createElement('div');
  row.className = 'pm-row';

  const avatar = document.createElement('span');
  avatar.className = 'pm-avatar';
  avatar.style.background = person.color || '#64748b';
  avatar.textContent = (person.name || '?').charAt(0).toUpperCase();

  const invite = peopleInvites.find(i => i.personId === person.id);
  const you = person.userId && person.userId === Auth.user?.id;
  const info = document.createElement('span');
  info.className = 'pm-info';
  const nameEl = document.createElement('strong');
  nameEl.textContent = person.name;
  const status = document.createElement('small');
  status.textContent = you ? 'You'
    : person.userId ? 'Joined'
    : invite ? `Invited${invite.email ? ` · ${invite.email}` : ''} · ${Share.daysLeft(invite.expiresAt).toLowerCase()}`
    : owner ? 'Not invited yet' : 'Hasn’t joined yet';
  status.className = person.userId ? 'pm-joined' : '';
  info.append(nameEl, status);

  const actions = document.createElement('span');
  actions.className = 'pm-actions';
  const button = (label, onClick, cls = 'btn-quiet') => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = cls; b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  };
  if (owner && !person.userId) {
    if (invite) {
      actions.append(button('Copy link', () => Share.copyInvite(invite.token)));
      if (invite.email) actions.append(button('Resend', async e => { e.currentTarget.disabled = true; await sendInvite(person, invite.email); }));
    } else {
      actions.append(button('Invite', () => askForEmail(row, person)));
    }
  }
  if (!you) {
    const remove = button('×', () => {
      state.people = state.people.filter(p => p.id !== person.id);
      save(); renderPeopleManager();
    }, 'pm-person-remove');
    remove.title = `Remove ${person.name}`;
    remove.setAttribute('aria-label', `Remove ${person.name}`);
    actions.append(remove);
  }
  row.append(avatar, info, actions);
  return row;
}

// "Invite" on someone already in the list: ask where to send it (or just make a link).
function askForEmail(row, person) {
  const form = document.createElement('div');
  form.className = 'pm-invite-form';
  const input = document.createElement('input');
  input.type = 'email'; input.className = 'pm-add-input'; input.placeholder = `${person.name}’s email`; input.autocomplete = 'off';
  const send = document.createElement('button');
  send.type = 'button'; send.className = 'btn-primary pm-add-btn'; send.textContent = 'Send';
  const go = async email => { send.disabled = true; await sendInvite(person, email); };
  send.addEventListener('click', () => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(input.value.trim()) ? go(input.value.trim()) : (toast('Add their email address so they can be invited.'), input.focus()));
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); send.click(); } });
  form.append(input, send);
  row.after(form);
  row.querySelector('.pm-actions').replaceChildren();
  input.focus();
}

document.getElementById('btn-manage-people').addEventListener('click', async () => {
  peopleInvites = [];
  renderPeopleManager();
  peopleModalOverlay.classList.remove('hidden');
  if (isOwner()) { peopleInvites = await Share.openInvites(); renderPeopleManager(); } // invite status arrives a moment later
});

document.getElementById('people-modal-done').addEventListener('click', () => {
  peopleModalOverlay.classList.add('hidden');
  render();
});

peopleModalOverlay.addEventListener('click', e => {
  if (e.target === peopleModalOverlay) {
    peopleModalOverlay.classList.add('hidden');
    render();
  }
});

// ── Flights ───────────────────────────────────────────────────────────────────

const flightModalOverlay = document.getElementById('flight-modal-overlay');
const flightModalTitle   = document.getElementById('flight-modal-title');
const fltExistingList    = document.getElementById('flt-existing-list');
const fltNumber          = document.getElementById('flt-number');
const fltDate            = document.getElementById('flt-date');
const fltLookup          = document.getElementById('flt-lookup');
const fltStatus          = document.getElementById('flt-status');
const fltResults         = document.getElementById('flt-results');
const fltDelete          = document.getElementById('flt-delete');
const fltCancel          = document.getElementById('flt-cancel');
const fltSave            = document.getElementById('flt-save');

let fltSelectedResult = null;  // the flight object chosen from lookup results
let fltEditingId      = null;  // id of flight being edited (null = new)

// Flights that render nowhere on the calendar (fully outside the trip range)
// are otherwise unreachable — cards are the only edit entry point. Surface a
// compact list at the top of the Add Flight modal so they stay editable.
function renderExistingFlightsList() {
  const flights = state.flights || [];
  fltExistingList.innerHTML = '';
  if (!flights.length) { fltExistingList.classList.add('hidden'); return; }
  fltExistingList.classList.remove('hidden');

  const heading = document.createElement('div');
  heading.className = 'flt-existing-heading';
  heading.textContent = 'Existing flights — tap to edit';
  fltExistingList.appendChild(heading);

  [...flights].sort((a, b) => (a.date || '').localeCompare(b.date || '')).forEach(f => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'flt-existing-row';
    const peopleStr = (f.people || []).map(p => getPersonName(p)).join(', ');
    row.innerHTML = `
      <span class="flt-existing-num">${escHtml(f.number || '?')}</span>
      <span class="flt-existing-route">${escHtml(f.departure?.iata || '?')} → ${escHtml(f.arrival?.iata || '?')}</span>
      <span class="flt-existing-date">${escHtml(f.date || '')}</span>
      ${peopleStr ? `<span class="flt-existing-people">${escHtml(peopleStr)}</span>` : ''}
    `;
    row.addEventListener('click', () => openFlightModal(f.id));
    fltExistingList.appendChild(row);
  });
}

function openFlightModal(id = null) {
  fltEditingId      = id;
  fltSelectedResult = null;
  fltResults.innerHTML = '';
  fltResults.classList.add('hidden');
  fltStatus.textContent = '';
  fltSave.classList.add('hidden');
  fltDelete.classList.toggle('hidden', !id);
  flightModalTitle.textContent = id ? 'Edit Flight' : 'Add Flight';
  fltExistingList.classList.toggle('hidden', !!id);
  if (!id) renderExistingFlightsList();

  if (id) {
    const f = (state.flights || []).find(x => x.id === id);
    if (f) {
      fltNumber.value = f.number;
      fltDate.value   = f.date;
      renderPeopleChips('flt-people-chips', f.people || [], 'active');
      fltSelectedResult = f;
      fltDepTzEl.textContent = f.departure?.tz ? `(${f.departure.tz.split('/').pop().replace('_', ' ')})` : '(local)';
      fltArrTzEl.textContent = f.arrival?.tz ? `(${f.arrival.tz.split('/').pop().replace('_', ' ')})` : '(arrival airport local time)';
      fltDepTime.value  = f.depIso ? isoToTimeInput(f.depIso, f.departure?.tz) : '';
      fltArrTime.value  = f.arrIso ? isoToTimeInput(f.arrIso, f.arrival?.tz)   : '';
      const departing = isTripDeparture(f);
      fltDirInbound.checked  = !departing;
      fltDirOutbound.checked = departing;
      fltTimesEl.classList.remove('hidden');
      fltSave.classList.remove('hidden');
      fltSave.textContent = 'Save Changes';
    }
  } else {
    fltNumber.value = '';
    fltDate.value   = state.startDate || '';
    fltSave.textContent = 'Add Flight';
    renderPeopleChips('flt-people-chips', [], 'active');
    fltDepTime.value = '';
    fltArrTime.value = '';
    fltTimesEl.classList.add('hidden');
  }

  flightModalOverlay.classList.remove('hidden');
  fltNumber.focus();
}


fltLookup.addEventListener('click', async () => {
  const num  = fltNumber.value.trim();
  const date = fltDate.value;
  if (!num || !date) { fltStatus.textContent = 'Enter a flight number and date first.'; return; }

  fltStatus.className   = 'location-status';
  fltStatus.textContent = 'Looking up…';
  fltResults.innerHTML  = '';
  fltResults.classList.add('hidden');
  fltTimesEl.classList.add('hidden');
  fltSave.classList.add('hidden');
  fltSelectedResult = null;

  try {
    const resp = await fetch(`${API_BASE}/api/flight?number=${encodeURIComponent(num)}&date=${encodeURIComponent(date)}`);
    const data = await resp.json();
    if (!resp.ok) {
      fltStatus.className   = 'location-status err';
      fltStatus.textContent = data.error || 'Lookup failed.';
      return;
    }

    fltStatus.textContent = '';
    const { flights } = data;

    if (flights.length === 1) {
      // Auto-select if only one result
      selectFlightResult(flights[0]);
    } else {
      // Show list to pick from
      fltResults.innerHTML = '';
      flights.forEach(f => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'flt-result-item';
        item.innerHTML = `
          <span class="flt-result-num">${escHtml(f.number)}</span>
          <span class="flt-result-route">${escHtml(f.departure.iata || '?')} → ${escHtml(f.arrival.iata || '?')}</span>
          <span class="flt-result-times">${formatIsoForDisplay(f.departure.time)} → ${formatIsoForDisplay(f.arrival.time, true)}</span>
          <span class="flt-result-airline">${escHtml(f.airline)}</span>
        `;
        item.addEventListener('click', () => {
          fltResults.querySelectorAll('.flt-result-item').forEach(el => el.classList.remove('selected'));
          item.classList.add('selected');
          selectFlightResult(f);
        });
        fltResults.appendChild(item);
      });
      fltResults.classList.remove('hidden');
    }
  } catch (err) {
    fltStatus.className   = 'location-status err';
    fltStatus.textContent = 'Network error — is the server running?';
  }
});

const fltTimesEl     = document.getElementById('flt-times');
const fltDepTime     = document.getElementById('flt-dep-time');
const fltArrTime     = document.getElementById('flt-arr-time');
const fltDepTzEl     = document.querySelector('.flt-dep-tz');
const fltArrTzEl     = document.getElementById('flt-arr-tz');
const fltDirInbound  = document.getElementById('flt-dir-inbound');
const fltDirOutbound = document.getElementById('flt-dir-outbound');

function selectFlightResult(f) {
  fltSelectedResult = f;
  fltStatus.className   = 'location-status ok';
  fltStatus.textContent = `${f.departure.iata} → ${f.arrival.iata} · ${f.airline}`;

  // Show time inputs — pre-fill from API if times are available, else leave blank.
  // Both inputs edit round-trip through their own airport's local time.
  fltDepTzEl.textContent = f.departure.tz ? `(${f.departure.tz.split('/').pop().replace('_', ' ')})` : '(local)';
  fltArrTzEl.textContent = f.arrival.tz   ? `(${f.arrival.tz.split('/').pop().replace('_', ' ')})`   : '(arrival airport local time)';
  fltDepTime.value = f.departure.time ? isoToTimeInput(f.departure.time, f.departure.tz) : '';
  fltArrTime.value = f.arrival.time   ? isoToTimeInput(f.arrival.time,   f.arrival.tz)   : '';
  fltTimesEl.classList.remove('hidden');
  fltSave.classList.remove('hidden');

  // Guess direction from arrival tz — arriving at the trip destination's tz means inbound.
  // If no destination is set yet, default to inbound (the common "first flight" case).
  const guessInbound = state.destination == null || f.arrival?.tz === tripTz();
  fltDirInbound.checked  = guessInbound;
  fltDirOutbound.checked = !guessInbound;
}

// Convert an ISO datetime to "HH:MM" for <input type="time"> in the given timezone
function isoToTimeInput(isoStr, tz) {
  if (!isoStr) return '';
  try {
    const d = new Date(isoStr);
    if (isNaN(d)) return '';
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz || tripTz(), hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(d);
    const h = parts.find(p => p.type === 'hour')?.value   ?? '00';
    const m = parts.find(p => p.type === 'minute')?.value ?? '00';
    return `${h === '24' ? '00' : h}:${m}`;
  } catch { return ''; }
}

function hourToTimeStr(h) {
  const hInt = Math.floor(h);
  const mInt = Math.round((h - hInt) * 60);
  return `${String(hInt).padStart(2,'0')}:${String(mInt).padStart(2,'0')}`;
}

// Convert an <input type="time"> value ("HH:MM") to a fractional hour, or null if empty.
function timeInputToHour(str) {
  if (!str) return null;
  const [h, m] = str.split(':').map(Number);
  return h + (m || 0) / 60;
}

// Build an ISO datetime by interpreting "HH:MM" as local time in the given IANA timezone.
// Returns an ISO string (e.g. "2026-04-22T15:00:00-04:00") or null if tz unknown.
function buildIsoInTz(dateStr, timeStr, tz) {
  if (!tz || !dateStr || !timeStr) return null;
  try {
    // Get the UTC offset for this timezone on this date by creating a
    // reference date and measuring its offset via Intl.
    const naive = new Date(`${dateStr}T${timeStr}:00`); // local browser time, wrong tz but good enough for offset lookup
    const utcMs = naive.getTime();
    // Use Intl to find what UTC time corresponds to "dateStr timeStr" in tz
    // Strategy: binary-search is complex; instead format a UTC date through the
    // target tz and compute the offset.
    const fmtUtc = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    });
    // Find offset by comparing what Intl shows for a known UTC date
    const probe = new Date(`${dateStr}T12:00:00Z`);
    const probeLocal = fmtUtc.formatToParts(probe);
    const ph = parseInt(probeLocal.find(p=>p.type==='hour').value);
    const pm = parseInt(probeLocal.find(p=>p.type==='minute').value);
    const offsetMin  = (ph * 60 + pm) - 12 * 60; // total offset in minutes (handles half-hour zones like India)
    const sign       = offsetMin >= 0 ? '+' : '-';
    const absMin     = Math.abs(offsetMin);
    const isoOffset  = `${sign}${String(Math.floor(absMin / 60)).padStart(2,'0')}:${String(absMin % 60).padStart(2,'0')}`;
    return `${dateStr}T${timeStr}:00${isoOffset}`;
  } catch { return null; }
}

// Arrival datetime for a flight: the earliest moment matching the arrival
// wall-clock time that is after departure. The lookup API's arrival date is not
// trusted (it can come from an unrelated day), and long-haul flights crossing the
// date line can need +2 days from the departure date.
function resolveArrivalIso(depIso, depDate, arrTime, arrTz) {
  if (!depIso || !depDate || !arrTime || !arrTz) return null;
  const depMs = new Date(depIso).getTime();
  let arrDate = depDate;
  for (let i = 0; i < 4; i++) {
    const iso = buildIsoInTz(arrDate, arrTime, arrTz);
    if (iso && new Date(iso).getTime() > depMs) return iso;
    arrDate = addDaysToDateStr(arrDate, 1);
  }
  return null;
}

// Format an ISO datetime for display in trip time
function formatIsoForDisplay(isoStr, tripTimeOnly = false) {
  if (!isoStr) return '?';
  try {
    const d = new Date(isoStr);
    // Show time in trip destination's timezone
    const tripTime = d.toLocaleTimeString('en-US', { timeZone: tripTz(), hour: 'numeric', minute: '2-digit', hour12: true });
    if (tripTimeOnly) return `${tripTime} ${tripLabel()}`;
    // For departure show local departure time
    const local = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
    return local;
  } catch { return isoStr; }
}

fltSave.addEventListener('click', () => {
  if (!fltSelectedResult) return;

  if (!fltDepTime.value || !fltArrTime.value) {
    fltStatus.className   = 'location-status err';
    fltStatus.textContent = 'Enter departure and arrival times above.';
    return;
  }

  const depDate = fltDate.value;
  const depIso  = buildIsoInTz(depDate, fltDepTime.value, fltSelectedResult.departure.tz);

  const arrIso = resolveArrivalIso(depIso, depDate, fltArrTime.value, fltSelectedResult.arrival.tz);

  if (!depIso || !arrIso) {
    fltStatus.className   = 'location-status err';
    fltStatus.textContent = 'Could not resolve flight times — missing timezone data.';
    return;
  }

  const direction = fltDirOutbound.checked ? 'outbound' : 'inbound';

  const people = [...document.querySelectorAll('#flt-people-chips .person-chip.active')].map(c => c.dataset.person);
  if (!state.flights) state.flights = [];

  const entry = {
    id:   fltEditingId || uid(),
    date: fltDate.value,
    ...fltSelectedResult,
    people,          // after spread so chip selection always wins
    direction,
    depIso,
    arrIso,
  };

  if (fltEditingId) {
    const idx = state.flights.findIndex(f => f.id === fltEditingId);
    if (idx !== -1) state.flights[idx] = entry;
  } else {
    state.flights.push(entry);
  }

  // Auto-suggest a destination from the first inbound flight, if none is set yet.
  if (state.destination == null && direction === 'inbound' && entry.arrival?.tz) {
    state.destination = {
      label: entry.arrival.name || entry.arrival.iata || 'destination',
      tz:    entry.arrival.tz,
      lat:   entry.arrival.lat ?? null,
      lng:   entry.arrival.lng ?? null,
    };
    updateDestinationButton();
    toast(`Destination set to ${state.destination.label}`, { action: 'Change', onAction: openDestinationModal });
  }

  save();
  render();
  flightModalOverlay.classList.add('hidden');
});

fltDelete.addEventListener('click', () => {
  if (!fltEditingId) return;
  const removed = (state.flights || []).find(f => f.id === fltEditingId);
  state.flights = (state.flights || []).filter(f => f.id !== fltEditingId);
  save();
  render();
  if (removed) toast(`Removed flight ${removed.number}`, {
    action: 'Undo',
    onAction: () => { state.flights.push(removed); save(); render(); },
  });
  flightModalOverlay.classList.add('hidden');
});

fltCancel.addEventListener('click', () => flightModalOverlay.classList.add('hidden'));
flightModalOverlay.addEventListener('click', e => { if (e.target === flightModalOverlay) flightModalOverlay.classList.add('hidden'); });

btnAddFlight.addEventListener('click', () => openFlightModal());

// ── Theme ─────────────────────────────────────────────────────────────────────

function applyTheme() {
  document.body.classList.toggle('dark', isDark);
  btnTheme.innerHTML = icon(isDark ? 'sun' : 'moon');
  btnTheme.title       = isDark ? 'Switch to light mode' : 'Switch to dark mode';
}

btnTheme.addEventListener('click', () => {
  isDark = !isDark;
  localStorage.setItem('trip-theme', isDark ? 'dark' : 'light');
  applyTheme();
  swapMapTiles();
});

// ── Init ──────────────────────────────────────────────────────────────────────

applyTheme();

// Wire up sync status element and sign-out
syncStatusEl = document.getElementById('sync-status');

document.getElementById('btn-logout').addEventListener('click', () => Auth.signOut());
document.getElementById('btn-share').addEventListener('click', () => Share.open());

// Clean up legacy localStorage route cache if present
localStorage.removeItem('trip-osrm-cache');

// ── Landing page ──────────────────────────────────────────────────────────────

async function showLandingPage() {
  document.getElementById('landing-view').classList.remove('hidden');
  document.getElementById('main-header').classList.add('hidden');
  document.getElementById('filter-bar').classList.add('hidden');
  document.getElementById('calendar-view').classList.add('hidden');
  document.getElementById('map-view').classList.add('hidden');

  document.getElementById('account-name').textContent = Auth.user ? `Hi, ${Auth.user.name}` : '';
  document.getElementById('btn-signout-list').addEventListener('click', () => Auth.signOut());

  // Wired up before anything is fetched, so the button never waits on the list.
  document.getElementById('btn-create-trip').addEventListener('click', () => {
    Share.newTrip(async ({ name, tabs }) => {
      const res = await fetch(`${API_BASE}/api/trips`, {
        method: 'POST', headers: apiHeaders(false), body: JSON.stringify({ name, tabs }),
      });
      if (res.status === 401) { Auth.lost(); return { error: 'Your session ended. Try again.' }; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { error: data.error || 'Could not create the trip.' };
      window.location.href = `?t=${data.id}`;
      return { ok: true };
    });
  });

  try {
    let res = await fetch(`${API_BASE}/api/trips`, { headers: apiHeaders(false) });
    if (res.status === 401 && await Auth.lost()) res = await fetch(`${API_BASE}/api/trips`, { headers: apiHeaders(false) });
    const { trips } = await res.json();
    const list = document.getElementById('trips-list');
    list.innerHTML = '';
    if (!trips.length) {
      list.innerHTML = '<p class="no-trips">No trips yet. Create one below.</p>';
    } else {
      for (const trip of trips) {
        const a = document.createElement('a');
        a.className = 'trip-card';
        a.href = `?t=${trip.id}`;
        const hue = [...trip.name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
        const mono = document.createElement('span');
        mono.className = 'trip-mono';
        mono.style.background = `hsl(${hue} 68% 52%)`;
        mono.textContent = trip.name.trim().charAt(0).toUpperCase();
        a.append(mono, document.createTextNode(trip.name));
        list.appendChild(a);
      }
      Motion.enter('#trips-list .trip-card');
    }
  } catch {
    document.getElementById('trips-list').innerHTML = '<p class="no-trips">Could not load trips.</p>';
  }
}

// The name given on the list page. The header uses it until someone renames the
// trip from inside (new trips start with the placeholder "My Trip").
let listName = '';
function showTripName() {
  const own = state.tripName !== 'My Trip' && state.tripName;
  const name = own || listName || 'My Trip';
  if (document.activeElement !== tripNameEl) tripNameEl.value = name;
  document.title = `${name} — Trip Planner`;
}

// What this trip includes and what you can do in it, from the server: the tabs the
// owner chose, and whether you're the owner (only they can rename it).
const TAB_VIEWS = { where: 'where', when: 'when', plan: 'calendar', map: 'map' };
function applyTripInfo(info) {
  if (!info) return;
  listName = info.name || '';
  tripNameEl.readOnly = info.role !== 'owner';
  tabBtns.forEach(b => {
    const on = info.tabs.some(t => TAB_VIEWS[t] === b.dataset.tab);
    b.classList.toggle('hidden', !on);
  });
  document.querySelector('.header-tabs').classList.toggle('hidden', info.tabs.length < 2);
  moveSegThumb(document.querySelector('.header-tabs'));
  showTripName();
  // If the tab you're on was just turned off, move to one that's still there.
  if (!tabAllowed(activeTab)) setTab(firstAllowedTab());
}
Share.onChange = applyTripInfo;

function tabAllowed(view) {
  const tabs = Share.info?.tabs || Share.TABS.map(t => t[0]);
  return tabs.some(t => TAB_VIEWS[t] === view);
}
function firstAllowedTab(preferred) {
  if (preferred && tabAllowed(preferred)) return preferred;
  return ['calendar', 'map', 'where', 'when'].find(tabAllowed) || 'calendar';
}

// Everyone on a trip is a person in it. You're added the first time you open it, or
// you take over a person the owner already added under your name. Where and When
// then start as you.
function ensureSelfPerson() {
  const user = Auth.user;
  if (!user || !state.people) return;
  let mine = state.people.find(p => p.userId === user.id);
  if (!mine) {
    const name = user.name.trim();
    // The person you were invited as, if you came in through an invite for one.
    const claimKey = `trip-claim-${tripId}`;
    const claimed = localStorage.getItem(claimKey);
    localStorage.removeItem(claimKey);
    mine = state.people.find(p => !p.userId && p.id === claimed)
        || state.people.find(p => !p.userId && p.name.trim().toLowerCase() === name.toLowerCase());
    if (mine) mine.userId = user.id;
    else {
      const base = slugify(name) || 'me';
      let id = base, n = 1;
      while (state.people.some(p => p.id === id)) id = `${base}_${n++}`;
      mine = { id, name, color: nextPersonColor(), userId: user.id };
      state.people.push(mine);
    }
    save();
  }
  const meKey = `trip-me-${tripId}`;
  if (!localStorage.getItem(meKey)) localStorage.setItem(meKey, mine.id);
}

// First paint after sign-in. New trips (no dates yet) start at
// "Where"; everything else opens on the plan.
function enterTrip() {
  applyTripInfo(Share.info);
  ensureSelfPerson();
  updateHomeButton();
  updateDestinationButton();
  if (tabAllowed('where') || tabAllowed('when')) Meet.load();
  setTab(firstAllowedTab(state.startDate ? 'calendar' : 'where'));
  startSyncPoll();
}

// Bootstrap: nothing loads until someone is signed in. Then an invite link asks to
// join; no trip in the URL shows your trips; a trip opens straight away.
(async () => {
  // The link in a password-reset email: the splash asks for the new password.
  const resetParam = new URLSearchParams(location.search).get('reset');
  if (resetParam) Auth.beginReset(resetParam);

  // An invite link from someone who isn't signed in yet: tell the sign-in screen what they're
  // joining and who for, so it can guide them through making an account.
  if (joinToken && !Auth.signedIn) {
    try {
      const res = await fetch(`${API_BASE}/api/invites/${encodeURIComponent(joinToken)}`);
      if (res.ok) Auth.setInvite(await res.json());
    } catch { /* the plain sign-in screen still works */ }
  }
  await Auth.ready();

  if (joinToken) {
    const joined = await Share.join(joinToken);
    // Joined: open that trip, as the person they were invited as. Not joined or a dead link: your list.
    if (joined?.personId) localStorage.setItem(`trip-claim-${joined.tripId}`, joined.personId);
    location.replace(joined ? `${location.pathname}?t=${joined.tripId}` : location.pathname);
    return;
  }

  if (!tripId) {
    showLandingPage();
    return;
  }

  const [loaded, info] = await Promise.all([syncLoad(), Share.load()]);
  if (loaded && info) enterTrip();
  else if (Auth.signedIn) showLandingPage(); // a trip that can't be opened: back to the list
})();

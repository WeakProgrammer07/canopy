/* =========================================================================
   Canopy — Client App
   Backed by native Blood HTTP server + Obsidian Markdown & local Git CLI
   Tasks (`tasks.md`) are strictly separate from Custom Lists (`lists/*.md`)
   ========================================================================= */

// =========================================================================
// Location-agnostic PlainDate helpers (uses Temporal.PlainDate when native)
// =========================================================================

const hasNativeTemporal = typeof globalThis.Temporal !== 'undefined' && typeof globalThis.Temporal.PlainDate === 'function';

function pad2(n) {
  return String(n).padStart(2, '0');
}

function isLeapYear(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysInMonth(y, m) {
  if (m === 2) return isLeapYear(y) ? 29 : 28;
  if ([4, 6, 9, 11].includes(m)) return 30;
  return 31;
}

function parsePlainDate(iso) {
  if (!iso || typeof iso !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

function formatPlainDate(d) {
  return `${String(d.year).padStart(4, '0')}-${pad2(d.month)}-${pad2(d.day)}`;
}

function todayPlainIso() {
  if (hasNativeTemporal) {
    return globalThis.Temporal.Now.plainDateISO().toString();
  }
  const now = new Date();
  return formatPlainDate({
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  });
}

function addDaysIso(iso, delta) {
  if (hasNativeTemporal) {
    return globalThis.Temporal.PlainDate.from(iso).add({ days: delta }).toString();
  }
  const d = parsePlainDate(iso);
  if (!d) return iso;
  let { year, month, day } = d;
  day += delta;
  while (day > daysInMonth(year, month)) {
    day -= daysInMonth(year, month);
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  while (day < 1) {
    month -= 1;
    if (month < 1) { month = 12; year -= 1; }
    day += daysInMonth(year, month);
  }
  return formatPlainDate({ year, month, day });
}

function addMonthsIso(iso, delta) {
  if (hasNativeTemporal) {
    return globalThis.Temporal.PlainDate.from(iso).add({ months: delta }).toString();
  }
  const d = parsePlainDate(iso);
  if (!d) return iso;
  const totalMonths = d.year * 12 + (d.month - 1) + delta;
  const year = Math.floor(totalMonths / 12);
  const month = ((totalMonths % 12) + 12) % 12 + 1;
  const day = Math.min(d.day, daysInMonth(year, month));
  return formatPlainDate({ year, month, day });
}

function weekdayOfIso(iso) {
  if (hasNativeTemporal) {
    const dow = globalThis.Temporal.PlainDate.from(iso).dayOfWeek;
    return dow === 7 ? 0 : dow;
  }
  const d = parsePlainDate(iso);
  if (!d) return 0;
  const t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
  let y = d.year;
  if (d.month < 3) y -= 1;
  return (y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) + t[d.month - 1] + d.day) % 7;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function formatHumanDate(iso) {
  const d = parsePlainDate(iso);
  if (!d) return iso;
  return `${WEEKDAY_LONG[weekdayOfIso(iso)]}, ${MONTH_NAMES[d.month - 1].slice(0, 3)} ${d.day}`;
}

function formatShortDate(iso) {
  const d = parsePlainDate(iso);
  if (!d) return iso;
  return `${MONTH_NAMES[d.month - 1].slice(0, 3)} ${d.day}`;
}

// =========================================================================
// State
// =========================================================================

const state = {
  snapshot: null,
  activeView: 'calendar', // 'calendar' | 'weekly' | 'tasks' | 'timer' | 'list:<id>'
  calCursor: todayPlainIso(),
  weeklyCursor: todayPlainIso(),
  weeklyMode: localStorage.getItem('canopy-weekly-mode') === 'week' ? 'week' : 'day',
  selectedDate: todayPlainIso(),
  searchQuery: '',
  taskScope: 'all',
  priorityFilter: 'all',
  tagFilter: '',
  sortBy: 'due',
  expandedTasks: new Set(),
  draftSubtasks: [],
  editingListItemId: '',
  pendingDeleteListId: '',
  syncing: false,
  obsSyncing: false,
  gcalSyncing: false,
  sidebarCollapsed: false,
  liveConnected: false,
  liveSource: null,
  liveRefreshTimer: null,
  lastRevision: 0,
  noteDate: todayPlainIso(),
  noteTab: 'write',
  currentNote: null,
  notesIndex: null,
  noteDirty: false,
  noteSaveTimer: null,
  hw: {
    tool: 'pen',
    size: 3.2,
    paper: 'ruled',
    pencilOnly: false,
    autoPalmDetected: false,
    height: 820,
    strokes: [],
    pages: [{ strokes: [], height: 820 }],
    pageIndex: 0,
    activeStroke: null,
    activePointerId: null,
    activePointerType: null,
    activeStrokeStartedAt: 0,
    activeTouchIds: new Set(),
    lastPenTime: 0,
    converting: false,
    convertLabel: '',
    savingSketch: false,
  },

  pomo: {
    mode: 'focus',
    running: false,
    remainingSec: 25 * 60,
    totalSec: 25 * 60,
    endsAtMs: 0,
    cycle: 1,
    linkedTaskId: '',
    linkedTaskTitle: '',
    startedAtHm: '',
    revision: 0,
    intervalId: null,
  },
};

const PRIORITY_RANK = { urgent: 4, high: 3, medium: 2, low: 1, none: 0 };
const RING_CIRCUMFERENCE = 2 * Math.PI * 98;

// =========================================================================
// API & Toast
// =========================================================================

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (_) {
    data = { message: text };
  }
  if (!res.ok) {
    const msg = (data && (data.message || data.stderr || data.error)) || `Request failed (${res.status})`;
    const err = new Error(msg);
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data;
}

function showToast(message, isError = false) {
  const region = document.getElementById('toast-region');
  const el = document.createElement('div');
  el.className = isError ? 'toast is-error' : 'toast';
  el.textContent = message;
  region.appendChild(el);
  setTimeout(() => el.remove(), isError ? 4800 : 2800);
}

// =========================================================================
// Theme (Modern Web Guidance dark-mode-toggle)
// =========================================================================

const systemDarkMq = window.matchMedia('(prefers-color-scheme: dark)');

function getStoredTheme() {
  try { return localStorage.getItem('color-scheme'); } catch (_) { return null; }
}

function syncBrowserThemeColor() {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  requestAnimationFrame(() => {
    const bg = getComputedStyle(document.body).backgroundColor;
    if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
      meta.content = bg;
    }
  });
}

function applyThemeMeta(stored) {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.content = stored === 'light' || stored === 'dark' ? stored : 'light dark';
  updateThemeControlsUI();
  syncBrowserThemeColor();
  if (state.activeView === 'notes' && state.noteTab === 'handwrite') {
    requestAnimationFrame(() => resizeAndRedrawHandwriteCanvas());
  }
}

function getStoredPalette() {
  try { return localStorage.getItem('canopy-palette') || 'forest'; } catch (_) { return 'forest'; }
}

function applyPalette(palette) {
  const valid = ['forest', 'meadow', 'pine', 'lichen', 'fern', 'sage', 'coastal', 'alpine', 'glacier', 'lagoon', 'fjord', 'mist', 'desert', 'cedar', 'maple', 'orchard', 'amber', 'sienna', 'dusk', 'lavender', 'rosehip', 'driftwood', 'slate', 'basalt'];
  const next = valid.includes(palette) ? palette : 'forest';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('canopy-palette', next); } catch (_) {}
  for (const r of document.querySelectorAll('#palette-selector input[name="palette"]')) {
    r.checked = r.value === next;
  }
  updateThemeControlsUI();
  syncBrowserThemeColor();
}

function updateThemeControlsUI() {
  const stored = getStoredTheme();
  const value = stored === 'light' || stored === 'dark' ? stored : 'system';
  for (const r of document.querySelectorAll('#theme-selector input[name="theme"]')) {
    r.checked = r.value === value;
  }
  const palette = getStoredPalette();
  for (const r of document.querySelectorAll('#palette-selector input[name="palette"]')) {
    r.checked = r.value === palette;
  }
  const sysLabel = document.getElementById('theme-system-label');
  if (sysLabel) {
    sysLabel.textContent = `System (${systemDarkMq.matches ? 'dark' : 'light'})`;
  }
  const resetBtn = document.getElementById('btn-reset-appearance');
  if (resetBtn) {
    resetBtn.hidden = value === 'system' && palette === 'forest';
  }
}

function setThemePreference(choice) {
  try {
    if (choice === 'light' || choice === 'dark') localStorage.setItem('color-scheme', choice);
    else localStorage.removeItem('color-scheme');
  } catch (_) {}
  applyThemeMeta(choice === 'system' ? null : choice);
}

systemDarkMq.addEventListener('change', () => {
  updateThemeControlsUI();
  syncBrowserThemeColor();
});
window.addEventListener('storage', (e) => {
  if (e.key === 'color-scheme') applyThemeMeta(e.newValue);
  if (e.key === 'canopy-palette') applyPalette(e.newValue || 'forest');
});

// =========================================================================
// Responsive Swipeable Drawer & Modal Fallbacks
// =========================================================================

const mobileMq = window.matchMedia('(max-width: 960px)');
const drawerEl = document.getElementById('mobile-drawer');
const drawerScroller = drawerEl.querySelector('.Drawer-scroller');
const drawerSheet = drawerEl.querySelector('.Drawer-sheet');
const drawerCloseBtn = document.getElementById('drawer-close');
const menuTriggerBtn = document.getElementById('btn-menu-trigger');

async function openMobileDrawer() {
  renderDrawerContents();
  drawerEl.showModal();
  if (!CSS.supports('scroll-initial-target', 'nearest')) {
    drawerScroller.scrollTo({ left: drawerScroller.offsetWidth, behavior: 'instant' });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }
  drawerScroller.scrollTo({ left: 0, behavior: 'auto' });
}

function closeMobileDrawer() {
  if (!drawerEl.open) return;
  drawerScroller.scrollTo({ left: drawerScroller.offsetWidth, behavior: 'auto' });
}

function setupDrawer() {
  if (!CSS.supports('animation-timeline: scroll()')) {
    drawerScroller.addEventListener('scroll', () => {
      const w = drawerSheet.offsetWidth || 280;
      const ratio = Math.max(0, Math.min(1, 1 - drawerScroller.scrollLeft / w));
      drawerEl.style.setProperty('--drawer-backdrop', String(ratio));
    });
  }

  const visibleThreshold = 1 / Math.max(320, window.innerWidth);
  const observer = new IntersectionObserver(
    (entries) => {
      const entry = entries.at(-1);
      if (!entry) return;
      if (entry.intersectionRatio < visibleThreshold && drawerEl.open) {
        drawerEl.close();
        menuTriggerBtn.setAttribute('aria-expanded', 'false');
      }
      if (entry.intersectionRatio === 1 && drawerEl.open) {
        menuTriggerBtn.setAttribute('aria-expanded', 'true');
      }
    },
    { root: drawerEl, threshold: [visibleThreshold, 1] }
  );
  observer.observe(drawerSheet);

  drawerCloseBtn.addEventListener('click', closeMobileDrawer);
  drawerEl.addEventListener('click', (e) => {
    if (!drawerSheet.contains(e.target)) closeMobileDrawer();
  });
  drawerEl.addEventListener('cancel', (e) => {
    if (e.cancelable) {
      e.preventDefault();
      closeMobileDrawer();
    }
  });
}

function installModalFallbacks() {
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog.modal[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e, dialog); });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dialog)) dialog.close();
      });
    }
  }
  for (const dialog of document.querySelectorAll('dialog.modal')) {
    dialog.addEventListener('close', () => { dialog.returnValue = ''; });
  }
  for (const btn of document.querySelectorAll('[data-close-dialog]')) {
    btn.addEventListener('click', () => {
      const d = document.getElementById(btn.getAttribute('data-close-dialog'));
      if (d && d.open) d.close();
    });
  }
}

// =========================================================================
// Data Selectors
// =========================================================================

function allTasks() {
  return state.snapshot?.tasks || [];
}

function findTaskById(id) {
  return allTasks().find((t) => t.id === id) || null;
}

function findListById(id) {
  return state.snapshot?.lists.find((l) => l.id === id) || null;
}

function matchesSearch(text) {
  const q = state.searchQuery.trim().toLowerCase();
  if (!q) return true;
  return text.toLowerCase().includes(q);
}

function daysBetweenIso(startIso, endIso) {
  const s = parsePlainDate(startIso);
  const e = parsePlainDate(endIso);
  if (!s || !e) return 0;
  const msStart = Date.UTC(s.year, s.month - 1, s.day);
  const msEnd = Date.UTC(e.year, e.month - 1, e.day);
  return Math.round((msEnd - msStart) / 86400000);
}

function eventOccursOnDate(ev, isoDate) {
  if (!ev.date) return false;
  const start = ev.date;
  const end = ev.end_date || ev.date;
  if (isoDate >= start && isoDate <= end) return true;
  const rec = (ev.recurrence || 'none').toLowerCase();
  if (rec === 'none' || isoDate < start) return false;
  const s = parsePlainDate(start);
  const t = parsePlainDate(isoDate);
  if (!s || !t) return false;
  if (rec === 'daily') return true;
  if (rec === 'weekdays') {
    const dow = weekdayOfIso(isoDate);
    return dow >= 1 && dow <= 5;
  }
  if (rec === 'weekly') return weekdayOfIso(start) === weekdayOfIso(isoDate);
  if (rec === 'biweekly') {
    const diff = daysBetweenIso(start, isoDate);
    return diff >= 0 && diff % 14 === 0;
  }
  if (rec === 'monthly') return t.day === Math.min(s.day, daysInMonth(t.year, t.month));
  if (rec === 'yearly') return t.month === s.month && t.day === Math.min(s.day, daysInMonth(t.year, t.month));
  return false;
}

function taskOccursOnDate(task, isoDate) {
  if (!task.due_date) return false;
  if (task.due_date === isoDate) return true;
  if (task.done) return false;
  const rec = (task.recurrence || 'none').toLowerCase();
  if (rec === 'none' || isoDate < task.due_date) return false;
  const s = parsePlainDate(task.due_date);
  const t = parsePlainDate(isoDate);
  if (!s || !t) return false;
  if (rec === 'daily') return true;
  if (rec === 'weekdays') {
    const dow = weekdayOfIso(isoDate);
    return dow >= 1 && dow <= 5;
  }
  if (rec === 'weekly') return weekdayOfIso(task.due_date) === weekdayOfIso(isoDate);
  if (rec === 'biweekly') {
    const diff = daysBetweenIso(task.due_date, isoDate);
    return diff >= 0 && diff % 14 === 0;
  }
  if (rec === 'monthly') return t.day === Math.min(s.day, daysInMonth(t.year, t.month));
  if (rec === 'yearly') return t.month === s.month && t.day === Math.min(s.day, daysInMonth(t.year, t.month));
  return false;
}

function getItemsForDate(isoDate, { includeWeekly = false } = {}) {
  const tasks = allTasks()
    .filter((t) => taskOccursOnDate(t, isoDate) && matchesSearch(`${t.title} ${t.tags.join(' ')} ${t.notes}`))
    .sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      const at = a.due_time || '99:99';
      const bt = b.due_time || '99:99';
      if (at !== bt) return at.localeCompare(bt);
      return (PRIORITY_RANK[b.priority] || 0) - (PRIORITY_RANK[a.priority] || 0);
    });
  const events = (state.snapshot?.events || [])
    .filter((ev) => (includeWeekly || (ev.scope || 'main') !== 'weekly') && eventOccursOnDate(ev, isoDate) && matchesSearch(`${ev.title} ${ev.notes}`))
    .sort((a, b) => {
      const aAll = Boolean(a.all_day || !a.start_time);
      const bAll = Boolean(b.all_day || !b.start_time);
      if (aAll !== bAll) return aAll ? -1 : 1;
      return (a.start_time || '').localeCompare(b.start_time || '') || (a.title || '').localeCompare(b.title || '');
    });
  return { tasks, events };
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function parseTagsInput(raw) {
  return Array.from(new Set(
    String(raw || '')
      .split(/[\s,]+/)
      .map((s) => s.replace(/^#/, '').trim())
      .filter(Boolean)
  ));
}

function capitalize(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

// =========================================================================
// Refresh & Render
// =========================================================================

const STATE_CACHE_KEY = 'canopy-state-cache';
let vaultAssetsPromise = null;

function loadCachedState() {
  try {
    const raw = localStorage.getItem(STATE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.events) && Array.isArray(parsed.tasks)) {
      return parsed;
    }
  } catch (_) {}
  return null;
}

function saveCachedState(snapshot) {
  try {
    if (snapshot) localStorage.setItem(STATE_CACHE_KEY, JSON.stringify(snapshot));
  } catch (_) {}
}

function loadStylesheetOnce(href) {
  if (document.querySelector(`link[rel="stylesheet"][href="${href}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.appendChild(link);
}

function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === '1') resolve();
      else {
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', reject, { once: true });
      }
      return;
    }
    const s = document.createElement('script');
    s.src = src;
    s.async = false;
    s.addEventListener('load', () => { s.dataset.loaded = '1'; resolve(); }, { once: true });
    s.addEventListener('error', reject, { once: true });
    document.body.appendChild(s);
  });
}

function ensureVaultAssetsLoaded() {
  if (window.CanopyVault) return Promise.resolve();
  if (vaultAssetsPromise) return vaultAssetsPromise;
  loadStylesheetOnce('/vendor/katex/katex.min.css');
  vaultAssetsPromise = (async () => {
    await loadScriptOnce('/vendor/katex/katex.min.js');
    await loadScriptOnce('/vendor/cm6/cm6.bundle.js');
    await loadScriptOnce('/obsidian.js?v=30');
  })().catch((err) => {
    vaultAssetsPromise = null;
    console.warn('Could not load Vault assets:', err);
  });
  return vaultAssetsPromise;
}

async function refreshState() {
  try {
    const next = await api('/api/state');
    state.snapshot = next;
    saveCachedState(next);
    if (typeof state.snapshot.revision === 'number') {
      state.lastRevision = Math.max(state.lastRevision, state.snapshot.revision);
    }
    if (state.snapshot.timer) {
      applyServerTimerState(state.snapshot.timer, { fromStream: false });
    } else if (!state.pomo.running) {
      syncPomoDurationFromConfig();
    }
    if (state.activeView.startsWith('list:') && !findListById(state.activeView.slice(5))) {
      state.activeView = 'tasks';
    }
    renderAll();
  } catch (err) {
    if (!state.snapshot) {
      showToast(`Could not load workspace: ${err.message}`, true);
    }
  }
}

function renderAll() {
  if (!state.snapshot) return;
  renderSidebarAndNav();
  renderGitStatus();
  renderTopbar();

  const isCalendar = state.activeView === 'calendar';
  const isWeekly = state.activeView === 'weekly';
  const isTasks = state.activeView === 'tasks';
  const isNotes = state.activeView === 'notes';
  const isVault = state.activeView === 'vault';
  const isTimer = state.activeView === 'timer';
  const isListsOverview = state.activeView === 'lists';
  const isList = state.activeView.startsWith('list:');

  document.getElementById('view-calendar').hidden = !isCalendar;
  document.getElementById('view-weekly').hidden = !isWeekly;
  document.getElementById('view-tasks').hidden = !isTasks;
  document.getElementById('view-notes').hidden = !isNotes;
  document.getElementById('view-vault').hidden = !isVault;
  document.getElementById('view-lists').hidden = !isListsOverview;
  document.getElementById('view-list').hidden = !isList;
  document.getElementById('view-timer').hidden = !isTimer;
  document.body.classList.toggle('is-vault-view', isVault);

  const calGcalBtn = document.getElementById('cal-gcal-sync');
  if (calGcalBtn) {
    const gcal = state.snapshot.gcal_status || {};
    calGcalBtn.hidden = !gcal.enabled;
    calGcalBtn.disabled = state.gcalSyncing;
    calGcalBtn.textContent = state.gcalSyncing ? 'Syncing Google...' : 'Sync Google';
  }

  if (isCalendar) {
    renderCalendar();
    renderDayPane('calendar');
  } else if (isWeekly) {
    renderWeekly();
    renderDayPane('weekly');
  } else if (isTasks) {
    renderTasksView();
  } else if (isNotes) {
    renderNotesView();
    if (!state.noteDirty) loadDailyNoteView(state.noteDate, { silent: true });
  } else if (isListsOverview) {
    renderListsOverview();
  } else if (isList) {
    renderCustomListView();
  } else if (isTimer) {
    renderTimerView();
  }

  updateMiniTimerPill();
  if (drawerEl.open) renderDrawerContents();
}

function updateHandwritingBodyClass() {
  document.body.classList.toggle('is-handwriting', state.activeView === 'notes' && state.noteTab === 'handwrite');
}

function setActiveView(view) {
  const prevView = state.activeView;
  if (prevView === 'notes' && view !== 'notes') {
    if (state.noteDirty) saveCurrentDailyNote({ silent: true });
    stopDictation();
  }
  state.activeView = view;
  state.tagFilter = '';
  state.editingListItemId = '';
  if (drawerEl.open) closeMobileDrawer();
  updateHandwritingBodyClass();
  renderAll();
  if (view === 'vault' && prevView !== 'vault') {
    if (window.CanopyVault) {
      window.CanopyVault.onActivate?.();
    } else {
      ensureVaultAssetsLoaded().then(() => {
        if (state.activeView === 'vault') window.CanopyVault?.onActivate?.();
      });
    }
  }
}

// =========================================================================
// Sidebar, Mobile Tabbar & Drawer
// =========================================================================

function renderSidebarAndNav() {
  const activeTaskCount = allTasks().filter((t) => !t.done).length;
  document.getElementById('count-tasks').textContent = activeTaskCount > 0 ? String(activeTaskCount) : '';
  const listsCountEl = document.getElementById('count-lists');
  if (listsCountEl) {
    const nLists = (state.snapshot.lists || []).length;
    listsCountEl.textContent = nLists > 0 ? String(nLists) : '';
  }
  document.getElementById('count-timer').textContent = state.pomo.running ? formatClock(state.pomo.remainingSec) : '';

  const navMatch = state.activeView.startsWith('list:') ? 'lists' : state.activeView;
  for (const btn of document.querySelectorAll('.nav-item[data-nav]')) {
    btn.classList.toggle('is-active', btn.dataset.nav === navMatch);
  }
  for (const btn of document.querySelectorAll('.tabbar-btn[data-nav]')) {
    btn.classList.toggle('is-active', btn.dataset.nav === navMatch);
  }
}

function renderDrawerContents() {
  const body = document.getElementById('drawer-body');
  if (!state.snapshot) return;
  body.innerHTML = '';

  const activeCount = allTasks().filter((t) => !t.done).length;
  const nLists = (state.snapshot.lists || []).length;
  const timerMeta = state.pomo.running ? formatClock(state.pomo.remainingSec) : '';
  const navMatch = state.activeView.startsWith('list:') ? 'lists' : state.activeView;

  const groups = [
    {
      label: 'Schedule',
      items: [
        {
          key: 'calendar',
          label: 'Calendar',
          svg: '<svg class="nav-svg" aria-hidden="true" viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 3v3M16 3v3M3.5 9.5h17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
        },
        {
          key: 'weekly',
          label: 'Weekly',
          svg: '<svg class="nav-svg" aria-hidden="true" viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 9.5h17M9 9.5v11M15 9.5v11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
        },
      ],
    },
    {
      label: 'Focus',
      items: [
        {
          key: 'tasks',
          label: 'Tasks',
          meta: activeCount > 0 ? String(activeCount) : '',
          svg: '<svg class="nav-svg" aria-hidden="true" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8.5 12.2l2.3 2.3 4.7-4.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        },
        {
          key: 'lists',
          label: 'Lists',
          meta: nLists > 0 ? String(nLists) : '',
          svg: '<svg class="nav-svg" aria-hidden="true" viewBox="0 0 24 24"><path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
        },
        {
          key: 'timer',
          label: 'Timer',
          meta: timerMeta,
          svg: '<svg class="nav-svg" aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="13" r="7.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 9.2V13l2.6 1.6M9.5 3.5h5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
        },
      ],
    },
    {
      label: 'Writing',
      items: [
        {
          key: 'notes',
          label: 'Notes',
          svg: '<svg class="nav-svg" aria-hidden="true" viewBox="0 0 24 24"><path d="M6.5 4.5h8l3.5 3.5v11.5a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 19.5v-13.5A1.5 1.5 0 0 1 6.5 4.5Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M14.5 4.5v3.5H18M8.5 12h7M8.5 15.5h5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
        },
        {
          key: 'vault',
          label: 'Vault',
          svg: '<svg class="nav-svg" aria-hidden="true" viewBox="0 0 24 24"><path d="M4.5 6.5A2 2 0 0 1 6.5 4.5h4l2 2h5a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-11Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9.5 12.5h5M9.5 15.5h3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
        },
      ],
    },
  ];

  const nav = document.createElement('nav');
  nav.className = 'nav-group';
  nav.setAttribute('aria-label', 'Primary');

  for (const group of groups) {
    const groupLabel = document.createElement('div');
    groupLabel.className = 'sidebar-group-label';
    groupLabel.textContent = group.label;
    nav.appendChild(groupLabel);

    const ul = document.createElement('ul');
    ul.className = 'nav-list';
    ul.setAttribute('role', 'list');
    for (const item of group.items) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `nav-item${navMatch === item.key ? ' is-active' : ''}`;
      btn.innerHTML = `${item.svg}<span class="nav-label">${escapeHtml(item.label)}</span>${item.meta ? `<span class="nav-meta">${escapeHtml(item.meta)}</span>` : ''}`;
      btn.addEventListener('click', () => setActiveView(item.key));
      li.appendChild(btn);
      ul.appendChild(li);
    }
    nav.appendChild(ul);
  }
  body.appendChild(nav);

  const footer = document.createElement('div');
  footer.className = 'sidebar-footer';
  const gs = state.snapshot.git_status;

  const syncCard = document.createElement('div');
  syncCard.className = 'sync-card';

  const syncRow = document.createElement('div');
  syncRow.className = 'sync-row';
  syncRow.innerHTML = `<div class="sync-info"><span class="sync-dot ${gs.dirty_count > 0 ? 'is-dirty' : ''}" aria-hidden="true"></span><span class="sync-branch">${escapeHtml(gs.branch || 'main')}</span><span class="sync-state">${gs.dirty_count > 0 ? `${gs.dirty_count} changed` : 'Synced'}</span></div>`;

  const syncSub = document.createElement('div');
  syncSub.className = 'sync-sub';
  syncSub.textContent = document.getElementById('git-sub-label')?.textContent || 'Local vault';

  const syncActions = document.createElement('div');
  syncActions.className = 'sync-actions';

  const pullBtn = document.createElement('button');
  pullBtn.type = 'button';
  pullBtn.className = 'footer-link-btn sync-action-btn';
  pullBtn.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13"><path d="M12 4v12m0 0l-4-4m4 4l4-4M5 20h14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Pull</span>';
  pullBtn.addEventListener('click', () => runGitAction('/api/git/pull', 'Pull'));

  const syncBtn = document.createElement('button');
  syncBtn.type = 'button';
  syncBtn.className = 'footer-link-btn sync-action-btn is-primary';
  syncBtn.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13"><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8m0-4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16m0 4v-4h-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>${state.syncing ? 'Syncing...' : 'Sync'}</span>`;
  syncBtn.addEventListener('click', () => runGitAction('/api/git/sync', 'Sync'));

  syncActions.append(pullBtn, syncBtn);
  syncCard.append(syncRow, syncSub, syncActions);

  const settingsBtn = document.createElement('button');
  settingsBtn.type = 'button';
  settingsBtn.className = 'footer-link-btn sidebar-settings-btn';
  settingsBtn.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14"><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1Z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg><span>Settings</span>';
  settingsBtn.addEventListener('click', () => {
    closeMobileDrawer();
    openSettingsDialog();
  });

  footer.append(syncCard, settingsBtn);
  body.appendChild(footer);
}

function renderTopbar() {
  const crumb = document.getElementById('topbar-crumb');
  const addBtn = document.getElementById('btn-primary-add');
  let title = 'Calendar';

  if (state.activeView === 'calendar') {
    title = 'Calendar';
    addBtn.textContent = 'New event';
    addBtn.hidden = false;
  } else if (state.activeView === 'weekly') {
    title = 'Weekly';
    addBtn.textContent = 'New weekly';
    addBtn.hidden = false;
  } else if (state.activeView === 'tasks') {
    title = 'Tasks';
    addBtn.textContent = 'New task';
    addBtn.hidden = false;
  } else if (state.activeView === 'notes') {
    title = `Notes / ${state.noteDate}`;
    addBtn.hidden = true;
  } else if (state.activeView === 'vault') {
    title = 'Vault';
    addBtn.textContent = 'New note';
    addBtn.hidden = false;
  } else if (state.activeView === 'timer') {
    title = 'Timer';
    addBtn.hidden = true;
  } else if (state.activeView === 'lists') {
    title = 'Lists';
    addBtn.textContent = 'New list';
    addBtn.hidden = false;
  } else if (state.activeView.startsWith('list:')) {
    const l = findListById(state.activeView.slice(5));
    title = l ? `Lists / ${l.name}` : 'List';
    addBtn.textContent = 'New list';
    addBtn.hidden = false;
  }

  crumb.textContent = title;
  updateDocumentTitle(title);
}

function updateDocumentTitle(viewTitle) {
  const base = viewTitle || document.getElementById('topbar-crumb').textContent || 'Canopy';
  if (state.pomo.running) {
    document.title = `${formatClock(state.pomo.remainingSec)} — Canopy`;
  } else {
    document.title = `${base} — Canopy`;
  }
}

// =========================================================================
// Git Status & Sync
// =========================================================================

function renderGitStatus() {
  const gs = state.snapshot.git_status;
  const cfg = state.snapshot.config;
  const dot = document.getElementById('git-dot');
  const branch = document.getElementById('git-branch-label');
  const dirty = document.getElementById('git-dirty-label');
  const sub = document.getElementById('git-sub-label');
  const syncBtn = document.getElementById('btn-git-sync');

  dot.className = 'sync-dot';
  if (!gs.is_git_repo || gs.has_conflicts || !gs.last_sync_ok) dot.classList.add('is-error');
  else if (gs.dirty_count > 0 || gs.ahead > 0 || gs.behind > 0) dot.classList.add('is-dirty');

  branch.textContent = gs.is_git_repo ? (gs.branch || 'main') : 'No Git';
  if (gs.has_conflicts) dirty.textContent = 'Conflict';
  else if (gs.dirty_count > 0) dirty.textContent = `${gs.dirty_count} changed`;
  else if (gs.ahead > 0 || gs.behind > 0) dirty.textContent = `${gs.ahead} ahead`;
  else dirty.textContent = 'Synced';

  const parts = [];
  if (state.liveConnected) parts.push('Live');
  if (gs.subfolder) parts.push(gs.subfolder);
  parts.push(gs.has_remote ? 'GitHub connected' : 'Local repository');
  if (cfg.auto_sync_minutes > 0) parts.push(`auto ${cfg.auto_sync_minutes}m`);
  sub.textContent = parts.join(' / ');

  syncBtn.disabled = state.syncing;
  syncBtn.textContent = state.syncing ? 'Syncing...' : 'Sync';
}

async function runGitAction(endpoint, label) {
  if (state.syncing) return;
  state.syncing = true;
  renderGitStatus();
  try {
    const res = await api(endpoint, { method: 'POST', body: '{}' });
    showToast(res.message || `${label} complete.`);
    await refreshState();
    if (document.getElementById('settings-dialog').open) populateSettingsModal();
  } catch (err) {
    showToast(`${label}: ${err.message}`, true);
    await refreshState();
    if (document.getElementById('settings-dialog').open) populateSettingsModal();
  } finally {
    state.syncing = false;
    renderGitStatus();
  }
}

// =========================================================================
// Simple Calendar Rendering
// =========================================================================

function renderCalendar() {
  const board = document.getElementById('calendar-board');
  const label = document.getElementById('cal-period-label');
  const cursor = parsePlainDate(state.calCursor) || parsePlainDate(todayPlainIso());
  const today = todayPlainIso();

  board.innerHTML = '';
  label.textContent = `${MONTH_NAMES[cursor.month - 1]} ${cursor.year}`;

  const headRow = document.createElement('div');
  headRow.className = 'cal-weekdays';
  for (const wd of WEEKDAY_SHORT) {
    const el = document.createElement('div');
    el.className = 'cal-weekday';
    el.textContent = wd;
    headRow.appendChild(el);
  }
  board.appendChild(headRow);

  const grid = document.createElement('div');
  grid.className = 'cal-grid';

  const firstOfMonth = formatPlainDate({ year: cursor.year, month: cursor.month, day: 1 });
  const startOffset = weekdayOfIso(firstOfMonth);
  const gridStart = addDaysIso(firstOfMonth, -startOffset);

  for (let i = 0; i < 42; i++) {
    const iso = addDaysIso(gridStart, i);
    const d = parsePlainDate(iso);
    const cell = document.createElement('div');
    cell.className = 'cal-cell';
    if (d.month !== cursor.month) cell.classList.add('is-other-month');
    if (iso === today) cell.classList.add('is-today');
    if (iso === state.selectedDate) cell.classList.add('is-selected');
    cell.tabIndex = 0;
    cell.setAttribute('aria-label', `${MONTH_NAMES[d.month - 1]} ${d.day}, ${d.year}`);

    const dayNum = document.createElement('span');
    dayNum.className = 'cal-day-num';
    dayNum.textContent = String(d.day);
    cell.appendChild(dayNum);

    const { events } = getItemsForDate(iso, { includeWeekly: false });

    const entries = document.createElement('div');
    entries.className = 'cal-entries';
    for (const ev of events.slice(0, 3)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cal-entry';
      const dot = document.createElement('span');
      dot.className = 'cal-dot';
      dot.style.background = ev.color || '#5c7461';
      const txt = document.createElement('span');
      txt.className = 'cal-entry-text';
      txt.textContent = ev.start_time && !ev.all_day ? `${ev.start_time} ${ev.title}` : ev.title;
      btn.append(dot, txt);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        state.selectedDate = iso;
        renderDayPane('calendar');
        openEventDialog(ev);
      });
      entries.appendChild(btn);
    }
    if (events.length > 3) {
      const more = document.createElement('span');
      more.className = 'cal-more';
      more.textContent = `+${events.length - 3} more`;
      entries.appendChild(more);
    }
    cell.appendChild(entries);

    if (events.length > 0) {
      const dots = document.createElement('div');
      dots.className = 'cal-mobile-dots';
      dots.setAttribute('aria-hidden', 'true');
      for (const ev of events.slice(0, 4)) {
        const dot = document.createElement('span');
        dot.className = 'cal-dot';
        dot.style.background = ev.color || '#5c7461';
        dots.appendChild(dot);
      }
      cell.appendChild(dots);
    }

    const selectDay = () => {
      state.selectedDate = iso;
      renderCalendar();
      renderDayPane('calendar');
    };
    cell.addEventListener('click', selectDay);
    cell.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectDay();
      }
    });

    grid.appendChild(cell);
  }
  board.appendChild(grid);
}

function parseHmToMinutes(hm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hm || '').trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

function formatHourLabel(hour) {
  if (hour === 0) return '12 AM';
  if (hour < 12) return `${hour} AM`;
  if (hour === 12) return '12 PM';
  return `${hour - 12} PM`;
}

function formatHourHm(hour) {
  return `${String(hour).padStart(2, '0')}:00`;
}

function layoutOverlappingBlocks(items) {
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  const clusters = [];
  for (const item of sorted) {
    let placed = false;
    for (const cluster of clusters) {
      if (item.startMin < cluster.endMin) {
        cluster.items.push(item);
        cluster.endMin = Math.max(cluster.endMin, item.endMin);
        placed = true;
        break;
      }
    }
    if (!placed) {
      clusters.push({ endMin: item.endMin, items: [item] });
    }
  }
  const out = [];
  for (const cluster of clusters) {
    const colEnds = [];
    for (const item of cluster.items) {
      let col = colEnds.findIndex((end) => end <= item.startMin);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(item.endMin);
      } else {
        colEnds[col] = item.endMin;
      }
      item._col = col;
    }
    const cols = Math.max(1, colEnds.length);
    for (const item of cluster.items) {
      item._cols = cols;
      out.push(item);
    }
  }
  return out;
}

function renderWeeklyTimeline(board, weekStart, today) {
  const START_HOUR = 6;
  const END_HOUR = 22;
  const HOUR_PX = 48;
  const MIN_START = START_HOUR * 60;
  const MIN_END = END_HOUR * 60;
  const weekEnd = addDaysIso(weekStart, 6);
  const activeDayIso = (state.selectedDate >= weekStart && state.selectedDate <= weekEnd)
    ? state.selectedDate
    : ((today >= weekStart && today <= weekEnd) ? today : weekStart);

  const scroller = document.createElement('div');
  scroller.className = 'week-timeline-scroll';
  const wrap = document.createElement('div');
  const isDayMode = (state.weeklyMode || 'day') !== 'week';
  wrap.className = `week-timeline-wrap${isDayMode ? ' is-day-mode' : ''}`;

  // Header row
  const head = document.createElement('div');
  head.className = 'week-timeline-head';
  const gHead = document.createElement('div');
  gHead.className = 'week-timeline-gutter-head';
  head.appendChild(gHead);

  const dayData = [];
  for (let i = 0; i < 7; i++) {
    const iso = addDaysIso(weekStart, i);
    const d = parsePlainDate(iso);
    const items = getItemsForDate(iso, { includeWeekly: true });
    dayData.push({ iso, d, idx: i, ...items });

    const dotCount = Math.min(3, items.events.length + items.tasks.length);
    const dotsHtml = dotCount > 0
      ? `<div class="week-head-dots">${items.events.slice(0, 3).map(ev => `<span class="week-head-dot" style="background:${escapeHtml(ev.color || '#5c7461')}"></span>`).join('')}${items.tasks.slice(0, Math.max(0, 3 - items.events.length)).map(() => '<span class="week-head-dot is-task"></span>').join('')}</div>`
      : '';

    const btn = document.createElement('button');
    btn.type = 'button';
    const isActive = iso === activeDayIso;
    btn.className = `week-timeline-day-head${iso === today ? ' is-today' : ''}${iso === state.selectedDate ? ' is-selected' : ''}${isActive ? ' is-active-day' : ''}`;
    btn.setAttribute('aria-pressed', String(isActive));
    btn.innerHTML = `<div class="week-day">${WEEKDAY_SHORT[i]}</div><div class="week-num">${d.day}</div>${dotsHtml}`;
    btn.addEventListener('click', () => {
      state.selectedDate = iso;
      renderWeekly();
      renderDayPane('weekly');
    });
    head.appendChild(btn);
  }
  wrap.appendChild(head);

  // All-day / untimed strip
  const allday = document.createElement('div');
  allday.className = 'week-timeline-allday';
  const adLabel = document.createElement('div');
  adLabel.className = 'week-timeline-allday-label';
  adLabel.textContent = 'All day';
  allday.appendChild(adLabel);

  const timedByDay = [];
  for (const day of dayData) {
    const cell = document.createElement('div');
    cell.className = `week-timeline-allday-cell${day.iso === state.selectedDate ? ' is-selected' : ''}${day.iso === activeDayIso ? ' is-active-day' : ''}`;
    const timed = [];

    for (const ev of day.events) {
      const startMin = !ev.all_day ? parseHmToMinutes(ev.start_time) : null;
      if (startMin === null) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'cal-entry';
        chip.innerHTML = `<span class="cal-dot" style="background:${escapeHtml(ev.color || '#5c7461')}"></span><span class="cal-entry-text">${escapeHtml(ev.title)}</span>`;
        chip.addEventListener('click', (e) => {
          e.stopPropagation();
          state.selectedDate = day.iso;
          renderDayPane('weekly');
          openEventDialog(ev);
        });
        cell.appendChild(chip);
      } else {
        const rawEnd = parseHmToMinutes(ev.end_time);
        const endMin = rawEnd !== null && rawEnd > startMin ? rawEnd : startMin + 60;
        timed.push({ kind: 'event', data: ev, startMin, endMin });
      }
    }

    for (const t of day.tasks) {
      const startMin = parseHmToMinutes(t.due_time);
      if (startMin === null) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `cal-entry${t.done ? ' is-done' : ''}`;
        chip.innerHTML = `<span class="cal-box"></span><span class="cal-entry-text">${escapeHtml(t.title)}</span>`;
        chip.addEventListener('click', (e) => {
          e.stopPropagation();
          state.selectedDate = day.iso;
          renderDayPane('weekly');
          openTaskDialog(t);
        });
        cell.appendChild(chip);
      } else {
        timed.push({ kind: 'task', data: t, startMin, endMin: startMin + 30 });
      }
    }

    timedByDay.push(timed);
    allday.appendChild(cell);
  }
  wrap.appendChild(allday);

  // Hourly grid body
  const body = document.createElement('div');
  body.className = 'week-timeline-body';

  const gutter = document.createElement('div');
  gutter.className = 'week-time-gutter';
  for (let h = START_HOUR; h < END_HOUR; h++) {
    const lbl = document.createElement('div');
    lbl.className = 'week-time-slot-label';
    lbl.textContent = formatHourLabel(h);
    gutter.appendChild(lbl);
  }
  body.appendChild(gutter);

  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();

  for (let i = 0; i < 7; i++) {
    const day = dayData[i];
    const col = document.createElement('div');
    col.className = `week-timeline-col${day.iso === state.selectedDate ? ' is-selected' : ''}${day.iso === activeDayIso ? ' is-active-day' : ''}`;

    for (let h = START_HOUR; h < END_HOUR; h++) {
      const slot = document.createElement('button');
      slot.type = 'button';
      slot.className = 'week-hour-slot';
      slot.setAttribute('aria-label', `Add weekly event on ${WEEKDAY_LONG[i]} ${day.d.day} at ${formatHourLabel(h)}`);
      slot.addEventListener('click', () => {
        state.selectedDate = day.iso;
        renderDayPane('weekly');
        openEventDialog(null, day.iso, 'weekly');
        document.getElementById('event-start-time').value = formatHourHm(h);
        document.getElementById('event-end-time').value = formatHourHm(Math.min(23, h + 1));
      });
      col.appendChild(slot);
    }

    const laidOut = layoutOverlappingBlocks(timedByDay[i]);
    for (const item of laidOut) {
      const clampedStart = Math.max(MIN_START, Math.min(MIN_END - 20, item.startMin));
      const clampedEnd = Math.max(clampedStart + 25, Math.min(MIN_END, item.endMin));
      const top = ((clampedStart - MIN_START) / 60) * HOUR_PX;
      const height = Math.max(22, ((clampedEnd - clampedStart) / 60) * HOUR_PX - 2);
      const widthPct = 100 / item._cols;
      const leftPct = item._col * widthPct;

      const block = document.createElement('button');
      block.type = 'button';
      block.className = `wt-event${item.kind === 'task' ? ' is-task' : ''}${item.kind === 'task' && item.data.done ? ' is-done' : ''}`;
      block.style.top = `${top}px`;
      block.style.height = `${height}px`;
      block.style.left = `calc(${leftPct}% + 2px)`;
      block.style.width = `calc(${widthPct}% - 4px)`;
      if (item.kind === 'event') {
        block.style.setProperty('--ev-color', item.data.color || '#5c7461');
      }
      const timeLabel = item.kind === 'event' ? (item.data.start_time || '') : (item.data.due_time || '');
      block.innerHTML = `<span class="wt-event-time">${escapeHtml(timeLabel)}</span><span class="wt-event-title">${escapeHtml(item.data.title)}</span>`;
      block.addEventListener('click', (e) => {
        e.stopPropagation();
        state.selectedDate = day.iso;
        renderDayPane('weekly');
        if (item.kind === 'event') openEventDialog(item.data);
        else openTaskDialog(item.data);
      });
      col.appendChild(block);
    }

    if (day.iso === today && nowMin >= MIN_START && nowMin <= MIN_END) {
      const line = document.createElement('div');
      line.className = 'week-now-line';
      line.style.top = `${((nowMin - MIN_START) / 60) * HOUR_PX}px`;
      col.appendChild(line);
    }

    body.appendChild(col);
  }

  wrap.appendChild(body);
  scroller.appendChild(wrap);
  board.appendChild(scroller);
}

function renderWeekly() {
  const board = document.getElementById('weekly-board');
  const label = document.getElementById('weekly-period-label');
  const today = todayPlainIso();
  const cursorIso = state.weeklyCursor || today;
  const mode = state.weeklyMode === 'week' ? 'week' : 'day';

  for (const btn of document.querySelectorAll('[data-weekly-mode]')) {
    const active = btn.dataset.weeklyMode === mode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  }

  board.innerHTML = '';

  const startOffset = weekdayOfIso(cursorIso);
  const weekStart = addDaysIso(cursorIso, -startOffset);
  const weekEnd = addDaysIso(weekStart, 6);
  label.textContent = `${formatShortDate(weekStart)} - ${formatShortDate(weekEnd)}`;

  renderWeeklyTimeline(board, weekStart, today);
}

function renderDayPane(view = 'calendar') {
  const isWeekly = view === 'weekly';
  const prefix = isWeekly ? 'weekly-day-pane' : 'day-pane';
  const iso = state.selectedDate;
  const today = todayPlainIso();
  document.getElementById(`${prefix}-title`).textContent = formatHumanDate(iso);
  const { tasks, events } = getItemsForDate(iso, { includeWeekly: isWeekly });
  const visibleTasks = isWeekly ? tasks : [];
  const total = events.length + visibleTasks.length;

  let countLabel = 'Nothing scheduled';
  if (total > 0) {
    if (isWeekly && visibleTasks.length > 0) {
      countLabel = `${events.length} event${events.length === 1 ? '' : 's'}, ${visibleTasks.length} task${visibleTasks.length === 1 ? '' : 's'}`;
    } else {
      countLabel = `${events.length} event${events.length === 1 ? '' : 's'}`;
    }
  }
  document.getElementById(`${prefix}-sub`).textContent = `${iso === today ? 'Today · ' : ''}${countLabel}`;

  const list = document.getElementById(`${prefix}-list`);
  list.innerHTML = '';

  if (total === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-note';
    empty.textContent = isWeekly ? 'No events or due tasks on this day.' : 'No events on this day.';
    list.appendChild(empty);
    return;
  }

  for (const ev of events) {
    const row = document.createElement('div');
    row.className = 'day-row';

    const left = document.createElement('div');
    left.className = 'day-row-left';

    const dot = document.createElement('span');
    dot.className = 'day-row-dot';
    dot.style.background = ev.color || '#5c7461';

    const info = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'day-row-title';
    title.textContent = ev.title;
    info.appendChild(title);

    const bits = [];
    if (ev.all_day) bits.push('All day');
    else if (ev.start_time) bits.push(ev.end_time ? `${ev.start_time} - ${ev.end_time}` : ev.start_time);
    if (ev.recurrence && ev.recurrence !== 'none') bits.push(`Repeats ${ev.recurrence}`);
    if (isWeekly && (ev.scope || 'main') === 'weekly') bits.push('Weekly only');
    if (bits.length > 0) {
      const meta = document.createElement('div');
      meta.className = 'day-row-meta';
      meta.textContent = bits.join(' · ');
      info.appendChild(meta);
    }
    if (ev.notes) {
      const note = document.createElement('div');
      note.className = 'day-row-note';
      note.textContent = ev.notes;
      info.appendChild(note);
    }
    left.append(dot, info);

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'quiet-btn';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => openEventDialog(ev));

    row.append(left, editBtn);
    list.appendChild(row);
  }

  for (const t of visibleTasks) {
    const row = document.createElement('div');
    row.className = 'day-row';

    const left = document.createElement('div');
    left.className = 'day-row-left';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'task-cb';
    cb.checked = t.done;
    cb.setAttribute('aria-label', `Mark "${t.title}" complete`);
    cb.addEventListener('change', () => toggleTask(t.id));

    const info = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'day-row-title';
    title.textContent = t.title;
    if (t.done) title.style.textDecoration = 'line-through';
    info.appendChild(title);

    const bits = [];
    if (t.due_time) bits.push(t.due_time);
    if (t.priority && t.priority !== 'none') bits.push(capitalize(t.priority));
    if (t.recurrence && t.recurrence !== 'none') bits.push(`Repeats ${t.recurrence}`);
    if (bits.length > 0) {
      const meta = document.createElement('div');
      meta.className = 'day-row-meta';
      meta.textContent = bits.join(' · ');
      info.appendChild(meta);
    }

    left.append(cb, info);

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'quiet-btn';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => openTaskDialog(t));

    row.append(left, editBtn);
    list.appendChild(row);
  }
}

// =========================================================================
// Tasks View (`tasks.md`)
// =========================================================================

function getVisibleTasks() {
  const today = todayPlainIso();
  let items = allTasks().slice();

  if (state.taskScope === 'today') {
    items = items.filter((t) => !t.done && t.due_date && t.due_date <= today);
  } else if (state.taskScope === 'upcoming') {
    items = items.filter((t) => !t.done && t.due_date && t.due_date >= today);
  } else if (state.taskScope === 'completed') {
    items = items.filter((t) => t.done);
  } else {
    items = items.filter((t) => !t.done);
  }

  if (state.priorityFilter !== 'all') {
    items = items.filter((t) => t.priority === state.priorityFilter);
  }
  if (state.tagFilter) {
    items = items.filter((t) => t.tags.includes(state.tagFilter));
  }
  if (state.searchQuery.trim()) {
    items = items.filter((t) => matchesSearch(`${t.title} ${t.tags.join(' ')} ${t.notes}`));
  }

  items.sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (state.sortBy === 'priority') {
      const diff = (PRIORITY_RANK[b.priority] || 0) - (PRIORITY_RANK[a.priority] || 0);
      if (diff !== 0) return diff;
    } else if (state.sortBy === 'title') {
      return a.title.localeCompare(b.title);
    }
    const ad = a.due_date || '9999-99-99';
    const bd = b.due_date || '9999-99-99';
    if (ad !== bd) return ad < bd ? -1 : 1;
    return (PRIORITY_RANK[b.priority] || 0) - (PRIORITY_RANK[a.priority] || 0);
  });

  return items;
}

function renderTasksView() {
  for (const btn of document.querySelectorAll('[data-task-scope]')) {
    btn.classList.toggle('is-active', btn.dataset.taskScope === state.taskScope);
  }

  const tagSet = new Set();
  for (const t of allTasks()) for (const tag of t.tags) tagSet.add(tag);

  const tagStrip = document.getElementById('tag-strip');
  tagStrip.innerHTML = '';
  if (tagSet.size > 0) {
    tagStrip.hidden = false;
    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = `tag-btn${state.tagFilter === '' ? ' is-active' : ''}`;
    allBtn.textContent = 'All tags';
    allBtn.addEventListener('click', () => { state.tagFilter = ''; renderTasksView(); });
    tagStrip.appendChild(allBtn);

    for (const tag of Array.from(tagSet).sort()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tag-btn${state.tagFilter === tag ? ' is-active' : ''}`;
      btn.textContent = `#${tag}`;
      btn.addEventListener('click', () => {
        state.tagFilter = state.tagFilter === tag ? '' : tag;
        renderTasksView();
      });
      tagStrip.appendChild(btn);
    }
  } else {
    tagStrip.hidden = true;
  }

  const container = document.getElementById('task-rows');
  container.innerHTML = '';
  const tasks = getVisibleTasks();
  const today = todayPlainIso();

  if (tasks.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-note';
    empty.textContent = 'No tasks here yet.';
    container.appendChild(empty);
    return;
  }

  for (const task of tasks) {
    const item = document.createElement('article');
    item.className = `task-item${task.done ? ' is-done' : ''}`;

    const line = document.createElement('div');
    line.className = 'task-main-line';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'task-cb';
    cb.checked = task.done;
    cb.setAttribute('aria-label', `Mark "${task.title}" ${task.done ? 'incomplete' : 'complete'}`);
    cb.addEventListener('change', () => toggleTask(task.id));

    const content = document.createElement('div');
    content.className = 'task-content';

    const title = document.createElement('div');
    title.className = 'task-name';
    title.textContent = task.title;
    content.appendChild(title);

    const meta = document.createElement('div');
    meta.className = 'task-meta';

    if (task.due_date) {
      const dueSpan = document.createElement('span');
      if (!task.done && task.due_date < today) dueSpan.className = 'meta-overdue';
      else if (!task.done && task.due_date === today) dueSpan.className = 'meta-today';
      dueSpan.textContent = `${formatShortDate(task.due_date)}${task.due_time ? ` ${task.due_time}` : ''}`;
      meta.appendChild(dueSpan);
    }

    if (task.priority && task.priority !== 'none') {
      const pSpan = document.createElement('span');
      if (task.priority === 'urgent' || task.priority === 'high') pSpan.className = 'meta-high';
      else if (task.priority === 'medium') pSpan.className = 'meta-medium';
      pSpan.textContent = capitalize(task.priority);
      meta.appendChild(pSpan);
    }

    if (task.recurrence && task.recurrence !== 'none') {
      const rSpan = document.createElement('span');
      rSpan.textContent = `Repeats ${task.recurrence}`;
      meta.appendChild(rSpan);
    }

    if (task.subtasks && task.subtasks.length > 0) {
      const doneSubs = task.subtasks.filter((s) => s.done).length;
      const sSpan = document.createElement('span');
      sSpan.textContent = `${doneSubs}/${task.subtasks.length} subtasks`;
      meta.appendChild(sSpan);
    }

    if (task.pomodoro_count > 0 || task.pomodoro_estimate > 0) {
      const pSpan = document.createElement('span');
      pSpan.textContent = task.pomodoro_estimate > 0
        ? `${task.pomodoro_count}/${task.pomodoro_estimate} sessions`
        : `${task.pomodoro_count} session${task.pomodoro_count === 1 ? '' : 's'}`;
      meta.appendChild(pSpan);
    }

    for (const tag of task.tags) {
      const tBtn = document.createElement('button');
      tBtn.type = 'button';
      tBtn.className = 'meta-tag-btn';
      tBtn.textContent = `#${tag}`;
      tBtn.addEventListener('click', () => {
        state.tagFilter = state.tagFilter === tag ? '' : tag;
        renderTasksView();
      });
      meta.appendChild(tBtn);
    }

    if (meta.childNodes.length > 0) content.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'task-row-actions';

    if (!task.done) {
      const focusBtn = document.createElement('button');
      focusBtn.type = 'button';
      focusBtn.className = 'quiet-btn';
      focusBtn.textContent = 'Timer';
      focusBtn.setAttribute('aria-label', `Start timer for ${task.title}`);
      focusBtn.addEventListener('click', async () => {
        state.pomo.linkedTaskId = task.id;
        state.pomo.linkedTaskTitle = task.title;
        setActiveView('timer');
        await sendTimerControl({
          action: 'task',
          task_id: task.id,
          task_title: task.title,
        });
        if (!state.pomo.running && state.pomo.mode !== 'focus') {
          await sendTimerControl({ action: 'mode', mode: 'focus' });
        }
      });
      actions.appendChild(focusBtn);
    }

    if (task.notes) {
      const expanded = state.expandedTasks.has(task.id);
      const noteBtn = document.createElement('button');
      noteBtn.type = 'button';
      noteBtn.className = 'quiet-btn';
      noteBtn.setAttribute('aria-expanded', String(expanded));
      noteBtn.textContent = expanded ? 'Hide' : 'Note';
      noteBtn.addEventListener('click', () => {
        if (expanded) state.expandedTasks.delete(task.id);
        else state.expandedTasks.add(task.id);
        renderTasksView();
      });
      actions.appendChild(noteBtn);
    }

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'quiet-btn';
    editBtn.textContent = 'Edit';
    editBtn.setAttribute('aria-label', `Edit ${task.title}`);
    editBtn.addEventListener('click', () => openTaskDialog(task));
    actions.appendChild(editBtn);

    line.append(cb, content, actions);
    item.appendChild(line);

    if (task.subtasks && task.subtasks.length > 0) {
      const subWrap = document.createElement('div');
      subWrap.className = 'task-sublist';
      for (const st of task.subtasks) {
        const srow = document.createElement('label');
        srow.className = `subtask-line${st.done ? ' is-done' : ''}`;
        const scb = document.createElement('input');
        scb.type = 'checkbox';
        scb.checked = st.done;
        scb.addEventListener('change', () => toggleSubtask(task, st.id));
        const stxt = document.createElement('span');
        stxt.textContent = st.title;
        srow.append(scb, stxt);
        subWrap.appendChild(srow);
      }
      item.appendChild(subWrap);
    }

    if (state.expandedTasks.has(task.id) && task.notes) {
      const noteBox = document.createElement('div');
      noteBox.className = 'task-note-text';
      noteBox.textContent = task.notes;
      item.appendChild(noteBox);
    }

    container.appendChild(item);
  }
}

async function toggleTask(taskId) {
  try {
    const task = findTaskById(taskId);
    await api(`/api/tasks/${encodeURIComponent(taskId)}/toggle`, { method: 'POST' });
    if (task && !task.done && task.recurrence && task.recurrence !== 'none') {
      showToast(`Completed. Next ${task.recurrence} occurrence scheduled.`);
    }
    await refreshState();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function toggleSubtask(task, subtaskId) {
  const updatedSubs = task.subtasks.map((st) => st.id === subtaskId ? { ...st, done: !st.done } : st);
  try {
    await api(`/api/tasks/${encodeURIComponent(task.id)}`, {
      method: 'PUT',
      body: JSON.stringify({
        title: task.title,
        done: task.done,
        due_date: task.due_date,
        due_time: task.due_time,
        priority: task.priority,
        tags: task.tags,
        recurrence: task.recurrence,
        completed_date: task.completed_date,
        notes: task.notes,
        subtasks: updatedSubs,
        pomodoro_count: task.pomodoro_count,
        pomodoro_estimate: task.pomodoro_estimate,
      }),
    });
    await refreshState();
  } catch (err) {
    showToast(err.message, true);
  }
}

// =========================================================================
// Custom List View (`lists/<slug>.md`) — simple, uncluttered checklist
// =========================================================================

function renderListsOverview() {
  const grid = document.getElementById('lists-grid');
  if (!grid) return;

  const allLists = (state.snapshot.lists || []).filter((l) => {
    const itemText = (l.items || []).map((it) => `${it.text} ${it.note || ''}`).join(' ');
    return matchesSearch(`${l.name} ${l.description || ''} ${itemText}`);
  });

  grid.innerHTML = '';

  for (const list of allLists) {
    const items = list.items || [];
    const total = items.length;
    const done = items.filter((it) => it.done).length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    const color = list.color || '#5c7461';
    const previewItems = items.filter((it) => !it.done).slice(0, 3);
    const remaining = Math.max(0, items.filter((it) => !it.done).length - previewItems.length);

    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'list-card';
    card.style.setProperty('--list-color', color);
    card.addEventListener('click', () => setActiveView(`list:${list.id}`));

    const head = document.createElement('div');
    head.className = 'list-card-head';
    head.innerHTML = `<span class="list-dot" style="background:${escapeHtml(color)}"></span><span class="list-card-title">${escapeHtml(list.name)}</span>`;
    card.appendChild(head);

    if (list.description) {
      const desc = document.createElement('p');
      desc.className = 'list-card-desc';
      desc.textContent = list.description;
      card.appendChild(desc);
    }

    const prog = document.createElement('div');
    prog.className = 'list-card-progress';
    prog.innerHTML = `<div class="list-card-bar"><span class="list-card-bar-fill" style="width:${pct}%"></span></div><span class="list-card-count">${total === 0 ? 'Empty' : `${done} / ${total}`}</span>`;
    card.appendChild(prog);

    if (previewItems.length > 0) {
      const ul = document.createElement('ul');
      ul.className = 'list-card-preview';
      for (const it of previewItems) {
        const li = document.createElement('li');
        li.textContent = it.text;
        ul.appendChild(li);
      }
      if (remaining > 0) {
        const more = document.createElement('li');
        more.className = 'is-more';
        more.textContent = `+${remaining} more`;
        ul.appendChild(more);
      }
      card.appendChild(ul);
    }

    grid.appendChild(card);
  }

  const addCard = document.createElement('button');
  addCard.type = 'button';
  addCard.className = 'list-card list-card-new';
  addCard.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>New list</span>`;
  addCard.addEventListener('click', () => openListDialog(null));
  grid.appendChild(addCard);
}

function renderCustomListView() {
  const lid = state.activeView.slice(5);
  const list = findListById(lid);
  if (!list) return;

  document.getElementById('custom-list-dot').style.background = list.color || '#5c7461';
  document.getElementById('custom-list-heading').textContent = list.name;

  const descEl = document.getElementById('custom-list-desc');
  if (list.description) {
    descEl.textContent = list.description;
    descEl.hidden = false;
  } else {
    descEl.hidden = true;
  }

  const allItems = (list.items || []).filter((it) => matchesSearch(`${it.text} ${it.note || ''}`));
  const openItems = allItems.filter((it) => !it.done);
  const doneItems = allItems.filter((it) => it.done);

  const totalCount = (list.items || []).length;
  const doneCount = (list.items || []).filter((it) => it.done).length;
  document.getElementById('custom-list-progress').textContent =
    totalCount > 0 ? `${doneCount} of ${totalCount} checked` : '';
  document.getElementById('btn-clear-done-items').hidden = doneCount === 0;

  const container = document.getElementById('custom-list-rows');
  container.innerHTML = '';

  if (allItems.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-note';
    empty.textContent = totalCount === 0
      ? 'This list is empty. Add your first item above.'
      : 'No items match your search.';
    container.appendChild(empty);
    return;
  }

  const renderRow = (it) => {
    const row = document.createElement('div');
    row.className = `checklist-item${it.done ? ' is-done' : ''}`;

    if (state.editingListItemId === it.id) {
      const form = document.createElement('form');
      form.className = 'checklist-edit-form';
      const txtInput = document.createElement('input');
      txtInput.type = 'text';
      txtInput.value = it.text;
      txtInput.required = true;
      txtInput.setAttribute('aria-label', 'Item text');

      const noteInput = document.createElement('input');
      noteInput.type = 'text';
      noteInput.value = it.note || '';
      noteInput.placeholder = 'Optional note';
      noteInput.setAttribute('aria-label', 'Item note');

      const saveBtn = document.createElement('button');
      saveBtn.type = 'submit';
      saveBtn.className = 'btn btn-primary btn-sm';
      saveBtn.textContent = 'Save';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'quiet-btn';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', () => {
        state.editingListItemId = '';
        renderCustomListView();
      });

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api(`/api/lists/${encodeURIComponent(list.id)}/items/${encodeURIComponent(it.id)}`, {
            method: 'PUT',
            body: JSON.stringify({ text: txtInput.value.trim(), done: it.done, note: noteInput.value.trim() }),
          });
          state.editingListItemId = '';
          await refreshState();
        } catch (err) {
          showToast(err.message, true);
        }
      });

      form.append(txtInput, noteInput, saveBtn, cancelBtn);
      row.appendChild(form);
      return row;
    }

    const main = document.createElement('div');
    main.className = 'checklist-item-main';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'task-cb';
    cb.checked = Boolean(it.done);
    cb.setAttribute('aria-label', `Check "${it.text}"`);
    cb.addEventListener('change', async () => {
      try {
        await api(`/api/lists/${encodeURIComponent(list.id)}/items/${encodeURIComponent(it.id)}`, {
          method: 'PUT',
          body: JSON.stringify({ text: it.text, done: !it.done, note: it.note || '' }),
        });
        await refreshState();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    const textCol = document.createElement('div');
    const txt = document.createElement('div');
    txt.className = 'checklist-text';
    txt.textContent = it.text;
    textCol.appendChild(txt);

    if (it.note) {
      const note = document.createElement('div');
      note.className = 'checklist-note';
      note.textContent = it.note;
      textCol.appendChild(note);
    }

    main.append(cb, textCol);

    const actions = document.createElement('div');
    actions.className = 'task-row-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'quiet-btn';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => {
      state.editingListItemId = it.id;
      renderCustomListView();
    });

    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'quiet-btn';
    rmBtn.textContent = 'Remove';
    rmBtn.addEventListener('click', async () => {
      try {
        await api(`/api/lists/${encodeURIComponent(list.id)}/items/${encodeURIComponent(it.id)}`, { method: 'DELETE' });
        await refreshState();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    actions.append(editBtn, rmBtn);
    row.append(main, actions);
    return row;
  };

  for (const it of openItems) {
    container.appendChild(renderRow(it));
  }

  if (doneItems.length > 0) {
    const divider = document.createElement('div');
    divider.className = 'checklist-divider';
    divider.textContent = `Checked (${doneItems.length})`;
    container.appendChild(divider);
    for (const it of doneItems) {
      container.appendChild(renderRow(it));
    }
  }
}

// =========================================================================
// Timer (Pomodoro)
// =========================================================================

function pomoConfig() {
  return state.snapshot?.pomodoro_config || {
    work_minutes: 25,
    short_break_minutes: 5,
    long_break_minutes: 15,
    sessions_before_long_break: 4,
    auto_start_breaks: false,
    sound_enabled: true,
  };
}

function pomoModeLabel(mode) {
  if (mode === 'short_break') return 'Short break';
  if (mode === 'long_break') return 'Long break';
  return 'Focus';
}

function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`;
}

function syncPomoDurationFromConfig() {
  const cfg = pomoConfig();
  const mins = state.pomo.mode === 'short_break'
    ? cfg.short_break_minutes
    : state.pomo.mode === 'long_break'
      ? cfg.long_break_minutes
      : cfg.work_minutes;
  state.pomo.totalSec = mins * 60;
  state.pomo.remainingSec = mins * 60;
  state.pomo.endsAtMs = 0;
}

function computeRemainingMsFromServer(t) {
  if (t.running) {
    if (t.server_now_ms > 0 && t.ends_at_ms > 0) {
      return Math.max(0, t.ends_at_ms - t.server_now_ms);
    }
    return Math.max(0, (Number(t.remaining_sec) || 0) * 1000);
  }
  return Math.max(0, (Number(t.remaining_sec) || 0) * 1000);
}

function stopPomoDisplayTick() {
  if (state.pomo.intervalId) {
    clearInterval(state.pomo.intervalId);
    state.pomo.intervalId = null;
  }
}

function ensurePomoDisplayTick() {
  if (!state.pomo.running) {
    stopPomoDisplayTick();
    return;
  }
  if (state.pomo.intervalId) return;
  state.pomo.intervalId = setInterval(() => {
    if (!state.pomo.running || !state.pomo.endsAtMs) {
      stopPomoDisplayTick();
      return;
    }
    const nextRem = Math.max(0, Math.ceil((state.pomo.endsAtMs - Date.now()) / 1000));
    state.pomo.remainingSec = nextRem;
    renderTimerClockOnly();
    updateMiniTimerPill();
    document.getElementById('count-timer').textContent = formatClock(state.pomo.remainingSec);
    updateDocumentTitle();
  }, 500);
}

function applyServerTimerState(t, opts = {}) {
  if (!t) return;
  const prevRunning = state.pomo.running;
  const prevMode = state.pomo.mode;
  const prevCycle = state.pomo.cycle;

  const remMs = computeRemainingMsFromServer(t);
  state.pomo.mode = t.mode || 'focus';
  state.pomo.running = Boolean(t.running);
  state.pomo.totalSec = Math.max(60, Number(t.total_sec) || 25 * 60);
  state.pomo.endsAtMs = state.pomo.running ? Date.now() + remMs : 0;
  state.pomo.remainingSec = Math.max(0, Math.ceil(remMs / 1000));
  state.pomo.cycle = Number(t.cycle) || 1;
  state.pomo.linkedTaskId = t.linked_task_id || '';
  state.pomo.linkedTaskTitle = t.linked_task_title || '';
  state.pomo.startedAtHm = t.started_at_hm || '';
  if (typeof t.revision === 'number') {
    state.pomo.revision = t.revision;
  }

  if (opts.fromStream && prevRunning && (state.pomo.mode !== prevMode || state.pomo.cycle !== prevCycle)) {
    playChime();
  }

  ensurePomoDisplayTick();
  renderTimerClockOnly();
  updateMiniTimerPill();
  document.getElementById('count-timer').textContent = state.pomo.running ? formatClock(state.pomo.remainingSec) : '';
  const sel = document.getElementById('pomo-task-select');
  if (sel && sel.value !== state.pomo.linkedTaskId) {
    sel.value = state.pomo.linkedTaskId;
  }
  updateDocumentTitle();
}

async function sendTimerControl(payload) {
  try {
    const updated = await api('/api/timer/control', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applyServerTimerState(updated, { fromStream: false });
    return updated;
  } catch (err) {
    showToast(err.message, true);
    return null;
  }
}

async function switchPomoMode(mode) {
  await sendTimerControl({ action: 'mode', mode });
}

async function startPomo() {
  const linkedTask = state.pomo.linkedTaskId ? findTaskById(state.pomo.linkedTaskId) : null;
  await sendTimerControl({
    action: 'start',
    mode: state.pomo.mode,
    task_id: linkedTask ? linkedTask.id : state.pomo.linkedTaskId,
    task_title: linkedTask ? linkedTask.title : state.pomo.linkedTaskTitle,
  });
}

async function pausePomo() {
  await sendTimerControl({ action: 'pause' });
}

function playChime() {
  if (!pomoConfig().sound_enabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(528, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + 0.2);
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.65);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.7);
  } catch (_) {}
}

async function completeCurrentPomoSession(autoFinished) {
  if (autoFinished) playChime();
  const mode = state.pomo.mode;
  const durationMinutes = Math.max(1, Math.round(state.pomo.totalSec / 60));
  const now = new Date();
  const startHm = state.pomo.startedAtHm || `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  const updated = await sendTimerControl({
    action: 'complete',
    date: todayPlainIso(),
    start_time: startHm,
  });
  if (updated) {
    showToast(`Logged ${durationMinutes}m ${pomoModeLabel(mode).toLowerCase()} session.`);
    await refreshState();
  }
}

function updateMiniTimerPill() {
  const pill = document.getElementById('mini-timer-pill');
  const show = (state.pomo.running || state.pomo.remainingSec < state.pomo.totalSec) && state.activeView !== 'timer';
  pill.hidden = !show;
  if (show) {
    document.getElementById('mini-timer-text').textContent = `${formatClock(state.pomo.remainingSec)} ${pomoModeLabel(state.pomo.mode)}`;
  }
}

function renderTimerClockOnly() {
  const cfg = pomoConfig();
  document.getElementById('pomo-digits').textContent = formatClock(state.pomo.remainingSec);
  document.getElementById('pomo-cycle-label').textContent =
    `${pomoModeLabel(state.pomo.mode)} · Session ${state.pomo.cycle} of ${cfg.sessions_before_long_break}`;

  const remainingRatio = state.pomo.totalSec > 0 ? state.pomo.remainingSec / state.pomo.totalSec : 1;
  const ring = document.getElementById('pomo-ring-progress');
  ring.style.strokeDasharray = String(RING_CIRCUMFERENCE);
  ring.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(1, remainingRatio))));

  document.getElementById('pomo-start-pause').textContent = state.pomo.running ? 'Pause' : 'Start';

  for (const tab of document.querySelectorAll('[data-pomo-mode]')) {
    const active = tab.dataset.pomoMode === state.pomo.mode;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
  }
}

function renderTimerView() {
  renderTimerClockOnly();
  const cfg = pomoConfig();
  document.getElementById('pomo-work-mins').value = String(cfg.work_minutes);
  document.getElementById('pomo-short-mins').value = String(cfg.short_break_minutes);
  document.getElementById('pomo-long-mins').value = String(cfg.long_break_minutes);
  document.getElementById('pomo-cycle-count').value = String(cfg.sessions_before_long_break);
  document.getElementById('pomo-auto-break').checked = Boolean(cfg.auto_start_breaks);
  document.getElementById('pomo-sound-enabled').checked = Boolean(cfg.sound_enabled);

  const sel = document.getElementById('pomo-task-select');
  sel.innerHTML = '<option value="">No specific task</option>';
  for (const t of allTasks().filter((x) => !x.done)) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = t.title;
    if (t.id === state.pomo.linkedTaskId) opt.selected = true;
    sel.appendChild(opt);
  }

  const sessions = state.snapshot.pomodoro_sessions || [];
  const today = todayPlainIso();
  const todayMins = sessions
    .filter((s) => s.date === today && s.mode === 'focus')
    .reduce((acc, s) => acc + (s.duration_minutes || 0), 0);
  const totalMins = sessions
    .filter((s) => s.mode === 'focus')
    .reduce((acc, s) => acc + (s.duration_minutes || 0), 0);
  document.getElementById('timer-today-summary').textContent = `${todayMins}m today · ${totalMins}m total`;

  const ul = document.getElementById('pomo-session-list');
  ul.innerHTML = '';
  if (sessions.length === 0) {
    const li = document.createElement('li');
    li.className = 'session-meta';
    li.textContent = 'No sessions logged yet.';
    ul.appendChild(li);
    return;
  }

  for (const s of sessions.slice(0, 25)) {
    const li = document.createElement('li');
    li.className = 'session-row';

    const left = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'session-title';
    title.textContent = `${s.duration_minutes}m ${pomoModeLabel(s.mode)}${s.task_title ? ` — ${s.task_title}` : ''}`;
    const meta = document.createElement('div');
    meta.className = 'session-meta';
    meta.textContent = `${s.date} ${s.start_time}`;
    left.append(title, meta);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'quiet-btn';
    del.textContent = 'Remove';
    del.addEventListener('click', async () => {
      try {
        await api(`/api/pomodoro/sessions/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
        await refreshState();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    li.append(left, del);
    ul.appendChild(li);
  }
}

// =========================================================================
// Modals
// =========================================================================

function setRadioValue(selector, value, fallback) {
  const radios = Array.from(document.querySelectorAll(selector));
  let matched = false;
  for (const r of radios) {
    if (r.value === value) {
      r.checked = true;
      matched = true;
    } else {
      r.checked = false;
    }
  }
  if (!matched && radios.length > 0) {
    const fb = radios.find((r) => r.value === fallback) || radios[0];
    fb.checked = true;
  }
}

function openTaskDialog(task = null, prefillDate = '') {
  const dialog = document.getElementById('task-dialog');
  const titleEl = document.getElementById('task-dialog-title');

  if (task) {
    titleEl.textContent = 'Edit task';
    document.getElementById('task-id').value = task.id;
    document.getElementById('task-title').value = task.title;
    document.getElementById('task-priority').value = task.priority || 'none';
    document.getElementById('task-due-date').value = task.due_date || '';
    document.getElementById('task-due-time').value = task.due_time || '';
    document.getElementById('task-recurrence').value = task.recurrence || 'none';
    document.getElementById('task-tags').value = (task.tags || []).join(', ');
    document.getElementById('task-pomo-est').value = String(task.pomodoro_estimate || 0);
    document.getElementById('task-notes').value = task.notes || '';
    state.draftSubtasks = (task.subtasks || []).map((s) => ({ ...s }));
    document.getElementById('btn-delete-task').hidden = false;
  } else {
    titleEl.textContent = 'New task';
    document.getElementById('task-id').value = '';
    document.getElementById('task-title').value = '';
    document.getElementById('task-priority').value = 'none';
    document.getElementById('task-due-date').value = prefillDate || (state.taskScope === 'today' ? todayPlainIso() : '');
    document.getElementById('task-due-time').value = '';
    document.getElementById('task-recurrence').value = 'none';
    document.getElementById('task-tags').value = '';
    document.getElementById('task-pomo-est').value = '0';
    document.getElementById('task-notes').value = '';
    state.draftSubtasks = [];
    document.getElementById('btn-delete-task').hidden = true;
  }
  document.getElementById('new-subtask-input').value = '';
  renderDraftSubtasks();
  dialog.showModal();
}

function renderDraftSubtasks() {
  const wrap = document.getElementById('task-subtasks-editor');
  wrap.innerHTML = '';
  state.draftSubtasks.forEach((st, idx) => {
    const row = document.createElement('div');
    row.className = 'subtask-edit-item';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = Boolean(st.done);
    cb.setAttribute('aria-label', 'Subtask completed');
    cb.addEventListener('change', () => { state.draftSubtasks[idx].done = cb.checked; });

    const input = document.createElement('input');
    input.type = 'text';
    input.value = st.title;
    input.setAttribute('aria-label', `Subtask ${idx + 1}`);
    input.addEventListener('input', () => { state.draftSubtasks[idx].title = input.value; });

    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'quiet-btn';
    rm.textContent = 'Remove';
    rm.addEventListener('click', () => {
      state.draftSubtasks.splice(idx, 1);
      renderDraftSubtasks();
    });

    row.append(cb, input, rm);
    wrap.appendChild(row);
  });
}

function openEventDialog(ev = null, prefillDate = '', defaultScope = '') {
  const dialog = document.getElementById('event-dialog');
  const titleEl = document.getElementById('event-dialog-title');

  if (ev) {
    titleEl.textContent = 'Edit event';
    document.getElementById('event-id').value = ev.id;
    document.getElementById('event-title').value = ev.title || '';
    document.getElementById('event-date').value = ev.date || '';
    document.getElementById('event-end-date').value = ev.end_date || ev.date || '';
    document.getElementById('event-all-day').checked = Boolean(ev.all_day);
    document.getElementById('event-start-time').value = ev.start_time || '';
    document.getElementById('event-end-time').value = ev.end_time || '';
    document.getElementById('event-recurrence').value = ev.recurrence || 'none';
    document.getElementById('event-scope').value = ev.scope === 'weekly' ? 'weekly' : 'main';
    setRadioValue('#event-color-swatches input[name="event_color"]', ev.color || '#5c7461', '#5c7461');
    document.getElementById('event-notes').value = ev.notes || '';
    document.getElementById('btn-delete-event').hidden = false;
  } else {
    const scope = defaultScope || (state.activeView === 'weekly' ? 'weekly' : 'main');
    titleEl.textContent = scope === 'weekly' ? 'New weekly event' : 'New event';
    const d = prefillDate || state.selectedDate || todayPlainIso();
    document.getElementById('event-id').value = '';
    document.getElementById('event-title').value = '';
    document.getElementById('event-date').value = d;
    document.getElementById('event-end-date').value = d;
    document.getElementById('event-all-day').checked = false;
    document.getElementById('event-start-time').value = '';
    document.getElementById('event-end-time').value = '';
    document.getElementById('event-recurrence').value = scope === 'weekly' ? 'weekly' : 'none';
    document.getElementById('event-scope').value = scope;
    setRadioValue('#event-color-swatches input[name="event_color"]', '#5c7461', '#5c7461');
    document.getElementById('event-notes').value = '';
    document.getElementById('btn-delete-event').hidden = true;
  }
  document.getElementById('event-time-row').hidden = document.getElementById('event-all-day').checked;
  dialog.showModal();
}

function openListDialog(list = null) {
  const dialog = document.getElementById('list-dialog');
  const titleEl = document.getElementById('list-dialog-title');
  if (list) {
    titleEl.textContent = 'Edit list';
    document.getElementById('list-id').value = list.id;
    document.getElementById('list-name').value = list.name;
    document.getElementById('list-description').value = list.description || '';
    setRadioValue('#list-color-swatches input[name="list_color"]', list.color || '#5c7461', '#5c7461');
    document.getElementById('btn-delete-list').hidden = false;
  } else {
    titleEl.textContent = 'New list';
    document.getElementById('list-id').value = '';
    document.getElementById('list-name').value = '';
    document.getElementById('list-description').value = '';
    setRadioValue('#list-color-swatches input[name="list_color"]', '#5c7461', '#5c7461');
    document.getElementById('btn-delete-list').hidden = true;
  }
  dialog.showModal();
}

function confirmDeleteList(list) {
  state.pendingDeleteListId = list.id;
  document.getElementById('confirm-delete-list-title').textContent = `Delete "${list.name}"?`;
  const count = (list.items || []).length;
  document.getElementById('confirm-delete-list-msg').textContent = count > 0
    ? `This will remove "${list.name}" and its ${count} item${count === 1 ? '' : 's'} from your vault.`
    : `This will remove "${list.name}" from your vault.`;
  document.getElementById('confirm-delete-list-dialog').showModal();
}

async function performDeleteList(id) {
  try {
    await api(`/api/lists/${encodeURIComponent(id)}`, { method: 'DELETE' });
    state.pendingDeleteListId = '';
    if (state.activeView === `list:${id}`) state.activeView = 'lists';
    showToast('List deleted.');
    await refreshState();
  } catch (err) {
    showToast(err.message, true);
  }
}

function updateGcalAuthVisibility() {
  const mode = document.getElementById('cfg-gcal-auth-mode').value;
  document.getElementById('gcal-sa-fields').hidden = mode === 'oauth2';
  document.getElementById('gcal-oauth-fields').hidden = mode !== 'oauth2';
}

function populateSettingsModal() {
  const cfg = state.snapshot.config;
  const gs = state.snapshot.git_status;
  const gcal = state.snapshot.gcal_status || {};

  document.getElementById('cfg-repo-path').value = cfg.repo_path || '';
  document.getElementById('cfg-subfolder').value = cfg.subfolder || '';
  document.getElementById('cfg-auto-sync').value = String(cfg.auto_sync_minutes ?? 0);
  document.getElementById('cfg-remote-url').value = gs.remote_url || '';
  document.getElementById('cfg-commit-prefix').value = cfg.commit_message_prefix || 'vault backup';
  document.getElementById('cfg-pull-before-push').checked = Boolean(cfg.pull_before_push);

  // Daily notes (linked Obsidian Git repo)
  document.getElementById('cfg-obsidian-repo-path').value = cfg.obsidian_repo_path || '';
  document.getElementById('cfg-daily-notes-folder').value = cfg.daily_notes_folder || 'Daily';

  // Built-in Google Calendar two-way sync
  document.getElementById('cfg-gcal-enabled').checked = Boolean(cfg.gcal_enabled);
  document.getElementById('cfg-gcal-auth-mode').value = cfg.gcal_auth_mode === 'oauth2' ? 'oauth2' : 'service_account';
  document.getElementById('cfg-gcal-calendar-id').value = cfg.gcal_calendar_id || 'primary';
  document.getElementById('cfg-gcal-timezone').value = cfg.gcal_timezone || 'America/Edmonton';
  document.getElementById('cfg-gcal-auto-sync').value = String(cfg.gcal_auto_sync_minutes ?? 0);
  document.getElementById('cfg-gcal-sa-path').value = cfg.gcal_service_account_path || '';
  document.getElementById('cfg-gcal-client-id').value = cfg.gcal_client_id || '';
  document.getElementById('cfg-gcal-client-secret').value = '';
  document.getElementById('cfg-gcal-refresh-token').value = '';
  document.getElementById('cfg-gcal-client-secret').placeholder = gcal.has_credentials ? 'Saved — leave blank to keep' : 'Enter client secret';
  document.getElementById('cfg-gcal-refresh-token').placeholder = gcal.has_credentials ? 'Saved — leave blank to keep' : 'Enter refresh token';
  document.getElementById('cfg-gcal-readonly-cals').value = cfg.gcal_readonly_calendars || '';
  document.getElementById('cfg-gcal-include-weekly').checked = Boolean(cfg.gcal_include_weekly);
  updateGcalAuthVisibility();

  // Handwriting vision model settings
  document.getElementById('cfg-ocr-provider').value = ['openai', 'gemini'].includes(cfg.ocr_provider) ? cfg.ocr_provider : 'ollama';
  document.getElementById('cfg-ocr-model').value = cfg.ocr_model || 'qwen2.5vl:3b';
  document.getElementById('cfg-ocr-endpoint').value = cfg.ocr_endpoint || 'http://127.0.0.1:11434';
  document.getElementById('cfg-ocr-api-key').value = '';

  const gcalSummary = document.getElementById('settings-gcal-summary');
  gcalSummary.innerHTML = [
    `<strong>Status:</strong> ${gcal.enabled ? (gcal.has_credentials ? 'Enabled & credentials set' : 'Enabled (credentials missing)') : 'Disabled'}`,
    `<strong>Calendar:</strong> ${escapeHtml(gcal.calendar_id || 'primary')} (${escapeHtml(gcal.timezone || 'America/Edmonton')})`,
    `<strong>Last sync:</strong> ${escapeHtml(gcal.last_sync_at || 'Never')} — ${escapeHtml(gcal.last_sync_message || 'Not synced yet')}`,
  ].join('<br>');

  const gcalSyncBtn = document.getElementById('btn-gcal-sync-now');
  gcalSyncBtn.disabled = state.gcalSyncing;
  gcalSyncBtn.textContent = state.gcalSyncing ? 'Syncing Google Calendar...' : 'Sync Google Calendar now';

  document.getElementById('settings-git-summary').innerHTML = [
    `<strong>Branch:</strong> ${gs.is_git_repo ? escapeHtml(gs.branch || 'main') : 'Not initialized'}`,
    `<strong>Remote:</strong> ${gs.has_remote ? escapeHtml(gs.remote_url) : 'None (local commits only)'}`,
    `<strong>Last sync:</strong> ${escapeHtml(gs.last_sync_at || 'Never')} — ${escapeHtml(gs.last_sync_message || 'Ready')}`,
  ].join('<br>');

  const dirtyUl = document.getElementById('settings-dirty-list');
  dirtyUl.innerHTML = '';
  if (!gs.dirty_files || gs.dirty_files.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'Working tree clean.';
    dirtyUl.appendChild(li);
  } else {
    for (const f of gs.dirty_files) {
      const li = document.createElement('li');
      li.textContent = f;
      dirtyUl.appendChild(li);
    }
  }

  const commitUl = document.getElementById('settings-commit-list');
  commitUl.innerHTML = '';
  if (!gs.recent_commits || gs.recent_commits.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'No commits yet.';
    commitUl.appendChild(li);
  } else {
    for (const c of gs.recent_commits) {
      const li = document.createElement('li');
      li.textContent = `${c.hash}  ${c.date}  ${c.message}`;
      commitUl.appendChild(li);
    }
  }

  updateThemeControlsUI();
}

function setSettingsTab(tab) {
  const target = tab === 'themes' ? 'themes' : 'general';
  const tabs = document.querySelectorAll('[data-settings-tab]');
  for (const btn of tabs) {
    const active = btn.dataset.settingsTab === target;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.setAttribute('tabindex', active ? '0' : '-1');
  }
  const generalPanel = document.getElementById('panel-settings-general');
  const themesPanel = document.getElementById('panel-settings-themes');
  if (generalPanel) generalPanel.hidden = target !== 'general';
  if (themesPanel) themesPanel.hidden = target !== 'themes';
  const dialog = document.getElementById('settings-dialog');
  if (dialog) dialog.scrollTop = 0;
}

function openSettingsDialog(initialTab) {
  populateSettingsModal();
  if (initialTab === 'themes' || initialTab === 'general') {
    setSettingsTab(initialTab);
  }
  document.getElementById('settings-dialog').showModal();
}

// =========================================================================
// Daily Notes View (Linked Obsidian Git Vault + Wikilinks & Backlinks)
// =========================================================================

function setNoteTab(tab) {
  const prevTab = state.noteTab;
  state.noteTab = tab === 'preview' ? 'preview' : (tab === 'handwrite' ? 'handwrite' : (tab === 'dictate' ? 'dictate' : 'write'));
  if (prevTab === 'dictate' && state.noteTab !== 'dictate') {
    stopDictation();
  }
  const writeBtn = document.getElementById('tab-note-write');
  const prevBtn = document.getElementById('tab-note-preview');
  const hwBtn = document.getElementById('tab-note-handwrite');
  const dicBtn = document.getElementById('tab-note-dictate');
  const writePanel = document.getElementById('panel-note-write');
  const prevPanel = document.getElementById('panel-note-preview');
  const hwPanel = document.getElementById('panel-note-handwrite');
  const dicPanel = document.getElementById('panel-note-dictate');

  const isWrite = state.noteTab === 'write';
  const isPreview = state.noteTab === 'preview';
  const isHandwrite = state.noteTab === 'handwrite';
  const isDictate = state.noteTab === 'dictate';

  writeBtn.setAttribute('aria-selected', String(isWrite));
  prevBtn.setAttribute('aria-selected', String(isPreview));
  hwBtn.setAttribute('aria-selected', String(isHandwrite));
  if (dicBtn) dicBtn.setAttribute('aria-selected', String(isDictate));

  if (isWrite) writePanel.removeAttribute('hidden');
  else writePanel.setAttribute('hidden', 'until-found');

  if (isPreview) {
    prevPanel.removeAttribute('hidden');
    renderNotePreviewInto(
      document.getElementById('daily-note-preview'),
      document.getElementById('daily-note-editor').value,
      state.currentNote?.wikilinks || [],
    );
  } else {
    prevPanel.setAttribute('hidden', 'until-found');
  }

  if (isHandwrite) {
    hwPanel.removeAttribute('hidden');
  } else {
    hwPanel.setAttribute('hidden', 'until-found');
  }

  if (dicPanel) {
    if (isDictate) dicPanel.removeAttribute('hidden');
    else dicPanel.setAttribute('hidden', 'until-found');
  }
  updateHandwritingBodyClass();
  if (isHandwrite) {
    requestAnimationFrame(() => resizeAndRedrawHandwriteCanvas());
  }
}

// =========================================================================
// Dictation (Web Speech API — local browser speech-to-text)
// =========================================================================

const dictateState = {
  recognition: null,
  active: false,
  lang: 'en-CA',
  sessionId: 0,
  restartTimer: null,
  lastInterim: '',
};

function isIOSDevice() {
  return /iP(hone|od|ad)/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function getSpeechRecognitionCtor() {
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function updateDictateWordCount() {
  const ta = document.getElementById('dictate-transcript');
  const countEl = document.getElementById('dictate-word-count');
  if (!ta || !countEl) return;
  const text = ta.value.trim();
  const words = text ? text.split(/\s+/).length : 0;
  countEl.textContent = `${words} ${words === 1 ? 'word' : 'words'}`;
}

function appendDictateText(chunk) {
  const ta = document.getElementById('dictate-transcript');
  const trimmed = String(chunk || '').trim();
  if (!ta || !trimmed) return;
  const cur = ta.value;
  const needsSpace = cur.length > 0 && !/\s$/.test(cur);
  ta.value = `${cur}${needsSpace ? ' ' : ''}${trimmed}`;
  updateDictateWordCount();
}

function setDictateUI(active, statusText) {
  const panel = document.querySelector('.dictate-panel');
  const btn = document.getElementById('btn-dictate-toggle');
  const txt = document.getElementById('dictate-status-text');
  const interim = document.getElementById('dictate-interim');
  if (panel) panel.classList.toggle('is-recording', active);
  if (btn) btn.textContent = active ? 'Stop recording' : 'Start recording';
  if (txt && statusText) txt.textContent = statusText;
  if (!active && interim) {
    interim.textContent = '';
    interim.hidden = true;
  }
}

function flushDictateInterim() {
  if (dictateState.lastInterim) {
    appendDictateText(dictateState.lastInterim);
    dictateState.lastInterim = '';
  }
  const interimEl = document.getElementById('dictate-interim');
  if (interimEl) {
    interimEl.textContent = '';
    interimEl.hidden = true;
  }
}

function stopDictation(statusText = 'Ready') {
  dictateState.sessionId += 1;
  dictateState.active = false;
  if (dictateState.restartTimer) {
    clearTimeout(dictateState.restartTimer);
    dictateState.restartTimer = null;
  }
  const prev = dictateState.recognition;
  dictateState.recognition = null;
  if (prev) {
    prev.onstart = null;
    prev.onspeechstart = null;
    prev.onresult = null;
    prev.onerror = null;
    prev.onend = null;
    // Use stop() rather than abort() so iOS Safari flushes speech cleanly and doesn't wedge SFSpeechRecognizer
    try { prev.stop(); } catch (_) {}
  }
  flushDictateInterim();
  setDictateUI(false, statusText);
}

function launchDictationSession(sessionId) {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor || !dictateState.active || dictateState.sessionId !== sessionId) return;

  const rec = new Ctor();
  // iOS Safari's continuous mode can stall after stop/restart; single-utterance + auto-restart is far more reliable
  rec.continuous = !isIOSDevice();
  rec.interimResults = true;
  rec.lang = dictateState.lang;
  dictateState.recognition = rec;
  dictateState.lastInterim = '';

  rec.onstart = () => {
    if (dictateState.sessionId !== sessionId || !dictateState.active) return;
    setDictateUI(true, 'Listening...');
  };

  rec.onspeechstart = () => {
    if (dictateState.sessionId !== sessionId || !dictateState.active) return;
    setDictateUI(true, 'Hearing speech...');
  };

  rec.onresult = (event) => {
    if (dictateState.sessionId !== sessionId || !dictateState.active) return;
    const interimEl = document.getElementById('dictate-interim');
    let finalChunk = '';
    let interimChunk = '';
    const startIdx = typeof event.resultIndex === 'number' ? event.resultIndex : 0;
    for (let i = startIdx; i < event.results.length; i++) {
      const res = event.results[i];
      const transcript = res[0]?.transcript || '';
      if (res.isFinal) finalChunk += ` ${transcript}`;
      else interimChunk += ` ${transcript}`;
    }
    if (finalChunk.trim()) {
      appendDictateText(finalChunk);
      dictateState.lastInterim = '';
    }
    const iText = interimChunk.trim();
    dictateState.lastInterim = iText;
    if (interimEl) {
      interimEl.textContent = iText;
      interimEl.hidden = !iText;
    }
  };

  rec.onerror = (event) => {
    if (dictateState.sessionId !== sessionId) return;
    const err = event?.error || '';
    if (err === 'no-speech' || err === 'aborted') return;
    if (err === 'not-allowed' || err === 'service-not-allowed') {
      stopDictation('Mic access denied');
      showToast('Microphone permission denied. Allow microphone access in browser settings.', true);
      return;
    }
    stopDictation(`Error: ${err || 'unknown'}`);
    showToast(`Dictation error: ${err || 'unknown'}`, true);
  };

  rec.onend = () => {
    if (dictateState.sessionId !== sessionId) return;
    dictateState.recognition = null;
    flushDictateInterim();
    if (!dictateState.active) {
      setDictateUI(false, 'Ready');
      return;
    }
    // Always create a fresh instance after an utterance ends
    dictateState.restartTimer = setTimeout(() => {
      dictateState.restartTimer = null;
      if (!dictateState.active || dictateState.sessionId !== sessionId) return;
      launchDictationSession(sessionId);
    }, 150);
  };

  try {
    rec.start();
  } catch (err) {
    stopDictation('Ready');
    showToast(`Could not start dictation: ${err.message}`, true);
  }
}

function startDictation() {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    setDictateUI(false, 'Unsupported in this browser');
    showToast('Speech recognition is not supported in this browser. Try Safari or Chrome.', true);
    return;
  }
  const langSelect = document.getElementById('dictate-lang');
  dictateState.lang = langSelect ? langSelect.value : 'en-CA';

  if (dictateState.active) {
    stopDictation('Ready');
    return;
  }
  if (dictateState.restartTimer) {
    clearTimeout(dictateState.restartTimer);
    dictateState.restartTimer = null;
  }
  const sessionId = ++dictateState.sessionId;
  dictateState.active = true;
  setDictateUI(true, 'Starting...');
  // Call start() synchronously inside the click gesture (required by Safari/Chrome)
  launchDictationSession(sessionId);
}

function setupDictateControls() {
  const toggleBtn = document.getElementById('btn-dictate-toggle');
  const langSelect = document.getElementById('dictate-lang');
  const ta = document.getElementById('dictate-transcript');
  const clearBtn = document.getElementById('btn-dictate-clear');
  const copyBtn = document.getElementById('btn-dictate-copy');
  const insertBtn = document.getElementById('btn-dictate-insert');
  if (!toggleBtn || !ta) return;

  try {
    const savedLang = localStorage.getItem('canopy-dictate-lang');
    if (savedLang && langSelect) {
      langSelect.value = savedLang;
      dictateState.lang = savedLang;
    }
  } catch (_) {}

  toggleBtn.addEventListener('click', () => {
    if (dictateState.active) stopDictation('Ready');
    else startDictation();
  });

  langSelect?.addEventListener('change', () => {
    dictateState.lang = langSelect.value;
    try { localStorage.setItem('canopy-dictate-lang', dictateState.lang); } catch (_) {}
    if (dictateState.active) {
      stopDictation('Switching...');
      setTimeout(() => startDictation(), 120);
    }
  });

  ta.addEventListener('input', updateDictateWordCount);

  clearBtn?.addEventListener('click', () => {
    ta.value = '';
    updateDictateWordCount();
    const interimEl = document.getElementById('dictate-interim');
    if (interimEl) {
      interimEl.textContent = '';
      interimEl.hidden = true;
    }
  });

  copyBtn?.addEventListener('click', async () => {
    const text = ta.value.trim();
    if (!text) {
      showToast('Nothing to copy yet.', true);
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied dictated text.');
    } catch (_) {
      showToast('Could not copy to clipboard.', true);
    }
  });

  insertBtn?.addEventListener('click', () => {
    const text = ta.value.trim();
    if (!text) {
      showToast('Record or type some text first.', true);
      return;
    }
    stopDictation('Ready');
    const editor = document.getElementById('daily-note-editor');
    const cur = editor.value.trimEnd();
    editor.value = cur ? `${cur}\n\n${text}` : text;
    editor.dispatchEvent(new Event('input'));
    ta.value = '';
    updateDictateWordCount();
    setNoteTab('write');
    showToast('Inserted dictation into daily note.');
  });

  updateDictateWordCount();
}

function appendInlineMarkdown(parent, text, linkMap) {
  const tokenRe = /(!\[\[[^\]\n]+\]\]|\[\[[^\]\n]+\]\]|\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*)/g;
  let last = 0;
  let m;
  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) {
      parent.appendChild(document.createTextNode(text.slice(last, m.index)));
    }
    const tok = m[0];
    if (tok.startsWith('![[')) {
      const inner = tok.slice(3, -2).trim();
      const makeChip = () => {
        const chip = document.createElement('span');
        chip.className = 'embed-chip';
        chip.textContent = `Embedded: ${inner}`;
        return chip;
      };
      // Image embeds (saved sketches and pasted pictures) render inline from the
      // Daily Note attachments folder; anything else stays a labelled chip.
      const fileName = (inner.split('|')[0] || '').split('#')[0].trim().split('/').pop() || '';
      if (/\.(png|jpe?g|gif|webp)$/i.test(fileName)) {
        const src = `/api/notes/attachments/${encodeURIComponent(fileName)}`;
        const link = document.createElement('a');
        link.className = 'note-embed-link';
        link.href = src;
        link.target = '_blank';
        link.rel = 'noopener';
        link.title = 'Open full size';
        const img = document.createElement('img');
        img.className = 'note-embed-img';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.alt = fileName;
        img.src = src;
        img.addEventListener('error', () => link.replaceWith(makeChip()), { once: true });
        link.appendChild(img);
        parent.appendChild(link);
      } else {
        parent.appendChild(makeChip());
      }
    } else if (tok.startsWith('[[')) {
      const inner = tok.slice(2, -2).trim();
      const [rawTarget, rawAlias] = inner.split('|');
      const fileTarget = (rawTarget || '').split('#')[0].trim();
      const label = (rawAlias || rawTarget || '').trim();
      const resolved = linkMap.get(fileTarget.toLowerCase());
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `wikilink-btn${resolved && resolved.exists ? '' : ' is-missing'}`;
      btn.textContent = label || fileTarget;
      btn.addEventListener('click', () => {
        if (resolved && resolved.exists && resolved.rel_path) {
          openObsidianNotePreview(resolved.rel_path);
        } else if (/^\d{4}-\d{2}-\d{2}$/.test(fileTarget)) {
          openDailyNoteForDate(fileTarget);
        } else {
          showToast(`Note "${fileTarget}" not found in vault.`);
        }
      });
      parent.appendChild(btn);
    } else if (tok.startsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = tok.slice(2, -2);
      parent.appendChild(strong);
    } else if (tok.startsWith('`')) {
      const code = document.createElement('code');
      code.textContent = tok.slice(1, -1);
      parent.appendChild(code);
    } else if (tok.startsWith('*')) {
      const em = document.createElement('em');
      em.textContent = tok.slice(1, -1);
      parent.appendChild(em);
    }
    last = m.index + tok.length;
  }
  if (last < text.length) {
    parent.appendChild(document.createTextNode(text.slice(last)));
  }
}

function renderNotePreviewInto(container, markdown, wikilinks = []) {
  container.innerHTML = '';
  const linkMap = new Map();
  for (const l of wikilinks) {
    linkMap.set((l.target || '').toLowerCase(), l);
  }
  const lines = (markdown || '').replace(/\r\n/g, '\n').split('\n');
  let listEl = null;
  let paraEl = null;

  const flushList = () => {
    if (listEl) {
      container.appendChild(listEl);
      listEl = null;
    }
  };
  const flushPara = () => {
    if (paraEl) {
      container.appendChild(paraEl);
      paraEl = null;
    }
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      flushList();
      flushPara();
      continue;
    }
    if (trimmed.startsWith('### ')) {
      flushList();
      flushPara();
      const h = document.createElement('h3');
      appendInlineMarkdown(h, trimmed.slice(4), linkMap);
      container.appendChild(h);
    } else if (trimmed.startsWith('## ')) {
      flushList();
      flushPara();
      const h = document.createElement('h2');
      appendInlineMarkdown(h, trimmed.slice(3), linkMap);
      container.appendChild(h);
    } else if (trimmed.startsWith('# ')) {
      flushList();
      flushPara();
      const h = document.createElement('h1');
      appendInlineMarkdown(h, trimmed.slice(2), linkMap);
      container.appendChild(h);
    } else if (trimmed.startsWith('> ')) {
      flushList();
      flushPara();
      const bq = document.createElement('blockquote');
      appendInlineMarkdown(bq, trimmed.slice(2), linkMap);
      container.appendChild(bq);
    } else if (/^[-*]\s+/.test(trimmed)) {
      flushPara();
      if (!listEl) listEl = document.createElement('ul');
      const li = document.createElement('li');
      const body = trimmed.replace(/^[-*]\s+/, '');
      if (/^\[[ xX]\]\s+/.test(body)) {
        const done = body[1].toLowerCase() === 'x';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = done;
        cb.disabled = true;
        cb.style.marginInlineEnd = '6px';
        li.appendChild(cb);
        appendInlineMarkdown(li, body.slice(4), linkMap);
      } else {
        appendInlineMarkdown(li, body, linkMap);
      }
      listEl.appendChild(li);
    } else {
      flushList();
      if (!paraEl) {
        paraEl = document.createElement('p');
      } else {
        paraEl.appendChild(document.createElement('br'));
      }
      appendInlineMarkdown(paraEl, trimmed, linkMap);
    }
  }
  flushList();
  flushPara();

  if (container.childNodes.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-note';
    empty.textContent = 'Empty note. Switch to Write to start typing.';
    container.appendChild(empty);
  }
}

async function openObsidianNotePreview(relPath) {
  try {
    const note = await api(`/api/notes/vault?path=${encodeURIComponent(relPath)}`);
    document.getElementById('note-preview-dialog-title').textContent = note.title || relPath;
    document.getElementById('note-preview-dialog-path').textContent = note.rel_path || relPath;
    renderNotePreviewInto(document.getElementById('note-preview-dialog-body'), note.content || '', []);
    document.getElementById('note-preview-dialog').showModal();
  } catch (err) {
    showToast(`Could not open note: ${err.message}`, true);
  }
}

async function loadDailyNoteView(iso, opts = {}) {
  state.noteDate = iso || todayPlainIso();
  document.getElementById('notes-date-picker').value = state.noteDate;
  if (state.activeView === 'notes') renderTopbar();

  try {
    const [note, index] = await Promise.all([
      api(`/api/notes/daily/${encodeURIComponent(state.noteDate)}`),
      api('/api/notes/daily'),
    ]);
    state.currentNote = note;
    state.notesIndex = index;
    const editor = document.getElementById('daily-note-editor');
    if (!opts.silent || !state.noteDirty) {
      editor.value = note.content || '';
      state.noteDirty = false;
      document.getElementById('notes-save-status').textContent = note.exists ? 'Saved' : 'New note';
    }
    renderNotesView();
  } catch (err) {
    if (!opts.silent) showToast(`Could not load daily note: ${err.message}`, true);
  }
}

async function saveCurrentDailyNote({ silent = false, date = state.noteDate } = {}) {
  if (state.noteSaveTimer) {
    clearTimeout(state.noteSaveTimer);
    state.noteSaveTimer = null;
  }
  const targetDate = date || state.noteDate;
  const content = document.getElementById('daily-note-editor').value;
  document.getElementById('notes-save-status').textContent = 'Saving...';
  try {
    const saved = await api(`/api/notes/daily/${encodeURIComponent(targetDate)}`, {
      method: 'PUT',
      body: JSON.stringify({ content }),
    });
    if (state.noteDate === targetDate) {
      state.currentNote = saved;
      if (document.getElementById('daily-note-editor').value === content) {
        state.noteDirty = false;
        document.getElementById('notes-save-status').textContent = 'Saved';
      }
    }
    state.notesIndex = await api('/api/notes/daily');
    if (state.activeView === 'notes') renderNotesView();
    if (!silent) showToast(`Saved ${saved.rel_path}.`);
  } catch (err) {
    if (state.noteDate === targetDate) {
      document.getElementById('notes-save-status').textContent = 'Save failed';
    }
    showToast(err.message, true);
  }
}

function renderNotesView() {
  const iso = state.noteDate || todayPlainIso();
  document.getElementById('notes-date-picker').value = iso;
  const note = state.currentNote;
  const idx = state.notesIndex;

  const badge = document.getElementById('notes-repo-badge');
  if (note) {
    badge.textContent = `${note.repo_name} / ${note.rel_path}`;
  } else {
    badge.textContent = `${iso}.md`;
  }

  const hwHint = document.getElementById('hw-model-hint');
  if (hwHint && state.snapshot?.config) {
    const c = state.snapshot.config;
    const prov = c.ocr_provider === 'openai' ? 'OpenAI-compatible' : (c.ocr_provider === 'gemini' ? 'Gemini' : 'Ollama');
    hwHint.textContent = `Model: ${c.ocr_model || 'qwen2.5vl:3b'} (${prov})`;
  }
  const hwBtn = document.getElementById('btn-hw-convert');
  if (hwBtn) {
    hwBtn.disabled = state.hw.converting || state.hw.savingSketch;
    hwBtn.textContent = state.hw.converting ? (state.hw.convertLabel || 'Converting...') : 'Convert to Markdown';
  }
  const hwSaveBtn = document.getElementById('btn-hw-save-sketch');
  if (hwSaveBtn) {
    hwSaveBtn.disabled = state.hw.converting || state.hw.savingSketch;
    hwSaveBtn.textContent = state.hw.savingSketch ? 'Saving...' : 'Save sketch';
  }
  renderHwPagesBar();

  if (state.noteTab === 'preview') {
    renderNotePreviewInto(
      document.getElementById('daily-note-preview'),
      document.getElementById('daily-note-editor').value,
      note?.wikilinks || [],
    );
  }

  // Obsidian Git card
  const obsSummary = document.getElementById('notes-obs-git-summary');
  const pullBtn = document.getElementById('btn-obs-pull');
  const syncBtn = document.getElementById('btn-obs-sync');
  const obsGs = idx?.git_status || state.snapshot?.obsidian_git_status || {};
  const usingObs = Boolean(idx?.using_obsidian_repo || note?.using_obsidian_repo || state.snapshot?.config?.obsidian_repo_path);

  pullBtn.hidden = !usingObs;
  syncBtn.hidden = !usingObs;
  pullBtn.disabled = state.obsSyncing;
  syncBtn.disabled = state.obsSyncing;
  syncBtn.textContent = state.obsSyncing ? 'Syncing...' : 'Sync';

  if (!usingObs) {
    obsSummary.textContent = 'Storing daily notes in Canopy vault. Open Settings to link your Obsidian Git repository.';
  } else if (!obsGs.is_git_repo) {
    obsSummary.textContent = `Path "${state.snapshot?.config?.obsidian_repo_path || ''}" is not a Git repository.`;
  } else {
    const stateTxt = obsGs.dirty_count > 0 ? `${obsGs.dirty_count} changed` : 'Clean';
    obsSummary.textContent = `${obsGs.branch || 'main'} · ${stateTxt}${obsGs.last_sync_at ? ` · Last sync ${obsGs.last_sync_at}` : ''}`;
  }

  // Day's Canopy schedule (read-only context)
  const schedHost = document.getElementById('notes-day-schedule');
  schedHost.innerHTML = '';
  const { events } = getItemsForDate(iso, { includeWeekly: true });
  if (events.length === 0) {
    const p = document.createElement('p');
    p.className = 'notes-rail-meta';
    p.textContent = 'No Canopy events on this day.';
    schedHost.appendChild(p);
  } else {
    for (const ev of events) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'notes-rail-row';
      const t = document.createElement('span');
      t.textContent = ev.title;
      const sub = document.createElement('span');
      sub.className = 'notes-rail-row-sub';
      sub.textContent = ev.all_day ? 'All day' : (ev.start_time ? (ev.end_time ? `${ev.start_time} - ${ev.end_time}` : ev.start_time) : '');
      btn.append(t, sub);
      btn.addEventListener('click', () => openEventDialog(ev));
      schedHost.appendChild(btn);
    }
  }

  // Outgoing wikilinks + incoming backlinks
  const linksHost = document.getElementById('notes-links-list');
  linksHost.innerHTML = '';
  const wikilinks = note?.wikilinks || [];
  const backlinks = note?.backlinks || [];
  if (wikilinks.length === 0 && backlinks.length === 0) {
    const p = document.createElement('p');
    p.className = 'notes-rail-meta';
    p.textContent = 'No [[wikilinks]] or backlinks yet.';
    linksHost.appendChild(p);
  } else {
    for (const l of wikilinks) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'notes-rail-row';
      const t = document.createElement('span');
      t.textContent = `[[${l.alias || l.target}]]`;
      const sub = document.createElement('span');
      sub.className = 'notes-rail-row-sub';
      sub.textContent = l.exists ? l.rel_path : 'Not found in vault';
      btn.append(t, sub);
      btn.addEventListener('click', () => {
        if (l.exists && l.rel_path) openObsidianNotePreview(l.rel_path);
        else showToast(`"${l.target}" does not exist yet in the vault.`);
      });
      linksHost.appendChild(btn);
    }
    for (const b of backlinks) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'notes-rail-row';
      const t = document.createElement('span');
      t.textContent = `Backlink: ${b.title}`;
      const sub = document.createElement('span');
      sub.className = 'notes-rail-row-sub';
      sub.textContent = b.snippet || b.rel_path;
      btn.append(t, sub);
      btn.addEventListener('click', () => openObsidianNotePreview(b.rel_path));
      linksHost.appendChild(btn);
    }
  }

  // Recent daily notes
  const recentHost = document.getElementById('notes-recent-list');
  recentHost.innerHTML = '';
  const recent = idx?.notes || [];
  if (recent.length === 0) {
    const p = document.createElement('p');
    p.className = 'notes-rail-meta';
    p.textContent = 'No saved daily notes yet.';
    recentHost.appendChild(p);
  } else {
    for (const item of recent.slice(0, 12)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `notes-rail-row${item.date === iso ? ' is-active' : ''}`;
      const t = document.createElement('span');
      t.textContent = `${item.date} (${item.word_count}w)`;
      const sub = document.createElement('span');
      sub.className = 'notes-rail-row-sub';
      sub.textContent = item.excerpt || item.rel_path;
      btn.append(t, sub);
      btn.addEventListener('click', () => openDailyNoteForDate(item.date));
      recentHost.appendChild(btn);
    }
  }
}

async function openDailyNoteForDate(iso) {
  const nextDate = iso || todayPlainIso();
  if (state.noteDirty && state.noteDate && state.noteDate !== nextDate) {
    await saveCurrentDailyNote({ silent: true, date: state.noteDate });
  }
  state.noteDate = nextDate;
  state.noteDirty = false;
  setActiveView('notes');
  loadDailyNoteView(state.noteDate);
}

async function runObsidianGitAction(endpoint, label) {
  if (state.obsSyncing) return;
  state.obsSyncing = true;
  renderNotesView();
  try {
    const res = await api(endpoint, { method: 'POST', body: '{}' });
    showToast(res.message || `Obsidian ${label} complete.`);
    await loadDailyNoteView(state.noteDate, { silent: true });
    await refreshState();
  } catch (err) {
    showToast(`Obsidian ${label}: ${err.message}`, true);
  } finally {
    state.obsSyncing = false;
    renderNotesView();
  }
}

async function runGcalSyncNow() {
  if (state.gcalSyncing) return;
  state.gcalSyncing = true;
  renderAll();
  if (document.getElementById('settings-dialog').open) populateSettingsModal();
  try {
    const res = await api('/api/gcal/sync', { method: 'POST', body: '{}' });
    showToast(res.message || 'Google Calendar synced.');
    await refreshState();
    if (document.getElementById('settings-dialog').open) populateSettingsModal();
  } catch (err) {
    showToast(`Google Calendar sync: ${err.message}`, true);
    await refreshState();
    if (document.getElementById('settings-dialog').open) populateSettingsModal();
  } finally {
    state.gcalSyncing = false;
    renderAll();
    if (document.getElementById('settings-dialog').open) populateSettingsModal();
  }
}

// =========================================================================
// Handwriting Canvas (Apple Pencil / Touch / Mouse -> Vision OCR Markdown)
// =========================================================================

function drawStrokeOnCtx(ctx, stroke, inkColor, eraserColor, isExport = false) {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (stroke.tool === 'eraser') {
    if (isExport) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = eraserColor;
      ctx.fillStyle = eraserColor;
    } else {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
      ctx.fillStyle = 'rgba(0,0,0,1)';
    }
  } else {
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = inkColor;
    ctx.fillStyle = inkColor;
  }

  const baseW = stroke.tool === 'eraser' ? stroke.size * 5.2 : stroke.size;
  if (pts.length === 1) {
    const r = Math.max(1, baseW * (pts[0].p || 0.5));
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  for (let i = 1; i < pts.length; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const pressure = stroke.tool === 'eraser' ? 1 : (0.55 + 0.75 * (p1.p || 0.5));
    ctx.lineWidth = Math.max(1.2, baseW * pressure);
    ctx.beginPath();
    if (i === 1) {
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
    } else {
      const prev = pts[i - 2];
      const mid1x = (prev.x + p0.x) / 2;
      const mid1y = (prev.y + p0.y) / 2;
      const mid2x = (p0.x + p1.x) / 2;
      const mid2y = (p0.y + p1.y) / 2;
      ctx.moveTo(mid1x, mid1y);
      ctx.quadraticCurveTo(p0.x, p0.y, mid2x, mid2y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function resizeAndRedrawHandwriteCanvas() {
  const canvas = document.getElementById('handwrite-canvas');
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const cssW = Math.floor(rect.width);
  const cssH = state.hw.height;
  canvas.style.height = `${cssH}px`;
  if (canvas.width !== Math.floor(cssW * dpr) || canvas.height !== Math.floor(cssH * dpr)) {
    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const ink = getComputedStyle(canvas).color || '#24231f';
  for (const s of state.hw.strokes) {
    drawStrokeOnCtx(ctx, s, ink, '#ffffff', false);
  }
  if (state.hw.activeStroke) {
    drawStrokeOnCtx(ctx, state.hw.activeStroke, ink, '#ffffff', false);
  }
}

function currentHwPage() {
  if (!Array.isArray(state.hw.pages) || state.hw.pages.length === 0) {
    state.hw.pages = [{ strokes: [], height: 820 }];
    state.hw.pageIndex = 0;
  }
  const idx = Math.max(0, Math.min(state.hw.pages.length - 1, state.hw.pageIndex));
  state.hw.pageIndex = idx;
  return state.hw.pages[idx];
}

function syncHwFromActivePage() {
  const page = currentHwPage();
  state.hw.strokes = page.strokes;
  state.hw.height = page.height;
}

function renderHwPagesBar() {
  const host = document.getElementById('hw-pages-tabs');
  const removeBtn = document.getElementById('btn-hw-remove-page');
  if (!host) return;
  host.innerHTML = '';
  const pages = state.hw.pages || [];
  pages.forEach((p, idx) => {
    const hasInk = p.strokes.some((s) => s.tool === 'pen' && s.points.length > 0);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'tab';
    btn.className = `hw-page-tab${idx === state.hw.pageIndex ? ' is-active' : ''}`;
    btn.setAttribute('aria-selected', idx === state.hw.pageIndex ? 'true' : 'false');
    btn.innerHTML = `${hasInk ? '<span class="hw-page-dot" aria-hidden="true"></span>' : ''}<span>Page ${idx + 1}</span>`;
    btn.addEventListener('click', () => switchHwPage(idx));
    host.appendChild(btn);
  });
  if (removeBtn) {
    removeBtn.hidden = pages.length <= 1;
  }
}

function switchHwPage(idx) {
  const page = currentHwPage();
  page.strokes = state.hw.strokes;
  page.height = state.hw.height;
  state.hw.pageIndex = Math.max(0, Math.min(state.hw.pages.length - 1, idx));
  state.hw.activeStroke = null;
  state.hw.activePointerId = null;
  state.hw.activePointerType = null;
  syncHwFromActivePage();
  renderHwPagesBar();
  resizeAndRedrawHandwriteCanvas();
}

function addHwPage() {
  const page = currentHwPage();
  page.strokes = state.hw.strokes;
  page.height = state.hw.height;
  state.hw.pages.push({ strokes: [], height: 820 });
  state.hw.pageIndex = state.hw.pages.length - 1;
  state.hw.activeStroke = null;
  syncHwFromActivePage();
  renderHwPagesBar();
  resizeAndRedrawHandwriteCanvas();
}

function removeCurrentHwPage() {
  if (state.hw.pages.length <= 1) return;
  state.hw.pages.splice(state.hw.pageIndex, 1);
  state.hw.pageIndex = Math.max(0, Math.min(state.hw.pages.length - 1, state.hw.pageIndex));
  state.hw.activeStroke = null;
  syncHwFromActivePage();
  renderHwPagesBar();
  resizeAndRedrawHandwriteCanvas();
}

function computeInkCropBox(strokes, srcW, srcH, pad = 20, maxDim = 768, maxScale = 1.25) {
  const penStrokes = (strokes || []).filter((s) => s.tool === 'pen' && s.points && s.points.length > 0);
  if (penStrokes.length === 0) return null;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of penStrokes) {
    for (const p of s.points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  const safeW = Math.max(240, srcW || 800);
  const safeH = Math.max(120, srcH || 400);
  const x0 = Math.max(0, Math.floor(minX - pad));
  const y0 = Math.max(0, Math.floor(minY - pad));
  const x1 = Math.min(safeW, Math.ceil(maxX + pad));
  const y1 = Math.min(safeH, Math.ceil(maxY + pad));
  const cropW = Math.max(120, x1 - x0);
  const cropH = Math.max(80, y1 - y0);

  const scale = Math.min(maxScale, maxDim / Math.max(cropW, cropH));
  const outW = Math.max(1, Math.round(cropW * scale));
  const outH = Math.max(1, Math.round(cropH * scale));
  return { x0, y0, cropW, cropH, scale, outW, outH };
}

function exportHandwritePngDataUrl(targetPage = null, opts = {}) {
  const canvas = document.getElementById('handwrite-canvas');
  const strokes = targetPage ? targetPage.strokes : state.hw.strokes;
  const pageHeight = targetPage ? targetPage.height : state.hw.height;
  const pad = opts.pad ?? 28;
  const maxDim = opts.maxDim ?? 1200;
  const maxScale = opts.maxScale ?? 2;
  const box = computeInkCropBox(strokes, canvas.clientWidth || 800, pageHeight, pad, maxDim, maxScale);
  if (!box) return '';

  const off = document.createElement('canvas');
  off.width = box.outW;
  off.height = box.outH;
  const ctx = off.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, box.outW, box.outH);
  ctx.scale(box.scale, box.scale);
  ctx.translate(-box.x0, -box.y0);

  for (const s of strokes) {
    drawStrokeOnCtx(ctx, s, '#111111', '#ffffff', true);
  }
  return off.toDataURL('image/png');
}

async function convertHandwritingToMarkdownAction() {
  if (state.hw.converting || state.hw.savingSketch) return;
  const cur = currentHwPage();
  cur.strokes = state.hw.strokes;
  cur.height = state.hw.height;

  // Tight 20px margin and 768px cap for OCR cuts vision tokens by ~44% on Pi 5 CPU
  // while keeping crisp vector-rendered strokes.
  const nonEmptyPages = state.hw.pages
    .map((p, idx) => ({
      page: p,
      num: idx + 1,
      dataUrl: exportHandwritePngDataUrl(p, { pad: 20, maxDim: 768, maxScale: 1.25 }),
    }))
    .filter((x) => Boolean(x.dataUrl));

  if (nonEmptyPages.length === 0) {
    showToast('Write something on the canvas first.', true);
    return;
  }

  state.hw.converting = true;
  state.hw.convertLabel = nonEmptyPages.length > 1 ? `Converting 1/${nonEmptyPages.length}...` : 'Converting...';
  renderNotesView();
  try {
    const parts = [];
    let usedModel = '';
    for (let i = 0; i < nonEmptyPages.length; i++) {
      if (nonEmptyPages.length > 1) {
        state.hw.convertLabel = `Converting ${i + 1}/${nonEmptyPages.length}...`;
        renderNotesView();
      }
      const res = await api('/api/notes/handwriting-to-md', {
        method: 'POST',
        body: JSON.stringify({
          image_base64: nonEmptyPages[i].dataUrl,
          date: state.noteDate,
        }),
      });
      usedModel = res.model || usedModel;
      const mdPart = (res.markdown || '').trim();
      if (mdPart) parts.push(mdPart);
    }

    const md = parts.join('\n\n---\n\n').trim();
    if (!md) {
      showToast('The model returned empty text — try writing larger or darker.', true);
      return;
    }

    const editor = document.getElementById('daily-note-editor');
    const insertMode = document.getElementById('hw-insert-mode').value;
    if (insertMode === 'replace') {
      editor.value = `${md}\n`;
    } else {
      const existing = editor.value.trimEnd();
      editor.value = existing ? `${existing}\n\n${md}\n` : `${md}\n`;
    }
    state.noteDirty = true;
    await saveCurrentDailyNote({ silent: true });
    setNoteTab('write');
    const pageWord = nonEmptyPages.length === 1 ? 'page' : `${nonEmptyPages.length} pages`;
    showToast(`Converted ${pageWord} using ${usedModel || 'vision model'}.`);
  } catch (err) {
    showToast(`Handwriting conversion failed: ${err.message}`, true);
  } finally {
    state.hw.converting = false;
    state.hw.convertLabel = '';
    renderNotesView();
  }
}

async function saveHandwritingSketchAction() {
  if (state.hw.savingSketch || state.hw.converting) return;
  const dataUrl = exportHandwritePngDataUrl();
  if (!dataUrl) {
    showToast('Draw a sketch on this page first.', true);
    return;
  }

  state.hw.savingSketch = true;
  renderNotesView();
  try {
    const res = await api('/api/notes/handwriting-save', {
      method: 'POST',
      body: JSON.stringify({
        image_base64: dataUrl,
        date: state.noteDate,
        page_number: state.hw.pageIndex + 1,
      }),
    });
    const editor = document.getElementById('daily-note-editor');
    const existing = editor.value.trimEnd();
    editor.value = existing ? `${existing}\n\n${res.wikilink}\n` : `${res.wikilink}\n`;
    state.noteDirty = true;
    await saveCurrentDailyNote({ silent: true });
    showToast(`Saved sketch to ${res.rel_path} and embedded in note.`);
  } catch (err) {
    showToast(`Could not save sketch: ${err.message}`, true);
  } finally {
    state.hw.savingSketch = false;
    renderNotesView();
  }
}

function setupHandwriteCanvas() {
  const canvas = document.getElementById('handwrite-canvas');
  if (!canvas) return;

  const palmCheckbox = document.getElementById('hw-pencil-only');
  const palmLabel = document.getElementById('hw-palm-label');
  const updatePalmLabel = () => {
    if (!palmLabel) return;
    if (state.hw.pencilOnly && state.hw.autoPalmDetected) {
      palmLabel.textContent = 'Palm rejection (Pencil)';
    } else {
      palmLabel.textContent = 'Palm rejection';
    }
  };

  // Prevent iOS/iPadOS Safari from turning resting-palm + Pencil contacts into scroll/zoom/selection gestures
  const blockTouchGesture = (e) => {
    if (e.cancelable) e.preventDefault();
  };
  canvas.addEventListener('touchstart', blockTouchGesture, { passive: false });
  canvas.addEventListener('touchmove', blockTouchGesture, { passive: false });
  canvas.addEventListener('gesturestart', blockTouchGesture, { passive: false });

  // Prevent iPadOS Safari from selecting/highlighting surrounding UI text when resting a palm outside the canvas
  document.addEventListener('selectstart', (e) => {
    if (!document.body.classList.contains('is-handwriting')) return;
    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    if (tag !== 'input' && tag !== 'textarea') {
      e.preventDefault();
    }
  });

  const isLikelyPalmTouch = (e) => {
    if (e.pointerType !== 'touch') return false;
    // Large contact area (palm/wrist/side of hand) vs fingertip (~12-25px)
    const w = typeof e.width === 'number' ? e.width : 0;
    const h = typeof e.height === 'number' ? e.height : 0;
    if (w > 34 || h > 34) return true;
    // Touch immediately after or during pen use is almost always a resting hand
    if (state.hw.lastPenTime > 0 && Date.now() - state.hw.lastPenTime < 1500) return true;
    // Multiple simultaneous touch contacts (resting palm + fingers)
    if (state.hw.activeTouchIds.size >= 1) return true;
    return false;
  };

  const getPoint = (e) => {
    const rect = canvas.getBoundingClientRect();
    const rawP = typeof e.pressure === 'number' && e.pressure > 0 ? e.pressure : 0.5;
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      p: e.pointerType === 'pen' ? rawP : 0.55,
    };
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    if (e.pointerType === 'touch') {
      // Never let a resting hand interrupt or block an active Apple Pencil stroke
      if (state.hw.activePointerType === 'pen') {
        state.hw.activeTouchIds.add(e.pointerId);
        e.preventDefault();
        return;
      }
      if (state.hw.pencilOnly || isLikelyPalmTouch(e)) {
        state.hw.activeTouchIds.add(e.pointerId);
        // If a prior touch stroke just began (<350ms ago) and a second contact landed (palm), cancel the smudge
        if (state.hw.activeStroke && state.hw.activePointerType === 'touch' && (Date.now() - state.hw.activeStrokeStartedAt) < 350) {
          state.hw.activeStroke = null;
          state.hw.activePointerId = null;
          state.hw.activePointerType = null;
          resizeAndRedrawHandwriteCanvas();
        }
        e.preventDefault();
        return;
      }
      state.hw.activeTouchIds.add(e.pointerId);
    }

    if (e.pointerType === 'pen') {
      state.hw.lastPenTime = Date.now();
      try { window.getSelection()?.removeAllRanges(); } catch (_) {}
      // Auto-enable palm rejection as soon as an Apple Pencil / stylus is detected
      if (!state.hw.pencilOnly) {
        state.hw.pencilOnly = true;
        state.hw.autoPalmDetected = true;
        if (palmCheckbox) palmCheckbox.checked = true;
        updatePalmLabel();
      }
      // If a palm touch landed just before the Pencil tip, discard the palm stroke immediately
      if (state.hw.activeStroke && state.hw.activePointerType === 'touch') {
        state.hw.activeStroke = null;
        state.hw.activePointerId = null;
        state.hw.activePointerType = null;
      }
      // Also pop a tiny accidental palm dot committed within the last 450ms
      const lastCommitted = state.hw.strokes[state.hw.strokes.length - 1];
      if (lastCommitted && lastCommitted.fromTouch && (Date.now() - lastCommitted.ts) < 450 && lastCommitted.points.length < 10) {
        state.hw.strokes.pop();
      }
    }

    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    state.hw.activePointerId = e.pointerId;
    state.hw.activePointerType = e.pointerType;
    state.hw.activeStrokeStartedAt = Date.now();
    const tool = e.pointerType === 'pen' && e.buttons === 32 ? 'eraser' : state.hw.tool;
    state.hw.activeStroke = {
      tool,
      size: state.hw.size,
      fromTouch: e.pointerType === 'touch',
      ts: Date.now(),
      points: [getPoint(e)],
    };
    resizeAndRedrawHandwriteCanvas();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!state.hw.activeStroke || e.pointerId !== state.hw.activePointerId) return;
    // If a touch stroke suddenly expands into a large palm contact mid-stroke, drop it
    if (e.pointerType === 'touch' && ((e.width || 0) > 36 || (e.height || 0) > 36)) {
      state.hw.activeStroke = null;
      state.hw.activePointerId = null;
      state.hw.activePointerType = null;
      resizeAndRedrawHandwriteCanvas();
      return;
    }
    if (e.pointerType === 'pen') {
      state.hw.lastPenTime = Date.now();
      try { window.getSelection()?.removeAllRanges(); } catch (_) {}
    }
    e.preventDefault();
    const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
    const samples = coalesced.length > 0 ? coalesced : [e];
    for (const ev of samples) {
      const pt = getPoint(ev);
      const pts = state.hw.activeStroke.points;
      const prev = pts[pts.length - 1];
      if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 1.2) {
        pts.push(pt);
      }
    }
    resizeAndRedrawHandwriteCanvas();
  });

  const finishStroke = (e) => {
    if (e.pointerType === 'touch') {
      state.hw.activeTouchIds.delete(e.pointerId);
    }
    if (!state.hw.activeStroke || e.pointerId !== state.hw.activePointerId) return;
    if (e.pointerType === 'pen') {
      state.hw.lastPenTime = Date.now();
      try { window.getSelection()?.removeAllRanges(); } catch (_) {}
    }
    if (state.hw.activeStroke.points.length > 0) {
      state.hw.activeStroke.ts = Date.now();
      state.hw.strokes.push(state.hw.activeStroke);
      renderHwPagesBar();
    }
    state.hw.activeStroke = null;
    state.hw.activePointerId = null;
    state.hw.activePointerType = null;
    resizeAndRedrawHandwriteCanvas();
  };

  canvas.addEventListener('pointerup', finishStroke);
  canvas.addEventListener('pointercancel', finishStroke);

  window.addEventListener('resize', () => {
    if (state.activeView === 'notes' && state.noteTab === 'handwrite') {
      resizeAndRedrawHandwriteCanvas();
    }
  });

  for (const btn of document.querySelectorAll('[data-hw-tool]')) {
    btn.addEventListener('click', () => {
      state.hw.tool = btn.dataset.hwTool;
      for (const b of document.querySelectorAll('[data-hw-tool]')) {
        b.classList.toggle('is-active', b === btn);
      }
    });
  }
  for (const btn of document.querySelectorAll('[data-hw-size]')) {
    btn.addEventListener('click', () => {
      state.hw.size = Number(btn.dataset.hwSize) || 3.2;
      for (const b of document.querySelectorAll('[data-hw-size]')) {
        b.classList.toggle('is-active', b === btn);
      }
    });
  }
  for (const btn of document.querySelectorAll('[data-hw-paper]')) {
    btn.addEventListener('click', () => {
      state.hw.paper = btn.dataset.hwPaper;
      const stage = document.getElementById('handwrite-stage');
      stage.classList.toggle('is-ruled', state.hw.paper === 'ruled');
      stage.classList.toggle('is-dots', state.hw.paper === 'dots');
      for (const b of document.querySelectorAll('[data-hw-paper]')) {
        b.classList.toggle('is-active', b === btn);
      }
    });
  }
  if (palmCheckbox) {
    palmCheckbox.addEventListener('change', (e) => {
      state.hw.pencilOnly = e.target.checked;
      state.hw.autoPalmDetected = false;
      updatePalmLabel();
    });
  }
  document.getElementById('btn-hw-undo').addEventListener('click', () => {
    state.hw.strokes.pop();
    renderHwPagesBar();
    resizeAndRedrawHandwriteCanvas();
  });
  document.getElementById('btn-hw-clear').addEventListener('click', () => {
    state.hw.strokes.length = 0;
    state.hw.activeStroke = null;
    renderHwPagesBar();
    resizeAndRedrawHandwriteCanvas();
  });
  document.getElementById('btn-hw-expand').addEventListener('click', () => {
    state.hw.height = Math.min(2200, state.hw.height + 360);
    currentHwPage().height = state.hw.height;
    resizeAndRedrawHandwriteCanvas();
  });
  document.getElementById('btn-hw-add-page')?.addEventListener('click', addHwPage);
  document.getElementById('btn-hw-remove-page')?.addEventListener('click', removeCurrentHwPage);
  document.getElementById('btn-hw-save-sketch')?.addEventListener('click', saveHandwritingSketchAction);
  document.getElementById('btn-hw-convert').addEventListener('click', convertHandwritingToMarkdownAction);
  syncHwFromActivePage();
  renderHwPagesBar();
}

// =========================================================================
// Event Listeners
// =========================================================================

function bindEvents() {
  for (const btn of document.querySelectorAll('[data-nav]')) {
    btn.addEventListener('click', () => setActiveView(btn.dataset.nav));
  }

  document.getElementById('btn-collapse-sidebar').addEventListener('click', () => {
    state.sidebarCollapsed = true;
    document.getElementById('app-shell').classList.add('is-collapsed');
  });

  menuTriggerBtn.addEventListener('click', () => {
    if (mobileMq.matches) {
      openMobileDrawer();
    } else {
      state.sidebarCollapsed = false;
      document.getElementById('app-shell').classList.remove('is-collapsed');
    }
  });

  document.getElementById('btn-lists-new')?.addEventListener('click', () => openListDialog(null));
  document.getElementById('btn-back-to-lists')?.addEventListener('click', () => setActiveView('lists'));
  document.getElementById('btn-open-settings').addEventListener('click', () => openSettingsDialog());
  const settingsTabButtons = Array.from(document.querySelectorAll('[data-settings-tab]'));
  for (const btn of settingsTabButtons) {
    btn.addEventListener('click', () => setSettingsTab(btn.dataset.settingsTab));
    btn.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
      e.preventDefault();
      const idx = settingsTabButtons.indexOf(btn);
      let nextIdx = idx;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % settingsTabButtons.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + settingsTabButtons.length) % settingsTabButtons.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = settingsTabButtons.length - 1;
      const next = settingsTabButtons[nextIdx];
      setSettingsTab(next.dataset.settingsTab);
      next.focus();
    });
  }
  document.getElementById('mini-timer-pill').addEventListener('click', () => setActiveView('timer'));

  document.getElementById('global-search').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderAll();
  });

  document.getElementById('btn-primary-add').addEventListener('click', () => {
    if (state.activeView === 'calendar') openEventDialog(null, state.selectedDate, 'main');
    else if (state.activeView === 'weekly') openEventDialog(null, state.selectedDate, 'weekly');
    else if (state.activeView === 'tasks') openTaskDialog(null);
    else if (state.activeView === 'vault') window.CanopyVault?.openNewNoteDialog?.();
    else if (state.activeView === 'lists' || state.activeView.startsWith('list:')) openListDialog(null);
  });

  // Calendar controls
  document.getElementById('cal-today').addEventListener('click', () => {
    const t = todayPlainIso();
    state.calCursor = t;
    state.selectedDate = t;
    renderCalendar();
    renderDayPane('calendar');
  });
  document.getElementById('cal-prev').addEventListener('click', () => {
    state.calCursor = addMonthsIso(state.calCursor, -1);
    renderCalendar();
  });
  document.getElementById('cal-next').addEventListener('click', () => {
    state.calCursor = addMonthsIso(state.calCursor, 1);
    renderCalendar();
  });
  document.getElementById('cal-gcal-sync').addEventListener('click', runGcalSyncNow);
  document.getElementById('day-open-note').addEventListener('click', () => openDailyNoteForDate(state.selectedDate));
  document.getElementById('day-add-event').addEventListener('click', () => openEventDialog(null, state.selectedDate, 'main'));

  // Weekly controls
  document.getElementById('weekly-today').addEventListener('click', () => {
    const t = todayPlainIso();
    state.weeklyCursor = t;
    state.selectedDate = t;
    renderWeekly();
    renderDayPane('weekly');
  });
  document.getElementById('weekly-prev').addEventListener('click', () => {
    state.weeklyCursor = addDaysIso(state.weeklyCursor, -7);
    renderWeekly();
  });
  document.getElementById('weekly-next').addEventListener('click', () => {
    state.weeklyCursor = addDaysIso(state.weeklyCursor, 7);
    renderWeekly();
  });
  document.getElementById('weekly-open-note').addEventListener('click', () => openDailyNoteForDate(state.selectedDate));
  document.getElementById('weekly-add-event').addEventListener('click', () => openEventDialog(null, state.selectedDate, 'weekly'));
  for (const modeBtn of document.querySelectorAll('[data-weekly-mode]')) {
    modeBtn.addEventListener('click', () => {
      const next = modeBtn.dataset.weeklyMode === 'week' ? 'week' : 'day';
      state.weeklyMode = next;
      try { localStorage.setItem('canopy-weekly-mode', next); } catch (_) {}
      renderWeekly();
    });
  }

  // Daily Notes controls
  document.getElementById('notes-prev-day').addEventListener('click', () => openDailyNoteForDate(addDaysIso(state.noteDate, -1)));
  document.getElementById('notes-today').addEventListener('click', () => openDailyNoteForDate(todayPlainIso()));
  document.getElementById('notes-next-day').addEventListener('click', () => openDailyNoteForDate(addDaysIso(state.noteDate, 1)));
  document.getElementById('notes-date-picker').addEventListener('change', (e) => {
    if (e.target.value) openDailyNoteForDate(e.target.value);
  });
  for (const tabBtn of document.querySelectorAll('[data-note-tab]')) {
    tabBtn.addEventListener('click', () => setNoteTab(tabBtn.dataset.noteTab));
  }
  document.getElementById('panel-note-preview').addEventListener('beforematch', () => setNoteTab('preview'));
  document.getElementById('panel-note-write').addEventListener('beforematch', () => setNoteTab('write'));
  document.getElementById('panel-note-handwrite').addEventListener('beforematch', () => setNoteTab('handwrite'));
  document.getElementById('panel-note-dictate')?.addEventListener('beforematch', () => setNoteTab('dictate'));
  setupHandwriteCanvas();
  setupDictateControls();

  const noteEditor = document.getElementById('daily-note-editor');
  noteEditor.addEventListener('input', () => {
    const editedDate = state.noteDate;
    state.noteDirty = true;
    document.getElementById('notes-save-status').textContent = 'Unsaved...';
    if (state.noteSaveTimer) clearTimeout(state.noteSaveTimer);
    state.noteSaveTimer = setTimeout(() => {
      if (state.noteDirty) {
        saveCurrentDailyNote({ silent: true, date: editedDate });
      }
    }, 1200);
  });
  noteEditor.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveCurrentDailyNote();
    }
  });
  document.getElementById('btn-note-save').addEventListener('click', () => saveCurrentDailyNote());
  document.getElementById('btn-note-insert-schedule').addEventListener('click', () => {
    const { events } = getItemsForDate(state.noteDate, { includeWeekly: true });
    if (events.length === 0) {
      showToast('No Canopy events scheduled on this day.');
      return;
    }
    const lines = ['## Schedule'];
    for (const ev of events) {
      const timePrefix = ev.all_day ? 'All day' : (ev.start_time ? (ev.end_time ? `${ev.start_time}-${ev.end_time}` : ev.start_time) : '');
      lines.push(`- ${timePrefix ? `${timePrefix} ` : ''}${ev.title}`);
    }
    const current = noteEditor.value.trimEnd();
    noteEditor.value = current ? `${current}\n\n${lines.join('\n')}\n` : `${lines.join('\n')}\n`;
    state.noteDirty = true;
    saveCurrentDailyNote();
  });
  document.getElementById('btn-obs-sync').addEventListener('click', () => runObsidianGitAction('/api/notes/git/sync', 'Sync'));
  document.getElementById('btn-obs-pull').addEventListener('click', () => runObsidianGitAction('/api/notes/git/pull', 'Pull'));

  // Tasks controls
  for (const b of document.querySelectorAll('[data-task-scope]')) {
    b.addEventListener('click', () => {
      state.taskScope = b.dataset.taskScope;
      renderTasksView();
    });
  }
  document.getElementById('filter-priority').addEventListener('change', (e) => {
    state.priorityFilter = e.target.value;
    renderTasksView();
  });
  document.getElementById('sort-tasks').addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    renderTasksView();
  });

  document.getElementById('quick-add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const titleInput = document.getElementById('quick-add-title');
    const raw = titleInput.value.trim();
    if (!raw) return;

    const tags = [];
    const words = [];
    for (const tok of raw.split(/\s+/)) {
      if (tok.startsWith('#') && tok.length > 1) tags.push(tok.slice(1));
      else words.push(tok);
    }
    const dueVal = document.getElementById('quick-add-date').value
      || (state.taskScope === 'today' ? todayPlainIso() : '');

    try {
      await api('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: words.join(' ') || raw,
          due_date: dueVal,
          priority: document.getElementById('quick-add-priority').value,
          recurrence: document.getElementById('quick-add-recurrence').value,
          tags,
        }),
      });
      titleInput.value = '';
      document.getElementById('quick-add-date').value = '';
      document.getElementById('quick-add-priority').value = 'none';
      document.getElementById('quick-add-recurrence').value = 'none';
      await refreshState();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Custom List view controls
  document.getElementById('btn-edit-list').addEventListener('click', () => {
    if (state.activeView.startsWith('list:')) {
      const l = findListById(state.activeView.slice(5));
      if (l) openListDialog(l);
    }
  });

  document.getElementById('btn-delete-current-list').addEventListener('click', () => {
    if (state.activeView.startsWith('list:')) {
      const l = findListById(state.activeView.slice(5));
      if (l) confirmDeleteList(l);
    }
  });

  document.getElementById('btn-confirm-delete-list').addEventListener('click', async () => {
    const id = state.pendingDeleteListId;
    if (!id) return;
    await performDeleteList(id);
    document.getElementById('confirm-delete-list-dialog').close();
  });

  document.getElementById('btn-clear-done-items').addEventListener('click', async () => {
    if (!state.activeView.startsWith('list:')) return;
    const lid = state.activeView.slice(5);
    try {
      await api(`/api/lists/${encodeURIComponent(lid)}/clear-done`, { method: 'POST' });
      await refreshState();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('list-item-add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.activeView.startsWith('list:')) return;
    const lid = state.activeView.slice(5);
    const inp = document.getElementById('list-item-input');
    const noteInp = document.getElementById('list-item-note-input');
    const text = inp.value.trim();
    if (!text) return;
    try {
      await api(`/api/lists/${encodeURIComponent(lid)}/items`, {
        method: 'POST',
        body: JSON.stringify({ text, done: false, note: noteInp.value.trim() }),
      });
      inp.value = '';
      noteInp.value = '';
      await refreshState();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Task modal
  const addSub = () => {
    const inp = document.getElementById('new-subtask-input');
    const val = inp.value.trim();
    if (!val) return;
    state.draftSubtasks.push({ id: '', title: val, done: false });
    inp.value = '';
    renderDraftSubtasks();
  };
  document.getElementById('btn-add-subtask-row').addEventListener('click', addSub);
  document.getElementById('new-subtask-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      addSub();
    }
  });

  document.getElementById('task-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('task-id').value;
    const existing = id ? findTaskById(id) : null;
    const payload = {
      title: document.getElementById('task-title').value.trim(),
      done: existing ? existing.done : false,
      due_date: document.getElementById('task-due-date').value,
      due_time: document.getElementById('task-due-time').value,
      priority: document.getElementById('task-priority').value,
      tags: parseTagsInput(document.getElementById('task-tags').value),
      recurrence: document.getElementById('task-recurrence').value,
      completed_date: existing ? existing.completed_date : '',
      notes: document.getElementById('task-notes').value,
      subtasks: state.draftSubtasks.filter((s) => s.title.trim().length > 0),
      pomodoro_count: existing ? existing.pomodoro_count : 0,
      pomodoro_estimate: Number(document.getElementById('task-pomo-est').value) || 0,
    };
    try {
      if (id) await api(`/api/tasks/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) });
      else await api('/api/tasks', { method: 'POST', body: JSON.stringify(payload) });
      document.getElementById('task-dialog').close();
      await refreshState();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btn-delete-task').addEventListener('click', async () => {
    const id = document.getElementById('task-id').value;
    if (!id) return;
    try {
      await api(`/api/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' });
      document.getElementById('task-dialog').close();
      await refreshState();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Event modal
  document.getElementById('event-all-day').addEventListener('change', (e) => {
    document.getElementById('event-time-row').hidden = e.target.checked;
  });

  document.getElementById('event-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('event-id').value;
    const dateVal = document.getElementById('event-date').value;
    const color = document.querySelector('#event-color-swatches input[name="event_color"]:checked')?.value || '#5c7461';
    const payload = {
      title: document.getElementById('event-title').value.trim(),
      date: dateVal,
      end_date: document.getElementById('event-end-date').value || dateVal,
      start_time: document.getElementById('event-start-time').value,
      end_time: document.getElementById('event-end-time').value,
      all_day: document.getElementById('event-all-day').checked,
      color,
      recurrence: document.getElementById('event-recurrence').value,
      scope: document.getElementById('event-scope').value || 'main',
      notes: document.getElementById('event-notes').value,
    };
    try {
      if (id) await api(`/api/events/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) });
      else await api('/api/events', { method: 'POST', body: JSON.stringify(payload) });
      state.selectedDate = dateVal || state.selectedDate;
      document.getElementById('event-dialog').close();
      await refreshState();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btn-delete-event').addEventListener('click', async () => {
    const id = document.getElementById('event-id').value;
    if (!id) return;
    try {
      await api(`/api/events/${encodeURIComponent(id)}`, { method: 'DELETE' });
      document.getElementById('event-dialog').close();
      await refreshState();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // List modal
  document.getElementById('list-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('list-id').value;
    const color = document.querySelector('#list-color-swatches input[name="list_color"]:checked')?.value || '#5c7461';
    const payload = {
      name: document.getElementById('list-name').value.trim(),
      description: document.getElementById('list-description').value.trim(),
      color,
      order: 99,
    };
    try {
      if (id) {
        await api(`/api/lists/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        const created = await api('/api/lists', { method: 'POST', body: JSON.stringify(payload) });
        state.activeView = `list:${created.id}`;
      }
      document.getElementById('list-dialog').close();
      await refreshState();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('btn-delete-list').addEventListener('click', async () => {
    const id = document.getElementById('list-id').value;
    if (!id) return;
    await performDeleteList(id);
    document.getElementById('list-dialog').close();
  });

  // Timer controls
  for (const tab of document.querySelectorAll('[data-pomo-mode]')) {
    tab.addEventListener('click', () => switchPomoMode(tab.dataset.pomoMode));
  }
  document.getElementById('pomo-start-pause').addEventListener('click', () => {
    if (state.pomo.running) pausePomo();
    else startPomo();
  });
  document.getElementById('pomo-reset').addEventListener('click', () => {
    sendTimerControl({ action: 'reset', mode: state.pomo.mode });
  });
  document.getElementById('pomo-complete-now').addEventListener('click', () => completeCurrentPomoSession(false));
  document.getElementById('pomo-task-select').addEventListener('change', (e) => {
    const taskId = e.target.value;
    const task = taskId ? findTaskById(taskId) : null;
    state.pomo.linkedTaskId = taskId;
    state.pomo.linkedTaskTitle = task ? task.title : '';
    sendTimerControl({
      action: 'task',
      task_id: taskId,
      task_title: task ? task.title : '',
    });
  });

  document.getElementById('pomo-config-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      work_minutes: Number(document.getElementById('pomo-work-mins').value) || 25,
      short_break_minutes: Number(document.getElementById('pomo-short-mins').value) || 5,
      long_break_minutes: Number(document.getElementById('pomo-long-mins').value) || 15,
      sessions_before_long_break: Number(document.getElementById('pomo-cycle-count').value) || 4,
      auto_start_breaks: document.getElementById('pomo-auto-break').checked,
      sound_enabled: document.getElementById('pomo-sound-enabled').checked,
    };
    try {
      await api('/api/pomodoro/config', { method: 'PUT', body: JSON.stringify(payload) });
      showToast('Timer preferences saved.');
      await refreshState();
      if (!state.pomo.running) {
        syncPomoDurationFromConfig();
        renderTimerClockOnly();
      }
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Git & Settings
  document.getElementById('btn-git-sync').addEventListener('click', () => runGitAction('/api/git/sync', 'Sync'));
  document.getElementById('btn-git-pull').addEventListener('click', () => runGitAction('/api/git/pull', 'Pull'));
  document.getElementById('btn-settings-sync').addEventListener('click', () => runGitAction('/api/git/sync', 'Sync'));
  document.getElementById('btn-settings-pull').addEventListener('click', () => runGitAction('/api/git/pull', 'Pull'));
  document.getElementById('btn-settings-push').addEventListener('click', () => runGitAction('/api/git/push', 'Push'));
  document.getElementById('btn-settings-init-git').addEventListener('click', () => runGitAction('/api/git/init', 'Git init'));

  document.getElementById('cfg-gcal-auth-mode').addEventListener('change', updateGcalAuthVisibility);
  document.getElementById('btn-gcal-sync-now').addEventListener('click', runGcalSyncNow);

  document.getElementById('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      repo_path: document.getElementById('cfg-repo-path').value.trim(),
      subfolder: document.getElementById('cfg-subfolder').value.trim(),
      auto_sync_minutes: Number(document.getElementById('cfg-auto-sync').value) || 0,
      commit_message_prefix: document.getElementById('cfg-commit-prefix').value.trim() || 'vault backup',
      pull_before_push: document.getElementById('cfg-pull-before-push').checked,
      remote_url: document.getElementById('cfg-remote-url').value.trim(),
      init_if_missing: true,
      obsidian_repo_path: document.getElementById('cfg-obsidian-repo-path').value.trim(),
      daily_notes_folder: document.getElementById('cfg-daily-notes-folder').value.trim() || 'Daily',
      gcal_enabled: document.getElementById('cfg-gcal-enabled').checked,
      gcal_auth_mode: document.getElementById('cfg-gcal-auth-mode').value,
      gcal_calendar_id: document.getElementById('cfg-gcal-calendar-id').value.trim() || 'primary',
      gcal_timezone: document.getElementById('cfg-gcal-timezone').value.trim() || 'America/Edmonton',
      gcal_service_account_path: document.getElementById('cfg-gcal-sa-path').value.trim(),
      gcal_client_id: document.getElementById('cfg-gcal-client-id').value.trim(),
      gcal_client_secret: document.getElementById('cfg-gcal-client-secret').value.trim(),
      gcal_refresh_token: document.getElementById('cfg-gcal-refresh-token').value.trim(),
      gcal_auto_sync_minutes: Number(document.getElementById('cfg-gcal-auto-sync').value) || 0,
      gcal_include_weekly: document.getElementById('cfg-gcal-include-weekly').checked,
      gcal_readonly_calendars: document.getElementById('cfg-gcal-readonly-cals').value.trim(),
      gcal_clear_credentials: false,
      ocr_provider: document.getElementById('cfg-ocr-provider').value,
      ocr_endpoint: document.getElementById('cfg-ocr-endpoint').value.trim() || 'http://127.0.0.1:11434',
      ocr_model: document.getElementById('cfg-ocr-model').value.trim() || 'qwen2.5vl:3b',
      ocr_api_key: document.getElementById('cfg-ocr-api-key').value.trim(),
      ocr_clear_key: false,
    };
    try {
      state.snapshot = await api('/api/config', { method: 'PUT', body: JSON.stringify(payload) });
      renderAll();
      populateSettingsModal();
      showToast('Settings saved.');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  for (const r of document.querySelectorAll('#theme-selector input[name="theme"]')) {
    r.addEventListener('change', () => {
      if (r.checked) setThemePreference(r.value);
    });
  }

  for (const r of document.querySelectorAll('#palette-selector input[name="palette"]')) {
    r.addEventListener('change', () => {
      if (r.checked) applyPalette(r.value);
    });
  }

  document.getElementById('btn-reset-appearance')?.addEventListener('click', () => {
    setThemePreference('system');
    applyPalette('forest');
    showToast('Reset appearance to default (Forest).');
  });
}

// =========================================================================
// Live Server-Sent Events (Vault Watcher + Multi-Device Sync + Timer Sync)
// =========================================================================

function scheduleLiveRefresh() {
  if (state.liveRefreshTimer) clearTimeout(state.liveRefreshTimer);
  state.liveRefreshTimer = setTimeout(() => {
    state.liveRefreshTimer = null;
    if (!document.querySelector('dialog[open]')) {
      refreshState();
    }
  }, 120);
}

function connectLiveStream() {
  if (typeof window.EventSource !== 'function') return;
  if (state.liveSource) {
    try { state.liveSource.close(); } catch (_) {}
  }

  const es = new EventSource('/api/events/stream');
  state.liveSource = es;

  es.addEventListener('connected', () => {
    state.liveConnected = true;
    if (state.snapshot) renderGitStatus();
  });

  es.addEventListener('vault_changed', (ev) => {
    state.liveConnected = true;
    let payload = null;
    try { payload = JSON.parse(ev.data); } catch (_) {}
    if (payload && typeof payload.revision === 'number' && payload.revision <= state.lastRevision) {
      return;
    }
    scheduleLiveRefresh();
    window.CanopyVault?.onVaultChanged?.();
  });

  es.addEventListener('timer_sync', (ev) => {
    state.liveConnected = true;
    let t = null;
    try { t = JSON.parse(ev.data); } catch (_) {}
    if (t) applyServerTimerState(t, { fromStream: true });
  });

  es.addEventListener('ping', () => {
    if (!state.liveConnected) {
      state.liveConnected = true;
      if (state.snapshot) renderGitStatus();
    }
  });

  es.onerror = () => {
    if (state.liveConnected) {
      state.liveConnected = false;
      if (state.snapshot) renderGitStatus();
    }
  };
}

function resumeFromBackground() {
  if (state.pomo.running && state.pomo.endsAtMs > 0) {
    state.pomo.remainingSec = Math.max(0, Math.ceil((state.pomo.endsAtMs - Date.now()) / 1000));
    renderTimerClockOnly();
    updateMiniTimerPill();
    updateDocumentTitle();
  }
  if (!state.liveSource || state.liveSource.readyState === 2) {
    connectLiveStream();
  }
  if (!document.querySelector('dialog[open]')) {
    refreshState();
  }
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) resumeFromBackground();
});
window.addEventListener('pageshow', resumeFromBackground);
window.addEventListener('online', resumeFromBackground);

// =========================================================================
// Boot
// =========================================================================

setupDrawer();
installModalFallbacks();
applyPalette(getStoredPalette());
updateThemeControlsUI();
bindEvents();

// Instant frame-1 hydration from last cached snapshot so Calendar appears immediately
const cachedSnapshot = loadCachedState();
if (cachedSnapshot) {
  state.snapshot = cachedSnapshot;
  if (typeof cachedSnapshot.revision === 'number') {
    state.lastRevision = cachedSnapshot.revision;
  }
  renderAll();
}

refreshState().then(() => {
  connectLiveStream();
  // Quietly warm Vault/KaTeX/CodeMirror bundles after Calendar has painted
  if ('requestIdleCallback' in window) {
    requestIdleCallback(() => ensureVaultAssetsLoaded(), { timeout: 2500 });
  } else {
    setTimeout(() => ensureVaultAssetsLoaded(), 1200);
  }
});

// Gentle fallback poll only if SSE stream is temporarily disconnected
setInterval(() => {
  if (!state.liveConnected && !document.hidden && !document.querySelector('dialog[open]')) {
    refreshState();
  }
}, 60_000);

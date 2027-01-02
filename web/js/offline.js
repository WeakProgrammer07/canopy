// =========================================================================
// Offline-First Mutation Queue (localStorage-backed FIFO replay)
// =========================================================================

const QUEUE_KEY = 'canopy-offline-queue-v1';

const QUEUEABLE_PREFIXES = [
  '/api/tasks',
  '/api/lists',
  '/api/events',
  '/api/notes/daily/',
  '/api/timer/',
];

export function isQueueableRequest(path, method) {
  const m = String(method || 'GET').toUpperCase();
  if (m === 'GET' || m === 'HEAD') return false;
  return QUEUEABLE_PREFIXES.some((prefix) => path.startsWith(prefix));
}

export function loadOfflineQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function saveOfflineQueue(queue) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch (_) {}
}

export function getOfflineQueueCount() {
  return loadOfflineQueue().length;
}

export function enqueueOfflineMutation(path, options = {}) {
  const queue = loadOfflineQueue();
  const method = String(options.method || 'POST').toUpperCase();
  const body = typeof options.body === 'string' ? options.body : undefined;
  queue.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    path,
    method,
    body,
    queuedAt: Date.now(),
  });
  saveOfflineQueue(queue);
  window.dispatchEvent(new CustomEvent('canopy:offline-queue-changed', { detail: { count: queue.length } }));
  return queue.length;
}

let flushingPromise = null;

export async function flushOfflineQueue() {
  if (flushingPromise) return flushingPromise;
  if (!navigator.onLine) return { synced: 0, remaining: getOfflineQueueCount() };

  const initial = loadOfflineQueue();
  if (initial.length === 0) return { synced: 0, remaining: 0 };

  flushingPromise = (async () => {
    let synced = 0;
    const remaining = [];
    for (let i = 0; i < initial.length; i++) {
      const item = initial[i];
      try {
        const res = await fetch(item.path, {
          method: item.method,
          headers: { 'Content-Type': 'application/json' },
          body: item.body,
        });
        if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429)) {
          // 2xx succeeded, or deterministic 4xx (e.g. deleted item) — drop from queue
          if (res.ok) synced += 1;
        } else {
          remaining.push(...initial.slice(i));
          break;
        }
      } catch (_) {
        // Still offline — keep this and subsequent items in FIFO order
        remaining.push(...initial.slice(i));
        break;
      }
    }
    saveOfflineQueue(remaining);
    window.dispatchEvent(new CustomEvent('canopy:offline-queue-changed', { detail: { count: remaining.length, synced } }));
    return { synced, remaining: remaining.length };
  })().finally(() => {
    flushingPromise = null;
  });

  return flushingPromise;
}

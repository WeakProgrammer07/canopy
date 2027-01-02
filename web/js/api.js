// =========================================================================
// API, Toast, Snapshot Cache & Lazy Asset Loaders
// =========================================================================

import { enqueueOfflineMutation, isQueueableRequest } from './offline.js?v=36';

export const STATE_CACHE_KEY = 'canopy-state-cache';

export async function api(path, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  if (!navigator.onLine && isQueueableRequest(path, method)) {
    const count = enqueueOfflineMutation(path, options);
    return { ok: true, queued: true, queue_count: count };
  }

  let res;
  try {
    res = await fetch(path, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
  } catch (networkErr) {
    if (isQueueableRequest(path, method)) {
      const count = enqueueOfflineMutation(path, options);
      return { ok: true, queued: true, queue_count: count };
    }
    throw networkErr;
  }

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

export function showToast(message, isError = false) {
  const region = document.getElementById('toast-region');
  const el = document.createElement('div');
  el.className = isError ? 'toast is-error' : 'toast';
  el.textContent = message;
  region.appendChild(el);
  setTimeout(() => el.remove(), isError ? 4800 : 2800);
}

export function loadCachedState() {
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

export function saveCachedState(snapshot) {
  try {
    if (snapshot) localStorage.setItem(STATE_CACHE_KEY, JSON.stringify(snapshot));
  } catch (_) {}
}

export function loadStylesheetOnce(href) {
  if (document.querySelector(`link[rel="stylesheet"][href="${href}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.appendChild(link);
}

export function loadScriptOnce(src) {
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

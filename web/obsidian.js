/* =========================================================================
   Canopy — Obsidian Vault Workspace (CodeMirror 6 True Live Preview)
   Zero emojis · Crisp inline SVGs · XSS-safe KaTeX & Markdown rendering
   ========================================================================= */

(() => {
  'use strict';

  const STORAGE_EXPANDED = 'canopy-vault-expanded';
  const STORAGE_MODE = 'canopy-vault-mode';
  const STORAGE_ZOOM = 'canopy-vault-zoom';
  const STORAGE_LAST_NOTE = 'canopy-vault-last-note';
  const STORAGE_INSPECTOR = 'canopy-vault-inspector';

  const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg']);
  const PDF_EXTS = new Set(['pdf']);

  // =========================================================================
  // State
  // =========================================================================

  const vState = {
    initialized: false,
    treeLoaded: false,
    repoName: 'Vault',
    repoPath: '',
    usingObsidianRepo: false,
    entries: [],
    mdFiles: [],
    expandedFolders: loadExpandedFolders(),
    explorerTab: 'files', // 'files' | 'search'
    explorerCollapsed: false,
    mobileExplorerOpen: false,
    inspectorOpen: loadInspectorPref(),
    mode: loadModePref(), // 'live' | 'source'
    zoom: loadZoomPref(), // 70..160 percent

    activePath: '',
    activeKind: '', // 'note' | 'asset'
    currentNote: null,
    content: '',
    extractedHeadings: [],
    dirty: false,
    saving: false,
    openSeq: 0,
    saveTimer: null,
    outlineTimer: null,
    flashTimer: null,
    searchTimer: null,
    gitBusy: false,

    // Autocomplete for [[
    wlMenuOpen: false,
    wlStartIdx: -1,
    wlItems: [],
    wlSelectedIdx: 0,

    // Quick Switcher
    qsItems: [],
    qsSelectedIdx: 0,

    // Delete pending target
    pendingDelete: null, // { path, kind, name }
  };

  // CodeMirror 6 runtime instances
  let cmView = null;
  let cmRuntime = null; // initialized lazily once window.CanopyCM6 is available

  function loadExpandedFolders() {
    try {
      const raw = localStorage.getItem(STORAGE_EXPANDED);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr : []);
    } catch (_) {
      return new Set();
    }
  }

  function saveExpandedFolders() {
    try {
      localStorage.setItem(STORAGE_EXPANDED, JSON.stringify(Array.from(vState.expandedFolders)));
    } catch (_) {}
  }

  function loadModePref() {
    try {
      const m = localStorage.getItem(STORAGE_MODE);
      if (m === 'live' || m === 'source') return m;
      if (m === 'edit') return 'source';
    } catch (_) {}
    return 'live';
  }

  function saveModePref(mode) {
    try { localStorage.setItem(STORAGE_MODE, mode); } catch (_) {}
  }

  function loadZoomPref() {
    try {
      const n = parseInt(localStorage.getItem(STORAGE_ZOOM) || '100', 10);
      if (Number.isFinite(n) && n >= 70 && n <= 160) return Math.round(n / 10) * 10;
    } catch (_) {}
    return 100;
  }

  function saveZoomPref(pct) {
    try { localStorage.setItem(STORAGE_ZOOM, String(pct)); } catch (_) {}
  }

  function applyZoomUI() {
    const pct = Math.max(70, Math.min(160, Math.round((vState.zoom || 100) / 10) * 10));
    vState.zoom = pct;
    const host = $('vault-cm-host');
    if (host) host.style.setProperty('--vault-zoom', String(pct / 100));
    const resetBtn = $('vault-zoom-reset');
    if (resetBtn) resetBtn.textContent = `${pct}%`;
    const outBtn = $('vault-zoom-out');
    const inBtn = $('vault-zoom-in');
    if (outBtn) outBtn.disabled = pct <= 70;
    if (inBtn) inBtn.disabled = pct >= 160;
    if (cmView) cmView.requestMeasure();
  }

  function setZoom(nextPct) {
    const clamped = Math.max(70, Math.min(160, Math.round(nextPct / 10) * 10));
    vState.zoom = clamped;
    saveZoomPref(clamped);
    applyZoomUI();
  }

  function loadInspectorPref() {
    try {
      const v = localStorage.getItem(STORAGE_INSPECTOR);
      if (v === '1') return true;
      if (v === '0') return false;
    } catch (_) {}
    return window.innerWidth >= 1240;
  }

  function saveInspectorPref(open) {
    try { localStorage.setItem(STORAGE_INSPECTOR, open ? '1' : '0'); } catch (_) {}
  }

  function saveLastNote(path) {
    try {
      if (path) localStorage.setItem(STORAGE_LAST_NOTE, path);
      else localStorage.removeItem(STORAGE_LAST_NOTE);
    } catch (_) {}
  }

  function loadLastNote() {
    try { return localStorage.getItem(STORAGE_LAST_NOTE) || ''; } catch (_) { return ''; }
  }

  // =========================================================================
  // Helpers & API
  // =========================================================================

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function escapeAttr(str) {
    return escapeHtml(str);
  }

  function showVaultToast(message, isError = false) {
    const region = $('toast-region');
    if (!region) return;
    const el = document.createElement('div');
    el.className = isError ? 'toast is-error' : 'toast';
    el.textContent = message;
    region.appendChild(el);
    setTimeout(() => el.remove(), isError ? 4800 : 2800);
  }

  async function vaultApi(url, options = {}) {
    const res = await fetch(url, {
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
      const msg = (data && (data.error || data.message || data.stderr)) || `Request failed (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function slugifyHeading(text) {
    return String(text || '')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
      .replace(/\[\[([^\]]+)\]\]/g, '$1')
      .replace(/[*_~==]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'section';
  }

  function stripMdExt(name) {
    return String(name || '').replace(/\.md$/i, '');
  }

  function baseNameOf(relPath) {
    const parts = String(relPath || '').split('/');
    return parts[parts.length - 1] || relPath;
  }

  function parentDirOf(relPath) {
    const idx = String(relPath || '').lastIndexOf('/');
    return idx > 0 ? relPath.slice(0, idx) : '';
  }

  function extOf(relPath) {
    const b = baseNameOf(relPath);
    const idx = b.lastIndexOf('.');
    return idx > 0 ? b.slice(idx + 1).toLowerCase() : '';
  }

  const THUMB_WIDTH_BUCKETS = [320, 640, 960, 1280];

  function pickThumbWidth(displayWidthPx) {
    if (!(displayWidthPx > 0)) return 960;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const target = Math.ceil(displayWidthPx * dpr);
    if (target > 1280) return 0;
    for (const bucket of THUMB_WIDTH_BUCKETS) {
      if (target <= bucket) return bucket;
    }
    return 0;
  }

  function buildVaultAssetThumbUrl(cleanTarget, displayWidthPx) {
    const fullUrl = `/api/vault/asset?name=${encodeURIComponent(cleanTarget)}`;
    const bucket = pickThumbWidth(displayWidthPx);
    return bucket ? `${fullUrl}&w=${bucket}` : fullUrl;
  }

  function expandAncestors(relPath) {
    const parts = String(relPath || '').split('/');
    let acc = '';
    for (let i = 0; i < parts.length - 1; i += 1) {
      acc = acc ? `${acc}/${parts[i]}` : parts[i];
      vState.expandedFolders.add(acc);
    }
    saveExpandedFolders();
  }

  function isVaultViewVisible() {
    const sec = $('view-vault');
    return Boolean(sec && !sec.hidden);
  }

  function getEditorContent() {
    return cmView ? cmView.state.doc.toString() : vState.content;
  }

  function resolveWikilinkInTree(target) {
    const clean = String(target || '').trim().replace(/^\//, '');
    if (!clean) return null;
    const cleanLower = clean.toLowerCase();
    const withMd = cleanLower.endsWith('.md') ? cleanLower : `${cleanLower}.md`;

    // 1. Exact relative path match
    for (const f of vState.mdFiles) {
      const pLower = f.path.toLowerCase();
      if (pLower === cleanLower || pLower === withMd) return f.path;
    }
    // 2. Suffix path match
    for (const f of vState.mdFiles) {
      const pLower = f.path.toLowerCase();
      if (pLower.endsWith('/' + withMd) || pLower.endsWith('/' + cleanLower)) return f.path;
    }
    // 3. Basename match (shortest path wins)
    const matches = vState.mdFiles.filter((f) => {
      const nLower = f.name.toLowerCase();
      return nLower === withMd || stripMdExt(nLower) === cleanLower;
    });
    if (matches.length > 0) {
      matches.sort((a, b) => a.path.length - b.path.length);
      return matches[0].path;
    }
    return null;
  }

  function parseWikilinkMeta(inner) {
    const raw = String(inner || '').trim();
    let targetPart = raw;
    let alias = '';
    const pipeIdx = raw.indexOf('|');
    if (pipeIdx !== -1) {
      targetPart = raw.slice(0, pipeIdx).trim();
      alias = raw.slice(pipeIdx + 1).trim();
    }
    let target = targetPart;
    let heading = '';
    const hashIdx = targetPart.indexOf('#');
    if (hashIdx !== -1) {
      target = targetPart.slice(0, hashIdx).trim();
      heading = targetPart.slice(hashIdx + 1).trim();
    }

    const displayLabel = alias || (heading && !target ? heading : (heading ? `${target} > ${heading}` : target));

    if (!target && heading) {
      return { target: '', heading, relPath: vState.activePath, exists: true, displayLabel };
    }

    let relPath = '';
    let exists = false;
    const serverLinks = vState.currentNote?.wikilinks || [];
    const found = serverLinks.find((w) => (w.target || '').toLowerCase() === target.toLowerCase());
    if (found) {
      relPath = found.rel_path || '';
      exists = Boolean(found.exists);
    } else {
      const resolved = resolveWikilinkInTree(target);
      if (resolved) {
        relPath = resolved;
        exists = true;
      }
    }
    return { target, heading, relPath, exists, displayLabel };
  }

  function navigateWikilink(target, heading, relPath, exists) {
    if (!target && heading) {
      scrollToHeading(heading);
      return;
    }
    if (exists && relPath) {
      openNote(relPath, heading);
      return;
    }
    const fallbackRel = resolveWikilinkInTree(target);
    if (fallbackRel) {
      openNote(fallbackRel, heading);
      return;
    }
    if (target) {
      const defaultName = target.toLowerCase().endsWith('.md') ? target : `${target}.md`;
      openCreateDialog('file', defaultName);
    }
  }

  // =========================================================================
  // Callout Icons (Zero Emojis — Crisp Inline SVGs)
  // =========================================================================

  function calloutCategory(rawType) {
    const t = String(rawType || 'note').toLowerCase();
    if (['tip', 'hint', 'important'].includes(t)) return 'tip';
    if (['warning', 'caution', 'attention'].includes(t)) return 'warning';
    if (['danger', 'error', 'bug', 'failure', 'fail', 'missing'].includes(t)) return 'danger';
    if (['success', 'check', 'done'].includes(t)) return 'success';
    if (['question', 'help', 'faq'].includes(t)) return 'question';
    if (['example'].includes(t)) return 'example';
    if (['quote', 'cite'].includes(t)) return 'quote';
    if (['abstract', 'summary', 'tldr'].includes(t)) return 'abstract';
    return 'note';
  }

  function calloutIconSvg(cat) {
    switch (cat) {
      case 'tip':
        return '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.7.5 1 1.2 1 2.1h5c0-.9.3-1.6 1-2.1A6 6 0 0 0 12 3Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      case 'warning':
        return '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15"><path d="M12 4 3.5 19h17L12 4Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 10v4M12 16.8v.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
      case 'danger':
        return '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m9.2 9.2 5.6 5.6M14.8 9.2l-5.6 5.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
      case 'success':
        return '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m8.5 12.2 2.3 2.3 4.7-4.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      case 'question':
        return '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M9.6 9.5a2.5 2.5 0 0 1 4.8.8c0 1.6-2.4 2-2.4 3.3M12 16.8v.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
      case 'example':
        return '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15"><path d="M8 6h12M8 12h12M8 18h12M4 6h.5M4 12h.5M4 18h.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
      case 'quote':
        return '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15"><path d="M9 11H5.5a2 2 0 0 1-2-2V7.5a2 2 0 0 1 2-2H8a2 2 0 0 1 2 2V12c0 3-1.5 5-4 6M19 11h-3.5a2 2 0 0 1-2-2V7.5a2 2 0 0 1 2-2H18a2 2 0 0 1 2 2V12c0 3-1.5 5-4 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      default:
        return '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 11v5M12 8.2v.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
    }
  }

  // =========================================================================
  // Safe KaTeX, Table, Inline & Heading Helpers
  // =========================================================================

  function renderKatexSafe(expr, displayMode) {
    const trimmed = String(expr || '').trim();
    if (!trimmed) return '';
    if (window.katex && typeof window.katex.renderToString === 'function') {
      try {
        return window.katex.renderToString(trimmed, {
          displayMode: Boolean(displayMode),
          throwOnError: false,
          trust: false,
          strict: false,
        });
      } catch (_) {}
    }
    if (displayMode) {
      return `<pre class="vault-math-fallback"><code>${escapeHtml(trimmed)}</code></pre>`;
    }
    return `<code class="vault-math-fallback-inline">${escapeHtml(trimmed)}</code>`;
  }

  function buildWikilinkHtml(inner) {
    const meta = parseWikilinkMeta(inner);
    if (!meta.displayLabel) return '';
    const cls = meta.exists ? 'vault-wikilink' : 'vault-wikilink is-missing';
    return `<button type="button" class="${cls}" data-wl-target="${escapeAttr(meta.target)}" data-wl-heading="${escapeAttr(meta.heading)}" data-wl-rel="${escapeAttr(meta.relPath)}" data-wl-exists="${meta.exists ? '1' : '0'}">${escapeHtml(meta.displayLabel)}</button>`;
  }

  function renderInline(text) {
    if (!text) return '';
    const tokens = [];
    const stash = (html) => {
      const idx = tokens.length;
      tokens.push(html);
      return `\u0000VT${idx}\u0000`;
    };

    let s = String(text);

    // 1. Inline code
    s = s.replace(/``([^`]+)``/g, (_, code) => stash(`<code>${escapeHtml(code.trim())}</code>`));
    s = s.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${escapeHtml(code)}</code>`));

    // 2. Inline LaTeX $...$
    s = s.replace(/\$\$([^\n$]+?)\$\$/g, (_, expr) => stash(`<span class="vault-math-inline">${renderKatexSafe(expr, false)}</span>`));
    s = s.replace(/(^|[^\\$])\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g, (m, pre, expr) => {
      if (!expr.trim()) return m;
      return `${pre}${stash(`<span class="vault-math-inline">${renderKatexSafe(expr, false)}</span>`)}`;
    });

    // 3. Obsidian Wikilinks [[...]]
    s = s.replace(/\[\[([^\]]+)\]\]/g, (_, inner) => stash(buildWikilinkHtml(inner)));

    // 4. Standard Markdown Links [label](url) — strict http:/https: only
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, label, url) => {
      const cleanUrl = url.trim();
      if (!/^https?:\/\//i.test(cleanUrl)) {
        return stash(escapeHtml(label));
      }
      return stash(`<a href="${escapeAttr(cleanUrl)}" target="_blank" rel="noopener noreferrer" class="vault-ext-link">${escapeHtml(label)}</a>`);
    });

    // 5. Escape raw HTML
    s = escapeHtml(s);

    // 6. Inline emphasis & formatting
    s = s.replace(/\*\*\*([^*\n]+?)\*\*\*/g, '<strong><em>$1</em></strong>');
    s = s.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[\s(])__([^_\n]+?)__(?=[\s).,!?:;]|$)/g, '$1<strong>$2</strong>');
    s = s.replace(/\*([^*\n]+?)\*/g, '<em>$1</em>');
    s = s.replace(/(^|[\s(])_([^_\n]+?)_(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~\n]+?)~~/g, '<del>$1</del>');
    s = s.replace(/==([^=\n]+?)==/g, '<mark class="vault-highlight">$1</mark>');
    s = s.replace(/(^|[\s(])#([A-Za-z][A-Za-z0-9_/-]*)/g, '$1<span class="vault-tag">#$2</span>');

    for (let pass = 0; pass < 6 && s.includes('\u0000VT'); pass += 1) {
      s = s.replace(/\u0000VT(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] ?? '');
    }
    return s;
  }

  function splitTableRow(line) {
    let t = line.trim();
    if (t.startsWith('|')) t = t.slice(1);
    if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
    const cells = [];
    let cur = '';
    let inCode = false;
    let inMath = false;
    let wikiDepth = 0;
    for (let i = 0; i < t.length; i += 1) {
      const ch = t[i];
      if (ch === '\\' && i + 1 < t.length && t[i + 1] === '|') {
        cur += inMath ? '\\|' : '|';
        i += 1;
        continue;
      }
      if (!inMath && ch === '`') {
        inCode = !inCode;
        cur += ch;
        continue;
      }
      if (!inCode && ch === '$' && (i === 0 || t[i - 1] !== '\\')) {
        if (t[i + 1] === '$') {
          inMath = !inMath;
          cur += '$$';
          i += 1;
          continue;
        }
        inMath = !inMath;
        cur += ch;
        continue;
      }
      if (!inCode && !inMath) {
        if (ch === '[' && t[i + 1] === '[') {
          wikiDepth += 1;
          cur += '[[';
          i += 1;
          continue;
        }
        if (ch === ']' && t[i + 1] === ']' && wikiDepth > 0) {
          wikiDepth -= 1;
          cur += ']]';
          i += 1;
          continue;
        }
      }
      if (ch === '|' && !inCode && !inMath && wikiDepth === 0) {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  }

  function isTableSeparatorLine(line) {
    const t = String(line || '').trim();
    if (!t.includes('|') || !t.includes('-')) return false;
    const cells = splitTableRow(t);
    if (cells.length === 0) return false;
    return cells.every((c) => /^:?-{1,}:?$/.test(c.trim()));
  }

  function parseAlignments(sepLine) {
    return splitTableRow(sepLine).map((c) => {
      const s = c.trim();
      const left = s.startsWith(':');
      const right = s.endsWith(':');
      if (left && right) return 'center';
      if (right) return 'right';
      return 'left';
    });
  }

  function extractHeadingsFromText(text) {
    const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
    const slugCounts = new Map();
    const headings = [];
    let i = 0;

    // Skip YAML frontmatter
    if (lines.length >= 3 && lines[0].trim() === '---') {
      for (let j = 1; j < lines.length; j += 1) {
        if (lines[j].trim() === '---' || lines[j].trim() === '...') {
          i = j + 1;
          break;
        }
      }
    }

    let inFence = false;
    let fenceChar = '';
    let fenceLen = 0;

    for (; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (inFence) {
        if (trimmed.startsWith(fenceChar.repeat(fenceLen)) && trimmed.replaceAll(fenceChar, '').trim() === '') {
          inFence = false;
        }
        continue;
      }
      const fm = /^(`{3,}|~{3,})/.exec(trimmed);
      if (fm) {
        inFence = true;
        fenceChar = fm[1][0];
        fenceLen = fm[1].length;
        continue;
      }
      const hm = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(trimmed);
      if (hm) {
        const level = hm[1].length;
        const rawText = hm[2];
        const baseSlug = slugifyHeading(rawText);
        const count = (slugCounts.get(baseSlug) || 0) + 1;
        slugCounts.set(baseSlug, count);
        const finalSlug = count === 1 ? baseSlug : `${baseSlug}-${count}`;
        headings.push({ level, text: rawText, slug: finalSlug, lineNum: i + 1 });
      }
    }
    return headings;
  }

  // =========================================================================
  // CodeMirror 6 True Obsidian Live Preview Extension
  // =========================================================================

  function selectionTouchesRange(selection, from, to) {
    for (const r of selection.ranges) {
      if (r.from <= to && r.to >= from) return true;
    }
    return false;
  }

  function selectionTouchesLine(selection, line) {
    return selectionTouchesRange(selection, line.from, line.to);
  }

  function initCmRuntime() {
    if (cmRuntime) return cmRuntime;
    const CM = window.CanopyCM6;
    if (!CM) return null;

    const {
      EditorState,
      Compartment,
      StateField,
      StateEffect,
      EditorView,
      Decoration,
      WidgetType,
      keymap,
      drawSelection,
      dropCursor,
      highlightActiveLine,
      placeholder,
      defaultKeymap,
      history,
      historyKeymap,
      indentWithTab,
      syntaxHighlighting,
      defaultHighlightStyle,
      bracketMatching,
      searchKeymap,
      highlightSelectionMatches,
    } = CM;

    // -----------------------------------------------------------------------
    // Widgets
    // -----------------------------------------------------------------------

    class KatexWidget extends WidgetType {
      constructor(expr, displayMode, editPos) {
        super();
        this.expr = expr;
        this.displayMode = displayMode;
        this.editPos = editPos;
      }
      eq(other) {
        return other.expr === this.expr && other.displayMode === this.displayMode && other.editPos === this.editPos;
      }
      toDOM(view) {
        const el = document.createElement(this.displayMode ? 'div' : 'span');
        el.className = this.displayMode ? 'cm-obs-math-block vault-math-block' : 'cm-obs-math-inline vault-math-inline';
        el.innerHTML = renderKatexSafe(this.expr, this.displayMode);
        el.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const pos = Math.max(0, Math.min(this.editPos, view.state.doc.length));
          view.dispatch({ selection: { anchor: pos } });
          view.focus();
        });
        return el;
      }
      ignoreEvent() {
        return true;
      }
    }

    class TableWidget extends WidgetType {
      constructor(tableLines, tableFrom) {
        super();
        this.tableLines = tableLines;
        this.key = tableLines.join('\n');
        this.tableFrom = tableFrom;
      }
      eq(other) {
        return other.key === this.key && other.tableFrom === this.tableFrom;
      }
      toDOM(view) {
        const wrap = document.createElement('div');
        wrap.className = 'vault-table-wrap cm-obs-table-widget';
        wrap.setAttribute('tabindex', '0');
        wrap.setAttribute('role', 'region');
        wrap.setAttribute('aria-label', 'Table');

        const headers = splitTableRow(this.tableLines[0] || '');
        const aligns = parseAlignments(this.tableLines[1] || '');
        const bodyRows = this.tableLines.slice(2).map((l) => splitTableRow(l));

        const thHtml = headers
          .map((h, idx) => `<th scope="col" style="text-align:${aligns[idx] || 'left'}">${renderInline(h)}</th>`)
          .join('');
        const trHtml = bodyRows
          .map((row) => {
            const tds = headers
              .map((_, idx) => `<td style="text-align:${aligns[idx] || 'left'}">${renderInline(row[idx] ?? '')}</td>`)
              .join('');
            return `<tr>${tds}</tr>`;
          })
          .join('');

        wrap.innerHTML = `<table class="vault-table"><thead><tr>${thHtml}</tr></thead><tbody>${trHtml}</tbody></table>`;

        wrap.addEventListener('click', (e) => {
          const wlBtn = e.target.closest('.vault-wikilink');
          if (wlBtn) {
            e.preventDefault();
            e.stopPropagation();
            navigateWikilink(
              wlBtn.dataset.wlTarget || '',
              wlBtn.dataset.wlHeading || '',
              wlBtn.dataset.wlRel || '',
              wlBtn.dataset.wlExists === '1',
            );
            return;
          }
          if (e.target.closest('a')) return;
          if (window.getSelection && window.getSelection().toString().length > 0) return;
          e.preventDefault();
          const pos = Math.max(0, Math.min(this.tableFrom, view.state.doc.length));
          view.dispatch({ selection: { anchor: pos } });
          view.focus();
        });
        return wrap;
      }
      ignoreEvent() {
        return true;
      }
    }

    class EmbedWidget extends WidgetType {
      constructor(inner, editPos) {
        super();
        this.inner = inner;
        this.editPos = editPos;
      }
      eq(other) {
        return other.inner === this.inner;
      }
      toDOM(view) {
        const raw = String(this.inner || '').trim();
        let target = raw;
        let sizeOrAlt = '';
        const pipeIdx = raw.indexOf('|');
        if (pipeIdx !== -1) {
          target = raw.slice(0, pipeIdx).trim();
          sizeOrAlt = raw.slice(pipeIdx + 1).trim();
        }
        const cleanTarget = target.split('#')[0].trim();
        const ext = extOf(cleanTarget);
        const assetUrl = `/api/vault/asset?name=${encodeURIComponent(cleanTarget)}`;

        const jumpToEdit = (e) => {
          e.preventDefault();
          e.stopPropagation();
          let pos = this.editPos;
          try {
            const domPos = view.posAtDOM(e.currentTarget);
            if (typeof domPos === 'number' && domPos >= 0) pos = domPos;
          } catch (_) {}
          pos = Math.max(0, Math.min(pos, view.state.doc.length));
          view.dispatch({ selection: { anchor: pos } });
          view.focus();
        };

        if (IMAGE_EXTS.has(ext)) {
          const fig = document.createElement('div');
          fig.className = 'cm-obs-embed-figure vault-embed-figure';
          const img = document.createElement('img');
          const dimMatch = /^(\d+)(?:x(\d+))?$/i.exec(sizeOrAlt);
          let displayWidthPx = 0;
          if (dimMatch) {
            const w = Math.max(24, Math.min(2400, Number(dimMatch[1])));
            const h = dimMatch[2] ? Math.max(24, Math.min(2400, Number(dimMatch[2]))) : 0;
            displayWidthPx = w;
            img.style.maxWidth = `${w}px`;
            img.style.width = '100%';
            if (h) {
              img.style.height = `${h}px`;
              img.style.objectFit = 'contain';
            }
            img.alt = cleanTarget;
          } else {
            img.alt = sizeOrAlt || cleanTarget;
          }
          const thumbUrl = buildVaultAssetThumbUrl(cleanTarget, displayWidthPx);
          if (thumbUrl !== assetUrl) {
            img.addEventListener('error', () => {
              if (img.dataset.thumbFallback) return;
              img.dataset.thumbFallback = '1';
              img.src = assetUrl;
            }, { once: true });
          }
          img.src = thumbUrl;
          img.loading = 'eager';
          img.decoding = 'async';
          img.className = 'vault-embed-img';
          img.addEventListener('mousedown', jumpToEdit);
          fig.appendChild(img);
          return fig;
        }

        if (PDF_EXTS.has(ext)) {
          const label = baseNameOf(cleanTarget);
          const box = document.createElement('div');
          box.className = 'vault-embed-pdf cm-obs-embed-pdf';
          box.innerHTML =
            `<div class="vault-embed-pdf-bar">` +
              `<span class="vault-embed-pdf-name">${escapeHtml(label)}</span>` +
              `<div class="cm-obs-embed-pdf-actions">` +
                `<button type="button" class="quiet-btn vault-btn-xs cm-obs-embed-edit-btn">Edit link</button>` +
                `<a href="${escapeAttr(assetUrl)}" target="_blank" rel="noopener noreferrer" class="quiet-btn vault-btn-xs">Open PDF</a>` +
              `</div>` +
            `</div>` +
            `<iframe src="${escapeAttr(assetUrl)}" title="${escapeAttr(label)}" class="vault-embed-pdf-frame" loading="lazy"></iframe>`;
          box.querySelector('.cm-obs-embed-edit-btn')?.addEventListener('mousedown', jumpToEdit);
          return box;
        }

        // Embedded note fallback -> clickable wikilink
        const meta = parseWikilinkMeta(raw);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = meta.exists ? 'vault-wikilink' : 'vault-wikilink is-missing';
        btn.textContent = meta.displayLabel || raw;
        btn.addEventListener('mousedown', (e) => e.preventDefault());
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          navigateWikilink(meta.target, meta.heading, meta.relPath, meta.exists);
        });
        return btn;
      }
      ignoreEvent() {
        return true;
      }
    }

    class WikilinkWidget extends WidgetType {
      constructor(inner, existsKey) {
        super();
        this.inner = inner;
        this.existsKey = existsKey;
      }
      eq(other) {
        return other.inner === this.inner && other.existsKey === this.existsKey;
      }
      toDOM() {
        const meta = parseWikilinkMeta(this.inner);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = meta.exists ? 'vault-wikilink cm-obs-wikilink' : 'vault-wikilink cm-obs-wikilink is-missing';
        btn.textContent = meta.displayLabel;
        btn.addEventListener('mousedown', (e) => {
          e.preventDefault();
        });
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          navigateWikilink(meta.target, meta.heading, meta.relPath, meta.exists);
        });
        return btn;
      }
      ignoreEvent() {
        return true;
      }
    }

    class CheckboxWidget extends WidgetType {
      constructor(checked, bracketFrom, bracketTo) {
        super();
        this.checked = checked;
        this.bracketFrom = bracketFrom;
        this.bracketTo = bracketTo;
      }
      eq(other) {
        return other.checked === this.checked && other.bracketFrom === this.bracketFrom;
      }
      toDOM(view) {
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.className = 'cm-obs-checkbox';
        input.checked = this.checked;
        input.setAttribute('aria-label', this.checked ? 'Mark task incomplete' : 'Mark task complete');
        input.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        input.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const next = this.checked ? '[ ]' : '[x]';
          if (this.bracketFrom >= 0 && this.bracketTo <= view.state.doc.length) {
            view.dispatch({
              changes: { from: this.bracketFrom, to: this.bracketTo, insert: next },
            });
          }
        });
        return input;
      }
      ignoreEvent() {
        return true;
      }
    }

    class BulletWidget extends WidgetType {
      eq() {
        return true;
      }
      toDOM() {
        const span = document.createElement('span');
        span.className = 'cm-obs-bullet';
        span.setAttribute('aria-hidden', 'true');
        span.textContent = '\u2022';
        return span;
      }
    }

    class HrWidget extends WidgetType {
      constructor(lineFrom) {
        super();
        this.lineFrom = lineFrom;
      }
      eq(other) {
        return other.lineFrom === this.lineFrom;
      }
      toDOM(view) {
        const wrap = document.createElement('div');
        wrap.className = 'cm-obs-hr-wrap';
        const hr = document.createElement('hr');
        hr.className = 'cm-obs-hr';
        wrap.appendChild(hr);
        wrap.addEventListener('mousedown', (e) => {
          e.preventDefault();
          const pos = Math.max(0, Math.min(this.lineFrom, view.state.doc.length));
          view.dispatch({ selection: { anchor: pos } });
          view.focus();
        });
        return wrap;
      }
      ignoreEvent() {
        return true;
      }
    }

    class CalloutHeaderWidget extends WidgetType {
      constructor(cat, titleText, lineFrom) {
        super();
        this.cat = cat;
        this.titleText = titleText;
        this.lineFrom = lineFrom;
      }
      eq(other) {
        return other.cat === this.cat && other.titleText === this.titleText && other.lineFrom === this.lineFrom;
      }
      toDOM(view) {
        const span = document.createElement('span');
        span.className = `cm-obs-callout-title cm-obs-callout-title-${this.cat}`;
        span.innerHTML = `${calloutIconSvg(this.cat)}<span>${renderInline(this.titleText)}</span>`;
        span.addEventListener('mousedown', (e) => {
          e.preventDefault();
          const pos = Math.max(0, Math.min(this.lineFrom, view.state.doc.length));
          view.dispatch({ selection: { anchor: pos } });
          view.focus();
        });
        return span;
      }
      ignoreEvent() {
        return true;
      }
    }

    // -----------------------------------------------------------------------
    // Reusable static decorations
    // -----------------------------------------------------------------------

    const decoHidden = Decoration.replace({});
    const decoBullet = Decoration.replace({ widget: new BulletWidget() });
    const markSyntax = Decoration.mark({ class: 'cm-obs-syntax-marker' });
    const markStrong = Decoration.mark({ class: 'cm-obs-strong' });
    const markEm = Decoration.mark({ class: 'cm-obs-em' });
    const markStrongEm = Decoration.mark({ class: 'cm-obs-strong cm-obs-em' });
    const markStrike = Decoration.mark({ class: 'cm-obs-strike' });
    const markHighlight = Decoration.mark({ class: 'cm-obs-mark' });
    const markCode = Decoration.mark({ class: 'cm-obs-code' });
    const markTaskDone = Decoration.mark({ class: 'cm-obs-task-done' });
    const markTag = Decoration.mark({ class: 'cm-obs-tag' });
    const markMathInlineSrc = Decoration.mark({ class: 'cm-obs-math-inline-source' });
    const markWikilinkSrc = Decoration.mark({ class: 'cm-obs-wikilink-source' });

    // -----------------------------------------------------------------------
    // Inline Parser for a single line segment
    // -----------------------------------------------------------------------

    function decorateInlineSegment(lineText, lineFrom, segStartRel, sel, addMark, addReplace) {
      if (segStartRel >= lineText.length) return;
      const slice = lineText.slice(segStartRel);
      const base = lineFrom + segStartRel;
      const claimed = []; // [relStart, relEnd) relative to slice

      const isClaimed = (s, e) => {
        for (const [cs, ce] of claimed) {
          if (s < ce && e > cs) return true;
        }
        return false;
      };

      const claim = (s, e) => {
        claimed.push([s, e]);
      };

      // 1. Inline code: ``...`` then `...`
      const codeRe = /(``[^`\n]+``|`[^`\n]+`)/g;
      let m;
      while ((m = codeRe.exec(slice)) !== null) {
        const s = m.index;
        const e = s + m[0].length;
        if (isClaimed(s, e)) continue;
        const d = m[0].startsWith('``') ? 2 : 1;
        if (e - s <= d * 2) continue;
        const absS = base + s;
        const absE = base + e;
        addMark(absS + d, absE - d, markCode);
        if (!selectionTouchesRange(sel, absS, absE)) {
          addReplace(absS, absS + d, decoHidden);
          addReplace(absE - d, absE, decoHidden);
        } else {
          addMark(absS, absS + d, markSyntax);
          addMark(absE - d, absE, markSyntax);
        }
        claim(s, e);
      }

      // 1b. Mid-line display LaTeX: $$...$$
      const inlineDisplayMathRe = /\$\$((?:\\.|[^$\n])+?)\$\$/g;
      while ((m = inlineDisplayMathRe.exec(slice)) !== null) {
        const s = m.index;
        const expr = m[1];
        const e = s + m[0].length;
        if (!expr.trim() || isClaimed(s, e)) continue;
        const absS = base + s;
        const absE = base + e;
        if (!selectionTouchesRange(sel, absS, absE)) {
          addReplace(absS, absE, Decoration.replace({ widget: new KatexWidget(expr, true, absS + 2) }));
        } else {
          addMark(absS, absE, markMathInlineSrc);
        }
        claim(s, e);
      }

      // 2. Inline LaTeX: $...$ (currency-safe)
      const inlineMathRe = /(^|[^\\$])\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g;
      while ((m = inlineMathRe.exec(slice)) !== null) {
        const preLen = m[1].length;
        const s = m.index + preLen;
        const expr = m[2];
        const e = s + expr.length + 2;
        if (!expr.trim() || isClaimed(s, e)) continue;
        const absS = base + s;
        const absE = base + e;
        if (!selectionTouchesRange(sel, absS, absE)) {
          addReplace(absS, absE, Decoration.replace({ widget: new KatexWidget(expr, false, absS + 1) }));
        } else {
          addMark(absS, absE, markMathInlineSrc);
        }
        claim(s, e);
      }

      // 3. Embeds: ![[...]]
      const embedRe = /!\[\[([^\]]+)\]\]/g;
      while ((m = embedRe.exec(slice)) !== null) {
        const s = m.index;
        const e = s + m[0].length;
        if (isClaimed(s, e)) continue;
        const absS = base + s;
        const absE = base + e;
        const inner = m[1];
        if (!selectionTouchesRange(sel, absS, absE)) {
          const isSoleLine = lineText.trim() === m[0].trim();
          addReplace(
            absS,
            absE,
            Decoration.replace({
              widget: new EmbedWidget(inner, absS + 3),
              block: isSoleLine,
            }),
          );
        } else {
          addMark(absS, absE, markWikilinkSrc);
        }
        claim(s, e);
      }

      // 4. Wikilinks: [[Target#Heading|Alias]]
      const wikiRe = /\[\[([^\]]+)\]\]/g;
      while ((m = wikiRe.exec(slice)) !== null) {
        const s = m.index;
        const e = s + m[0].length;
        if (isClaimed(s, e)) continue;
        const absS = base + s;
        const absE = base + e;
        const inner = m[1];
        if (!selectionTouchesRange(sel, absS, absE)) {
          const meta = parseWikilinkMeta(inner);
          const existsKey = `${meta.exists ? '1' : '0'}:${meta.relPath}`;
          addReplace(absS, absE, Decoration.replace({ widget: new WikilinkWidget(inner, existsKey) }));
        } else {
          addMark(absS, absE, markWikilinkSrc);
        }
        claim(s, e);
      }

      // 5. External links: [label](https://...)
      const extLinkRe = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/g;
      while ((m = extLinkRe.exec(slice)) !== null) {
        const s = m.index;
        const e = s + m[0].length;
        if (isClaimed(s, e)) continue;
        const label = m[1];
        const url = m[2];
        const absS = base + s;
        const absE = base + e;
        const labelStart = absS + 1;
        const labelEnd = labelStart + label.length;
        const linkMark = Decoration.mark({
          class: 'cm-obs-ext-link',
          attributes: { 'data-ext-url': url, title: url },
        });
        addMark(labelStart, labelEnd, linkMark);
        if (!selectionTouchesRange(sel, absS, absE)) {
          addReplace(absS, labelStart, decoHidden);
          addReplace(labelEnd, absE, decoHidden);
        } else {
          addMark(absS, labelStart, markSyntax);
          addMark(labelEnd, absE, markSyntax);
        }
        claim(s, e);
      }

      // 6. Inline formatting spans (bold+italic, bold, italic, strike, highlight)
      // Only check/claim the delimiter boundaries so spans wrapping inline math/links still format cleanly.
      const applyDelimSpan = (regex, delimLen, markDeco, claimDelims = false) => {
        let match;
        while ((match = regex.exec(slice)) !== null) {
          const preLen = match[1] ? match[1].length : 0;
          const full = match[2];
          const s = match.index + preLen;
          const e = s + full.length;
          if (e - s <= delimLen * 2) continue;
          if (isClaimed(s, s + delimLen) || isClaimed(e - delimLen, e)) continue;
          const absS = base + s;
          const absE = base + e;
          addMark(absS + delimLen, absE - delimLen, markDeco);
          if (!selectionTouchesRange(sel, absS, absE)) {
            addReplace(absS, absS + delimLen, decoHidden);
            addReplace(absE - delimLen, absE, decoHidden);
          } else {
            addMark(absS, absS + delimLen, markSyntax);
            addMark(absE - delimLen, absE, markSyntax);
          }
          if (claimDelims) {
            claim(s, s + delimLen);
            claim(e - delimLen, e);
          }
        }
      };

      // ***bold italic***
      applyDelimSpan(/(^|[^*])(\*\*\*[^*\n]+?\*\*\*)(?!\*)/g, 3, markStrongEm, true);
      // **bold**
      applyDelimSpan(/(^|[^*])(\*\*[^*\n]+?\*\*)(?!\*)/g, 2, markStrong, true);
      // *italic*
      applyDelimSpan(/(^|[^*])(\*(?!\s)[^*\n]+?(?<!\s)\*)(?!\*)/g, 1, markEm, true);
      // ~~strike~~
      applyDelimSpan(/(^|[^~])(~~[^~\n]+?~~)(?!~)/g, 2, markStrike, true);
      // ==highlight==
      applyDelimSpan(/(^|[^=])(==[^=\n]+?==)(?!=)/g, 2, markHighlight, true);

      // 7. Inline #tags
      const tagRe = /(^|[\s(])(#[A-Za-z][A-Za-z0-9_/-]*)/g;
      while ((m = tagRe.exec(slice)) !== null) {
        const s = m.index + m[1].length;
        const e = s + m[2].length;
        if (isClaimed(s, e)) continue;
        addMark(base + s, base + e, markTag);
      }
    }

    // -----------------------------------------------------------------------
    // Full-Document Live Preview Decoration Builder (StateField)
    // -----------------------------------------------------------------------

    function buildLiveDecorations(state) {
      try {
        const doc = state.doc;
        const sel = state.selection;
        const lineDecos = [];
        const markDecos = [];
        const replaceItems = [];

        const addLine = (pos, cls) => {
          lineDecos.push(Decoration.line({ class: cls }).range(pos));
        };
        const addMark = (from, to, deco) => {
          if (from < to && from >= 0 && to <= doc.length) {
            markDecos.push(deco.range(from, to));
          }
        };
        const addReplace = (from, to, deco) => {
          if (from < to && from >= 0 && to <= doc.length) {
            replaceItems.push({ from, to, deco });
          }
        };

        let lineNum = 1;
        const totalLines = doc.lines;

        // 1. YAML Frontmatter at line 1
        if (totalLines >= 3 && doc.line(1).text.trim() === '---') {
          let fmEnd = -1;
          for (let j = 2; j <= totalLines; j += 1) {
            const t = doc.line(j).text.trim();
            if (t === '---' || t === '...') {
              fmEnd = j;
              break;
            }
          }
          if (fmEnd > 0) {
            for (let j = 1; j <= fmEnd; j += 1) {
              const l = doc.line(j);
              const cls = j === 1
                ? 'cm-obs-fm-line cm-obs-fm-start'
                : (j === fmEnd ? 'cm-obs-fm-line cm-obs-fm-end' : 'cm-obs-fm-line');
              addLine(l.from, cls);
            }
            lineNum = fmEnd + 1;
          }
        }

        while (lineNum <= totalLines) {
          const line = doc.line(lineNum);
          const text = line.text;
          const trimmed = text.trim();

          // Blank line
          if (!trimmed) {
            lineNum += 1;
            continue;
          }

          // 2. Fenced Code Block (``` or ~~~)
          const fenceMatch = /^(`{3,}|~{3,})\s*([^\s`]*)/.exec(trimmed);
          if (fenceMatch) {
            const fenceChar = fenceMatch[1][0];
            const fenceLen = fenceMatch[1].length;
            let endNum = lineNum;
            for (let j = lineNum + 1; j <= totalLines; j += 1) {
              endNum = j;
              const ct = doc.line(j).text.trim();
              if (ct.startsWith(fenceChar.repeat(fenceLen)) && ct.replaceAll(fenceChar, '').trim() === '') {
                break;
              }
            }
            for (let j = lineNum; j <= endNum; j += 1) {
              const l = doc.line(j);
              let cls = 'cm-obs-code-line';
              if (j === lineNum) cls += ' cm-obs-code-fence cm-obs-code-start';
              else if (j === endNum && doc.line(j).text.trim().startsWith(fenceChar.repeat(fenceLen))) {
                cls += ' cm-obs-code-fence cm-obs-code-end';
              }
              addLine(l.from, cls);
            }
            lineNum = endNum + 1;
            continue;
          }

          // 3. Display LaTeX Math ($$...$$ single-line or multi-line)
          if (trimmed.startsWith('$$')) {
            // Single-line $$ expr $$
            if (trimmed.length >= 4 && trimmed.endsWith('$$')) {
              const expr = trimmed.slice(2, -2);
              if (!selectionTouchesRange(sel, line.from, line.to)) {
                addReplace(
                  line.from,
                  line.to,
                  Decoration.replace({ widget: new KatexWidget(expr, true, line.from + 2), block: true }),
                );
              } else {
                addLine(line.from, 'cm-obs-math-source');
              }
              lineNum += 1;
              continue;
            }
            // Multi-line $$ ... $$
            let endNum = -1;
            const mathParts = [];
            const firstRest = trimmed.slice(2).trim();
            if (firstRest) mathParts.push(firstRest);
            for (let j = lineNum + 1; j <= totalLines; j += 1) {
              const lt = doc.line(j).text;
              const ltrim = lt.trim();
              if (ltrim === '$$') {
                endNum = j;
                break;
              }
              if (ltrim.endsWith('$$')) {
                mathParts.push(ltrim.slice(0, -2));
                endNum = j;
                break;
              }
              mathParts.push(lt);
            }
            if (endNum > lineNum) {
              const blockFrom = line.from;
              const blockTo = doc.line(endNum).to;
              if (!selectionTouchesRange(sel, blockFrom, blockTo)) {
                addReplace(
                  blockFrom,
                  blockTo,
                  Decoration.replace({
                    widget: new KatexWidget(mathParts.join('\n'), true, blockFrom + 2),
                    block: true,
                  }),
                );
              } else {
                for (let j = lineNum; j <= endNum; j += 1) {
                  addLine(doc.line(j).from, 'cm-obs-math-source');
                }
              }
              lineNum = endNum + 1;
              continue;
            }
          }

          // 4. GFM Table
          if (trimmed.includes('|') && lineNum < totalLines && isTableSeparatorLine(doc.line(lineNum + 1).text)) {
            const tableLines = [text, doc.line(lineNum + 1).text];
            let endNum = lineNum + 1;
            for (let j = lineNum + 2; j <= totalLines; j += 1) {
              const lt = doc.line(j).text;
              if (!lt.trim() || !lt.includes('|')) break;
              tableLines.push(lt);
              endNum = j;
            }
            const tableFrom = line.from;
            const tableTo = doc.line(endNum).to;
            if (!selectionTouchesRange(sel, tableFrom, tableTo)) {
              addReplace(
                tableFrom,
                tableTo,
                Decoration.replace({
                  widget: new TableWidget(tableLines, tableFrom),
                  block: true,
                }),
              );
            } else {
              for (let j = lineNum; j <= endNum; j += 1) {
                addLine(doc.line(j).from, 'cm-obs-table-source');
              }
            }
            lineNum = endNum + 1;
            continue;
          }

          // 5. Blockquotes & Obsidian Callouts (> [!type] Title)
          if (trimmed.startsWith('>')) {
            let endNum = lineNum;
            while (endNum + 1 <= totalLines && doc.line(endNum + 1).text.trim().startsWith('>')) {
              endNum += 1;
            }
            const firstStripped = text.replace(/^\s*>\s?/, '');
            const calloutMatch = /^\[!([a-zA-Z0-9_-]+)\]([+-])?(?:\s+(.*))?$/.exec(firstStripped.trim());
            if (calloutMatch) {
              const rawType = calloutMatch[1];
              const customTitle = (calloutMatch[3] || '').trim();
              const titleText = customTitle || (rawType.charAt(0).toUpperCase() + rawType.slice(1).toLowerCase());
              const cat = calloutCategory(rawType);

              for (let j = lineNum; j <= endNum; j += 1) {
                const l = doc.line(j);
                let cls = `cm-obs-callout cm-obs-callout-${cat}`;
                if (j === lineNum) cls += ' cm-obs-callout-start';
                if (j === endNum) cls += ' cm-obs-callout-end';
                addLine(l.from, cls);

                if (j === lineNum) {
                  if (!selectionTouchesLine(sel, l)) {
                    addReplace(
                      l.from,
                      l.to,
                      Decoration.replace({ widget: new CalloutHeaderWidget(cat, titleText, l.from) }),
                    );
                  }
                } else {
                  const gtM = /^\s*>\s?/.exec(l.text);
                  const prefixLen = gtM ? gtM[0].length : 0;
                  if (prefixLen > 0 && !selectionTouchesLine(sel, l)) {
                    addReplace(l.from, l.from + prefixLen, decoHidden);
                  }
                  decorateInlineSegment(l.text, l.from, prefixLen, sel, addMark, addReplace);
                }
              }
            } else {
              for (let j = lineNum; j <= endNum; j += 1) {
                const l = doc.line(j);
                let cls = 'cm-obs-quote';
                if (j === lineNum) cls += ' cm-obs-quote-start';
                if (j === endNum) cls += ' cm-obs-quote-end';
                addLine(l.from, cls);
                const gtM = /^\s*>\s?/.exec(l.text);
                const prefixLen = gtM ? gtM[0].length : 0;
                if (prefixLen > 0 && !selectionTouchesLine(sel, l)) {
                  addReplace(l.from, l.from + prefixLen, decoHidden);
                }
                decorateInlineSegment(l.text, l.from, prefixLen, sel, addMark, addReplace);
              }
            }
            lineNum = endNum + 1;
            continue;
          }

          // 6. Headings (# .. ######)
          const headMatch = /^(#{1,6})(\s+)(.*)$/.exec(text);
          if (headMatch) {
            const level = headMatch[1].length;
            const prefixLen = headMatch[1].length + headMatch[2].length;
            addLine(line.from, `cm-obs-h cm-obs-h${level}`);
            if (!selectionTouchesLine(sel, line)) {
              addReplace(line.from, line.from + prefixLen, decoHidden);
            } else {
              addMark(line.from, line.from + headMatch[1].length, markSyntax);
            }
            decorateInlineSegment(text, line.from, prefixLen, sel, addMark, addReplace);
            lineNum += 1;
            continue;
          }

          // 7. Horizontal Rule (---, ***, ___)
          if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
            if (!selectionTouchesLine(sel, line)) {
              addReplace(
                line.from,
                line.to,
                Decoration.replace({ widget: new HrWidget(line.from), block: true }),
              );
            } else {
              addMark(line.from, line.to, markSyntax);
            }
            lineNum += 1;
            continue;
          }

          // 8. Checkboxes (- [ ] / - [x])
          const taskMatch = /^(\s*)([-*+]\s+)(\[([ xX])\])(\s+)(.*)$/.exec(text);
          if (taskMatch) {
            const indentLen = taskMatch[1].length;
            const bulletLen = taskMatch[2].length;
            const bracketStr = taskMatch[3];
            const isChecked = taskMatch[4].toLowerCase() === 'x';
            const spaceAfterLen = taskMatch[5].length;

            const markerFrom = line.from + indentLen;
            const bracketFrom = markerFrom + bulletLen;
            const bracketTo = bracketFrom + bracketStr.length;
            const contentRel = indentLen + bulletLen + bracketStr.length + spaceAfterLen;

            if (isChecked && line.from + contentRel < line.to) {
              addMark(line.from + contentRel, line.to, markTaskDone);
            }
            if (!selectionTouchesLine(sel, line)) {
              addReplace(
                markerFrom,
                bracketTo,
                Decoration.replace({ widget: new CheckboxWidget(isChecked, bracketFrom, bracketTo) }),
              );
            }
            decorateInlineSegment(text, line.from, contentRel, sel, addMark, addReplace);
            lineNum += 1;
            continue;
          }

          // 9. Plain Bullets (- , * )
          const bulletMatch = /^(\s*)([-*+])(\s+)(.*)$/.exec(text);
          if (bulletMatch) {
            const markerFrom = line.from + bulletMatch[1].length;
            const markerTo = markerFrom + 1;
            const contentRel = bulletMatch[1].length + 1 + bulletMatch[3].length;
            if (!selectionTouchesLine(sel, line)) {
              addReplace(markerFrom, markerTo, decoBullet);
            }
            decorateInlineSegment(text, line.from, contentRel, sel, addMark, addReplace);
            lineNum += 1;
            continue;
          }

          // 10. Plain Paragraph / Ordered list line
          decorateInlineSegment(text, line.from, 0, sel, addMark, addReplace);
          lineNum += 1;
        }

        // Safely sort & deduplicate overlapping replace decorations
        replaceItems.sort((a, b) => a.from - b.from || b.to - a.to);
        const safeReplaceDecos = [];
        let lastReplaceEnd = -1;
        for (const item of replaceItems) {
          if (item.from < lastReplaceEnd) continue;
          if (item.from >= item.to || item.from < 0 || item.to > doc.length) continue;
          safeReplaceDecos.push(item.deco.range(item.from, item.to));
          lastReplaceEnd = item.to;
        }

        return Decoration.set([...lineDecos, ...markDecos, ...safeReplaceDecos], true);
      } catch (err) {
        console.error('Canopy CM6 Live Preview error:', err);
        return Decoration.none;
      }
    }

    // -----------------------------------------------------------------------
    // StateFields & Compartments
    // -----------------------------------------------------------------------

    const refreshLivePreviewEffect = StateEffect.define();
    const headingFlashEffect = StateEffect.define();

    const livePreviewField = StateField.define({
      create(state) {
        return buildLiveDecorations(state);
      },
      update(deco, tr) {
        if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(refreshLivePreviewEffect))) {
          return buildLiveDecorations(tr.state);
        }
        return deco;
      },
      provide: (f) => EditorView.decorations.from(f),
    });

    const headingFlashField = StateField.define({
      create() {
        return Decoration.none;
      },
      update(deco, tr) {
        let next = deco.map(tr.changes);
        for (const e of tr.effects) {
          if (e.is(headingFlashEffect)) {
            if (typeof e.value === 'number' && e.value >= 0 && e.value <= tr.state.doc.length) {
              const line = tr.state.doc.lineAt(e.value);
              next = Decoration.set([Decoration.line({ class: 'cm-obs-heading-flash' }).range(line.from)]);
            } else {
              next = Decoration.none;
            }
          }
        }
        return next;
      },
      provide: (f) => EditorView.decorations.from(f),
    });

    const livePreviewCompartment = new Compartment();

    function getModeExtensions(mode) {
      if (mode === 'source') {
        return [EditorView.editorAttributes.of({ class: 'cm-obs-source' })];
      }
      return [
        livePreviewField,
        EditorView.editorAttributes.of({ class: 'cm-obs-live' }),
      ];
    }

    function wrapCmSelection(view, before, after) {
      const sel = view.state.selection.main;
      const selected = view.state.sliceDoc(sel.from, sel.to);
      const insert = `${before}${selected}${after}`;
      const newFrom = sel.from + before.length;
      const newTo = newFrom + selected.length;
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert },
        selection: { anchor: newFrom, head: newTo },
      });
      return true;
    }

    const customKeymap = keymap.of([
      {
        key: 'Mod-s',
        run: () => {
          saveCurrentNote({ silent: false });
          return true;
        },
      },
      {
        key: 'Mod-b',
        run: (view) => wrapCmSelection(view, '**', '**'),
      },
      {
        key: 'Mod-i',
        run: (view) => wrapCmSelection(view, '*', '*'),
      },
      {
        key: 'ArrowDown',
        run: () => {
          if (!vState.wlMenuOpen) return false;
          vState.wlSelectedIdx = (vState.wlSelectedIdx + 1) % vState.wlItems.length;
          renderWikilinkMenu();
          return true;
        },
      },
      {
        key: 'ArrowUp',
        run: () => {
          if (!vState.wlMenuOpen) return false;
          vState.wlSelectedIdx = (vState.wlSelectedIdx - 1 + vState.wlItems.length) % vState.wlItems.length;
          renderWikilinkMenu();
          return true;
        },
      },
      {
        key: 'Enter',
        run: () => {
          if (!vState.wlMenuOpen) return false;
          insertWikilinkSuggestion(vState.wlSelectedIdx);
          return true;
        },
      },
      {
        key: 'Tab',
        run: () => {
          if (!vState.wlMenuOpen) return false;
          insertWikilinkSuggestion(vState.wlSelectedIdx);
          return true;
        },
      },
      {
        key: 'Escape',
        run: () => {
          if (!vState.wlMenuOpen) return false;
          hideWikilinkMenu();
          return true;
        },
      },
    ]);

    const domHandlers = EditorView.domEventHandlers({
      click(e) {
        const extEl = e.target.closest('.cm-obs-ext-link');
        if (extEl && effectiveMode() === 'live') {
          const url = extEl.getAttribute('data-ext-url') || '';
          if (/^https?:\/\//i.test(url) && !(window.getSelection && window.getSelection().toString().length > 0)) {
            e.preventDefault();
            window.open(url, '_blank', 'noopener,noreferrer');
            return true;
          }
        }
        return false;
      },
      blur() {
        setTimeout(hideWikilinkMenu, 140);
        return false;
      },
    });

    const updateListener = EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        vState.content = update.state.doc.toString();
        scheduleAutosave();
        scheduleOutlineRefresh();
      }
      if (update.docChanged || update.selectionSet) {
        updateWikilinkAutocomplete(update.view);
      }
    });

    function createEditorState(docText, mode) {
      return EditorState.create({
        doc: docText,
        extensions: [
          history(),
          drawSelection(),
          dropCursor(),
          highlightActiveLine(),
          bracketMatching(),
          highlightSelectionMatches(),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          EditorView.lineWrapping,
          placeholder('Write Markdown... Type [[ to link a note.'),
          customKeymap,
          keymap.of([indentWithTab, ...searchKeymap, ...defaultKeymap, ...historyKeymap]),
          headingFlashField,
          livePreviewCompartment.of(getModeExtensions(mode)),
          domHandlers,
          updateListener,
        ],
      });
    }

    cmRuntime = {
      EditorView,
      livePreviewCompartment,
      refreshLivePreviewEffect,
      headingFlashEffect,
      getModeExtensions,
      createEditorState,
    };
    return cmRuntime;
  }

  function ensureCmView(initialDoc = '') {
    const host = $('vault-cm-host');
    if (!host) return null;
    const rt = initCmRuntime();
    if (!rt) return null;
    if (!cmView) {
      cmView = new rt.EditorView({
        state: rt.createEditorState(initialDoc, effectiveMode()),
        parent: host,
      });
    }
    return cmView;
  }

  function triggerLivePreviewRefresh() {
    if (!cmView || !cmRuntime || effectiveMode() !== 'live') return;
    cmView.dispatch({ effects: cmRuntime.refreshLivePreviewEffect.of(null) });
  }

  // =========================================================================
  // Tree Building & Rendering
  // =========================================================================

  function buildTreeNodes(entries) {
    const root = { name: '', path: '', kind: 'dir', children: [] };
    const dirMap = new Map([['', root]]);

    const ensureDir = (dirPath) => {
      if (!dirPath) return root;
      if (dirMap.has(dirPath)) return dirMap.get(dirPath);
      const parentPath = parentDirOf(dirPath);
      const parentNode = ensureDir(parentPath);
      const node = {
        name: baseNameOf(dirPath),
        path: dirPath,
        kind: 'dir',
        children: [],
      };
      parentNode.children.push(node);
      dirMap.set(dirPath, node);
      return node;
    };

    for (const entry of entries || []) {
      const p = String(entry.path || '').replace(/^\/+|\/+$/g, '');
      if (!p) continue;
      if (entry.kind === 'dir') {
        ensureDir(p);
      } else {
        const parentNode = ensureDir(parentDirOf(p));
        parentNode.children.push({
          name: entry.name || baseNameOf(p),
          path: p,
          kind: 'file',
          ext: (entry.ext || extOf(p)).toLowerCase(),
        });
      }
    }

    const sortNodes = (list) => {
      list.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      });
      for (const n of list) {
        if (n.kind === 'dir' && n.children) sortNodes(n.children);
      }
    };
    sortNodes(root.children);
    return root.children;
  }

  function renderTree() {
    const container = $('vault-tree');
    if (!container) return;
    container.innerHTML = '';

    const nodes = buildTreeNodes(vState.entries);
    if (nodes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vault-tree-empty';
      empty.textContent = 'No files in vault yet.';
      container.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    appendTreeLevel(frag, nodes, 0);
    container.appendChild(frag);
  }

  function appendTreeLevel(parentEl, nodes, depth) {
    for (const node of nodes) {
      if (node.kind === 'dir') {
        const isOpen = vState.expandedFolders.has(node.path);
        const group = document.createElement('div');
        group.className = 'vault-tree-group';
        group.setAttribute('role', 'treeitem');
        group.setAttribute('aria-expanded', isOpen ? 'true' : 'false');

        const row = document.createElement('div');
        row.className = 'vault-tree-row is-dir';
        row.style.setProperty('--depth', String(depth));

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'vault-tree-btn';
        btn.innerHTML =
          `<svg class="vault-tree-chev${isOpen ? ' is-open' : ''}" aria-hidden="true" viewBox="0 0 24 24" width="13" height="13"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>` +
          `<svg class="vault-tree-icon" aria-hidden="true" viewBox="0 0 24 24" width="14" height="14"><path d="M4.5 7A1.5 1.5 0 0 1 6 5.5h3.8l1.7 1.7H18A1.5 1.5 0 0 1 19.5 8.7v8.8A1.5 1.5 0 0 1 18 19H6a1.5 1.5 0 0 1-1.5-1.5V7Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>` +
          `<span class="vault-tree-label">${escapeHtml(node.name)}</span>`;
        btn.addEventListener('click', () => {
          if (vState.expandedFolders.has(node.path)) vState.expandedFolders.delete(node.path);
          else vState.expandedFolders.add(node.path);
          saveExpandedFolders();
          renderTree();
        });

        row.appendChild(btn);
        row.appendChild(createTreeRowActions(node));
        group.appendChild(row);

        if (isOpen && node.children && node.children.length > 0) {
          const childrenBox = document.createElement('div');
          childrenBox.className = 'vault-tree-children';
          childrenBox.setAttribute('role', 'group');
          appendTreeLevel(childrenBox, node.children, depth + 1);
          group.appendChild(childrenBox);
        }
        parentEl.appendChild(group);
      } else {
        const isMd = node.ext === 'md';
        const isActive = vState.activePath === node.path;
        const row = document.createElement('div');
        row.className = `vault-tree-row is-file${isActive ? ' is-active' : ''}${isMd ? '' : ' is-asset'}`;
        row.style.setProperty('--depth', String(depth));
        row.setAttribute('role', 'treeitem');
        row.setAttribute('aria-selected', isActive ? 'true' : 'false');

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'vault-tree-btn';
        const iconSvg = isMd
          ? '<svg class="vault-tree-icon" aria-hidden="true" viewBox="0 0 24 24" width="14" height="14"><path d="M6.5 4.5h8l3.5 3.5v11.5a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 19.5v-13.5A1.5 1.5 0 0 1 6.5 4.5Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M14.5 4.5v3.5H18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>'
          : '<svg class="vault-tree-icon" aria-hidden="true" viewBox="0 0 24 24" width="14" height="14"><rect x="4.5" y="4.5" width="15" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="9.2" cy="9.5" r="1.4" fill="currentColor"/><path d="m5.5 17 4.2-4.2 3 3 2.5-2.5 3.3 3.7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

        const displayName = isMd ? stripMdExt(node.name) : node.name;
        const extBadge = !isMd && node.ext ? `<span class="vault-tree-ext">${escapeHtml(node.ext)}</span>` : '';
        btn.innerHTML = `${iconSvg}<span class="vault-tree-label">${escapeHtml(displayName)}</span>${extBadge}`;
        btn.addEventListener('click', () => {
          if (isMd) openNote(node.path);
          else openAsset(node);
          closeMobileExplorer();
        });

        row.appendChild(btn);
        row.appendChild(createTreeRowActions(node));
        parentEl.appendChild(row);
      }
    }
  }

  function createTreeRowActions(node) {
    const wrap = document.createElement('div');
    wrap.className = 'vault-tree-actions';

    if (node.kind === 'dir') {
      const addNoteBtn = document.createElement('button');
      addNoteBtn.type = 'button';
      addNoteBtn.className = 'vault-tree-act-btn';
      addNoteBtn.setAttribute('aria-label', `New note in ${node.name}`);
      addNoteBtn.title = `New note in ${node.name}`;
      addNoteBtn.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
      addNoteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openCreateDialog('file', `${node.path}/`);
      });
      wrap.appendChild(addNoteBtn);
    }

    const renBtn = document.createElement('button');
    renBtn.type = 'button';
    renBtn.className = 'vault-tree-act-btn';
    renBtn.setAttribute('aria-label', `Rename ${node.name}`);
    renBtn.title = 'Rename or move';
    renBtn.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13"><path d="M16.5 4.5 19.5 7.5 9 18H6v-3L16.5 4.5Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    renBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openRenameDialog(node.path);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'vault-tree-act-btn is-danger';
    delBtn.setAttribute('aria-label', `Delete ${node.name}`);
    delBtn.title = 'Delete';
    delBtn.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openDeleteDialog(node);
    });

    wrap.append(renBtn, delBtn);
    return wrap;
  }

  // =========================================================================
  // Vault Loading, Opening Notes & Assets, Saving
  // =========================================================================

  async function loadTree({ silent = false } = {}) {
    try {
      const data = await vaultApi('/api/vault/tree');
      vState.treeLoaded = true;
      vState.repoName = data.repo_name || 'Vault';
      vState.repoPath = data.repo_path || '';
      vState.usingObsidianRepo = Boolean(data.using_obsidian_repo);
      vState.entries = Array.isArray(data.entries) ? data.entries : [];
      vState.mdFiles = vState.entries
        .filter((e) => e.kind === 'file' && (e.ext || extOf(e.path)).toLowerCase() === 'md')
        .sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: 'base' }));

      const repoLabel = $('vault-repo-name');
      if (repoLabel) {
        repoLabel.textContent = vState.repoName;
        repoLabel.title = vState.repoPath || vState.repoName;
      }

      renderTree();
      triggerLivePreviewRefresh();
    } catch (err) {
      if (!silent) showVaultToast(`Could not load vault tree: ${err.message}`, true);
    }
  }

  function clearActiveNoteState() {
    if (vState.saveTimer) {
      clearTimeout(vState.saveTimer);
      vState.saveTimer = null;
    }
    if (vState.outlineTimer) {
      clearTimeout(vState.outlineTimer);
      vState.outlineTimer = null;
    }
    hideWikilinkMenu();
    vState.activePath = '';
    vState.activeKind = '';
    vState.currentNote = null;
    vState.content = '';
    vState.extractedHeadings = [];
    vState.dirty = false;
    saveLastNote('');
    if (cmView && cmRuntime) {
      cmView.setState(cmRuntime.createEditorState('', effectiveMode()));
    }
    updateSaveStatus('');
    renderWorkspaceVisibility();
    renderBreadcrumb();
  }

  async function openNote(relPath, headingAnchor = '', { preserveScroll = false, isExternalReload = false } = {}) {
    const cleanPath = String(relPath || '').replace(/^\/+/, '');
    if (!cleanPath) return;

    // Flush pending save before switching
    if (!isExternalReload && vState.dirty && vState.activePath && vState.activePath !== cleanPath) {
      const saved = await saveCurrentNote({ silent: true });
      if (!saved) return;
    }

    if (!isExternalReload && vState.outlineTimer) {
      clearTimeout(vState.outlineTimer);
      vState.outlineTimer = null;
    }

    const reqSeq = ++vState.openSeq;

    try {
      const data = await vaultApi(`/api/vault/note?path=${encodeURIComponent(cleanPath)}`);
      if (reqSeq !== vState.openSeq) return;

      if (isExternalReload) {
        if (vState.activePath !== cleanPath || vState.activeKind !== 'note') return;
        if (vState.dirty || vState.saving || (cmView && cmView.hasFocus)) return;
      }

      if (!data.exists) {
        if (isExternalReload) {
          clearActiveNoteState();
          renderTree();
          showVaultToast(`Note was removed: ${cleanPath}`);
        } else {
          showVaultToast(`Note not found: ${cleanPath}`, true);
        }
        return;
      }

      const incomingContent = String(data.content || '').replace(/\r\n/g, '\n');
      if (isExternalReload && incomingContent === vState.content) {
        vState.currentNote = data;
        refreshOutlineAndInspector();
        return;
      }

      // Immediately warm embedded images in parallel while CodeMirror mounts
      if (incomingContent.includes('![[')) {
        if (!vState.preloadedAssets) vState.preloadedAssets = new Set();
        const embedRe = /!\[\[([^\]]+)\]\]/g;
        let em;
        while ((em = embedRe.exec(incomingContent)) !== null) {
          const raw = em[1].trim();
          let target = raw;
          let sizeOrAlt = '';
          const pipeIdx = raw.indexOf('|');
          if (pipeIdx !== -1) {
            target = raw.slice(0, pipeIdx).trim();
            sizeOrAlt = raw.slice(pipeIdx + 1).trim();
          }
          const cleanTarget = target.split('#')[0].trim();
          const ext = extOf(cleanTarget);
          if (!IMAGE_EXTS.has(ext)) continue;
          const dimMatch = /^(\d+)(?:x(\d+))?$/i.exec(sizeOrAlt);
          const displayWidthPx = dimMatch ? Math.max(24, Math.min(2400, Number(dimMatch[1]))) : 0;
          const url = buildVaultAssetThumbUrl(cleanTarget, displayWidthPx);
          if (vState.preloadedAssets.has(url)) continue;
          vState.preloadedAssets.add(url);
          const pre = new Image();
          pre.decoding = 'async';
          pre.src = url;
        }
      }

      const prevScrollTop = preserveScroll && cmView ? cmView.scrollDOM.scrollTop : 0;

      vState.activePath = data.path || cleanPath;
      vState.activeKind = 'note';
      vState.currentNote = data;
      vState.content = incomingContent;
      vState.dirty = false;
      hideWikilinkMenu();
      saveLastNote(vState.activePath);
      expandAncestors(vState.activePath);

      updateSaveStatus('Saved');
      renderWorkspaceVisibility();
      renderBreadcrumb();

      const view = ensureCmView(vState.content);
      if (view && cmRuntime) {
        view.setState(cmRuntime.createEditorState(vState.content, effectiveMode()));
      }

      refreshOutlineAndInspector();
      renderTree();

      if (headingAnchor) {
        requestAnimationFrame(() => scrollToHeading(headingAnchor));
      } else if (preserveScroll && cmView) {
        requestAnimationFrame(() => {
          if (cmView) cmView.scrollDOM.scrollTop = prevScrollTop;
        });
      } else if (cmView) {
        cmView.scrollDOM.scrollTop = 0;
      }
    } catch (err) {
      if (reqSeq !== vState.openSeq) return;
      if (!isExternalReload) {
        showVaultToast(`Could not open note: ${err.message}`, true);
      }
    }
  }

  async function openAsset(node) {
    if (vState.dirty && vState.activePath && vState.activeKind === 'note') {
      const saved = await saveCurrentNote({ silent: true });
      if (!saved) return;
    }
    if (vState.outlineTimer) {
      clearTimeout(vState.outlineTimer);
      vState.outlineTimer = null;
    }
    hideWikilinkMenu();
    vState.openSeq += 1;
    vState.activePath = node.path;
    vState.activeKind = 'asset';
    vState.currentNote = null;
    vState.dirty = false;

    updateSaveStatus('');
    renderWorkspaceVisibility();
    renderBreadcrumb();
    renderTree();

    const view = $('vault-asset-view');
    if (!view) return;
    const ext = (node.ext || extOf(node.path)).toLowerCase();
    const assetUrl = `/api/vault/asset?name=${encodeURIComponent(node.path)}`;

    if (IMAGE_EXTS.has(ext)) {
      view.innerHTML =
        `<div class="vault-asset-card">` +
          `<div class="vault-asset-bar">` +
            `<span class="vault-asset-name">${escapeHtml(node.name)}</span>` +
            `<a href="${escapeAttr(assetUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">Open original</a>` +
          `</div>` +
          `<div class="vault-asset-stage"><img src="${escapeAttr(assetUrl)}" alt="${escapeAttr(node.name)}" class="vault-asset-img"></div>` +
        `</div>`;
    } else if (PDF_EXTS.has(ext)) {
      view.innerHTML =
        `<div class="vault-asset-card is-pdf">` +
          `<div class="vault-asset-bar">` +
            `<span class="vault-asset-name">${escapeHtml(node.name)}</span>` +
            `<a href="${escapeAttr(assetUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">Open in new tab</a>` +
          `</div>` +
          `<iframe src="${escapeAttr(assetUrl)}" title="${escapeAttr(node.name)}" class="vault-asset-pdf"></iframe>` +
        `</div>`;
    } else {
      view.innerHTML =
        `<div class="vault-empty-card">` +
          `<h2>${escapeHtml(node.name)}</h2>` +
          `<p>Preview is not available for .${escapeHtml(ext || 'file')} files.</p>` +
          `<div class="vault-empty-actions"><a href="${escapeAttr(assetUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">Open file</a></div>` +
        `</div>`;
    }
  }

  async function saveCurrentNote({ silent = true } = {}) {
    if (!vState.activePath || vState.activeKind !== 'note') return true;
    if (vState.saveTimer) {
      clearTimeout(vState.saveTimer);
      vState.saveTimer = null;
    }
    const pathToSave = vState.activePath;
    const contentToSave = getEditorContent();
    vState.content = contentToSave;
    vState.saving = true;
    updateSaveStatus('Saving...');

    try {
      const updated = await vaultApi('/api/vault/note', {
        method: 'PUT',
        body: JSON.stringify({ path: pathToSave, content: contentToSave }),
      });
      if (vState.activePath === pathToSave) {
        vState.currentNote = updated;
        if (getEditorContent() === contentToSave) {
          vState.dirty = false;
          updateSaveStatus('Saved');
        } else {
          updateSaveStatus('Unsaved');
        }
        renderInspectorOnly(vState.extractedHeadings || []);
        triggerLivePreviewRefresh();
      }
      if (!silent) showVaultToast('Note saved.');
      return true;
    } catch (err) {
      updateSaveStatus('Save failed');
      showVaultToast(`Save failed: ${err.message}`, true);
      return false;
    } finally {
      vState.saving = false;
    }
  }

  function scheduleAutosave() {
    vState.dirty = true;
    updateSaveStatus('Unsaved');
    if (vState.saveTimer) clearTimeout(vState.saveTimer);
    vState.saveTimer = setTimeout(() => {
      if (vState.dirty && vState.activeKind === 'note') {
        saveCurrentNote({ silent: true });
      }
    }, 900);
  }

  function scheduleOutlineRefresh() {
    if (vState.outlineTimer) clearTimeout(vState.outlineTimer);
    vState.outlineTimer = setTimeout(() => {
      if (vState.activeKind === 'note') {
        refreshOutlineAndInspector();
      }
    }, 200);
  }

  function updateSaveStatus(text) {
    const el = $('vault-save-status');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('is-dirty', text === 'Unsaved' || text === 'Save failed');
  }

  // =========================================================================
  // Workspace Rendering (Mode, Breadcrumb, Inspector, Outline)
  // =========================================================================

  function effectiveMode() {
    return vState.mode === 'source' ? 'source' : 'live';
  }

  function applyModeUI() {
    const container = $('vault-note-container');
    const eff = effectiveMode();
    if (container) container.dataset.mode = eff;

    for (const btn of document.querySelectorAll('[data-vault-mode]')) {
      const active = btn.dataset.vaultMode === eff;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    // Reconfigure CM6 Live Preview compartment in place — preserves cursor, scroll & undo history
    if (cmView && cmRuntime) {
      cmView.dispatch({
        effects: cmRuntime.livePreviewCompartment.reconfigure(cmRuntime.getModeExtensions(eff)),
      });
    }
  }

  function setMode(nextMode) {
    const normalized = nextMode === 'source' || nextMode === 'edit' ? 'source' : 'live';
    vState.mode = normalized;
    saveModePref(normalized);
    applyModeUI();
  }

  function renderWorkspaceVisibility() {
    const hasNote = vState.activeKind === 'note' && Boolean(vState.activePath);
    const hasAsset = vState.activeKind === 'asset' && Boolean(vState.activePath);

    $('vault-empty-state').hidden = hasNote || hasAsset;
    $('vault-asset-view').hidden = !hasAsset;
    $('vault-note-container').hidden = !hasNote;
    $('vault-mode-switch').hidden = !hasNote;
    const zoomGroup = $('vault-zoom-group');
    if (zoomGroup) zoomGroup.hidden = !hasNote;

    const renBtn = $('vault-btn-rename');
    const delBtn = $('vault-btn-delete');
    if (renBtn) renBtn.disabled = !(hasNote || hasAsset);
    if (delBtn) delBtn.disabled = !(hasNote || hasAsset);

    applyModeUI();
    applyInspectorUI();
  }

  function renderBreadcrumb() {
    const el = $('vault-breadcrumb');
    if (!el) return;
    if (!vState.activePath) {
      el.textContent = 'No note selected';
      el.removeAttribute('title');
      return;
    }
    el.setAttribute('title', vState.activePath);
    const parts = vState.activePath.split('/');
    el.innerHTML = parts
      .map((seg, idx) => {
        const isLast = idx === parts.length - 1;
        const label = isLast && vState.activeKind === 'note' ? stripMdExt(seg) : seg;
        return `<span class="vault-crumb-seg${isLast ? ' is-current' : ' is-folder'}">${escapeHtml(label)}</span>`;
      })
      .join('<span class="vault-crumb-sep" aria-hidden="true">/</span>');
  }

  function refreshOutlineAndInspector() {
    if (vState.activeKind !== 'note') return;
    const headings = extractHeadingsFromText(getEditorContent());
    vState.extractedHeadings = headings;
    renderInspectorOnly(headings);
  }

  function renderInspectorOnly(extractedHeadings) {
    // 1. Outline
    const outlineEl = $('vault-outline-list');
    if (outlineEl) {
      const headings = (extractedHeadings && extractedHeadings.length > 0)
        ? extractedHeadings
        : (vState.currentNote?.headings || []);

      outlineEl.innerHTML = '';
      if (headings.length === 0) {
        outlineEl.innerHTML = '<div class="vault-inspector-empty">No headings in this note.</div>';
      } else {
        for (const h of headings) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'vault-outline-item';
          btn.style.setProperty('--h-level', String(Math.max(1, Math.min(6, h.level || 1))));
          btn.textContent = h.text || '';
          btn.addEventListener('click', () => {
            scrollToHeading(h.slug || h.text);
          });
          outlineEl.appendChild(btn);
        }
      }
    }

    // 2. Backlinks
    const backlinksEl = $('vault-backlinks-list');
    const backlinksCount = $('vault-backlinks-count');
    const backlinks = vState.currentNote?.backlinks || [];
    if (backlinksCount) backlinksCount.textContent = String(backlinks.length);
    if (backlinksEl) {
      backlinksEl.innerHTML = '';
      if (backlinks.length === 0) {
        backlinksEl.innerHTML = '<div class="vault-inspector-empty">No backlinks yet.</div>';
      } else {
        for (const bl of backlinks) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'vault-link-item';
          btn.innerHTML =
            `<span class="vault-link-item-title">${escapeHtml(bl.title || stripMdExt(baseNameOf(bl.rel_path)))}</span>` +
            (bl.snippet ? `<span class="vault-link-item-sub">${escapeHtml(bl.snippet)}</span>` : '');
          btn.addEventListener('click', () => {
            if (bl.rel_path) openNote(bl.rel_path);
          });
          backlinksEl.appendChild(btn);
        }
      }
    }

    // 3. Outgoing links
    const outlinksEl = $('vault-outlinks-list');
    const outlinksCount = $('vault-outlinks-count');
    const outlinks = vState.currentNote?.wikilinks || [];
    if (outlinksCount) outlinksCount.textContent = String(outlinks.length);
    if (outlinksEl) {
      outlinksEl.innerHTML = '';
      if (outlinks.length === 0) {
        outlinksEl.innerHTML = '<div class="vault-inspector-empty">No outgoing wikilinks.</div>';
      } else {
        for (const wl of outlinks) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `vault-link-item${wl.exists ? '' : ' is-missing'}`;
          btn.innerHTML =
            `<span class="vault-link-item-title">${escapeHtml(wl.alias || wl.target)}</span>` +
            `<span class="vault-link-item-sub">${escapeHtml(wl.exists ? (wl.rel_path || wl.target) : 'Missing — click to create')}</span>`;
          btn.addEventListener('click', () => {
            if (wl.exists && wl.rel_path) {
              openNote(wl.rel_path);
            } else {
              openCreateDialog('file', `${wl.target}.md`);
            }
          });
          outlinksEl.appendChild(btn);
        }
      }
    }
  }

  function scrollToHeading(headingOrSlug) {
    if (!cmView || !cmRuntime || !headingOrSlug) return;
    const headings = extractHeadingsFromText(getEditorContent());
    const targetSlug = slugifyHeading(headingOrSlug);
    const targetLower = String(headingOrSlug).trim().toLowerCase();

    let match = headings.find((h) => h.slug === targetSlug);
    if (!match) {
      match = headings.find((h) => h.text.trim().toLowerCase() === targetLower);
    }
    if (!match) return;

    const lineNum = Math.max(1, Math.min(match.lineNum, cmView.state.doc.lines));
    const line = cmView.state.doc.line(lineNum);

    cmView.dispatch({
      effects: [
        cmRuntime.EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 28 }),
        cmRuntime.headingFlashEffect.of(line.from),
      ],
    });

    if (vState.flashTimer) clearTimeout(vState.flashTimer);
    vState.flashTimer = setTimeout(() => {
      if (cmView && cmRuntime) {
        cmView.dispatch({ effects: cmRuntime.headingFlashEffect.of(-1) });
      }
    }, 1100);
  }

  // =========================================================================
  // [[ Wikilink Autocomplete (CodeMirror 6)
  // =========================================================================

  function hideWikilinkMenu() {
    vState.wlMenuOpen = false;
    vState.wlStartIdx = -1;
    vState.wlItems = [];
    vState.wlSelectedIdx = 0;
    const menu = $('vault-wikilink-menu');
    if (menu) menu.hidden = true;
  }

  function positionWikilinkMenu(view, pos) {
    const menu = $('vault-wikilink-menu');
    const container = $('vault-note-container');
    if (!menu || !container) return;
    const coords = view.coordsAtPos(pos);
    if (!coords) return;
    const hostRect = container.getBoundingClientRect();
    const maxTop = Math.max(8, hostRect.height - 230);
    const maxLeft = Math.max(12, hostRect.width - 348);
    const top = Math.min(maxTop, Math.max(8, coords.bottom - hostRect.top + 4));
    const left = Math.min(maxLeft, Math.max(12, coords.left - hostRect.left));
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;
  }

  function updateWikilinkAutocomplete(view) {
    if (!view || !view.hasFocus) {
      hideWikilinkMenu();
      return;
    }
    const sel = view.state.selection.main;
    if (!sel.empty) {
      hideWikilinkMenu();
      return;
    }
    const pos = sel.head;
    const line = view.state.doc.lineAt(pos);
    const linePrefix = line.text.slice(0, pos - line.from);
    const match = /\[\[([^\]\n]*)$/.exec(linePrefix);
    if (!match) {
      hideWikilinkMenu();
      return;
    }

    const query = match[1].trim().toLowerCase();
    vState.wlStartIdx = line.from + match.index;

    const scored = [];
    for (const f of vState.mdFiles) {
      const base = stripMdExt(f.name);
      const baseLower = base.toLowerCase();
      const pathLower = f.path.toLowerCase();
      if (!query) {
        scored.push({ file: f, base, score: 1 });
      } else if (baseLower.startsWith(query)) {
        scored.push({ file: f, base, score: 3 });
      } else if (baseLower.includes(query)) {
        scored.push({ file: f, base, score: 2 });
      } else if (pathLower.includes(query)) {
        scored.push({ file: f, base, score: 1 });
      }
    }
    scored.sort((a, b) => b.score - a.score || a.base.localeCompare(b.base));
    vState.wlItems = scored.slice(0, 12);
    vState.wlSelectedIdx = 0;

    if (vState.wlItems.length === 0) {
      hideWikilinkMenu();
      return;
    }
    vState.wlMenuOpen = true;
    renderWikilinkMenu();
    positionWikilinkMenu(view, pos);
  }

  function renderWikilinkMenu() {
    const menu = $('vault-wikilink-menu');
    if (!menu) return;
    menu.innerHTML = '';
    vState.wlItems.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `vault-wl-option${idx === vState.wlSelectedIdx ? ' is-selected' : ''}`;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', idx === vState.wlSelectedIdx ? 'true' : 'false');
      const dir = parentDirOf(item.file.path);
      btn.innerHTML =
        `<span class="vault-wl-opt-name">${escapeHtml(item.base)}</span>` +
        (dir ? `<span class="vault-wl-opt-path">${escapeHtml(dir)}</span>` : '');
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        insertWikilinkSuggestion(idx);
      });
      menu.appendChild(btn);
    });
    menu.hidden = false;
  }

  function insertWikilinkSuggestion(idx) {
    const item = vState.wlItems[idx];
    if (!cmView || !item || vState.wlStartIdx < 0) {
      hideWikilinkMenu();
      return;
    }
    const pos = cmView.state.selection.main.head;
    const after = cmView.state.sliceDoc(pos, Math.min(pos + 2, cmView.state.doc.length));
    const endReplace = after === ']]' ? pos + 2 : pos;
    const insertText = `[[${item.base}]]`;
    const nextCursor = vState.wlStartIdx + insertText.length;

    cmView.dispatch({
      changes: { from: vState.wlStartIdx, to: endReplace, insert: insertText },
      selection: { anchor: nextCursor },
    });
    hideWikilinkMenu();
    cmView.focus();
  }

  // =========================================================================
  // Explorer Search
  // =========================================================================

  function setExplorerTab(tab) {
    vState.explorerTab = tab === 'search' ? 'search' : 'files';
    const isFiles = vState.explorerTab === 'files';
    $('vault-files-panel').hidden = !isFiles;
    $('vault-search-panel').hidden = isFiles;

    for (const btn of document.querySelectorAll('[data-vault-explorer-tab]')) {
      const active = btn.dataset.vaultExplorerTab === vState.explorerTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }

    if (!isFiles) {
      requestAnimationFrame(() => $('vault-search-input')?.focus());
    }
  }

  async function runVaultSearch(query) {
    const q = String(query || '').trim();
    const meta = $('vault-search-meta');
    const list = $('vault-search-results');
    if (!meta || !list) return;

    if (!q) {
      meta.textContent = 'Type to search across your vault.';
      list.innerHTML = '';
      return;
    }

    meta.textContent = 'Searching...';
    try {
      const data = await vaultApi(`/api/vault/search?q=${encodeURIComponent(q)}`);
      const results = Array.isArray(data.results) ? data.results : [];
      meta.textContent = results.length === 0
        ? `No matches for "${q}".`
        : `${results.length} match${results.length === 1 ? '' : 'es'}`;

      list.innerHTML = '';
      for (const r of results) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'vault-search-hit';
        const badge = r.match_type === 'title' ? 'Title' : `Line ${r.line || 1}`;
        btn.innerHTML =
          `<div class="vault-search-hit-head">` +
            `<span class="vault-search-hit-name">${escapeHtml(stripMdExt(r.name || baseNameOf(r.path)))}</span>` +
            `<span class="vault-search-hit-badge">${escapeHtml(badge)}</span>` +
          `</div>` +
          `<div class="vault-search-hit-path">${escapeHtml(parentDirOf(r.path) || '/')}</div>` +
          (r.snippet ? `<div class="vault-search-hit-snippet">${escapeHtml(r.snippet)}</div>` : '');
        btn.addEventListener('click', () => {
          openNote(r.path);
          closeMobileExplorer();
        });
        list.appendChild(btn);
      }
    } catch (err) {
      meta.textContent = `Search error: ${err.message}`;
    }
  }

  // =========================================================================
  // Quick Switcher (Cmd+O / Ctrl+O)
  // =========================================================================

  function openQuickSwitcher() {
    const dialog = $('vault-switcher-dialog');
    const input = $('vault-switcher-input');
    if (!dialog || !input) return;
    input.value = '';
    updateQuickSwitcherResults('');
    dialog.showModal();
    input.focus();
  }

  function fuzzyScore(text, query) {
    const t = text.toLowerCase();
    const q = query.toLowerCase();
    if (!q) return 1;
    if (t === q) return 100;
    if (t.startsWith(q)) return 80;
    if (t.includes(q)) return 60;
    let qi = 0;
    for (let i = 0; i < t.length && qi < q.length; i += 1) {
      if (t[i] === q[qi]) qi += 1;
    }
    return qi === q.length ? 30 : 0;
  }

  function updateQuickSwitcherResults(rawQuery) {
    const q = String(rawQuery || '').trim();
    const scored = [];
    for (const f of vState.mdFiles) {
      const base = stripMdExt(f.name);
      const s = Math.max(fuzzyScore(base, q) * 2, fuzzyScore(f.path, q));
      if (s > 0) scored.push({ type: 'open', file: f, base, score: s });
    }
    scored.sort((a, b) => b.score - a.score || a.base.localeCompare(b.base));
    const items = scored.slice(0, 24);

    if (q) {
      const exactExists = vState.mdFiles.some(
        (f) => stripMdExt(f.name).toLowerCase() === q.toLowerCase() || f.path.toLowerCase() === q.toLowerCase()
      );
      if (!exactExists) {
        items.push({
          type: 'create',
          path: q.toLowerCase().endsWith('.md') ? q : `${q}.md`,
          base: `Create "${q}"`,
        });
      }
    }

    vState.qsItems = items;
    vState.qsSelectedIdx = 0;
    renderQuickSwitcherList();
  }

  function renderQuickSwitcherList() {
    const list = $('vault-switcher-list');
    if (!list) return;
    list.innerHTML = '';

    if (vState.qsItems.length === 0) {
      list.innerHTML = '<div class="vault-switcher-empty">No notes in vault yet.</div>';
      return;
    }

    vState.qsItems.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `vault-qs-item${idx === vState.qsSelectedIdx ? ' is-selected' : ''}`;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', idx === vState.qsSelectedIdx ? 'true' : 'false');
      if (item.type === 'create') {
        btn.innerHTML =
          `<span class="vault-qs-name">${escapeHtml(item.base)}</span>` +
          `<span class="vault-qs-path">New note (${escapeHtml(item.path)})</span>`;
      } else {
        const dir = parentDirOf(item.file.path);
        btn.innerHTML =
          `<span class="vault-qs-name">${escapeHtml(item.base)}</span>` +
          `<span class="vault-qs-path">${escapeHtml(dir || 'Vault root')}</span>`;
      }
      btn.addEventListener('click', () => activateQuickSwitcherItem(idx));
      list.appendChild(btn);
    });

    const activeEl = list.children[vState.qsSelectedIdx];
    if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
  }

  async function activateQuickSwitcherItem(idx) {
    const item = vState.qsItems[idx];
    const dialog = $('vault-switcher-dialog');
    if (dialog?.open) dialog.close();
    if (!item) return;

    if (item.type === 'create') {
      await createVaultEntry(item.path, 'file');
    } else if (item.file) {
      openNote(item.file.path);
    }
  }

  // =========================================================================
  // CRUD Modals: Create Note/Folder, Rename/Move, Delete
  // =========================================================================

  function openCreateDialog(kind = 'file', prefill = '') {
    const dialog = $('vault-create-dialog');
    if (!dialog) return;
    const isDir = kind === 'dir';
    $('vault-create-kind').value = isDir ? 'dir' : 'file';
    $('vault-create-title').textContent = isDir ? 'New folder' : 'New note';
    $('vault-create-label').textContent = isDir ? 'Folder path' : 'Note path';
    $('vault-create-hint').textContent = isDir
      ? 'Nested paths are supported (e.g. Courses/CMPUT 301).'
      : 'Include folders with / (e.g. Courses/Lecture 1.md). The .md extension is added automatically.';
    const input = $('vault-create-path');
    input.placeholder = isDir ? 'Folder name' : 'Untitled.md';
    input.value = prefill || '';
    dialog.showModal();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }

  async function createVaultEntry(rawPath, kind) {
    let cleanPath = String(rawPath || '').trim().replace(/^\/+|\/+$/g, '');
    if (!cleanPath) return;
    if (kind === 'file' && !cleanPath.includes('.')) {
      cleanPath += '.md';
    }
    const defaultContent = kind === 'file' && cleanPath.toLowerCase().endsWith('.md')
      ? `# ${stripMdExt(baseNameOf(cleanPath))}\n\n`
      : '';
    try {
      const res = await vaultApi('/api/vault/entry', {
        method: 'POST',
        body: JSON.stringify({ path: cleanPath, kind, content: defaultContent }),
      });
      if (res && res.ok === false) {
        showVaultToast(res.error || 'Could not create item.', true);
        return;
      }
      const createdPath = res.path || cleanPath;
      expandAncestors(createdPath);
      if (kind === 'dir') vState.expandedFolders.add(createdPath);
      saveExpandedFolders();
      await loadTree({ silent: true });
      if (kind === 'file' && createdPath.toLowerCase().endsWith('.md')) {
        await openNote(createdPath);
        requestAnimationFrame(() => {
          if (cmView) {
            const end = cmView.state.doc.length;
            cmView.dispatch({ selection: { anchor: end } });
            cmView.focus();
          }
        });
      }
      showVaultToast(kind === 'dir' ? `Folder created: ${createdPath}` : `Note created: ${createdPath}`);
    } catch (err) {
      showVaultToast(err.message, true);
    }
  }

  function openRenameDialog(oldPath) {
    const target = oldPath || vState.activePath;
    if (!target) return;
    const dialog = $('vault-rename-dialog');
    if (!dialog) return;
    $('vault-rename-old-path').value = target;
    const input = $('vault-rename-new-path');
    input.value = target;
    $('vault-rename-update-links').checked = true;
    dialog.showModal();
    input.focus();
    const slashIdx = target.lastIndexOf('/');
    const dotIdx = target.lastIndexOf('.');
    const selStart = slashIdx >= 0 ? slashIdx + 1 : 0;
    const selEnd = dotIdx > selStart ? dotIdx : target.length;
    input.setSelectionRange(selStart, selEnd);
  }

  function openDeleteDialog(node) {
    const target = node || (vState.activePath ? { path: vState.activePath, kind: 'file', name: baseNameOf(vState.activePath) } : null);
    if (!target) return;
    vState.pendingDelete = target;
    const dialog = $('vault-delete-dialog');
    if (!dialog) return;
    $('vault-delete-title').textContent = target.kind === 'dir' ? 'Delete folder?' : 'Delete note?';
    $('vault-delete-msg').textContent = target.kind === 'dir'
      ? `Delete folder "${target.path}" and all files inside it? This cannot be undone.`
      : `Permanently delete "${target.path}" from your Obsidian vault?`;
    dialog.showModal();
  }

  // =========================================================================
  // Obsidian Git Pull & Sync
  // =========================================================================

  async function runVaultGitAction(endpoint, label) {
    if (vState.gitBusy) return;
    if (vState.dirty && vState.activeKind === 'note') {
      await saveCurrentNote({ silent: true });
    }
    vState.gitBusy = true;
    const pullBtn = $('vault-btn-git-pull');
    const syncBtn = $('vault-btn-git-sync');
    if (pullBtn) pullBtn.disabled = true;
    if (syncBtn) {
      syncBtn.disabled = true;
      if (label === 'Sync') syncBtn.textContent = 'Syncing...';
    }
    try {
      const res = await vaultApi(endpoint, { method: 'POST', body: '{}' });
      showVaultToast(res.message || `Obsidian ${label} complete.`);
      await loadTree({ silent: true });
      if (vState.activePath && vState.activeKind === 'note' && !vState.dirty) {
        await openNote(vState.activePath);
      }
    } catch (err) {
      showVaultToast(`Obsidian ${label}: ${err.message}`, true);
    } finally {
      vState.gitBusy = false;
      if (pullBtn) pullBtn.disabled = false;
      if (syncBtn) {
        syncBtn.disabled = false;
        syncBtn.textContent = 'Sync';
      }
    }
  }

  // =========================================================================
  // Explorer & Inspector Panel Toggles
  // =========================================================================

  function isNarrowVault() {
    return window.innerWidth <= 960;
  }

  function syncMobileBackdrop() {
    const backdrop = $('vault-mobile-backdrop');
    if (!backdrop) return;
    const hasNote = vState.activeKind === 'note' && Boolean(vState.activePath);
    const showOverlay = isNarrowVault() && (vState.mobileExplorerOpen || (vState.inspectorOpen && hasNote));
    backdrop.hidden = !showOverlay;
  }

  function applyExplorerUI() {
    const shell = $('vault-shell');
    const toggleBtn = $('vault-btn-toggle-explorer');
    if (!shell) return;

    if (isNarrowVault()) {
      shell.classList.remove('is-explorer-collapsed');
      shell.classList.toggle('is-mobile-explorer-open', vState.mobileExplorerOpen);
      if (toggleBtn) toggleBtn.setAttribute('aria-expanded', vState.mobileExplorerOpen ? 'true' : 'false');
    } else {
      shell.classList.remove('is-mobile-explorer-open');
      shell.classList.toggle('is-explorer-collapsed', vState.explorerCollapsed);
      if (toggleBtn) toggleBtn.setAttribute('aria-expanded', vState.explorerCollapsed ? 'false' : 'true');
    }
    syncMobileBackdrop();
  }

  function closeMobileExplorer() {
    let changed = false;
    if (vState.mobileExplorerOpen) {
      vState.mobileExplorerOpen = false;
      changed = true;
    }
    if (isNarrowVault() && vState.inspectorOpen) {
      vState.inspectorOpen = false;
      changed = true;
    }
    if (!changed) return;
    applyExplorerUI();
    applyInspectorUI();
  }

  function applyInspectorUI() {
    const inspector = $('vault-inspector');
    const toggleBtn = $('vault-btn-toggle-inspector');
    const hasNote = vState.activeKind === 'note' && Boolean(vState.activePath);
    const shouldShow = vState.inspectorOpen && hasNote;

    if (inspector) inspector.hidden = !shouldShow;
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-pressed', shouldShow ? 'true' : 'false');
      toggleBtn.classList.toggle('is-active', shouldShow);
    }
    syncMobileBackdrop();
  }

  // =========================================================================
  // Event Binding & Initialization
  // =========================================================================

  function init() {
    if (vState.initialized) return;
    if (!$('view-vault')) return;
    vState.initialized = true;

    // Explorer controls
    $('vault-btn-new-note')?.addEventListener('click', () => openCreateDialog('file', ''));
    $('vault-btn-new-folder')?.addEventListener('click', () => openCreateDialog('dir', ''));
    $('vault-btn-quick-switcher')?.addEventListener('click', openQuickSwitcher);
    $('vault-btn-topbar-switcher')?.addEventListener('click', openQuickSwitcher);
    $('vault-btn-close-explorer')?.addEventListener('click', closeMobileExplorer);
    $('vault-mobile-backdrop')?.addEventListener('click', closeMobileExplorer);

    $('vault-btn-toggle-explorer')?.addEventListener('click', () => {
      if (isNarrowVault()) {
        vState.mobileExplorerOpen = !vState.mobileExplorerOpen;
      } else {
        vState.explorerCollapsed = !vState.explorerCollapsed;
      }
      applyExplorerUI();
    });

    for (const tabBtn of document.querySelectorAll('[data-vault-explorer-tab]')) {
      tabBtn.addEventListener('click', () => setExplorerTab(tabBtn.dataset.vaultExplorerTab));
    }

    $('vault-search-input')?.addEventListener('input', (e) => {
      const q = e.target.value;
      if (vState.searchTimer) clearTimeout(vState.searchTimer);
      vState.searchTimer = setTimeout(() => runVaultSearch(q), 220);
    });

    // Mode switch (Live | Source)
    for (const modeBtn of document.querySelectorAll('[data-vault-mode]')) {
      modeBtn.addEventListener('click', () => setMode(modeBtn.dataset.vaultMode));
    }

    // Document zoom controls
    $('vault-zoom-out')?.addEventListener('click', () => setZoom(vState.zoom - 10));
    $('vault-zoom-in')?.addEventListener('click', () => setZoom(vState.zoom + 10));
    $('vault-zoom-reset')?.addEventListener('click', () => setZoom(100));
    applyZoomUI();

    // Topbar actions
    $('vault-btn-git-pull')?.addEventListener('click', () => runVaultGitAction('/api/notes/git/pull', 'Pull'));
    $('vault-btn-git-sync')?.addEventListener('click', () => runVaultGitAction('/api/notes/git/sync', 'Sync'));
    $('vault-btn-rename')?.addEventListener('click', () => openRenameDialog(vState.activePath));
    $('vault-btn-delete')?.addEventListener('click', () => openDeleteDialog(null));

    $('vault-btn-toggle-inspector')?.addEventListener('click', () => {
      vState.inspectorOpen = !vState.inspectorOpen;
      saveInspectorPref(vState.inspectorOpen);
      applyInspectorUI();
    });
    $('vault-btn-close-inspector')?.addEventListener('click', () => {
      vState.inspectorOpen = false;
      saveInspectorPref(false);
      applyInspectorUI();
    });

    // Empty state actions
    $('vault-empty-new')?.addEventListener('click', () => openCreateDialog('file', ''));
    $('vault-empty-switcher')?.addEventListener('click', openQuickSwitcher);

    // Quick Switcher input & keyboard
    const qsInput = $('vault-switcher-input');
    if (qsInput) {
      qsInput.addEventListener('input', () => updateQuickSwitcherResults(qsInput.value));
      qsInput.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (vState.qsItems.length > 0) {
            vState.qsSelectedIdx = (vState.qsSelectedIdx + 1) % vState.qsItems.length;
            renderQuickSwitcherList();
          }
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (vState.qsItems.length > 0) {
            vState.qsSelectedIdx = (vState.qsSelectedIdx - 1 + vState.qsItems.length) % vState.qsItems.length;
            renderQuickSwitcherList();
          }
        } else if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          activateQuickSwitcherItem(vState.qsSelectedIdx);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          $('vault-switcher-dialog')?.close();
        }
      });
    }

    const mobileMq = window.matchMedia('(max-width: 960px)');
    mobileMq.addEventListener?.('change', (ev) => {
      if (ev.matches && vState.inspectorOpen) {
        vState.inspectorOpen = false;
      }
      applyExplorerUI();
      applyInspectorUI();
    });

    // Create form
    $('vault-create-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const kind = $('vault-create-kind').value || 'file';
      const pathVal = $('vault-create-path').value;
      $('vault-create-dialog').close();
      await createVaultEntry(pathVal, kind);
    });

    // Rename form
    $('vault-rename-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const oldPath = $('vault-rename-old-path').value;
      const newPath = $('vault-rename-new-path').value.trim().replace(/^\/+|\/+$/g, '');
      const updateLinks = $('vault-rename-update-links').checked;
      if (!oldPath || !newPath || oldPath === newPath) {
        $('vault-rename-dialog').close();
        return;
      }
      if (
        vState.dirty &&
        vState.activeKind === 'note' &&
        (vState.activePath === oldPath || vState.activePath.startsWith(`${oldPath}/`))
      ) {
        const saved = await saveCurrentNote({ silent: true });
        if (!saved) return;
      }
      try {
        const res = await vaultApi('/api/vault/rename', {
          method: 'POST',
          body: JSON.stringify({ old_path: oldPath, new_path: newPath, update_links: updateLinks }),
        });
        if (res && res.ok === false) {
          showVaultToast(res.error || 'Rename failed.', true);
          return;
        }
        $('vault-rename-dialog').close();
        const resolvedNewPath = res.new_path || newPath;
        const updatedCount = Number(res.updated_files || 0);
        showVaultToast(
          updatedCount > 0
            ? `Renamed to ${resolvedNewPath} (${updatedCount} file${updatedCount === 1 ? '' : 's'} updated).`
            : `Renamed to ${resolvedNewPath}.`
        );
        await loadTree({ silent: true });
        const wasExact = vState.activePath === oldPath;
        const wasChild = vState.activePath.startsWith(`${oldPath}/`);
        if (wasExact || wasChild) {
          const nextActivePath = wasExact
            ? resolvedNewPath
            : `${resolvedNewPath}${vState.activePath.slice(oldPath.length)}`;
          vState.activePath = nextActivePath;
          if (nextActivePath.toLowerCase().endsWith('.md')) {
            await openNote(nextActivePath);
          } else {
            const name = nextActivePath.split('/').pop() || nextActivePath;
            await openAsset({ path: nextActivePath, name, ext: extOf(nextActivePath) });
          }
        }
      } catch (err) {
        showVaultToast(err.message, true);
      }
    });

    // Confirm delete
    $('vault-btn-confirm-delete')?.addEventListener('click', async () => {
      const target = vState.pendingDelete;
      $('vault-delete-dialog').close();
      if (!target) return;
      try {
        const res = await vaultApi(`/api/vault/entry?path=${encodeURIComponent(target.path)}`, {
          method: 'DELETE',
        });
        if (res && res.ok === false) {
          showVaultToast(res.error || 'Delete failed.', true);
          return;
        }
        if (vState.activePath === target.path || vState.activePath.startsWith(`${target.path}/`)) {
          clearActiveNoteState();
        }
        await loadTree({ silent: true });
        showVaultToast(`Deleted ${target.path}.`);
      } catch (err) {
        showVaultToast(err.message, true);
      } finally {
        vState.pendingDelete = null;
      }
    });

    // Global shortcut Cmd+O / Ctrl+O when on Vault view
    document.addEventListener('keydown', (e) => {
      if (!isVaultViewVisible()) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'o') {
        if (e.shiftKey || e.altKey || document.querySelector('dialog[open]')) return;
        e.preventDefault();
        openQuickSwitcher();
      }
    });

    window.addEventListener('resize', () => {
      if (!isVaultViewVisible()) return;
      applyExplorerUI();
    });

    applyExplorerUI();
    renderWorkspaceVisibility();
  }

  // =========================================================================
  // Public Hook for app.js
  // =========================================================================

  window.CanopyVault = {
    async onActivate() {
      init();
      applyExplorerUI();
      await loadTree({ silent: false });
      if (!vState.activePath) {
        const last = loadLastNote();
        if (last && vState.mdFiles.some((f) => f.path === last)) {
          await openNote(last);
        }
      } else {
        applyModeUI();
      }
    },

    async onVaultChanged() {
      if (!vState.initialized) return;
      if (!isVaultViewVisible()) {
        vState.treeLoaded = false;
        return;
      }
      await loadTree({ silent: true });
      const isFocused = Boolean(cmView && cmView.hasFocus);
      if (vState.activePath && vState.activeKind === 'note' && !vState.dirty && !vState.saving && !isFocused) {
        await openNote(vState.activePath, '', { preserveScroll: true, isExternalReload: true });
      }
    },

    openNewNoteDialog(prefill = '') {
      init();
      openCreateDialog('file', prefill);
    },

    openNewFolderDialog(prefill = '') {
      init();
      openCreateDialog('dir', prefill);
    },

    openQuickSwitcher() {
      init();
      openQuickSwitcher();
    },

    openNote(relPath, headingAnchor = '') {
      init();
      return openNote(relPath, headingAnchor);
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();

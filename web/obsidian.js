/* =========================================================================
   Canopy — Obsidian Vault Workspace & Markdown / KaTeX Renderer
   Zero emojis · Crisp inline SVGs · XSS-safe Markdown rendering
   ========================================================================= */

(() => {
  'use strict';

  const STORAGE_EXPANDED = 'canopy-vault-expanded';
  const STORAGE_MODE = 'canopy-vault-mode';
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
    liveEdit: null, // { start, end, isAppend, blockEl, textarea }

    activePath: '',
    activeKind: '', // 'note' | 'asset'
    currentNote: null,
    content: '',
    dirty: false,
    saving: false,
    openSeq: 0,
    saveTimer: null,
    previewTimer: null,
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
  // Full Obsidian Markdown + KaTeX Renderer (XSS-safe)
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
    const raw = String(inner || '').trim();
    if (!raw) return '';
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

    // Same-note heading link [[#Heading]]
    if (!target && heading) {
      return `<button type="button" class="vault-wikilink" data-wl-target="" data-wl-heading="${escapeAttr(heading)}" data-wl-rel="${escapeAttr(vState.activePath)}">${escapeHtml(displayLabel)}</button>`;
    }

    // Check server-provided wikilinks first, then tree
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

    const cls = exists ? 'vault-wikilink' : 'vault-wikilink is-missing';
    return `<button type="button" class="${cls}" data-wl-target="${escapeAttr(target)}" data-wl-heading="${escapeAttr(heading)}" data-wl-rel="${escapeAttr(relPath)}" data-wl-exists="${exists ? '1' : '0'}">${escapeHtml(displayLabel)}</button>`;
  }

  function buildEmbedHtml(inner) {
    const raw = String(inner || '').trim();
    if (!raw) return '';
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

    if (IMAGE_EXTS.has(ext)) {
      let styleAttr = '';
      let altText = cleanTarget;
      const dimMatch = /^(\d+)(?:x(\d+))?$/i.exec(sizeOrAlt);
      if (dimMatch) {
        const w = Math.max(24, Math.min(2400, Number(dimMatch[1])));
        const h = dimMatch[2] ? Math.max(24, Math.min(2400, Number(dimMatch[2]))) : 0;
        styleAttr = h ? ` style="width:${w}px;height:${h}px;object-fit:contain"` : ` style="width:${w}px"`;
      } else if (sizeOrAlt) {
        altText = sizeOrAlt;
      }
      return `<figure class="vault-embed-figure"><a href="${escapeAttr(assetUrl)}" target="_blank" rel="noopener noreferrer" class="vault-embed-img-link"><img src="${escapeAttr(assetUrl)}" alt="${escapeAttr(altText)}" loading="lazy" class="vault-embed-img"${styleAttr}></a></figure>`;
    }

    if (PDF_EXTS.has(ext)) {
      const label = baseNameOf(cleanTarget);
      return `<div class="vault-embed-pdf"><div class="vault-embed-pdf-bar"><span class="vault-embed-pdf-name">${escapeHtml(label)}</span><a href="${escapeAttr(assetUrl)}" target="_blank" rel="noopener noreferrer" class="quiet-btn vault-btn-xs">Open PDF</a></div><iframe src="${escapeAttr(assetUrl)}" title="${escapeAttr(label)}" class="vault-embed-pdf-frame" loading="lazy"></iframe></div>`;
    }

    // Embedded note or other file
    return buildWikilinkHtml(raw);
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

    // 1. Inline code: double backticks then single backticks
    s = s.replace(/``([^`]+)``/g, (_, code) => stash(`<code>${escapeHtml(code.trim())}</code>`));
    s = s.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${escapeHtml(code)}</code>`));

    // 2. Inline LaTeX $...$ (avoid currency like $5 or $5 and $10)
    // Also handle inline $$...$$ if written inside a line
    s = s.replace(/\$\$([^\n$]+?)\$\$/g, (_, expr) => stash(`<span class="vault-math-inline">${renderKatexSafe(expr, false)}</span>`));
    s = s.replace(/(^|[^\\$])\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g, (m, pre, expr) => {
      if (!expr.trim()) return m;
      return `${pre}${stash(`<span class="vault-math-inline">${renderKatexSafe(expr, false)}</span>`)}`;
    });

    // 3. Obsidian Embeds ![[...]]
    s = s.replace(/!\[\[([^\]]+)\]\]/g, (_, inner) => stash(buildEmbedHtml(inner)));

    // 4. Obsidian Wikilinks [[...]]
    s = s.replace(/\[\[([^\]]+)\]\]/g, (_, inner) => stash(buildWikilinkHtml(inner)));

    // 5. Standard Markdown Images ![alt](url)
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, alt, url) => {
      const cleanUrl = url.trim();
      if (/^https?:\/\//i.test(cleanUrl)) {
        return stash(`<img src="${escapeAttr(cleanUrl)}" alt="${escapeAttr(alt)}" loading="lazy" class="vault-embed-img">`);
      }
      if (!cleanUrl.includes('..') && !/^[a-z]+:/i.test(cleanUrl)) {
        const assetUrl = `/api/vault/asset?name=${encodeURIComponent(cleanUrl)}`;
        return stash(`<img src="${escapeAttr(assetUrl)}" alt="${escapeAttr(alt)}" loading="lazy" class="vault-embed-img">`);
      }
      return stash(escapeHtml(alt));
    });

    // 6. Standard Markdown Links [label](url) — strict http:/https: only
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (m, label, url) => {
      const cleanUrl = url.trim();
      if (!/^https?:\/\//i.test(cleanUrl)) {
        return stash(escapeHtml(label));
      }
      return stash(`<a href="${escapeAttr(cleanUrl)}" target="_blank" rel="noopener noreferrer" class="vault-ext-link">${escapeHtml(label)}</a>`);
    });

    // 7. Escape all remaining raw HTML characters
    s = escapeHtml(s);

    // 8. Inline emphasis & formatting on escaped text
    s = s.replace(/\*\*\*([^*\n]+?)\*\*\*/g, '<strong><em>$1</em></strong>');
    s = s.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[\s(])__([^_\n]+?)__(?=[\s).,!?:;]|$)/g, '$1<strong>$2</strong>');
    s = s.replace(/\*([^*\n]+?)\*/g, '<em>$1</em>');
    s = s.replace(/(^|[\s(])_([^_\n]+?)_(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~\n]+?)~~/g, '<del>$1</del>');
    s = s.replace(/==([^=\n]+?)==/g, '<mark class="vault-highlight">$1</mark>');

    // 9. Obsidian inline tags (#tag or #nested/tag)
    s = s.replace(/(^|[\s(])#([A-Za-z][A-Za-z0-9_/-]*)/g, '$1<span class="vault-tag">#$2</span>');

    // 10. Restore stashed tokens (loop to expand nested tokens, e.g. [`code`](url))
    for (let pass = 0; pass < 6 && s.includes('\u0000VT'); pass += 1) {
      s = s.replace(/\u0000VT(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] ?? '');
    }
    return s;
  }

  function renderEmbedCodeCard(codeText) {
    const props = {};
    for (const rawLine of String(codeText || '').split('\n')) {
      const m = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(rawLine.trim());
      if (m) {
        props[m[1].toLowerCase()] = m[2].trim().replace(/^["']|["']$/g, '');
      }
    }
    const url = props.url || '';
    const title = props.title || url || 'Embedded link';
    const desc = props.description || '';
    const validUrl = /^https?:\/\//i.test(url);
    if (!validUrl) {
      return `<div class="vault-code-block"><div class="vault-code-head"><span class="vault-code-lang">embed</span></div><pre><code>${escapeHtml(codeText)}</code></pre></div>`;
    }
    return `<a href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer" class="vault-link-card"><div class="vault-link-card-title">${escapeHtml(title)}</div>${desc ? `<div class="vault-link-card-desc">${escapeHtml(desc)}</div>` : ''}<div class="vault-link-card-url">${escapeHtml(url)}</div></a>`;
  }

  function isTableSeparatorLine(line) {
    const t = line.trim();
    if (!t.includes('|') || !t.includes('-')) return false;
    const cells = splitTableRow(t);
    if (cells.length === 0) return false;
    return cells.every((c) => /^:?-{1,}:?$/.test(c.trim()));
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

  function isDisplayMathBlockStart(trimmed) {
    if (!trimmed.startsWith('$$')) return false;
    if (trimmed === '$$') return true;
    if (/^\$\$.*\$\$$/.test(trimmed)) return true;
    return trimmed.indexOf('$$', 2) === -1;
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

  function renderFrontmatterHtml(fmLines) {
    const rows = [];
    for (const line of fmLines) {
      const m = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
      if (m) {
        rows.push(`<div class="vault-fm-row"><span class="vault-fm-key">${escapeHtml(m[1])}</span><span class="vault-fm-val">${escapeHtml(m[2])}</span></div>`);
      } else if (line.trim()) {
        rows.push(`<div class="vault-fm-row"><span class="vault-fm-key"></span><span class="vault-fm-val">${escapeHtml(line.trim())}</span></div>`);
      }
    }
    if (rows.length === 0) return '';
    return `<details class="vault-frontmatter"><summary class="vault-frontmatter-summary">Properties</summary><div class="vault-fm-grid">${rows.join('')}</div></details>`;
  }

  function renderBlocks(lines, lineOffset, slugCounts, extractedHeadings, wrapLiveBlocks = false) {
    const out = [];
    const emit = (html, startIdx, endIdx) => {
      if (!html) return;
      if (wrapLiveBlocks) {
        out.push(`<div class="vault-live-block" data-line-start="${lineOffset + startIdx}" data-line-end="${lineOffset + endIdx}">${html}</div>`);
      } else {
        out.push(html);
      }
    };
    let i = 0;

    // YAML Frontmatter only at document top (lineOffset === 0)
    if (lineOffset === 0 && lines.length >= 3 && lines[0].trim() === '---') {
      let endIdx = -1;
      for (let j = 1; j < lines.length; j += 1) {
        if (lines[j].trim() === '---' || lines[j].trim() === '...') {
          endIdx = j;
          break;
        }
      }
      if (endIdx > 0) {
        const fmHtml = renderFrontmatterHtml(lines.slice(1, endIdx));
        if (fmHtml) emit(fmHtml, 0, endIdx + 1);
        i = endIdx + 1;
      }
    }

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      // Blank line
      if (!trimmed) {
        i += 1;
        continue;
      }

      const blockStart = i;

      // Fenced code block ``` or ~~~
      const fenceMatch = /^(`{3,}|~{3,})\s*([^\s`]*)/.exec(trimmed);
      if (fenceMatch) {
        const fenceChar = fenceMatch[1][0];
        const fenceLen = fenceMatch[1].length;
        const lang = (fenceMatch[2] || '').toLowerCase();
        const codeLines = [];
        i += 1;
        while (i < lines.length) {
          const closeCheck = lines[i].trim();
          if (closeCheck.startsWith(fenceChar.repeat(fenceLen)) && closeCheck.replaceAll(fenceChar, '').trim() === '') {
            i += 1;
            break;
          }
          codeLines.push(lines[i]);
          i += 1;
        }
        const codeText = codeLines.join('\n');
        if (lang === 'embed') {
          emit(renderEmbedCodeCard(codeText), blockStart, i);
        } else {
          emit(
            `<div class="vault-code-block">` +
              `<div class="vault-code-head">` +
                `<span class="vault-code-lang">${escapeHtml(lang || 'text')}</span>` +
                `<button type="button" class="vault-code-copy" data-copy-code="1">Copy</button>` +
              `</div>` +
              `<pre><code>${escapeHtml(codeText)}</code></pre>` +
            `</div>`,
            blockStart,
            i,
          );
        }
        continue;
      }

      // Display LaTeX block $$...$$
      if (isDisplayMathBlockStart(trimmed)) {
        if (trimmed.length >= 4 && trimmed.endsWith('$$')) {
          const expr = trimmed.slice(2, -2);
          i += 1;
          emit(`<div class="vault-math-block">${renderKatexSafe(expr, true)}</div>`, blockStart, i);
          continue;
        }
        const mathLines = [];
        const restFirst = trimmed.slice(2).trim();
        if (restFirst) mathLines.push(restFirst);
        i += 1;
        while (i < lines.length) {
          const cur = lines[i].trim();
          if (cur === '$$') {
            i += 1;
            break;
          }
          if (cur.endsWith('$$')) {
            mathLines.push(cur.slice(0, -2));
            i += 1;
            break;
          }
          mathLines.push(lines[i]);
          i += 1;
        }
        emit(`<div class="vault-math-block">${renderKatexSafe(mathLines.join('\n'), true)}</div>`, blockStart, i);
        continue;
      }

      // Heading # .. ######
      const headMatch = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(trimmed);
      if (headMatch) {
        const level = headMatch[1].length;
        const rawText = headMatch[2];
        const baseSlug = slugifyHeading(rawText);
        const count = (slugCounts.get(baseSlug) || 0) + 1;
        slugCounts.set(baseSlug, count);
        const finalSlug = count === 1 ? baseSlug : `${baseSlug}-${count}`;
        if (extractedHeadings) {
          extractedHeadings.push({ level, text: rawText, slug: finalSlug });
        }
        i += 1;
        emit(`<h${level} id="h-${escapeAttr(finalSlug)}" class="vault-h vault-h${level}">${renderInline(rawText)}</h${level}>`, blockStart, i);
        continue;
      }

      // Horizontal rule
      if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
        i += 1;
        emit('<hr class="vault-hr">', blockStart, i);
        continue;
      }

      // Blockquote or Obsidian Callout
      if (trimmed.startsWith('>')) {
        const quoteLines = [];
        const quoteStart = i;
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i += 1;
        }
        const firstLine = quoteLines[0] || '';
        const calloutMatch = /^\[!([a-zA-Z0-9_-]+)\]([+-])?(?:\s+(.*))?$/.exec(firstLine.trim());
        if (calloutMatch) {
          const rawType = calloutMatch[1];
          const fold = calloutMatch[2] || '';
          const customTitle = (calloutMatch[3] || '').trim();
          const titleText = customTitle || (rawType.charAt(0).toUpperCase() + rawType.slice(1).toLowerCase());
          const cat = calloutCategory(rawType);
          const bodyHtml = renderBlocks(quoteLines.slice(1), lineOffset + quoteStart + 1, slugCounts, null, false);
          const iconSvg = calloutIconSvg(cat);

          if (fold === '+' || fold === '-') {
            const openAttr = fold === '+' ? ' open' : '';
            emit(
              `<details class="vault-callout vault-callout-${escapeAttr(cat)}"${openAttr}>` +
                `<summary class="vault-callout-title">${iconSvg}<span>${renderInline(titleText)}</span>` +
                  `<svg class="vault-callout-chev" aria-hidden="true" viewBox="0 0 24 24" width="14" height="14"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>` +
                `</summary>` +
                `<div class="vault-callout-body">${bodyHtml}</div>` +
              `</details>`,
              blockStart,
              i,
            );
          } else {
            emit(
              `<div class="vault-callout vault-callout-${escapeAttr(cat)}">` +
                `<div class="vault-callout-title">${iconSvg}<span>${renderInline(titleText)}</span></div>` +
                (bodyHtml ? `<div class="vault-callout-body">${bodyHtml}</div>` : '') +
              `</div>`,
              blockStart,
              i,
            );
          }
        } else {
          const innerHtml = renderBlocks(quoteLines, lineOffset + quoteStart, slugCounts, null, false);
          emit(`<blockquote class="vault-blockquote">${innerHtml}</blockquote>`, blockStart, i);
        }
        continue;
      }

      // GFM Table
      if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
        const headers = splitTableRow(lines[i]);
        const aligns = parseAlignments(lines[i + 1]);
        i += 2;
        const bodyRows = [];
        while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
          bodyRows.push(splitTableRow(lines[i]));
          i += 1;
        }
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
        emit(
          `<div class="vault-table-wrap" tabindex="0" role="region" aria-label="Table">` +
            `<table class="vault-table"><thead><tr>${thHtml}</tr></thead><tbody>${trHtml}</tbody></table>` +
          `</div>`,
          blockStart,
          i,
        );
        continue;
      }

      // Lists (nested UL / OL + interactive checkboxes)
      const listMatch = /^(\s*)(?:([-*+])|(\d+[.)]))\s+(.*)$/.exec(line);
      if (listMatch) {
        const listItems = [];
        while (i < lines.length) {
          const lm = /^(\s*)(?:([-*+])|(\d+[.)]))\s+(.*)$/.exec(lines[i]);
          if (!lm) break;
          const indent = lm[1].replace(/\t/g, '  ').length;
          const ordered = Boolean(lm[3]);
          let content = lm[4];
          let taskState = null;
          const taskM = /^\[( |x|X)\]\s+(.*)$/.exec(content);
          if (taskM) {
            taskState = taskM[1].toLowerCase() === 'x';
            content = taskM[2];
          }
          listItems.push({
            indent,
            ordered,
            taskState,
            content,
            sourceLine: lineOffset + i,
          });
          i += 1;
        }
        emit(renderNestedList(listItems), blockStart, i);
        continue;
      }

      // Paragraph (collect consecutive plain lines)
      const paraLines = [];
      while (i < lines.length) {
        const cur = lines[i];
        const ct = cur.trim();
        if (!ct) break;
        if (/^(`{3,}|~{3,})/.test(ct)) break;
        if (isDisplayMathBlockStart(ct)) break;
        if (/^#{1,6}\s+/.test(ct)) break;
        if (/^(?:[-*_]\s*){3,}$/.test(ct)) break;
        if (ct.startsWith('>')) break;
        if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(cur)) break;
        if (ct.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) break;
        paraLines.push(cur);
        i += 1;
      }
      if (paraLines.length > 0) {
        emit(`<p>${paraLines.map((pl) => renderInline(pl)).join('<br>')}</p>`, blockStart, i);
      } else {
        i += 1;
      }
    }

    return out.join('\n');
  }

  function renderNestedList(items) {
    if (!items.length) return '';
    let html = '';
    const stack = []; // { tag: 'ul'|'ol', indent: number }

    const openList = (ordered, indent) => {
      const tag = ordered ? 'ol' : 'ul';
      html += `<${tag} class="vault-list">`;
      stack.push({ tag, indent });
    };

    const closeList = () => {
      const top = stack.pop();
      if (top) html += `</${top.tag}>`;
    };

    for (let idx = 0; idx < items.length; idx += 1) {
      const it = items[idx];
      if (stack.length === 0) {
        openList(it.ordered, it.indent);
      } else {
        const top = stack[stack.length - 1];
        if (it.indent > top.indent + 1) {
          openList(it.ordered, it.indent);
        } else {
          while (stack.length > 1 && it.indent < stack[stack.length - 1].indent - 1) {
            html += '</li>';
            closeList();
          }
          if (stack[stack.length - 1].tag !== (it.ordered ? 'ol' : 'ul')) {
            html += '</li>';
            closeList();
            openList(it.ordered, it.indent);
          } else {
            html += '</li>';
          }
        }
      }

      if (it.taskState !== null) {
        const checked = it.taskState ? ' checked' : '';
        const doneCls = it.taskState ? ' is-done' : '';
        html += `<li class="vault-task-item${doneCls}"><label class="vault-task-label"><input type="checkbox" class="vault-task-checkbox" data-source-line="${it.sourceLine}"${checked}><span>${renderInline(it.content)}</span></label>`;
      } else {
        html += `<li>${renderInline(it.content)}`;
      }
    }

    while (stack.length > 0) {
      html += '</li>';
      closeList();
    }
    return html;
  }

  function renderMarkdownDocument(mdText) {
    const lines = String(mdText || '').replace(/\r\n/g, '\n').split('\n');
    const slugCounts = new Map();
    const extractedHeadings = [];
    const html = renderBlocks(lines, 0, slugCounts, extractedHeadings, true);
    return { html, extractedHeadings };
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
    } catch (err) {
      if (!silent) showVaultToast(`Could not load vault tree: ${err.message}`, true);
    }
  }

  function clearActiveNoteState() {
    if (vState.saveTimer) {
      clearTimeout(vState.saveTimer);
      vState.saveTimer = null;
    }
    if (vState.previewTimer) {
      clearTimeout(vState.previewTimer);
      vState.previewTimer = null;
    }
    vState.activePath = '';
    vState.activeKind = '';
    vState.currentNote = null;
    vState.content = '';
    vState.dirty = false;
    saveLastNote('');
    const editor = $('vault-editor');
    if (editor) editor.value = '';
    const reader = $('vault-reader');
    if (reader) reader.innerHTML = '';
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

    if (!isExternalReload && vState.previewTimer) {
      clearTimeout(vState.previewTimer);
      vState.previewTimer = null;
    }

    const reqSeq = ++vState.openSeq;

    try {
      const data = await vaultApi(`/api/vault/note?path=${encodeURIComponent(cleanPath)}`);
      if (reqSeq !== vState.openSeq) return;

      const editor = $('vault-editor');
      if (isExternalReload) {
        if (vState.activePath !== cleanPath || vState.activeKind !== 'note') return;
        if (vState.dirty || vState.saving || (editor && document.activeElement === editor)) return;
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

      const incomingContent = data.content || '';
      if (isExternalReload && incomingContent === vState.content) {
        vState.currentNote = data;
        renderInspectorOnly(vState.extractedHeadings || []);
        return;
      }

      const rp = $('vault-reading-pane');
      const prevScrollTop = preserveScroll && rp ? rp.scrollTop : 0;

      if (vState.previewTimer) {
        clearTimeout(vState.previewTimer);
        vState.previewTimer = null;
      }

      vState.activePath = data.path || cleanPath;
      vState.activeKind = 'note';
      vState.currentNote = data;
      vState.content = incomingContent;
      vState.dirty = false;
      saveLastNote(vState.activePath);
      expandAncestors(vState.activePath);

      if (editor) editor.value = vState.content;

      updateSaveStatus('Saved');
      renderWorkspaceVisibility();
      renderBreadcrumb();
      renderReaderAndInspector();
      renderTree();

      if (headingAnchor) {
        requestAnimationFrame(() => scrollToHeading(headingAnchor));
      } else if (preserveScroll && rp) {
        rp.scrollTop = prevScrollTop;
      } else if (rp) {
        rp.scrollTop = 0;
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
    if (vState.previewTimer) {
      clearTimeout(vState.previewTimer);
      vState.previewTimer = null;
    }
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
    const contentToSave = $('vault-editor')?.value ?? vState.content;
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
        // Only clear dirty if user hasn't typed more while saving
        if (($('vault-editor')?.value ?? '') === contentToSave) {
          vState.dirty = false;
          updateSaveStatus('Saved');
        } else {
          updateSaveStatus('Unsaved');
        }
        renderInspectorOnly(vState.extractedHeadings || []);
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

  function updateSaveStatus(text) {
    const el = $('vault-save-status');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('is-dirty', text === 'Unsaved' || text === 'Save failed');
  }

  // =========================================================================
  // Workspace Rendering (Mode, Breadcrumb, Reader, Inspector)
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

    if (eff === 'live') {
      vState.liveEdit = null;
      renderReaderAndInspector();
    } else {
      vState.liveEdit = null;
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

  function renderReaderAndInspector() {
    const reader = $('vault-reader');
    if (!reader || vState.activeKind !== 'note') return;

    const text = $('vault-editor')?.value ?? vState.content;
    const { html, extractedHeadings } = renderMarkdownDocument(text);
    vState.extractedHeadings = extractedHeadings;

    reader.innerHTML = (html || '<p class="vault-reader-empty">Empty note. Click anywhere here to start writing.</p>') +
      '<div class="vault-live-append" data-live-append="1" title="Click to add text"></div>';
    renderInspectorOnly(extractedHeadings);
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
            if (effectiveMode() === 'source') setMode('live');
            requestAnimationFrame(() => scrollToHeading(h.slug || h.text));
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
    const reader = $('vault-reader');
    if (!reader || !headingOrSlug) return;
    const slug = slugifyHeading(headingOrSlug);
    let targetEl = document.getElementById(`h-${slug}`);
    if (!targetEl) {
      const lower = String(headingOrSlug).trim().toLowerCase();
      for (const h of reader.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
        if (h.textContent.trim().toLowerCase() === lower || h.id === `h-${lower}`) {
          targetEl = h;
          break;
        }
      }
    }
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      targetEl.classList.add('is-heading-flash');
      setTimeout(() => targetEl.classList.remove('is-heading-flash'), 1100);
    }
  }

  // =========================================================================
  // Interactive Checkboxes & Reader Click Delegation
  // =========================================================================

  function toggleTaskLine(lineIdx, checked) {
    const editor = $('vault-editor');
    if (!editor || vState.activeKind !== 'note') return;
    const lines = editor.value.replace(/\r\n/g, '\n').split('\n');
    if (lineIdx < 0 || lineIdx >= lines.length) return;
    const orig = lines[lineIdx];
    const next = checked
      ? orig.replace(/^((?:\s*>\s*)*\s*(?:[-*+]|\d+[.)])\s+)\[ \]/, '$1[x]')
      : orig.replace(/^((?:\s*>\s*)*\s*(?:[-*+]|\d+[.)])\s+)\[[xX]\]/, '$1[ ]');
    if (next === orig) return;
    lines[lineIdx] = next;
    editor.value = lines.join('\n');
    vState.content = editor.value;
    renderReaderAndInspector();
    scheduleAutosave();
  }

  function handleReaderClick(e) {
    // 1. Copy code button
    const copyBtn = e.target.closest('[data-copy-code]');
    if (copyBtn) {
      const codeEl = copyBtn.closest('.vault-code-block')?.querySelector('pre code');
      if (codeEl && navigator.clipboard) {
        navigator.clipboard.writeText(codeEl.textContent || '').then(() => {
          copyBtn.textContent = 'Copied';
          setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1400);
        }).catch(() => {});
      }
      return;
    }

    // 2. Wikilink click
    const wlBtn = e.target.closest('.vault-wikilink');
    if (wlBtn) {
      const target = wlBtn.dataset.wlTarget || '';
      const heading = wlBtn.dataset.wlHeading || '';
      const rel = wlBtn.dataset.wlRel || '';
      const exists = wlBtn.dataset.wlExists === '1';

      // Same-note heading link
      if (!target && heading) {
        scrollToHeading(heading);
        return;
      }
      if (exists && rel) {
        openNote(rel, heading);
        return;
      }
      const fallbackRel = resolveWikilinkInTree(target);
      if (fallbackRel) {
        openNote(fallbackRel, heading);
        return;
      }
      // Offer to create missing note
      if (target) {
        const defaultName = target.toLowerCase().endsWith('.md') ? target : `${target}.md`;
        openCreateDialog('file', defaultName);
      }
      return;
    }

    // 3. Do not hijack interactive elements or active text selections
    if (e.target.closest('a, input, button, summary, textarea, .vault-live-textarea')) return;
    if (window.getSelection && window.getSelection().toString().length > 0) return;

    // 4. Live Preview: click any rendered block (or empty bottom space) to edit inline
    if (effectiveMode() !== 'live' || vState.activeKind !== 'note' || !vState.activePath) return;

    const blockEl = e.target.closest('.vault-live-block');
    if (blockEl) {
      openLiveBlockEditor(blockEl, false);
      return;
    }
    if (e.target.closest('.vault-live-append, .vault-reader-empty')) {
      openLiveAppendEditor();
    }
  }

  function autoSizeTextarea(ta) {
    ta.style.height = 'auto';
    ta.style.height = `${Math.max(28, ta.scrollHeight)}px`;
  }

  function commitLiveBlockEditor(rerender = true) {
    const cur = vState.liveEdit;
    if (!cur) return;
    vState.liveEdit = null;
    if (rerender && effectiveMode() === 'live' && vState.activeKind === 'note') {
      const rp = $('vault-reading-pane');
      const prevScroll = rp ? rp.scrollTop : 0;
      renderReaderAndInspector();
      if (rp) rp.scrollTop = prevScroll;
    }
  }

  function spliceEditorLines(start, end, replacementText, isAppend) {
    const editor = $('vault-editor');
    if (!editor) return { start, end };
    const raw = editor.value.replace(/\r\n/g, '\n');
    const newLines = replacementText.replace(/\r\n/g, '\n').split('\n');
    if (isAppend) {
      const trimmedExisting = raw.replace(/\n+$/, '');
      const joined = trimmedExisting ? `${trimmedExisting}\n\n${newLines.join('\n')}` : newLines.join('\n');
      editor.value = joined;
      vState.content = joined;
      const all = joined.split('\n');
      return { start: Math.max(0, all.length - newLines.length), end: all.length };
    }
    const lines = raw.split('\n');
    const safeStart = Math.max(0, Math.min(start, lines.length));
    const safeEnd = Math.max(safeStart, Math.min(end, lines.length));
    lines.splice(safeStart, safeEnd - safeStart, ...newLines);
    const joined = lines.join('\n');
    editor.value = joined;
    vState.content = joined;
    return { start: safeStart, end: safeStart + newLines.length };
  }

  function attachLiveTextareaEvents(ta, liveCtx) {
    autoSizeTextarea(ta);
    ta.addEventListener('input', () => {
      autoSizeTextarea(ta);
      const updated = spliceEditorLines(liveCtx.start, liveCtx.end, ta.value, liveCtx.isAppend);
      liveCtx.start = updated.start;
      liveCtx.end = updated.end;
      liveCtx.isAppend = false;
      vState.dirty = true;
      updateSaveStatus('Unsaved');
      scheduleAutosave();
    });

    ta.addEventListener('keydown', (e) => {
      const mod = e.metaKey || e.ctrlKey;
      const plainMod = mod && !e.altKey && !e.shiftKey;
      if (e.key === 'Escape') {
        e.preventDefault();
        commitLiveBlockEditor(true);
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        const s = ta.selectionStart;
        const en = ta.selectionEnd;
        ta.value = `${ta.value.slice(0, s)}  ${ta.value.slice(en)}`;
        ta.selectionStart = ta.selectionEnd = s + 2;
        ta.dispatchEvent(new Event('input'));
        return;
      }
      if (plainMod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveCurrentNote({ silent: false });
        return;
      }
      if (plainMod && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        wrapEditorSelection(ta, '**', '**');
        return;
      }
      if (plainMod && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        wrapEditorSelection(ta, '*', '*');
        return;
      }
      if (e.key === 'ArrowUp' && !e.shiftKey && !mod && !e.altKey) {
        const beforeCaret = ta.value.slice(0, ta.selectionStart);
        if (!beforeCaret.includes('\n')) {
          const allBlocks = Array.from(document.querySelectorAll('#vault-reader .vault-live-block'));
          const idx = allBlocks.indexOf(liveCtx.blockEl);
          if (idx > 0) {
            e.preventDefault();
            const prevStart = Number(allBlocks[idx - 1].dataset.lineStart);
            commitLiveBlockEditor(true);
            const target = document.querySelector(`#vault-reader .vault-live-block[data-line-start="${prevStart}"]`);
            if (target) openLiveBlockEditor(target, true);
          }
        }
        return;
      }
      if (e.key === 'ArrowDown' && !e.shiftKey && !mod && !e.altKey) {
        const afterCaret = ta.value.slice(ta.selectionEnd);
        if (!afterCaret.includes('\n')) {
          const allBlocks = Array.from(document.querySelectorAll('#vault-reader .vault-live-block'));
          const idx = allBlocks.indexOf(liveCtx.blockEl);
          if (idx >= 0 && idx + 1 < allBlocks.length) {
            e.preventDefault();
            const nextStart = Number(allBlocks[idx + 1].dataset.lineStart);
            commitLiveBlockEditor(true);
            const target = document.querySelector(`#vault-reader .vault-live-block[data-line-start="${nextStart}"]`);
            if (target) openLiveBlockEditor(target, false);
          }
        }
      }
    });

    ta.addEventListener('blur', () => {
      setTimeout(() => {
        if (vState.liveEdit === liveCtx && document.activeElement !== ta) {
          commitLiveBlockEditor(true);
        }
      }, 120);
    });
  }

  function openLiveBlockEditor(blockEl, caretAtEnd = false) {
    if (!blockEl) return;
    if (vState.liveEdit && vState.liveEdit.blockEl === blockEl) return;
    if (vState.liveEdit) {
      const targetStart = Number(blockEl.dataset.lineStart);
      commitLiveBlockEditor(true);
      blockEl = document.querySelector(`#vault-reader .vault-live-block[data-line-start="${targetStart}"]`);
      if (!blockEl) return;
    }

    const editor = $('vault-editor');
    if (!editor) return;
    const start = Number(blockEl.dataset.lineStart);
    const end = Number(blockEl.dataset.lineEnd);
    if (!Number.isInteger(start) || !Number.isInteger(end)) return;

    const lines = editor.value.replace(/\r\n/g, '\n').split('\n');
    const blockText = lines.slice(start, end).join('\n');

    blockEl.classList.add('is-editing');
    blockEl.innerHTML = '';
    const ta = document.createElement('textarea');
    ta.className = 'vault-live-textarea';
    ta.setAttribute('aria-label', 'Edit Markdown block');
    ta.spellcheck = true;
    ta.value = blockText;
    blockEl.appendChild(ta);

    const liveCtx = { start, end, isAppend: false, blockEl, textarea: ta };
    vState.liveEdit = liveCtx;
    attachLiveTextareaEvents(ta, liveCtx);
    ta.focus();
    const pos = caretAtEnd ? ta.value.length : ta.value.length;
    ta.selectionStart = ta.selectionEnd = caretAtEnd ? pos : 0;
    autoSizeTextarea(ta);
  }

  function openLiveAppendEditor() {
    if (vState.liveEdit) commitLiveBlockEditor(true);
    const reader = $('vault-reader');
    const appendEl = reader?.querySelector('.vault-live-append');
    if (!reader || !appendEl) return;
    const emptyEl = reader.querySelector('.vault-reader-empty');
    if (emptyEl) emptyEl.remove();

    const blockEl = document.createElement('div');
    blockEl.className = 'vault-live-block is-editing';
    const ta = document.createElement('textarea');
    ta.className = 'vault-live-textarea';
    ta.setAttribute('aria-label', 'Add Markdown block');
    ta.placeholder = 'Write Markdown...';
    ta.spellcheck = true;
    ta.value = '';
    blockEl.appendChild(ta);
    reader.insertBefore(blockEl, appendEl);

    const liveCtx = { start: 0, end: 0, isAppend: true, blockEl, textarea: ta };
    vState.liveEdit = liveCtx;
    attachLiveTextareaEvents(ta, liveCtx);
    ta.focus();
    autoSizeTextarea(ta);
  }

  function handleReaderChange(e) {
    const cb = e.target.closest('.vault-task-checkbox');
    if (!cb) return;
    const lineIdx = Number(cb.dataset.sourceLine);
    if (Number.isInteger(lineIdx)) {
      toggleTaskLine(lineIdx, cb.checked);
    }
  }

  // =========================================================================
  // Editor Shortcuts & [[ Wikilink Autocomplete
  // =========================================================================

  function wrapEditorSelection(editor, before, after) {
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const val = editor.value;
    const selected = val.slice(start, end);
    const replacement = `${before}${selected}${after}`;
    editor.setRangeText(replacement, start, end, 'select');
    if (!selected) {
      editor.setSelectionRange(start + before.length, start + before.length);
    } else {
      editor.setSelectionRange(start + before.length, end + before.length);
    }
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function hideWikilinkMenu() {
    vState.wlMenuOpen = false;
    vState.wlStartIdx = -1;
    vState.wlItems = [];
    vState.wlSelectedIdx = 0;
    const menu = $('vault-wikilink-menu');
    if (menu) menu.hidden = true;
  }

  function updateWikilinkAutocomplete(editor) {
    const pos = editor.selectionStart;
    if (pos !== editor.selectionEnd) {
      hideWikilinkMenu();
      return;
    }
    const textBefore = editor.value.slice(0, pos);
    const lineStart = textBefore.lastIndexOf('\n') + 1;
    const linePrefix = textBefore.slice(lineStart);
    const match = /\[\[([^\]\n]*)$/.exec(linePrefix);
    if (!match) {
      hideWikilinkMenu();
      return;
    }
    const query = match[1].trim().toLowerCase();
    vState.wlStartIdx = lineStart + match.index;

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
    const editor = $('vault-editor');
    const item = vState.wlItems[idx];
    if (!editor || !item || vState.wlStartIdx < 0) {
      hideWikilinkMenu();
      return;
    }
    const pos = editor.selectionStart;
    const after = editor.value.slice(pos, pos + 2);
    const endReplace = after === ']]' ? pos + 2 : pos;
    const insertText = `[[${item.base}]]`;
    editor.setRangeText(insertText, vState.wlStartIdx, endReplace, 'end');
    hideWikilinkMenu();
    editor.focus();
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function handleEditorKeydown(e) {
    const editor = e.currentTarget;

    if (vState.wlMenuOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        vState.wlSelectedIdx = (vState.wlSelectedIdx + 1) % vState.wlItems.length;
        renderWikilinkMenu();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        vState.wlSelectedIdx = (vState.wlSelectedIdx - 1 + vState.wlItems.length) % vState.wlItems.length;
        renderWikilinkMenu();
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        insertWikilinkSuggestion(vState.wlSelectedIdx);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        hideWikilinkMenu();
        return;
      }
    }

    const mod = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveCurrentNote({ silent: false });
      return;
    }
    if (mod && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      wrapEditorSelection(editor, '**', '**');
      return;
    }
    if (mod && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      wrapEditorSelection(editor, '*', '*');
      return;
    }
    if (e.key === 'Tab' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      editor.setRangeText('  ', start, end, 'end');
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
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
    // Subsequence fuzzy match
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
        setMode('live');
        requestAnimationFrame(() => $('vault-editor')?.focus());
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

    // Mode switch
    for (const modeBtn of document.querySelectorAll('[data-vault-mode]')) {
      modeBtn.addEventListener('click', () => setMode(modeBtn.dataset.vaultMode));
    }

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

    // Editor
    const editor = $('vault-editor');
    if (editor) {
      editor.addEventListener('input', () => {
        vState.content = editor.value;
        scheduleAutosave();
        updateWikilinkAutocomplete(editor);
        if (effectiveMode() === 'split') {
          if (vState.previewTimer) clearTimeout(vState.previewTimer);
          vState.previewTimer = setTimeout(() => renderReaderAndInspector(), 120);
        }
      });
      editor.addEventListener('keydown', handleEditorKeydown);
      editor.addEventListener('click', () => updateWikilinkAutocomplete(editor));
      editor.addEventListener('blur', () => setTimeout(hideWikilinkMenu, 140));
    }

    // Reader
    const reader = $('vault-reader');
    if (reader) {
      reader.addEventListener('click', handleReaderClick);
      reader.addEventListener('change', handleReaderChange);
    }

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
      applyModeUI();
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
      const activeEl = document.activeElement;
      const isTyping = (activeEl && (activeEl.id === 'vault-editor' || activeEl.classList.contains('vault-live-textarea'))) || Boolean(vState.liveEdit);
      if (vState.activePath && vState.activeKind === 'note' && !vState.dirty && !vState.saving && !isTyping) {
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

// ==UserScript==
// @name         Edit score
// @namespace    mstjk.online
// @version      1.0.0
// @description  Edit score, kills, level, and time on the diep.io death screen
// @match        https://diep.io/*
// @match        https://www.diep.io/*
// @match        https://mobile.diep.io/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  const STORAGE_KEY = 'mstjk_editscore_v1';
  const ESC_WINDOW_MS = 420;
  const FIELD_KEYS = ['score', 'kills', 'level', 'time'];
  const FIELD_IDS = {
    score: 'game-over-stats-player-score',
    kills: 'game-over-stats-kills',
    level: 'game-over-stats-player-level',
    time: 'game-over-stats-time-alive',
  };
  const LABEL_HINTS = {
    score: ['score', 'punkte', 'puntos', 'pontos', '점수', '分数', 'очки'],
    kills: ['kill', 'baja', 'abate', '처치', '킬', '击杀', 'убий'],
    level: ['level', 'nivel', 'nível', '레벨', '等级', 'уров'],
    time: ['time', 'zeit', 'tiempo', 'tempo', '시간', '时间', 'врем'],
  };

  const defaults = {
    enabled: true,
    autoFormat: true,
    theme: 'light',
    values: {
      score: '',
      kills: '',
      level: '',
      time: '',
    },
  };

  const state = loadState();
  const originals = new WeakMap();
  const applied = new WeakMap();

  let panelVisible = false;
  let lastEscAt = 0;
  let isApplying = false;
  let scheduled = false;
  let hostEl = null;
  let shadowRoot = null;
  let ui = null;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredCloneSafe(defaults);
      const parsed = JSON.parse(raw);
      return {
        enabled: parsed.enabled !== false,
        autoFormat: parsed.autoFormat !== false,
        theme: parsed.theme === 'dark' ? 'dark' : 'light',
        values: {
          score: typeof parsed.values?.score === 'string' ? parsed.values.score : '',
          kills: typeof parsed.values?.kills === 'string' ? parsed.values.kills : '',
          level: typeof parsed.values?.level === 'string' ? parsed.values.level : '',
          time: typeof parsed.values?.time === 'string' ? parsed.values.time : '',
        },
      };
    } catch {
      return structuredCloneSafe(defaults);
    }
  }

  function structuredCloneSafe(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {}
  }

  function formatDiepTime(ms) {
    if (!Number.isFinite(ms) || ms < 1000) return '0s';
    if (ms < 60000) return Math.floor(ms / 1000) + 's';
    if (ms < 3600000) return Math.floor(ms / 60000) + 'm ' + Math.floor((ms / 1000) % 60) + 's';
    if (ms < 86400000) return Math.floor(ms / 3600000) + 'h ' + Math.floor((ms / 60000) % 60) + 'm';
    return Math.floor(ms / 86400000) + 'd ' + Math.floor((ms / 3600000) % 24) + 'h';
  }

  function formatNumber(raw) {
    const clean = raw.trim();
    if (!state.autoFormat || !/^\d+$/.test(clean)) return clean;
    try {
      return new Intl.NumberFormat(document.documentElement.lang || undefined).format(Number(clean));
    } catch {
      return Number(clean).toLocaleString();
    }
  }

  function formatFieldValue(key, raw) {
    const text = String(raw || '').trim();
    if (!text) return '';
    if (key === 'score' || key === 'kills') return formatNumber(text);
    if (key === 'level') {
      if (!state.autoFormat || !/^\d+$/.test(text)) return text;
      return String(Number(text));
    }
    if (key === 'time') {
      if (!state.autoFormat) return text;
      if (/^\d+$/.test(text)) return formatDiepTime(Number(text) * 1000);
      const clock = text.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
      if (clock) {
        const a = Number(clock[1]);
        const b = Number(clock[2]);
        const c = clock[3] != null ? Number(clock[3]) : null;
        const seconds = c != null ? a * 3600 + b * 60 + c : a * 60 + b;
        return formatDiepTime(seconds * 1000);
      }
      return text;
    }
    return text;
  }

  function findStatElements() {
    const found = { score: null, kills: null, level: null, time: null };
    for (const key of FIELD_KEYS) {
      found[key] = document.getElementById(FIELD_IDS[key]);
    }
    if (found.score && found.kills && found.level && found.time) return found;

    const screen = document.getElementById('game-over-screen') || document;
    const rows = Array.from(screen.querySelectorAll('.game-details .game-detail'));
    rows.forEach((row, index) => {
      const valueEl = row.querySelector('.value');
      if (!valueEl) return;
      const labelText = (row.querySelector('.label')?.textContent || '').trim().toLowerCase();
      let matchedKey = null;
      for (const key of FIELD_KEYS) {
        if (!found[key] && LABEL_HINTS[key].some((hint) => labelText.includes(hint))) {
          matchedKey = key;
          break;
        }
      }
      if (!matchedKey && index < FIELD_KEYS.length && !found[FIELD_KEYS[index]]) {
        matchedKey = FIELD_KEYS[index];
      }
      if (matchedKey) found[matchedKey] = valueEl;
    });

    return found;
  }

  function isDeathScreenActive() {
    const screen = document.getElementById('game-over-screen');
    if (screen) {
      if (screen.classList.contains('active')) return true;
      const style = window.getComputedStyle(screen);
      if (style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0) {
        return true;
      }
      return false;
    }
    const els = findStatElements();
    return Boolean(els.score && els.score.offsetParent !== null);
  }

  function syncOriginal(el) {
    if (!el) return '';
    const current = el.textContent ?? '';
    const lastApplied = applied.get(el);
    if (!originals.has(el) || (lastApplied !== undefined && current !== lastApplied)) {
      originals.set(el, current);
      applied.delete(el);
    }
    return originals.get(el) ?? '';
  }

  function applyOverrides() {
    if (isApplying) return;
    isApplying = true;
    try {
      const els = findStatElements();
      for (const key of FIELD_KEYS) {
        const el = els[key];
        if (!el) continue;
        const originalText = syncOriginal(el);
        const formatted = state.enabled ? formatFieldValue(key, state.values[key]) : '';
        if (formatted) {
          if (el.textContent !== formatted) el.textContent = formatted;
          applied.set(el, formatted);
        } else if (applied.has(el)) {
          if (el.textContent !== originalText) el.textContent = originalText;
          applied.delete(el);
        }
      }
      updateUiStatus(els);
    } finally {
      isApplying = false;
    }
  }

  function scheduleApply() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      applyOverrides();
    });
  }

  function updateUiStatus(els) {
    if (!ui) return;
    const active = isDeathScreenActive();
    ui.statusDot.classList.toggle('active', active);
    ui.statusText.textContent = active ? 'Death screen active' : 'Waiting for death screen';

    const placeholders = {
      score: '75',
      kills: '0',
      level: '45',
      time: '6s or 12:30',
    };
    for (const key of FIELD_KEYS) {
      const el = els && els[key];
      const orig = el ? originals.get(el) : '';
      ui.inputs[key].placeholder = orig ? orig : placeholders[key];
    }
  }

  function setVisible(next) {
    panelVisible = Boolean(next);
    if (!ui) buildUi();
    ui.panel.hidden = !panelVisible;
    if (panelVisible) {
      applyOverrides();
      ui.inputs.score.focus();
      ui.inputs.score.select();
    }
  }

  function resetAll() {
    for (const key of FIELD_KEYS) {
      state.values[key] = '';
      if (ui) ui.inputs[key].value = '';
    }
    saveState();
    applyOverrides();
  }

  function readCurrentValues() {
    const els = findStatElements();
    for (const key of FIELD_KEYS) {
      const el = els[key];
      if (!el) continue;
      const orig = syncOriginal(el);
      state.values[key] = orig;
      if (ui) ui.inputs[key].value = orig;
    }
    saveState();
    applyOverrides();
  }

  function applyTheme() {
    if (!ui) return;
    ui.panel.setAttribute('data-theme', state.theme);
  }

  function buildUi() {
    if (hostEl) return;
    hostEl = document.createElement('div');
    hostEl.id = 'mstjk-editscore-host';
    hostEl.style.position = 'fixed';
    hostEl.style.inset = '0';
    hostEl.style.pointerEvents = 'none';
    hostEl.style.zIndex = '2147483647';
    shadowRoot = hostEl.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host {
        all: initial;
      }
      .panel {
        --bg: #ffffff;
        --bg-subtle: #f6f7f9;
        --bg-input: #ffffff;
        --border: #e4e7ec;
        --border-strong: #cdd4df;
        --text: #111318;
        --text-secondary: #343b48;
        --text-muted: #5a6373;
        --text-dim: #7b8494;
        --accent: #00b2e1;
        --accent-strong: #008eb4;
        --accent-bg: rgba(0, 178, 225, 0.1);
        --ok: #16a34a;
        --warn: #d97706;
        --shadow: 0 16px 38px -14px rgba(16, 24, 40, 0.24), 0 2px 6px rgba(16, 24, 40, 0.06);
        position: fixed;
        top: 24px;
        right: 24px;
        width: 316px;
        background: var(--bg);
        color: var(--text);
        border: 1px solid var(--border);
        border-radius: 11px;
        box-shadow: var(--shadow);
        pointer-events: auto;
        font-family: "Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        font-size: 13px;
        line-height: 1.45;
        overflow: hidden;
        box-sizing: border-box;
      }
      .panel[hidden] {
        display: none;
      }
      .panel[data-theme="dark"] {
        --bg: #181b21;
        --bg-subtle: #14171d;
        --bg-input: #111317;
        --border: #262c36;
        --border-strong: #394252;
        --text: #eef1f6;
        --text-secondary: #cfd6e2;
        --text-muted: #94a0b4;
        --text-dim: #697487;
        --accent: #18c0ec;
        --accent-strong: #00b2e1;
        --accent-bg: rgba(0, 178, 225, 0.14);
        --ok: #22c55e;
        --warn: #eab308;
        --shadow: 0 18px 42px -14px rgba(0, 0, 0, 0.65);
      }
      *, *::before, *::after {
        box-sizing: border-box;
      }
      .head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 12px 14px;
        background: var(--bg-subtle);
        border-bottom: 1px solid var(--border);
        cursor: move;
        user-select: none;
      }
      .head-left {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
      }
      .title {
        font-size: 13.5px;
        font-weight: 600;
        letter-spacing: -0.015em;
        color: var(--text);
      }
      .head-actions {
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .icon-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 26px;
        height: 26px;
        padding: 0;
        border: 1px solid var(--border);
        border-radius: 6px;
        background: var(--bg);
        color: var(--text-muted);
        cursor: pointer;
        font-family: inherit;
        font-size: 13px;
        transition: border-color 110ms ease, color 110ms ease, background-color 110ms ease;
      }
      .panel[data-theme="light"] .icon-sun {
        display: none;
      }
      .panel[data-theme="dark"] .icon-moon {
        display: none;
      }
      .icon-btn:hover {
        border-color: var(--border-strong);
        color: var(--text);
        background: var(--bg-subtle);
      }
      .status-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 9px 14px;
        border-bottom: 1px solid var(--border);
        font-size: 12px;
        color: var(--text-muted);
      }
      .status-left {
        display: flex;
        align-items: center;
        gap: 7px;
      }
      .status-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: var(--warn);
        flex-shrink: 0;
      }
      .status-dot.active {
        background: var(--ok);
      }
      .shortcut-tag {
        font-family: "Geist Mono", ui-monospace, SFMono-Regular, Consolas, monospace;
        font-size: 11px;
        padding: 1px 6px;
        border-radius: 5px;
        border: 1px solid var(--border);
        background: var(--bg-subtle);
        color: var(--text-dim);
      }
      .body {
        padding: 14px;
        display: flex;
        flex-direction: column;
        gap: 11px;
      }
      .field-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 10px;
      }
      .field {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .field label {
        font-size: 12px;
        font-weight: 500;
        color: var(--text-secondary);
      }
      .field input {
        width: 100%;
        height: 33px;
        padding: 0 10px;
        border: 1px solid var(--border);
        border-radius: 7px;
        background: var(--bg-input);
        color: var(--text);
        font-family: "Geist Mono", ui-monospace, SFMono-Regular, Consolas, monospace;
        font-size: 12.5px;
        outline: none;
        transition: border-color 110ms ease;
      }
      .field input::placeholder {
        color: var(--text-dim);
      }
      .field input:focus {
        border-color: var(--accent);
      }
      .checks {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding-top: 2px;
      }
      .check {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 12.5px;
        color: var(--text-secondary);
        cursor: pointer;
        user-select: none;
      }
      .check input {
        margin: 0;
        accent-color: var(--accent);
        cursor: pointer;
      }
      .actions {
        display: grid;
        grid-template-columns: 1fr 1fr 1fr;
        gap: 8px;
        padding-top: 2px;
      }
      .btn {
        height: 33px;
        padding: 0 10px;
        border-radius: 7px;
        border: 1px solid var(--border);
        background: var(--bg);
        color: var(--text-secondary);
        font-family: inherit;
        font-size: 12.5px;
        font-weight: 600;
        cursor: pointer;
        transition: border-color 110ms ease, background-color 110ms ease, color 110ms ease;
      }
      .btn:hover {
        border-color: var(--border-strong);
        background: var(--bg-subtle);
        color: var(--text);
      }
      .btn.primary {
        border-color: rgba(0, 142, 180, 0.36);
        background: var(--accent-bg);
        color: var(--accent-strong);
      }
      .btn.primary:hover {
        border-color: var(--accent-strong);
        background: rgba(0, 178, 225, 0.18);
      }
      .foot {
        padding: 9px 14px;
        background: var(--bg-subtle);
        border-top: 1px solid var(--border);
        font-size: 11.5px;
        color: var(--text-dim);
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
    `;

    const panel = document.createElement('section');
    panel.className = 'panel';
    panel.hidden = true;
    panel.setAttribute('data-theme', state.theme);
    panel.innerHTML = `
      <div class="head" id="drag-head">
        <div class="head-left">
          <svg viewBox="0 0 28 28" width="18" height="18" aria-hidden="true">
            <rect x="14" y="10.2" width="12" height="7.6" rx="1.2" fill="#99a3b3" stroke="#525b6a" stroke-width="1.6" />
            <circle cx="11.5" cy="14" r="7.5" fill="#00B2E1" stroke="#525b6a" stroke-width="1.6" />
          </svg>
          <span class="title">Score editor</span>
        </div>
        <div class="head-actions">
          <button type="button" class="icon-btn" id="theme-btn" title="Switch theme" aria-label="Switch theme">
            <svg class="icon-moon" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M13.2 10.1A5.5 5.5 0 0 1 5.9 2.8a5.5 5.5 0 1 0 7.3 7.3Z" />
            </svg>
            <svg class="icon-sun" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
              <circle cx="8" cy="8" r="3.1" />
              <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" />
            </svg>
          </button>
          <button type="button" class="icon-btn" id="close-btn" title="Close" aria-label="Close">
            <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>
      </div>
      <div class="status-bar">
        <div class="status-left">
          <span class="status-dot" id="status-dot"></span>
          <span id="status-text">Waiting for death screen</span>
        </div>
        <span class="shortcut-tag">Esc x2</span>
      </div>
      <div class="body">
        <div class="field-grid">
          <div class="field">
            <label for="in-score">Score</label>
            <input id="in-score" type="text" autocomplete="off" spellcheck="false" />
          </div>
          <div class="field">
            <label for="in-kills">Kills</label>
            <input id="in-kills" type="text" autocomplete="off" spellcheck="false" />
          </div>
          <div class="field">
            <label for="in-level">Level</label>
            <input id="in-level" type="text" autocomplete="off" spellcheck="false" />
          </div>
          <div class="field">
            <label for="in-time">Time</label>
            <input id="in-time" type="text" autocomplete="off" spellcheck="false" />
          </div>
        </div>
        <div class="checks">
          <label class="check">
            <input type="checkbox" id="chk-enabled" />
            <span>Enabled</span>
          </label>
          <label class="check">
            <input type="checkbox" id="chk-format" />
            <span>Auto format</span>
          </label>
        </div>
        <div class="actions">
          <button type="button" class="btn primary" id="btn-apply">Apply</button>
          <button type="button" class="btn" id="btn-read">Read</button>
          <button type="button" class="btn" id="btn-reset">Reset</button>
        </div>
      </div>
      <div class="foot">
        <span>Time accepts seconds or mm:ss</span>
        <span>Esc twice</span>
      </div>
    `;

    shadowRoot.append(style, panel);
    (document.body || document.documentElement).appendChild(hostEl);

    ui = {
      panel,
      head: shadowRoot.getElementById('drag-head'),
      themeBtn: shadowRoot.getElementById('theme-btn'),
      closeBtn: shadowRoot.getElementById('close-btn'),
      statusDot: shadowRoot.getElementById('status-dot'),
      statusText: shadowRoot.getElementById('status-text'),
      enabledChk: shadowRoot.getElementById('chk-enabled'),
      formatChk: shadowRoot.getElementById('chk-format'),
      applyBtn: shadowRoot.getElementById('btn-apply'),
      readBtn: shadowRoot.getElementById('btn-read'),
      resetBtn: shadowRoot.getElementById('btn-reset'),
      inputs: {
        score: shadowRoot.getElementById('in-score'),
        kills: shadowRoot.getElementById('in-kills'),
        level: shadowRoot.getElementById('in-level'),
        time: shadowRoot.getElementById('in-time'),
      },
    };

    ui.enabledChk.checked = state.enabled;
    ui.formatChk.checked = state.autoFormat;
    for (const key of FIELD_KEYS) {
      ui.inputs[key].value = state.values[key];
      ui.inputs[key].addEventListener('input', () => {
        state.values[key] = ui.inputs[key].value;
        saveState();
        applyOverrides();
      });
      ui.inputs[key].addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          state.enabled = true;
          ui.enabledChk.checked = true;
          saveState();
          applyOverrides();
        }
      });
    }

    ['keydown', 'keyup', 'keypress'].forEach((type) => {
      panel.addEventListener(type, (event) => {
        if (event.key !== 'Escape') event.stopPropagation();
      });
    });

    ui.enabledChk.addEventListener('change', () => {
      state.enabled = ui.enabledChk.checked;
      saveState();
      applyOverrides();
    });

    ui.formatChk.addEventListener('change', () => {
      state.autoFormat = ui.formatChk.checked;
      saveState();
      applyOverrides();
    });

    ui.applyBtn.addEventListener('click', () => {
      state.enabled = true;
      ui.enabledChk.checked = true;
      for (const key of FIELD_KEYS) state.values[key] = ui.inputs[key].value;
      saveState();
      applyOverrides();
    });

    ui.readBtn.addEventListener('click', readCurrentValues);
    ui.resetBtn.addEventListener('click', resetAll);
    ui.closeBtn.addEventListener('click', () => setVisible(false));
    ui.themeBtn.addEventListener('click', () => {
      state.theme = state.theme === 'light' ? 'dark' : 'light';
      applyTheme();
      saveState();
    });

    let drag = null;
    ui.head.addEventListener('mousedown', (event) => {
      if (event.target.closest('button')) return;
      const rect = panel.getBoundingClientRect();
      drag = {
        dx: event.clientX - rect.left,
        dy: event.clientY - rect.top,
      };
      panel.style.left = rect.left + 'px';
      panel.style.top = rect.top + 'px';
      panel.style.right = 'auto';
      event.preventDefault();
    });

    window.addEventListener('mousemove', (event) => {
      if (!drag) return;
      const x = Math.max(8, Math.min(window.innerWidth - panel.offsetWidth - 8, event.clientX - drag.dx));
      const y = Math.max(8, Math.min(window.innerHeight - panel.offsetHeight - 8, event.clientY - drag.dy));
      panel.style.left = x + 'px';
      panel.style.top = y + 'px';
    }, true);

    window.addEventListener('mouseup', () => {
      drag = null;
    }, true);
  }

  function handleEscape(event) {
    if (event.key !== 'Escape' || event.repeat) return;
    const now = performance.now();
    if (now - lastEscAt <= ESC_WINDOW_MS) {
      lastEscAt = 0;
      event.preventDefault();
      event.stopPropagation();
      setVisible(!panelVisible);
      return;
    }
    lastEscAt = now;
  }

  function startObserver() {
    const target = document.body || document.documentElement;
    if (!target) {
      setTimeout(startObserver, 100);
      return;
    }
    buildUi();
    applyOverrides();

    const observer = new MutationObserver((records) => {
      if (isApplying) return;
      for (const record of records) {
        if (hostEl && (record.target === hostEl || hostEl.contains(record.target))) continue;
        scheduleApply();
        break;
      }
    });

    observer.observe(target, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'style'],
    });
  }

  window.addEventListener('keydown', handleEscape, true);
  startObserver();
})();

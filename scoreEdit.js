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

  const ids = {
    score: 'game-over-stats-player-score',
    kills: 'game-over-stats-kills',
    level: 'game-over-stats-player-level',
    time: 'game-over-stats-time-alive',
  };

  const keys = ['score', 'kills', 'level', 'time'];
  const originals = new WeakMap();
  const written = new WeakMap();
  const values = { score: '', kills: '', level: '', time: '' };

  let enabled = true;
  let autoFormat = true;
  let dark = false;
  let open = false;
  let lastEsc = 0;
  let busy = false;
  let queued = false;
  let host;
  let panel;
  let inputs = {};

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 1) return '0s';
    if (sec < 60) return Math.floor(sec) + 's';
    if (sec < 3600) return Math.floor(sec / 60) + 'm ' + Math.floor(sec % 60) + 's';
    if (sec < 86400) return Math.floor(sec / 3600) + 'h ' + Math.floor((sec / 60) % 60) + 'm';
    return Math.floor(sec / 86400) + 'd ' + Math.floor((sec / 3600) % 24) + 'h';
  }

  function formatValue(key, raw) {
    const text = raw.trim();
    if (!text || !autoFormat) return text;
    if ((key === 'score' || key === 'kills') && /^\d+$/.test(text)) {
      return Number(text).toLocaleString();
    }
    if (key === 'level' && /^\d+$/.test(text)) {
      return String(Number(text));
    }
    if (key === 'time') {
      if (/^\d+$/.test(text)) return formatTime(Number(text));
      const parts = text.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
      if (parts) {
        const total = parts[3] != null
          ? Number(parts[1]) * 3600 + Number(parts[2]) * 60 + Number(parts[3])
          : Number(parts[1]) * 60 + Number(parts[2]);
        return formatTime(total);
      }
    }
    return text;
  }

  function findTargets() {
    const out = {};
    let count = 0;
    for (const k of keys) {
      out[k] = document.getElementById(ids[k]);
      if (out[k]) count++;
    }
    if (count === 4) return out;

    const root = document.getElementById('game-over-screen') || document;
    const rows = root.querySelectorAll('.game-details .game-detail .value');
    keys.forEach((k, i) => {
      if (!out[k] && rows[i]) out[k] = rows[i];
    });
    return out;
  }

  function apply() {
    if (busy) return;
    busy = true;
    try {
      const targets = findTargets();
      for (const k of keys) {
        const el = targets[k];
        if (!el) continue;
        const cur = el.textContent || '';
        const prev = written.get(el);
        if (!originals.has(el) || (prev !== undefined && cur !== prev)) {
          originals.set(el, cur);
          written.delete(el);
        }
        const next = enabled ? formatValue(k, values[k]) : '';
        if (next) {
          if (el.textContent !== next) el.textContent = next;
          written.set(el, next);
        } else if (written.has(el)) {
          el.textContent = originals.get(el) || '';
          written.delete(el);
        }
      }
    } finally {
      busy = false;
    }
  }

  function queueApply() {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      apply();
    });
  }

  function buildPanel() {
    host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; }
      .box {
        --bg: #ffffff;
        --sub: #f6f7f9;
        --line: #e2e5eb;
        --line2: #c9cfd9;
        --ink: #14171f;
        --muted: #5a6373;
        --accent: #008eb4;
        position: fixed;
        top: 20px;
        right: 20px;
        width: 288px;
        background: var(--bg);
        color: var(--ink);
        border: 1px solid var(--line);
        border-radius: 10px;
        box-shadow: 0 12px 30px -12px rgba(15, 23, 42, 0.22);
        pointer-events: auto;
        font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        overflow: hidden;
      }
      .box[hidden] { display: none; }
      .box.dark {
        --bg: #181b21;
        --sub: #14171d;
        --line: #272d38;
        --line2: #3a4352;
        --ink: #eef1f6;
        --muted: #98a2b3;
        --accent: #18c0ec;
        box-shadow: 0 14px 32px -12px rgba(0, 0, 0, 0.6);
      }
      * { box-sizing: border-box; }
      .head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 10px 12px;
        background: var(--sub);
        border-bottom: 1px solid var(--line);
        cursor: move;
        user-select: none;
      }
      .title { font-weight: 600; font-size: 13.5px; }
      .head-btns { display: flex; gap: 6px; }
      .body { padding: 12px; display: grid; gap: 10px; }
      .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      label.field { display: grid; gap: 4px; font-size: 12px; color: var(--muted); }
      input[type="text"] {
        width: 100%;
        height: 32px;
        padding: 0 9px;
        border: 1px solid var(--line);
        border-radius: 6px;
        background: var(--bg);
        color: var(--ink);
        font: 12.5px ui-monospace, SFMono-Regular, Consolas, monospace;
      }
      input[type="text"]:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: -1px;
      }
      .opts { display: flex; justify-content: space-between; font-size: 12px; color: var(--muted); }
      .opts label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
      .opts input { margin: 0; accent-color: var(--accent); cursor: pointer; }
      .row { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; }
      button {
        height: 31px;
        padding: 0 10px;
        border: 1px solid var(--line);
        border-radius: 6px;
        background: var(--bg);
        color: var(--ink);
        font: 600 12px inherit;
        cursor: pointer;
      }
      button:hover { border-color: var(--line2); background: var(--sub); }
      button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      button.primary { border-color: var(--accent); background: var(--accent); color: #ffffff; }
      button.primary:hover { filter: brightness(0.94); }
      .mini { height: 24px; padding: 0 8px; font-size: 11.5px; font-weight: 500; }
      .hint { font-size: 11.5px; color: var(--muted); }
    `;

    panel = document.createElement('section');
    panel.className = 'box';
    panel.hidden = true;
    panel.innerHTML = `
      <div class="head" id="drag">
        <span class="title">Score editor</span>
        <div class="head-btns">
          <button type="button" class="mini" id="theme">Dark</button>
          <button type="button" class="mini" id="close">Close</button>
        </div>
      </div>
      <div class="body">
        <div class="grid">
          <label class="field">Score<input id="score" type="text" autocomplete="off" spellcheck="false" /></label>
          <label class="field">Kills<input id="kills" type="text" autocomplete="off" spellcheck="false" /></label>
          <label class="field">Level<input id="level" type="text" autocomplete="off" spellcheck="false" /></label>
          <label class="field">Time<input id="time" type="text" placeholder="12:30" autocomplete="off" spellcheck="false" /></label>
        </div>
        <div class="opts">
          <label><input type="checkbox" id="enabled" checked />Enabled</label>
          <label><input type="checkbox" id="format" checked />Auto format</label>
        </div>
        <div class="row">
          <button type="button" class="primary" id="apply">Apply</button>
          <button type="button" id="read">Read</button>
          <button type="button" id="reset">Reset</button>
        </div>
        <div class="hint">Press esc twice to toggle</div>
      </div>
    `;

    shadow.append(style, panel);
    (document.body || document.documentElement).appendChild(host);

    for (const k of keys) {
      inputs[k] = shadow.getElementById(k);
      inputs[k].addEventListener('input', () => {
        values[k] = inputs[k].value;
        apply();
      });
      inputs[k].addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          enabled = true;
          shadow.getElementById('enabled').checked = true;
          apply();
        }
      });
    }

    ['keydown', 'keyup', 'keypress'].forEach((t) => {
      panel.addEventListener(t, (e) => {
        if (e.key !== 'Escape') e.stopPropagation();
      });
    });

    shadow.getElementById('enabled').addEventListener('change', (e) => {
      enabled = e.target.checked;
      apply();
    });

    shadow.getElementById('format').addEventListener('change', (e) => {
      autoFormat = e.target.checked;
      apply();
    });

    shadow.getElementById('apply').addEventListener('click', () => {
      enabled = true;
      shadow.getElementById('enabled').checked = true;
      for (const k of keys) values[k] = inputs[k].value;
      apply();
    });

    shadow.getElementById('read').addEventListener('click', () => {
      const targets = findTargets();
      for (const k of keys) {
        const el = targets[k];
        if (!el) continue;
        const text = originals.has(el) ? originals.get(el) : (el.textContent || '');
        values[k] = text;
        inputs[k].value = text;
      }
      apply();
    });

    shadow.getElementById('reset').addEventListener('click', () => {
      for (const k of keys) {
        values[k] = '';
        inputs[k].value = '';
      }
      apply();
    });

    shadow.getElementById('close').addEventListener('click', () => toggle(false));

    const themeBtn = shadow.getElementById('theme');
    themeBtn.addEventListener('click', () => {
      dark = !dark;
      panel.classList.toggle('dark', dark);
      themeBtn.textContent = dark ? 'Light' : 'Dark';
    });

    let drag = null;
    shadow.getElementById('drag').addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      const r = panel.getBoundingClientRect();
      drag = { x: e.clientX - r.left, y: e.clientY - r.top };
      panel.style.left = r.left + 'px';
      panel.style.top = r.top + 'px';
      panel.style.right = 'auto';
      e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (!drag) return;
      panel.style.left = Math.max(8, Math.min(window.innerWidth - panel.offsetWidth - 8, e.clientX - drag.x)) + 'px';
      panel.style.top = Math.max(8, Math.min(window.innerHeight - panel.offsetHeight - 8, e.clientY - drag.y)) + 'px';
    }, true);

    window.addEventListener('mouseup', () => { drag = null; }, true);
  }

  function toggle(next) {
    open = next;
    if (!panel) buildPanel();
    panel.hidden = !open;
    if (open) {
      apply();
      inputs.score.focus();
    }
  }

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.repeat) return;
    const now = performance.now();
    if (now - lastEsc <= 420) {
      lastEsc = 0;
      e.preventDefault();
      e.stopPropagation();
      toggle(!open);
      return;
    }
    lastEsc = now;
  }, true);

  function boot() {
    const root = document.body || document.documentElement;
    if (!root) {
      setTimeout(boot, 100);
      return;
    }
    buildPanel();
    apply();

    const observer = new MutationObserver((records) => {
      if (busy) return;
      for (const r of records) {
        if (host && (r.target === host || host.contains(r.target))) continue;
        queueApply();
        break;
      }
    });

    observer.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'style'],
    });
  }

  boot();
})();

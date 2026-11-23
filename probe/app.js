// probe/app.js — UI controller for smart-board-probe v2 (P0 shell … P6 gate; scenarios A, P, H, G, G2 send).
// Markup uses the Classroom design system (ds-*) and Lucide icons (ic ic-*); colours come from tokens only.
// The page never draws ink: the P pad and the H surfaces only record. Any mark on screen is Overlay's.
(function () {
  'use strict';

  const Core = window.ProbeCore;
  const { BILINGUAL, classifyHost, ProbeStore } = Core;

  const LS_PREV = 'smart-board-probe:prev';
  const TERMINAL = ['pass', 'fail', 'na'];
  const POINTER_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'];
  // evidence.complete inputs, in the order the list shows them
  const REQ_CODES = ['operator:gxModel', 'scenario:A'].concat(Core.P_REQUIRED.map((id) => 'trial:' + id));

  const store = new ProbeStore(null); // storage is attached once the restore banner is resolved
  let ls = null;
  try { ls = window.localStorage; } catch (_) { ls = null; }
  let settings = Core.createSettings(ls); // device settings (recipient, relay URL, visit code): own key, outlive Reset (AC28)

  let activeId = 'A';
  let pendingRestore = null; // { raw, state } | { raw, old: { version, startedAt } } | { raw, error: true }
  let paneCleanup = null;
  let rawLog = false;
  let modalState = null;

  const el = {
    chips: document.getElementById('head-chips'),
    banner: document.getElementById('restore-banner'),
    rail: document.getElementById('script-rail'),
    list: document.getElementById('scenario-list'),
    pane: document.getElementById('work-pane'),
    log: document.getElementById('live-log'),
    modal: document.getElementById('modal-root'),
    export: document.getElementById('btn-export'),
    reset: document.getElementById('btn-reset'),
    send: document.getElementById('btn-send'),
    shareBanner: document.getElementById('share-banner'),
    importBanner: document.getElementById('import-banner'),
    writerBanner: document.getElementById('writer-banner'),
    surface: document.getElementById('surface-root')
  };

  /* ------------------------------------------------------------------ helpers */

  const acts = Object.create(null); // data-act (click) / data-chg (change|input) handlers
  const sc = (id) => store.state.scenarios[id];
  const penTrial = (id) => store.state.pen.trials[id];
  const hTrial = (id) => store.state.overlayFollow.trials[id];
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const errStr = (e) => (e && e.name ? `${e.name}: ${e.message}` : String(e));
  const tok = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const isTerminalStatus = (s) => TERMINAL.includes(s);
  const meta = (id) => BILINGUAL.scenarios.find((m) => m.id === id);
  const statusOf = (id) => (id === 'H' ? Core.hStatus(store.state) : sc(id).status);
  const clipText = (s, n) => { const t = String(s == null ? '' : s); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

  // bilingual stack: ES first, EN second (arguments are trusted static markup)
  const bi = (es, en, cls) => `<span class="ds-bi${cls ? ' ' + cls : ''}"><span class="ds-bi__es" lang="es">${es}</span><span class="ds-bi__en" lang="en">${en}</span></span>`;
  const biInline = (es, en) => (es === en ? `<span lang="es">${es}</span>` : `<span lang="es">${es}</span> <span lang="en" class="t-muted">/ ${en}</span>`);
  const ic = (name, size) => `<span class="ic ic-${name} ic--${size || 'md'}" aria-hidden="true"></span>`;
  const L = (es, en) => `${es} / ${en}`;
  const pad2 = (n) => String(n).padStart(2, '0');
  const hhmm = (iso) => { const d = new Date(iso); return isNaN(d) ? '--:--' : `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
  const fmtSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
  const sumCounts = (o) => Object.values(o || {}).reduce((a, v) => a + (typeof v === 'number' ? v : sumCounts(v)), 0);

  function say(es, en, level) {
    store.log(L(es, en), level || 'info');
    renderLog();
  }

  function safeJson(v, indent) {
    try { return JSON.stringify(v, null, indent); } catch (e) { return String(v); }
  }

  function withTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
      const id = setTimeout(() => reject(Object.assign(new Error('timeout after ' + ms + ' ms'), { name: 'TimeoutError' })), ms);
      promise.then((v) => { clearTimeout(id); resolve(v); }, (e) => { clearTimeout(id); reject(e); });
    });
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) { /* fall through to the textarea route */ }
    try {
      const ta = document.createElement('textarea');
      ta.className = 'probe-offscreen';
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (_) {
      return false;
    }
  }

  function downloadFile(name, type, content) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function setText(id, text) { const n = document.getElementById(id); if (n) n.textContent = text; }

  /* ------------------------------------------------------------------ markup builders */

  const STATUS_UI = {
    idle: { tone: '', icon: 'circle' },
    running: { tone: 'info', icon: 'clock' },
    pass: { tone: 'success', icon: 'circle-check' },
    fail: { tone: 'error', icon: 'circle-alert' },
    na: { tone: '', icon: 'minus' }
  };

  function statusBadge(status) {
    const ui = STATUS_UI[status] || STATUS_UI.idle;
    const word = BILINGUAL.status[status] || BILINGUAL.status.idle;
    return `<span class="ds-badge${ui.tone ? ' ds-badge--' + ui.tone : ''} probe-status--${status}">${ic(ui.icon, 'sm')}<span lang="es">${word.es}</span><span aria-hidden="true">/</span><span lang="en">${word.en}</span></span>`;
  }

  function radio(name, value, checked, disabled, es, en, attrs) {
    return `<label class="ds-radio probe-opt"><input type="radio" name="${name}" value="${value}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''} ${attrs || ''}><span class="ds-radio__dot"></span>${bi(es, en)}</label>`;
  }

  function check(name, checked, disabled, es, en, attrs) {
    return `<label class="ds-check probe-opt"><input type="checkbox" name="${name}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''} ${attrs || ''}><span class="ds-check__box">${ic('check', 'sm')}</span>${bi(es, en)}</label>`;
  }

  function btn(act, es, en, opts) {
    const o = opts || {};
    const cls = ['ds-btn', o.variant ? 'ds-btn--' + o.variant : ''].filter(Boolean).join(' ');
    const filled = !o.variant || o.variant === 'danger' || o.variant === 'accent';
    return `<button type="button" class="${cls}" data-act="${act}"${o.attrs ? ' ' + o.attrs : ''}${o.disabled ? ' disabled' : ''}>${o.icon ? ic(o.icon) : ''}${bi(es, en, filled ? 'ds-bi--on-dark' : '')}</button>`;
  }

  function field(label, hint, input) {
    return `<label class="ds-field"><span class="ds-field__label"><span lang="es">${label[0]}</span><span class="en" lang="en">${label[1]}</span></span>${input}${hint ? `<span class="ds-field__hint">${hint}</span>` : ''}</label>`;
  }

  function kv(rows) {
    return `<dl class="probe-kv">${rows.map((r) => `<dt><span lang="es">${r[0]}</span>${r[1] === r[0] ? '' : `<span class="en" lang="en">${r[1]}</span>`}</dt><dd>${r[2]}</dd>`).join('')}</dl>`;
  }

  function dump(value) {
    return `<pre class="probe-dump" tabindex="0">${esc(typeof value === 'string' ? value : safeJson(value, 2))}</pre>`;
  }

  function notice(es, en, icon) {
    return `<div class="ds-banner" role="status">${ic(icon || 'info', 'lg')}<div class="ds-banner__text"><span lang="es">${es}</span><span class="ds-banner__en" lang="en">${en}</span></div></div>`;
  }

  /* ------------------------------------------------------------------ persistence / restore (AC8: an older schema is exported, never restored) */

  function hasProgress(state) {
    if (!state || !state.scenarios) return false;
    const any = Object.values(state.scenarios).some((s) => s && s.status && s.status !== 'idle');
    const pen = state.pen && state.pen.trials ? Object.values(state.pen.trials).some(Core.isPTrialTouched) : false;
    const of = state.overlayFollow;
    const h = of ? Object.values(of.trials || {}).some((t) => t && t.verdict) || Boolean(of.h5g && of.h5g.answer) || Boolean(of.h6 && of.h6.status !== 'idle') : false;
    const sent = Array.isArray(state.delivery) && state.delivery.length > 0;
    const o = state.operator || {};
    return any || pen || h || sent || Boolean(o.gxModel || o.browsers);
  }

  function parseSaved(raw) {
    const tmp = new ProbeStore({ getItem: () => raw });
    return tmp.restore() ? tmp.state : null;
  }

  function stashPrev(raw) { try { ls.setItem(LS_PREV, raw); } catch (_) { /* quota */ } }

  // What a stored text offers: restore (this schema), export-or-discard (older schema), or an error line.
  // A fresh `last` is only offered with progress; a stashed `prev` is always offered.
  function offerFor(raw, needProgress) {
    const info = Core.inspectSavedRun(raw);
    if (info.kind === 'old') return { raw, old: info };
    if (info.kind === 'invalid') return { raw, error: true };
    const state = parseSaved(raw);
    if (!state) return { raw, error: true };
    return !needProgress || hasProgress(state) ? { raw, state } : null;
  }

  function checkForSavedRun() {
    if (!ls) return;
    let raw = null;
    let prev = null;
    try { raw = ls.getItem(Core.STORAGE_KEY); prev = ls.getItem(LS_PREV); } catch (_) { return; }
    // Move a worthwhile last run aside before the new visit overwrites it; the banner offers it back.
    if (raw) {
      pendingRestore = offerFor(raw, true);
      if (pendingRestore) stashPrev(raw);
    }
    if (!pendingRestore && prev) pendingRestore = offerFor(prev, false);
  }

  function renderBanner() {
    if (!pendingRestore) { el.banner.hidden = true; el.banner.innerHTML = ''; return; }
    el.banner.hidden = false;
    if (pendingRestore.error) {
      el.banner.innerHTML = `<div class="ds-banner ds-banner--error" role="alert">${ic('circle-alert', 'lg')}<div class="ds-banner__text"><span lang="es">No se pudo restaurar la visita guardada.</span><span class="ds-banner__en" lang="en">The saved visit could not be restored.</span></div><div class="probe-banner-actions">${btn('restore-discard', 'Descartar', 'Discard', { variant: 'secondary' })}</div></div>`;
      return;
    }
    if (pendingRestore.old) {
      const o = pendingRestore.old;
      const tag = `v${esc(o.version || '?')}${o.startedAt ? ' · ' + hhmm(o.startedAt) : ''}`;
      el.banner.innerHTML = `<div class="ds-banner" role="status">${ic('info', 'lg')}<div class="ds-banner__text"><span lang="es">${BILINGUAL.oldVisitTitle.es} (${tag})</span><span class="ds-banner__en" lang="en">${BILINGUAL.oldVisitTitle.en} (${tag})</span></div><div class="probe-banner-actions">${btn('old-export', BILINGUAL.oldVisitExport.es, BILINGUAL.oldVisitExport.en, { variant: 'secondary', icon: 'download' })}${btn('restore-discard', BILINGUAL.dismissAction.es, BILINGUAL.dismissAction.en, { variant: 'secondary' })}</div></div>`;
      return;
    }
    const s = pendingRestore.state;
    const done = Object.keys(s.scenarios).filter((k) => isTerminalStatus(s.scenarios[k].status)).join(' ');
    el.banner.innerHTML = `<div class="ds-banner" role="status">${ic('info', 'lg')}<div class="ds-banner__text"><span lang="es">${BILINGUAL.restoreTitle.es} Inicio ${hhmm(s.startedAt)}${done ? ' · terminados: ' + esc(done) : ''}</span><span class="ds-banner__en" lang="en">${BILINGUAL.restoreTitle.en} Started ${hhmm(s.startedAt)}${done ? ' · finished: ' + esc(done) : ''}</span></div><div class="probe-banner-actions">${btn('restore-yes', BILINGUAL.restoreAction.es, BILINGUAL.restoreAction.en, { variant: 'secondary' })}${btn('restore-discard', BILINGUAL.dismissAction.es, BILINGUAL.dismissAction.en, { variant: 'secondary' })}</div></div>`;
  }

  function clearPrev() { if (ls) { try { ls.removeItem(LS_PREV); } catch (_) { /* ignore */ } } }

  acts['restore-yes'] = () => {
    if (!pendingRestore || !pendingRestore.state) return;
    stopAllActivity();
    store.state = pendingRestore.state;
    pendingRestore = null;
    clearPrev();
    collectBasicFingerprint();
    store.updateEvidence();
    store.persist();
    say('Visita anterior restaurada', 'Previous visit restored');
    renderBanner();
    refresh();
    selectScenario(activeId);
  };
  // The stored text goes out unchanged: no parse, no re-serialisation.
  acts['old-export'] = () => {
    if (!pendingRestore || !pendingRestore.old) return;
    const f = Core.oldVisitFile(pendingRestore.raw, pendingRestore.old);
    try {
      downloadFile(f.name, f.type, f.content);
      say(`Visita antigua exportada: ${f.name}`, `Old visit exported: ${f.name}`);
    } catch (e) {
      say('No se pudo descargar la visita antigua', 'The old visit could not be downloaded', 'error');
    }
  };
  acts['restore-discard'] = () => {
    const old = pendingRestore && pendingRestore.old;
    pendingRestore = null;
    clearPrev();
    say(old ? 'Visita antigua descartada' : 'Visita anterior descartada', old ? 'Old visit discarded' : 'Previous visit discarded');
    renderBanner();
  };

  /* ------------------------------------------------------------------ fingerprint (A) */

  function basicInfo() {
    return {
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      maxTouchPoints: navigator.maxTouchPoints || 0,
      vendor: navigator.vendor || '',
      screenWidth: window.screen.width,
      screenHeight: window.screen.height,
      dpr: window.devicePixelRatio || 1,
      protocol: window.location.protocol,
      standalone: window.matchMedia('(display-mode: standalone)').matches,
      isSecureContext: window.isSecureContext
    };
  }

  function collectBasicFingerprint(extra) {
    const info = Object.assign(basicInfo(), extra || {});
    const result = classifyHost(info);
    Object.assign(store.state.host, info, result);
    delete store.state.host.isIqAppDetected;
    store.updateEvidence();
    return result;
  }

  const displayModeNow = () => {
    for (const q of ['fullscreen', 'standalone', 'minimal-ui', 'browser']) {
      try { if (window.matchMedia('(display-mode: ' + q + ')').matches) return q; } catch (_) { /* old engine */ }
    }
    return 'unknown';
  };

  async function fingerprint() {
    const n = navigator;
    const vv = window.visualViewport;
    const proto = window.location.protocol;
    let related;
    if (typeof n.getInstalledRelatedApps !== 'function') {
      related = { invoked: false, available: false, reason: window.isSecureContext ? 'API not exposed by this browser' : 'not a secure context' };
    } else {
      try {
        const apps = await withTimeout(n.getInstalledRelatedApps(), 4000);
        related = { invoked: true, result: apps.map((a) => ({ platform: a.platform, id: a.id, url: a.url, version: a.version })) };
      } catch (e) {
        related = { invoked: true, error: errStr(e) };
      }
    }
    const dm = (q) => { try { return window.matchMedia('(display-mode: ' + q + ')').matches; } catch (_) { return null; } };
    return {
      userAgent: n.userAgent,
      platform: n.platform,
      maxTouchPoints: n.maxTouchPoints || 0,
      vendor: n.vendor || '',
      language: n.language,
      languages: Array.from(n.languages || []),
      screen: { width: window.screen.width, height: window.screen.height },
      viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1 },
      visualViewportScale: vv ? vv.scale : null,
      displayMode: { standalone: dm('standalone'), fullscreen: dm('fullscreen'), minimalUi: dm('minimal-ui'), browser: dm('browser') },
      twa: (document.referrer || '').startsWith('android-app://'),
      href: window.location.href,
      protocol: proto,
      servedAs: proto === 'file:' ? 'file:' : proto === 'https:' ? 'https' : 'http',
      isSecureContext: window.isSecureContext,
      uaIqMatch: /am30|smartemb/i.test(n.userAgent),
      relatedApps: related
    };
  }

  function confidenceWord(c) {
    return c >= 0.8 ? ['alta', 'high'] : c >= 0.6 ? ['media', 'medium'] : ['baja', 'low'];
  }

  /* ------------------------------------------------------------------ P0 shell */

  const reqMissing = (code) => store.state.evidence.missing.includes(code);
  const reqDoneCount = () => REQ_CODES.filter((c) => !reqMissing(c)).length;

  function renderHead() {
    store.updateEvidence();
    const h = store.state.host;
    const ev = store.state.evidence;
    const served = h.protocol === 'file:' ? 'file:' : h.protocol === 'https:' ? 'https' : 'http';
    const secure = h.isSecureContext;
    const conf = confidenceWord(h.confidence);
    const secs = store.state.activeSeconds || 0;
    const clock = `${pad2(Math.floor(secs / 60))}:${pad2(secs % 60)}`;
    el.chips.innerHTML = [
      `<span class="ds-chip probe-chip probe-chip--info" aria-label="host">${ic('layout-grid', 'md')}${bi('host: ' + esc(h.classification), 'confianza ' + conf[0] + ' · confidence ' + conf[1])}</span>`,
      `<span class="ds-chip probe-chip ${secure ? 'probe-chip--ok' : 'probe-chip--warn'}">${ic(secure ? 'lock' : 'triangle-alert', 'md')}${bi(esc(served) + (secure ? ' · contexto seguro' : ' · sin contexto seguro'), esc(served) + (secure ? ' · secure context' : ' · not a secure context'))}</span>`,
      `<span class="ds-chip probe-chip">${ic('clock', 'md')}${bi('Visita', 'Visit')}<strong class="probe-count" id="visit-clock">${clock}</strong></span>`,
      ev.complete
        ? `<span class="ds-chip probe-chip probe-chip--ok" role="status">${ic('circle-check', 'md')}${bi('Evidencia completa', 'evidence.complete: yes')}</span>`
        : `<span class="ds-chip probe-chip probe-chip--warn" role="status">${ic('triangle-alert', 'md')}${bi('Evidencia incompleta', 'evidence.complete: no')}</span>`
    ].join('');
  }

  function tickClock() {
    if (document.hidden) return;
    store.state.activeSeconds = (store.state.activeSeconds || 0) + 1;
    const node = document.getElementById('visit-clock');
    if (node) {
      const s = store.state.activeSeconds;
      node.textContent = `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`;
    }
    if (store.state.activeSeconds % 10 === 0) store.persist();
  }

  /* ------------------------------------------------------------------ P1 script rail */

  const pDone = (ids) => ids.every((id) => Core.isPTrialTerminal(id, penTrial(id)));

  function stepDone(step) {
    switch (String(step.num)) {
      case '1': return isTerminalStatus(sc('A').status) && !reqMissing('operator:gxModel');
      case '1b': return store.state.delivery.length > 0 || Core.P_IDS.some((id) => Core.isPTrialTouched(penTrial(id)));
      case '2': return pDone(['P1', 'P2', 'P3']);
      case '3': return pDone(['P4']);
      case '4': return pDone(['P5']);
      case '5': return pDone(Core.P_OPTIONAL);
      case '6': return statusOf('H') === 'pass';
      case '7': return outCount() >= 2;
      default: return false;
    }
  }

  // The guide is one tappable strip: the first step still to do (clamped; the full numbered script opens in a dialog).
  function renderRail() {
    const steps = BILINGUAL.steps;
    const current = steps.find((s) => !stepDone(s)) || null;
    const doneCount = steps.filter(stepDone).length;
    const text = current
      ? `<span class="probe-guide__num" aria-hidden="true">${current.num}</span>
        <span class="probe-guide__text"><span class="probe-guide__es" lang="es"><span class="probe-sr">${current.num}. </span>${esc(current.es)}</span><span class="probe-guide__en" lang="en">${esc(current.en)}</span></span>`
      : `<span class="probe-guide__num probe-guide__num--done" aria-hidden="true">${ic('check', 'md')}</span>
        <span class="probe-guide__text"><span class="probe-guide__es" lang="es">Guion terminado.</span><span class="probe-guide__en" lang="en">Script finished.</span></span>`;
    el.rail.innerHTML = `<button type="button" class="probe-guide" data-act="script-open" aria-haspopup="dialog">${text}
      <span class="probe-guide__all">${ic('clipboard-list', 'md')}${biInline('Guion', 'Script')} <strong class="probe-count">${doneCount}/${steps.length}</strong></span></button>`;
  }

  function openScript() {
    const steps = BILINGUAL.steps;
    const current = steps.find((s) => !stepDone(s)) || null;
    const items = steps.map((s) => {
      const done = stepDone(s);
      const isCur = current && current.num === s.num;
      return `<li><button type="button" class="probe-step${done ? ' probe-step--done' : ''}"${isCur ? ' aria-current="step"' : ''} data-act="step" data-step="${s.num}" aria-label="${s.num}. ${esc(s.es)}">
          <span class="probe-step__num">${done ? ic('check', 'sm') : s.num}</span>
          <span class="probe-step__text"><span class="probe-step__es" lang="es">${esc(s.es)}</span><span class="probe-step__en" lang="en">${esc(s.en)}</span></span></button></li>`;
    }).join('');
    openModal(dialogShell('Guion del operador', 'Operator script', `<ol class="probe-steps">${items}</ol>`, btn('modal-close', 'Cerrar', 'Close', { variant: 'ghost' })), { focus: current ? '[aria-current="step"]' : null });
  }

  acts['script-open'] = openScript;

  acts.step = (t) => {
    const step = BILINGUAL.steps.find((s) => String(s.num) === t.dataset.step);
    if (!step) return;
    closeModal();
    if (step.num === '1b') { openSend(); return; }
    selectScenario(step.targets[0], true);
  };

  /* ------------------------------------------------------------------ P2 scenario list */

  // List cards show status as an icon only once it is not idle (the full word is in the pane head).
  function statusIcon(status) {
    const ui = STATUS_UI[status] || STATUS_UI.idle;
    const word = BILINGUAL.status[status] || BILINGUAL.status.idle;
    const said = `<span class="probe-sr"><span lang="es">${word.es}</span> / <span lang="en">${word.en}</span></span>`;
    if (status === 'idle' || !STATUS_UI[status]) return said;
    return `<span class="ds-badge probe-card__status${ui.tone ? ' ds-badge--' + ui.tone : ''} probe-status--${status}">${ic(ui.icon, 'md')}${said}</span>`;
  }

  const pReqDone = () => Core.P_REQUIRED.filter((id) => Core.isPTrialTerminal(id, penTrial(id))).length;
  const pOptDone = () => Core.P_OPTIONAL.filter((id) => Core.isPTrialTerminal(id, penTrial(id))).length;
  const hOptDone = () => store.state.evidence.optional.done.filter((id) => id[0] === 'H').length;

  // Card A carries the GX model: it is the only GX confirmation (spec v2 §Keep A).
  function gxBadge() {
    const model = store.state.operator.gxModel;
    return reqMissing('operator:gxModel')
      ? `<span class="ds-badge ds-badge--warning">${ic('triangle-alert', 'sm')}${biInline('Falta modelo GX', 'GX model missing')}</span>`
      : `<span class="ds-badge ds-badge--success">${ic('circle-check', 'sm')}<span class="probe-mono">${esc(clipText(model.trim(), 28))}</span></span>`;
  }

  function renderList() {
    const done = reqDoneCount();
    const holes = Core.P_REQUIRED.map((tid) => {
      const hole = reqMissing('trial:' + tid);
      return `<span class="ds-badge ${hole ? 'ds-badge--warning' : 'ds-badge--success'}">${ic(hole ? 'triangle-alert' : 'circle-check', 'sm')}${tid}<span class="probe-sr"> ${hole ? 'pendiente / pending' : 'completo / complete'}</span></span>`;
    }).join('');
    const card = (m) => {
      const status = statusOf(m.id);
      const hole = (m.id === 'P' && status !== 'idle' && Core.P_REQUIRED.some((tid) => reqMissing('trial:' + tid)))
        || (m.id === 'A' && status !== 'idle' && reqMissing('operator:gxModel'));
      const extra = m.id === 'A' ? gxBadge()
        : m.id === 'P' ? `<span class="ds-badge">${pReqDone()}/5</span><span class="ds-badge ds-badge--info">${biInline('si hay tiempo', 'if time')} ${pOptDone()}/3</span>`
          : m.id === 'H' ? `<span class="ds-badge ds-badge--info">${hOptDone()}/4</span>`
            : m.id === 'G' ? `<span class="ds-badge">${ic('upload', 'sm')}${biInline('salida', 'out')} ${outCount()}/2</span>` : '';
      return `<li class="probe-card${hole ? ' probe-card--hole' : ''}" aria-current="${m.id === activeId}">
        <button type="button" class="probe-card__main" data-act="select" data-id="${m.id}"${status === 'running' ? ' aria-busy="true"' : ''}>
          <span class="probe-card__top"><span class="probe-card__letter">${m.id}</span>${bi(m.es, m.en)}${statusIcon(status)}</span>
          ${extra ? `<span class="probe-card__meta">${extra}</span>` : ''}
        </button>
      </li>`;
    };
    const main = BILINGUAL.scenarios.filter((m) => !m.optional && m.card !== false).map(card).join('');
    const optional = BILINGUAL.scenarios.filter((m) => m.optional && m.card !== false).map(card).join('');
    el.list.innerHTML = `<div class="ds-card ds-card--outline probe-summary">
        <div class="ds-progress"><span class="t-caption">GX · A · P</span><div class="ds-progress__track" role="progressbar" aria-valuemin="0" aria-valuemax="${REQ_CODES.length}" aria-valuenow="${done}" aria-label="Evidencia: modelo GX, A, P1–P5 / Evidence: GX model, A, P1–P5"><div class="ds-progress__fill" data-pct="${Math.round((done / REQ_CODES.length) * 100)}"></div></div><span>${done}/${REQ_CODES.length}</span></div>
        <div class="probe-summary__row"><span class="t-caption">P1–P5</span>${holes}</div>
      </div>
      <ul class="probe-cards" role="list">${main}</ul>
      <p class="probe-list__rule t-caption">${biInline('Si hay tiempo', 'If time')}</p>
      <ul class="probe-cards" role="list">${optional}</ul>`;
    el.list.querySelectorAll('[data-pct]').forEach((n) => { n.style.width = n.dataset.pct + '%'; });
  }

  acts.select = (t) => selectScenario(t.dataset.id);
  acts.skip = (t) => openSkip(t.dataset.id);

  function refresh() {
    renderHead();
    renderRail();
    renderList();
    const ps = el.pane.querySelector('.probe-pane__status');
    if (ps) ps.innerHTML = statusBadge(statusOf(activeId));
  }

  /* ------------------------------------------------------------------ P4 live log */

  function logLine(l) {
    const d = new Date(l.ts);
    const icon = l.level === 'error' ? 'circle-alert' : l.level === 'warn' ? 'triangle-alert' : 'info';
    return `<div class="probe-log__line probe-log__line--${esc(l.level)}">${ic(icon, 'sm')}<time datetime="${esc(l.ts)}">${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}</time><span>${esc(l.message)}</span></div>`;
  }

  // Closed: a one-line strip with the newest event. Open: a drawer over the bottom of the page with the whole log.
  function renderLog() {
    const entries = store.state.log;
    const open = el.log.dataset.open === 'true';
    const active = document.activeElement;
    const focusKeep = active && el.log.contains(active) ? (active.dataset.act || active.dataset.chg || null) : null;
    let body = '';
    if (open) {
      if (!entries.length) body = `<p class="probe-log__empty">${biInline('sin eventos', 'no events')}</p>`;
      else if (rawLog) body = `<pre class="probe-log__raw" tabindex="0">${esc(safeJson(entries, 2))}</pre>`;
      else body = entries.map(logLine).join('');
    }
    const last = entries.length ? logLine(entries[entries.length - 1]) : `<p class="probe-log__empty">${biInline('sin eventos', 'no events')}</p>`;
    el.log.innerHTML = `<div class="probe-log__panel">
      <div class="probe-log__head">
        <h2 class="probe-log__title"><button type="button" class="ds-btn ds-btn--ghost probe-log__toggle" data-act="log-expand" aria-expanded="${open}" aria-controls="live-log-body">${ic(open ? 'chevron-down' : 'chevron-right', 'sm')}${biInline('Registro en vivo', 'Live log')}<span class="ds-badge">${entries.length}</span></button></h2>
        <div class="probe-log__last">${last}</div>
        <div class="probe-log__tools">
          ${open ? `<label class="ds-switch"><input type="checkbox" role="switch" data-chg="log-raw"${rawLog ? ' checked' : ''}><span class="ds-switch__track"></span><span>${biInline('Datos crudos', 'Raw')}</span></label>` : ''}
          <button type="button" class="ds-btn ds-btn--secondary probe-log__copy" data-act="log-copy">${ic('clipboard-list', 'md')}${biInline('Copiar registro', 'Copy log')}</button>
        </div>
      </div>
      <div class="probe-log__body" id="live-log-body" role="log" aria-live="off" tabindex="0">${body}</div>
    </div>`;
    if (open) {
      const b = el.log.querySelector('.probe-log__body');
      if (b) b.scrollTop = b.scrollHeight;
    }
    if (focusKeep) {
      const n = el.log.querySelector(`[data-act="${focusKeep}"], [data-chg="${focusKeep}"]`);
      if (n) n.focus({ preventScroll: true });
    }
  }

  acts['log-raw'] = (t) => { rawLog = t.checked; renderLog(); };
  acts['log-expand'] = () => { el.log.dataset.open = String(el.log.dataset.open !== 'true'); renderLog(); };
  acts['log-copy'] = () => copyLogAction();

  /* ------------------------------------------------------------------ modals (skip sheet, P6 gate, reset) */

  function openModal(html, opts) {
    closeModal(true);
    const o = opts || {};
    el.modal.innerHTML = `<div class="probe-modal${o.sheet ? ' probe-modal--sheet' : ''}"><div class="ds-scrim" data-act="modal-backdrop"><div class="ds-dialog" role="dialog" aria-modal="true" aria-labelledby="modal-title">${html}</div></div></div>`;
    modalState = { returnFocus: document.activeElement, onClose: o.onClose || null };
    const first = o.focus ? el.modal.querySelector(o.focus) : el.modal.querySelector('button, input, textarea');
    if (first) first.focus();
  }

  function closeModal(silent) {
    if (!modalState) return;
    const st = modalState;
    modalState = null;
    el.modal.innerHTML = '';
    if (!silent && st.returnFocus && st.returnFocus.focus) { try { st.returnFocus.focus(); } catch (_) { /* gone */ } }
    if (!silent && st.onClose) st.onClose();
  }

  acts['modal-close'] = () => closeModal();
  acts['modal-backdrop'] = (t, e) => { if (e.target === t) closeModal(); };

  function dialogShell(titleEs, titleEn, body, foot) {
    return `<div class="ds-dialog__head"><h2 class="ds-dialog__title" id="modal-title">${bi(titleEs, titleEn)}</h2><button type="button" class="ds-iconbtn" data-act="modal-close" aria-label="Cerrar / Close">${ic('x', 'lg')}</button></div>
      <div class="ds-dialog__body">${body}</div><div class="ds-dialog__foot">${foot}</div>`;
  }

  // Skip sheet: a reason is required; without one the scenario stays as it is (not terminal).
  function openSkip(id) {
    const m = meta(id);
    const body = `<p>${biInline(`Saltar ${m.id}: ${esc(m.es)}`, `Skip ${m.id}: ${esc(m.en)}`)}</p>
      ${id === 'P' ? notice('Los ensayos P1–P5 sin terminar quedan n/a con este motivo.', 'P1–P5 trials not yet done become n/a with this reason.', 'triangle-alert') : ''}
      <label class="ds-field"><span class="ds-field__label"><span lang="es">¿Por qué se salta?</span><span class="en" lang="en">Why is it skipped?</span></span>
        <textarea class="ds-input" id="skip-reason" rows="3" placeholder="¿Por qué se salta? / Why is it skipped?"></textarea>
        <span class="ds-field__error" id="skip-error" hidden>${ic('circle-alert', 'sm')}<span>Escribe un motivo para saltar. / Write a reason to skip.</span></span></label>`;
    const foot = `${btn('modal-close', 'Cancelar', 'Cancel', { variant: 'ghost' })}${btn('skip-confirm', 'Saltar', 'Skip', { attrs: `data-id="${id}"` })}`;
    openModal(dialogShell('Saltar escenario', 'Skip scenario', body, foot), { focus: '#skip-reason' });
  }

  acts['skip-confirm'] = (t) => {
    const reason = (document.getElementById('skip-reason').value || '').trim();
    if (!reason) {
      document.getElementById('skip-error').hidden = false;
      document.getElementById('skip-reason').setAttribute('aria-invalid', 'true');
      say(`Salto sin motivo: ${t.dataset.id} sigue pendiente`, `Skip without a reason: ${t.dataset.id} stays as it is`, 'warn');
      return;
    }
    applySkip(t.dataset.id, reason);
    closeModal();
  };

  function applySkip(id, reason) {
    if (id === 'P') {
      for (const tid of Core.P_REQUIRED) {
        if (!Core.isPTrialTerminal(tid, penTrial(tid))) store.setPenTrial(tid, Object.assign({}, penTrial(tid), { na: true, notes: reason }));
      }
      sc('P').notes = reason;
      store.persist();
    } else {
      store.setScenarioResult(id, 'na', null, reason);
    }
    say(`${id} saltado: ${reason}`, `${id} skipped: ${reason}`);
    refresh();
    if (activeId === id) renderPane(true);
  }

  // Collapses the evidence codes into a few readable lines.
  function missingList(codes) {
    const line = (es, en) => `<li>${biInline(esc(es), esc(en))}</li>`;
    const out = [];
    const trials = codes.filter((c) => /^trial:P\d$/.test(c)).map((c) => c.slice(6));
    if (codes.includes('operator:gxModel')) out.push(line('Falta el modelo GX (tarjeta A, Ajustes → Acerca de)', 'GX model missing (card A, Settings → About)'));
    if (codes.includes('scenario:A')) out.push(line('A sin terminar (o n/a sin motivo)', 'A not terminal (or n/a without a reason)'));
    if (trials.length) out.push(line(`Ensayos sin respuesta (o n/a sin motivo): ${trials.join(', ')}`, `Trials without an answer (or n/a without a reason): ${trials.join(', ')}`));
    return out.join('');
  }

  const optionalLine = () => {
    const done = store.state.evidence.optional.done;
    return biInline('Opcionales hechos', 'Optional done') + `: <span class="probe-mono">${done.length ? esc(done.join(', ')) : '—'}</span>`;
  };

  // P6 completeness gate
  function openGate() {
    const ev = store.state.evidence;
    const body = `<p>${biInline('evidence.complete: no — falta el modelo GX, A o P1–P5; no es evidencia GX', 'evidence.complete: no — GX model, A or P1–P5 missing; not GX evidence')}</p>
      <p class="t-small">${biInline('Faltan', 'Missing')}:</p><ul class="probe-list-plain">${missingList(ev.missing)}</ul>
      <p class="t-caption">${optionalLine()}</p>`;
    const foot = `${btn('modal-close', 'Volver', 'Back', { variant: 'secondary' })}${btn('gate-export', 'Exportar de todos modos · evidence.complete: false', 'Export anyway · evidence.complete: false')}`;
    openModal(dialogShell('evidence.complete: no', 'evidence.complete: no', body, foot), { focus: '[data-act="modal-close"].ds-btn' });
  }

  acts['gate-export'] = () => { closeModal(true); downloadExport(); };

  function openReset() {
    const body = `<p>${biInline('Se borrará la visita guardada en este navegador.', 'The visit saved in this browser will be erased.')}</p>`;
    const foot = `${btn('modal-close', 'Cancelar', 'Cancel', { variant: 'ghost' })}${btn('reset-confirm', 'Reiniciar', 'Reset', { variant: 'danger' })}`;
    openModal(dialogShell('¿Reiniciar la visita?', 'Reset the visit?', body, foot), { focus: '[data-act="modal-close"].ds-btn' });
  }

  acts['reset-confirm'] = () => {
    closeModal(true);
    stopAllActivity();
    store.clearSaved();
    clearPrev();
    pendingRestore = null;
    resetSceneState();
    store.state = store.createInitialState();
    collectBasicFingerprint();
    say('Visita reiniciada', 'Visit reset');
    renderBanner();
    refresh();
    selectScenario('A');
  };

  /* ------------------------------------------------------------------ export / copy log */

  function exportJsonText() { return safeJson(store.exportPayload(), 2); }

  function downloadExport() {
    const payload = store.exportPayload();
    const name = Core.exportFilename(new Date(payload.exportedAt), 'json');
    try {
      downloadFile(name, 'application/json', safeJson(payload, 2));
      const prior = sc('G').payload || {};
      store.setScenarioResult('G', 'pass', Object.assign({}, prior, { exports: (prior.exports || []).concat([{ at: payload.exportedAt, filename: name, evidenceComplete: payload.evidence.complete }]) }));
      say(`Exportado ${name} · evidence.complete: ${payload.evidence.complete}`, `Exported ${name} · evidence.complete: ${payload.evidence.complete}`);
    } catch (e) {
      say('La descarga falló: usa «Mostrar JSON» y copia', 'Download failed: use “Show JSON” and copy', 'error');
      selectScenario('G');
    }
    refresh();
    if (activeId === 'G') renderPane(true);
  }

  function logText() {
    return store.state.log.map((l) => `[${l.ts}] [${l.level.toUpperCase()}] ${l.message}`).join('\n');
  }

  async function copyLogAction() {
    const ok = await copyText(logText());
    say(ok ? 'Registro copiado al portapapeles' : 'No se pudo copiar: abre G y copia el JSON', ok ? 'Log copied to clipboard' : 'Copy failed: open G and copy the JSON', ok ? 'info' : 'warn');
  }

  function exportClicked() {
    store.updateEvidence();
    if (Core.needsIncompleteWarning('export', store.state.evidence)) openGate();
    else downloadExport();
  }

  /* ------------------------------------------------------------------ pane routing */

  function stopAllActivity() {
    if (paneCleanup) { try { paneCleanup(); } catch (_) { /* ignore */ } paneCleanup = null; }
  }

  function selectScenario(id, scrollCard) {
    stopAllActivity();
    activeId = id;
    renderList();
    renderRail();
    renderPane(false);
    if (scrollCard) {
      const card = el.list.querySelector(`[data-id="${id}"]`);
      if (card && card.scrollIntoView) card.scrollIntoView({ block: 'nearest' });
    }
  }

  // A, P and G can be skipped with a reason; H items each carry their own n/a.
  function paneHead() {
    const m = meta(activeId);
    const status = statusOf(activeId);
    const canSkip = activeId !== 'H' && (!isTerminalStatus(status) || status === 'na');
    return `<div class="probe-pane__head"><span class="probe-pane__letter">${m.id}</span><h2 class="probe-pane__title">${bi(m.es, m.en)}</h2><span class="probe-pane__status">${statusBadge(status)}</span>
      <div class="probe-pane__tools">${activeId === 'H' ? '' : btn('skip', 'Saltar…', 'Skip…', { variant: 'ghost', attrs: `data-id="${activeId}"`, disabled: !canSkip, icon: 'arrow-right' })}</div></div>`;
  }

  const PANES = {};

  function focusKey(node) {
    if (!node || node === document.body) return null;
    if (node.dataset && node.dataset.fk) return node.dataset.fk;
    if (node.name && node.value !== undefined && node.type !== 'text') return node.name + '|' + node.value;
    if (node.dataset && node.dataset.act) return node.dataset.act + '|' + (node.dataset.tid || node.dataset.id || node.dataset.key || '');
    return null;
  }

  function renderPane(keepScroll) {
    const top = keepScroll ? el.pane.scrollTop : 0;
    const fk = keepScroll && el.pane.contains(document.activeElement) ? focusKey(document.activeElement) : null;
    const pane = PANES[activeId];
    if (paneCleanup) { const prev = paneCleanup; paneCleanup = null; (prev.soft || prev)(); }
    let html;
    try { html = pane.html(); } catch (err) {
      html = notice('Este escenario guardado tiene un formato inesperado; los datos siguen en el JSON.', 'This saved scenario has an unexpected format; the data is still in the JSON.', 'triangle-alert') + dump(activeId === 'H' ? store.state.overlayFollow : (sc(activeId).payload || {}));
    }
    el.pane.innerHTML = paneHead() + html;
    el.pane.querySelectorAll('[data-pct]').forEach((n) => { n.style.width = n.dataset.pct + '%'; });
    if (pane.bind) { const cleanup = pane.bind(); if (cleanup) paneCleanup = cleanup; }
    el.pane.scrollTop = top;
    if (fk) {
      const nodes = el.pane.querySelectorAll('input, button, textarea');
      for (const n of nodes) { if (focusKey(n) === fk && !n.disabled) { n.focus({ preventScroll: true }); break; } }
    }
  }

  function afterChange(opts) {
    refresh();
    renderLog();
    if (!opts || opts.pane !== false) renderPane(true);
  }

  /* ------------------------------------------------------------------ A: environment and the GX model */

  function gxStateHtml() {
    return reqMissing('operator:gxModel')
      ? `${ic('triangle-alert', 'sm')} ${biInline('Sin modelo GX la visita no es evidencia GX.', 'Without a GX model the visit is not GX evidence.')}`
      : `${ic('circle-check', 'sm')} ${biInline('Modelo GX registrado: confirma el tablero.', 'GX model recorded: it confirms the board.')}`;
  }

  PANES.A = {
    html() {
      const s = sc('A');
      const p = s.payload;
      const o = store.state.operator;
      const gxMissing = reqMissing('operator:gxModel');
      let result = '';
      if (p) {
        const h = store.state.host;
        const conf = confidenceWord(h.confidence);
        const ra = p.relatedApps;
        const raText = ra.invoked ? (ra.error ? `error: ${esc(ra.error)}` : `[${ra.result.map((a) => esc(a.id)).join(', ')}] (${ra.result.length})`) : `no invocado: ${esc(ra.reason)}`;
        result = `<div class="probe-block probe-block--tinted"><div class="probe-big"><span>${esc(h.classification)}</span>${bi('confianza ' + conf[0] + ' (' + Math.round(h.confidence * 100) + ' %)', 'confidence ' + conf[1])}</div>
          <p class="probe-note">${esc(h.reason || '')}${ra.error ? ` — <span lang="es">API con error: registrado</span> / <span lang="en">API error: logged</span>` : ''}</p></div>
          ${kv([
            ['User agent', 'User agent', esc(p.userAgent)],
            ['Plataforma · proveedor', 'Platform · vendor', `${esc(p.platform)} · ${esc(p.vendor)}`],
            ['Puntos táctiles máx.', 'maxTouchPoints', p.maxTouchPoints],
            ['Idioma', 'Language', esc(p.language)],
            ['Viewport CSS · DPR', 'CSS viewport · DPR', `${p.viewport.width} × ${p.viewport.height} · ${p.viewport.dpr}`],
            ['Escala visualViewport', 'visualViewport scale', p.visualViewportScale == null ? 'n/a' : p.visualViewportScale],
            ['Modo de visualización', 'Display mode', `standalone ${p.displayMode.standalone ? 'sí/yes' : 'no'} · TWA ${p.twa ? 'sí/yes' : 'no'}`],
            ['URL', 'location.href', esc(p.href)],
            ['Servido como', 'Served as', `${esc(p.servedAs)} · ${p.isSecureContext ? 'contexto seguro / secure context' : 'sin contexto seguro / not secure'}`],
            ['Coincide /am30|smartemb/', 'UA matches /am30|smartemb/', p.uaIqMatch ? 'sí / yes' : 'no'],
            ['getInstalledRelatedApps()', 'getInstalledRelatedApps()', raText]
          ])}`;
      }
      return `<p class="probe-lead"><span lang="es">Mide el navegador, no lo supone. El modelo GX es obligatorio: es lo único que confirma el tablero.</span><span class="en" lang="en">Measure the browser, do not assume. The GX model is required: it is the only thing that confirms the board.</span></p>
        <div class="probe-block ${gxMissing ? 'probe-block--warn' : 'probe-block--tinted'}">
          <h3 class="probe-block__title">${biInline('Modelo GX (obligatorio)', 'GX model (required)')}</h3>
          <div class="probe-grid2">
            ${field(['Modelo GX · obligatorio', 'GX model · required'], 'Ajustes → Acerca de / Settings → About', `<input class="ds-input" type="text" data-chg="op-text" data-key="gxModel" value="${esc(o.gxModel)}" placeholder="SBID-GX…" required aria-required="true"${gxMissing ? ' aria-invalid="true"' : ''} aria-describedby="a-gx-state" autocomplete="off" autocapitalize="off" spellcheck="false">`)}
            ${field(['¿Chrome y/o app Navegador SMART?', 'Chrome and/or SMART Browser app?'], '', `<input class="ds-input" type="text" data-chg="op-text" data-key="browsers" value="${esc(o.browsers)}" autocomplete="off" spellcheck="false">`)}
          </div>
          <p class="probe-note" id="a-gx-state" role="status">${gxStateHtml()}</p>
        </div>
        <div class="probe-row">${btn('a-run', p ? 'Ejecutar de nuevo' : 'Ejecutar A', p ? 'Run again' : 'Run A', { icon: 'play', disabled: s.status === 'running' })}</div>
        ${s.status === 'running' ? notice('Recogiendo datos; getInstalledRelatedApps puede tardar.', 'Collecting data; getInstalledRelatedApps may stall.', 'clock') : ''}
        ${result}`;
    }
  };
  acts['op-text'] = (t) => {
    const key = t.dataset.key;
    store.state.operator[key] = t.value;
    store.updateEvidence();
    store.persist();
    if (key === 'gxModel') {
      const missing = reqMissing('operator:gxModel');
      if (missing) t.setAttribute('aria-invalid', 'true'); else t.removeAttribute('aria-invalid');
      const n = document.getElementById('a-gx-state');
      if (n) n.innerHTML = gxStateHtml();
      const block = n && n.closest('.probe-block');
      if (block) { block.classList.toggle('probe-block--warn', missing); block.classList.toggle('probe-block--tinted', !missing); }
      renderList();
      renderRail();
    }
    renderHead();
  };
  acts['a-run'] = async () => {
    store.setScenarioResult('A', 'running');
    say('A: recogiendo huella de entorno…', 'A: collecting environment fingerprint…');
    afterChange();
    const fp = await fingerprint();
    const iq = fp.relatedApps.result ? fp.relatedApps.result.some((a) => /com\.smarttech\.iq/i.test(a.id || '')) : false;
    const res = collectBasicFingerprint({ isIqAppDetected: iq });
    store.setScenarioResult('A', 'pass', fp);
    say(`A terminado: host ${res.classification} (${Math.round(res.confidence * 100)} %)`, `A finished: host ${res.classification} (${Math.round(res.confidence * 100)} %)`);
    afterChange({ pane: activeId === 'A' });
  };

  /* ------------------------------------------------------------------ G: storage and export */

  async function storageSmoke() {
    const r = { at: new Date().toISOString() };
    try { const k = 'smart-board-probe:smoke'; localStorage.setItem(k, '1'); r.localStorage = { ok: localStorage.getItem(k) === '1' }; localStorage.removeItem(k); }
    catch (e) { r.localStorage = { ok: false, error: errStr(e) }; }
    try {
      r.indexedDB = await withTimeout(new Promise((resolve, reject) => {
        const open = indexedDB.open('smart-board-probe-smoke', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('kv');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('kv', 'readwrite');
          tx.objectStore('kv').put('1', 'k');
          const get = tx.objectStore('kv').get('k');
          tx.oncomplete = () => { db.close(); indexedDB.deleteDatabase('smart-board-probe-smoke'); resolve({ ok: get.result === '1' }); };
          tx.onerror = () => reject(tx.error);
        };
      }), 4000);
    } catch (e) { r.indexedDB = { ok: false, error: errStr(e) }; }
    try {
      if (navigator.storage && navigator.storage.estimate) { const est = await navigator.storage.estimate(); r.quota = { usage: est.usage, quota: est.quota }; }
    } catch (e) { r.quota = { error: errStr(e) }; }
    return r;
  }

  let gShowJson = false;

  PANES.G = {
    html() {
      const s = sc('G');
      const p = s.payload || {};
      const ev = store.state.evidence;
      const smoke = p.smoke;
      const summary = BILINGUAL.scenarios.filter((m) => m.id !== 'G' && m.card !== false).map((m) => `<li class="probe-sumrow">${bi(m.id + ' · ' + m.es, m.en)}${statusBadge(statusOf(m.id))}</li>`).join('');
      const lastExport = p.exports && p.exports.length ? p.exports[p.exports.length - 1] : null;
      return `<h3 class="probe-s__title" id="save-title">① ${biInline('Guardar', 'Save')}</h3>
        <p class="probe-lead"><span lang="es">Comprueba el almacenamiento, exporta el JSON y copia el registro. Deja la pestaña abierta hasta que el archivo esté en Descargas.</span><span class="en" lang="en">Check storage, export the JSON and copy the log. Leave the tab open until the file is in Downloads.</span></p>
        ${lastExport ? `<p class="probe-note"><span class="probe-mono">${esc(lastExport.filename)} · ${hhmm(lastExport.at)}</span></p>` : ''}
        <div class="probe-row">
          ${btn('g-export', 'Exportar JSON', 'Export JSON', { icon: 'download' })}
          ${btn('g-copy-json', 'Copiar JSON', 'Copy JSON', { variant: 'secondary', icon: 'clipboard-list' })}
          ${btn('g-copy-log', 'Copiar registro', 'Copy log', { variant: 'secondary', icon: 'clipboard-list' })}
          ${btn('g-smoke', 'Probar almacenamiento', 'Test storage', { variant: 'secondary', icon: 'save' })}
          ${btn('g-show', gShowJson ? 'Ocultar JSON' : 'Mostrar JSON', gShowJson ? 'Hide JSON' : 'Show JSON', { variant: 'ghost', icon: 'eye' })}
        </div>
        <div class="probe-block ${ev.complete ? 'probe-block--tinted' : 'probe-block--warn'}">
          <h3 class="probe-block__title">${ev.complete ? biInline('evidence.complete: sí', 'evidence.complete: yes') : biInline('evidence.complete: no', 'evidence.complete: no')}</h3>
          ${ev.complete ? '' : `<ul class="probe-list-plain">${missingList(ev.missing)}</ul>`}
          <p class="probe-note">${optionalLine()}</p>
        </div>
        ${smoke ? kv([
          ['localStorage', 'localStorage', smoke.localStorage.ok ? 'ok' : esc(smoke.localStorage.error || 'fail')],
          ['indexedDB', 'indexedDB', smoke.indexedDB.ok ? 'ok' : esc(smoke.indexedDB.error || 'fail')],
          ['Cuota', 'Quota', smoke.quota ? esc(safeJson(smoke.quota)) : 'n/a']
        ]) : ''}
        <ul class="probe-checks" role="list">${summary}</ul>
        ${gShowJson ? `<label class="ds-field"><span class="ds-field__label"><span lang="es">JSON de exportación (copia manual)</span><span class="en" lang="en">Export JSON (manual copy)</span></span><textarea class="ds-input probe-json" readonly rows="14">${esc(exportJsonText())}</textarea></label>` : ''}${sendHtml()}`;
    }
  };
  acts['g-export'] = exportClicked;
  acts['g-copy-json'] = async () => { const ok = await copyText(exportJsonText()); say(ok ? 'JSON copiado' : 'No se pudo copiar el JSON: usa «Mostrar JSON»', ok ? 'JSON copied' : 'Could not copy JSON: use “Show JSON”', ok ? 'info' : 'warn'); };
  acts['g-copy-log'] = copyLogAction;
  acts['g-show'] = () => { gShowJson = !gShowJson; renderPane(true); };
  acts['g-smoke'] = async () => {
    const smoke = await storageSmoke();
    const prior = sc('G').payload || {};
    store.setScenarioResult('G', 'pass', Object.assign({}, prior, { smoke }));
    say(`Almacenamiento: localStorage ${smoke.localStorage.ok}, indexedDB ${smoke.indexedDB.ok}`, `Storage: localStorage ${smoke.localStorage.ok}, indexedDB ${smoke.indexedDB.ok}`);
    afterChange();
  };

  /* ------------------------------------------------------------------ trial rows shared by P and H panes */

  const H_TRIALS = {
    H3: {
      es: 'Arrastrar (transformación CSS)', en: 'Drag (CSS transform)',
      doEs: 'Arrastra al menos 400 px en una dirección y luego toca «Zoom 150 %». No toques Restablecer.',
      doEn: 'Drag at least 400 px in one direction, then tap “Zoom 150%”. Do not press Reset.'
    },
    H3b: {
      es: 'Arrastrar (lienzo redibujado)', en: 'Drag (canvas redraw)',
      doEs: 'Arrastra al menos 400 px en una dirección. No toques Restablecer.',
      doEn: 'Drag at least 400 px in one direction. Do not press Reset.'
    }
  };
  const H_WORD = { follows: ['sigue', 'follows'], stays: ['se queda', 'stays'], partial: ['parcial', 'partial'], 'n/a': ['n/a', 'n/a'] };
  const hWord = (v) => H_WORD[v] || [String(v), String(v)];
  const isH = (id) => Boolean(H_TRIALS[id]);
  const trialName = (id) => (isH(id) ? H_TRIALS[id] : BILINGUAL.penTrials[id]);
  const answerWord = (a) => BILINGUAL.answers[a] || { es: '—', en: '—' };
  const hStatusOf = (t) => (Core.isHTrialTerminal(t) ? (t.verdict === 'n/a' ? 'na' : 'pass') : 'idle');
  const pStatusOf = (id) => {
    const t = penTrial(id);
    if (Core.isPTrialTerminal(id, t)) return t.na ? 'na' : 'pass';
    return Core.isPTrialTouched(t) ? 'running' : 'idle';
  };

  function hCount(c, key, type) {
    const v = c && c[key];
    if (typeof v === 'number') return v;
    if (!v) return 0;
    return type ? (v[type] || 0) : sumCounts(v);
  }

  // facts, not colours: counts exact, pointermove stored sampled
  function countsLine(c) {
    const ptr = (type) => POINTER_EVENTS.reduce((a, k) => a + hCount(c, k, type), 0);
    return `blur ${hCount(c, 'blur')} · focus ${hCount(c, 'focus')} · vis ${hCount(c, 'visibilitychange')} · pen ${ptr('pen')} · touch ${ptr('touch')} · mouse ${ptr('mouse')}`;
  }

  const readoutHtml = (stats) => { const r = Core.penReadout(stats); return `<span class="probe-mono">${esc(r.es)}</span><span class="probe-mono t-muted" lang="en">${esc(r.en)}</span>`; };

  function trialRowShell(id, title, sub, status) {
    return `<li class="ds-card probe-h-trial"><span class="probe-h-trial__id">${id}</span>
      <div><div>${title}</div><div class="probe-h-trial__sub">${sub}</div></div>
      <div class="probe-h-trial__acts">${statusBadge(status)}${btn('trial-open', 'Abrir', 'Open', { icon: 'play', attrs: `data-tid="${id}"` })}${btn('trial-skip', 'Saltar…', 'Skip…', { variant: 'ghost', attrs: `data-tid="${id}"` })}</div></li>`;
  }

  const noteBit = (text) => (text ? `<span>${esc(clipText(text, 60))}</span>` : '');
  const ASK_LABEL = { overlayOpened: ['Overlay se abrió', 'Overlay opened'], passedThrough: ['pasó a la página', 'passed through'], overlayDrew: ['Overlay dibujó', 'Overlay drew'] };
  const grantedWord = (g) => (g == null ? '—' : g ? biInline('concedida', 'granted') : biInline('denegada', 'refused'));

  function pTrialRow(id) {
    const d = BILINGUAL.penTrials[id];
    const t = penTrial(id);
    const bits = [];
    if (t.na) bits.push(`<span class="ds-badge">n/a</span>`);
    for (const q of d.ask) {
      const a = t.answers[q.key];
      if (q.text) { if (a) bits.push(`<span class="ds-badge ds-badge--info">${biInline('ruta', 'path')}: ${esc(clipText(a, 40))}</span>`); }
      else if (a) bits.push(`<span class="ds-badge ds-badge--info">${biInline(ASK_LABEL[q.key][0] + ': ' + answerWord(a).es, ASK_LABEL[q.key][1] + ': ' + answerWord(a).en)}</span>`);
    }
    if (id === 'P6' && (t.fullscreenGranted != null || t.displayMode)) bits.push(`<span>${biInline('pantalla completa', 'fullscreen')}: ${grantedWord(t.fullscreenGranted)} · display-mode <span class="probe-mono">${esc(t.displayMode || '—')}</span></span>`);
    if (id === 'P7' && t.file) bits.push(`<span class="probe-mono">${esc(t.file.mime)} · ${t.file.width || '?'}×${t.file.height || '?'} · ${fmtSize(t.file.byteSize)}</span>`);
    if (t.stats) bits.push(readoutHtml(t.stats));
    if (t.truncated) bits.push(`<span class="ds-badge ds-badge--warning">${biInline('truncado', 'truncated')}</span>`);
    bits.push(noteBit(t.notes));
    return trialRowShell(id, bi(d.es, d.en), bits.join(''), pStatusOf(id));
  }

  function hTrialRow(id) {
    const m = H_TRIALS[id];
    const t = hTrial(id);
    const w = hWord(t.verdict);
    const bits = [];
    if (t.verdict) {
      bits.push(`<span class="ds-badge${t.verdict === 'n/a' ? '' : ' ds-badge--info'}">${biInline(w[0], w[1])}</span>`);
      if (t.overlayOn) bits.push(`<span class="ds-badge ds-badge--warning">${ic('triangle-alert', 'sm')}Overlay ON</span>`);
      if (t.recalled) bits.push(`<span class="ds-badge">${biInline('de memoria', 'recalled')}</span>`);
      if (t.truncated) bits.push(`<span class="ds-badge ds-badge--warning">${biInline('truncado', 'truncated')}</span>`);
    }
    if (t.view) bits.push(`<span class="probe-mono">${esc(reachText(t.view.reach))}</span>`);
    if (t.counts && sumCounts(t.counts)) bits.push(`<span class="probe-mono">${esc(countsLine(t.counts))}</span>`);
    bits.push(noteBit(t.notes));
    return trialRowShell(id, bi(`${Core.SURFACE_FOR_TRIAL[id]} · ${m.es}`, m.en), bits.join(''), hStatusOf(t));
  }

  acts['trial-open'] = (t) => tOpen(t.dataset.tid);
  acts['trial-skip'] = (t) => {
    const id = t.dataset.tid;
    const n = trialName(id);
    const body = `<p>${biInline(`Saltar ${id}: ${esc(n.es)}`, `Skip ${id}: ${esc(n.en)}`)}</p>
      <label class="ds-field"><span class="ds-field__label"><span lang="es">Motivo (obligatorio)</span><span class="en" lang="en">Reason (required)</span></span><textarea class="ds-input" id="trial-skip-reason" rows="3" placeholder="no pude hacerlo / could not do it"></textarea>
        <span class="ds-field__error" id="trial-skip-error" hidden>${ic('circle-alert', 'sm')}<span>Escribe un motivo. / Write a reason.</span></span></label>`;
    const foot = `${btn('modal-close', 'Cancelar', 'Cancel', { variant: 'ghost' })}${btn('trial-skip-confirm', 'Marcar n/a', 'Mark n/a', { attrs: `data-tid="${id}"` })}`;
    openModal(dialogShell('Saltar ensayo', 'Skip trial', body, foot), { focus: '#trial-skip-reason' });
  };
  // n/a keeps what was recorded; only the result changes.
  acts['trial-skip-confirm'] = (t) => {
    const id = t.dataset.tid;
    const reason = (document.getElementById('trial-skip-reason').value || '').trim();
    if (!reason) { document.getElementById('trial-skip-error').hidden = false; return; }
    if (isH(id)) store.setHTrial(id, Object.assign({}, hTrial(id), { verdict: 'n/a', notes: reason }));
    else store.setPenTrial(id, Object.assign({}, penTrial(id), { na: true, notes: reason }));
    say(`${id}: n/a — ${reason}`, `${id}: n/a — ${reason}`);
    closeModal(true);
    afterChange();
  };

  /* ------------------------------------------------------------------ P: pen path (spec v2 §Add) */

  function lastPenTrial() {
    let best = null;
    for (const id of Core.P_IDS) {
      const t = penTrial(id);
      if (t.recordedAt && t.stats && (!best || t.recordedAt > penTrial(best).recordedAt)) best = id;
    }
    return best;
  }

  PANES.P = {
    html() {
      const last = lastPenTrial();
      const readout = last
        ? `<div class="probe-block probe-block--tinted" role="status"><h3 class="probe-block__title">${biInline('Lectura', 'Readout')} · ${last}</h3><p class="probe-note">${readoutHtml(penTrial(last).stats)}</p></div>`
        : '';
      return `<p class="probe-lead"><span lang="es">Cada ensayo abre un panel a pantalla completa y graba lo que llega a la página. Esta página no dibuja nada: cualquier tinta que veas es de Overlay.</span><span class="en" lang="en">Each trial opens a full-screen pad and records what reaches the page. This page draws nothing: any ink you see is Overlay’s.</span></p>
        ${readout}
        <h3 class="probe-block__title">${biInline('Obligatorios', 'Required')} <span class="ds-badge">${pReqDone()}/5</span></h3>
        <ul class="probe-h-trials" role="list">${Core.P_REQUIRED.map(pTrialRow).join('')}</ul>
        <p class="probe-h-rule t-caption">${biInline('Si hay tiempo', 'If time')}</p>
        <ul class="probe-h-trials" role="list">${Core.P_OPTIONAL.map(pTrialRow).join('')}</ul>`;
    }
  };

  /* ------------------------------------------------------------------ H: H3 retest, H3b, H5g, H6 */

  function h5gRow() {
    const a = store.state.overlayFollow.h5g;
    const opts = Core.ANSWERS.map((v) => radio('h5g', v, a.answer === v, false, answerWord(v).es, answerWord(v).en, 'data-chg="h5g-ans"')).join('');
    return `<div class="probe-h-h5"><div>${bi('H5g · ¿Ajustes de GX tiene una opción de lápiz / Overlay automático?', 'Does GX Settings have a pen-pickup / Overlay auto-launch setting?')}</div>
      <div class="probe-h-opts" role="radiogroup" aria-label="H5g">${opts}</div>
      <input class="ds-input" type="text" data-chg="h5g-note" value="${esc(a.note)}" placeholder="ruta de ajustes y valores / settings path and values" autocomplete="off" aria-label="H5g ruta / path"></div>`;
  }

  const h6 = () => store.state.overlayFollow.h6;

  function hShareHtml() {
    const installed = window.matchMedia('(display-mode: standalone)').matches;
    const s = h6();
    const files = s.files;
    const a = sc('A').payload;
    const vp = a && a.viewport ? `${a.viewport.width}×${a.viewport.height}` : `${window.innerWidth}×${window.innerHeight}`;
    let body;
    if (files.length) {
      body = files.map((f) => (f.error
        ? `<div class="probe-h-recv">${notice('No se pudo leer el archivo', 'The file could not be read', 'circle-alert')}</div>`
        : `<div class="probe-h-recv"><div class="probe-h-thumb" aria-hidden="true">${esc(f.mime || '?')}</div><div>
            <p class="probe-mono">${esc(f.mime)} · ${fmtSize(f.byteSize)} · ${f.width ? `${f.width}×${f.height}` : '—'} · ${biInline('transparencia', 'has alpha')}: ${f.hasAlpha === true ? 'sí / yes' : f.hasAlpha === false ? 'no' : 'desconocido / unknown'}</p>
            <p class="probe-note">${biInline('Viewport de la página', 'Page viewport')}: <span class="probe-mono">${esc(vp)}</span></p>
            <p class="probe-note">${biInline('El archivo no se guarda ni se envía', 'The file is neither stored nor sent')}</p></div></div>`)).join('');
    } else if (s.status === 'na') {
      body = `<p class="probe-note">n/a — ${esc(s.notes)}</p>`;
    } else if (!installed) {
      body = `<p class="probe-note"><span lang="es">Instala la sonda: menú ⋮ de Chrome → Instalar aplicación.</span><span class="en" lang="en">Install the probe: Chrome ⋮ menu → Install app.</span></p>${tLive.install ? `<div class="probe-row">${btn('h6-install', 'Instalar', 'Install', { icon: 'download' })}</div>` : ''}`;
    } else {
      body = `<p class="probe-note"><span lang="es">Abre Overlay, escribe, y elige Compartir → Sonda.</span><span class="en" lang="en">Open Overlay, write, then choose Share → Probe.</span></p>
        <div class="probe-row">${btn('h6-na-toggle', 'No llegó nada · n/a…', 'Nothing arrived · n/a…', { variant: 'ghost' })}</div>
        ${tLive.h6Na ? `<div class="probe-block">${field(['Motivo (obligatorio)', 'Reason (required)'], '', '<input class="ds-input" type="text" id="h6-na-reason" autocomplete="off">')}<div class="probe-row">${btn('h6-na-confirm', 'Marcar n/a', 'Mark n/a')}</div></div>` : ''}`;
    }
    return `<div class="probe-block"><h3 class="probe-block__title">H6 · ${biInline('Compartir desde Overlay → sonda', 'Share from Overlay → probe')} ${statusBadge(s.status)}</h3>${body}</div>`;
  }

  PANES.H = {
    html() {
      const done = Core.H_IDS.filter((id) => Core.isHTrialTerminal(hTrial(id))).length;
      return `<p class="probe-lead"><span lang="es">Opcional. Overlay ON y lápiz de bandeja: marca junto a la fila 08 y mueve el contenido con el dedo. Esta página no dibuja: cualquier marca es de Overlay.</span><span class="en" lang="en">Optional. Overlay ON and the tray pen: mark beside row 08, then move the content with a finger. This page draws nothing: any mark is Overlay’s.</span></p>
        <h3 class="probe-block__title">${biInline('Ensayos', 'Trials')} <span class="ds-badge">${done}/2</span></h3>
        <ul class="probe-h-trials" role="list">${Core.H_IDS.map(hTrialRow).join('')}</ul>
        <div class="probe-block"><h3 class="probe-block__title">H5g · ${biInline('Ajuste del lápiz', 'Pen setting')}</h3>${h5gRow()}</div>
        ${hShareHtml()}`;
    }
  };

  acts['h5g-ans'] = (t) => { store.setH5g(t.value, store.state.overlayFollow.h5g.note); say(`H5g: ${t.value}`, `H5g: ${t.value}`); afterChange(); };
  acts['h5g-note'] = (t) => store.setH5gNote(t.value);
  acts['h6-na-toggle'] = () => { tLive.h6Na = !tLive.h6Na; renderPane(true); };
  acts['h6-na-confirm'] = () => {
    const reason = (document.getElementById('h6-na-reason').value || '').trim();
    if (!reason) { document.getElementById('h6-na-reason').setAttribute('aria-invalid', 'true'); return; }
    store.setH6({ status: 'na', notes: reason });
    tLive.h6Na = false;
    say(`H6: n/a — ${reason}`, `H6: n/a — ${reason}`);
    afterChange();
  };
  acts['h6-install'] = async () => {
    const prompt = tLive.install;
    if (!prompt) return;
    tLive.install = null;
    try { await prompt.prompt(); } catch (_) { /* dismissed */ }
    if (activeId === 'H') renderPane(true);
  };

  /* ---- received share (H6): the installed PWA window gets a redirect with metadata only; the file is already gone */

  const SHARE_KEY = 'smart-board-probe:share';
  let pendingShare = [];

  function readShareList() {
    try { const raw = ls && ls.getItem(SHARE_KEY); const list = raw ? JSON.parse(raw) : []; return Array.isArray(list) ? list.slice(-10) : []; } catch (_) { return []; }
  }
  function saveShareList(list) {
    if (!ls) return;
    try { if (list.length) ls.setItem(SHARE_KEY, JSON.stringify(list)); else ls.removeItem(SHARE_KEY); } catch (_) { /* quota */ }
  }

  function takeShareFromUrl() {
    let packed = null;
    try { packed = new URLSearchParams(window.location.search).get('share'); } catch (_) { return; }
    if (!packed) return;
    let rec;
    try {
      const m = JSON.parse(atob(packed.replace(/-/g, '+').replace(/_/g, '/')));
      rec = m && m.error
        ? { error: 'unreadable', at: new Date().toISOString() }
        : { mime: String(m.mime || '').slice(0, 60), byteSize: Number(m.byteSize) || 0, width: m.width == null ? null : Number(m.width), height: m.height == null ? null : Number(m.height), hasAlpha: typeof m.hasAlpha === 'boolean' ? m.hasAlpha : null, at: new Date().toISOString() };
    } catch (_) {
      rec = { error: 'unreadable', at: new Date().toISOString() };
    }
    pendingShare = pendingShare.concat([rec]);
    saveShareList(pendingShare);
    try { window.history.replaceState(null, '', window.location.pathname + window.location.hash); } catch (_) { /* ignore */ }
  }

  function renderShareBanner() {
    if (!pendingShare.length) { el.shareBanner.hidden = true; el.shareBanner.innerHTML = ''; return; }
    const last = pendingShare[pendingShare.length - 1];
    const what = last.error
      ? ['No se pudo leer el archivo recibido', 'The received file could not be read']
      : [`Archivo recibido: ${esc(last.mime)} ${last.width ? last.width + '×' + last.height : ''} · ${fmtSize(last.byteSize)}`, `File received: ${esc(last.mime)} ${last.width ? last.width + '×' + last.height : ''} · ${fmtSize(last.byteSize)}`];
    const canRestore = pendingRestore && pendingRestore.state;
    el.shareBanner.hidden = false;
    el.shareBanner.innerHTML = `<div class="ds-banner" role="status">${ic('image', 'lg')}<div class="ds-banner__text"><span lang="es">${what[0]}</span><span class="ds-banner__en" lang="en">${what[1]}</span></div><div class="probe-banner-actions">${canRestore ? btn('share-restore', 'Restaurar visita y añadir a H6', 'Restore the visit and add to H6', { variant: 'secondary' }) : ''}${btn('share-add', canRestore ? 'Añadir a visita vacía' : 'Añadir a la visita', canRestore ? 'Add to an empty visit' : 'Add to the visit', { variant: 'secondary' })}${btn('share-ignore', 'Ignorar', 'Ignore', { variant: 'secondary' })}</div></div>`;
  }

  // H6 never persists the file: only metadata is appended, and a restore never overwrites H state.
  function h6Append(list) {
    const files = h6().files.concat(list.map((r) => { const o = Object.assign({}, r); o.receivedAt = o.at; delete o.at; return o; }));
    const ok = files.some((f) => !f.error);
    store.setH6({ files, status: ok ? 'pass' : 'na', notes: ok ? '' : 'No se pudo leer el archivo / the file could not be read' });
    say(`H6: ${list.length} archivo(s) recibido(s) (solo metadatos)`, `H6: ${list.length} file(s) received (metadata only)`);
  }
  function clearShare() { pendingShare = []; saveShareList([]); renderShareBanner(); }

  acts['share-restore'] = () => {
    const list = pendingShare;
    acts['restore-yes']();
    claimWriter();
    h6Append(list);
    clearShare();
    refresh();
    selectScenario('H');
  };
  acts['share-add'] = () => { const list = pendingShare; h6Append(list); clearShare(); refresh(); selectScenario('H'); };
  acts['share-ignore'] = () => { clearShare(); say('Archivo recibido ignorado', 'Received file ignored'); };

  /* ---- single writer: the share opens the installed PWA window; two windows must not overwrite each other silently */

  const WRITER_KEY = 'smart-board-probe:writer';
  const windowId = Math.random().toString(36).slice(2, 10);
  let writerLost = false;

  function claimWriter() {
    if (ls) { try { ls.setItem(WRITER_KEY, windowId); } catch (_) { /* ignore */ } }
    writerLost = false;
    renderWriterBanner();
  }
  function renderWriterBanner() {
    if (!writerLost) { el.writerBanner.hidden = true; el.writerBanner.innerHTML = ''; return; }
    el.writerBanner.hidden = false;
    el.writerBanner.innerHTML = `<div class="ds-banner" role="status">${ic('triangle-alert', 'lg')}<div class="ds-banner__text"><span lang="es">Otra ventana activa: esta ventana ya no guarda la visita.</span><span class="ds-banner__en" lang="en">Another window is active: this window no longer saves the visit.</span></div><div class="probe-banner-actions">${btn('writer-take', 'Tomar el control', 'Take control', { variant: 'secondary' })}</div></div>`;
  }
  acts['writer-take'] = () => { store.storage = ls; store.persist(); claimWriter(); say('Esta ventana vuelve a guardar la visita', 'This window saves the visit again'); };

  /* ------------------------------------------------------------------ trial takeover: surfaces (S-pad, S-xform, S-canvas) + dock */

  const tLive = {
    open: null, kind: null, spec: null, draft: null, recorder: null, recorderError: false, running: false, t0: 0, elapsed: 0, timerId: 0,
    side: 'right', sheet: 'peek', err: null, saved: false, still: false, summary: null, tapTimes: [], recOffs: [], offs: [],
    paneScroll: 0, xf: { scale: 1, tx: 0, ty: 0 }, drag: { x: 0, y: 0, reach: 0 }, install: null, h6Na: false, ro: null, raf: 0
  };

  const rowH = () => (window.matchMedia('(max-width: 799px)').matches ? 56 : 72);
  const rowCount = (spec) => Math.max(spec.rows, Math.ceil((6 * window.innerHeight) / rowH()));
  const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(Math.round(n));
  function reachText(reach) {
    const r = Math.round(reach || 0);
    return `máx. ${r} px en una dirección / max ${r} px one way${r >= 400 ? ' ✓' : ''}`;
  }

  function hRowsHtml(spec) {
    let out = '';
    for (let n = 1, count = rowCount(spec); n <= count; n++) {
      const num = String(n).padStart(3, '0');
      const cls = `probe-h-row${n % 5 === 0 ? ' probe-h-row--5' : ''}${n === spec.targetRow ? ' probe-h-row--target' : ''}`;
      const label = n % 20 === 0 ? `<span class="probe-h-band">═══ ${num} ═══</span>` : `<span class="probe-h-num">${num}</span>`;
      const extra = (n === 1 ? '<span class="probe-h-start">▲ START</span><span class="probe-h-cross">+</span>' : '')
        + (n === spec.targetRow ? '<span class="probe-h-ring"></span><span class="probe-h-mark">ESCRIBE AQUÍ / WRITE HERE ◀</span>' : '');
      out += `<div class="${cls}" data-n="${n}"><span class="probe-h-ruler">${num}</span>${label}${extra}</div>`;
    }
    return out;
  }

  // No surface draws ink: no ink handler anywhere. The pad is blank; S-xform and S-canvas only show the numbered rows.
  function surfaceHtml(spec) {
    if (spec.id === 'S-pad') {
      return `<div class="probe-h-surf probe-h-surf--pad" id="h-surf" role="application" aria-label="Panel de escritura / Writing pad">
        <p class="probe-p-padlabel"><span lang="es">Escribe aquí</span><span lang="en">Write here</span><small lang="es">La página no dibuja: la tinta que veas es de Overlay.</small><small lang="en">The page draws nothing: any ink you see is Overlay’s.</small></p></div>`;
    }
    if (spec.id === 'S-canvas') {
      return `<div class="probe-h-surf probe-h-surf--canvas" id="h-surf"><canvas class="probe-h-canvas" id="h-canvas" role="img" aria-label="Filas numeradas en un lienzo / Numbered rows on a canvas"></canvas></div>`;
    }
    return `<div class="probe-h-surf probe-h-surf--xform" id="h-surf"><div class="probe-h-xview" id="h-xview"><div class="probe-h-xrows" id="h-xrows">${hRowsHtml(spec)}</div></div>
      <div class="probe-h-xui" role="group" aria-label="Zoom">
        <button type="button" class="ds-iconbtn ds-iconbtn--board" data-act="h-xz" data-delta="-0.25" aria-label="Alejar / Zoom out">${ic('minus', 'xl')}</button>
        <span class="probe-h-xzoom" id="h-xzoom" role="status">100%</span>
        <button type="button" class="ds-iconbtn ds-iconbtn--board" data-act="h-xz" data-delta="0.25" aria-label="Acercar / Zoom in">${ic('plus', 'xl')}</button>
        ${btn('h-x150', 'Zoom 150 %', 'Zoom 150%', { variant: 'secondary', icon: 'zoom-in' })}
        ${btn('h-xreset', 'Restablecer', 'Reset view', { variant: 'secondary', icon: 'rotate-cw' })}
      </div></div>`;
  }

  /* ---- S-xform (H3): the rows move with a CSS transform */

  function xformApply() {
    const rows = document.getElementById('h-xrows');
    if (!rows) return;
    const v = tLive.xf;
    rows.style.transform = `translate(${v.tx}px, ${v.ty}px) scale(${v.scale})`;
    setText('h-xzoom', Math.round(v.scale * 100) + '%');
  }
  function xformScale(next) {
    const view = document.getElementById('h-xview');
    if (!view) return;
    const v = tLive.xf;
    const s = Math.min(4, Math.max(0.25, Number(next.toFixed(2))));
    const cx = view.clientWidth / 2;
    const cy = view.clientHeight / 2;
    const px = (cx - v.tx) / v.scale;
    const py = (cy - v.ty) / v.scale;
    v.scale = s; v.tx = cx - px * s; v.ty = cy - py * s;
    xformApply();
    recordView();
  }
  acts['h-xz'] = (t) => xformScale(tLive.xf.scale + Number(t.dataset.delta));
  acts['h-x150'] = () => xformScale(1.5);
  acts['h-xreset'] = () => { tLive.xf = { scale: 1, tx: 0, ty: 0 }; xformApply(); recordView(); };

  /* ---- S-canvas (H3b): the same rows painted on a <canvas>, repainted on drag. The canvas element never moves. */

  function canvasFit() {
    const canvas = document.getElementById('h-canvas');
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    canvasDraw();
  }

  function canvasDraw() {
    const canvas = document.getElementById('h-canvas');
    if (!canvas || !tLive.spec) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.width / dpr;
    const h = canvas.height / dpr;
    const ctx = canvas.getContext('2d');
    const rh = rowH();
    const { tx, ty } = tLive.xf;
    const mono = tok('--probe-font-mono');
    const sans = tok('--font-sans');
    const ink = tok('--color-ink');
    const line = tok('--border-strong');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = tok('--color-paper');
    ctx.fillRect(0, 0, w, h);
    ctx.translate(tx, ty);
    const total = rowCount(tLive.spec);
    const first = Math.max(1, Math.floor(-ty / rh));
    const last = Math.min(total, Math.ceil((h - ty) / rh) + 1);
    ctx.textBaseline = 'middle';
    for (let n = first; n <= last; n++) {
      const y = (n - 1) * rh;
      const mid = y + rh / 2;
      const num = String(n).padStart(3, '0');
      if (n % 20 === 0) {
        ctx.fillStyle = tok('--color-yellow-pale');
        ctx.fillRect(0, y, w, rh);
        ctx.fillStyle = ink;
        ctx.font = `bold ${Math.round(rh * 0.5)}px ${mono}`;
        ctx.textAlign = 'center';
        ctx.fillText(`═══ ${num} ═══`, w / 2, mid);
      }
      ctx.fillStyle = tok('--text-muted');
      ctx.font = `${Math.round(rh * 0.33)}px ${mono}`;
      ctx.textAlign = 'right';
      ctx.fillText(num, 68, mid);
      ctx.strokeStyle = line;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(76, y); ctx.lineTo(76, y + rh); ctx.stroke();
      if (n % 20 !== 0) {
        ctx.fillStyle = ink;
        ctx.font = `bold ${Math.round(rh * 0.5)}px ${mono}`;
        ctx.textAlign = 'left';
        ctx.fillText(num, 92, mid);
      }
      if (n === 1) {
        ctx.font = `bold ${Math.round(rh * 0.4)}px ${mono}`;
        ctx.textAlign = 'left';
        ctx.fillText('▲ START', 230, mid);
        ctx.fillText('+', 4, y + rh * 0.3);
      }
      if (n === tLive.spec.targetRow) {
        ctx.strokeStyle = ink;
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.ellipse(305, mid, 55, 28, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.font = `bold ${Math.round(rh * 0.45)}px ${sans}`;
        ctx.textAlign = 'left';
        ctx.fillText('ESCRIBE AQUÍ / WRITE HERE ◀', 390, mid);
      }
      ctx.strokeStyle = n % 5 === 0 ? ink : line;
      ctx.lineWidth = n % 5 === 0 ? 4 : 2;
      ctx.beginPath(); ctx.moveTo(0, y + rh); ctx.lineTo(w, y + rh); ctx.stroke();
    }
  }

  const canvasRedraw = () => {
    if (tLive.raf) return;
    tLive.raf = requestAnimationFrame(() => { tLive.raf = 0; canvasDraw(); });
  };

  // H3 / H3b: the net view offset and the longest one-way drag go into the timeline and the trial.
  function recordView() {
    setText('h-delta', deltaText());
    if (tLive.running && tLive.recorder) {
      const v = tLive.xf;
      tLive.recorder.add({ kind: 'view', t: Date.now(), tx: Math.round(v.tx), ty: Math.round(v.ty), scale: v.scale, reach: Math.round(tLive.drag.reach) });
    }
  }
  const deltaText = () => `Δx ${signed(tLive.xf.tx)} px · Δy ${signed(tLive.xf.ty)} px · ${reachText(tLive.drag.reach)}`;

  function bindSurface() {
    const on = (t, type, fn, o) => { t.addEventListener(type, fn, o); tLive.offs.push(() => t.removeEventListener(type, fn, o)); };
    if (window.visualViewport) { on(window.visualViewport, 'resize', dockTrack); on(window.visualViewport, 'scroll', dockTrack); }
    const surf = document.getElementById('h-surf');
    // a long press or palm must not open a menu or select text over the pad
    on(surf, 'contextmenu', (e) => e.preventDefault());
    const drag = document.getElementById('h-xview') || document.getElementById('h-canvas');
    if (!drag) return;
    const repaint = drag.id === 'h-canvas' ? canvasRedraw : xformApply;
    let last = null;
    on(drag, 'pointerdown', (e) => { drag.setPointerCapture(e.pointerId); last = { id: e.pointerId, x: e.clientX, y: e.clientY }; });
    on(drag, 'pointermove', (e) => {
      if (!last || e.pointerId !== last.id) return;
      const dx = e.clientX - last.x;
      const dy = e.clientY - last.y;
      tLive.xf.tx += dx;
      tLive.xf.ty += dy;
      tLive.drag.x += dx;
      tLive.drag.y += dy;
      tLive.drag.reach = Math.max(tLive.drag.reach, Math.abs(tLive.drag.x), Math.abs(tLive.drag.y));
      last.x = e.clientX;
      last.y = e.clientY;
      repaint();
      setText('h-delta', deltaText());
    });
    const end = (e) => { if (last && e.pointerId === last.id) { last = null; recordView(); } };
    on(drag, 'pointerup', end);
    on(drag, 'pointercancel', end);
    if (drag.id === 'h-xview') on(drag, 'wheel', (e) => { e.preventDefault(); xformScale(tLive.xf.scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); }, { passive: false });
    if (drag.id === 'h-canvas') {
      tLive.ro = new ResizeObserver(canvasFit);
      tLive.ro.observe(drag);
      tLive.offs.push(() => { if (tLive.ro) tLive.ro.disconnect(); tLive.ro = null; });
      canvasFit();
    }
  }

  /* ---- the dock (shared by P and H) */

  const timerText = () => { const s = Math.floor((tLive.running ? Date.now() - tLive.t0 : tLive.elapsed) / 1000); return `${Math.floor(s / 60)}:${pad2(s % 60)}`; };

  function liveLine() {
    const snap = tLive.recorder ? tLive.recorder.snapshot() : { counts: {} };
    const vv = window.visualViewport;
    const base = countsLine(snap.counts) + (vv ? ` · vv ${vv.scale.toFixed(2)}` : '');
    return snap.stats ? `${base}\n${Core.penReadout(snap.stats).en}` : base;
  }

  function summaryHtml(snap) {
    const e = snap.entries;
    const clock = (t) => { const d = new Date(t); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; };
    const sigs = Core.computeOverlaySignals(tLive.tapTimes, e);
    const kinds = Array.from(new Set(sigs.reduce((acc, s) => acc.concat(s.events.map((x) => x.kind)), [])));
    return `<div class="probe-h-sum">
        <p class="probe-mono">${esc(countsLine(snap.counts))}</p>
        ${snap.stats ? `<p>${readoutHtml(snap.stats)}</p>` : ''}
        <p class="probe-mono">${e.length ? `${clock(e[0].t)} → ${clock(e[e.length - 1].t)} · ` : ''}${e.length} ${biInline('entradas (pointermove muestreado)', 'entries (pointermove sampled)')}</p>
        <p>${tLive.tapTimes.length} × ${biInline('Overlay abierto ahora', 'Overlay is open now')} · ${biInline('señales', 'signals')}: ${kinds.length ? esc(kinds.join(', ')) : biInline('ninguna', 'none')}</p>
        ${snap.truncated ? `<p class="probe-h-warnline">2000/2000 — ${biInline('se descartan los siguientes', 'further entries dropped')}</p>` : ''}
        ${sumCounts(snap.counts) === 0 ? `<p><strong>${biInline('0 también es dato', '0 is data too')}</strong></p>` : ''}
      </div>`;
  }

  function hVerdictHtml() {
    const d = tLive.draft;
    const locked = !d.overlayOn;
    const naOk = d.overlayOn || (d.notes || '').trim().length > 0;
    const radios = Core.H_VERDICTS[tLive.open].map((v) => {
      const w = hWord(v);
      return radio('hv', v, d.verdict === v, v === 'n/a' ? !naOk : locked, w[0], w[1], `data-chg="h-verdict" data-fk="hv-${v}" aria-describedby="h-reason"`);
    }).join('');
    return `<fieldset class="probe-h-verdict"><legend>${biInline('Veredicto', 'Verdict')}</legend><div class="probe-h-rads" role="radiogroup">${radios}</div>
      <p class="probe-h-reason" id="h-reason">${locked ? biInline('Marca «Overlay estaba ON» para elegir', 'Tick “Overlay was ON” to choose') : ''}</p></fieldset>`;
  }

  function pQuestionsHtml() {
    const d = tLive.draft;
    const def = BILINGUAL.penTrials[tLive.open];
    if (!def.ask.length) return `<p class="probe-h-reason">${biInline('P4 queda hecho con ≥ 1 evento grabado (o n/a con motivo).', 'P4 is done once ≥ 1 event is recorded (or n/a with a reason).')}</p>`;
    return def.ask.map((q) => {
      if (q.text) return field([q.es, q.en], '', `<input class="ds-input" type="text" data-chg="p-path" data-fk="p-path" value="${esc(d.answers[q.key] || '')}" placeholder="/sdcard/…" autocomplete="off" spellcheck="false">`);
      const radios = Core.ANSWERS.map((a) => radio('pq-' + q.key, a, d.answers[q.key] === a, false, answerWord(a).es, answerWord(a).en, `data-chg="p-answer" data-key="${q.key}" data-fk="pq-${q.key}-${a}"`)).join('');
      return `<fieldset class="probe-h-verdict"><legend>${biInline(q.es, q.en)}</legend><div class="probe-h-rads" role="radiogroup">${radios}</div></fieldset>`;
    }).join('');
  }

  // P6: fullscreen request and the display mode; P7: the import button (metadata only) and what was read.
  function pExtrasHtml() {
    const d = tLive.draft;
    if (tLive.open === 'P6') {
      return `<div class="probe-h-dock__foot">${btn('p6-fullscreen', 'Pantalla completa', 'Fullscreen', { icon: 'maximize' })}</div>
        <p class="probe-h-count">${biInline('pantalla completa', 'fullscreen')}: ${grantedWord(d.fullscreenGranted)} · display-mode: ${esc(d.displayMode || displayModeNow())}</p>`;
    }
    if (tLive.open === 'P7') {
      const f = penTrial('P7').file;
      const scr = (f && f.screenPx) || {};
      const info = f
        ? `<p class="probe-h-count">${esc(f.mime || '?')} · ${f.width || '?'}×${f.height || '?'} px · ${fmtSize(f.byteSize)} · ${biInline('transparencia', 'alpha')}: ${f.hasAlpha === true ? 'sí / yes' : f.hasAlpha === false ? 'no' : '?'} · ${biInline('modificado', 'modified')} ${esc(f.lastModified || '—')} · ${biInline('pantalla', 'screen')} ${scr.width || '?'}×${scr.height || '?'} px</p>`
        : '';
      return `<div class="probe-h-dock__foot">${btn('p7-import', 'Importar overlay guardado', 'Import saved overlay', { icon: 'image' })}</div>
        <input type="file" accept="image/*" id="p7-file" data-chg="p7-file" hidden>
        ${info}<p class="probe-h-reason">${biInline('Solo se guardan metadatos; la imagen no se guarda ni se envía.', 'Only metadata is kept; the image is neither stored nor sent.')}</p>`;
    }
    return '';
  }

  function dockHtml() {
    const d = tLive.draft;
    const tid = tLive.open;
    const name = trialName(tid);
    const running = tLive.running;
    const hKind = tLive.kind === 'H';
    const instr = hKind
      ? `<span lang="es">Escribe una marca corta con el lápiz de bandeja junto a la fila 08. ${H_TRIALS[tid].doEs}</span><span class="en" lang="en">Write a short mark with the tray pen beside row 08. ${H_TRIALS[tid].doEn}</span>`
      : `<span lang="es">${esc(name.doEs)}</span><span class="en" lang="en">${esc(name.doEn)}</span>`;
    return `<aside class="probe-h-dock" id="h-dock" role="region" aria-label="Panel del ensayo / Trial panel" data-side="${tLive.side}" data-sheet="${tLive.sheet}" data-running="${running}">
      <div class="probe-h-dock__head"><h2 class="probe-h-dock__title">${tid} · ${esc(name.es)}<small>${esc(name.en)} · ${tLive.spec.id}</small></h2>
        <button type="button" class="ds-iconbtn probe-h-sheetbtn" data-act="dock-sheet" aria-label="Más controles / More controls" aria-expanded="${tLive.sheet === 'full'}">${ic('maximize', 'lg')}</button></div>
      <p class="probe-h-chip" id="h-zoomchip" hidden>${ic('triangle-alert', 'sm')}Zoom ≠ 1× — pellizca para volver / pinch back</p>
      <div class="probe-h-dock__core">
        ${hKind ? check('hov', d.overlayOn, false, 'Overlay estaba ON', 'Overlay was ON', 'data-chg="h-overlay" data-fk="h-ov"') : ''}
        ${running ? '' : btn('dock-start', 'Empezar', 'Start', { icon: 'play' })}
        <span class="probe-h-timer" id="h-timer">${timerText()}</span>
        ${running ? btn('dock-overlay-open', 'Overlay abierto ahora', 'Overlay is open now', { variant: 'secondary' }) + btn('dock-stop', 'Parar', 'Stop', { variant: 'danger', icon: 'x' }) : ''}
      </div>
      <div class="probe-h-dock__more">
        <p class="probe-h-instr">${instr}</p>
        ${hKind ? `<p class="probe-h-count" id="h-delta">${esc(deltaText())}</p>` : pExtrasHtml()}
        ${running ? `<p class="probe-h-count" id="h-counters" aria-live="off">${esc(liveLine())}</p>` : ''}
        ${tLive.summary ? summaryHtml(tLive.summary) : ''}
        ${tLive.recorderError ? `<p class="probe-h-warnline">${biInline('No se pudo grabar: la respuesta sigue permitida', 'Could not record: the answer is still allowed')}</p>` : ''}
        <p class="probe-h-warnline"><span lang="es">Si Overlay tapa los botones: recuerda lo que viste, ciérralo y responde después.</span><span class="en" lang="en">If Overlay covers the buttons: remember what you saw, close it, then answer.</span></p>
        ${hKind ? hVerdictHtml() : pQuestionsHtml()}
        <label class="ds-field"><span class="ds-field__label">${hKind ? '<span lang="es">Notas: ¿dónde terminó la marca?</span><span class="en" lang="en">Notes: where did the mark end?</span>' : '<span lang="es">Notas</span><span class="en" lang="en">Notes</span>'}</span><textarea class="ds-input" rows="2" data-chg="dock-notes" data-fk="dock-notes"${hKind ? ' placeholder="junto a la fila … / beside row …"' : ''}>${esc(d.notes)}</textarea></label>
        <p class="probe-h-err" id="h-err" role="alert">${tLive.err ? biInline(tLive.err[0], tLive.err[1]) : ''}${tLive.saved ? biInline(tLive.saved[0], tLive.saved[1]) : ''}</p>
        <div class="probe-h-dock__foot">${btn('dock-save', 'Guardar', 'Save')}${btn('dock-exit', 'Salir', 'Exit', { variant: 'secondary', icon: 'arrow-left' })}</div>
        <div class="probe-h-dock__foot">${btn('dock-side', '⇄ Cambiar lado', 'Swap side', { variant: 'ghost' })}</div>
      </div>
      <p class="probe-h-sr" id="h-announce" role="status" aria-live="polite"></p>
    </aside>`;
  }

  function renderDock() {
    const dock = document.getElementById('h-dock');
    if (!dock) return;
    const a = document.activeElement;
    const inDock = a && dock.contains(a);
    const fk = inDock ? (a.dataset.fk ? `[data-fk="${a.dataset.fk}"]` : a.dataset.act ? `[data-act="${a.dataset.act}"]` : null) : null;
    const holder = document.createElement('div');
    holder.innerHTML = dockHtml().trim();
    dock.replaceWith(holder.firstElementChild);
    dockTrack();
    if (fk) { const n = document.querySelector('#h-dock ' + fk); if (n && !n.disabled) n.focus({ preventScroll: true }); }
  }

  const announce = (text) => setText('h-announce', text);

  // The dock follows the visual viewport when it is zoomed; the chip is the visible fallback.
  function dockTrack() {
    const dock = document.getElementById('h-dock');
    if (!dock) return;
    const vv = window.visualViewport;
    const p = Core.dockPlacement(vv ? { scale: vv.scale, offsetLeft: vv.offsetLeft, offsetTop: vv.offsetTop, width: vv.width, height: vv.height } : { scale: 1 });
    const chip = document.getElementById('h-zoomchip');
    if (chip) chip.hidden = !p.showZoomBadge;
    if (p.mode === 'fixed') { delete dock.dataset.track; return; }
    const root = document.documentElement;
    const wide = window.matchMedia('(min-width: 1280px)').matches;
    const tx = wide ? (tLive.side === 'left' ? p.offsetLeft : p.offsetLeft + p.width - root.clientWidth) : p.offsetLeft;
    const ty = wide ? p.offsetTop : p.offsetTop + p.height - root.clientHeight;
    dock.style.setProperty('--probe-h-tx', tx + 'px');
    dock.style.setProperty('--probe-h-ty', ty + 'px');
    dock.style.setProperty('--probe-h-ts', String(1 / p.scale));
    dock.dataset.track = '1';
  }

  function tOpen(tid) {
    stopAllActivity();
    const kind = isH(tid) ? 'H' : 'P';
    const spec = Core.surfaceSpec(Core.SURFACE_FOR_TRIAL[tid]);
    const draft = kind === 'H'
      ? (() => { const t = hTrial(tid); return { overlayOn: t.overlayOn === true, verdict: t.verdict, notes: t.notes || '' }; })()
      : (() => { const t = penTrial(tid); return { answers: Object.assign({}, t.answers), notes: t.na ? '' : (t.notes || ''), fullscreenGranted: t.fullscreenGranted == null ? null : t.fullscreenGranted, displayMode: t.displayMode || null }; })();
    Object.assign(tLive, {
      open: tid, kind, spec, draft, recorder: null, recorderError: false, running: false, elapsed: 0, err: null, saved: false, still: false,
      summary: null, tapTimes: [], recOffs: [], offs: [], paneScroll: el.pane.scrollTop, xf: { scale: 1, tx: 0, ty: 0 }, drag: { x: 0, y: 0, reach: 0 }
    });
    tLive.sheet = window.matchMedia('(min-width: 1280px)').matches ? 'full' : 'peek';
    document.body.dataset.surface = spec.id;
    el.surface.dataset.side = tLive.side;
    el.surface.hidden = false;
    el.surface.innerHTML = surfaceHtml(spec) + dockHtml();
    window.scrollTo(0, 0);
    bindSurface();
    dockTrack();
    say(`${tid}: ensayo abierto (${spec.id})`, `${tid}: trial opened (${spec.id})`);
  }

  function detach() { tLive.recOffs.forEach((f) => f()); tLive.recOffs = []; }

  // Timestamped timeline with no operator effort. Events inside the dock are ignored, so "no events between Start and
  // Stop" means Overlay (or the system) really took the events away from the page.
  function attach() {
    const rec = tLive.kind === 'P' ? Core.createPenRecorder({ cap: 2000 }) : Core.createTrialRecorder({ cap: 2000 });
    tLive.recorder = rec;
    tLive.tapTimes = [];
    tLive.recOffs = [];
    const on = (t, type, fn, o) => { t.addEventListener(type, fn, o); tLive.recOffs.push(() => t.removeEventListener(type, fn, o)); };
    const add = (evt) => { evt.t = Date.now(); rec.add(evt); };
    const inDock = (e) => { const d = document.getElementById('h-dock'); return Boolean(d && e.target && d.contains(e.target)); };
    on(window, 'blur', () => add({ kind: 'blur' }));
    on(window, 'focus', () => add({ kind: 'focus' }));
    on(document, 'visibilitychange', () => add({ kind: 'visibilitychange', state: document.visibilityState }));
    POINTER_EVENTS.forEach((type) => on(document, type, (e) => {
      if (inDock(e)) return;
      add({
        kind: type, pointerType: e.pointerType || 'unknown', pointerId: e.pointerId, isPrimary: e.isPrimary === true,
        x: Math.round(e.clientX), y: Math.round(e.clientY), width: e.width, height: e.height, pressure: e.pressure,
        tiltX: e.tiltX || 0, tiltY: e.tiltY || 0, twist: e.twist || 0
      });
    }, { capture: true, passive: true }));
    const vv = window.visualViewport;
    if (vv) {
      let lastVv = 0;
      const onVv = () => {
        const now = Date.now();
        if (now - lastVv < 50) return;
        lastVv = now;
        add({ kind: 'vv', scale: Number(vv.scale.toFixed(3)), offsetLeft: Math.round(vv.offsetLeft), offsetTop: Math.round(vv.offsetTop), width: Math.round(vv.width), height: Math.round(vv.height) });
      };
      on(vv, 'resize', onVv);
      on(vv, 'scroll', onVv);
    }
  }

  function tick() {
    setText('h-timer', timerText());
    setText('h-counters', liveLine());
    if (!tLive.still && Date.now() - tLive.t0 >= 90000) { tLive.still = true; announce('Sigue grabando / Still recording'); }
  }

  acts['dock-start'] = () => {
    if (tLive.running) return;
    tLive.recorderError = false;
    try { attach(); } catch (e) {
      detach();
      tLive.recorder = null;
      tLive.recorderError = true;
      say(`${tLive.open}: no se pudo grabar`, `${tLive.open}: could not record`, 'warn');
    }
    if (tLive.open === 'P6') tLive.draft.displayMode = displayModeNow();
    tLive.running = true;
    tLive.t0 = Date.now();
    tLive.summary = null;
    tLive.saved = false;
    tLive.timerId = setInterval(tick, 250);
    say(`${tLive.open}: grabación iniciada`, `${tLive.open}: recording started`);
    renderDock();
    announce('Grabando / Recording');
  };

  function tStop() {
    if (!tLive.running) return;
    tLive.running = false;
    clearInterval(tLive.timerId);
    tLive.elapsed = Date.now() - tLive.t0;
    detach();
    tLive.summary = tLive.recorder ? tLive.recorder.snapshot() : null;
    tLive.sheet = 'full';
    say(`${tLive.open}: grabación detenida`, `${tLive.open}: recording stopped`);
    renderDock();
    announce('Detenido / Stopped');
  }
  acts['dock-stop'] = tStop;

  acts['dock-overlay-open'] = () => {
    if (!tLive.running) return;
    tLive.tapTimes.push(Date.now());
    say(`${tLive.open}: Overlay abierto ahora (${tLive.tapTimes.length})`, `${tLive.open}: Overlay is open now (${tLive.tapTimes.length})`);
    announce(`Overlay abierto ahora: ${tLive.tapTimes.length}`);
  };
  acts['h-overlay'] = (t) => { tLive.draft.overlayOn = t.checked; tLive.err = null; tLive.saved = false; renderDock(); };
  acts['h-verdict'] = (t) => { tLive.draft.verdict = t.value; tLive.err = null; tLive.saved = false; };
  acts['p-answer'] = (t) => { tLive.draft.answers[t.dataset.key] = t.value; tLive.err = null; tLive.saved = false; };
  acts['p-path'] = (t) => { tLive.draft.answers.filePath = t.value; tLive.saved = false; };
  acts['dock-notes'] = (t) => {
    tLive.draft.notes = t.value;
    if (tLive.kind !== 'H') return;
    const na = document.querySelector('#h-dock input[value="n/a"]');
    if (na) na.disabled = !(tLive.draft.overlayOn || t.value.trim());
  };
  acts['dock-side'] = () => { tLive.side = tLive.side === 'right' ? 'left' : 'right'; el.surface.dataset.side = tLive.side; renderDock(); };
  acts['dock-sheet'] = () => { tLive.sheet = tLive.sheet === 'full' ? 'peek' : 'full'; renderDock(); };

  acts['p6-fullscreen'] = async () => {
    const root = document.documentElement;
    let granted = false;
    let why = '';
    try {
      if (!root.requestFullscreen) why = 'not supported';
      else { await root.requestFullscreen(); granted = Boolean(document.fullscreenElement); }
    } catch (e) { why = e && e.name ? e.name : 'error'; }
    tLive.draft.fullscreenGranted = granted;
    tLive.draft.displayMode = displayModeNow();
    say(`P6: pantalla completa ${granted ? 'concedida' : 'denegada'}${why ? ' (' + why + ')' : ''}`, `P6: fullscreen ${granted ? 'granted' : 'refused'}${why ? ' (' + why + ')' : ''}`, granted ? 'info' : 'warn');
    renderDock();
  };

  acts['p7-import'] = () => { const input = document.getElementById('p7-file'); if (input) input.click(); };
  // AC6: the bytes live only inside this handler (header parse, decode for the size); state gets metadata only.
  acts['p7-file'] = async (t) => {
    const file = t.files && t.files[0];
    t.value = '';
    if (!file) return;
    const base = { mime: file.type, lastModified: file.lastModified, screenWidth: window.screen.width, screenHeight: window.screen.height, dpr: window.devicePixelRatio || 1 };
    let meta;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      meta = Core.describeOverlayImport(bytes, base);
      if (meta.width == null && typeof createImageBitmap === 'function') {
        try { const bmp = await createImageBitmap(file); meta = Core.describeOverlayImport(bytes, Object.assign({}, base, { width: bmp.width, height: bmp.height })); bmp.close(); } catch (_) { /* size stays unknown */ }
      }
    } catch (e) {
      say(`P7: no se pudo leer el archivo (${errStr(e)})`, `P7: the file could not be read (${errStr(e)})`, 'warn');
      return;
    }
    store.setPenFile(meta);
    say(`P7: importado ${meta.mime} ${meta.width || '?'}×${meta.height || '?'} · ${fmtSize(meta.byteSize)} (solo metadatos)`, `P7: imported ${meta.mime} ${meta.width || '?'}×${meta.height || '?'} · ${fmtSize(meta.byteSize)} (metadata only)`);
    renderDock();
  };

  // Save replaces the trial. Without a new recording in this session the earlier timeline and stats stay.
  function saveH(tid, d) {
    const check = Core.validateTrialVerdict(tid, d.verdict, { overlayOn: d.overlayOn, notes: d.notes });
    if (!check.ok) {
      tLive.err = check.error === 'na-needs-reason' ? ['n/a necesita un motivo en las notas', 'n/a needs a reason in the notes'] : check.error === 'bad-verdict' ? ['Elige un veredicto', 'Choose a verdict'] : ['Marca «Overlay estaba ON» para elegir', 'Tick “Overlay was ON” to choose'];
      return null;
    }
    const result = { verdict: d.verdict, overlayOn: d.overlayOn, notes: d.notes, taps: tLive.tapTimes };
    let fin;
    if (tLive.recorder) {
      fin = Core.finalizeTrial(tid, result, tLive.recorder);
      fin.view = { tx: Math.round(tLive.xf.tx), ty: Math.round(tLive.xf.ty), scale: tLive.xf.scale, reach: Math.round(tLive.drag.reach) };
    } else if (tLive.recorderError) {
      fin = Object.assign(Core.finalizeTrial(tid, result, null), { timeline: null });
    } else {
      fin = Object.assign({}, hTrial(tid), { verdict: d.verdict, overlayOn: d.overlayOn, notes: d.notes });
    }
    store.setHTrial(tid, fin);
    const w = hWord(d.verdict);
    say(`${tid}: veredicto ${w[0]}${fin.recalled ? ' (de memoria)' : ''}`, `${tid}: verdict ${w[1]}${fin.recalled ? ' (recalled)' : ''}`);
    return ['Guardado', 'Saved'];
  }

  function saveP(tid, d) {
    const result = { answers: d.answers, notes: d.notes, taps: tLive.tapTimes, fullscreenGranted: d.fullscreenGranted, displayMode: d.displayMode || displayModeNow() };
    const fin = tLive.recorder
      ? Core.finalizePenTrial(tid, result, tLive.recorder)
      : Object.assign({}, penTrial(tid), { answers: Object.assign({}, d.answers), notes: d.notes, na: false },
        tid === 'P6' ? { fullscreenGranted: d.fullscreenGranted, displayMode: result.displayMode } : {});
    store.setPenTrial(tid, fin);
    const done = Core.isPTrialTerminal(tid, penTrial(tid));
    const r = fin.stats ? Core.penReadout(fin.stats) : null;
    say(`${tid}: guardado${r ? ' · ' + r.es : ''}`, `${tid}: saved${r ? ' · ' + r.en : ''}`);
    if (done) return ['Guardado', 'Saved'];
    return tid === 'P4' ? ['Guardado · aún sin eventos', 'Saved · no events yet'] : ['Guardado · falta la respuesta', 'Saved · answer missing'];
  }

  acts['dock-save'] = () => {
    const tid = tLive.open;
    if (tLive.running) tStop();
    const saved = tLive.kind === 'H' ? saveH(tid, tLive.draft) : saveP(tid, tLive.draft);
    tLive.saved = saved;
    if (saved) tLive.err = null;
    renderDock();
    if (saved) { announce(`${saved[0]} / ${saved[1]}`); refresh(); }
  };

  function tClose() {
    if (!tLive.open) return;
    const back = tLive.kind === 'H' ? 'H' : 'P';
    if (tLive.running) { tLive.running = false; clearInterval(tLive.timerId); detach(); }
    tLive.offs.forEach((f) => f());
    tLive.offs = [];
    if (tLive.raf) { cancelAnimationFrame(tLive.raf); tLive.raf = 0; }
    tLive.open = null;
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => { /* already out */ });
    delete document.body.dataset.surface;
    el.surface.hidden = true;
    el.surface.innerHTML = '';
    window.scrollTo(0, 0);
    selectScenario(back);
    el.pane.scrollTop = tLive.paneScroll;
    refresh();
  }
  acts['dock-exit'] = tClose;

  /* ------------------------------------------------------------------ G2: send results (spec v0.4 AC19–AC24, AC27, AC28; UX §17) */

  const sLive = {
    sharing: false, relay: null, relayTimer: 0, pendingPayload: null, mailHint: false, mailSeen: false, mailError: '', status: null,
    sumOpen: false, settingsOpen: false, notOfferedOpen: false, testDismissed: false, setErr: '', editTo: false
  };
  const HANDED = ['shared', 'opened', 'sent'];

  // salida n/2: (1) exported to Downloads, (2) handed off or sent at least once. Informational only.
  function outCount() {
    const g = sc('G').payload;
    const exported = g && Array.isArray(g.exports) && g.exports.length > 0 ? 1 : 0;
    return exported + (store.state.delivery.some((d) => HANDED.includes(d.outcome)) ? 1 : 0);
  }

  const detectFile = () => { try { return new File(['probe'], 'probe.json.txt', { type: 'text/plain' }); } catch (_) { return null; } };
  const currentChannels = () => Core.offeredChannels({ nav: navigator, file: detectFile(), settings: settings.load() });

  function sendContext() {
    const x = store.exportPayload();
    return { x, json: safeJson(x, 2), summary: Core.buildSummary(x), date: String(x.finishedAt).slice(0, 10) };
  }
  const subjectOf = (c) => `Probe ${c.x.host.classification} ${c.date} complete=${c.x.evidence.complete}`;
  const renderSendIfActive = () => { if (activeId === 'G' && !tLive.open) renderPane(true); };

  function openSend() {
    selectScenario('G');
    const h = document.getElementById('send-title');
    if (h) { h.scrollIntoView({ block: 'start' }); h.focus({ preventScroll: true }); }
  }
  el.send.addEventListener('click', openSend);

  const OUT_ICON = { ok: 'circle-check', warn: 'info', neutral: 'minus', err: 'circle-alert' };
  const outcomeClass = (o) => (o === 'shared' || o === 'sent' ? 'ok' : o === 'opened' ? 'warn' : o === 'cancelled' ? 'neutral' : 'err');

  function outcomeLine(channel) {
    if (channel === 'share' && sLive.sharing) return `<div class="probe-s-ch__out probe-s-ch__out--run">${ic('clock', 'sm')}${biInline('esperando a la app…', 'waiting for the app…')}</div>`;
    if (channel === 'relay' && sLive.relay) return `<div class="probe-s-ch__out probe-s-ch__out--run">${ic('clock', 'sm')}${biInline('enviando…', 'sending…')} <span class="probe-mono" id="s-relay-count" aria-live="off">0/15 s</span>${btn('s-relay-cancel', 'Cancelar', 'Cancel', { variant: 'secondary', icon: 'x' })}</div>`;
    const last = store.state.delivery.slice().reverse().find((d) => d.channel === channel);
    if (!last) return `<div class="probe-s-ch__out probe-s-ch__out--neutral">${ic('circle', 'sm')}${biInline('sin enviar', 'not sent')}</div>`;
    const cls = outcomeClass(last.outcome);
    const w = Core.outcomeWord(channel, last.outcome);
    const hint = channel === 'mailto' && sLive.mailHint && last.outcome === 'opened'
      ? `<span class="probe-s-ch__hint">${biInline('¿No se abrió nada? Puede que esta pizarra no tenga correo. Prueba Compartir o Copiar resumen.', 'Nothing opened? This board may have no mail app. Try Share or Copy summary.')}</span>` : '';
    const next = channel === 'relay' && cls === 'err' ? `<span class="probe-s-ch__hint">${biInline('Usa Compartir, Correo o Copiar JSON.', 'Use Share, Email or Copy JSON.')}</span>` : '';
    const after = channel === 'relay' && last.outcome === 'sent' ? `<span class="probe-s-ch__hint">${biInline('Borra el código de este dispositivo al terminar.', 'Remove the code from this device when done.')}</span>` : '';
    return `<div class="probe-s-ch__out probe-s-ch__out--${cls}"${channel === 'relay' && cls === 'err' ? ' role="alert"' : ''}>${ic(OUT_ICON[cls], 'sm')}<span lang="es">${esc(w.es)}</span> <span class="en" lang="en">/ ${esc(w.en)}</span> <span class="probe-mono">${hhmm(last.at)}</span>${hint}${next}${after}</div>`;
  }

  function chanRow(n, key, noteHtml, controlsHtml) {
    return `<li class="probe-s-ch"><span class="probe-s-ch__n" aria-hidden="true">${n}</span>
      <div><div class="probe-s-ch__name">${bi(BILINGUAL.channels[key].es, BILINGUAL.channels[key].en)}</div>${noteHtml}</div>
      <div class="probe-s-ch__btn">${controlsHtml}</div>${outcomeLine(key)}</li>`;
  }

  function foldHtml(key, open, titleEs, titleEn, stat, bodyHtml) {
    return `<div class="probe-s__fold"><button type="button" class="probe-s__foldhead" data-act="s-fold" data-key="${key}" aria-expanded="${open}">${ic(open ? 'chevron-down' : 'chevron-right', 'md')}${biInline(titleEs, titleEn)}<span class="stat">${stat}</span></button>${open ? `<div class="probe-s__foldbody">${bodyHtml}</div>` : ''}</div>`;
  }

  function settingsBodyHtml(st) {
    let host = '';
    try { host = st.relayUrl ? new URL(st.relayUrl).host : ''; } catch (_) { host = ''; }
    return `<div class="probe-s__masked">${biInline('Destinatario', 'Recipient')}: ${st.recipient ? `<span class="probe-mono">${esc(st.recipient)}</span>${btn('s-edit-to', 'Cambiar', 'Change', { variant: 'ghost' })}` : biInline('sin guardar (campo en «Correo con resumen»)', 'not saved (field under “Email summary”)')}</div>
      <div class="probe-s__set">${field(['Servidor del relay', 'Relay host'], host ? `${host} · guardado / saved` : '', '<input class="ds-input" type="url" id="s-set-url" inputmode="url" placeholder="https://relay.example.com/…" autocomplete="off" autocapitalize="off" spellcheck="false">')}</div>
      <div class="probe-s__set">${field(['Código de visita', 'Visit code'], st.visitCode ? `${Core.maskCode(st.visitCode)} · guardado / saved` : '', '<input class="ds-input" type="password" id="s-set-code" autocomplete="off" autocapitalize="off" spellcheck="false">')}
        <button type="button" class="ds-btn ds-btn--secondary probe-s__eyebtn" data-act="s-show-code" aria-pressed="false">${ic('eye', 'md')}${biInline('Mostrar', 'Show')}</button></div>
      ${sLive.setErr ? `<p class="probe-s__err" role="alert">${esc(sLive.setErr)}</p>` : ''}
      <div class="probe-row">${btn('s-save-relay', 'Guardar servidor y código', 'Save host and code', { variant: 'secondary', icon: 'save' })}</div>
      <div class="probe-s__forget">${btn('s-forget', 'Olvidar ajustes de envío', 'Forget send settings', { variant: 'secondary', icon: 'trash-2' })}<span class="note">${biInline('Se borran de este dispositivo.', 'Removed from this device.')}</span></div>`;
  }

  function sendHtml() {
    const st = settings.load();
    const channels = currentChannels();
    const ctx = sendContext();
    const rs = store.runState();
    const RS = { empty: ['VACÍO', 'EMPTY'], partial: ['PARCIAL', 'PARTIAL'], finished: ['COMPLETO', 'FINISHED'] }[rs];
    const stats = Core.notesStats(ctx.x);
    const out = outCount();
    const exported = out > 0 && sc('G').payload && sc('G').payload.exports && sc('G').payload.exports.length > 0;
    const noneTerminal = Object.keys(store.state.scenarios).every((id) => !isTerminalStatus(sc(id).status));
    const chars = ctx.summary.length;
    const req = `${reqDoneCount()}/${REQ_CODES.length}`;

    const shareRow = channels.includes('share')
      ? chanRow(1, 'share', `<p class="probe-s-ch__note"><span lang="es">JSON completo como <span class="probe-mono">${esc(Core.exportFilename(new Date(), 'json') + '.txt')}</span> → Gmail, Drive, Bluetooth… Quítale «.txt» al guardarlo.</span><span class="en" lang="en">Full JSON as .json.txt (plain text). Drop “.txt” when saving.</span></p>`, btn('s-share', 'Compartir archivo', 'Share file', { icon: 'upload', disabled: sLive.sharing }))
      : '';
    const mailControls = st.recipient && !sLive.editTo
      ? `<div class="probe-s-ch__saved">${biInline('Para', 'To')}: <span class="probe-mono">${esc(st.recipient)}</span> · ${biInline('guardado en este dispositivo', 'saved on this device')} ${btn('s-edit-to', 'Cambiar', 'Change', { variant: 'ghost' })}</div>`
      : `<div class="probe-s-ch__fields">${field(['Para', 'To'], '', `<input class="ds-input" type="email" id="s-to" inputmode="email" autocapitalize="off" autocomplete="email" spellcheck="false" placeholder="you@example.com" value="${esc(st.recipient)}"${sLive.mailError ? ' aria-invalid="true" aria-describedby="s-mail-err"' : ''}>`)}${btn('s-save-to', 'Guardar', 'Save', { variant: 'secondary' })}</div>`;
    const mailRow = chanRow(2, 'mailto', `<p class="probe-s-ch__note"><span lang="es">Sin adjunto: solo el resumen. El JSON completo queda en Descargas.</span><span class="en" lang="en">No attachment: summary only. The full JSON stays in Downloads.</span></p>${mailControls}${sLive.mailError ? `<p class="probe-s__err" id="s-mail-err" role="alert">${esc(sLive.mailError)}</p>` : ''}`, btn('s-mail', 'Abrir correo', 'Open mail', { icon: 'link' }));
    let relayHost = '';
    try { relayHost = st.relayUrl ? new URL(st.relayUrl).host : ''; } catch (_) { relayHost = ''; }
    const relayRow = channels.includes('relay')
      ? chanRow(3, 'relay', `<p class="probe-s-ch__note"><span lang="es">Servidor: <span class="probe-mono">${esc(relayHost)}</span> · código guardado ${Core.maskCode(st.visitCode)}. Reenvía a tu correo; pide confirmar antes.</span><span class="en" lang="en">Forwards to your email. Asks you to confirm first.</span></p>`, btn('s-relay', 'Enviar al relay', 'Send to relay', { icon: 'upload', disabled: Boolean(sLive.relay) }))
      : '';

    const notOffered = [];
    if (!channels.includes('share')) notOffered.push(biInline('Compartir archivo', 'Share file'));
    if (!channels.includes('relay')) notOffered.push(biInline('Relay (sin configurar)', 'Relay (not configured)'));
    const deliveries = store.state.delivery.map((d, i) => {
      const w = Core.outcomeWord(d.channel, d.outcome);
      const cls = outcomeClass(d.outcome);
      return `<li class="probe-s__dl-row"><time datetime="${esc(d.at)}">${hhmm(d.at)}</time><span>${bi(BILINGUAL.channels[d.channel].es, BILINGUAL.channels[d.channel].en)}</span><span>${ic(OUT_ICON[cls], 'sm')}${biInline(esc(w.es), esc(w.en))}</span>${check('arr' + i, d.confirmed === true, false, 'Llegó a mi bandeja', 'Arrived in my inbox', `data-chg="s-arrived" data-i="${i}"`)}</li>`;
    }).join('');

    return `<h3 class="probe-s__title" id="send-title" tabindex="-1">② ${biInline('Enviar resultados', 'Send results')} <span class="ds-chip probe-chip">${biInline('salida', 'out')} <strong class="probe-count">${out}/2</strong></span></h3>
      <div class="probe-s">
        <div class="probe-s__runline"><span lang="es">Se envía el estado actual: <b>${RS[0]}</b> · modelo GX, A, P1–P5 ${req} · evidence.complete: ${ctx.x.evidence.complete ? 'sí' : 'no'}</span><span class="en" lang="en">This sends the current state: <b>${RS[1]}</b> · GX model, A, P1–P5 ${req} · evidence.complete: ${ctx.x.evidence.complete ? 'yes' : 'no'}</span></div>
        ${noneTerminal && !sLive.testDismissed ? `<div class="probe-s__test"><div class="txt"><span lang="es">¿Sin tarjeta? Prueba el envío ahora (30 s): enviará un resumen vacío.</span><span class="en" lang="en">No flash card? Test the send path now (30 s): it sends an empty summary.</span></div>${btn('s-test', 'Probar envío', 'Test send', { icon: 'upload' })}${btn('s-test-dismiss', 'Ocultar', 'Dismiss', { variant: 'ghost' })}</div>` : ''}
        ${!exported ? `<div class="probe-s__hint"><div class="txt"><span lang="es">Aún no exportaste: Descargas es tu copia de seguridad.</span><span class="en" lang="en">You have not exported yet: Downloads is your backup.</span></div>${btn('g-export', 'Exportar primero', 'Export first', { variant: 'secondary', icon: 'download' })}</div>` : ''}
        <ul class="probe-s__chans" role="list">${shareRow}${mailRow}${relayRow}</ul>
        <div class="probe-s__warn"><span lang="es">Las notas se envían tal cual. No escribas nombres de alumnos.</span><span class="en" lang="en">Notes are sent as typed. No student names.</span><span class="probe-mono">(${stats.count} · ${stats.chars})</span></div>
        <div class="probe-s__sumhead"><h4 class="probe-s__lbl">${biInline('Resumen', 'Summary')}</h4><span class="probe-s__count${chars > 1500 ? ' probe-s__count--over' : ''}">${chars} / 1500</span>
          <span class="grow"></span>${btn('s-copy-short', 'Copiar corto', 'Copy short', { variant: 'secondary', icon: 'clipboard-list' })}${btn('s-sum-toggle', sLive.sumOpen ? 'Contraer' : 'Expandir', sLive.sumOpen ? 'Collapse' : 'Expand', { variant: 'ghost' })}${btn('s-big', 'Ver grande', 'Show large', { variant: 'ghost', icon: 'maximize' })}</div>
        <pre class="probe-s__pre${sLive.sumOpen ? ' probe-s__pre--full' : ''}" tabindex="0">${esc(ctx.summary)}</pre>
        <div role="status" class="probe-s__status">${sLive.status ? biInline(esc(sLive.status.es), esc(sLive.status.en)) : ''}</div>
        <h4 class="probe-s__lbl">${biInline('Siempre disponible', 'Always available')}</h4>
        <div class="probe-s__fallbacks">${btn('g-export', 'Exportar JSON', 'Export JSON', { icon: 'download' })}${btn('g-copy-json', 'Copiar JSON', 'Copy JSON', { variant: 'secondary', icon: 'clipboard-list' })}${btn('s-copy-short', 'Copiar registro corto', 'Copy short log', { variant: 'secondary', icon: 'clipboard-list' })}${btn('g-copy-log', 'Copiar registro', 'Copy log', { variant: 'secondary', icon: 'clipboard-list' })}</div>
        <h4 class="probe-s__lbl">${biInline('Envíos', 'Sends')}</h4>
        ${deliveries ? `<ul class="probe-s__dl" role="list">${deliveries}</ul>` : `<p class="probe-s__dl-empty">${biInline('sin envíos todavía', 'no sends yet')}</p>`}
        ${foldHtml('settingsOpen', sLive.settingsOpen, 'Ajustes de envío', 'Send settings', `${biInline('destinatario', 'recipient')} ${st.recipient ? '✓' : '✗'} · relay ${st.relayUrl && st.visitCode ? '✓' : '✗'}`, settingsBodyHtml(st))}
        ${foldHtml('notOfferedOpen', sLive.notOfferedOpen, 'Canales no disponibles aquí', 'Channels not offered here', '', notOffered.length ? notOffered.map((x) => `<p>${x}</p>`).join('') : `<p>${biInline('ninguno', 'none')}</p>`)}
      </div>`;
  }

  // polite outcome text: shown once, then cleared (the row keeps the outcome line)
  function flashStatus(w) {
    sLive.status = w;
    setTimeout(() => { sLive.status = null; const n = document.querySelector('.probe-s__status'); if (n) n.textContent = ''; }, 6000);
  }

  // one result per attempt: stored in delivery[], logged (never the code, never the URL path), shown on the row
  function sendResult(channel, outcome) {
    store.addDelivery({ channel, outcome });
    const w = Core.outcomeWord(channel, outcome);
    const ch = BILINGUAL.channels[channel];
    if (outcome !== 'cancelled') say(`${ch.es}: ${w.es}`, `${ch.en}: ${w.en}`, /^(error|failed)/.test(outcome) ? 'warn' : 'info');
    flashStatus(w);
    refresh();
    renderSendIfActive();
  }

  acts['s-fold'] = (t) => { sLive[t.dataset.key] = !sLive[t.dataset.key]; renderPane(true); };
  acts['s-sum-toggle'] = () => { sLive.sumOpen = !sLive.sumOpen; renderPane(true); };
  acts['s-edit-to'] = () => { sLive.editTo = true; sLive.mailError = ''; renderPane(true); const f = document.getElementById('s-to'); if (f) f.focus(); };
  acts['s-test-dismiss'] = () => { sLive.testDismissed = true; renderPane(true); };
  acts['s-show-code'] = (t) => {
    const input = document.getElementById('s-set-code');
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    t.setAttribute('aria-pressed', String(show));
  };

  acts['s-save-to'] = () => {
    const f = document.getElementById('s-to');
    const v = f ? f.value.trim() : '';
    try { settings.save({ recipient: v }); sLive.mailError = ''; sLive.editTo = false; say('Destinatario guardado en este dispositivo', 'Recipient saved on this device'); }
    catch (e) { sLive.mailError = 'Escribe una dirección válida / Write a valid address'; }
    renderPane(true);
    const b = el.pane.querySelector('[data-act="s-mail"]');
    if (b && !sLive.mailError) b.focus();
  };

  acts['s-save-relay'] = () => {
    const url = (document.getElementById('s-set-url').value || '').trim();
    const code = (document.getElementById('s-set-code').value || '').trim();
    const patch = {};
    if (url) patch.relayUrl = url;
    if (code) patch.visitCode = code;
    if (!Object.keys(patch).length) { sLive.setErr = 'Escribe el servidor y el código / Type the host and the code'; renderPane(true); return; }
    try { settings.save(patch); sLive.setErr = ''; say('Ajustes de envío guardados (servidor y código)', 'Send settings saved (host and code)'); }
    catch (e) { sLive.setErr = 'No se pudo guardar / Could not save: ' + e.message; }
    refresh();
    renderPane(true);
  };

  acts['s-forget'] = () => {
    const body = `<p>${biInline('Se borran de este dispositivo: destinatario, servidor y código.', 'Removed from this device: recipient, host and code.')}</p>`;
    const foot = `${btn('modal-close', 'Cancelar', 'Cancel', { variant: 'ghost' })}${btn('s-forget-confirm', 'Olvidar', 'Forget', { variant: 'danger' })}`;
    openModal(dialogShell('Olvidar ajustes de envío', 'Forget send settings', body, foot), { focus: '[data-act="modal-close"].ds-btn' });
  };
  acts['s-forget-confirm'] = () => {
    closeModal(true);
    settings.forget();
    sLive.setErr = ''; sLive.editTo = false; sLive.mailError = '';
    say('Ajustes de envío olvidados', 'Send settings forgotten');
    refresh();
    renderSendIfActive();
  };

  acts['s-share'] = async () => {
    if (sLive.sharing) return;
    const c = sendContext();
    const f = Core.buildShareFile(c.json, new Date());
    let file = null;
    try { file = new File([f.content], f.name, { type: f.type }); } catch (_) { file = null; }
    if (!file || !navigator.canShare || !navigator.canShare({ files: [file] })) { sendResult('share', 'error: NotSupportedError'); return; }
    sLive.sharing = true;
    renderSendIfActive();
    const outcome = await Core.runShare(navigator, { file, text: c.summary, title: subjectOf(c) });
    sLive.sharing = false;
    sendResult('share', outcome);
  };

  acts['s-mail'] = () => {
    const input = document.getElementById('s-to');
    const to = input ? input.value.trim() : settings.load().recipient;
    const c = sendContext();
    const m = Core.buildMailto({ to, summary: c.summary, classification: c.x.host.classification, date: c.date, complete: c.x.evidence.complete });
    if (m.error) {
      sLive.mailError = 'Escribe una dirección válida / Write a valid address';
      renderPane(true);
      const f = document.getElementById('s-to');
      if (f) f.focus();
      return;
    }
    if (to !== settings.load().recipient) { try { settings.save({ recipient: to }); } catch (_) { /* send anyway */ } }
    sLive.mailError = ''; sLive.editTo = false; sLive.mailHint = false; sLive.mailSeen = false;
    const a = document.createElement('a');
    a.href = m.url;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    sendResult('mailto', 'opened');
    setTimeout(() => { if (!sLive.mailSeen) { sLive.mailHint = true; renderSendIfActive(); } }, 2200);
  };

  acts['s-relay'] = () => {
    const st = settings.load();
    if (!st.relayUrl || !st.visitCode) return;
    const c = sendContext();
    const payload = Core.compactRelayPayload(c.x);
    let d;
    try { d = Core.describeRelayConfirm({ relayUrl: st.relayUrl, visitCode: st.visitCode, payload }); }
    catch (_) { say('No se pudo preparar el envío al relay', 'Could not prepare the relay send', 'warn'); return; }
    sLive.pendingPayload = payload;
    const prev = store.state.delivery.filter((x) => x.channel === 'relay' && x.outcome === 'sent').pop();
    const kb = (d.bytes / 1024).toFixed(1);
    const stats = Core.notesStats(c.x);
    const body = `<dl class="probe-s__kv"><dt>${biInline('Servidor', 'Host')}</dt><dd>${esc(d.host)}</dd><dt>${biInline('Tamaño', 'Size')}</dt><dd>${kb} KB · ${biInline('compacto: sin cronologías', 'compact: no timelines')}</dd>
        <dt>${biInline('Contiene', 'Contains')}</dt><dd>${biInline(`huella, estados A, P, G y H, respuestas, estadísticas, notas (${stats.count})`, `fingerprint, A, P, G and H statuses, answers, stats, notes (${stats.count})`)}</dd></dl>
      <p id="p9-contents">${biInline('Las notas van tal cual. No escribas nombres de alumnos.', 'Notes go as typed. No student names.')}</p>
      <details class="probe-s__details"><summary>${biInline('Ver contenido', 'View payload')}</summary><pre class="probe-dump" tabindex="0">${esc(d.preview)}</pre></details>
      ${prev ? `<p>${biInline(`Ya enviado a las ${hhmm(prev.at)}`, `Already sent at ${hhmm(prev.at)}`)}</p>` : ''}`;
    const foot = `${btn('modal-close', 'Cancelar', 'Cancel', { variant: 'ghost' })}${btn('s-relay-confirm', `Enviar · ${kb} KB`, `Send · ${kb} KB`)}`;
    openModal(dialogShell('¿Enviar al relay?', 'Send to relay?', body, foot), { focus: '[data-act="modal-close"].ds-btn' });
    const dlg = el.modal.querySelector('.ds-dialog');
    if (dlg) dlg.setAttribute('aria-describedby', 'p9-contents');
  };

  acts['s-relay-confirm'] = async () => {
    closeModal(true);
    const st = settings.load();
    const payload = sLive.pendingPayload;
    sLive.pendingPayload = null;
    if (!st.relayUrl || !st.visitCode || !payload) return;
    const ctrl = new AbortController();
    sLive.relay = { ctrl, t0: Date.now() };
    sLive.relayTimer = setInterval(() => setText('s-relay-count', `${Math.min(15, Math.floor((Date.now() - sLive.relay.t0) / 1000))}/15 s`), 500);
    renderSendIfActive();
    const outcome = await Core.sendRelay({ fetchImpl: (u, i) => fetch(u, i), relayUrl: st.relayUrl, visitCode: st.visitCode, payload, signal: ctrl.signal });
    clearInterval(sLive.relayTimer);
    sLive.relay = null;
    sendResult('relay', outcome);
  };
  acts['s-relay-cancel'] = () => { if (sLive.relay) sLive.relay.ctrl.abort(); };

  // channel-free test: the first channel that needs no typing, else the mail field
  acts['s-test'] = () => {
    const chans = currentChannels();
    if (chans.includes('share')) { acts['s-share'](); return; }
    if (chans.includes('relay')) { acts['s-relay'](); return; }
    if (settings.load().recipient) { acts['s-mail'](); return; }
    sLive.mailError = 'Escribe una dirección para la prueba / Type an address for the test';
    renderPane(true);
    const f = document.getElementById('s-to');
    if (f) f.focus();
  };

  acts['s-arrived'] = (t) => { store.confirmDelivery(Number(t.dataset.i), t.checked); say(t.checked ? 'Envío marcado como llegado' : 'Marca de llegada quitada', t.checked ? 'Send marked as arrived' : 'Arrived tick removed'); };

  acts['s-copy-short'] = async () => {
    const ok = await copyText(Core.buildSummary(store.exportPayload()));
    flashStatus(ok ? { es: 'copiado', en: 'copied' } : { es: 'No se pudo copiar: selecciona el texto del resumen', en: 'Could not copy: select the summary text' });
    if (!ok) sLive.sumOpen = true;
    say(ok ? 'Resumen copiado' : 'No se pudo copiar el resumen', ok ? 'Summary copied' : 'Could not copy the summary', ok ? 'info' : 'warn');
    renderSendIfActive();
  };

  // P10: summary in large type for photographing the glass. A fallback, not a channel: no outcome is recorded.
  acts['s-big'] = () => {
    const body = `<pre class="probe-s__big" tabindex="0">${esc(Core.buildSummary(store.exportPayload()))}</pre>`;
    const foot = btn('modal-close', 'Cerrar', 'Close', { variant: 'secondary' });
    openModal(dialogShell('Resumen', 'Summary', body, foot), { sheet: true, focus: '[data-act="modal-close"].ds-btn' });
  };

  /* ---- send settings imported from a private link's #fragment (OQ12): saves, cleans the address bar, sends nothing */

  let importedHost = null;

  function importSendSettings() {
    const imp = Core.importFragment(window.location.hash, window.location.href);
    if (!imp) return;
    try { window.history.replaceState(null, '', imp.cleanedUrl); } catch (_) { /* ignore */ }
    try {
      settings.save({ relayUrl: imp.relayUrl, visitCode: imp.visitCode });
      importedHost = new URL(imp.relayUrl).host;
      store.log(L('Ajustes de envío importados (servidor ' + importedHost + ')', 'Send settings imported (host ' + importedHost + ')'));
    } catch (_) {
      store.log(L('No se pudieron guardar los ajustes de envío importados', 'Imported send settings could not be saved'), 'warn');
    }
  }

  function renderImportBanner() {
    if (!importedHost) { el.importBanner.hidden = true; el.importBanner.innerHTML = ''; return; }
    el.importBanner.hidden = false;
    el.importBanner.innerHTML = `<div class="ds-banner" role="status">${ic('info', 'lg')}<div class="ds-banner__text"><span lang="es">Ajustes de envío importados · servidor ${esc(importedHost)} · código ••••• · la dirección se limpió</span><span class="ds-banner__en" lang="en">Send settings imported · host ${esc(importedHost)} · code ••••• · the address bar was cleaned</span></div><div class="probe-banner-actions">${btn('import-ok', 'Entendido', 'Understood', { variant: 'secondary' })}</div></div>`;
  }
  acts['import-ok'] = () => { importedHost = null; renderImportBanner(); };

  /* ------------------------------------------------------------------ global wiring */

  function resetSceneState() {
    gShowJson = false;
    tLive.h6Na = false;
    Object.assign(sLive, { status: null, mailHint: false, mailError: '', sumOpen: false, settingsOpen: false, notOfferedOpen: false, testDismissed: false, setErr: '', editTo: false });
  }

  function onKeydown(e) {
    if (e.key === 'Escape') {
      if (tLive.open) { e.preventDefault(); if (tLive.running) tStop(); else tClose(); return; }
      if (modalState) { e.preventDefault(); closeModal(); return; }
    }
    if (e.key === 'Enter' && e.target && e.target.id === 's-to') { e.preventDefault(); acts['s-save-to'](); return; }
    if (e.key === 'Tab' && modalState) {
      const nodes = Array.from(el.modal.querySelectorAll('button:not([disabled]), input, textarea'));
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }

  function init() {
    checkForSavedRun();
    if (ls) store.storage = ls;
    collectBasicFingerprint();
    store.log(L('Visita iniciada', 'Visit started'));
    pendingShare = readShareList();
    takeShareFromUrl();
    importSendSettings();
    store.log(Core.channelsLine(currentChannels())); // first paint: channels offered (AC27, OQ10)
    claimWriter();

    document.addEventListener('click', (e) => {
      const t = e.target.closest('[data-act]');
      if (t && acts[t.dataset.act]) acts[t.dataset.act](t, e);
    });
    const onChange = (e) => {
      const t = e.target.closest('[data-chg]');
      if (t && acts[t.dataset.chg]) acts[t.dataset.chg](t, e);
    };
    document.addEventListener('change', onChange);
    document.addEventListener('input', (e) => { if (e.target.type === 'text' || e.target.tagName === 'TEXTAREA') onChange(e); });
    document.addEventListener('keydown', onKeydown);
    document.addEventListener('visibilitychange', () => { sLive.mailSeen = true; say(`Pestaña: ${document.visibilityState}`, `Tab: ${document.visibilityState}`); });
    window.addEventListener('blur', () => { sLive.mailSeen = true; });
    window.addEventListener('storage', (e) => { if (e.key === WRITER_KEY && e.newValue && e.newValue !== windowId) { writerLost = true; store.storage = null; renderWriterBanner(); } });
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); tLive.install = e; if (activeId === 'H' && !tLive.open) renderPane(true); });

    el.export.addEventListener('click', exportClicked);
    el.reset.addEventListener('click', openReset);

    setInterval(tickClock, 1000);
    renderBanner();
    renderShareBanner();
    renderImportBanner();
    refresh();
    renderLog();
    selectScenario('A');

    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js').catch(() => { /* offline cache is optional */ });
    }
  }

  window.addEventListener('DOMContentLoaded', init);
})();

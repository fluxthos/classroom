// probe/probe-core.js — Core domain logic and state management for smart-board-probe (v2 "pen path")
// Can be used in both browser and Node.js environments

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ProbeCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {

  const TERMINAL = ['pass', 'fail', 'na'];
  const SCHEMA_VERSION = '0.3.0';
  const SCHEMA_RE = /^0\.3\./;
  const STORAGE_KEY = 'smart-board-probe:last';

  // Single source for every operator-facing string that is data (script, scenario names, trials, statuses).
  // Spanish first, English second (AC9).
  const BILINGUAL = {
    title: { es: 'Sonda SMART Board', en: 'SMART Board probe' },
    subtitle: { es: 'Instrumento de campo', en: 'Field instrument' },
    exportJson: { es: 'Exportar JSON', en: 'Export JSON' },
    copyLog: { es: 'Copiar registro', en: 'Copy log' },
    restoreTitle: {
      es: 'Hay una visita anterior sin exportar en este navegador.',
      en: 'There is a previous visit in this browser that was not exported.'
    },
    restoreAction: { es: 'Restaurar', en: 'Restore' },
    dismissAction: { es: 'Descartar', en: 'Discard' },
    oldVisitTitle: {
      es: 'Hay una visita de una versión anterior de la sonda en este navegador; no se puede restaurar aquí.',
      en: 'A visit from an older probe version is in this browser; it cannot be restored here.'
    },
    oldVisitExport: { es: 'Exportar visita antigua', en: 'Export old visit' },
    evidenceComplete: { es: 'Evidencia completa', en: 'Evidence complete' },
    hostClass: { es: 'Clasificación del host', en: 'Host classification' },
    status: {
      idle: { es: 'Pendiente', en: 'Idle' },
      running: { es: 'En curso', en: 'Running' },
      pass: { es: 'Superado', en: 'Pass' },
      fail: { es: 'Fallido', en: 'Fail' },
      na: { es: 'No aplica', en: 'N/A' }
    },
    answers: {
      yes: { es: 'sí', en: 'yes' },
      no: { es: 'no', en: 'no' },
      unknown: { es: 'no sé', en: 'unknown' }
    },
    scenarios: [
      { id: 'A', es: 'Entorno', en: 'Environment', required: true },
      { id: 'P', es: 'Ruta del lápiz', en: 'Pen path', required: true },
      { id: 'G', es: 'Almacenamiento y exportar', en: 'Storage and export', required: false },
      { id: 'H', es: 'Overlay sigue al contenido', en: 'Overlay follows content', required: false, optional: true }
    ],
    // Scenario P (spec v2 §Add). `ask` lists the questions asked after Stop; P4 has none (≥ 1 event makes it terminal).
    penTrials: {
      P1: {
        es: 'Punta fina', en: 'Thin nib', required: true,
        doEs: 'Overlay cerrado. Escribe en el panel con la punta fina.', doEn: 'Overlay closed. Write on the pad with the thin nib.',
        ask: [{ key: 'overlayOpened', es: '¿Overlay se abrió solo?', en: 'Did Overlay open by itself?' }]
      },
      P2: {
        es: 'Punta gruesa', en: 'Thick nib', required: true,
        doEs: 'Overlay cerrado. Escribe en el panel con la punta gruesa.', doEn: 'Overlay closed. Write on the pad with the thick nib.',
        ask: [{ key: 'overlayOpened', es: '¿Overlay se abrió solo?', en: 'Did Overlay open by itself?' }]
      },
      P3: {
        es: 'Lápiz inclinado > 45°', en: 'Pen tilted > 45°', required: true,
        doEs: 'Overlay cerrado. Punta fina con el lápiz inclinado más de 45°.', doEn: 'Overlay closed. Thin nib with the pen tilted more than 45°.',
        ask: [{ key: 'overlayOpened', es: '¿Overlay se abrió solo?', en: 'Did Overlay open by itself?' }]
      },
      P4: {
        es: 'Dedo y palma', en: 'Finger and palm', required: true,
        doEs: 'Arrastra un dedo por el panel y luego pasa la palma.', doEn: 'Drag a finger across the pad, then wipe with your palm.',
        ask: []
      },
      P5: {
        es: 'Herramienta Seleccionar de Overlay', en: 'Overlay Select tool', required: true,
        doEs: 'Abre Overlay, toca su herramienta Seleccionar / puntero y escribe en el panel con la punta fina.',
        doEn: 'Open Overlay, tap its Select / pointer tool, then write on the pad with the thin nib.',
        ask: [
          { key: 'passedThrough', es: '¿El trazo pasó a la página?', en: 'Did the stroke pass through to the page?' },
          { key: 'overlayDrew', es: '¿Overlay lo dibujó?', en: 'Did Overlay draw it?' }
        ]
      },
      P6: {
        es: 'P1 en pantalla completa / app instalada', en: 'P1 in fullscreen / installed app', required: false,
        doEs: 'Toca «Pantalla completa» y repite P1. Si la sonda está instalada, repítelo también en su ventana.',
        doEn: 'Tap “Fullscreen” and repeat P1. If the probe is installed, repeat it in its window too.',
        ask: [{ key: 'overlayOpened', es: '¿Overlay se abrió solo?', en: 'Did Overlay open by itself?' }]
      },
      P7: {
        es: 'Importar lo guardado de Overlay', en: 'Import the saved overlay', required: false,
        doEs: 'Escribe con Overlay, toca Guardar en Overlay, ciérralo y toca «Importar overlay guardado» aquí.',
        doEn: 'Write with Overlay, tap Overlay Save, close it, then tap “Import saved overlay” here.',
        ask: [{ key: 'filePath', es: '¿Dónde estaba el archivo? (ruta)', en: 'Where was the file? (path)', text: true }]
      },
      P8: {
        es: 'Fuera de la página', en: 'Outside the page', required: false,
        doEs: 'Fuera de esta página: abre WPS Office (u otra app que no sea de SMART) y toca con la punta fina.',
        doEn: 'Outside this page: open WPS Office (or any non-SMART app) and touch it with the thin nib.',
        ask: [{ key: 'overlayOpened', es: '¿Overlay se abrió allí?', en: 'Did Overlay open there?' }]
      }
    },
    steps: [
      { num: 1, targets: ['A'],
        es: 'Abre esta página en el navegador del tablero, no en un portátil. Ejecuta A y escribe el modelo del tablero (Ajustes → Acerca de, p. ej. SBID-MX075-V5).',
        en: 'Open this page in the board’s browser, not on a laptop. Run A and type the board model (Settings → About, e.g. SBID-MX075-V5).' },
      { num: 2, targets: ['P'],
        es: 'P1–P3 con Overlay cerrado: escribe en el panel con la punta fina, la punta gruesa y el lápiz inclinado más de 45°. Tras Parar, responde si Overlay se abrió solo.',
        en: 'P1–P3 with Overlay closed: write on the pad with the thin nib, the thick nib, and the pen tilted over 45°. After Stop, answer whether Overlay opened by itself.' },
      { num: 3, targets: ['P'],
        es: 'P4: arrastra un dedo por el panel y luego pasa la palma.',
        en: 'P4: drag a finger across the pad, then wipe with your palm.' },
      { num: 4, targets: ['P'],
        es: 'P5: abre Overlay, toca su herramienta Seleccionar / puntero y escribe en el panel con la punta fina.',
        en: 'P5: open Overlay, tap its Select / pointer tool, then write on the pad with the thin nib.' },
      { num: 5, targets: ['P'],
        es: 'Si hay tiempo: P6 en pantalla completa (y en la sonda instalada), P7 importar lo que guardó Overlay, P8 el lápiz fuera de la página (WPS Office).',
        en: 'If time: P6 in fullscreen (and in the installed probe), P7 import what Overlay saved, P8 the pen outside the page (WPS Office).' },
      { num: 6, targets: ['H'],
        es: 'Si hay tiempo: H3 y H3b con Overlay ON. Marca junto a la fila 08, arrastra al menos 400 px en una dirección y no toques Restablecer. Luego H5g (ajuste del lápiz) y H6 (Compartir desde Overlay).',
        en: 'If time: H3 and H3b with Overlay ON. Mark beside row 08, drag at least 400 px in one direction and do not press Reset. Then H5g (pen setting) and H6 (Share from Overlay).' },
      { num: 7, targets: ['G'],
        es: 'Exporta el JSON (o cópialo) y copia el registro. Deja la pestaña abierta hasta que el archivo esté en Descargas o el JSON esté guardado en otro sitio.',
        en: 'Export the JSON (or copy it) and copy the log. Leave the tab open until the file is in Downloads or the JSON is saved somewhere else.' }
    ]
  };

  // AC2: Android Chrome in desktop-site mode reports an X11 Linux UA but keeps the arm platform string.
  // The board itself is confirmed only by the model the operator types (isBoardModel), never by the classifier.
  function classifyHost(info) {
    const ua = (info.userAgent || '').toLowerCase();
    const maxTouchPoints = Number(info.maxTouchPoints || 0);
    const platform = (info.platform || '').toLowerCase();

    // iQ 3 hint: UA signature. iQ 4 hint: related-apps API returned a com.smarttech.iq.* app.
    if (/am30|smartemb/.test(ua)) {
      return {
        classification: 'iq3',
        confidence: 0.9,
        reason: 'Matched iQ 3 signature in UA'
      };
    }
    if (info.isIqAppDetected) {
      return {
        classification: 'iq4',
        confidence: 0.8,
        reason: 'getInstalledRelatedApps returned a com.smarttech.iq app'
      };
    }

    const isAndroid = /android/.test(ua);
    const isChrome = /chrome/.test(ua) && !/edg/.test(ua);
    const hasTouch = maxTouchPoints > 0;

    if (isAndroid && isChrome && hasTouch) {
      const isLargeScreen = info.screenWidth >= 1280 || info.screenHeight >= 720;
      return {
        classification: 'android-touch',
        confidence: isLargeScreen ? 0.85 : 0.65,
        reason: 'Android Chrome with multi-touch surface'
      };
    }

    if (!isAndroid && hasTouch && /^linux (arm|aarch64)/i.test(platform) && /x11|linux/.test(ua)) {
      return {
        classification: 'android-desktop-ua',
        confidence: 0.7,
        reason: 'Linux arm platform with touch and an X11 desktop UA: Android Chrome in desktop-site mode'
      };
    }

    if (/win/.test(platform) || /windows/.test(ua)) {
      return {
        classification: 'windows-desktop',
        confidence: 0.95,
        reason: 'Windows desktop environment'
      };
    }

    return {
      classification: 'other',
      confidence: 0.5,
      reason: 'Standard browser environment without board markers'
    };
  }

  // probe-apk-twa AC4: which app launched the page. A TWA and a Custom Tab both set document.referrer to
  // android-app://<package>; the display mode tells them apart (a verified TWA is standalone or fullscreen, a Custom Tab is a browser tab).
  // The package is two or more dot-separated segments (Android application id rules).
  const ANDROID_PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

  function parseAndroidAppReferrer(ref) {
    if (typeof ref !== 'string' || !/^android-app:/i.test(ref)) return { isAndroidApp: false, package: null, malformed: false };
    const authority = ref.replace(/^android-app:(\/\/)?/i, '').split(/[/?#]/)[0];
    const ok = /^android-app:\/\//i.test(ref) && ANDROID_PACKAGE.test(authority);
    return { isAndroidApp: true, package: ok ? authority : null, malformed: !ok };
  }

  // displayMode is the fingerprint object {standalone, fullscreen, minimalUi, browser}; each is true, false or null (matchMedia unreadable).
  // kind: twa | custom-tab | pwa-standalone | browser-tab | unknown. Only the package is exported, never the raw referrer.
  function classifyLaunch({ referrer, displayMode } = {}) {
    const ref = parseAndroidAppReferrer(referrer);
    const dm = displayMode || {};
    const readable = ['standalone', 'fullscreen', 'minimalUi', 'browser'].some((k) => typeof dm[k] === 'boolean');
    const chromeless = dm.standalone === true || dm.fullscreen === true;
    let kind;
    if (!readable) kind = 'unknown';
    else if (ref.isAndroidApp) kind = chromeless ? 'twa' : 'custom-tab';
    else kind = chromeless ? 'pwa-standalone' : 'browser-tab';
    return { kind, package: ref.package, referrerMalformed: ref.malformed };
  }

  function hasReason(text) {
    return typeof text === 'string' && text.trim().length > 0;
  }

  // Board model as typed on card A (Settings → About), e.g. SBID-MX075-V5: any SBID-<series><number> text,
  // or a bare MX / GX model number. Free text such as "iQ 4 board" is not a model.
  function isBoardModel(text) {
    return typeof text === 'string' && /sbid-?[a-z]+\d|\b[gm]x[\s-]?\d|\b[gm]x\b/i.test(text);
  }

  // Terminal = pass | fail | na, and na only counts with a reason (idle skip-without-reason is not terminal).
  function isTerminal(item) {
    if (!item || !TERMINAL.includes(item.status)) return false;
    return item.status !== 'na' || hasReason(item.notes);
  }

  /* ------------------------------------------------------------------ scenario P: pen path (spec v2 §Add) */

  const P_IDS = Object.keys(BILINGUAL.penTrials);
  const P_REQUIRED = P_IDS.filter((id) => BILINGUAL.penTrials[id].required);
  const P_OPTIONAL = P_IDS.filter((id) => !BILINGUAL.penTrials[id].required);
  const P_QUESTIONS = {};
  for (const id of P_IDS) P_QUESTIONS[id] = BILINGUAL.penTrials[id].ask.map((q) => q.key);
  const P_TEXT_QUESTIONS = ['filePath'];
  const ANSWERS = ['yes', 'no', 'unknown'];
  const POINTER_KINDS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'];

  function emptyPTrial(id) {
    const t = { answers: {}, notes: '', na: false, timeline: [], truncated: false, counts: {}, stats: null, taps: [], recordedAt: null };
    if (id === 'P6') { t.fullscreenGranted = null; t.displayMode = null; }
    if (id === 'P7') t.file = null;
    return t;
  }

  function newPen() {
    const trials = {};
    for (const id of P_IDS) trials[id] = emptyPTrial(id);
    return { trials };
  }

  const penEvents = (t) => (t && t.stats && Number.isFinite(t.stats.events) ? t.stats.events : 0);

  // A trial is terminal with an answer to its question; P4 with ≥ 1 recorded event. n/a always needs a reason.
  function isPTrialTerminal(id, t) {
    if (!t || !P_QUESTIONS[id]) return false;
    if (t.na === true) return hasReason(t.notes);
    if (id === 'P4') return penEvents(t) >= 1;
    const a = t.answers || {};
    return P_QUESTIONS[id].every((q) => (P_TEXT_QUESTIONS.includes(q) ? hasReason(a[q]) : ANSWERS.includes(a[q])));
  }

  function isPTrialTouched(t) {
    return Boolean(t && (t.na || t.recordedAt || Object.keys(t.answers || {}).length));
  }

  function median(values) {
    if (!values.length) return null;
    const s = values.slice().sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  const round2 = (n) => (n == null ? null : Math.round(n * 100) / 100);
  const maxOf = (values) => (values.length ? values.reduce((a, b) => (b > a ? b : a), values[0]) : null);

  // AC4: stats over every pointer event (fed before the timeline samples pointermove). Strokes run pointerdown →
  // pointerup/pointercancel per pointerId; a stroke still open at the end counts with the events it has so far.
  function createPenStats() {
    const types = {};
    const open = new Map();
    let events = 0;
    let maxPressure = 0;
    let tilt = false;
    const typeOf = (pt) => types[pt] || (types[pt] = { events: 0, down: 0, move: 0, up: 0, cancel: 0, widths: [], heights: [], maxPressure: 0, tilt: false, strokes: [] });
    return {
      add(e) {
        if (!e || !POINTER_KINDS.includes(e.kind)) return;
        const pt = e.pointerType || 'unknown';
        const s = typeOf(pt);
        events++;
        s.events++;
        s[e.kind.slice(7)]++;
        if (Number.isFinite(e.width)) s.widths.push(e.width);
        if (Number.isFinite(e.height)) s.heights.push(e.height);
        if (Number.isFinite(e.pressure)) {
          if (e.pressure > s.maxPressure) s.maxPressure = e.pressure;
          if (e.pressure > maxPressure) maxPressure = e.pressure;
        }
        if (e.tiltX || e.tiltY) { s.tilt = true; tilt = true; }
        if (e.kind === 'pointerdown') {
          const prev = open.get(e.pointerId);
          if (prev) types[prev.type].strokes.push(prev.events);
          open.set(e.pointerId, { type: pt, events: 1 });
        } else if (open.has(e.pointerId)) {
          const st = open.get(e.pointerId);
          st.events++;
          if (e.kind === 'pointerup' || e.kind === 'pointercancel') {
            types[st.type].strokes.push(st.events);
            open.delete(e.pointerId);
          }
        }
      },
      result() {
        const strokesBy = {};
        for (const pt of Object.keys(types)) strokesBy[pt] = types[pt].strokes.slice();
        for (const st of open.values()) strokesBy[st.type].push(st.events);
        const all = [];
        const byType = {};
        for (const pt of Object.keys(types)) {
          const s = types[pt];
          const strokes = strokesBy[pt];
          all.push(...strokes);
          byType[pt] = {
            events: s.events, down: s.down, move: s.move, up: s.up, cancel: s.cancel,
            width: { median: round2(median(s.widths)), max: round2(maxOf(s.widths)) },
            height: { median: round2(median(s.heights)), max: round2(maxOf(s.heights)) },
            maxPressure: round2(s.maxPressure),
            tilt: s.tilt,
            strokes: strokes.length,
            eventsPerStroke: { median: median(strokes), max: maxOf(strokes) }
          };
        }
        return {
          events,
          byType,
          maxPressure: round2(maxPressure),
          tiltReported: tilt,
          strokes: all.length,
          eventsPerStroke: { median: median(all), max: maxOf(all) }
        };
      }
    };
  }

  function computePenStats(entries) {
    const st = createPenStats();
    for (const e of Array.isArray(entries) ? entries : []) st.add(e);
    return st.result();
  }

  // The H recorder (cap 2000, sampled pointermove, `truncated`) plus exact stats over every pointer event.
  function createPenRecorder(opts) {
    const rec = createTrialRecorder(opts);
    const st = createPenStats();
    return {
      add(evt) { st.add(evt); rec.add(evt); },
      snapshot() { return Object.assign(rec.snapshot(), { stats: st.result() }); }
    };
  }

  // The stored P trial. Answers, notes and the P6 / P7 extras come from the dock; timeline, counts and stats from the
  // recorder. No recorder (never started) → an empty timeline and zero stats: still data.
  function finalizePenTrial(id, result, recorder) {
    if (!P_QUESTIONS[id]) throw new Error('unknown trial ' + id);
    const r = result || {};
    const snap = recorder ? recorder.snapshot() : { entries: [], counts: {}, truncated: false, stats: computePenStats([]) };
    const out = Object.assign(emptyPTrial(id), {
      answers: Object.assign({}, r.answers),
      notes: typeof r.notes === 'string' ? r.notes : '',
      timeline: snap.entries,
      truncated: snap.truncated,
      counts: snap.counts,
      stats: snap.stats,
      taps: Array.isArray(r.taps) ? r.taps.slice() : [],
      recordedAt: recorder ? new Date().toISOString() : null
    });
    if (id === 'P6') {
      out.fullscreenGranted = typeof r.fullscreenGranted === 'boolean' ? r.fullscreenGranted : null;
      out.displayMode = typeof r.displayMode === 'string' ? r.displayMode : null;
    }
    if (id === 'P7' && r.file) out.file = r.file;
    return out;
  }

  const fmtNum = (n) => (n == null ? '?' : String(Math.round(n * 10) / 10));

  // "pen events: n · touch: n · median contact w×h: … per type" (spec v2 readout on the P card).
  function penReadout(stats) {
    const by = (stats && stats.byType) || {};
    const n = (t) => (by[t] ? by[t].events : 0);
    const sizes = Object.keys(by).filter((t) => by[t].width && by[t].width.median != null)
      .map((t) => `${t} ${fmtNum(by[t].width.median)}×${fmtNum(by[t].height.median)}`);
    const wh = sizes.length ? sizes.join(', ') : '—';
    const mouse = n('mouse') ? ` · mouse: ${n('mouse')}` : '';
    return {
      es: `eventos de lápiz: ${n('pen')} · táctil: ${n('touch')}${mouse} · contacto mediano an×al: ${wh}`,
      en: `pen events: ${n('pen')} · touch: ${n('touch')}${mouse} · median contact w×h: ${wh}`
    };
  }

  // AC6 (P7): metadata only — MIME, byte size, pixel size, transparency, lastModified and the screen in device px.
  // The bytes are read for the header and dropped; nothing here keeps or returns them.
  function describeOverlayImport(bytes, meta) {
    const m = meta || {};
    const d = describeSharedFile(bytes, m.mime);
    const dim = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : null);
    const lm = Number(m.lastModified);
    const dpr = Number.isFinite(m.dpr) && m.dpr > 0 ? m.dpr : 1;
    const px = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v * dpr) : null);
    return {
      mime: d.mime,
      byteSize: d.byteSize,
      width: d.width == null ? dim(m.width) : d.width,
      height: d.height == null ? dim(m.height) : d.height,
      hasAlpha: d.hasAlpha,
      lastModified: Number.isFinite(lm) && lm > 0 ? new Date(lm).toISOString() : null,
      screenPx: { width: px(m.screenWidth), height: px(m.screenHeight) }
    };
  }

  function isValidImport(f) {
    return Boolean(f) && typeof f === 'object' && typeof f.mime === 'string' && Number.isFinite(f.byteSize);
  }

  /* ------------------------------------------------------------------ scenario H: H3 retest, H3b, H5g, H6 */

  const H_IDS = ['H3', 'H3b'];
  const H_VERDICTS = {
    H3: ['follows', 'stays', 'partial', 'n/a'],
    H3b: ['follows', 'stays', 'partial', 'n/a']
  };
  const TIMELINE_CAP = 2000;
  const SIGNAL_BEFORE_MS = 2000;
  const SIGNAL_AFTER_MS = 1000;

  function emptyHTrial() {
    return { verdict: null, overlayOn: false, notes: '', timeline: [], truncated: false, recalled: false, counts: {}, taps: [] };
  }

  function newOverlayFollow() {
    const trials = {};
    for (const id of H_IDS) trials[id] = emptyHTrial();
    return { trials, h5g: { answer: null, note: '' }, h6: { status: 'idle', notes: '', files: [] } };
  }

  // A trial is terminal once it holds a verdict; n/a only counts with a reason.
  function isHTrialTerminal(trial) {
    if (!trial || typeof trial.verdict !== 'string') return false;
    if (trial.verdict === 'n/a') return hasReason(trial.notes);
    return trial.verdict === 'follows' || trial.verdict === 'stays' || trial.verdict === 'partial';
  }

  const isH6Done = (h6) => Boolean(h6) && (h6.status === 'pass' || (h6.status === 'na' && hasReason(h6.notes)));

  // P6, P7, P8, H3, H3b, H5g, H6 are optional: reported as done / open, never part of evidence.complete.
  function optionalStatus(state) {
    const s = state || {};
    const pen = (s.pen && s.pen.trials) || {};
    const of = s.overlayFollow || {};
    const tr = of.trials || {};
    const done = [];
    const open = [];
    const put = (id, ok) => (ok ? done : open).push(id);
    for (const id of P_OPTIONAL) put(id, isPTrialTerminal(id, pen[id]));
    for (const id of H_IDS) put(id, isHTrialTerminal(tr[id]));
    put('H5g', Boolean(of.h5g) && ANSWERS.includes(of.h5g.answer));
    put('H6', isH6Done(of.h6));
    return { done, open };
  }

  // Card status for H: idle until something is recorded, pass once all four optional items are done.
  function hStatus(state) {
    const opt = optionalStatus(state);
    const hDone = opt.done.filter((id) => id[0] === 'H').length;
    const of = (state && state.overlayFollow) || {};
    const touched = hDone > 0 || H_IDS.some((id) => of.trials && of.trials[id] && of.trials[id].verdict) || (of.h6 && of.h6.status !== 'idle');
    if (hDone === 4) return 'pass';
    return touched ? 'running' : 'idle';
  }

  // The verdict stays refused until "Overlay was ON" is ticked; n/a is always possible with a reason.
  function validateTrialVerdict(id, verdict, opts) {
    const o = opts || {};
    if (!H_VERDICTS[id]) return { ok: false, error: 'unknown-trial' };
    if (!H_VERDICTS[id].includes(verdict)) return { ok: false, error: 'bad-verdict' };
    if (verdict === 'n/a') return hasReason(o.notes) ? { ok: true } : { ok: false, error: 'na-needs-reason' };
    if (o.overlayOn !== true) return { ok: false, error: 'overlay-not-on' };
    return { ok: true };
  }

  // One reusable recorder per trial. Counts stay exact (pointer kinds are counted per pointerType). Stored entries are
  // capped; pointermove is sampled (1 in 2) and may use at most half the cap so a long drag cannot starve the other
  // events. Anything dropped past a cap flips `truncated`.
  function createTrialRecorder(opts) {
    const cap = opts && Number.isFinite(opts.cap) && opts.cap > 0 ? opts.cap : TIMELINE_CAP;
    const moveCap = Math.max(1, Math.floor(cap / 2));
    const entries = [];
    const counts = {};
    let truncated = false;
    let moves = 0;
    let storedMoves = 0;
    return {
      add(evt) {
        const e = Object.assign({}, evt);
        const kind = e.kind;
        if (typeof kind === 'string' && kind.startsWith('pointer')) {
          const pt = e.pointerType || 'unknown';
          counts[kind] = counts[kind] || {};
          counts[kind][pt] = (counts[kind][pt] || 0) + 1;
        } else {
          counts[kind] = (counts[kind] || 0) + 1;
        }
        if (kind === 'pointermove') {
          moves++;
          if (moves % 2 === 0) return;
          if (storedMoves >= moveCap || entries.length >= cap) { truncated = true; return; }
          storedMoves++;
        } else if (entries.length >= cap) {
          truncated = true;
          return;
        }
        entries.push(e);
      },
      snapshot() {
        return { entries: entries.slice(), counts: JSON.parse(JSON.stringify(counts)), truncated };
      }
    };
  }

  function totalEvents(counts) {
    let n = 0;
    for (const v of Object.values(counts || {})) n += typeof v === 'number' ? v : totalEvents(v);
    return n;
  }

  // The stored H trial: { verdict, overlayOn, notes, timeline, truncated, recalled, counts, taps }. `recalled` = no page
  // events between Start and Stop: the verdict was given from memory after Overlay was closed. An empty timeline is data.
  function finalizeTrial(id, result, recorder) {
    if (!H_VERDICTS[id]) throw new Error('unknown trial ' + id);
    const r = result || {};
    const snap = recorder ? recorder.snapshot() : { entries: [], counts: {}, truncated: false };
    return {
      verdict: r.verdict,
      overlayOn: r.overlayOn === true,
      notes: typeof r.notes === 'string' ? r.notes : '',
      timeline: snap.entries,
      truncated: snap.truncated,
      recalled: totalEvents(snap.counts) === 0,
      counts: snap.counts,
      taps: Array.isArray(r.taps) ? r.taps.slice() : []
    };
  }

  // Page-visible events from 2 s before to 1 s after each "Overlay is open now" tap. No taps → [].
  function computeOverlaySignals(taps, entries) {
    const list = Array.isArray(entries) ? entries : [];
    return (Array.isArray(taps) ? taps : []).map((tapAt) => ({
      tapAt,
      events: list.filter((e) => typeof e.t === 'number' && e.t >= tapAt - SIGNAL_BEFORE_MS && e.t <= tapAt + SIGNAL_AFTER_MS)
    }));
  }

  // No surface draws ink. S-xform moves the rows with a CSS transform (H3); S-canvas redraws the same rows on a
  // <canvas> with no CSS transform (H3b); S-pad is the blank P pad. All three own every gesture (touch-action: none).
  const SURFACES = {
    'S-xform': { id: 'S-xform', trials: ['H3'], scroll: 'transform', touchAction: 'none', rows: 120, targetRow: 8 },
    'S-canvas': { id: 'S-canvas', trials: ['H3b'], scroll: 'canvas', touchAction: 'none', rows: 120, targetRow: 8 },
    'S-pad': { id: 'S-pad', trials: P_IDS.slice(), scroll: 'none', touchAction: 'none', rows: 0, targetRow: null }
  };
  function surfaceSpec(id) {
    if (!SURFACES[id]) return null;
    return Object.assign({ rowHeight: 72, ink: false, overscroll: 'none', pageZoom: false }, SURFACES[id]);
  }
  const SURFACE_FOR_TRIAL = { H3: 'S-xform', H3b: 'S-canvas' };
  for (const id of P_IDS) SURFACE_FOR_TRIAL[id] = 'S-pad';

  // The trial dock stays reachable when the visual viewport is zoomed. `tracked` carries what the controller needs to
  // place it on the visible area; the badge is the visible fallback.
  function dockPlacement(vv) {
    const scale = vv && Number.isFinite(vv.scale) ? vv.scale : 1;
    if (Math.abs(scale - 1) < 0.01) return { mode: 'fixed', showZoomBadge: false };
    return {
      mode: 'tracked',
      showZoomBadge: true,
      scale,
      offsetLeft: vv.offsetLeft || 0,
      offsetTop: vv.offsetTop || 0,
      width: vv.width,
      height: vv.height
    };
  }

  // H6 and P7: metadata only, never the content. PNG and JPEG headers are parsed; anything else reports size and mime.
  function describeSharedFile(bytes, mime) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
    const out = { mime: String(mime || ''), byteSize: u8.length, width: null, height: null, hasAlpha: null };
    const be32 = (o) => ((u8[o] << 24) | (u8[o + 1] << 16) | (u8[o + 2] << 8) | u8[o + 3]) >>> 0;
    const be16 = (o) => (u8[o] << 8) | u8[o + 1];
    const tag = (o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
    const isPng = u8.length >= 33 && [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => u8[i] === b) && tag(12) === 'IHDR';
    if (isPng) {
      out.width = be32(16);
      out.height = be32(20);
      const colorType = u8[25];
      let alpha = colorType === 4 || colorType === 6;
      if (!alpha) {
        // grey / RGB / palette carry transparency in a tRNS chunk that precedes the image data
        for (let off = 33; off + 8 <= u8.length;) {
          const type = tag(off + 4);
          if (type === 'tRNS') { alpha = true; break; }
          if (type === 'IDAT' || type === 'IEND') break;
          off += 12 + be32(off);
        }
      }
      out.hasAlpha = alpha;
    } else if (u8.length > 4 && u8[0] === 0xff && u8[1] === 0xd8) {
      for (let off = 2; off + 9 < u8.length;) {
        if (u8[off] !== 0xff) { off++; continue; }
        const marker = u8[off + 1];
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          out.height = be16(off + 5);
          out.width = be16(off + 7);
          break;
        }
        off += 2 + be16(off + 2);
      }
      out.hasAlpha = false;
    }
    return out;
  }

  /* ------------------------------------------------------------------ evidence.complete (spec v2 §Completeness) */

  // complete = board model entered AND A terminal AND P1–P5 terminal. Optional items are reported in `optional`.
  function computeEvidenceComplete(runData) {
    const missing = [];
    const reasons = [];
    const scenarios = runData.scenarios || {};
    const op = runData.operator || {};

    if (!isBoardModel(op.boardModel)) {
      missing.push('operator:boardModel');
      reasons.push('No board model (e.g. SBID-MX075-V5) entered on card A');
    }

    const a = scenarios.A;
    if (!isTerminal(a)) {
      missing.push('scenario:A');
      const why = a && a.status === 'na' ? 'n/a without a reason' : (a ? a.status : 'missing');
      reasons.push(`Scenario A is '${why}', must be terminal (pass, fail or n/a with a reason)`);
    }

    const trials = (runData.pen && runData.pen.trials) || {};
    for (const id of P_REQUIRED) {
      if (!isPTrialTerminal(id, trials[id])) {
        missing.push('trial:' + id);
        const t = trials[id];
        const why = t && t.na ? 'n/a without a reason' : id === 'P4' ? 'without a recorded event' : 'without an answer';
        reasons.push(`Trial ${id} is ${why}`);
      }
    }

    return { complete: missing.length === 0, missing, reasons, optional: optionalStatus(runData) };
  }

  /* ------------------------------------------------------------------ export helpers */

  const clip = (s, n) => {
    const t = String(s == null ? '' : s);
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  };

  function exportFilename(date, ext) {
    const d = date || new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    return `probe-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.${ext}`;
  }

  // P6 gates Export only: an incomplete run still exports, after a warning.
  function needsIncompleteWarning(action, evidence) {
    return action === 'export' && !(evidence && evidence.complete === true);
  }

  /* ------------------------------------------------------------------ stored runs: current schema vs an older one (AC8) */

  // 'current' = this schema (0.2.x), restorable. 'old' = any other schema version (v1 0.1.x): never restored, offered as
  // a raw download. 'invalid' = unreadable.
  function inspectSavedRun(raw) {
    let obj;
    try { obj = JSON.parse(raw); } catch (_) { return { kind: 'invalid', version: null }; }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { kind: 'invalid', version: null };
    const version = typeof obj.version === 'string' ? obj.version : null;
    if (version && SCHEMA_RE.test(version)) return { kind: 'current', version };
    return { kind: 'old', version, startedAt: typeof obj.startedAt === 'string' ? obj.startedAt : null };
  }

  // "Export old visit": the stored text, byte for byte. The name carries the old version and the old visit's start.
  function oldVisitFile(raw, info) {
    const i = info || {};
    const started = i.startedAt ? new Date(i.startedAt) : null;
    const when = started && !isNaN(started) ? started : new Date();
    const ver = String(i.version || 'unknown').replace(/[^0-9A-Za-z.]/g, '');
    return { name: `probe-v${ver}-` + exportFilename(when, 'json').slice('probe-'.length), type: 'application/json', content: String(raw) };
  }

  function emptyScenario(extra) {
    return Object.assign({ status: 'idle', payload: null, notes: '' }, extra || {});
  }

  // Restored states from an earlier 0.2 build may lack newer keys.
  function ensureShape(state) {
    const fresh = ProbeStore.prototype.createInitialState.call({});
    if (!state.operator || typeof state.operator !== 'object') state.operator = fresh.operator;
    for (const k of Object.keys(fresh.operator)) if (typeof state.operator[k] !== 'string') state.operator[k] = fresh.operator[k];
    if (typeof state.activeSeconds !== 'number') state.activeSeconds = 0;
    if (!state.scenarios || typeof state.scenarios !== 'object') state.scenarios = fresh.scenarios;
    for (const key of Object.keys(fresh.scenarios)) if (!state.scenarios[key]) state.scenarios[key] = fresh.scenarios[key];
    if (!state.pen || typeof state.pen !== 'object' || !state.pen.trials) state.pen = fresh.pen;
    for (const id of P_IDS) if (!state.pen.trials[id]) state.pen.trials[id] = emptyPTrial(id);
    if (!Array.isArray(state.log)) state.log = [];
    if (!state.overlayFollow || typeof state.overlayFollow !== 'object') state.overlayFollow = fresh.overlayFollow;
    const of = state.overlayFollow;
    if (!of.trials || typeof of.trials !== 'object') of.trials = fresh.overlayFollow.trials;
    for (const id of H_IDS) if (!of.trials[id]) of.trials[id] = emptyHTrial();
    if (!of.h5g || typeof of.h5g !== 'object') of.h5g = fresh.overlayFollow.h5g;
    if (!of.h6 || typeof of.h6 !== 'object') of.h6 = fresh.overlayFollow.h6;
    if (!Array.isArray(of.h6.files)) of.h6.files = [];
    return state;
  }

  class ProbeStore {
    constructor(storage = null) {
      this.storage = storage;
      this.state = this.createInitialState();
    }

    createInitialState() {
      const now = new Date().toISOString();
      return {
        version: SCHEMA_VERSION,
        runId: 'probe_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
        startedAt: now,
        exportedAt: null,
        durationSeconds: 0,
        activeSeconds: 0,
        host: {
          classification: 'other',
          confidence: 0,
          userAgent: '',
          maxTouchPoints: 0,
          platform: '',
          vendor: '',
          screenWidth: 0,
          screenHeight: 0,
          dpr: 1,
          protocol: 'https:',
          standalone: false,
          isSecureContext: true
        },
        // Operator entries on card A: the board model (the only board confirmation) and which browser app ran the visit (OQ3).
        operator: { boardModel: '', browsers: '' },
        evidence: {
          complete: false,
          missing: ['all'],
          reasons: ['Initial unrun state'],
          optional: { done: [], open: P_OPTIONAL.concat(H_IDS, ['H5g', 'H6']) }
        },
        scenarios: {
          A: emptyScenario(),
          P: emptyScenario(),
          G: emptyScenario()
        },
        pen: newPen(),
        overlayFollow: newOverlayFollow(),
        log: []
      };
    }

    log(message, level = 'info') {
      const entry = {
        ts: new Date().toISOString(),
        level,
        message
      };
      this.state.log.push(entry);
      this.persist();
      return entry;
    }

    setScenarioResult(scenarioId, status, payload = null, notes = '') {
      if (this.state.scenarios[scenarioId]) {
        this.state.scenarios[scenarioId].status = status;
        if (payload !== null) this.state.scenarios[scenarioId].payload = payload;
        if (notes) this.state.scenarios[scenarioId].notes = notes;
      }
      this.updateEvidence();
      this.persist();
    }

    // P: scenario status follows the trials. pass = P1–P5 terminal (all n/a → na); running once any trial has data.
    syncP() {
      const trials = this.state.pen.trials;
      const p = this.state.scenarios.P;
      if (P_REQUIRED.every((id) => isPTrialTerminal(id, trials[id]))) p.status = P_REQUIRED.every((id) => trials[id].na) ? 'na' : 'pass';
      else p.status = P_IDS.some((id) => isPTrialTouched(trials[id])) ? 'running' : 'idle';
    }

    // Re-running a trial replaces it (last save wins). An imported P7 file stays unless the new record brings one.
    setPenTrial(id, trial) {
      if (!P_QUESTIONS[id]) throw new Error('unknown P trial ' + id);
      const t = trial || {};
      if (t.na === true && !hasReason(t.notes)) throw new Error(`P trial ${id}: na-needs-reason`);
      for (const [q, v] of Object.entries(t.answers || {})) {
        if (!P_QUESTIONS[id].includes(q)) throw new Error(`P trial ${id}: unknown question ${q}`);
        const ok = P_TEXT_QUESTIONS.includes(q) ? typeof v === 'string' : v === null || ANSWERS.includes(v);
        if (!ok) throw new Error(`P trial ${id}: bad answer for ${q}`);
      }
      const prev = this.state.pen.trials[id] || emptyPTrial(id);
      const next = Object.assign(emptyPTrial(id), t);
      if (id === 'P7' && !isValidImport(t.file) && isValidImport(prev.file)) next.file = prev.file;
      this.state.pen.trials[id] = next;
      this.syncP();
      this.updateEvidence();
      this.persist();
      return next;
    }

    // P7: the import is kept as soon as it is read, before the trial is saved. Metadata only (describeOverlayImport).
    setPenFile(meta) {
      if (!isValidImport(meta)) throw new Error('P7 import: metadata expected');
      const keep = ['mime', 'byteSize', 'width', 'height', 'hasAlpha', 'lastModified', 'screenPx'];
      const file = {};
      for (const k of keep) file[k] = meta[k] === undefined ? null : meta[k];
      this.state.pen.trials.P7.file = file;
      this.persist();
      return file;
    }

    // Re-running a trial replaces it (last verdict wins). Extra keys (view) are kept as given.
    setHTrial(id, trial) {
      const t = trial || {};
      const check = validateTrialVerdict(id, t.verdict, { overlayOn: t.overlayOn, notes: t.notes });
      if (!check.ok) throw new Error(`H trial ${id}: ${check.error}`);
      const next = Object.assign(emptyHTrial(), t);
      next.overlayOn = t.overlayOn === true;
      this.state.overlayFollow.trials[id] = next;
      this.updateEvidence();
      this.persist();
      return next;
    }

    setH5g(answer, note) {
      if (!ANSWERS.includes(answer)) throw new Error('H5g answer must be yes, no or unknown');
      this.state.overlayFollow.h5g = { answer, note: String(note == null ? '' : note) };
      this.updateEvidence();
      this.persist();
    }

    setH5gNote(note) {
      this.state.overlayFollow.h5g.note = String(note == null ? '' : note);
      this.persist();
    }

    // H6: pass with received files (metadata only), or n/a with a reason.
    setH6(patch) {
      const h6 = this.state.overlayFollow.h6;
      const p = patch || {};
      if (p.status === 'na' && !hasReason(p.notes)) throw new Error('H6: na-needs-reason');
      if (Array.isArray(p.files)) h6.files = p.files.slice();
      if (typeof p.status === 'string') h6.status = p.status;
      if (typeof p.notes === 'string') h6.notes = p.notes;
      this.updateEvidence();
      this.persist();
    }

    updateEvidence() {
      this.state.evidence = computeEvidenceComplete(this.state);
    }

    persist() {
      if (!this.storage) return;
      try {
        this.storage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      } catch (err) {
        // Storage quota or restricted environment
      }
    }

    // Only this schema is restored. An older schema (v1 0.1.x) is left untouched for "Export old visit" (AC8).
    restore() {
      if (!this.storage) return false;
      try {
        const raw = this.storage.getItem(STORAGE_KEY);
        if (!raw || inspectSavedRun(raw).kind !== 'current') return false;
        this.state = ensureShape(JSON.parse(raw));
        return true;
      } catch (err) {
        return false;
      }
    }

    clearSaved() {
      if (this.storage) {
        try {
          this.storage.removeItem(STORAGE_KEY);
        } catch (_) {}
      }
    }

    // v2 export: host, operator, evidence, scenarios (A, G, P), pen, overlayFollow (H3, H3b, H5g, H6), log.
    exportPayload() {
      const now = new Date();
      const started = new Date(this.state.startedAt);
      const durationSeconds = Math.max(0, Math.floor((now.getTime() - started.getTime()) / 1000));

      this.updateEvidence();
      const s = JSON.parse(JSON.stringify(this.state));
      const outStatus = (st) => (st === 'na' ? 'n/a' : st);
      const scenarios = Object.keys(s.scenarios).map((id) => {
        const sc = s.scenarios[id];
        return { id, status: outStatus(sc.status), notes: sc.notes || '', raw: sc.payload === undefined ? null : sc.payload };
      });
      return {
        version: s.version,
        runId: s.runId,
        startedAt: s.startedAt,
        exportedAt: now.toISOString(),
        finishedAt: now.toISOString(),
        durationSeconds,
        activeSeconds: s.activeSeconds,
        host: s.host,
        operator: s.operator,
        evidence: s.evidence,
        scenarios,
        pen: s.pen,
        overlayFollow: s.overlayFollow,
        log: s.log
      };
    }
  }

  return {
    BILINGUAL,
    SCHEMA_VERSION,
    STORAGE_KEY,
    classifyHost,
    parseAndroidAppReferrer,
    classifyLaunch,
    isBoardModel,
    computeEvidenceComplete,
    optionalStatus,
    ProbeStore,
    inspectSavedRun,
    oldVisitFile,
    // P
    P_IDS,
    P_REQUIRED,
    P_OPTIONAL,
    P_QUESTIONS,
    ANSWERS,
    isPTrialTerminal,
    isPTrialTouched,
    computePenStats,
    createPenRecorder,
    finalizePenTrial,
    penReadout,
    describeOverlayImport,
    // H
    H_IDS,
    H_VERDICTS,
    SURFACE_FOR_TRIAL,
    isHTrialTerminal,
    hStatus,
    validateTrialVerdict,
    createTrialRecorder,
    finalizeTrial,
    computeOverlaySignals,
    surfaceSpec,
    dockPlacement,
    describeSharedFile,
    exportFilename,
    needsIncompleteWarning
  };
});

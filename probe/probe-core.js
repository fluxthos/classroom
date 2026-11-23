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
  const SCHEMA_VERSION = '0.2.0';
  const SCHEMA_RE = /^0\.2\./;
  const STORAGE_KEY = 'smart-board-probe:last';

  // Single source for every operator-facing string that is data (script, scenario names, trials, statuses).
  // Spanish first, English second (AC9).
  const BILINGUAL = {
    title: { es: 'Sonda SMART Board GX', en: 'SMART Board GX probe' },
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
      { id: 'G2', es: 'Enviar resultados', en: 'Send results', required: false, card: false },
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
        es: 'Abre esta página en el navegador del tablero, no en un portátil. Ejecuta A y escribe el modelo GX (Ajustes → Acerca de, SBID-GX…).',
        en: 'Open this page in the board’s browser, not on a laptop. Run A and type the GX model (Settings → About, SBID-GX…).' },
      { num: '1b', targets: ['G2'],
        es: 'Toca Enviar resultados y haz la prueba de envío (resumen vacío); anota qué canales ofrece la página. Si ninguno funciona, planea Exportar JSON y Copiar JSON (paso 7).',
        en: 'Tap Send results and run the test send (empty summary); note which channels the page offers. If none works, plan for Export JSON and Copy JSON (step 7).' },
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
      { num: 7, targets: ['G', 'G2'],
        es: 'Exporta el JSON y luego Enviar resultados (Compartir → tu correo o Drive; o Correo con resumen). Copia el registro. Deja la pestaña abierta hasta que el archivo esté en Descargas y el envío diga «entregado» (compartir, correo) o «enviado» (solo relay), o tengas el resumen en tu bandeja. Marca «Llegó» cuando lo veas.',
        en: 'Export the JSON, then Send results (Share → your email or Drive; or Email summary). Copy the log. Leave the tab open until the file is in Downloads and the send reads “handed” (share, email) or “sent” (relay only), or the summary is in your inbox. Tick “Arrived” once you have seen it.' }
    ],
    channels: {
      share: { es: 'Compartir archivo', en: 'Share file' },
      mailto: { es: 'Correo con resumen', en: 'Email summary' },
      relay: { es: 'Relay (opcional)', en: 'Relay (optional)' }
    },
    // Only the relay may say "sent": share and mailto only hand the result to another app (spec v0.4).
    outcome: {
      shared: { es: 'entregado a la app — comprueba que llegó', en: 'handed to the app — check it arrived' },
      cancelled: { es: 'cancelado', en: 'cancelled' },
      opened: { es: 'correo abierto — pulsa Enviar allí', en: 'mail app opened — press Send there' },
      sent: { es: 'enviado', en: 'sent' },
      failed: { es: 'falló', en: 'failed' },
      error: { es: 'error', en: 'error' }
    },
    relayFailure: {
      'wrong-code': { es: 'Rechazado: ¿código de visita incorrecto?', en: 'Rejected: wrong visit code?' },
      'too-large': { es: 'Demasiado grande para el relay', en: 'Too large for the relay' },
      'bad-format': { es: 'El relay rechazó el formato', en: 'The relay rejected the format' },
      'relay-5xx': { es: 'El relay falló (5xx) — prueba más tarde', en: 'Relay error (5xx) — try later' },
      timeout: { es: 'Sin respuesta en 15 s', en: 'No answer in 15 s' },
      network: { es: 'Sin conexión o esta red bloquea el servidor', en: 'No connection, or this network blocks the host' },
      cancelled: { es: 'cancelado', en: 'cancelled' }
    }
  };

  // AC2: Android Chrome in desktop-site mode reports an X11 Linux UA but keeps the arm platform string.
  // GX itself is confirmed only by the GX model the operator types (isGxModel), never by the classifier.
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
        classification: 'gx-android',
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
      reason: 'Standard browser environment without GX markers'
    };
  }

  function hasReason(text) {
    return typeof text === 'string' && text.trim().length > 0;
  }

  // GX model as typed on card A (Settings → About): SBID-GX…, or a GX model number.
  function isGxModel(text) {
    return typeof text === 'string' && /sbid-?gx|\bgx[\s-]?\d|\bgx\b/i.test(text);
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

  // complete = GX model entered AND A terminal AND P1–P5 terminal. Optional items are reported in `optional`.
  function computeEvidenceComplete(runData) {
    const missing = [];
    const reasons = [];
    const scenarios = runData.scenarios || {};
    const op = runData.operator || {};

    if (!isGxModel(op.gxModel)) {
      missing.push('operator:gxModel');
      reasons.push('No GX model (SBID-GX…) entered on card A');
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

  /* ------------------------------------------------------------------ G2: send results (spec v0.4 AC19–AC24, AC27, AC28) */

  const EMAIL_RE = /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
  const TRUNC_LINE = '…truncated; full JSON in Downloads';
  const MAILTO_BODY_MAX = 1500;
  const SUMMARY_MAX = 1500;
  const RELAY_TIMEOUT_MS = 15000;
  const SETTINGS_KEY = 'smart-board-probe:settings';
  const DELIVERY_OUTCOME_OK = {
    share: (o) => o === 'shared' || o === 'cancelled' || /^error: .+/.test(o),
    mailto: (o) => o === 'opened' || /^error: .+/.test(o),
    relay: (o) => o === 'sent' || /^failed: .+/.test(o)
  };
  const DELIVERY_CHANNELS = Object.keys(DELIVERY_OUTCOME_OK);

  const clip = (s, n) => {
    const t = String(s == null ? '' : s);
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  };
  const oneLine = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

  function parseHttpsUrl(value) {
    let u;
    try { u = new URL(String(value)); } catch (_) { throw new Error('relay URL must be a valid https URL'); }
    if (u.protocol !== 'https:') throw new Error('relay URL must be https');
    return u;
  }

  // run state of a visit: finished once A and P are terminal, partial once anything moved, else empty
  function computeRunState(list) {
    const items = Array.isArray(list) ? list : [];
    const terminal = (s) => s === 'pass' || s === 'fail' || s === 'na' || s === 'n/a';
    const by = {};
    for (const s of items) by[s.id] = s;
    if (['A', 'P'].every((id) => by[id] && terminal(by[id].status))) return 'finished';
    return items.some((s) => s.status && s.status !== 'idle') ? 'partial' : 'empty';
  }

  function exportFilename(date, ext) {
    const d = date || new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    return `probe-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.${ext}`;
  }

  function buildShareFile(json, date) {
    return { name: exportFilename(date, 'json') + '.txt', type: 'text/plain', content: json };
  }

  const ASK_SHORT = { overlayOpened: 'Overlay opened', passedThrough: 'pass-through', overlayDrew: 'Overlay drew' };

  function penTrialLine(id, t) {
    if (!t || !isPTrialTouched(t)) return `${id} -`;
    if (t.na) return `${id} n/a — ${clip(oneLine(t.notes), 40)}`;
    const bits = [id];
    const a = t.answers || {};
    for (const q of P_QUESTIONS[id]) {
      if (q === 'filePath') bits.push(`path: ${a.filePath ? clip(oneLine(a.filePath), 40) : '-'}`);
      else bits.push(`${ASK_SHORT[q]}=${a[q] || '-'}`);
    }
    const by = (t.stats && t.stats.byType) || {};
    const ev = (pt) => (by[pt] ? by[pt].events : 0);
    if (t.stats) {
      const wh = ['pen', 'touch'].filter((pt) => by[pt] && by[pt].width.median != null).map((pt) => `${pt} ${fmtNum(by[pt].width.median)}×${fmtNum(by[pt].height.median)}`);
      bits.push(`pen ${ev('pen')} touch ${ev('touch')}${wh.length ? ' w×h ' + wh.join(' ') : ''}`);
    }
    if (id === 'P6') bits.push(`fullscreen=${t.fullscreenGranted == null ? '-' : t.fullscreenGranted ? 'granted' : 'refused'} mode=${t.displayMode || '-'}`);
    if (id === 'P7' && t.file) bits.push(`${t.file.mime || '?'} ${t.file.width || '?'}×${t.file.height || '?'} alpha=${t.file.hasAlpha == null ? '?' : t.file.hasAlpha ? 'yes' : 'no'}`);
    if (t.truncated) bits.push('truncated');
    return bits.join(' · ') + (t.notes ? ' — ' + clip(oneLine(t.notes), 30) : '');
  }

  // Pure summary of a run (AC22). The same text feeds the share text, the mailto body and "Copy short". It reads the
  // export only; settings, recipient, relay URL and visit code can never appear in it. Never longer than 1500 chars.
  function buildSummary(x) {
    const p = x || {};
    const ev = p.evidence || {};
    const host = p.host || {};
    const op = p.operator || {};
    const list = Array.isArray(p.scenarios) ? p.scenarios : [];
    const by = {};
    for (const s of list) by[s.id] = s;
    const status = (id) => (by[id] && by[id].status) || 'idle';
    const note = (s) => (s && s.notes ? ' — ' + clip(oneLine(s.notes), 60) : '');
    const cls = host.classification || 'other';
    const conf = Number.isFinite(host.confidence) ? ` (${Math.round(host.confidence * 100)} %)` : '';
    const date = String(p.finishedAt || p.exportedAt || p.startedAt || '').slice(0, 10);
    const pen = (p.pen && p.pen.trials) || {};
    const of = p.overlayFollow || {};
    const tr = of.trials || {};
    const lines = [];
    lines.push(`Probe ${cls}${conf} ${date} complete=${ev.complete === true}`);
    lines.push(`run=${computeRunState(list)} · evidence.complete=${ev.complete === true}`);
    lines.push(`GX model: ${op.gxModel ? clip(oneLine(op.gxModel), 40) : '-'}${op.browsers ? ' · browser: ' + clip(oneLine(op.browsers), 30) : ''}`);
    lines.push(`A ${status('A')}${note(by.A)}`);
    lines.push(`P ${status('P')} · P1–P5 ${P_REQUIRED.filter((id) => isPTrialTerminal(id, pen[id])).length}/5${note(by.P)}`);
    for (const id of P_IDS) lines.push('  ' + penTrialLine(id, pen[id]));
    const hBits = H_IDS.map((id) => `${id} ${(tr[id] && tr[id].verdict) || '-'}${tr[id] && tr[id].notes ? ' (' + clip(oneLine(tr[id].notes), 40) + ')' : ''}`);
    const h5g = of.h5g || {};
    hBits.push(`H5g ${h5g.answer || '-'}${h5g.note ? ' (' + clip(oneLine(h5g.note), 40) + ')' : ''}`);
    hBits.push(`H6 ${(of.h6 && of.h6.status) || 'idle'}`);
    lines.push('H ' + hBits.join(' · '));
    lines.push(`G ${status('G')}${note(by.G)}`);
    const opt = ev.optional && Array.isArray(ev.optional.done) ? ev.optional.done : [];
    lines.push(`optional done: ${opt.length ? opt.join(',') : '-'}`);
    lines.push(`started ${p.startedAt || '-'} · finished ${p.finishedAt || '-'}`);
    return clip(lines.join('\n'), SUMMARY_MAX);
  }

  function buildMailto(opts) {
    const o = opts || {};
    const to = typeof o.to === 'string' ? o.to : '';
    if (!EMAIL_RE.test(to)) return { error: 'invalid-address' };
    const subject = `Probe ${o.classification} ${o.date} complete=${o.complete === true}`;
    let body = String(o.summary == null ? '' : o.summary);
    let truncated = false;
    if (body.length > MAILTO_BODY_MAX) {
      body = body.slice(0, MAILTO_BODY_MAX - TRUNC_LINE.length - 1) + '\n' + TRUNC_LINE;
      truncated = true;
    }
    return { url: `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`, truncated };
  }

  // 'shared' | 'cancelled' | 'error: <name>'. Cancel (AbortError) is not an error.
  async function runShare(nav, payload) {
    try {
      await nav.share({ files: [payload.file], text: payload.text, title: payload.title });
      return 'shared';
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled';
      return 'error: ' + ((e && e.name) || 'Error');
    }
  }

  // Channels shown on the Send panel: only those this device supports. Never a disabled button, never a state change.
  function offeredChannels(opts) {
    const o = opts || {};
    const nav = o.nav || {};
    const settings = o.settings || {};
    const out = [];
    let canShareFile = false;
    try { canShareFile = typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [o.file] }) === true; } catch (_) { canShareFile = false; }
    if (canShareFile) out.push('share');
    out.push('mailto');
    if (settings.relayUrl && settings.visitCode) out.push('relay');
    return out;
  }

  function channelsLine(list) {
    return `canales ofrecidos / channels offered: ${(list || []).join(', ') || '—'}`;
  }

  // Only the relay may say "sent": share and mailto only hand the result to another app.
  function outcomeWord(channel, outcome) {
    const out = String(outcome == null ? '' : outcome);
    if (BILINGUAL.outcome[out]) return BILINGUAL.outcome[out];
    const m = /^(error|failed): (.*)$/.exec(out);
    if (!m) return { es: out, en: out };
    const base = BILINGUAL.outcome[m[1]];
    const why = channel === 'relay' && BILINGUAL.relayFailure[m[2]];
    return why ? { es: `${base.es}: ${why.es}`, en: `${base.en}: ${why.en}` } : { es: `${base.es}: ${m[2]}`, en: `${base.en}: ${m[2]}` };
  }

  // AC28: P6 gates Export only. A send carries complete=false in its subject and summary instead.
  function needsIncompleteWarning(action, evidence) {
    return action === 'export' && !(evidence && evidence.complete === true);
  }

  function maskCode(code) {
    return code ? '••••••' : '';
  }

  // Device settings live in their own key: Reset of the run keeps them, Forget removes it.
  function createSettings(storage) {
    const blank = () => ({ recipient: '', relayUrl: '', visitCode: '' });
    const str = (v) => (typeof v === 'string' ? v : '');
    function load() {
      try {
        const raw = storage && storage.getItem(SETTINGS_KEY);
        if (!raw) return blank();
        const o = JSON.parse(raw);
        return { recipient: str(o.recipient), relayUrl: str(o.relayUrl), visitCode: str(o.visitCode) };
      } catch (_) {
        return blank();
      }
    }
    function save(partial) {
      if (!storage) throw new Error('storage unavailable');
      const next = load();
      for (const k of ['recipient', 'relayUrl', 'visitCode']) {
        if (partial && typeof partial[k] === 'string') next[k] = partial[k].trim();
      }
      if (next.recipient && !EMAIL_RE.test(next.recipient)) throw new Error('recipient is not a valid address');
      if (next.relayUrl) parseHttpsUrl(next.relayUrl);
      if (next.visitCode.length > 256 || /[\u0000-\u0020\u007f]/.test(next.visitCode)) throw new Error('visit code has spaces or is too long');
      storage.setItem(SETTINGS_KEY, JSON.stringify(next));
      return next;
    }
    function forget() {
      try { storage.removeItem(SETTINGS_KEY); } catch (_) { /* nothing to forget */ }
    }
    return { load, save, forget };
  }

  function compactPenTrial(id, t) {
    const by = (t.stats && t.stats.byType) || {};
    const byType = {};
    for (const pt of Object.keys(by)) {
      const s = by[pt];
      byType[pt] = { events: s.events, width: s.width, height: s.height, maxPressure: s.maxPressure, tilt: s.tilt, strokes: s.strokes, eventsPerStroke: s.eventsPerStroke };
    }
    const answers = {};
    for (const q of P_QUESTIONS[id]) if (t.answers && t.answers[q] != null) answers[q] = clip(t.answers[q], 200);
    const out = { answers, notes: clip(t.notes || '', 200), na: t.na === true, events: penEvents(t), byType, truncated: t.truncated === true, taps: Array.isArray(t.taps) ? t.taps.length : 0 };
    if (id === 'P6') { out.fullscreenGranted = t.fullscreenGranted; out.displayMode = t.displayMode; }
    if (id === 'P7') out.file = t.file || null;
    return out;
  }

  // The Worker whitelist (worker/relay-core.mjs) takes scenarios[] entries with an id and a status, so P rides there.
  function compactScenario(sc, pen) {
    const out = { id: sc.id, status: sc.status, notes: clip(sc.notes || '', 300) };
    if (sc.id === 'P') {
      out.trials = {};
      for (const id of P_IDS) out.trials[id] = compactPenTrial(id, (pen && pen[id]) || emptyPTrial(id));
    }
    return out;
  }

  // AC23: the relay gets status, notes, answers, stats, fingerprint and overlayFollow without timelines. Full JSON
  // stays Export/Share. The top-level keys are the Worker's whitelist; the v2 export keys map onto it.
  function compactRelayPayload(x) {
    const p = x || {};
    const host = p.host || {};
    const op = p.operator || {};
    const list = Array.isArray(p.scenarios) ? p.scenarios : [];
    const out = { v: 1, runId: String(p.runId || '') };
    if (typeof p.startedAt === 'string') out.startedAt = p.startedAt;
    if (typeof p.finishedAt === 'string') out.finishedAt = p.finishedAt;
    out.runState = computeRunState(list);
    out.complete = !!(p.evidence && p.evidence.complete === true);
    out.hostClassification = host.classification || 'other';
    out.fingerprint = {
      classification: host.classification, confidence: host.confidence, userAgent: clip(host.userAgent, 300), maxTouchPoints: host.maxTouchPoints,
      platform: host.platform, vendor: host.vendor, screenWidth: host.screenWidth, screenHeight: host.screenHeight, dpr: host.dpr,
      standalone: host.standalone, protocol: host.protocol, isSecureContext: host.isSecureContext,
      operator: { gxModel: clip(op.gxModel, 80), browsers: clip(op.browsers, 80) }
    };
    out.scenarios = list.map((sc) => compactScenario(sc, p.pen && p.pen.trials));
    const of = p.overlayFollow;
    if (of && typeof of === 'object') {
      const trials = {};
      for (const id of H_IDS) {
        const t = (of.trials && of.trials[id]) || {};
        trials[id] = { verdict: t.verdict == null ? null : t.verdict, overlayOn: t.overlayOn === true, notes: clip(t.notes || '', 300), recalled: t.recalled === true, truncated: t.truncated === true, counts: t.counts, taps: Array.isArray(t.taps) ? t.taps.length : 0, view: t.view };
      }
      const h5g = of.h5g || {};
      const h6 = of.h6 || {};
      out.overlayFollow = {
        trials,
        h5g: { answer: h5g.answer || null, note: clip(h5g.note, 200) },
        h6: { status: h6.status || 'idle', notes: clip(h6.notes, 200), files: Array.isArray(h6.files) ? h6.files.slice(-10) : [] }
      };
    }
    // The Worker whitelist caps delivery[] at 50 (worker/relay-core.mjs); keep the newest, or the 51st send would be a 400.
    out.delivery = (Array.isArray(p.delivery) ? p.delivery : []).slice(-50).map((d) => ({ channel: d.channel, at: d.at, outcome: d.outcome, runState: d.runState, confirmed: d.confirmed === true ? true : undefined }));
    out.summary = clip(buildSummary(p), 7900);
    return out;
  }

  // notes are sent as typed: count them for the "no student names" warning
  function notesStats(x) {
    const p = x || {};
    const texts = [];
    for (const s of Array.isArray(p.scenarios) ? p.scenarios : []) if (s.notes) texts.push(s.notes);
    const pen = (p.pen && p.pen.trials) || {};
    for (const id of P_IDS) {
      const t = pen[id];
      if (!t) continue;
      if (t.notes) texts.push(t.notes);
      if (t.answers && t.answers.filePath) texts.push(t.answers.filePath);
    }
    const of = p.overlayFollow || {};
    for (const id of H_IDS) if (of.trials && of.trials[id] && of.trials[id].notes) texts.push(of.trials[id].notes);
    if (of.h5g && of.h5g.note) texts.push(of.h5g.note);
    if (of.h6 && of.h6.notes) texts.push(of.h6.notes);
    return { count: texts.length, chars: texts.reduce((n, t) => n + String(t).length, 0) };
  }

  function buildRelayRequest(opts) {
    const o = opts || {};
    parseHttpsUrl(o.relayUrl);
    return {
      url: o.relayUrl,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Visit-Code': o.visitCode },
        body: JSON.stringify(o.payload),
        mode: 'cors', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer'
      },
      timeoutMs: RELAY_TIMEOUT_MS
    };
  }

  // P9 data: host and size, never the code. `preview` is the compact payload itself (read-only view).
  function describeRelayConfirm(opts) {
    const o = opts || {};
    return {
      host: parseHttpsUrl(o.relayUrl).host,
      bytes: new TextEncoder().encode(JSON.stringify(o.payload)).length,
      preview: JSON.stringify(o.payload, null, 2)
    };
  }

  // One POST, no retry. 'sent' | 'failed: <fixed reason>'; nothing from the response or the error text is echoed.
  async function sendRelay(opts) {
    const o = opts || {};
    const req = buildRelayRequest(o);
    const ctrl = new AbortController();
    const timeoutMs = Number.isFinite(o.timeoutMs) ? o.timeoutMs : req.timeoutMs;
    let timedOut = false;
    let cancelled = false;
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
    const onCancel = () => { cancelled = true; ctrl.abort(); };
    if (o.signal) {
      if (o.signal.aborted) onCancel();
      else o.signal.addEventListener('abort', onCancel);
    }
    try {
      const res = await o.fetchImpl(req.url, Object.assign({}, req.init, { signal: ctrl.signal }));
      if (res && res.ok) return 'sent';
      const s = res ? res.status : 0;
      if (s === 401) return 'failed: wrong-code';
      if (s === 413) return 'failed: too-large';
      if (s === 400 || s === 415) return 'failed: bad-format';
      if (s >= 500) return 'failed: relay-5xx';
      if (s === 403) return 'failed: origin-refused';
      return 'failed: http-' + s;
    } catch (e) {
      if (cancelled) return 'failed: cancelled';
      if (timedOut || (e && e.name === 'AbortError')) return 'failed: timeout';
      if (e instanceof TypeError || (e && e.name === 'TypeError')) return 'failed: network';
      return 'failed: error';
    } finally {
      clearTimeout(timer);
      if (o.signal) o.signal.removeEventListener('abort', onCancel);
    }
  }

  // OQ12: the private link's #fragment may survive in Chrome history, so it carries the Worker URL and an expiring token.
  // All-or-nothing: no partial import. `cleanedUrl` is the page URL without the fragment (for history.replaceState).
  function importFragment(hash, href) {
    const h = String(hash || '').replace(/^#/, '');
    if (!h) return null;
    const params = new URLSearchParams(h);
    const relayUrl = params.get('relay');
    const visitCode = params.get('code');
    if (!relayUrl || !visitCode) return null;
    try { parseHttpsUrl(relayUrl); } catch (_) { return null; }
    if (visitCode.length > 256 || /[\u0000-\u0020\u007f]/.test(visitCode)) return null;
    return { relayUrl, visitCode, cleanedUrl: String(href || '').replace(/#.*$/, '') };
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
    if (!Array.isArray(state.delivery)) state.delivery = [];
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
        // Operator entries on card A: the GX model (the only GX confirmation) and which browser app ran the visit (OQ3).
        operator: { gxModel: '', browsers: '' },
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
        log: [],
        delivery: []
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

    runState() {
      return computeRunState(Object.keys(this.state.scenarios).map((id) => ({ id, status: this.state.scenarios[id].status })));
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

    // G2: one entry per send attempt. A send never touches scenarios or evidence.complete.
    addDelivery(d) {
      const channel = d && d.channel;
      const outcome = d && d.outcome;
      if (!DELIVERY_CHANNELS.includes(channel)) throw new Error('unknown channel ' + channel);
      if (typeof outcome !== 'string' || !DELIVERY_OUTCOME_OK[channel](outcome)) throw new Error(`outcome ${outcome} is not valid for ${channel}`);
      const entry = { channel, at: new Date().toISOString(), outcome, runState: this.runState() };
      this.state.delivery.push(entry);
      this.persist();
      return entry;
    }

    // The «Llegó» tick is operator-attested; it is never inferred.
    confirmDelivery(i, on = true) {
      const entry = this.state.delivery[i];
      if (!entry) return;
      if (on) entry.confirmed = true;
      else delete entry.confirmed;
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

    // v2 export: host, operator, evidence, scenarios (A, G, P), pen, overlayFollow (H3, H3b, H5g, H6), delivery, log.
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
        delivery: s.delivery,
        log: s.log
      };
    }
  }

  return {
    BILINGUAL,
    SCHEMA_VERSION,
    STORAGE_KEY,
    classifyHost,
    isGxModel,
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
    // G2
    computeRunState,
    exportFilename,
    buildSummary,
    buildMailto,
    buildShareFile,
    runShare,
    offeredChannels,
    channelsLine,
    outcomeWord,
    needsIncompleteWarning,
    maskCode,
    createSettings,
    compactRelayPayload,
    notesStats,
    buildRelayRequest,
    describeRelayConfirm,
    sendRelay,
    importFragment
  };
});

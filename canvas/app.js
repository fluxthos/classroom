// canvas/app.js — interactive controller for the infinite-canvas lesson board.
// Domain logic lives in canvas-core.js; this file wires the DOM, pointers, PDF viewer and persistence.
(function () {
  'use strict';

  const {
    SceneGraph, PdfDocument, WebCard, OverlayChip, LessonSerializer, ProbeGate,
    routePointerAction, objectToWorld, worldToObject, pointInObject, strokeNearPoint,
    BILINGUAL, STROKE_WIDTH, SCALE_MIN, SCALE_MAX, gridLevels, fitStickyFont,
    isInteractAllowed, safeWebUrl, RailState, WebViewer, pdfFitScale, toFrameSpace, fromFrameSpace,
    ShellBridge, runSaveLesson, runOpenLink, annotationView, runOpenAnnotationSettings, shellVersionLine, registerServiceWorker
  } = window.CanvasCore;

  const STICKY_COLORS = ['yellow', 'green', 'teal', 'pink', 'lavender'];
  const ERASER_RADIUS_PX = 14;
  const IMAGE_MAX_PX = 1600;
  const IMAGE_CARD_PX = 480;

  // ---------- State ----------
  const sg = new SceneGraph();
  let pdfDocuments = [];
  let webCards = [];
  let activeTool = 'pen'; // 'select' | 'pen' | 'eraser' | 'text'
  const overlayChip = new OverlayChip('?');
  let penTouch = 'provisional';
  let wdkUnlocked = false;
  let dirty = false;

  // The Android shell injects window.PizarraShell; everywhere else (Chrome, desktop, the old TWA) this is null and the page behaves as the web page (AC6).
  const bridge = ShellBridge.detect(window);

  const elements = new Map();      // object id -> wrapper element
  const proxies = new Map();       // pdf id -> Promise<pdf.js document>
  const thumbs = new Map();        // pdf id -> data URL of the last viewed page
  const failedFiles = new Map();   // failed pdf object id -> File (for retry)

  const pointers = new Map();      // pointerId -> { x, y, type }
  let gesture = null;
  let liveStroke = null;           // { points, objectId } while inking
  let hiddenStrokes = new Set();   // strokes being erased (hidden until pointer up)

  // ---------- DOM ----------
  const $ = id => document.getElementById(id);
  const app = $('app');
  const board = $('board');
  const viewport = $('canvas-viewport');
  const sceneLayer = $('scene-layer');
  const inkCanvas = $('ink-canvas');
  const inkCtx = inkCanvas.getContext('2d');
  const toasts = $('toasts');
  const dialogHost = $('dialog-host');
  const zoomDisplay = $('zoom-display');
  const zoomInput = $('zoom-input');
  const css = getComputedStyle(document.documentElement);
  // Sticky text auto-fit: shrink the handwriting until the whole note fits (never below min).
  const STICKY_FONT_MIN = 8;
  const STICKY_FONT_MAX = parseFloat(css.getPropertyValue('--fs-hand')) || 22;
  const STICKY_LINE_RATIO = (parseFloat(css.getPropertyValue('--lh-hand')) || 28) / STICKY_FONT_MAX;
  const inkColor = () => css.getPropertyValue('--text-body').trim();

  // ---------- Rails, focus mode, in-stroke dim (AC17-AC19) ----------
  // One RailState for every screen; focus is a session preference and is never written into the lesson file.
  const rails = new RailState({ storage: (() => { try { return window.sessionStorage; } catch (e) { return null; } })() });

  // ---------- Pen options (colour + thickness), shared by board and PDF book ----------
  const PEN_COLORS = [
    ['--color-example-blue', 'Azul', 'Blue'], ['--color-ink', 'Negro', 'Black'], ['--color-red', 'Rojo', 'Red'],
    ['--color-grass-green', 'Verde', 'Green'], ['--color-orange', 'Naranja', 'Orange'], ['--color-purple', 'Morado', 'Purple']
  ];
  const PEN_WIDTHS = [[2, 'Fino', 'Thin'], [4, 'Medio', 'Medium'], [8, 'Grueso', 'Thick'], [14, 'Muy grueso', 'Extra thick']];
  let penColor = css.getPropertyValue(PEN_COLORS[0][0]).trim();   // default: blue
  let penWidth = STROKE_WIDTH;

  function buildPenOptions() {
    const hosts = [...document.querySelectorAll('[data-pen-options]')];
    const wraps = hosts.map(host => host.parentElement);
    const penBtn = wrap => wrap.querySelector('.ds-tool');
    const closePen = () => hosts.forEach(host => {
      host.hidden = true;
      penBtn(host.parentElement).setAttribute('aria-expanded', 'false');
    });
    const refresh = () => {
      hosts.forEach(host => {
        host.querySelectorAll('[data-pen-color]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.penColor === penColor)));
        host.querySelectorAll('[data-pen-width]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.penWidth) === penWidth)));
      });
      wraps.forEach(wrap => wrap.style.setProperty('--pen-current', penColor));
    };
    hosts.forEach(host => {
      host.replaceChildren(
        ...PEN_COLORS.map(([token, es, en]) => {
          const value = css.getPropertyValue(token).trim();
          const b = h('button', { type: 'button', class: 'cv-pen__swatch', 'aria-label': `${es} / ${en}`, title: `${es} / ${en}`, data: { penColor: value }, on: { click: () => { penColor = value; refresh(); closePen(); } } });
          b.style.setProperty('--swatch', value);
          return b;
        }),
        h('span', { class: 'cv-pen__break', role: 'separator' }),
        ...PEN_WIDTHS.map(([w, es, en]) => {
          const b = h('button', { type: 'button', class: 'cv-pen__width', 'aria-label': `${es} / ${en}`, title: `${es} / ${en}`, data: { penWidth: String(w) }, on: { click: () => { penWidth = w; refresh(); closePen(); } } },
            h('span', { class: 'cv-pen__dot', 'aria-hidden': 'true' }));
          b.style.setProperty('--dot', `${w + 2}px`);
          return b;
        })
      );
      // Tapping the pen while it is already the active tool toggles its panel; the panel is closed otherwise.
      const btn = penBtn(host.parentElement);
      btn.addEventListener('click', () => {
        const open = btn.getAttribute('aria-pressed') === 'true' && host.hidden;
        closePen();
        if (open) {
          // The popover opens sideways, beside the rail (fixed, so the scrolling rail never clips it).
          const r = btn.getBoundingClientRect();
          host.style.setProperty('--pen-x', `${r.right + 8}px`);
          host.hidden = false;
          host.style.setProperty('--pen-y', `${Math.max(8, Math.min(r.top, window.innerHeight - host.offsetHeight - 8))}px`);
          btn.setAttribute('aria-expanded', 'true');
        }
      });
    });
    document.addEventListener('pointerdown', e => { if (!e.target.closest('.cv-pen-wrap')) closePen(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closePen(); });
    // Switching to another tool closes the panel too (those clicks never reach the pen button).
    document.querySelectorAll('.ds-tool[data-tool], .ds-tool[data-pdf-tool], .ds-tool[data-web-tool]').forEach(b => {
      if (!b.closest('.cv-pen-wrap')) b.addEventListener('click', closePen);
    });
    refresh();
  }

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
      else if (k === 'data') Object.assign(el.dataset, v);
      else if (k in el) el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(kid));
    }
    return el;
  }
  const icon = name => h('span', { class: `ic ic-${name}`, 'aria-hidden': 'true' });
  const bi = (es, en) => h('span', { class: 'ds-bi' },
    h('span', { class: 'ds-bi__es', lang: 'es', text: es }),
    h('span', { class: 'ds-bi__en', lang: 'en', text: en }));
  const biLine = (es, en) => h('span', { class: 'cv-bi-stack' },
    h('span', { lang: 'es', text: es }), h('span', { lang: 'en', text: en }));

  // ---------- Toasts / dialogs ----------
  function toast(es, en, tone = 'neutral', iconName, ms) {
    const node = h('div', { role: 'status', class: `ds-toast${tone === 'neutral' ? '' : ' ds-toast--' + tone}` },
      iconName ? icon(iconName) : null, `${es} / ${en}`);
    toasts.append(node);
    setTimeout(() => node.remove(), ms || (tone === 'error' || tone === 'warning' ? 5000 : 2800));
  }

  let dialogReturnFocus = null;
  function closeDialog() {
    dialogHost.hidden = true;
    dialogHost.replaceChildren();
    if (dialogReturnFocus && document.contains(dialogReturnFocus)) dialogReturnFocus.focus();
    dialogReturnFocus = null;
  }

  // actions: [{ label, variant, onClick(close) -> keep open when it returns false, disabled, ref }]
  function showDialog({ title, body, actions, wide }) {
    dialogReturnFocus = document.activeElement;
    const foot = h('div', { class: 'ds-dialog__foot' });
    const buttons = (actions || []).map(a => {
      const b = h('button', {
        type: 'button',
        class: `ds-btn ds-btn--board${a.variant && a.variant !== 'primary' ? ' ds-btn--' + a.variant : ''}`,
        disabled: !!a.disabled,
        on: { click: () => { if (a.onClick && a.onClick() === false) return; closeDialog(); } }
      }, a.label);
      foot.append(b);
      return b;
    });
    const dlg = h('div', { class: 'ds-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'ds-dialog__head' },
        h('h2', { class: 'ds-dialog__title', text: title }),
        h('button', { type: 'button', class: 'ds-iconbtn ds-iconbtn--board', 'aria-label': 'Cerrar / Close', on: { click: closeDialog } }, icon('x'))),
      h('div', { class: 'ds-dialog__body' }, body),
      actions && actions.length ? foot : null);
    dialogHost.replaceChildren(dlg);
    dialogHost.hidden = false;
    const first = dlg.querySelector('input:not([hidden])') || buttons[buttons.length - 1] || dlg.querySelector('button');
    if (first) first.focus();
    return { buttons, dlg };
  }

  function confirmDialog({ title, body, confirmLabel, danger }) {
    return new Promise(resolve => {
      let answered = false;
      const done = v => { if (!answered) { answered = true; resolve(v); } };
      showDialog({
        title,
        body: h('p', { class: 't-body', text: body }),
        actions: [
          { label: 'Cancelar / Cancel', variant: 'ghost', onClick: () => done(false) },
          { label: confirmLabel, variant: danger ? 'danger' : 'primary', onClick: () => done(true) }
        ]
      });
      // closing with X / Escape counts as cancel
      const obs = new MutationObserver(() => { if (dialogHost.hidden) { done(false); obs.disconnect(); } });
      obs.observe(dialogHost, { attributes: true, attributeFilter: ['hidden'] });
    });
  }

  // ---------- View / camera ----------
  function viewSize() { return { w: viewport.clientWidth, h: viewport.clientHeight }; }

  function updateView() {
    const v = sg.viewport;
    board.style.setProperty('--pan-x', `${v.panX}px`);
    board.style.setProperty('--pan-y', `${v.panY}px`);
    board.style.setProperty('--zoom', String(v.scale));
    gridLevels(v.scale).forEach((l, i) => {
      board.style.setProperty(`--grid-p${i}`, `${l.pitch}px`);
      board.style.setProperty(`--grid-a${i}`, `${Math.round(l.alpha * 100)}%`);
    });
    zoomDisplay.textContent = `${Math.round(v.scale * 100)}%`;
    redrawInk();
  }

  function sizeInkCanvas() {
    const dpr = window.devicePixelRatio || 1;
    inkCanvas.width = Math.max(1, Math.round(viewport.clientWidth * dpr));
    inkCanvas.height = Math.max(1, Math.round(viewport.clientHeight * dpr));
    redrawInk();
  }

  function viewPoint(e) {
    const r = viewport.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  const worldPoint = e => { const p = viewPoint(e); return sg.screenToWorld(p.x, p.y); };

  function contentBounds() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const add = p => { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); };
    for (const obj of sg.objects.values()) {
      const s = sizeOf(obj.id);
      [[0, 0], [s.width, 0], [0, s.height], [s.width, s.height]].forEach(([x, y]) => add(objectToWorld(obj, x, y)));
    }
    for (const stroke of sg.strokes) (strokeWorldPoints(stroke) || []).forEach(add);
    return minX === Infinity ? null : { minX, minY, maxX, maxY };
  }

  function fitView() {
    const b = contentBounds();
    const { w, h: vh } = viewSize();
    if (b) sg.fitTo(b, w, vh, 96); else sg.fit();
    updateView();
  }

  function zoomBy(dir) {
    const { w, h: vh } = viewSize();
    if (dir > 0) sg.zoomIn(w / 2, vh / 2); else sg.zoomOut(w / 2, vh / 2);
    updateView();
  }

  // ---------- Ink rendering (board) ----------
  function strokeWorldPoints(stroke) {
    if (!stroke.objectId) return stroke.points;
    const obj = sg.objects.get(stroke.objectId);
    if (!obj) return null;
    return stroke.points.map(p => objectToWorld(obj, p.x, p.y));
  }

  function strokeWidthWorld(stroke) {
    if (!stroke.objectId) return stroke.width;
    const obj = sg.objects.get(stroke.objectId);
    return stroke.width * (obj ? obj.scale || 1 : 1);
  }

  function drawPolyline(ctx, pts, color, width) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (pts.length === 1) {
      ctx.arc(pts[0].x, pts[0].y, width / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }

  function redrawInk() {
    const dpr = window.devicePixelRatio || 1;
    inkCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    inkCtx.clearRect(0, 0, inkCanvas.width, inkCanvas.height);
    const s = sg.viewport.scale;
    const color = inkColor();
    const toScreen = pts => pts.map(p => sg.worldToScreen(p.x, p.y));
    for (const stroke of sg.strokes) {
      if (hiddenStrokes.has(stroke.id)) continue;
      const world = strokeWorldPoints(stroke);
      if (!world || !world.length) continue;
      drawPolyline(inkCtx, toScreen(world), stroke.color || color, strokeWidthWorld(stroke) * s);
    }
    if (liveStroke && liveStroke.points.length) {
      const obj = liveStroke.objectId ? sg.objects.get(liveStroke.objectId) : null;
      const world = obj ? liveStroke.points.map(p => objectToWorld(obj, p.x, p.y)) : liveStroke.points;
      drawPolyline(inkCtx, toScreen(world), liveStroke.color, liveStroke.width * s);
    }
  }

  let redrawQueued = false;
  function queueRedrawInk() {
    if (redrawQueued) return;
    redrawQueued = true;
    requestAnimationFrame(() => { redrawQueued = false; redrawInk(); });
  }

  // ---------- Status / chrome ----------
  function setDirty(v) {
    dirty = v;
    $('chip-unsaved').hidden = !dirty;
  }

  function afterChange(markDirty = true) {
    if (markDirty) setDirty(true);
    $('btn-undo').disabled = sg.undoStack.length === 0;
    $('btn-redo').disabled = sg.redoStack.length === 0;
  }

  const OVERLAY_ICON = { '?': 'info', ON: 'triangle-alert', OFF: 'circle-check' };
  function updateStatus() {
    for (const chip of document.querySelectorAll('[data-overlay-chip]')) {
      chip.classList.toggle('ds-chip--on', overlayChip.state === 'ON');
      chip.classList.toggle('ds-chip--off', overlayChip.state === 'OFF');
      chip.querySelector('.ic').className = `ic ic-${OVERLAY_ICON[overlayChip.state]}`;
      chip.querySelector('.cv-chip__label').textContent = overlayChip.getLabel();
    }
    const t = BILINGUAL.tools[activeTool];
    $('chip-active-tool').textContent = `herramienta: ${t.es} / tool: ${t.en}`;

    const pt = $('chip-pen-touch');
    const label = BILINGUAL.penTouch[penTouch];
    pt.textContent = label.es === label.en ? label.es : `${label.es} / ${label.en}`;
    pt.className = `ds-badge cv-badge${penTouch === 'provisional' ? ' ds-badge--warning' : ' ds-badge--success'}`;

    $('chip-wdk-status').hidden = !wdkUnlocked;
  }

  function setTool(tool) {
    activeTool = tool;
    app.dataset.tool = tool;
    document.querySelectorAll('[data-tool]').forEach(b => {
      if (b.classList.contains('ds-tool')) b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
    });
    if (tool !== 'select') selectObject(null);
    updateStatus();
  }

  // ---------- Objects ----------
  function sizeOf(id) {
    const el = elements.get(id);
    return el ? { width: el.offsetWidth, height: el.offsetHeight } : { width: 0, height: 0 };
  }

  function hitObject(world) {
    const list = Array.from(sg.objects.values());
    for (let i = list.length - 1; i >= 0; i--) {
      if (pointInObject(list[i], sizeOf(list[i].id), world.x, world.y)) return list[i];
    }
    return null;
  }

  const webModel = obj => webCards.find(w => w.id === obj.webCardId);
  const pdfModel = obj => pdfDocuments.find(d => d.id === obj.pdfId);

  function hostOf(url) { try { return new URL(url).host; } catch (e) { return url; } }

  function parseUrl(text, httpsOnly) {
    let raw = (text || '').trim();
    if (!raw) return null;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) raw = 'https://' + raw;
    try {
      const u = new URL(raw);
      const ok = httpsOnly ? u.protocol === 'https:' : (u.protocol === 'https:' || u.protocol === 'http:');
      return ok && u.hostname.includes('.') ? u.href : null;
    } catch (e) { return null; }
  }

  function refuseUrl() {
    const l = BILINGUAL.webViewer.blockedUrl;
    toast(l.es, l.en, 'error', 'triangle-alert');
  }

  function openLink(url) {
    if (!safeWebUrl(url)) { refuseUrl(); return; }
    runOpenLink({ bridge, url, openWindow: (u, target) => window.open(u, target) }).then(r => toast(r.es, r.en, r.tone, r.icon));
  }

  function objectCard({ accent, icon: iconName, tab, title, meta, image, badge, failed, actions }) {
    return h('div', { class: `ds-object acc-${accent}${failed ? ' ds-object--failed' : ''}` },
      h('div', { class: 'ds-object__thumb' },
        image ? h('img', { src: image, alt: '' }) : icon(failed ? 'triangle-alert' : iconName),
        tab ? h('div', { class: 'ds-object__tab' }, h('span', { class: 'ds-tab-wrap' }, h('span', { class: 'ds-tab', text: tab }))) : null,
        badge ? h('span', { class: 'ds-badge ds-badge--accent', text: badge }) : null),
      h('div', { class: 'ds-object__body' },
        h('span', { class: 'ds-object__title', text: title }),
        meta ? h('span', { class: 'ds-object__meta', text: meta }) : null,
        actions && actions.length ? h('div', { class: 'ds-object__action' }, actions) : null));
  }

  const cardButton = (label, iconName, onClick, variant = 'accent') => h('button', {
    type: 'button', class: `ds-btn ds-btn--${variant} ds-btn--board`, on: { click: e => { e.stopPropagation(); onClick(); } }
  }, iconName ? icon(iconName) : null, label);

  function setStickyFont(ta, size) {
    ta.style.fontSize = `${size}px`;
    ta.style.lineHeight = `${size * STICKY_LINE_RATIO}px`;
  }

  // Grow the note's text back to the hand size when it fits; otherwise step the size down
  // until the wrapped text fits the fixed 150 px textarea. The top of the note stays visible.
  function fitStickyText(ta) {
    if (!ta) return;
    fitStickyFont(size => {
      setStickyFont(ta, size);
      return ta.scrollHeight <= ta.clientHeight + 1;
    }, STICKY_FONT_MIN, STICKY_FONT_MAX);
  }

  function buildObject(obj) {
    const el = h('div', { class: `cv-obj cv-obj--${obj.type}`, data: { id: obj.id }, role: 'group' });
    if (obj.type === 'sticky') {
      const ta = h('textarea', {
        class: 'cv-sticky__text', placeholder: 'Escribe… / Type…', value: obj.text || '', 'aria-label': 'Nota / Note',
        on: { input: () => { obj.text = ta.value; fitStickyText(ta); setDirty(true); }, blur: () => stopEditing(obj.id) }
      });
      el.append(h('div', { class: `ds-sticky${obj.color && obj.color !== 'yellow' ? ' ds-sticky--' + obj.color : ''}` }, ta));
      el.setAttribute('aria-label', 'Nota / Note');
    } else if (obj.type === 'text') {
      const measure = h('div', { class: 'cv-text__measure', 'aria-hidden': 'true' });
      const ta = h('textarea', {
        class: 'cv-text__input', rows: 1, wrap: 'off', placeholder: 'Escribe… / Type…', value: obj.text || '', 'aria-label': 'Texto / Text',
        on: { input: () => { obj.text = ta.value; measure.textContent = ta.value + '\u200b'; setDirty(true); }, blur: () => stopEditing(obj.id) }
      });
      measure.textContent = ta.value + '\u200b';
      el.append(h('div', { class: 'cv-text' }, measure, ta));
      el.setAttribute('aria-label', 'Texto / Text');
    } else if (obj.type === 'pdf') {
      el.setAttribute('aria-label', obj.title);
      if (obj.failed) {
        el.append(objectCard({
          accent: 'green', failed: true, title: obj.title, meta: obj.error,
          actions: [
            cardButton('Reintentar / Retry', 'redo-2', () => retryPdf(obj.id), 'accent'),
            cardButton('Quitar / Remove', 'trash-2', () => deleteObject(obj.id, true), 'secondary')
          ]
        }));
      } else {
        const doc = pdfModel(obj);
        const page = doc ? doc.currentPage : 1;
        el.append(objectCard({
          accent: 'green', icon: 'file-text', tab: 'Libro', title: obj.title, image: thumbs.get(obj.pdfId),
          meta: `${obj.pageCount} pp · p.${page}`, badge: doc && doc.hasInk() ? 'tinta / ink' : null,
          actions: [cardButton('Abrir libro / Open book', 'book-open', () => openViewer(obj.pdfId))]
        }));
      }
    } else if (obj.type === 'link') {
      el.setAttribute('aria-label', obj.title);
      const valid = !!parseUrl(obj.url);
      el.append(objectCard({
        accent: 'blue', icon: 'link', title: obj.title, meta: obj.url,
        actions: [(() => { const b = cardButton('Abrir en pestaña / Open in new tab', 'external-link', () => openLink(obj.url)); b.disabled = !valid; return b; })()]
      }));
    } else if (obj.type === 'image') {
      el.setAttribute('aria-label', obj.title);
      el.style.setProperty('--img-w', `${Math.min(obj.w || IMAGE_CARD_PX, IMAGE_CARD_PX)}px`);
      el.append(h('figure', { class: 'cv-photo' }, h('img', { src: obj.src, alt: obj.title }), h('figcaption', { text: obj.title })));
    } else if (obj.type === 'webcard') {
      buildWebCard(el, obj);
    }
    el.addEventListener('dblclick', () => { if (obj.type === 'sticky' || obj.type === 'text') startEditing(obj.id); });
    return el;
  }

  function buildWebCard(el, obj) {
    const card = webModel(obj) || (() => { const c = new WebCard(safeWebUrl(obj.url) ? obj.url : '', obj.title); c.id = obj.webCardId; webCards.push(c); return c; })();
    el.classList.add('cv-web');
    el.setAttribute('aria-label', 'tarjeta web / web page');
    const frame = h('div', { class: 'cv-web__frame' },
      h('span', { class: 'cv-bi-stack' },
        h('strong', { text: hostOf(card.url) }),
        h('span', { text: 'Fija: tinta nuestra, página quieta. / Frozen: our ink, page still.' })),
      h('canvas', { class: 'cv-web__ink', 'aria-hidden': 'true' }));
    const modes = h('fieldset', { class: 'cv-web__modes', role: 'radiogroup', 'aria-label': 'Modo de la tarjeta web / Web card mode' },
      h('legend', { text: 'Modo / Mode' }));
    const radio = (value, es, en) => {
      const input = h('input', { type: 'radio', name: `mode-${card.id}`, value, checked: card.mode === value,
        on: { change: () => { try { card.setMode(value); setDirty(true); } catch (e) { /* fenced host: stays Frozen */ } applyWebMode(el, card); } } });
      // Interact is fenced off for hosts that must stay Frozen (AC16): the control is disabled, not hidden.
      if (value === 'interact' && !isInteractAllowed(card.url)) input.disabled = true;
      return h('label', { class: 'ds-radio acc-teal' }, input, h('span', { class: 'ds-radio__dot' }), bi(es, en));
    };
    modes.append(
      radio('frozen', 'Frozen: tinta nuestra, página quieta', 'Frozen: our ink, page still'),
      radio('interact', 'Interact: tinta en pausa, no es el libro', 'Interact: ink paused, not the book'));
    const frameBox = h('div', { class: 'ds-frame' },
      h('span', { class: 'ds-frame__title' }, bi('Tarjeta web', 'Web page'), h('span', { class: 'ds-badge', text: 'v1.1' })),
      h('div', { class: 'cv-web__body' },
        h('div', { class: 'cv-web__head' }, icon('link'), h('span', { class: 'cv-web__url', text: card.url }),
          // The only way into full-screen: an explicit tap here (AC18). Never on drop, never automatic.
          h('button', { type: 'button', class: 'ds-btn ds-btn--secondary ds-btn--board', data: { act: 'web-fullscreen' },
            title: 'Pantalla completa / Full screen', 'aria-label': 'Pantalla completa / Full screen',
            on: { click: e => { e.stopPropagation(); openWebViewer(card); } } }, icon('maximize'), bi('Pantalla completa', 'Full screen')),
          h('button', { type: 'button', class: 'ds-iconbtn ds-iconbtn--board', 'aria-label': 'Abrir en pestaña / Open in new tab',
            on: { click: e => { e.stopPropagation(); openLink(card.url); } } }, icon('external-link'))),
        frame, modes,
        h('p', { class: 'cv-web__helper' }, h('span', { lang: 'es', text: 'Para el libro usa un PDF.' }), h('span', { lang: 'en', class: 'ds-bi__en', text: 'For the book, use a PDF.' }))));
    el.append(frameBox);
    applyWebMode(el, card);
    requestAnimationFrame(() => drawCardInk(el, card));
  }

  // Full-screen ink lives in frame space (0..1) on the card, so the board card shows the same strokes.
  function drawCardInk(el, card) {
    const frame = el.querySelector('.cv-web__frame');
    const canvas = el.querySelector('.cv-web__ink');
    if (!frame || !canvas) return;
    const w = frame.clientWidth, hgt = frame.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(hgt * dpr));
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const color = inkColor();
    for (const st of card.strokes) {
      if (!st.points || !st.points.length) continue;
      drawPolyline(ctx, st.points.map(p => fromFrameSpace(p, { w, h: hgt })), st.color || color, Math.max(1, st.width * w));
    }
  }

  function applyWebMode(el, card) {
    const frame = el.querySelector('.cv-web__frame');
    frame.classList.toggle('is-frozen', card.mode === 'frozen');
    el.querySelectorAll('input[type=radio]').forEach(r => { r.checked = r.value === card.mode; });
    // The document is loaded only once the teacher chooses Interact; Frozen keeps the last painted frame.
    if (card.mode === 'interact' && safeWebUrl(card.url) && !frame.querySelector('iframe')) {
      frame.append(h('iframe', { src: card.url, title: 'Tarjeta web / Web page', referrerPolicy: 'no-referrer',
        sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups' }));
    }
    el.classList.toggle('is-interact', card.mode === 'interact');
  }

  function syncObject(obj) {
    const el = elements.get(obj.id);
    if (!el) return;
    el.style.setProperty('--ox', `${obj.x}px`);
    el.style.setProperty('--oy', `${obj.y}px`);
    el.style.setProperty('--rot', `${obj.rotation || 0}deg`);
    el.style.setProperty('--sc', String(obj.scale || 1));
    el.classList.toggle('is-selected', sg.selectedObjectId === obj.id);
  }

  function mountObject(obj) {
    const el = buildObject(obj);
    elements.set(obj.id, el);
    sceneLayer.append(el);
    syncObject(obj);
    fitStickyText(el.querySelector('.cv-sticky__text'));
    return el;
  }

  function refreshObject(id) {
    const obj = sg.objects.get(id);
    const old = elements.get(id);
    if (!obj || !old) return;
    const el = buildObject(obj);
    old.replaceWith(el);
    elements.set(id, el);
    syncObject(obj);
    fitStickyText(el.querySelector('.cv-sticky__text'));
    if (sg.selectedObjectId === id) syncHandles();
  }

  // Reconcile the DOM with the scene graph (after undo/redo/load).
  function reconcileObjects() {
    for (const [id, el] of elements) {
      if (!sg.objects.has(id)) { el.remove(); elements.delete(id); }
    }
    for (const obj of sg.objects.values()) {
      if (!elements.has(obj.id)) mountObject(obj); else syncObject(obj);
    }
    if (sg.selectedObjectId && !sg.objects.has(sg.selectedObjectId)) sg.selectedObjectId = null;
    syncHandles();
  }

  function rebuildAllObjects() {
    elements.forEach(el => el.remove());
    elements.clear();
    sg.objects.forEach(obj => mountObject(obj));
    syncHandles();
  }

  function selectObject(id) {
    if (sg.selectedObjectId && sg.selectedObjectId !== id) stopEditing(sg.selectedObjectId);
    sg.selectedObjectId = id;
    for (const obj of sg.objects.values()) syncObject(obj);
    syncHandles();
  }

  function startEditing(id) {
    const el = elements.get(id);
    const ta = el && el.querySelector('textarea');
    if (!ta) return;
    el.classList.add('is-editing');
    ta.focus();
  }
  function stopEditing(id) {
    const el = elements.get(id);
    if (!el) return;
    el.classList.remove('is-editing');
    const ta = el.querySelector('.cv-sticky__text');
    if (ta && ta.scrollHeight > ta.clientHeight) ta.scrollTop = 0;
  }

  function syncHandles() {
    document.querySelectorAll('.cv-handle').forEach(n => n.remove());
    const obj = sg.selectedObjectId && sg.objects.get(sg.selectedObjectId);
    const el = obj && elements.get(obj.id);
    if (!el) return;
    const handle = (cls, iconName, label, onDown, onClick) => {
      const b = h('button', { type: 'button', class: `cv-handle ${cls}`, 'aria-label': label, title: label,
        on: { pointerdown: e => { e.stopPropagation(); if (onDown) onDown(e); }, click: e => { e.stopPropagation(); if (onClick) onClick(); } } }, icon(iconName));
      // The sticky's selection frame lives on the tilted paper, so its handles must be children of the paper to sit on the frame's corners.
      (el.querySelector('.ds-sticky') || el).append(b);
    };
    handle('cv-handle--scale', 'maximize', 'Cambiar tamaño / Resize', e => beginHandleGesture(e, 'scale', obj));
    handle('cv-handle--rotate', 'rotate-cw', 'Girar / Rotate', e => beginHandleGesture(e, 'rotate', obj));
    handle('cv-handle--delete', 'trash-2', 'Quitar objeto / Delete object', null, () => deleteObject(obj.id));
  }

  async function deleteObject(id, skipConfirm) {
    const obj = sg.objects.get(id);
    if (!obj) return;
    if (!skipConfirm) {
      const ok = await confirmDialog({
        title: '¿Quitar este objeto? / Delete this object?',
        body: 'La tinta que lleva también se quita; puedes deshacer. / Its ink goes too; you can undo.',
        confirmLabel: 'Quitar / Delete', danger: true
      });
      if (!ok) return;
    }
    sg.removeObject(id);
    failedFiles.delete(id);
    reconcileObjects();
    redrawInk();
    afterChange();
  }

  // ---------- Adding materials ----------
  // New materials land at the view centre, cascading so they never sit exactly on top of each other.
  let cascade = 0;
  function viewCenterWorld() {
    const { w, h: vh } = viewSize();
    const step = (cascade++ % 6) * 32;
    return sg.screenToWorld(w / 2 + step, vh / 2 + step);
  }

  function addObject(spec, at, anchor) {
    const c = at || viewCenterWorld();
    const obj = sg.addObject({ ...spec, x: c.x - (anchor ? anchor.x : 150), y: c.y - (anchor ? anchor.y : 100) });
    mountObject(obj);
    afterChange();
    return obj;
  }

  function focusNew(obj, edit) {
    setTool('select');
    selectObject(obj.id);
    if (edit) startEditing(obj.id);
  }

  function addSticky() {
    const count = Array.from(sg.objects.values()).filter(o => o.type === 'sticky').length;
    const obj = addObject({ type: 'sticky', text: '', color: STICKY_COLORS[count % STICKY_COLORS.length] }, null, { x: 110, y: 100 });
    focusNew(obj, true);
  }

  function addText(at) {
    const obj = addObject({ type: 'text', text: '' }, at, { x: 0, y: 0 });
    focusNew(obj, true);
  }

  function describePdfError(err) {
    const name = err && err.name;
    if (name === 'PasswordException') return 'PDF con contraseña / Password-protected PDF';
    if (name === 'InvalidPDFException' || name === 'FormatError') return 'PDF dañado o no válido / Corrupt or invalid PDF';
    return 'No se pudo abrir el PDF / Could not open the PDF';
  }

  async function addPdfFile(file, at) {
    if (!window.pdfjsLib) { toast('Falta el lector de PDF', 'PDF reader missing', 'error', 'triangle-alert'); return; }
    const spot = at || viewCenterWorld();
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const proxy = await window.pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
      const doc = new PdfDocument(file.name, proxy.numPages);
      doc.bytes = bytes;
      pdfDocuments.push(doc);
      proxies.set(doc.id, Promise.resolve(proxy));
      const obj = addObject({ type: 'pdf', pdfId: doc.id, title: file.name, pageCount: doc.pageCount, sizeBytes: file.size }, spot, { x: 160, y: 140 });
      focusNew(obj, false);
      const size = file.size >= 1048576 ? `${(file.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(file.size / 1024))} KB`;
      toast(`PDF añadido: ${doc.pageCount} pp, ${size}`, `PDF added: ${doc.pageCount} pp, ${size}`, 'success', 'circle-check');
      renderThumb(doc);
    } catch (err) {
      console.error('PDF load failed', err);
      const obj = addObject({ type: 'pdf', failed: true, title: file.name, error: describePdfError(err), pageCount: 0 }, spot, { x: 160, y: 140 });
      failedFiles.set(obj.id, file);
      toast(describePdfError(err), 'PDF not added', 'error', 'triangle-alert');
    }
  }

  async function retryPdf(objId) {
    const obj = sg.objects.get(objId);
    const file = failedFiles.get(objId);
    if (!obj) return;
    if (!file) { $('pdf-file-input').click(); return; }
    const at = { x: obj.x + 160, y: obj.y + 140 };
    sg.removeObject(objId);
    failedFiles.delete(objId);
    reconcileObjects();
    await addPdfFile(file, at);
  }

  function loadImageFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const w0 = img.naturalWidth, h0 = img.naturalHeight;
        if (!w0 || !h0) { URL.revokeObjectURL(url); reject(new Error('empty image')); return; }
        const k = Math.min(1, IMAGE_MAX_PX / Math.max(w0, h0));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(w0 * k);
        canvas.height = Math.round(h0 * k);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve({ src: canvas.toDataURL(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.9), w: canvas.width, h: canvas.height });
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image decode')); };
      img.src = url;
    });
  }

  async function addImageFile(file, at) {
    try {
      const { src, w, h: ih } = await loadImageFile(file);
      const shown = Math.min(w, IMAGE_CARD_PX);
      const obj = addObject({ type: 'image', title: file.name || 'Imagen pegada / Pasted image', src, w, h: ih }, at, { x: shown / 2, y: (shown * ih / w) / 2 });
      focusNew(obj, false);
    } catch (err) {
      toast('No se pudo leer la imagen', 'Could not read the image', 'error', 'triangle-alert');
    }
  }

  async function handleFiles(files, at) {
    let i = 0;
    for (const file of files) {
      const spot = at ? { x: at.x + i * 40, y: at.y + i * 40 } : null;
      i++;
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) await addPdfFile(file, spot);
      else if (file.type.startsWith('image/')) await addImageFile(file, spot);
      else toast(`Tipo de archivo no admitido: ${file.name}`, 'Unsupported file type', 'error', 'triangle-alert');
    }
  }

  // Link / web card dialogs
  function urlDialog({ title, httpsOnly, withTitle, helper, submitLabel, initial, onSubmit }) {
    const titleInput = h('input', { class: 'ds-input', type: 'text', autocomplete: 'off' });
    const urlInput = h('input', { class: 'ds-input', type: 'url', inputMode: 'url', autocomplete: 'off', placeholder: 'https://', value: initial || '' });
    const errorLine = h('span', { class: 'ds-field__error', hidden: true }, icon('circle-alert'),
      httpsOnly ? 'Usa una dirección https. / Use an https address.' : 'Dirección no válida. / Invalid address.');
    const body = h('div', { class: 'cv-stack' },
      withTitle ? h('label', { class: 'ds-field' }, h('span', { class: 'ds-field__label', text: 'Título / Title' }), titleInput) : null,
      h('label', { class: 'ds-field' }, h('span', { class: 'ds-field__label', text: 'Dirección / URL' }), urlInput, errorLine,
        helper ? h('span', { class: 'ds-field__hint', text: helper }) : null));
    const dlg = showDialog({
      title, body,
      actions: [
        { label: 'Cancelar / Cancel', variant: 'ghost' },
        { label: submitLabel, disabled: true, onClick: () => {
          const url = parseUrl(urlInput.value, httpsOnly);
          if (!url) return false;
          onSubmit(url, titleInput.value.trim());
        } }
      ]
    });
    const submit = dlg.buttons[1];
    const check = () => {
      const ok = !!parseUrl(urlInput.value, httpsOnly);
      submit.disabled = !ok;
      errorLine.hidden = ok || !urlInput.value.trim();
      urlInput.setAttribute('aria-invalid', String(!ok && !!urlInput.value.trim()));
    };
    urlInput.addEventListener('input', check);
    for (const input of [urlInput, titleInput]) {
      input.addEventListener('keydown', e => { if (e.key === 'Enter' && !submit.disabled) submit.click(); });
    }
    check();
    urlInput.focus();
  }

  function addLinkDialog(prefill) {
    urlDialog({
      title: 'Añadir enlace / Add link', httpsOnly: false, withTitle: true, submitLabel: 'Añadir / Add', initial: prefill,
      helper: 'Se abre en una pestaña nueva; no se incrusta. / Opens in a new tab; never embedded.',
      onSubmit: (url, title) => {
        const obj = addObject({ type: 'link', title: title || hostOf(url), url }, null, { x: 160, y: 120 });
        focusNew(obj, false);
      }
    });
  }

  function addWebCardDialog() {
    urlDialog({
      title: 'Tarjeta web (v1.1) / Web card (v1.1)', httpsOnly: true, withTitle: false, submitLabel: 'Añadir / Add',
      helper: 'Para el libro usa un PDF. / For the book, use a PDF.',
      onSubmit: url => {
        const card = new WebCard(url, hostOf(url));
        webCards.push(card);
        const obj = addObject({ type: 'webcard', webCardId: card.id, title: card.title, url }, null, { x: 260, y: 200 });
        focusNew(obj, false);
      }
    });
  }

  // ---------- Pointer handling (board) ----------
  function touchCount() { let n = 0; pointers.forEach(p => { if (p.type === 'touch') n++; }); return n; }

  function onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    closeMenu();
    if (e.target.closest('.cv-handle')) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });

    if (e.pointerType === 'touch' && touchCount() === 2) { startPinch(); return; }
    if (gesture) return;

    const interactive = e.target.closest('button, a, input, label, iframe');
    if (interactive && (activeTool === 'select' || activeTool === 'text')) return;

    let action = routePointerAction(e, activeTool);
    if (activeTool === 'select' && action === 'draw_ink') action = 'select_object'; // UX §4: pen does not ink in select mode
    if (activeTool === 'text') action = 'place_text';

    const sp = viewPoint(e);
    const world = sg.screenToWorld(sp.x, sp.y);
    const hit = hitObject(world);

    if (action === 'select_object') {
      if (hit) {
        const wasSelected = sg.selectedObjectId === hit.id;
        selectObject(hit.id);
        gesture = { kind: 'move', pointerId: e.pointerId, id: hit.id, before: { x: hit.x, y: hit.y }, dx: world.x - hit.x, dy: world.y - hit.y, moved: false, wasSelected };
      } else {
        selectObject(null);
        gesture = { kind: 'pan', pointerId: e.pointerId, last: { x: e.clientX, y: e.clientY } };
      }
    } else if (action === 'draw_ink') {
      if (hit && hit.type === 'webcard') { const card = webModel(hit); if (card && !card.isInkAllowed()) return; }
      if (hit && hit.type === 'pdf' && hit.failed) { /* ink on a failed card is still ours */ }
      const objectId = hit ? hit.id : null;
      const p = hit ? worldToObject(hit, world.x, world.y) : world;
      liveStroke = { points: [p], objectId, color: penColor, width: penWidth };
      gesture = { kind: 'ink', pointerId: e.pointerId };
      strokeBegan();
      queueRedrawInk();
    } else if (action === 'erase_ink') {
      gesture = { kind: 'erase', pointerId: e.pointerId, ids: new Set() };
      eraseAt(world);
    } else if (action === 'place_text') {
      gesture = { kind: 'text', pointerId: e.pointerId, start: { x: e.clientX, y: e.clientY }, world };
    } else {
      gesture = { kind: 'pan', pointerId: e.pointerId, last: { x: e.clientX, y: e.clientY } };
    }
  }

  function startPinch() {
    if (liveStroke) { liveStroke = null; strokeEnded(true); queueRedrawInk(); }
    const pts = [...pointers.values()].filter(p => p.type === 'touch');
    const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
    const r = viewport.getBoundingClientRect();
    const mid = { x: (pts[0].x + pts[1].x) / 2 - r.left, y: (pts[0].y + pts[1].y) / 2 - r.top };
    gesture = { kind: 'pinch', d0: d, scale0: sg.viewport.scale, anchor: sg.screenToWorld(mid.x, mid.y) };
  }

  function eraseAt(world) {
    const r = ERASER_RADIUS_PX / sg.viewport.scale;
    let changed = false;
    for (const stroke of sg.strokes) {
      if (gesture.ids.has(stroke.id)) continue;
      const pts = strokeWorldPoints(stroke);
      if (pts && strokeNearPoint(pts, world, r + strokeWidthWorld(stroke) / 2)) {
        gesture.ids.add(stroke.id);
        changed = true;
      }
    }
    if (changed) { hiddenStrokes = new Set(gesture.ids); queueRedrawInk(); }
  }

  function onPointerMove(e) {
    const rec = pointers.get(e.pointerId);
    if (rec) { rec.x = e.clientX; rec.y = e.clientY; }
    if (!gesture) return;

    if (gesture.kind === 'pinch') {
      const pts = [...pointers.values()].filter(p => p.type === 'touch');
      if (pts.length < 2) return;
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      const r = viewport.getBoundingClientRect();
      const mid = { x: (pts[0].x + pts[1].x) / 2 - r.left, y: (pts[0].y + pts[1].y) / 2 - r.top };
      const scale = Math.min(SCALE_MAX, Math.max(SCALE_MIN, gesture.scale0 * d / gesture.d0));
      sg.viewport.scale = scale;
      sg.viewport.panX = mid.x - gesture.anchor.x * scale;
      sg.viewport.panY = mid.y - gesture.anchor.y * scale;
      updateView();
      return;
    }
    if (e.pointerId !== gesture.pointerId) return;

    if (gesture.kind === 'ink') {
      const world = worldPoint(e);
      const obj = liveStroke.objectId ? sg.objects.get(liveStroke.objectId) : null;
      liveStroke.points.push(obj ? worldToObject(obj, world.x, world.y) : world);
      queueRedrawInk();
    } else if (gesture.kind === 'erase') {
      eraseAt(worldPoint(e));
    } else if (gesture.kind === 'pan') {
      sg.pan(e.clientX - gesture.last.x, e.clientY - gesture.last.y);
      gesture.last = { x: e.clientX, y: e.clientY };
      updateView();
    } else if (gesture.kind === 'move') {
      const obj = sg.objects.get(gesture.id);
      const world = worldPoint(e);
      obj.x = world.x - gesture.dx;
      obj.y = world.y - gesture.dy;
      if (Math.hypot(obj.x - gesture.before.x, obj.y - gesture.before.y) * sg.viewport.scale > 3) gesture.moved = true;
      syncObject(obj);
      queueRedrawInk();
    } else if (gesture.kind === 'scale') {
      const obj = sg.objects.get(gesture.id);
      const world = worldPoint(e);
      const d = Math.hypot(world.x - obj.x, world.y - obj.y);
      obj.scale = Math.min(5, Math.max(0.2, Number((gesture.before.scale * d / gesture.d0).toFixed(3))));
      syncObject(obj);
      queueRedrawInk();
    } else if (gesture.kind === 'rotate') {
      const obj = sg.objects.get(gesture.id);
      const world = worldPoint(e);
      const a = Math.atan2(world.y - obj.y, world.x - obj.x) * 180 / Math.PI;
      let rot = gesture.before.rotation + (a - gesture.a0);
      rot = ((rot + 540) % 360) - 180;
      obj.rotation = Number(rot.toFixed(1));
      syncObject(obj);
      queueRedrawInk();
    }
  }

  function onPointerUp(e) {
    pointers.delete(e.pointerId);
    if (!gesture) return;
    if (gesture.kind === 'pinch') {
      if (touchCount() < 2) gesture = null;
      return;
    }
    if (e.pointerId !== gesture.pointerId) return;
    const g = gesture;
    gesture = null;

    if (g.kind === 'ink') {
      const stroke = liveStroke;
      liveStroke = null;
      strokeEnded(e.type === 'pointercancel');
      if (e.type !== 'pointercancel') {
        const obj = stroke.objectId ? sg.objects.get(stroke.objectId) : null;
        if (stroke.points.length > 1) {
          sg.addStroke({ points: stroke.points, objectId: stroke.objectId || undefined, color: stroke.color, width: stroke.width / (obj ? obj.scale || 1 : 1) });
        } else {
          // a tap leaves a dot
          sg.addStroke({ points: [stroke.points[0], { x: stroke.points[0].x + 0.01, y: stroke.points[0].y }], objectId: stroke.objectId || undefined, color: stroke.color, width: stroke.width / (obj ? obj.scale || 1 : 1) });
        }
        afterChange();
      }
      redrawInk();
    } else if (g.kind === 'erase') {
      hiddenStrokes = new Set();
      if (g.ids.size) { sg.removeStrokes([...g.ids]); afterChange(); }
      redrawInk();
    } else if (g.kind === 'move' || g.kind === 'scale' || g.kind === 'rotate') {
      if (sg.commitObjectChange(g.id, g.before)) afterChange();
      if (g.kind === 'move' && !g.moved && g.wasSelected) {
        const obj = sg.objects.get(g.id);
        if (obj && (obj.type === 'sticky' || obj.type === 'text')) startEditing(g.id);
      }
    } else if (g.kind === 'text') {
      if (Math.hypot(e.clientX - g.start.x, e.clientY - g.start.y) < 8) addText(g.world);
    }
  }

  function beginHandleGesture(e, kind, obj) {
    if (gesture) return;
    const world = worldPoint(e);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    if (kind === 'scale') {
      gesture = { kind, pointerId: e.pointerId, id: obj.id, before: { scale: obj.scale || 1 }, d0: Math.max(1, Math.hypot(world.x - obj.x, world.y - obj.y)) };
    } else {
      gesture = { kind, pointerId: e.pointerId, id: obj.id, before: { rotation: obj.rotation || 0 }, a0: Math.atan2(world.y - obj.y, world.x - obj.x) * 180 / Math.PI };
    }
  }

  function onWheel(e) {
    e.preventDefault();
    if (e.ctrlKey) {
      const p = viewPoint(e);
      sg.zoom(sg.viewport.scale * (e.deltaY < 0 ? 1.1 : 0.9), p.x, p.y);
    } else {
      sg.pan(-e.deltaX, -e.deltaY);
    }
    updateView();
  }

  // ---------- Drag & drop of materials (C2) ----------
  let dragDepth = 0;
  const hasFiles = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).some(t => t === 'Files' || t === 'text/uri-list');
  function setupDrop() {
    viewport.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; $('drop-veil').hidden = false; });
    viewport.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
    viewport.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('drop-veil').hidden = true; });
    viewport.addEventListener('drop', e => {
      e.preventDefault();
      dragDepth = 0;
      $('drop-veil').hidden = true;
      const at = worldPoint(e);
      const files = Array.from(e.dataTransfer.files || []);
      if (files.length) { handleFiles(files, { x: at.x, y: at.y }); return; }
      const uri = (e.dataTransfer.getData('text/uri-list') || '').split('\n').find(l => l && !l.startsWith('#'));
      if (uri) addLinkDialog(uri.trim());
    });
  }

  // Paste into the board only; text fields and the full-screen viewers keep native paste.
  function onPaste(e) {
    if (e.defaultPrevented || !dialogHost.hidden || !pdfEl.hidden || !webEl.hidden ||
        (e.target instanceof Element && (e.target.closest('input, textarea, select') || e.target.isContentEditable))) return;
    const data = e.clipboardData;
    if (!data) return;
    const images = Array.from(data.items || [])
      .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
      .map(item => item.getAsFile()).filter(Boolean);
    if (images.length) {
      e.preventDefault();
      handleFiles(images);
      return;
    }
    const text = data.getData('text/plain');
    if (!text.trim()) return;
    e.preventDefault();
    const candidate = text.trim();
    const url = /\s/.test(candidate) ? null : parseUrl(candidate);
    const obj = url
      ? addObject({ type: 'link', title: hostOf(url), url }, null, { x: 160, y: 120 })
      : addObject({ type: 'text', text }, null, { x: 0, y: 0 });
    focusNew(obj, false);
  }

  // ---------- Overflow menu ----------
  // Three ⋮ menus (board, PDF, Tarjeta web), each opened by its rail button; at most one is open.
  const MENUS = [['btn-more', 'overflow-menu'], ['btn-pdf-menu', 'pdf-menu'], ['btn-web-menu', 'web-menu']];
  const anyMenuOpen = () => MENUS.some(([, menu]) => !$(menu).hidden);
  function closeMenu() {
    for (const [btn, menu] of MENUS) {
      if ($(menu).hidden) continue;
      $(menu).hidden = true;
      $(btn).setAttribute('aria-expanded', 'false');
    }
  }
  function toggleMenu(btnId = 'btn-more', menuId = 'overflow-menu') {
    const menu = $(menuId);
    const open = menu.hidden;
    closeMenu();
    menu.hidden = !open;
    $(btnId).setAttribute('aria-expanded', String(open));
    if (open) menu.querySelector('button').focus();
  }

  async function clearBoard() {
    const ok = await confirmDialog({
      title: '¿Borrar el tablero? / Clear board?',
      body: 'Se perderán los objetos y la tinta. / Objects and ink will be lost.',
      confirmLabel: 'Borrar / Clear', danger: true
    });
    if (!ok) return;
    sg.clearBoard();
    pdfDocuments = []; webCards = [];
    proxies.clear(); thumbs.clear(); failedFiles.clear();
    rebuildAllObjects();
    updateView();
    afterChange();
    toast('Tablero borrado', 'Board cleared', 'success', 'circle-check');
  }

  async function clearInk() {
    if (!sg.strokes.length) { toast('No hay tinta en el tablero', 'No ink on the board', 'info', 'info'); return; }
    const ok = await confirmDialog({
      title: '¿Borrar la tinta? / Clear ink?',
      body: 'Los objetos se quedan; puedes deshacer. / Objects stay; you can undo.',
      confirmLabel: 'Borrar tinta / Clear ink', danger: true
    });
    if (!ok) return;
    sg.clearInk();
    redrawInk();
    afterChange();
  }

  // ---------- Persistence (C5) ----------
  function snapshot() {
    const usedPdf = new Set(), usedWeb = new Set();
    sg.objects.forEach(o => { if (o.pdfId) usedPdf.add(o.pdfId); if (o.webCardId) usedWeb.add(o.webCardId); });
    return LessonSerializer.serialize(sg, pdfDocuments.filter(d => usedPdf.has(d.id)), webCards.filter(w => usedWeb.has(w.id)));
  }

  function openLessonDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('infinite-canvas', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('lessons');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbPut(value) {
    const db = await openLessonDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('lessons', 'readwrite');
      tx.objectStore('lessons').put(value, 'last');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    });
  }
  async function idbGet() {
    const db = await openLessonDb();
    return new Promise((resolve, reject) => {
      const req = db.transaction('lessons').objectStore('lessons').get('last');
      req.onsuccess = () => { db.close(); resolve(req.result || null); };
      req.onerror = () => { db.close(); reject(req.error); };
    });
  }

  // Web path of a save: the browser downloads the lesson as a file (the shell writes it through the bridge instead).
  function downloadLesson(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  let saving = false; // the menu item is not re-entrant while a save is in flight
  async function saveLesson() {
    if (saving) return;
    saving = true;
    try {
      const feedback = await runSaveLesson({
        bridge,
        data: snapshot(),
        now: new Date(),
        store: async data => { try { await idbPut(data); } catch (err) { console.warn('IndexedDB save failed', err); throw err; } },
        download: downloadLesson
      });
      if (feedback.clearDirty) setDirty(false);
      toast(feedback.es, feedback.en, feedback.tone, feedback.icon, feedback.ms);
    } finally {
      saving = false;
    }
  }

  async function applyLesson(data) {
    app.classList.add('is-loading');
    try {
      const { pdfDocs, webCards: loadedWeb } = LessonSerializer.deserialize(data, sg);
      pdfDocuments = pdfDocs;
      webCards = loadedWeb;
      proxies.clear(); thumbs.clear(); failedFiles.clear();
      rebuildAllObjects();
      updateView();
      afterChange(false);
      setDirty(false);
      pdfDocs.forEach(renderThumb);
      toast('Lección abierta', 'Lesson opened', 'success', 'circle-check');
    } finally {
      app.classList.remove('is-loading');
    }
  }

  function loadFromText(text) {
    try {
      applyLesson(JSON.parse(text));
    } catch (err) {
      toast('No se pudo abrir la lección; se conserva la actual', 'Could not open the lesson; keeping the current one', 'error', 'triangle-alert');
    }
  }

  async function openLessonDialog() {
    let hasSaved = false;
    try { hasSaved = !!(await idbGet()); } catch (e) { hasSaved = false; }
    const hasContent = sg.objects.size > 0 || sg.strokes.length > 0;
    const dlg = showDialog({
      title: 'Abrir lección / Open lesson',
      body: h('div', { class: 'cv-stack' },
        h('p', { class: 't-body' }, hasContent
          ? biLine('Esto reemplaza el tablero actual.', 'This replaces the current board.')
          : biLine('Elige de dónde abrir la lección.', 'Choose where to open the lesson from.')),
        hasSaved ? null : h('p', { class: 'cv-note' }, 'No hay lección guardada en este equipo. / No lesson saved on this device.')),
      actions: [
        { label: 'Cancelar / Cancel', variant: 'ghost' },
        { label: 'Desde archivo / From file', variant: 'secondary', onClick: () => { $('lesson-file-input').click(); } },
        { label: 'Última guardada / Last saved', disabled: !hasSaved, onClick: async () => {
          try { await applyLesson(await idbGet()); } catch (err) { toast('No se pudo abrir la lección guardada', 'Could not open the saved lesson', 'error', 'triangle-alert'); }
        } }
      ]
    });
    return dlg;
  }

  // ---------- Settings / probe import (C8) ----------
  function showBanner(show) {
    $('c1-banner').hidden = !show;
    try { localStorage.setItem('overlayBannerSeen', show ? 'false' : 'true'); } catch (e) { /* storage blocked */ }
  }

  // SMARTInk (ink overlay) per-app switch. The steps are always written out; in the Android shell a button also opens the board's
  // Annotation settings, and the outcome of the tap is written into a status region before the app leaves (annotationView in core).
  function annotationSection() {
    const A = BILINGUAL.annotation;
    const shell = bridge !== null;
    const view = annotationView({ shell, outcome: null, busy: false });
    const section = h('div', { class: 'cv-stack', id: 'annotation-settings' },
      h('strong', { text: `${A.heading.es} / ${A.heading.en}` }),
      h('p', { class: 'cv-note' }, biLine(A.note.es, A.note.en)));
    if (view.button) {
      const button = h('button', { type: 'button', class: 'ds-btn ds-btn--secondary ds-btn--board', 'aria-label': view.button.ariaLabel, 'aria-busy': 'false' },
        icon(view.button.icon), `${view.button.es} / ${view.button.en}`);
      const result = h('div', { class: 'cv-result', role: view.liveRegion.role, 'aria-live': view.liveRegion.ariaLive, hidden: true });
      let outcome = null;
      const paint = busy => {
        const v = annotationView({ shell, outcome, busy });
        button.setAttribute('aria-busy', String(v.button.ariaBusy));
        result.hidden = !v.result;
        result.replaceChildren(...(v.result ? [
          h('span', { class: `ds-badge ds-badge--${v.result.tone}`, text: v.result.badge }),
          h('span', { class: 'cv-bi-stack' }, h('span', { lang: 'es', text: v.result.es }), h('span', { lang: 'en', text: v.result.en }))] : []));
      };
      button.addEventListener('click', async () => {
        if (button.getAttribute('aria-busy') === 'true') return;
        paint(true);
        outcome = await runOpenAnnotationSettings(bridge);
        paint(false);
      });
      section.append(button, result);
    }
    section.append(h('ol', { class: 'cv-steps' }, view.steps.map(s => h('li', null, biLine(s.es, s.en)))));
    return section;
  }

  let probeReport = null;
  function openSettings() {
    const result = h('div', { class: 'cv-result', role: 'status', 'aria-live': 'polite', hidden: true });
    const showSwitch = h('input', { type: 'checkbox', role: 'switch', checked: !$('c1-banner').hidden,
      on: { change: e => showBanner(e.target.checked) } });
    const penBadge = h('span', { class: 'ds-badge', id: 'settings-pen-touch' });
    const refreshPen = () => {
      const l = BILINGUAL.penTouch[penTouch];
      penBadge.textContent = l.es === l.en ? l.es : `${l.es} / ${l.en}`;
      penBadge.className = `ds-badge ${penTouch === 'provisional' ? 'ds-badge--warning' : 'ds-badge--success'}`;
    };
    refreshPen();
    probeReport = null;
    const body = h('div', { class: 'cv-stack' },
      h('div', { class: 'cv-row' }, h('strong', { text: 'Idioma / Language' }), h('span', { text: 'ES + EN siempre / always' })),
      h('div', { class: 'cv-row' }, h('strong', { text: 'Puntero / Pointer' }), penBadge),
      h('p', { class: 'cv-note' }, 'Lápiz = tinta, dedo = mover; provisional hasta importar un JSON completo del tablero. / Pen = ink, finger = pan; provisional until a complete board JSON is imported.'),
      h('div', { class: 'cv-stack' },
        h('button', { type: 'button', class: 'ds-btn ds-btn--secondary ds-btn--board', on: { click: () => $('probe-file-input').click() } },
          icon('upload'), 'Importar JSON del probe / Import probe JSON'),
        result),
      annotationSection(),
      h('label', { class: 'ds-switch' }, showSwitch, h('span', { class: 'ds-switch__track' }), bi('Mostrar aviso Overlay', 'Show Overlay notice')));
    showDialog({
      title: 'Ajustes / Settings',
      body,
      actions: [{ label: 'Cerrar / Close', variant: 'secondary' }]
    });
    // Shell only: one version line, added when the shell answers. The dialog never waits for it; no answer, no line.
    if (bridge) {
      bridge.info().then(info => {
        const line = shellVersionLine(info);
        if (line && body.isConnected) body.append(h('p', { class: 'cv-note', id: 'settings-shell-version', text: line }));
      });
    }
    probeReport = (message, tone, missing) => {
      result.hidden = false;
      result.replaceChildren(
        h('span', { class: `ds-badge ds-badge--${tone}`, text: tone === 'success' ? 'ok' : tone === 'error' ? 'no' : 'aviso / notice' }),
        h('span', { class: 'cv-bi-stack' }, h('span', { lang: 'es', text: message.es }), h('span', { lang: 'en', text: message.en })),
        missing && missing.length ? h('span', { class: 'cv-tags' }, missing.map(m => h('span', { class: 'ds-tag', text: m }))) : null);
      refreshPen();
    };
  }

  function importProbe(text) {
    const report = probeReport || (() => {});
    let payload;
    try { payload = JSON.parse(text); } catch (e) { report(BILINGUAL.probe.invalid, 'error'); return; }
    const info = ProbeGate.inspect(payload);
    if (!info.valid || typeof payload !== 'object') { report(BILINGUAL.probe.invalid, 'error'); return; }

    penTouch = 'provisional';
    wdkUnlocked = false;
    if (!info.isBoard) report(BILINGUAL.probe.notBoard, 'error');
    else if (!info.complete) report(BILINGUAL.probe.incomplete, 'warning', info.missing);
    else {
      penTouch = info.penTouch;
      wdkUnlocked = info.wdk;
      report(info.wdk ? BILINGUAL.probe.unlocked : BILINGUAL.probe.completeNoSb, 'success');
    }
    updateStatus();
  }

  // ---------- C3 PDF book viewer ----------
  const V = { doc: null, proxy: null, zoom: 1, tool: 'pen', view: 1, active: 1, token: 0, renderTask: null, lastGood: 1, gesture: null, live: null, hidden: new Set(), busyBack: false };
  try { if (localStorage.getItem('pdfView') === '2') V.view = 2; } catch (e) { /* storage unavailable */ }
  const pdfEl = $('pdf-viewer-overlay');
  const pdfStage = $('pdf-stage');
  const pdfSpread = $('pdf-page-container');
  const pdfMsg = $('pdf-msg');
  // One slot per visible page; slot.n is the page number shown (0 = empty), slot.scale its CSS scale.
  const slots = Array.from(pdfSpread.querySelectorAll('.cv-pdf__page')).map(el => {
    const ink = el.querySelector('.cv-pdf__ink');
    return { el, canvas: el.querySelector('.cv-pdf__canvas'), ink, ctx: ink.getContext('2d'), n: 0, scale: 1 };
  });
  const visibleSlots = () => slots.filter(s => s.n > 0);
  const slotOf = target => slots.find(s => s.ink === target && s.n > 0);

  function getProxy(doc) {
    if (!proxies.has(doc.id)) {
      if (!doc.bytes || !window.pdfjsLib) return Promise.reject(new Error('no pdf bytes'));
      proxies.set(doc.id, window.pdfjsLib.getDocument({ data: doc.bytes.slice(), isEvalSupported: false }).promise);
    }
    return proxies.get(doc.id);
  }

  async function openViewer(pdfId) {
    const doc = pdfDocuments.find(d => d.id === pdfId);
    if (!doc) return;
    let proxy;
    try { proxy = await getProxy(doc); } catch (err) {
      proxies.delete(doc.id);
      toast('No se pudo abrir el libro', 'Could not open the book', 'error', 'triangle-alert');
      return;
    }
    V.doc = doc; V.proxy = proxy; V.zoom = 1; V.lastGood = doc.currentPage; V.active = doc.currentPage; V.busyBack = false;
    rails.setFit(true);
    $('pdf-viewer-title').textContent = doc.title;
    $('pdf-total-pages').textContent = String(doc.pageCount);
    pdfEl.hidden = false;
    closePeeks();
    setViewerTool(V.tool);
    syncViewButtons();
    $('btn-pdf-close').focus();
    renderPdfPage();
  }

  function syncViewButtons() {
    [1, 2].forEach(n => {
      $(`btn-pdf-view-${n}`).setAttribute('aria-pressed', String(V.view === n));
      $(`btn-pdf-view-${n}`).setAttribute('aria-checked', String(V.view === n));
    });
  }

  function setPdfView(view) {
    if (view === V.view) return;
    V.view = view;
    try { localStorage.setItem('pdfView', String(view)); } catch (e) { /* storage unavailable */ }
    syncViewButtons();
    if (V.doc) { V.active = V.doc.currentPage; renderPdfPage(); }
  }

  function stepPdfPage(dir) {
    const doc = V.doc;
    if (!doc) return;
    const target = doc.currentPage + dir * V.view;
    if (!doc.goToPage(Math.min(doc.pageCount, Math.max(1, target)))) return;
    V.active = doc.currentPage;
    renderPdfPage();
  }

  function closeViewer() {
    if (!V.doc) return;
    const doc = V.doc;
    updateThumbFromViewer(doc);
    V.token++;
    if (V.renderTask) { try { V.renderTask.cancel(); } catch (e) { /* done */ } }
    V.doc = null; V.proxy = null; V.gesture = null; V.live = null;
    strokeEnded(true);
    closeMenu();
    pdfEl.hidden = true;
    for (const obj of sg.objects.values()) if (obj.pdfId === doc.id) refreshObject(obj.id);
    redrawInk();
  }

  function setViewerTool(tool) {
    V.tool = tool;
    pdfEl.dataset.tool = tool;
    pdfEl.querySelectorAll('[data-pdf-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.pdfTool === tool)));
  }

  function updateViewerStatus() {
    if (!V.doc) return;
    const n = V.active;
    const last = Math.min(V.doc.pageCount, V.doc.currentPage + V.view - 1);
    $('pdf-status-text').textContent = `tinta en la página ${n} · ink on page ${n} · zoom ${Math.round(V.zoom * 100)}%`;
    $('btn-pdf-undo').disabled = !V.doc.canUndoPage(n);
    $('btn-pdf-redo').disabled = !V.doc.canRedoPage(n);
    $('btn-pdf-prev').disabled = V.doc.currentPage <= 1;
    $('btn-pdf-next').disabled = last >= V.doc.pageCount;
  }

  function showPdfMessage(es, en) {
    pdfMsg.hidden = false;
    pdfMsg.replaceChildren(h('span', { class: 'cv-bi-stack' }, h('span', { lang: 'es', text: es }), h('span', { lang: 'en', text: en })));
  }

  async function renderPdfPage() {
    const doc = V.doc;
    if (!doc) return;
    const first = doc.currentPage;
    const wanted = [first];
    if (V.view === 2 && first + 1 <= doc.pageCount) wanted.push(first + 1);
    if (!wanted.includes(V.active)) V.active = first;
    const label = wanted.join('–');
    const token = ++V.token;
    $('pdf-page-input').value = String(first);
    updateViewerStatus();
    showPdfMessage(`cargando p.${label}`, `loading p.${label}`);
    try {
      const pages = await Promise.all(wanted.map(n => V.proxy.getPage(n)));
      if (token !== V.token) return;
      const bases = pages.map(p => p.getViewport({ scale: 1 }));
      const sumW = bases.reduce((a, b) => a + b.width, 0);
      const maxH = Math.max(...bases.map(b => b.height));
      // Fit uses the whole stage height minus 16 px margins: rails sit beside the page and cost no height (AC17).
      const fit = pdfFitScale({ viewW: pdfStage.clientWidth, viewH: pdfStage.clientHeight, pageW: sumW / bases.length, pageH: maxH, spread: bases.length, focus: rails.focus });
      const scale = Math.max(0.1, fit) * V.zoom;
      const dpr = window.devicePixelRatio || 1;
      if (V.renderTask) { try { V.renderTask.cancel(); } catch (e) { /* done */ } }
      const tasks = [];
      slots.forEach((s, i) => {
        s.el.hidden = i >= pages.length;
        s.n = i < pages.length ? wanted[i] : 0;
        if (i >= pages.length) return;
        const vp = pages[i].getViewport({ scale: scale * dpr });
        s.scale = scale;
        s.el.style.setProperty('--pw', `${bases[i].width * scale}px`);
        s.el.style.setProperty('--ph', `${bases[i].height * scale}px`);
        s.canvas.width = s.ink.width = Math.floor(vp.width);
        s.canvas.height = s.ink.height = Math.floor(vp.height);
        tasks.push(pages[i].render({ canvasContext: s.canvas.getContext('2d'), viewport: vp }));
      });
      V.renderTask = { cancel: () => tasks.forEach(t => t.cancel()) };
      await Promise.all(tasks.map(t => t.promise));
      if (token !== V.token) return;
      pdfMsg.hidden = true;
      V.lastGood = first;
      redrawPdfInk();
    } catch (err) {
      if (token !== V.token || (err && err.name === 'RenderingCancelledException')) return;
      console.error('PDF page failed', err);
      toast(`No se pudo abrir la página ${label}`, `Could not open page ${label}`, 'error', 'triangle-alert');
      if (V.lastGood !== first) { doc.currentPage = V.lastGood; V.active = V.lastGood; renderPdfPage(); }
      else showPdfMessage(`No se pudo abrir la página ${label}`, `Could not open page ${label}`);
    }
  }

  function goToPdfPage(n) {
    if (!V.doc || !V.doc.goToPage(n)) { $('pdf-page-input').value = String(V.doc ? V.doc.currentPage : 1); return; }
    V.active = V.doc.currentPage;
    renderPdfPage();
  }

  function redrawPdfInk() {
    if (!V.doc) return;
    const dpr = window.devicePixelRatio || 1;
    const color = inkColor();
    for (const s of visibleSlots()) {
      const k = s.scale * dpr;
      s.ctx.setTransform(k, 0, 0, k, 0, 0);
      s.ctx.clearRect(0, 0, s.ink.width / k, s.ink.height / k);
      for (const st of V.doc.getStrokes(s.n)) {
        if (V.hidden.has(st.id) || !st.points.length) continue;
        drawPolyline(s.ctx, st.points, st.color || color, st.width);
      }
      if (V.live && V.live.length && V.gesture && V.gesture.slot === s) drawPolyline(s.ctx, V.live, penColor, penWidth);
    }
  }

  const pagePoint = (e, slot) => {
    const r = slot.ink.getBoundingClientRect();
    return { x: (e.clientX - r.left) / slot.scale, y: (e.clientY - r.top) / slot.scale };
  };

  function onPdfPointerDown(e) {
    if (!V.doc || V.gesture) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    let action = routePointerAction(e, V.tool);
    if (V.tool === 'select' && action === 'draw_ink') action = 'pan_canvas';
    if (action === 'select_object') action = 'pan_canvas';
    const slot = slotOf(e.target);
    if (slot) { V.active = slot.n; updateViewerStatus(); }
    if (action === 'draw_ink' && slot) {
      V.live = [pagePoint(e, slot)];
      V.gesture = { kind: 'ink', pointerId: e.pointerId, slot };
      strokeBegan();
    } else if (action === 'erase_ink' && slot) {
      V.gesture = { kind: 'erase', pointerId: e.pointerId, ids: new Set(), slot };
      pdfErase(pagePoint(e, slot));
    } else {
      V.gesture = { kind: 'pan', pointerId: e.pointerId, last: { x: e.clientX, y: e.clientY } };
    }
  }

  function pdfErase(p) {
    const slot = V.gesture.slot;
    const r = ERASER_RADIUS_PX / slot.scale;
    let changed = false;
    for (const s of V.doc.getStrokes(slot.n)) {
      if (V.gesture.ids.has(s.id)) continue;
      if (strokeNearPoint(s.points, p, r + s.width / 2)) { V.gesture.ids.add(s.id); changed = true; }
    }
    if (changed) { V.hidden = new Set(V.gesture.ids); redrawPdfInk(); }
  }

  function onPdfPointerMove(e) {
    const g = V.gesture;
    if (!g || e.pointerId !== g.pointerId || !V.doc) return;
    if (g.kind === 'ink') { V.live.push(pagePoint(e, g.slot)); redrawPdfInk(); }
    else if (g.kind === 'erase') pdfErase(pagePoint(e, g.slot));
    else if (g.kind === 'pan') {
      pdfStage.scrollLeft -= e.clientX - g.last.x;
      pdfStage.scrollTop -= e.clientY - g.last.y;
      g.last = { x: e.clientX, y: e.clientY };
    }
  }

  function onPdfPointerUp(e) {
    const g = V.gesture;
    if (!g || e.pointerId !== g.pointerId) return;
    V.gesture = null;
    if (g.kind === 'ink') strokeEnded(e.type === 'pointercancel');
    if (!V.doc) return;
    const n = g.slot ? g.slot.n : V.active;
    if (g.kind === 'ink') {
      const pts = V.live;
      V.live = null;
      if (e.type !== 'pointercancel') {
        const points = pts.length > 1 ? pts : [pts[0], { x: pts[0].x + 0.01, y: pts[0].y }];
        V.doc.addPageStroke(n, { points, color: penColor, width: penWidth });
        setDirty(true);
      }
    } else if (g.kind === 'erase') {
      V.hidden = new Set();
      if (g.ids.size) { V.doc.removePageStrokes(n, [...g.ids]); setDirty(true); }
    }
    redrawPdfInk();
    updateViewerStatus();
  }

  function pdfHistory(dir) {
    if (!V.doc) return;
    const n = V.active;
    if (dir < 0 ? V.doc.undoPage(n) : V.doc.redoPage(n)) { setDirty(true); redrawPdfInk(); updateViewerStatus(); }
  }

  async function pdfClearPage() {
    if (!V.doc) return;
    const n = V.active;
    if (!V.doc.getStrokes(n).length) { toast('La página no tiene tinta', 'This page has no ink', 'info', 'info'); return; }
    const ok = await confirmDialog({
      title: `¿Borrar la tinta de la página ${n}? / Clear ink on page ${n}?`,
      body: 'Solo esta página; puedes deshacer. / This page only; you can undo.',
      confirmLabel: 'Borrar tinta / Clear ink', danger: true
    });
    if (!ok || !V.doc) return;
    V.doc.clearPage(n);
    setDirty(true);
    redrawPdfInk();
    updateViewerStatus();
  }

  function pdfZoom(delta) {
    V.zoom = delta === 0 ? 1 : Math.min(3, Math.max(0.5, Number((V.zoom + delta).toFixed(2))));
    rails.setFit(V.zoom === 1); // a manual zoom is kept when focus mode toggles
    renderPdfPage();
  }

  // Thumbnail of the board card: last viewed page plus its ink, drawn from the viewer canvases.
  function updateThumbFromViewer(doc) {
    const s = slots[0];
    if (s.canvas.width < 2 || pdfMsg.hidden === false || s.n !== doc.currentPage) return;
    const t = document.createElement('canvas');
    t.width = 320;
    t.height = Math.round(320 * s.canvas.height / s.canvas.width);
    const ctx = t.getContext('2d');
    ctx.drawImage(s.canvas, 0, 0, t.width, t.height);
    ctx.drawImage(s.ink, 0, 0, t.width, t.height);
    thumbs.set(doc.id, t.toDataURL('image/jpeg', 0.8));
  }

  async function renderThumb(doc) {
    try {
      const proxy = await getProxy(doc);
      const page = await proxy.getPage(doc.currentPage);
      const base = page.getViewport({ scale: 1 });
      const k = 320 / base.width;
      const vp = page.getViewport({ scale: k });
      const t = document.createElement('canvas');
      t.width = Math.floor(vp.width);
      t.height = Math.floor(vp.height);
      const ctx = t.getContext('2d');
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      ctx.setTransform(k, 0, 0, k, 0, 0);
      const color = inkColor();
      for (const s of doc.getStrokes(doc.currentPage)) if (s.points.length) drawPolyline(ctx, s.points, s.color || color, s.width);
      thumbs.set(doc.id, t.toDataURL('image/jpeg', 0.8));
      for (const obj of sg.objects.values()) if (obj.pdfId === doc.id) refreshObject(obj.id);
    } catch (err) {
      console.warn('Thumbnail failed', err);
    }
  }

  // ---------- Rail chrome: focus mode, edge tabs, in-stroke dim (shared by board, PDF book and Tarjeta web) ----------
  const peeks = new Map(); // screen element -> { left, right }: rail opened from its edge tab while in focus mode

  function applyChrome() {
    const focus = rails.focus;
    app.dataset.focus = String(focus);
    for (const el of [board, pdfEl, webEl]) {
      const peek = peeks.get(el) || {};
      for (const side of ['left', 'right']) {
        const rail = el.querySelector(`.cv-rail[data-rail="${side}"]`);
        const tab = el.querySelector(`[data-edge-tab="${side}"]`);
        const shown = !focus || !!peek[side];
        rail.hidden = !shown;
        rail.inert = !shown;
        tab.hidden = !focus;
        tab.setAttribute('aria-expanded', String(focus && shown));
      }
    }
    document.querySelectorAll('[data-act="focus-toggle"]').forEach(b => b.setAttribute('aria-pressed', String(focus)));
  }

  function closePeeks() {
    let changed = false;
    for (const [el, peek] of peeks) { if (peek.left || peek.right) changed = true; peeks.set(el, {}); }
    if (changed) applyChrome();
  }

  function togglePeek(el, side) {
    const peek = { ...(peeks.get(el) || {}) };
    peek[side] = !peek[side];
    peeks.set(el, peek);
    applyChrome();
    const rail = el.querySelector(`.cv-rail[data-rail="${side}"]`);
    if (peek[side]) { const first = rail.querySelector('button, input'); if (first) first.focus(); }
  }

  function toggleFocus() {
    const { refit } = rails.toggleFocus();
    for (const el of peeks.keys()) peeks.set(el, {});
    applyChrome();
    // Only a view still in fit state is re-fitted; a manual zoom keeps its scale. Ink never moves: it is stored in page / frame / world space.
    if (refit && V.doc) renderPdfPage();
  }

  function strokeBegan() {
    rails.beginStroke();
    closePeeks();
    app.dataset.inking = String(rails.chromeState().pointerEvents === 'none');
  }
  function strokeEnded(cancelled) {
    if (cancelled) rails.cancelStroke(); else rails.endStroke();
    app.dataset.inking = String(rails.chromeState().pointerEvents === 'none');
  }

  // ---------- C7 Tarjeta web full-screen (AC18) ----------
  // Opens only from the card's «Pantalla completa / Full screen» button. Frozen: our ink over an inert page.
  // Interact: the page is live and our ink is paused. Blink hosts are Frozen only (AC16). The board camera is untouched.
  const webEl = $('web-viewer-overlay');
  const webStage = $('web-stage');
  const webFrame = $('web-frame');
  const webInk = $('web-ink');
  const webCtx = webInk.getContext('2d');
  const W = { viewer: new WebViewer(sg), card: null, tool: 'pen', zoom: 1, gesture: null, live: null, hidden: new Set(), undo: [], redo: [], returnTo: null, objId: null };
  const webStrokeId = () => 'wstrk_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  const webSize = () => ({ w: webFrame.clientWidth || 1, h: webFrame.clientHeight || 1 });

  function openWebViewer(card) {
    if (!card || !safeWebUrl(card.url)) { refuseUrl(); return; }
    try { W.viewer.open(card, { explicit: true }); } catch (e) { return; }
    const obj = Array.from(sg.objects.values()).find(o => o.webCardId === card.id);
    Object.assign(W, { card, zoom: 1, gesture: null, live: null, hidden: new Set(), undo: [], redo: [], returnTo: document.activeElement, objId: obj ? obj.id : null });
    closeMenu();
    webEl.hidden = false;
    webEl.setAttribute('aria-label', W.viewer.ariaLabel);
    $('web-viewer-title').textContent = hostOf(card.url);
    webFrame.style.setProperty('--wv-zoom', '1');
    webFrame.querySelectorAll('iframe').forEach(f => f.remove());
    // Frozen still shows the page (inert); Interact makes it live. Hosts that refuse framing get the open-in-tab escape hatch in the ⋮ menu.
    webFrame.insertBefore(h('iframe', { src: card.url, title: 'Tarjeta web / Web page', referrerPolicy: 'no-referrer',
      sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups' }), webInk);
    closePeeks();
    setWebTool(W.tool);
    applyWebMode();
    sizeWebInk();
    updateWebHistory();
    $('btn-web-close').focus();
  }

  function closeWebViewer() {
    if (!W.card) return;
    const objId = W.objId;
    strokeEnded(true);
    closeMenu();
    W.viewer.close(); // restores the exact board camera
    W.card = null; W.gesture = null; W.live = null;
    webFrame.querySelectorAll('iframe').forEach(f => f.remove());
    webEl.hidden = true;
    updateView();
    if (objId && sg.objects.has(objId)) refreshObject(objId);
    const back = objId && elements.get(objId) && elements.get(objId).querySelector('[data-act="web-fullscreen"]');
    const target = back || (W.returnTo && document.contains(W.returnTo) ? W.returnTo : null);
    if (target) target.focus();
    W.returnTo = null;
  }

  function applyWebMode() {
    if (!W.card) return;
    const layers = W.viewer.layers();
    const controls = W.viewer.modeControls();
    webFrame.classList.toggle('is-frozen', layers.iframePointerEvents === 'none');
    webFrame.classList.toggle('is-interact', layers.iframePointerEvents === 'auto');
    webEl.querySelectorAll('[data-web-mode]').forEach(b => {
      const on = b.dataset.webMode === W.card.mode;
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-checked', String(on));
      b.disabled = !controls[b.dataset.webMode].enabled;
    });
    $('web-status-text').textContent = W.card.mode === 'frozen'
      ? 'Fija: tinta nuestra, página quieta. / Frozen: our ink, page still.'
      : 'Interactuar: tinta en pausa. / Interact: ink paused.';
  }

  function setWebMode(mode) {
    if (!W.card) return;
    try { W.viewer.setMode(mode); } catch (err) {
      toast('Esta página solo se muestra fija', 'This page can only be shown frozen', 'warning', 'triangle-alert');
      return;
    }
    if (W.live) { W.live = null; W.gesture = null; strokeEnded(true); }
    applyWebMode();
    redrawWebInk();
    setDirty(true);
  }

  function setWebTool(tool) {
    W.tool = tool;
    webEl.dataset.tool = tool;
    webEl.querySelectorAll('[data-web-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.webTool === tool)));
  }

  function sizeWebInk() {
    if (!W.card) return;
    const dpr = window.devicePixelRatio || 1;
    const { w, h: hgt } = webSize();
    webInk.width = Math.max(1, Math.round(w * dpr));
    webInk.height = Math.max(1, Math.round(hgt * dpr));
    redrawWebInk();
  }

  function redrawWebInk() {
    if (!W.card) return;
    const dpr = window.devicePixelRatio || 1;
    const { w, h: hgt } = webSize();
    webCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    webCtx.clearRect(0, 0, w, hgt);
    const color = inkColor();
    const px = pts => pts.map(p => fromFrameSpace(p, { w, h: hgt }));
    for (const st of W.card.strokes) {
      if (W.hidden.has(st.id) || !st.points.length) continue;
      drawPolyline(webCtx, px(st.points), st.color || color, Math.max(1, st.width * w));
    }
    if (W.live && W.live.length) drawPolyline(webCtx, px(W.live), penColor, penWidth);
  }

  function updateWebHistory() {
    $('btn-web-undo').disabled = !W.undo.length;
    $('btn-web-redo').disabled = !W.redo.length;
  }

  // Undo/redo of full-screen ink (session only, like the PDF book's).
  function webApply(action, undoing) {
    const list = W.card.strokes;
    if (action.type === 'add') {
      if (undoing) W.card.strokes = list.filter(st => st.id !== action.stroke.id);
      else list.push(action.stroke);
    } else if (undoing) {
      [...action.removed].sort((a, b) => a.index - b.index).forEach(({ stroke, index }) => list.splice(index, 0, stroke));
    } else {
      const ids = new Set(action.removed.map(r => r.stroke.id));
      W.card.strokes = list.filter(st => !ids.has(st.id));
    }
  }
  function webHistory(dir) {
    if (!W.card) return;
    const from = dir < 0 ? W.undo : W.redo;
    const to = dir < 0 ? W.redo : W.undo;
    const action = from.pop();
    if (!action) return;
    webApply(action, dir < 0);
    to.push(action);
    setDirty(true);
    redrawWebInk();
    updateWebHistory();
  }
  function webCommit(action) { W.undo.push(action); W.redo = []; setDirty(true); updateWebHistory(); }

  async function webClearInk() {
    if (!W.card) return;
    if (!W.card.strokes.length) { toast('No hay tinta en esta página', 'No ink on this page', 'info', 'info'); return; }
    const ok = await confirmDialog({
      title: '¿Borrar la tinta de la página web? / Clear ink on the web page?',
      body: 'Solo la tinta; puedes deshacer. / Ink only; you can undo.',
      confirmLabel: 'Borrar tinta / Clear ink', danger: true
    });
    if (!ok || !W.card) return;
    const removed = W.card.strokes.map((stroke, index) => ({ stroke, index }));
    W.card.strokes = [];
    webCommit({ type: 'remove', removed });
    redrawWebInk();
  }

  function webPoint(e) {
    const r = webInk.getBoundingClientRect();
    return toFrameSpace({ x: e.clientX - r.left, y: e.clientY - r.top }, { w: r.width || 1, h: r.height || 1 });
  }

  function onWebPointerDown(e) {
    if (!W.card || W.gesture || W.card.mode !== 'frozen') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    let action = routePointerAction(e, W.tool);
    if (W.tool === 'select' && action === 'draw_ink') action = 'pan_canvas';
    if (action === 'select_object') action = 'pan_canvas';
    if (action === 'draw_ink') {
      W.live = [webPoint(e)];
      W.gesture = { kind: 'ink', pointerId: e.pointerId };
      strokeBegan();
    } else if (action === 'erase_ink') {
      W.gesture = { kind: 'erase', pointerId: e.pointerId, ids: new Set() };
      webErase(webPoint(e));
    } else {
      W.gesture = { kind: 'pan', pointerId: e.pointerId, last: { x: e.clientX, y: e.clientY } };
    }
  }

  function webErase(p) {
    const { w, h: hgt } = webSize();
    const at = fromFrameSpace(p, { w, h: hgt });
    let changed = false;
    for (const st of W.card.strokes) {
      if (W.gesture.ids.has(st.id)) continue;
      const pts = st.points.map(q => fromFrameSpace(q, { w, h: hgt }));
      if (strokeNearPoint(pts, at, ERASER_RADIUS_PX + (st.width * w) / 2)) { W.gesture.ids.add(st.id); changed = true; }
    }
    if (changed) { W.hidden = new Set(W.gesture.ids); redrawWebInk(); }
  }

  function onWebPointerMove(e) {
    const g = W.gesture;
    if (!g || e.pointerId !== g.pointerId || !W.card) return;
    if (g.kind === 'ink') { W.live.push(webPoint(e)); redrawWebInk(); }
    else if (g.kind === 'erase') webErase(webPoint(e));
    else if (g.kind === 'pan') {
      webStage.scrollLeft -= e.clientX - g.last.x;
      webStage.scrollTop -= e.clientY - g.last.y;
      g.last = { x: e.clientX, y: e.clientY };
    }
  }

  function onWebPointerUp(e) {
    const g = W.gesture;
    if (!g || e.pointerId !== g.pointerId) return;
    W.gesture = null;
    if (g.kind === 'ink') strokeEnded(e.type === 'pointercancel');
    if (!W.card) return;
    if (g.kind === 'ink') {
      const pts = W.live;
      W.live = null;
      if (e.type !== 'pointercancel') {
        const { w } = webSize();
        const points = pts.length > 1 ? pts : [pts[0], { x: pts[0].x + 0.0001, y: pts[0].y }];
        const stroke = { id: webStrokeId(), color: penColor, width: penWidth / w, points };
        W.viewer.addStroke(stroke);
        webCommit({ type: 'add', stroke });
      }
    } else if (g.kind === 'erase') {
      W.hidden = new Set();
      if (g.ids.size) {
        const removed = [];
        W.card.strokes.forEach((stroke, index) => { if (g.ids.has(stroke.id)) removed.push({ stroke, index }); });
        W.card.strokes = W.card.strokes.filter(st => !g.ids.has(st.id));
        webCommit({ type: 'remove', removed });
      }
    }
    redrawWebInk();
  }

  function webZoom(delta) {
    W.zoom = delta === 0 ? 1 : Math.min(3, Math.max(0.5, Number((W.zoom + delta).toFixed(2))));
    webFrame.style.setProperty('--wv-zoom', String(W.zoom));
    sizeWebInk();
  }

  // ---------- Wiring ----------
  function fillBilingualCopy() {
    document.querySelectorAll('[data-bi]').forEach(el => {
      el.textContent = el.dataset.bi.split('.').reduce((o, k) => o[k], BILINGUAL);
    });
  }

  function beginZoomEdit() {
    zoomInput.value = String(Math.round(sg.viewport.scale * 100));
    zoomDisplay.hidden = true;
    zoomInput.hidden = false;
    zoomInput.focus();
    zoomInput.select();
  }
  function endZoomEdit(apply) {
    if (zoomInput.hidden) return;
    const v = parseInt(zoomInput.value, 10);
    zoomInput.hidden = true;
    zoomDisplay.hidden = false;
    if (apply && Number.isFinite(v)) {
      const { w, h: vh } = viewSize();
      sg.zoom(Math.min(SCALE_MAX * 100, Math.max(SCALE_MIN * 100, v)) / 100, w / 2, vh / 2);
      updateView();
    }
  }

  function setupEvents() {
    // C1 banner
    $('btn-dismiss-banner').addEventListener('click', () => showBanner(false));
    $('btn-banner-toggle').addEventListener('click', () => {
      const open = $('c1-banner').classList.toggle('is-open');
      $('btn-banner-toggle').setAttribute('aria-expanded', String(open));
    });

    // Tools and add actions
    document.querySelectorAll('#board .cv-rail [data-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
    document.querySelectorAll('#board .cv-rail [data-act]').forEach(b => b.addEventListener('click', () => {
      const act = b.dataset.act;
      if (act === 'add-sticky') addSticky();
      else if (act === 'add-pdf') $('pdf-file-input').click();
      else if (act === 'add-image') $('image-file-input').click();
      else if (act === 'add-link') addLinkDialog();
    }));
    $('pdf-file-input').addEventListener('change', e => { handleFiles(Array.from(e.target.files)); e.target.value = ''; });
    $('image-file-input').addEventListener('change', e => { handleFiles(Array.from(e.target.files)); e.target.value = ''; });

    // Overlay chip (AC9) — honor-system, cycles ? → ON → OFF → ?
    document.querySelectorAll('[data-overlay-chip]').forEach(c => c.addEventListener('click', () => { overlayChip.cycle(); updateStatus(); }));

    // Zoom (AC3) and history
    $('btn-zoom-in').addEventListener('click', () => zoomBy(1));
    $('btn-zoom-out').addEventListener('click', () => zoomBy(-1));
    $('btn-fit').addEventListener('click', fitView);
    zoomDisplay.addEventListener('click', beginZoomEdit);
    zoomInput.addEventListener('keydown', e => { if (e.key === 'Enter') endZoomEdit(true); else if (e.key === 'Escape') { e.stopPropagation(); endZoomEdit(false); } });
    zoomInput.addEventListener('blur', () => endZoomEdit(false));
    $('btn-undo').addEventListener('click', () => { if (sg.undo()) { reconcileObjects(); redrawInk(); afterChange(); } });
    $('btn-redo').addEventListener('click', () => { if (sg.redo()) { reconcileObjects(); redrawInk(); afterChange(); } });

    // Clear ink (toolbar) / save / open (More menu)
    $('btn-clear-ink').addEventListener('click', clearInk);
    $('btn-add-webcard').addEventListener('click', addWebCardDialog);
    $('menu-save').addEventListener('click', () => { closeMenu(); saveLesson(); });
    $('menu-open').addEventListener('click', () => { closeMenu(); openLessonDialog(); });
    $('lesson-file-input').addEventListener('change', e => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) file.text().then(loadFromText);
    });

    // Overflow menu
    for (const [btn, menu] of MENUS) {
      $(btn).addEventListener('click', e => { e.stopPropagation(); toggleMenu(btn, menu); });
      $(menu).addEventListener('click', e => e.stopPropagation());
    }
    document.addEventListener('click', closeMenu);
    $('menu-clear-board').addEventListener('click', () => { closeMenu(); clearBoard(); });
    $('menu-settings').addEventListener('click', () => { closeMenu(); openSettings(); });
    $('probe-file-input').addEventListener('change', e => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) file.text().then(importProbe);
    });

    // Board pointers
    viewport.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    viewport.addEventListener('wheel', onWheel, { passive: false });
    setupDrop();
    window.addEventListener('resize', () => { sizeInkCanvas(); if (V.doc) renderPdfPage(); sizeWebInk(); });
    if (window.ResizeObserver) new ResizeObserver(() => sizeWebInk()).observe(webFrame);

    // Rails: focus toggle (every screen), edge tabs (peek the rail while in focus mode)
    document.querySelectorAll('[data-act="focus-toggle"]').forEach(b => b.addEventListener('click', toggleFocus));
    for (const el of [board, pdfEl, webEl]) {
      peeks.set(el, {});
      el.querySelectorAll('[data-edge-tab]').forEach(t => t.addEventListener('click', () => togglePeek(el, t.dataset.edgeTab)));
    }

    // PDF viewer
    $('btn-pdf-close').addEventListener('click', closeViewer);
    $('btn-pdf-close-book').addEventListener('click', () => { closeMenu(); closeViewer(); });
    $('btn-pdf-prev').addEventListener('click', () => stepPdfPage(-1));
    $('btn-pdf-next').addEventListener('click', () => stepPdfPage(1));
    $('btn-pdf-view-1').addEventListener('click', () => { closeMenu(); setPdfView(1); });
    $('btn-pdf-view-2').addEventListener('click', () => { closeMenu(); setPdfView(2); });
    $('pdf-page-input').addEventListener('change', e => goToPdfPage(parseInt(e.target.value, 10)));
    $('pdf-page-input').addEventListener('keydown', e => { if (e.key === 'Enter') goToPdfPage(parseInt(e.target.value, 10)); });
    $('btn-pdf-zoom-in').addEventListener('click', () => pdfZoom(0.25));
    $('btn-pdf-zoom-out').addEventListener('click', () => pdfZoom(-0.25));
    $('btn-pdf-fit').addEventListener('click', () => pdfZoom(0));
    pdfEl.querySelectorAll('[data-pdf-tool]').forEach(b => b.addEventListener('click', () => setViewerTool(b.dataset.pdfTool)));
    $('btn-pdf-undo').addEventListener('click', () => pdfHistory(-1));
    $('btn-pdf-redo').addEventListener('click', () => pdfHistory(1));
    $('btn-pdf-clear').addEventListener('click', pdfClearPage);
    pdfStage.addEventListener('pointerdown', onPdfPointerDown);
    window.addEventListener('pointermove', onPdfPointerMove);
    window.addEventListener('pointerup', onPdfPointerUp);
    window.addEventListener('pointercancel', onPdfPointerUp);

    // Tarjeta web full-screen (AC18)
    $('btn-web-close').addEventListener('click', closeWebViewer);
    $('btn-web-close-menu').addEventListener('click', closeWebViewer);
    $('btn-web-open-tab').addEventListener('click', () => { closeMenu(); if (W.card) openLink(W.card.url); });
    $('btn-web-reload').addEventListener('click', () => {
      closeMenu();
      const f = webFrame.querySelector('iframe');
      if (f && W.card && safeWebUrl(W.card.url)) f.src = W.card.url;
    });
    webEl.querySelectorAll('[data-web-mode]').forEach(b => b.addEventListener('click', () => setWebMode(b.dataset.webMode)));
    webEl.querySelectorAll('[data-web-tool]').forEach(b => b.addEventListener('click', () => {
      setWebTool(b.dataset.webTool);
      // Choosing a drawing tool while Interact is on returns to Frozen: one tap back to our ink.
      if (W.card && W.card.mode === 'interact') setWebMode('frozen');
    }));
    $('btn-web-undo').addEventListener('click', () => webHistory(-1));
    $('btn-web-redo').addEventListener('click', () => webHistory(1));
    $('btn-web-clear').addEventListener('click', webClearInk);
    $('btn-web-zoom-in').addEventListener('click', () => webZoom(0.25));
    $('btn-web-zoom-out').addEventListener('click', () => webZoom(-0.25));
    $('btn-web-fit').addEventListener('click', () => webZoom(0));
    webInk.addEventListener('pointerdown', onWebPointerDown);
    window.addEventListener('pointermove', onWebPointerMove);
    window.addEventListener('pointerup', onWebPointerUp);
    window.addEventListener('pointercancel', onWebPointerUp);

    // Keyboard
    document.addEventListener('paste', onPaste);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        if (!dialogHost.hidden) closeDialog();
        else if (anyMenuOpen()) closeMenu();
        else if (!webEl.hidden) closeWebViewer();
        else if (!pdfEl.hidden) closeViewer();
        return;
      }
      const typing = e.target.closest('input, textarea');
      if (typing || !dialogHost.hidden) return;
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); toggleFocus(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (!webEl.hidden) webHistory(e.shiftKey ? 1 : -1);
        else if (!pdfEl.hidden) pdfHistory(e.shiftKey ? 1 : -1); else (e.shiftKey ? $('btn-redo') : $('btn-undo')).click();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && sg.selectedObjectId && pdfEl.hidden && webEl.hidden) {
        e.preventDefault();
        deleteObject(sg.selectedObjectId);
      }
    });
  }

  function init() {
    if (window.pdfjsLib) window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js';
    fillBilingualCopy();
    let seen = false;
    try { seen = localStorage.getItem('overlayBannerSeen') === 'true'; } catch (e) { seen = false; }
    $('c1-banner').hidden = seen;
    buildPenOptions();
    setupEvents();
    sizeInkCanvas();
    setTool('pen');
    updateView();
    afterChange(false);
    updateStatus();
    applyChrome();
    // Patrick Hand may finish loading after the first mount; re-fit every note with its real metrics.
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => elements.forEach(el => fitStickyText(el.querySelector('.cv-sticky__text'))));
    }
    registerServiceWorker({ navigator, location }); // offline shell; fire and forget, silent on failure (AC23)
  }

  window.addEventListener('DOMContentLoaded', init);
})();

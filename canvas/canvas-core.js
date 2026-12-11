// canvas/canvas-core.js — Core domain logic for infinite-canvas lesson board
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CanvasCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {

  // Spanish first, English second, always both (D10). Static chrome lives in index.html;
  // these are the strings the controller composes at runtime.
  const BILINGUAL = {
    title: { es: 'Pizarra de lección', en: 'Lesson board' },
    tools: {
      select: { es: 'elegir', en: 'select' },
      pen: { es: 'lápiz', en: 'pen' },
      eraser: { es: 'goma', en: 'eraser' },
      text: { es: 'texto', en: 'text' }
    },
    overlayBanner: {
      text: {
        es: 'Este tablero pinta con el lápiz de la app, no con Overlay. Overlay puede estar ON: no hace falta apagarlo para dar clase. Usa el lápiz de la app y +/−. El pellizco puede no funcionar.',
        en: 'This board draws with the in-app pen, not Overlay. Overlay may be on: you do not need to turn it off to teach. Use the in-app pen and +/−. Pinch may fail.'
      },
      dismiss: { es: 'Entendido', en: 'Got it' }
    },
    overlayChip: {
      unknown: { es: 'Overlay ?', en: 'Overlay ?' },
      on: { es: 'Overlay ON', en: 'Overlay ON' },
      off: { es: 'Overlay OFF', en: 'Overlay OFF' }
    },
    penTouch: {
      provisional: { es: 'pen/touch: provisional', en: 'pen/touch: provisional' },
      fromProbe: { es: 'pen/touch: del probe', en: 'pen/touch: from probe' },
      toolbarOnly: { es: 'pen/touch: solo barra', en: 'pen/touch: toolbar-only' }
    },
    probe: {
      notBoard: { es: 'Este JSON no es del tablero', en: 'This JSON is not from the board' },
      incomplete: {
        es: 'JSON incompleto: WDK oculto, pen/touch provisional',
        en: 'Incomplete JSON: WDK hidden, pen/touch provisional'
      },
      completeNoSb: {
        es: 'Evidencia completa del tablero. WDK sigue oculto: window.SB no está presente.',
        en: 'Complete board evidence. WDK stays hidden: window.SB is not present.'
      },
      unlocked: {
        es: 'Evidencia completa del tablero con window.SB. Control WDK disponible.',
        en: 'Complete board evidence with window.SB. WDK control available.'
      },
      invalid: { es: 'Archivo JSON no válido', en: 'Invalid JSON file' }
    },
    status: {
      unsaved: { es: 'sin guardar', en: 'unsaved' },
      saved: { es: 'guardada', en: 'saved' }
    },
    webCardHelper: {
      es: 'Para el libro usa un PDF',
      en: 'For the book, use a PDF'
    },
    // Tarjeta web full-screen (AC18): never labelled as the book (AC16).
    webViewer: {
      label: { es: 'Tarjeta web', en: 'Web page' },
      fullscreen: { es: 'Pantalla completa', en: 'Full screen' },
      back: { es: 'Tablero', en: 'Board' },
      blockedUrl: { es: 'Enlace no permitido: solo http(s)', en: 'Link not allowed: http(s) only' }
    },
    // Board ink overlay (SMARTInk) settings: the page can only explain; the button needs an Android shell.
    annotation: {
      heading: { es: 'Anotación del tablero (opcional)', en: 'Board annotation (optional)' },
      note: {
        es: 'Overlay puede seguir ON para dar clase. Si quieres que la pantalla no abra Overlay sobre esta app, apágalo solo para esta app.',
        en: 'Overlay can stay on for teaching. If you want the board not to open Overlay over this app, turn it off for this app only.'
      },
      steps: [
        {
          es: 'En la pantalla abre Ajustes › SMART › Annotation & touch › Annotation.',
          en: 'On the display open Settings › SMART › Annotation & touch › Annotation.'
        },
        {
          es: 'Deja el interruptor general en ON y busca esta app en la lista.',
          en: 'Leave the main switch ON and find this app in the list.'
        },
        {
          es: 'Apaga el interruptor de esta app. Si aquí solo aparece el navegador, apaga el del navegador.',
          en: 'Turn off the switch for this app. If only the browser is listed, turn off the browser\'s switch.'
        },
        {
          es: 'Vuelve a esta pizarra. Con la herramienta Freeze frame (congelar pantalla), Overlay puede aparecer igual.',
          en: 'Come back to this board. With Freeze frame, Overlay may still appear.'
        }
      ],
      // Shell only (a bridge is present): the steps that name Pizarra (UX §9) replace steps 2–3; 1 and 4 stay.
      shellSteps: [
        {
          es: 'Deja el interruptor general en ON y busca Pizarra en la lista.',
          en: 'Leave the main switch ON and find Pizarra in the list.'
        },
        {
          es: 'Apaga el interruptor de Pizarra. El del navegador puede quedarse en ON.',
          en: 'Turn off the switch for Pizarra. The browser\'s switch can stay ON.'
        }
      ],
      openButton: { es: 'Abrir ajustes de Annotation', en: 'Open Annotation settings' },
      result: {
        annotation: { es: 'Ajustes de Annotation abiertos. Apaga Pizarra en la lista.', en: 'Annotation settings opened. Turn Pizarra off in the list.' },
        settings: { es: 'Se abrieron los Ajustes de Android. Sigue los pasos 1–3 desde «SMART».', en: 'Android Settings opened. Follow steps 1–3 from «SMART».' },
        none: { es: 'No se pudieron abrir los ajustes. Sigue los pasos en la pantalla.', en: 'Could not open settings. Follow the steps on the display.' }
      }
    },
    // Save lesson (web: <a download>; shell: saveFile through the bridge). {folder} and {name} are what the shell really wrote.
    save: {
      webOk: { es: 'Guardada', en: 'Saved' },
      webFileOnly: { es: 'Guardada solo como archivo: almacenamiento lleno', en: 'Saved as file only: storage full' },
      shellOk: { es: 'Guardada en {folder}: {name}', en: 'Saved to {folder}: {name}' },
      shellFileFailed: { es: 'Guardada en esta pizarra; el archivo no se pudo escribir', en: 'Saved on this board; the file could not be written' },
      shellFileOnly: { es: 'Guardada solo como archivo en {folder}: {name}', en: 'Saved as file only to {folder}: {name}' },
      shellNone: { es: 'No se pudo guardar', en: 'Could not save' }
    },
    // Web card «open»: a new tab on the web, the default browser app in the shell (never the pop-up warning there).
    link: {
      webOpened: { es: 'Abierto en otra pestaña: la lección sigue aquí', en: 'Opened in a new tab: the lesson stays here' },
      webPopup: { es: 'Permite ventanas emergentes', en: 'Allow pop-ups' },
      shellOpened: { es: 'Abierto en el navegador: la lección sigue en Pizarra', en: 'Opened in the browser: the lesson stays in Pizarra' },
      shellFailed: { es: 'No se pudo abrir el enlace', en: 'Could not open the link' }
    }
  };

  const STROKE_WIDTH = 4;
  const SCALE_MIN = 0.02;
  const SCALE_MAX = 20.0;
  // Zoom-button stops (fractions). Typed/wheel/pinch zoom is continuous within SCALE_MIN..SCALE_MAX.
  const ZOOM_STOPS = [0.02, 0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 10, 15, 20];

  // Miro-style fractal grid: square cells at several nested pitches (each GRID_FACTOR times the
  // previous). Pitches slide with zoom; a level fades in as its cells grow past GRID_MIN_PITCH px
  // and the next-coarser levels get stronger, so one cycle of zoom replaces fine squares with
  // the 5x-coarser ones seamlessly. Returns [{ pitch (screen px), alpha 0..1 }], fine to coarse.
  const GRID_BASE = 24;
  const GRID_FACTOR = 5;
  const GRID_MIN_PITCH = 16;
  const GRID_LEVELS = 4;
  const GRID_STRENGTH = [0, 0.45, 0.7, 1, 0]; // strength at u = 0..GRID_LEVELS (u = log_factor(pitch / min))
  function gridLevels(scale) {
    const L = Math.log(GRID_MIN_PITCH / (GRID_BASE * scale)) / Math.log(GRID_FACTOR);
    const k0 = Math.ceil(L);
    const f = k0 - L; // 0 <= f < 1
    const levels = [];
    for (let i = 0; i < GRID_LEVELS; i++) {
      const u = f + i;
      const lo = Math.floor(u);
      const alpha = GRID_STRENGTH[lo] + (GRID_STRENGTH[lo + 1] - GRID_STRENGTH[lo]) * (u - lo);
      levels.push({ pitch: GRID_BASE * Math.pow(GRID_FACTOR, k0 + i) * scale, alpha });
    }
    return levels;
  }

  // Largest font size in [min, max] at which the sticky's text still fits its box.
  // `fits(size)` applies the size and reports whether the content now fits; it must be monotone
  // (a smaller size never overflows when a larger one did). The last probe is left applied at
  // the returned size, falling back to `min` when even that overflows.
  function fitStickyFont(fits, min = 8, max = 22, tolerance = 0.5) {
    if (fits(max)) return max;
    let lo = min, hi = max;
    while (hi - lo > tolerance) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid; else hi = mid;
    }
    fits(lo);
    return lo;
  }

  function uid(prefix) {
    return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  }

  // --- Binary <-> base64 (lesson files embed PDF bytes) ---
  function bytesToBase64(bytes) {
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // --- Object <-> world geometry. An object sits at (x, y), is scaled by `scale`,
  // then rotated by `rotation` degrees about its top-left corner (CSS transform-origin 0 0).
  function objectToWorld(obj, lx, ly) {
    const s = obj.scale || 1;
    const r = ((obj.rotation || 0) * Math.PI) / 180;
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    const sx = lx * s;
    const sy = ly * s;
    return { x: obj.x + sx * cos - sy * sin, y: obj.y + sx * sin + sy * cos };
  }

  function worldToObject(obj, wx, wy) {
    const s = obj.scale || 1;
    const r = ((obj.rotation || 0) * Math.PI) / 180;
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    const dx = wx - obj.x;
    const dy = wy - obj.y;
    return { x: (dx * cos + dy * sin) / s, y: (-dx * sin + dy * cos) / s };
  }

  function pointInObject(obj, size, wx, wy) {
    const p = worldToObject(obj, wx, wy);
    return p.x >= 0 && p.y >= 0 && p.x <= size.width && p.y <= size.height;
  }

  // Distance from point p to segment a-b (any 2D space).
  function distToSegment(p, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  function strokeNearPoint(points, p, radius) {
    if (points.length === 1) return Math.hypot(points[0].x - p.x, points[0].y - p.y) <= radius;
    for (let i = 1; i < points.length; i++) {
      if (distToSegment(p, points[i - 1], points[i]) <= radius) return true;
    }
    return false;
  }

  class SceneGraph {
    constructor() {
      this.viewport = {
        scale: 1,
        panX: 0,
        panY: 0
      };
      this.objects = new Map();
      this.strokes = [];
      this.undoStack = [];
      this.redoStack = [];
      this.selectedObjectId = null;
    }

    screenToWorld(screenX, screenY) {
      return {
        x: (screenX - this.viewport.panX) / this.viewport.scale,
        y: (screenY - this.viewport.panY) / this.viewport.scale
      };
    }

    worldToScreen(worldX, worldY) {
      return {
        x: worldX * this.viewport.scale + this.viewport.panX,
        y: worldY * this.viewport.scale + this.viewport.panY
      };
    }

    pan(dx, dy) {
      this.viewport.panX += dx;
      this.viewport.panY += dy;
    }

    zoom(newScale, centerScreenX = 0, centerScreenY = 0) {
      const clampedScale = Math.min(SCALE_MAX, Math.max(SCALE_MIN, Number(newScale.toPrecision(4))));
      if (clampedScale === this.viewport.scale) return;

      const worldBefore = this.screenToWorld(centerScreenX, centerScreenY);
      this.viewport.scale = clampedScale;
      const worldAfter = this.screenToWorld(centerScreenX, centerScreenY);

      this.viewport.panX += (worldAfter.x - worldBefore.x) * clampedScale;
      this.viewport.panY += (worldAfter.y - worldBefore.y) * clampedScale;
    }

    zoomIn(centerScreenX = 0, centerScreenY = 0) {
      const cur = this.viewport.scale;
      const next = ZOOM_STOPS.find(s => s > cur * 1.0001) ?? SCALE_MAX;
      this.zoom(next, centerScreenX, centerScreenY);
    }

    zoomOut(centerScreenX = 0, centerScreenY = 0) {
      const cur = this.viewport.scale;
      const prev = [...ZOOM_STOPS].reverse().find(s => s < cur / 1.0001) ?? SCALE_MIN;
      this.zoom(prev, centerScreenX, centerScreenY);
    }

    fit() {
      this.viewport.scale = 1.0;
      this.viewport.panX = 0;
      this.viewport.panY = 0;
    }

    // Fit a world-space rectangle {minX, minY, maxX, maxY} inside a view of viewW x viewH.
    fitTo(bounds, viewW, viewH, padding = 64) {
      const w = Math.max(1, bounds.maxX - bounds.minX);
      const h = Math.max(1, bounds.maxY - bounds.minY);
      const raw = Math.min((viewW - padding * 2) / w, (viewH - padding * 2) / h);
      const scale = Math.min(1, Math.min(SCALE_MAX, Math.max(SCALE_MIN, raw)));
      this.viewport.scale = scale;
      this.viewport.panX = (viewW - w * scale) / 2 - bounds.minX * scale;
      this.viewport.panY = (viewH - h * scale) / 2 - bounds.minY * scale;
    }

    addObject(obj) {
      const id = obj.id || uid('obj');
      const newObj = { rotation: 0, scale: 1, ...obj, id };
      this.objects.set(id, newObj);
      this.saveUndo({ type: 'add_object', object: newObj });
      return newObj;
    }

    strokesOfObject(id) {
      return this.strokes.filter(s => s.objectId === id);
    }

    removeObject(id) {
      const obj = this.objects.get(id);
      if (!obj) return false;
      const strokes = this.strokesOfObject(id);
      this._dropObject(id, strokes);
      this.saveUndo({ type: 'remove_object', object: obj, strokes });
      return true;
    }

    _dropObject(id, strokes) {
      this.objects.delete(id);
      if (strokes && strokes.length) {
        const ids = new Set(strokes.map(s => s.id));
        this.strokes = this.strokes.filter(s => !ids.has(s.id));
      }
      if (this.selectedObjectId === id) this.selectedObjectId = null;
    }

    // Record a move/scale/rotate that the caller already applied live. `before` is the
    // snapshot of the changed keys taken at gesture start.
    commitObjectChange(id, before) {
      const obj = this.objects.get(id);
      if (!obj) return false;
      const after = {};
      let changed = false;
      for (const key of Object.keys(before)) {
        after[key] = obj[key];
        if (after[key] !== before[key]) changed = true;
      }
      if (!changed) return false;
      this.saveUndo({ type: 'update_object', id, before: { ...before }, after });
      return true;
    }

    addStroke(stroke) {
      const id = stroke.id || uid('strk');
      const newStroke = {
        id,
        color: stroke.color || null, // null = default ink token, resolved by the renderer
        width: stroke.width || STROKE_WIDTH,
        points: stroke.points || [] // { x, y } in world coords, or object-local coords when objectId is set
      };
      if (stroke.objectId) newStroke.objectId = stroke.objectId;
      this.strokes.push(newStroke);
      this.saveUndo({ type: 'add_stroke', stroke: newStroke });
      return newStroke;
    }

    removeStrokes(ids) {
      const set = new Set(ids);
      const removed = [];
      this.strokes.forEach((stroke, index) => {
        if (set.has(stroke.id)) removed.push({ stroke, index });
      });
      if (!removed.length) return 0;
      this.strokes = this.strokes.filter(s => !set.has(s.id));
      this.saveUndo({ type: 'remove_strokes', removed });
      return removed.length;
    }

    clearInk() {
      if (!this.strokes.length) return 0;
      const removed = this.strokes.map((stroke, index) => ({ stroke, index }));
      this.strokes = [];
      this.saveUndo({ type: 'remove_strokes', removed });
      return removed.length;
    }

    saveUndo(action) {
      this.undoStack.push(action);
      this.redoStack = []; // clear redo on new action
    }

    _apply(action, reverse) {
      switch (action.type) {
        case 'add_stroke':
          if (reverse) this.strokes = this.strokes.filter(s => s.id !== action.stroke.id);
          else this.strokes.push(action.stroke);
          break;
        case 'add_object':
          if (reverse) this._dropObject(action.object.id, this.strokesOfObject(action.object.id));
          else this.objects.set(action.object.id, action.object);
          break;
        case 'remove_object':
          if (reverse) {
            this.objects.set(action.object.id, action.object);
            this.strokes.push(...action.strokes);
          } else {
            this._dropObject(action.object.id, action.strokes);
          }
          break;
        case 'remove_strokes':
          if (reverse) {
            const restored = [...action.removed].sort((a, b) => a.index - b.index);
            for (const { stroke, index } of restored) this.strokes.splice(index, 0, stroke);
          } else {
            const ids = new Set(action.removed.map(r => r.stroke.id));
            this.strokes = this.strokes.filter(s => !ids.has(s.id));
          }
          break;
        case 'update_object': {
          const obj = this.objects.get(action.id);
          if (obj) Object.assign(obj, reverse ? action.before : action.after);
          break;
        }
        default:
          break;
      }
    }

    undo() {
      if (this.undoStack.length === 0) return false;
      const action = this.undoStack.pop();
      this._apply(action, true);
      this.redoStack.push(action);
      return true;
    }

    redo() {
      if (this.redoStack.length === 0) return false;
      const action = this.redoStack.pop();
      this._apply(action, false);
      this.undoStack.push(action);
      return true;
    }

    clearBoard() {
      this.strokes = [];
      this.objects.clear();
      this.undoStack = [];
      this.redoStack = [];
      this.selectedObjectId = null;
      this.fit();
    }
  }

  // --- PDF Book Document Model ---
  class PdfDocument {
    constructor(title = 'Agencia ELE — Unidad 5', pageCount = 6) {
      this.id = uid('pdf');
      this.title = title;
      this.pageCount = pageCount;
      this.currentPage = 1;
      this.bytes = null; // Uint8Array of the dropped file; null for a model without a file
      this.pageStrokes = {}; // { [pageNumber]: Stroke[] } in page space (PDF units at zoom 1)
      this.history = {}; // { [pageNumber]: { undo: [], redo: [] } } — session only
      for (let i = 1; i <= pageCount; i++) {
        this.pageStrokes[i] = [];
      }
    }

    _hist(pageNumber) {
      if (!this.history[pageNumber]) this.history[pageNumber] = { undo: [], redo: [] };
      return this.history[pageNumber];
    }

    _record(pageNumber, action) {
      const h = this._hist(pageNumber);
      h.undo.push(action);
      h.redo = [];
    }

    addPageStroke(pageNumber, stroke) {
      if (!this.pageStrokes[pageNumber]) {
        this.pageStrokes[pageNumber] = [];
      }
      const newStroke = {
        id: stroke.id || uid('p_strk'),
        color: stroke.color || null,
        width: stroke.width || STROKE_WIDTH,
        points: stroke.points || [] // page coordinates
      };
      this.pageStrokes[pageNumber].push(newStroke);
      this._record(pageNumber, { type: 'remove', removed: [{ stroke: newStroke, index: this.pageStrokes[pageNumber].length - 1 }] });
      return newStroke;
    }

    removePageStrokes(pageNumber, ids) {
      const list = this.pageStrokes[pageNumber] || [];
      const set = new Set(ids);
      const removed = [];
      list.forEach((stroke, index) => { if (set.has(stroke.id)) removed.push({ stroke, index }); });
      if (!removed.length) return 0;
      this.pageStrokes[pageNumber] = list.filter(s => !set.has(s.id));
      this._record(pageNumber, { type: 'restore', removed });
      return removed.length;
    }

    clearPage(pageNumber) {
      const list = this.pageStrokes[pageNumber] || [];
      return this.removePageStrokes(pageNumber, list.map(s => s.id));
    }

    // History actions are stored as "what undo does": 'remove' takes strokes out, 'restore' puts them back.
    undoPage(pageNumber) {
      const h = this._hist(pageNumber);
      if (!h.undo.length) return false;
      const action = h.undo.pop();
      h.redo.push(this._invert(pageNumber, action));
      return true;
    }

    redoPage(pageNumber) {
      const h = this._hist(pageNumber);
      if (!h.redo.length) return false;
      const action = h.redo.pop();
      h.undo.push(this._invert(pageNumber, action));
      return true;
    }

    _invert(pageNumber, action) {
      const list = this.pageStrokes[pageNumber] || (this.pageStrokes[pageNumber] = []);
      if (action.type === 'remove') {
        const ids = new Set(action.removed.map(r => r.stroke.id));
        this.pageStrokes[pageNumber] = list.filter(s => !ids.has(s.id));
        return { type: 'restore', removed: action.removed };
      }
      const restored = [...action.removed].sort((a, b) => a.index - b.index);
      for (const { stroke, index } of restored) list.splice(index, 0, stroke);
      return { type: 'remove', removed: action.removed };
    }

    canUndoPage(pageNumber) { return this._hist(pageNumber).undo.length > 0; }
    canRedoPage(pageNumber) { return this._hist(pageNumber).redo.length > 0; }

    getStrokes(pageNumber) {
      return this.pageStrokes[pageNumber] || [];
    }

    hasInk() {
      return Object.values(this.pageStrokes).some(list => list.length > 0);
    }

    nextPage() {
      if (this.currentPage < this.pageCount) {
        this.currentPage++;
        return true;
      }
      return false;
    }

    prevPage() {
      if (this.currentPage > 1) {
        this.currentPage--;
        return true;
      }
      return false;
    }

    goToPage(n) {
      if (Number.isInteger(n) && n >= 1 && n <= this.pageCount) {
        this.currentPage = n;
        return true;
      }
      return false;
    }
  }

  // Card urls come from lesson files and localStorage, not just the add-card dialog: only http(s) may ever reach an iframe or window.open.
  function safeWebUrl(url) {
    if (typeof url !== 'string') return null;
    try {
      const u = new URL(url.trim());
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
    } catch (e) { return null; }
  }

  // --- Interact fence (AC8 / AC16 / AC18): the only place the Blink host literal lives ---
  const INTERACT_BLOCKED_HOSTS = ['blinklearning.com'];
  function isInteractAllowed(url) {
    let host;
    try { host = new URL(url).hostname.toLowerCase(); } catch (e) { return false; }
    if (!host) return false;
    return !INTERACT_BLOCKED_HOSTS.some(blocked => host === blocked || host.endsWith('.' + blocked));
  }

  // --- WebView Card Model (v1.1 / AC13-AC16) ---
  class WebCard {
    constructor(url = '', title = 'Tarjeta web') {
      this.id = uid('web');
      this.url = url;
      this.title = title;
      this.mode = 'frozen'; // 'frozen' (ink enabled) or 'interact' (ink paused) — exactly one (AC15)
      this.strokes = [];
      this.helper = BILINGUAL.webCardHelper.es + ' / ' + BILINGUAL.webCardHelper.en;
    }

    setMode(mode) {
      if (mode !== 'frozen' && mode !== 'interact') throw new Error('Unknown web card mode: ' + mode);
      if (mode === 'interact' && !isInteractAllowed(this.url)) throw new Error('Interact is not allowed for this host');
      this.mode = mode;
      return this.mode;
    }

    toggleMode() {
      return this.setMode(this.mode === 'frozen' ? 'interact' : 'frozen');
    }

    isInkAllowed() {
      return this.mode === 'frozen';
    }

    addStroke(stroke) {
      if (!this.isInkAllowed()) {
        throw new Error('Cannot draw while in Interact mode');
      }
      this.strokes.push(stroke);
      return stroke;
    }
  }


  // --- Side rails, focus mode, Tarjeta web full-screen (AC17-AC19, tech-plan §4) ---
  const RAIL_GAP = 16; // px between a rail and the page, and between spread pages

  // UX §5 responsive table. Boundaries inclusive on the lower edge of each band.
  function railMetrics(viewW) {
    const edgeTab = { w: 24, h: 72, hit: 56 };
    if (viewW >= 1600) return { rail: 96, target: 72, labels: 'icon+es+en', mode: 'rails', edgeTab };
    if (viewW >= 1280) return { rail: 88, target: 64, labels: 'icon+es+en', mode: 'rails', edgeTab };
    if (viewW >= 800) return { rail: 64, target: 56, labels: 'icon', mode: 'rails', edgeTab };
    return { rail: 0, target: 48, labels: 'icon', mode: 'compact', edgeTab };
  }

  // Page scale at fit. Chrome costs no height (rails sit beside the page), so the only vertical
  // term is the 16 px margin top and bottom; horizontal inset clears the rails unless in focus mode.
  function pdfFitScale({ viewW, viewH, pageW, pageH, spread = 1, focus = false }) {
    const rail = railMetrics(viewW).rail;
    const insetX = focus ? 2 * RAIL_GAP : 2 * (rail + RAIL_GAP);
    const byWidth = (viewW - insetX - (spread - 1) * RAIL_GAP) / (pageW * spread);
    const byHeight = (viewH - 2 * RAIL_GAP) / pageH;
    return Math.min(byWidth, byHeight);
  }

  // Focus flag (session only, never in the lesson file) and the in-stroke dim of the rails.
  class RailState {
    constructor({ storage = null } = {}) {
      this.storage = storage;
      this.focus = false;
      this.fit = true;
      this.inStroke = false;
      try { this.focus = !!storage && storage.getItem('cvFocus') === 'true'; } catch (e) { this.focus = false; }
    }

    toggleFocus() {
      this.focus = !this.focus;
      try { if (this.storage) this.storage.setItem('cvFocus', String(this.focus)); } catch (e) { /* storage blocked */ }
      return { focus: this.focus, refit: this.fit };
    }

    setFit(isFit) { this.fit = !!isFit; }
    beginStroke() { this.inStroke = true; }
    endStroke() { this.inStroke = false; }
    cancelStroke() { this.inStroke = false; }

    chromeState() {
      return this.inStroke
        ? { opacity: 0.3, pointerEvents: 'none', layoutShift: 0 }
        : { opacity: 1, pointerEvents: 'auto', layoutShift: 0 };
    }
  }

  // Full-screen ink is stored in 0..1 of the web frame, so the card on the board shows the same strokes.
  function toFrameSpace(pt, { w, h }) { return { x: pt.x / w, y: pt.y / h }; }
  function fromFrameSpace(pt, { w, h }) { return { x: pt.x * w, y: pt.y * h }; }

  function hostOfUrl(url) { try { return new URL(url).host; } catch (e) { return String(url || ''); } }

  // Tarjeta web full-screen (AC18). Owns no camera: it only remembers the board's to restore it.
  class WebViewer {
    constructor(sceneGraph) {
      this.sceneGraph = sceneGraph;
      this.card = null;
      this.snapshot = null;
    }

    get isOpen() { return this.card !== null; }

    open(card, opts) {
      if (!opts || opts.explicit !== true) throw new Error('Tarjeta web full-screen opens only on an explicit user action');
      if (!card || !safeWebUrl(card.url)) throw new Error('Tarjeta web url must be http(s)');
      this.card = card;
      this.snapshot = { ...this.sceneGraph.viewport };
      return this;
    }

    close() {
      if (!this.card) return;
      Object.assign(this.sceneGraph.viewport, this.snapshot);
      this.card = null;
      this.snapshot = null;
    }

    get ariaLabel() {
      const host = this.card ? hostOfUrl(this.card.url) : '';
      const l = BILINGUAL.webViewer.label;
      return host ? `${l.es}: ${host} / ${l.en}: ${host}` : `${l.es} / ${l.en}`;
    }

    setMode(mode) { return this.card.setMode(mode); }

    layers() {
      return this.card.mode === 'interact'
        ? { iframePointerEvents: 'auto', inkPointerEvents: 'none' }
        : { iframePointerEvents: 'none', inkPointerEvents: 'auto' };
    }

    modeControls() {
      return { frozen: { enabled: true }, interact: { enabled: isInteractAllowed(this.card.url) } };
    }

    addStroke(stroke) { return this.card.addStroke(stroke); }
  }

  // --- Overlay Chip Cycle Manager (AC9) ---
  class OverlayChip {
    constructor(initialState = '?') {
      this.state = initialState; // '?' | 'ON' | 'OFF'
    }

    cycle() {
      if (this.state === '?') this.state = 'ON';
      else if (this.state === 'ON') this.state = 'OFF';
      else this.state = '?';
      return this.state;
    }

    getLabel() {
      if (this.state === 'ON') return BILINGUAL.overlayChip.on.es;
      if (this.state === 'OFF') return BILINGUAL.overlayChip.off.es;
      return BILINGUAL.overlayChip.unknown.es;
    }
  }

  // --- Lesson Serializer (AC11) ---
  class LessonSerializer {
    static serialize(sceneGraph, pdfDocs = [], webCards = []) {
      return {
        version: '1.0.0',
        exportedAt: new Date().toISOString(),
        viewport: { ...sceneGraph.viewport },
        objects: Array.from(sceneGraph.objects.values()),
        strokes: sceneGraph.strokes,
        pdfDocuments: pdfDocs.map(doc => ({
          id: doc.id,
          title: doc.title,
          pageCount: doc.pageCount,
          currentPage: doc.currentPage,
          pageStrokes: doc.pageStrokes,
          data: doc.bytes ? bytesToBase64(doc.bytes) : null
        })),
        webCards: webCards.map(w => ({
          id: w.id,
          url: w.url,
          title: w.title,
          mode: w.mode,
          strokes: w.strokes
        }))
      };
    }

    // Validates first, then applies: a corrupt file never clobbers the current board.
    static deserialize(data, sceneGraph) {
      if (!data || data.version !== '1.0.0') {
        throw new Error('Invalid lesson format version');
      }
      const listOk = v => v === undefined || Array.isArray(v);
      if (!listOk(data.objects) || !listOk(data.strokes) || !listOk(data.pdfDocuments) || !listOk(data.webCards)) {
        throw new Error('Invalid lesson structure');
      }
      const vp = data.viewport || {};
      if (data.viewport && ![vp.scale, vp.panX, vp.panY].every(Number.isFinite)) {
        throw new Error('Invalid lesson viewport');
      }
      for (const obj of data.objects || []) {
        if (!obj || typeof obj.id !== 'string' || typeof obj.type !== 'string') throw new Error('Invalid lesson object');
      }
      // Neutralise (not reject) a non-http(s) url so the rest of the lesson still opens.
      const cleanUrl = u => safeWebUrl(u) ? u : '';

      const pdfDocs = (data.pdfDocuments || []).map(d => {
        const doc = new PdfDocument(d.title, d.pageCount);
        doc.id = d.id;
        doc.currentPage = d.currentPage || 1;
        doc.pageStrokes = d.pageStrokes || {};
        doc.bytes = d.data ? base64ToBytes(d.data) : null;
        return doc;
      });

      const webCards = (data.webCards || []).map(w => {
        const card = new WebCard(cleanUrl(w && w.url), w && w.title);
        card.id = w.id;
        card.mode = w.mode === 'interact' && isInteractAllowed(card.url) ? 'interact' : 'frozen';
        card.strokes = w.strokes || [];
        return card;
      });

      sceneGraph.viewport = data.viewport ? { ...data.viewport } : { scale: 1, panX: 0, panY: 0 };
      sceneGraph.objects.clear();
      for (const obj of data.objects || []) {
        const o = { rotation: 0, scale: 1, ...obj };
        if ((o.type === 'webcard' || o.type === 'link') && 'url' in o) o.url = cleanUrl(o.url);
        sceneGraph.objects.set(obj.id, o);
      }
      sceneGraph.strokes = [...(data.strokes || [])];
      sceneGraph.undoStack = [];
      sceneGraph.redoStack = [];
      sceneGraph.selectedObjectId = null;

      return { pdfDocs, webCards };
    }
  }

  // --- Probe Evidence Gate (AC12) ---
  class ProbeGate {
    // Full reading of an imported probe JSON. WDK needs a board host + evidence.complete + sbPresent.
    static inspect(probePayload) {
      const result = {
        valid: Boolean(probePayload && typeof probePayload === 'object'),
        isBoard: false,
        complete: false,
        sbPresent: false,
        wdk: false,
        missing: [],
        penTouch: 'provisional'
      };
      if (!result.valid) return result;

      const host = probePayload.host && probePayload.host.classification;
      result.isBoard = host === 'android-touch';
      result.complete = Boolean(probePayload.evidence && probePayload.evidence.complete === true);
      result.missing = (probePayload.evidence && Array.isArray(probePayload.evidence.missing))
        ? probePayload.evidence.missing.slice()
        : [];
      result.sbPresent = Boolean(
        probePayload.scenarios &&
        probePayload.scenarios.B &&
        probePayload.scenarios.B.payload &&
        probePayload.scenarios.B.payload.sbPresent === true
      );
      result.wdk = result.complete && result.isBoard && result.sbPresent;

      // The chip leaves "provisional" only for a complete board payload (laptop JSON is not evidence).
      if (result.complete && result.isBoard) {
        const c = probePayload.scenarios && probePayload.scenarios.C;
        result.penTouch = c && c.status === 'pass' ? 'fromProbe' : 'toolbarOnly';
      }
      return result;
    }

    static evaluateWdkUnlock(probePayload) {
      return ProbeGate.inspect(probePayload).wdk;
    }
  }

  // --- Pointer Routing (AC2) ---
  function routePointerAction(pointerEvent, activeTool) {
    const pointerType = pointerEvent.pointerType || 'touch';

    // In provisional split:
    // If pointerType is 'pen', it ALWAYS draws ink regardless of activeTool
    if (pointerType === 'pen') {
      return 'draw_ink';
    }

    // Finger / touch:
    if (activeTool === 'pan') {
      return 'pan_canvas';
    }

    if (activeTool === 'pen') {
      return 'draw_ink';
    }

    if (activeTool === 'select') {
      return 'select_object';
    }

    if (activeTool === 'eraser') {
      return 'erase_ink';
    }

    return 'pan_canvas';
  }

  // ---------------------------------------------------------------------------------------------------------------------------
  // Pizarra Android shell (feature pizarra-webview-shell). The page stays one product: it detects the native shell only through
  // the bridge object the shell injects, and every ability degrades to the web behaviour when the bridge is absent or breaks.
  // The wire format and the four capabilities are fixed by canvas/shell-bridge.contract.json (tests read the same file).
  // ---------------------------------------------------------------------------------------------------------------------------
  const SHELL_OBJECT_NAME = 'PizarraShell';
  const SHELL_CONTRACT_VERSION = 1;
  const SHELL_CAPABILITIES = ['info', 'openAnnotationSettings', 'openExternal', 'saveFile'];
  const SHELL_ANNOTATION_OUTCOMES = ['annotation', 'settings', 'none'];
  const SHELL_TIMEOUT_MS = 15000;

  function shellError(code) {
    const err = new Error(`shell bridge: ${code}`);
    err.code = code;
    return err;
  }

  const isString = v => typeof v === 'string';

  // Speaks to the message port androidx.webkit addWebMessageListener exposes as window.PizarraShell: JSON strings both ways,
  // replies matched by id. call() is the raw channel (rejects with Error.code); the typed methods never reject (AC6).
  class ShellBridge {
    // No sniffing of the user agent or of Android globals: the shell exists when its bridge object does.
    static detect(win) {
      const port = win && win[SHELL_OBJECT_NAME];
      const isPort = !!port && typeof port.postMessage === 'function' && typeof port.addEventListener === 'function';
      return isPort ? new ShellBridge(port) : null;
    }

    constructor(port, { timeoutMs = SHELL_TIMEOUT_MS, idFactory } = {}) {
      this.port = port;
      this.timeoutMs = timeoutMs;
      this.pending = new Map(); // id -> { resolve, reject, timer }
      let seq = 0;
      const salt = Math.random().toString(36).slice(2, 8);
      this.nextId = idFactory || (() => `${salt}-${++seq}`);
      port.addEventListener('message', ev => this.onMessage(ev));
    }

    onMessage(ev) {
      const data = ev && ev.data;
      if (!isString(data)) return;
      let msg;
      try { msg = JSON.parse(data); } catch (e) { return; }
      if (!msg || typeof msg !== 'object') return;
      const entry = isString(msg.id) ? this.pending.get(msg.id) : undefined;
      if (!entry || msg.v !== SHELL_CONTRACT_VERSION) return;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.ok === true) entry.resolve(msg.result);
      else entry.reject(shellError(isString(msg.error) ? msg.error : 'failed'));
    }

    call(cap, args = {}) {
      return new Promise((resolve, reject) => {
        if (!SHELL_CAPABILITIES.includes(cap)) { reject(shellError('unknown-capability')); return; }
        const id = String(this.nextId());
        const timer = setTimeout(() => { this.pending.delete(id); reject(shellError('timeout')); }, this.timeoutMs);
        this.pending.set(id, { resolve, reject, timer });
        try {
          this.port.postMessage(JSON.stringify({ v: SHELL_CONTRACT_VERSION, id, cap, args }));
        } catch (e) {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(shellError('failed'));
        }
      });
    }

    async info() {
      try {
        const r = await this.call('info', {});
        if (!r || !isString(r.shellVersionName) || !Number.isInteger(r.shellVersionCode) || !Number.isInteger(r.contractVersion)) return null;
        const out = { shellVersionName: r.shellVersionName, shellVersionCode: r.shellVersionCode, contractVersion: r.contractVersion };
        if (isString(r.webViewVersion)) out.webViewVersion = r.webViewVersion;
        return out;
      } catch (e) { return null; }
    }

    async saveFile({ name, mime, text }) {
      try {
        const r = await this.call('saveFile', { name, mime, text });
        return r && r.ok === true && isString(r.folder) && isString(r.name) ? { ok: true, folder: r.folder, name: r.name } : { ok: false };
      } catch (e) { return { ok: false }; }
    }

    async openExternal(url) {
      try {
        const r = await this.call('openExternal', { url });
        return { ok: !!r && r.ok === true };
      } catch (e) { return { ok: false }; }
    }

    async openAnnotationSettings() {
      try {
        const r = await this.call('openAnnotationSettings', {});
        if (!r || !SHELL_ANNOTATION_OUTCOMES.includes(r.opened)) return { opened: 'none' };
        const out = { opened: r.opened };
        if (Array.isArray(r.candidates) && r.candidates.every(isString)) out.candidates = r.candidates;
        return out;
      } catch (e) { return { opened: 'none' }; }
    }
  }
  ShellBridge.OBJECT_NAME = SHELL_OBJECT_NAME;
  ShellBridge.CONTRACT_VERSION = SHELL_CONTRACT_VERSION;
  ShellBridge.CAPABILITIES = SHELL_CAPABILITIES;

  // `{key}` placeholders filled in one pass, so a value containing `{name}` or `$&` is inserted literally.
  const fillCopy = (copy, vars) => ({
    es: copy.es.replace(/\{(\w+)\}/g, (_, k) => vars[k]),
    en: copy.en.replace(/\{(\w+)\}/g, (_, k) => vars[k])
  });

  // Lesson file name: the same in the web download and in the shell save (AC9). UTC date; satisfies the saveFile name pattern.
  function lessonFileName(date) {
    return `leccion-${date.toISOString().slice(0, 10)}.json`;
  }

  // Toast for one save, from the two things that can fail independently: the IndexedDB copy and the file.
  // file === null is the web path (<a download>, whose success cannot be observed); otherwise { ok, folder?, name? } from the bridge.
  // clearDirty: the lesson is safe somewhere (IndexedDB or the file), so the unsaved chip may go.
  function saveFeedback({ stored, file }) {
    const S = BILINGUAL.save;
    if (file === null) {
      return stored
        ? { ...S.webOk, tone: 'success', icon: 'circle-check', clearDirty: true }
        : { ...S.webFileOnly, tone: 'warning', icon: 'triangle-alert', clearDirty: true };
    }
    if (file.ok) {
      const where = { folder: file.folder, name: file.name };
      return stored
        ? { ...fillCopy(S.shellOk, where), tone: 'success', icon: 'circle-check', ms: 5000, clearDirty: true }
        : { ...fillCopy(S.shellFileOnly, where), tone: 'warning', icon: 'triangle-alert', ms: 5000, clearDirty: true };
    }
    return stored
      ? { ...S.shellFileFailed, tone: 'warning', icon: 'triangle-alert', clearDirty: true }
      : { ...S.shellNone, tone: 'error', icon: 'circle-alert', clearDirty: false };
  }

  // The whole save: IndexedDB first (its failure never stops the file), then the file through the bridge or the web download.
  // `store(data)` rejects when the copy cannot be kept; `download(name, text)` is the web <a download> trigger.
  async function runSaveLesson({ bridge, data, now, store, download }) {
    let stored = true;
    try { await store(data); } catch (e) { stored = false; }
    const name = lessonFileName(now);
    const text = JSON.stringify(data);
    let file = null;
    if (bridge) file = await bridge.saveFile({ name, mime: 'application/json', text });
    else download(name, text);
    return saveFeedback({ stored, file });
  }

  // Open a card's link. Refused URLs never leave the page (web or shell). Web: a new tab, as before. Shell: the default browser app
  // through the bridge; window.open is not used there, so the pop-up warning cannot appear. The web path calls openWindow before
  // any await, so it still runs inside the tap that asked for it (pop-up blockers).
  async function runOpenLink({ bridge, url, openWindow }) {
    const href = safeWebUrl(url);
    if (!href) return { ...BILINGUAL.webViewer.blockedUrl, tone: 'error', icon: 'triangle-alert' };
    const L = BILINGUAL.link;
    if (bridge) {
      const r = await bridge.openExternal(href);
      return r && r.ok
        ? { ...L.shellOpened, tone: 'info', icon: 'external-link' }
        : { ...L.shellFailed, tone: 'error', icon: 'triangle-alert' };
    }
    const w = openWindow(href, '_blank');
    if (!w) return { ...L.webPopup, tone: 'warning', icon: 'triangle-alert' };
    try { w.opener = null; } catch (e) { /* cross-origin window */ }
    return { ...L.webOpened, tone: 'info', icon: 'external-link' };
  }

  // Steps 2–3 name Pizarra in the shell; on the web they keep today's copy (which mentions the browser).
  function annotationSteps(shell) {
    const A = BILINGUAL.annotation;
    return shell ? [A.steps[0], A.shellSteps[0], A.shellSteps[1], A.steps[3]] : A.steps;
  }

  // View model of Settings › Annotation. Web: the steps only (a missing ability is absent, not greyed). Shell: the button, a polite
  // status region that exists before it is filled, and the outcome of the last tap. The result is replaced, never stacked.
  function annotationView({ shell, outcome, busy }) {
    const A = BILINGUAL.annotation;
    const steps = annotationSteps(shell);
    if (!shell) return { steps, button: null, liveRegion: null, result: null };
    const text = outcome ? A.result[outcome] : null;
    const tone = { annotation: 'success', settings: 'warning', none: 'error' }[outcome];
    const badge = { annotation: 'ok', settings: 'aviso / notice', none: 'no' }[outcome];
    return {
      steps,
      button: {
        es: A.openButton.es,
        en: A.openButton.en,
        ariaLabel: `${A.openButton.es} / ${A.openButton.en}`,
        ariaBusy: !!busy,
        icon: 'settings'
      },
      liveRegion: { role: 'status', ariaLive: 'polite' },
      result: text ? { tone, badge, es: text.es, en: text.en } : null
    };
  }

  // 'annotation' | 'settings' | 'none' — what the shell managed to open for the teacher.
  async function runOpenAnnotationSettings(bridge) {
    try {
      const r = await bridge.openAnnotationSettings();
      return r && SHELL_ANNOTATION_OUTCOMES.includes(r.opened) ? r.opened : 'none';
    } catch (e) { return 'none'; }
  }

  // One line for Settings, from bridge `info`; null when there is nothing trustworthy to print (never a placeholder).
  function shellVersionLine(info) {
    if (!info || !isString(info.shellVersionName) || !Number.isInteger(info.shellVersionCode) || !Number.isInteger(info.contractVersion)) return null;
    const webView = isString(info.webViewVersion) && info.webViewVersion ? ` · WebView ${info.webViewVersion}` : '';
    return `Pizarra Android ${info.shellVersionName} (${info.shellVersionCode}) · puente / bridge v${info.contractVersion}${webView}`;
  }

  // Offline shell (AC23). Silent: no service worker support, a non-http(s) page (file:) or a failed registration all resolve false.
  async function registerServiceWorker({ navigator, location }) {
    try {
      if (!navigator || !('serviceWorker' in navigator)) return false;
      if (!location || (location.protocol !== 'https:' && location.protocol !== 'http:')) return false;
      await navigator.serviceWorker.register('sw.js');
      return true;
    } catch (e) { return false; }
  }

  return {
    BILINGUAL,
    STROKE_WIDTH,
    SCALE_MIN,
    SCALE_MAX,
    gridLevels,
    fitStickyFont,
    SceneGraph,
    PdfDocument,
    WebCard,
    isInteractAllowed,
    safeWebUrl,
    railMetrics,
    pdfFitScale,
    RailState,
    WebViewer,
    toFrameSpace,
    fromFrameSpace,
    OverlayChip,
    LessonSerializer,
    ProbeGate,
    routePointerAction,
    objectToWorld,
    worldToObject,
    pointInObject,
    strokeNearPoint,
    bytesToBase64,
    base64ToBytes,
    ShellBridge,
    lessonFileName,
    saveFeedback,
    runSaveLesson,
    runOpenLink,
    annotationSteps,
    annotationView,
    runOpenAnnotationSettings,
    shellVersionLine,
    registerServiceWorker
  };
});

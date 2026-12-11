// tests/canvas-shell-ui.test.js — pizarra-webview-shell AC6/AC7/AC9/AC11 (copy)/AC14/AC23 (registration), UX §3–§5, §9, §10, §12.
// Spec: .tlk/features/2026-12-11-pizarra-webview-shell/spec.md; UX: ux-design.md; plan: tech-plan.md (§4 page adapter, §5 states).
// Red-first: the pure helpers below are not in canvas-core.js yet. They are the Node-testable seam under app.js (DOM wiring stays thin).
// Expected strings are the load-bearing copy deck of ux-design.md §9, written out verbatim (not read back from BILINGUAL).
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const core = require('../canvas/canvas-core.js');

const fn = (name) => { assert.equal(typeof core[name], 'function', `CanvasCore.${name} is not built yet`); return core[name]; };
const DATA = { version: 1, strokes: [], objects: [] };
const NAME = 'leccion-2026-12-11.json';
const NOW = new Date('2026-12-11T10:00:00Z');

// A bridge double that records calls. Each result is configurable.
function fakeBridge({ file = { ok: true, folder: 'Download', name: NAME }, external = { ok: true }, annotation = { opened: 'annotation' } } = {}) {
  const calls = [];
  return {
    calls,
    async saveFile(a) { calls.push(['saveFile', a]); return file; },
    async openExternal(u) { calls.push(['openExternal', u]); return external; },
    async openAnnotationSettings() { calls.push(['openAnnotationSettings']); return annotation; }
  };
}

describe('AC9: lesson file name', () => {
  it('lessonFileName is leccion-YYYY-MM-DD.json from the UTC date', () => {
    assert.equal(fn('lessonFileName')(NOW), NAME);
    assert.equal(fn('lessonFileName')(new Date('2027-01-02T23:59:59Z')), 'leccion-2027-01-02.json');
  });
});

describe('AC9: save feedback matrix (UX §5, S3)', () => {
  const fb = (o) => fn('saveFeedback')(o);

  it('web keeps today\'s toasts verbatim and clears the dirty flag', () => {
    assert.deepEqual(fb({ stored: true, file: null }), { es: 'Guardada', en: 'Saved', tone: 'success', icon: 'circle-check', clearDirty: true });
    assert.deepEqual(fb({ stored: false, file: null }), { es: 'Guardada solo como archivo: almacenamiento lleno', en: 'Saved as file only: storage full', tone: 'warning', icon: 'triangle-alert', clearDirty: true });
  });

  it('shell, both written: success toast names the real folder and file name, held 5 s', () => {
    const r = fb({ stored: true, file: { ok: true, folder: 'Download', name: 'leccion-2026-12-11 (1).json' } });
    assert.deepEqual(r, { es: 'Guardada en Download: leccion-2026-12-11 (1).json', en: 'Saved to Download: leccion-2026-12-11 (1).json', tone: 'success', icon: 'circle-check', ms: 5000, clearDirty: true });
  });

  it('shell, file failed but IndexedDB ok: warning, still counts as saved', () => {
    const r = fb({ stored: true, file: { ok: false } });
    assert.equal(r.es, 'Guardada en esta pizarra; el archivo no se pudo escribir');
    assert.equal(r.en, 'Saved on this board; the file could not be written');
    assert.equal(r.tone, 'warning');
    assert.equal(r.icon, 'triangle-alert');
    assert.equal(r.clearDirty, true);
  });

  it('shell, storage full but file ok: warning naming the file', () => {
    const r = fb({ stored: false, file: { ok: true, folder: 'Descargas', name: NAME } });
    assert.equal(r.es, `Guardada solo como archivo en Descargas: ${NAME}`);
    assert.equal(r.en, `Saved as file only to Descargas: ${NAME}`);
    assert.equal(r.tone, 'warning');
    assert.equal(r.ms, 5000);
    assert.equal(r.clearDirty, true);
  });

  it('shell, both failed: error, dirty flag stays set so the teacher can save again', () => {
    const r = fb({ stored: false, file: { ok: false } });
    assert.deepEqual(r, { es: 'No se pudo guardar', en: 'Could not save', tone: 'error', icon: 'circle-alert', clearDirty: false });
  });

  it('folder and file names are inserted literally (no $-pattern surprises)', () => {
    const r = fb({ stored: true, file: { ok: true, folder: '$&', name: "a $1 $' b.json" } });
    assert.equal(r.en, "Saved to $&: a $1 $' b.json");
  });
});

describe('AC9/AC6: runSaveLesson uses the bridge in the shell and <a download> on the web', () => {
  it('web (no bridge): stores, triggers the download once, never needs a bridge', async () => {
    let stored = 0, downloads = [];
    const r = await fn('runSaveLesson')({ bridge: null, data: DATA, now: NOW, store: async () => { stored++; }, download: (name, text) => downloads.push([name, text]) });
    assert.equal(stored, 1);
    assert.deepEqual(downloads, [[NAME, JSON.stringify(DATA)]]);
    assert.equal(r.es, 'Guardada');
    assert.equal(r.clearDirty, true);
  });

  it('shell: stores, sends the file through saveFile with the lesson JSON, and does NOT use the <a download> path', async () => {
    const bridge = fakeBridge();
    let downloads = 0, stored = 0;
    const r = await fn('runSaveLesson')({ bridge, data: DATA, now: NOW, store: async () => { stored++; }, download: () => { downloads++; } });
    assert.equal(stored, 1);
    assert.equal(downloads, 0);
    assert.deepEqual(bridge.calls, [['saveFile', { name: NAME, mime: 'application/json', text: JSON.stringify(DATA) }]]);
    assert.equal(r.es, `Guardada en Download: ${NAME}`);
  });

  it('IndexedDB failing does not stop the file: web downloads, shell still calls saveFile', async () => {
    const boom = async () => { throw new Error('QuotaExceededError'); };
    let downloads = 0;
    const web = await fn('runSaveLesson')({ bridge: null, data: DATA, now: NOW, store: boom, download: () => { downloads++; } });
    assert.equal(downloads, 1);
    assert.equal(web.tone, 'warning');
    const bridge = fakeBridge();
    const shell = await fn('runSaveLesson')({ bridge, data: DATA, now: NOW, store: boom, download: () => { downloads++; } });
    assert.equal(bridge.calls.length, 1);
    assert.equal(downloads, 1);
    assert.equal(shell.es, `Guardada solo como archivo en Download: ${NAME}`);
  });

  it('shell with both failing keeps the lesson dirty', async () => {
    const r = await fn('runSaveLesson')({ bridge: fakeBridge({ file: { ok: false } }), data: DATA, now: NOW, store: async () => { throw new Error('x'); }, download: () => {} });
    assert.equal(r.clearDirty, false);
    assert.equal(r.tone, 'error');
  });
});

describe('AC11/AC6: web card "open" (UX §10, S6)', () => {
  const link = (o) => fn('runOpenLink')(o);

  it('a refused URL toasts the existing blocked-URL error and opens nothing, web or shell', async () => {
    for (const url of ['javascript:alert(1)', 'ftp://example.com/', 'file:///sdcard/x']) {
      let opened = 0;
      const bridge = fakeBridge();
      const web = await link({ bridge: null, url, openWindow: () => { opened++; return {}; } });
      const shell = await link({ bridge, url, openWindow: () => { opened++; return {}; } });
      assert.equal(opened, 0, url);
      assert.equal(bridge.calls.length, 0, url);
      for (const r of [web, shell]) { assert.equal(r.es, 'Enlace no permitido: solo http(s)'); assert.equal(r.tone, 'error'); }
    }
  });

  it('web: window.open as today; the opener is cut; a blocked pop-up warns', async () => {
    const w = { opener: 'page' };
    const ok = await link({ bridge: null, url: 'https://example.com/', openWindow: (u, t) => { assert.equal(u, 'https://example.com/'); assert.equal(t, '_blank'); return w; } });
    assert.equal(w.opener, null);
    assert.deepEqual(ok, { es: 'Abierto en otra pestaña: la lección sigue aquí', en: 'Opened in a new tab: the lesson stays here', tone: 'info', icon: 'external-link' });
    const blocked = await link({ bridge: null, url: 'https://example.com/', openWindow: () => null });
    assert.deepEqual(blocked, { es: 'Permite ventanas emergentes', en: 'Allow pop-ups', tone: 'warning', icon: 'triangle-alert' });
  });

  it('shell: goes through openExternal, says "browser", never calls window.open, never shows the pop-up warning', async () => {
    const bridge = fakeBridge();
    let opened = 0;
    const r = await link({ bridge, url: 'https://example.com/a', openWindow: () => { opened++; return {}; } });
    assert.equal(opened, 0);
    assert.deepEqual(bridge.calls, [['openExternal', 'https://example.com/a']]);
    assert.deepEqual(r, { es: 'Abierto en el navegador: la lección sigue en Pizarra', en: 'Opened in the browser: the lesson stays in Pizarra', tone: 'info', icon: 'external-link' });
  });

  it('shell: no browser resolves -> error toast, no pop-up warning', async () => {
    const r = await link({ bridge: fakeBridge({ external: { ok: false } }), url: 'https://example.com/', openWindow: () => ({}) });
    assert.equal(r.es, 'No se pudo abrir el enlace');
    assert.equal(r.en, 'Could not open the link');
    assert.equal(r.tone, 'error');
    assert.doesNotMatch(r.es + r.en, /emergentes|pop-up/i);
  });
});

describe('AC14: Annotation section, steps and result (UX §3, §9, §12)', () => {
  const view = (o) => fn('annotationView')(o);
  const WEB_STEPS = core.BILINGUAL.annotation.steps;

  it('web: no button, no live region, no result — a missing ability is absent, not greyed (D3, AC6)', () => {
    const v = view({ shell: false, outcome: null, busy: false });
    assert.equal(v.button, null);
    assert.equal(v.liveRegion, null);
    assert.equal(v.result, null);
    assert.deepEqual(v.steps, WEB_STEPS);
    assert.equal(WEB_STEPS.length, 4);
    assert.match(WEB_STEPS[2].en, /browser's switch/, 'web keeps today\'s step 3 (it names the browser)');
  });

  it('shell: button with both languages in its name, secondary board style, not busy, result still empty', () => {
    const v = view({ shell: true, outcome: null, busy: false });
    assert.deepEqual(v.button, {
      es: 'Abrir ajustes de Annotation', en: 'Open Annotation settings',
      ariaLabel: 'Abrir ajustes de Annotation / Open Annotation settings', ariaBusy: false, icon: 'settings'
    });
    assert.equal(v.result, null);
  });

  it('shell: the result region is a polite status region that exists before it is filled (read on return, UX §12)', () => {
    const v = view({ shell: true, outcome: null, busy: false });
    assert.deepEqual(v.liveRegion, { role: 'status', ariaLive: 'polite' });
  });

  it('shell: busy sets aria-busy on the button for the call; no spinner flag', () => {
    const v = view({ shell: true, outcome: null, busy: true });
    assert.equal(v.button.ariaBusy, true);
    assert.equal('spinner' in v, false);
  });

  it('shell steps: 1 and 4 are today\'s copy, 2 and 3 name Pizarra and never say "turn off the browser" (UX §9, §14 item 1)', () => {
    const steps = view({ shell: true, outcome: null, busy: false }).steps;
    assert.equal(steps.length, 4);
    assert.deepEqual(steps[0], WEB_STEPS[0]);
    assert.deepEqual(steps[3], WEB_STEPS[3]);
    assert.deepEqual(steps[1], { es: 'Deja el interruptor general en ON y busca Pizarra en la lista.', en: 'Leave the main switch ON and find Pizarra in the list.' });
    assert.deepEqual(steps[2], { es: 'Apaga el interruptor de Pizarra. El del navegador puede quedarse en ON.', en: 'Turn off the switch for Pizarra. The browser\'s switch can stay ON.' });
    assert.deepEqual(core.annotationSteps(true), steps);
    assert.deepEqual(core.annotationSteps(false), WEB_STEPS);
  });

  it('result: annotation -> ok / success; settings (OQ2 fallback) -> notice / warning; none -> no / error, each with the deck copy', () => {
    const r = (outcome) => view({ shell: true, outcome, busy: false }).result;
    assert.deepEqual(r('annotation'), { tone: 'success', badge: 'ok', es: 'Ajustes de Annotation abiertos. Apaga Pizarra en la lista.', en: 'Annotation settings opened. Turn Pizarra off in the list.' });
    assert.deepEqual(r('settings'), { tone: 'warning', badge: 'aviso / notice', es: 'Se abrieron los Ajustes de Android. Sigue los pasos 1–3 desde «SMART».', en: 'Android Settings opened. Follow steps 1–3 from «SMART».' });
    assert.deepEqual(r('none'), { tone: 'error', badge: 'no', es: 'No se pudieron abrir los ajustes. Sigue los pasos en la pantalla.', en: 'Could not open settings. Follow the steps on the display.' });
  });

  it('result is replaced, not stacked: one result per view, and the button stays enabled after every outcome (retry)', () => {
    for (const outcome of ['annotation', 'settings', 'none']) {
      const v = view({ shell: true, outcome, busy: false });
      assert.equal(Array.isArray(v.result), false);
      assert.equal(v.button.ariaBusy, false);
    }
  });

  it('AC3: no outcome ever reports the Overlay state (the page cannot know it, and Overlay-on is not an error)', () => {
    for (const outcome of ['annotation', 'settings', 'none']) {
      const r = view({ shell: true, outcome, busy: false }).result;
      assert.doesNotMatch(`${r.es} ${r.en}`, /overlay/i, outcome);
    }
  });

  it('web ignores an outcome (nothing can have been tapped)', () => {
    assert.equal(view({ shell: false, outcome: 'none', busy: false }).result, null);
  });
});

describe('AC14: runOpenAnnotationSettings', () => {
  it('returns the shell\'s outcome (annotation | settings | none)', async () => {
    for (const opened of ['annotation', 'settings', 'none']) {
      const bridge = fakeBridge({ annotation: { opened } });
      assert.equal(await fn('runOpenAnnotationSettings')(bridge), opened);
      assert.deepEqual(bridge.calls, [['openAnnotationSettings']]);
    }
  });
});

describe('AC7: version line (UX §4, S2)', () => {
  const line = (info) => fn('shellVersionLine')(info);

  it('shows shell version and code, bridge contract version and WebView version on one line', () => {
    assert.equal(line({ shellVersionName: '1.0.0', shellVersionCode: 12, contractVersion: 1, webViewVersion: '131.0.6778.135' }),
      'Pizarra Android 1.0.0 (12) · puente / bridge v1 · WebView 131.0.6778.135');
  });

  it('a WebView version the shell could not read is left out, nothing else is invented', () => {
    assert.equal(line({ shellVersionName: '1.0.0', shellVersionCode: 12, contractVersion: 1 }), 'Pizarra Android 1.0.0 (12) · puente / bridge v1');
  });

  it('a contract version the page does not know is still shown, without a warning', () => {
    const out = line({ shellVersionName: '2.0.0', shellVersionCode: 30, contractVersion: 7, webViewVersion: '140.0.0.0' });
    assert.equal(out, 'Pizarra Android 2.0.0 (30) · puente / bridge v7 · WebView 140.0.0.0');
  });

  it('no info (web, failed or timed-out bridge): no line, never a placeholder', () => {
    for (const bad of [null, undefined, {}, { shellVersionName: '1.0.0' }]) assert.equal(line(bad), null);
  });
});

describe('AC23: service worker registration is feature-detected and silent', () => {
  const reg = (env) => fn('registerServiceWorker')(env);
  const env = (protocol, serviceWorker) => ({ navigator: serviceWorker === undefined ? {} : { serviceWorker }, location: { protocol } });

  it('no serviceWorker in navigator: nothing is attempted, resolves false', async () => {
    assert.equal(await reg(env('https:')), false);
  });

  it('only http(s) pages register; file: does not', async () => {
    for (const protocol of ['https:', 'http:']) {
      const calls = [];
      assert.equal(await reg(env(protocol, { register: async (u) => { calls.push(u); return {}; } })), true, protocol);
      assert.equal(calls.length, 1);
      assert.match(calls[0], /(^|\/)sw\.js$/);
    }
    let called = 0;
    assert.equal(await reg(env('file:', { register: async () => { called++; return {}; } })), false);
    assert.equal(called, 0);
  });

  it('a rejected or throwing register is swallowed: resolves false, the page keeps working', async () => {
    assert.equal(await reg(env('https:', { register: async () => { throw new Error('SecurityError'); } })), false);
    assert.equal(await reg(env('https:', { register: () => { throw new Error('sync'); } })), false);
  });
});

describe('copy deck: every new in-page string has ES and EN', () => {
  it('feedback objects and results carry non-empty es and en', () => {
    const outs = [
      core.saveFeedback && core.saveFeedback({ stored: true, file: { ok: true, folder: 'D', name: 'n' } }),
      core.saveFeedback && core.saveFeedback({ stored: true, file: { ok: false } }),
      core.saveFeedback && core.saveFeedback({ stored: false, file: { ok: false } })
    ];
    assert.ok(outs.every(Boolean), 'CanvasCore.saveFeedback is not built yet');
    for (const o of outs) { assert.ok(o.es.length > 0 && o.en.length > 0); assert.notEqual(o.es, o.en); }
  });
});

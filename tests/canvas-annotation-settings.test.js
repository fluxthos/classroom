// tests/canvas-annotation-settings.test.js — the written SMARTInk annotation steps are bilingual.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const core = require('../canvas/canvas-core.js');

describe('annotation copy is bilingual', () => {
  const A = core.BILINGUAL.annotation;
  const pair = p => typeof p.es === 'string' && p.es.length > 0 && typeof p.en === 'string' && p.en.length > 0;
  it('every string has es and en', () => {
    for (const k of ['heading', 'note']) assert.ok(pair(A[k]), k);
    assert.ok(A.steps.length >= 3 && A.steps.every(pair));
  });
});

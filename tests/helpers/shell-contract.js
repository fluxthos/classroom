'use strict';
// tests/helpers/shell-contract.js — shared by the Node side of the bridge contract tests (AC5).
// The contract file is canvas/shell-bridge.contract.json; the shell's JVM tests read the same file.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const CONTRACT_PATH = path.join(ROOT, 'canvas', 'shell-bridge.contract.json');

const loadContract = () => JSON.parse(fs.readFileSync(CONTRACT_PATH, 'utf8'));

// Returns a list of problems (empty = value matches the field map). Strict: unknown fields are problems.
function validateShape(fields, value) {
  const problems = [];
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return ['not an object'];
  for (const [name, spec] of Object.entries(fields)) {
    if (!(name in value)) { if (!spec.optional) problems.push(`missing ${name}`); continue; }
    const v = value[name];
    const ok = spec.type === 'string' ? typeof v === 'string'
      : spec.type === 'integer' ? Number.isInteger(v)
        : spec.type === 'boolean' ? typeof v === 'boolean'
          : spec.type === 'string[]' ? Array.isArray(v) && v.every((x) => typeof x === 'string')
            : false;
    if (!ok) { problems.push(`${name}: not ${spec.type}`); continue; }
    if (spec.enum && !spec.enum.includes(v)) problems.push(`${name}: not in enum`);
    if (spec.pattern && !new RegExp(spec.pattern).test(v)) problems.push(`${name}: pattern`);
  }
  for (const name of Object.keys(value)) if (!(name in fields)) problems.push(`unknown ${name}`);
  return problems;
}

// Reference implementation of the navigation rule written in the contract (policy.navigationRule). The JVM UrlPolicy must agree
// with the same vectors; this function proves the vectors say what the rule says.
function referenceNavigation(url, contract = loadContract()) {
  let u;
  try { u = new URL(url); } catch (_) { return 'block'; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'block';
  const start = new URL(contract.policy.startUrl);
  const stays = u.protocol === start.protocol && u.hostname === start.hostname && u.port === start.port &&
    !u.username && !u.password && u.pathname.startsWith(start.pathname);
  return stays ? 'stay' : 'external';
}

// A MessagePort-like object as exposed by androidx.webkit addWebMessageListener: postMessage(string), addEventListener('message').
// `respond(requestObject)` returns the reply object to deliver (or null/undefined for silence).
function fakePort(respond) {
  const listeners = [];
  const sent = [];
  const port = {
    sent,
    postMessage(text) {
      const req = JSON.parse(text);
      sent.push(req);
      const reply = respond ? respond(req) : null;
      if (reply != null) queueMicrotask(() => listeners.forEach((l) => l({ data: typeof reply === 'string' ? reply : JSON.stringify(reply) })));
    },
    addEventListener(type, fn) { if (type === 'message') listeners.push(fn); },
    emit(data) { listeners.forEach((l) => l({ data })); }
  };
  return port;
}

const okReply = (req, result) => ({ v: req.v, id: req.id, ok: true, result });
const failReply = (req, error) => ({ v: req.v, id: req.id, ok: false, error });

module.exports = { ROOT, CONTRACT_PATH, loadContract, validateShape, referenceNavigation, fakePort, okReply, failReply };

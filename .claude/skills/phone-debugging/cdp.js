#!/usr/bin/env node
'use strict';
// cdp.js - evaluate one JavaScript expression in a page of the phone's browser over the DevTools port that
// `phone.sh cdp` forwards (http://localhost:9222). Node 22+ (global WebSocket, fetch).
// Usage: node cdp.js list | node cdp.js <pageIndex> '<expression>'     prints the value as JSON.
// Read-only use: inspect state (referrer, scroll containers, text on screen). Do not script a page into a state it
// did not reach by itself.

const PORT = process.env.PHONE_CDP_PORT || '9222';

async function main() {
  const pages = (await (await fetch(`http://localhost:${PORT}/json`)).json()).filter((p) => p.type === 'page');
  const [idx, expr] = [process.argv[2], process.argv[3]];
  if (idx === 'list' || idx === undefined) {
    pages.forEach((p, i) => console.log(`${i}  ${p.url}  ${p.title}`));
    return;
  }
  const page = pages[Number(idx)];
  if (!page || !expr) { console.error('usage: cdp.js list | cdp.js <pageIndex> <expression>'); process.exit(2); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('cannot open the page websocket')); });
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true } }));
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id !== 1) return;
    if (d.result.exceptionDetails) { console.error(d.result.exceptionDetails.exception?.description || 'evaluation failed'); process.exit(1); }
    console.log(JSON.stringify(d.result.result.value ?? null, null, 1));
    process.exit(0);
  };
}
main().catch((e) => { console.error(e.message); process.exit(1); });

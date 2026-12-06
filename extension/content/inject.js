/**
 * Content script: receives mapped game actions from the service worker and
 * injects KeyboardEvents into the focused browser-game page.
 */

const PULSE_MS = 120;
const heldCodes = new Set();

function dispatchViaDom(code, keyType) {
  // One event per key, built in the page's world by page-hook.js so games that read
  // keyCode / which, or listen on document or a focused canvas, see it too.
  document.dispatchEvent(
    new CustomEvent('gnaa-key', { detail: JSON.stringify({ code, type: keyType }) })
  );
}

function applyKey(code, state) {
  if (!code) return;
  if (state === 'down') {
    if (heldCodes.has(code)) return;
    heldCodes.add(code);
    dispatchViaDom(code, 'keydown');
  } else if (state === 'up') {
    if (!heldCodes.has(code)) return;
    heldCodes.delete(code);
    dispatchViaDom(code, 'keyup');
  } else if (state === 'pulse') {
    dispatchViaDom(code, 'keydown');
    setTimeout(() => dispatchViaDom(code, 'keyup'), PULSE_MS);
  }
}

function releaseAll() {
  for (const code of [...heldCodes]) {
    heldCodes.delete(code);
    dispatchViaDom(code, 'keyup');
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return;
  if (msg.type === 'gnaa-apply') {
    applyKey(msg.code, msg.state || 'pulse');
    sendResponse({ ok: true });
    return true;
  }
  if (msg.type === 'gnaa-release-all') {
    releaseAll();
    sendResponse({ ok: true });
    return true;
  }
});

chrome.runtime.sendMessage({ type: 'gnaa-content-ready', url: location.href }).catch(() => {});

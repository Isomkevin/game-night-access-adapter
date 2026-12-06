/**
 * MAIN-world key dispatcher (registered in manifest.json with "world": "MAIN").
 *
 * inject.js (isolated world) asks for a key with a `gnaa-key` event; this script builds
 * the KeyboardEvent in the page's own world so the legacy fields older games read
 * (`keyCode`, `which`) are visible to them — properties set from the isolated world are
 * not. Exactly one event per key, fired at the focused element so it bubbles through
 * document and window: games listening on any of them, or on a focused canvas, see it.
 */
(function gnaaPageKeys() {
  if (window.__gnaaPageKeys) return;
  window.__gnaaPageKeys = true;

  const NAMED = {
    Space: [' ', 32], Enter: ['Enter', 13], NumpadEnter: ['Enter', 13], Escape: ['Escape', 27],
    Backspace: ['Backspace', 8], Tab: ['Tab', 9], Delete: ['Delete', 46], Insert: ['Insert', 45],
    Home: ['Home', 36], End: ['End', 35], PageUp: ['PageUp', 33], PageDown: ['PageDown', 34],
    ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40],
    ShiftLeft: ['Shift', 16], ShiftRight: ['Shift', 16], ControlLeft: ['Control', 17], ControlRight: ['Control', 17],
    AltLeft: ['Alt', 18], AltRight: ['Alt', 18], MetaLeft: ['Meta', 91], MetaRight: ['Meta', 92],
  };

  /** @param {string} code  KeyboardEvent.code → [key, keyCode] */
  function describe(code) {
    if (NAMED[code]) return NAMED[code];
    let m = /^Key([A-Z])$/.exec(code);
    if (m) return [m[1].toLowerCase(), m[1].charCodeAt(0)];
    m = /^Digit([0-9])$/.exec(code);
    if (m) return [m[1], 48 + Number(m[1])];
    m = /^Numpad([0-9])$/.exec(code);
    if (m) return [m[1], 96 + Number(m[1])];
    m = /^F([1-9]|1[0-2])$/.exec(code);
    if (m) return [code, 111 + Number(m[1])];
    return [code, 0];
  }

  document.addEventListener('gnaa-key', (event) => {
    let req;
    try {
      req = JSON.parse(event.detail);
    } catch {
      return;
    }
    if (!req || typeof req.code !== 'string' || (req.type !== 'keydown' && req.type !== 'keyup')) return;
    const [key, keyCode] = describe(req.code);
    const ev = new KeyboardEvent(req.type, { key, code: req.code, bubbles: true, cancelable: true, composed: true });
    for (const prop of ['keyCode', 'which']) {
      Object.defineProperty(ev, prop, { get: () => keyCode });
    }
    const target = document.activeElement && document.activeElement !== document.body
      ? document.activeElement
      : document.body || document.documentElement;
    target.dispatchEvent(ev);
  });
})();

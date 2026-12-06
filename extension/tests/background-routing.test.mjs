// The real service worker with a fake desktop adapter (HTTP) and a fake game tab:
// every press reaches exactly one of them, and an up always follows its down.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(setImmediate); };

async function loadBackground(globals) {
  const context = vm.createContext({ console, ...globals });
  const modules = new Map();
  async function moduleAt(url) {
    if (modules.has(url.href)) return modules.get(url.href);
    const module = new vm.SourceTextModule(await readFile(url, 'utf8'), { context, identifier: url.href });
    modules.set(url.href, module);
    return module;
  }
  const entry = await moduleAt(new URL('background.js', root));
  await entry.link((specifier, parent) => moduleAt(new URL(specifier, parent.identifier)));
  await entry.evaluate();
  await flush();
}

function harness({ adapterOnline, adapterVersion = '0.2.8', profile }) {
  const adapter = { online: adapterOnline, presses: [] };
  const delivered = [];
  const intervals = [];
  const listeners = [];
  const settings = profile ? { gameProfile: profile } : {};
  const session = {};
  const event = () => ({ addListener() {} });
  const json = (body) => ({ json: async () => body });
  const fetch = async (url, init = {}) => {
    if (!adapter.online) throw new TypeError('Failed to fetch');
    const path = new URL(url).pathname;
    if (path === '/api/v1/health') return json({ ok: true, data: { status: 'ok', version: adapterVersion } });
    if (path === '/api/v1/mappings') {
      return json({ ok: true, data: { rules: [{ id: 'tilt-forward', label: 'Accelerate', keys: ['w'] }] } });
    }
    if (path === '/api/v1/press') {
      const body = JSON.parse(init.body);
      if (body.keys) {
        // 0.2.7 and older only know mapping ids.
        if (adapterVersion === '0.2.7') return json({ ok: false, error: { code: 'INVALID_PAYLOAD', message: 'mapping is required' } });
        adapter.presses.push([`keys:${body.keys.join('+')}`, body.state]);
        return json({ ok: true, data: { mapping: `keys:${body.keys.join('+')}`, label: body.keys.join('+').toUpperCase(), keys: body.keys, state: body.state } });
      }
      adapter.presses.push([body.mapping, body.state]);
      return json({ ok: true, data: { mapping: body.mapping, label: 'Accelerate', keys: ['w'], state: body.state } });
    }
    if (path === '/api/v1/press/release-all') {
      adapter.presses.push(['*', 'release-all']);
      return json({ ok: true, data: { held: [] } });
    }
    return json({ ok: false, error: { code: 'NOT_FOUND', message: 'Endpoint not found' } });
  };
  class Socket {
    static OPEN = 1; static CONNECTING = 0;
    constructor() { this.readyState = 0; }
    addEventListener() {}
    send() {}
    close() {}
  }
  const globals = {
    fetch,
    AbortController,
    WebSocket: Socket,
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: (id) => { if (intervals[id - 1]) intervals[id - 1].cleared = true; },
    chrome: {
      storage: {
        local: { get: async () => ({ ...settings }), set: async (patch) => Object.assign(settings, patch) },
        session: {
          get: async (keys) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map((k) => [k, session[k]])),
          set: async (patch) => Object.assign(session, patch),
          remove: async () => {},
        },
        onChanged: event(),
      },
      runtime: { onInstalled: event(), onStartup: event(), onMessage: { addListener: (fn) => listeners.push(fn) } },
      action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
      commands: { onCommand: event() },
      tabs: {
        query: async () => [{ id: 7 }],
        sendMessage: async (_tab, message) => delivered.push(message),
        onRemoved: event(),
      },
    },
  };
  const pad = async (action, state) => {
    let result;
    listeners[0]({ type: 'gnaa-demo-input', action, state }, {}, (r) => { result = r; });
    await flush();
    return result;
  };
  const renew = async () => {
    // The 1 s lease-renewal interval (not the 8 s warm-up).
    for (const t of intervals) if (t.ms === 1000 && !t.cleared) t.fn();
    await flush();
  };
  const tabKeys = () => delivered.filter((m) => m.type === 'gnaa-apply').map((m) => [m.code, m.state]);
  const holdPresses = (id = 'tilt-forward') => adapter.presses.filter(([m]) => m === id);
  const voice = async (action, state) => {
    let result;
    listeners[0]({ type: 'gnaa-voice-input', action, state }, {}, (r) => { result = r; });
    await flush();
    return result;
  };
  return { adapter, globals, pad, voice, renew, tabKeys, holdPresses };
}

test('desktop adapter 0.2.7: pad hold uses its racing mapping, only there, renewed past the 2.5 s lease', async () => {
  const h = harness({ adapterOnline: true, adapterVersion: '0.2.7' });
  await loadBackground(h.globals);
  const res = await h.pad('throttle', 'down');
  assert.equal(res.target, 'adapter');
  await h.renew();
  await h.renew();
  await h.renew();
  await h.pad('throttle', 'up');
  assert.deepEqual(h.holdPresses(), [
    ['tilt-forward', 'down'], ['tilt-forward', 'down'], ['tilt-forward', 'down'], ['tilt-forward', 'down'],
    ['tilt-forward', 'up'],
  ]);
  assert.deepEqual(h.tabKeys(), [], 'nothing was also injected into the tab');
});

test('adapter closes mid-hold: the release does not leak into the tab as a stray keyup', async () => {
  const h = harness({ adapterOnline: true });
  await loadBackground(h.globals);
  await h.pad('throttle', 'down');
  h.adapter.online = false;
  await h.pad('throttle', 'up');
  assert.deepEqual(h.tabKeys(), []);
});

test('adapter starts mid-hold: the release goes to the tab that got the press', async () => {
  const h = harness({ adapterOnline: false });
  await loadBackground(h.globals);
  const res = await h.pad('throttle', 'down');
  assert.equal(res.target, 'tab');
  h.adapter.online = true;
  await h.pad('throttle', 'up');
  assert.deepEqual(h.tabKeys(), [['KeyW', 'down'], ['KeyW', 'up']]);
  assert.deepEqual(h.adapter.presses, [], 'adapter never got a lone keyup');
});

test('no desktop adapter: on-screen pad still drives the browser tab', async () => {
  const h = harness({ adapterOnline: false });
  await loadBackground(h.globals);
  await h.pad('steerLeft', 'down');
  await h.pad('steerLeft', 'up');
  await h.pad('boost', 'pulse');
  assert.deepEqual(h.tabKeys(), [['KeyA', 'down'], ['KeyA', 'up'], ['Space', 'pulse']]);
});

test('desktop adapter 0.2.8: presses the key chosen in Setup, for racing and other games', async () => {
  const h = harness({ adapterOnline: true });
  await loadBackground(h.globals);
  await h.pad('throttle', 'down');
  await h.renew();
  await h.pad('throttle', 'up');
  assert.deepEqual(h.holdPresses('keys:w'), [['keys:w', 'down'], ['keys:w', 'down'], ['keys:w', 'up']]);
  assert.deepEqual(h.tabKeys(), []);
});

test('platformer profile through the desktop adapter: jump presses Space', async () => {
  const h = harness({ adapterOnline: true, profile: 'platformer' });
  await loadBackground(h.globals);
  const res = await h.pad('jump', 'down');
  assert.equal(res.target, 'adapter');
  await h.pad('jump', 'up');
  const said = await h.voice('down', 'down');
  await h.voice('down', 'up');
  assert.deepEqual(h.adapter.presses, [['keys:space', 'down'], ['keys:space', 'up'], ['keys:down', 'down'], ['keys:down', 'up']]);
  assert.equal(said.ok, true);
});

test('puzzle profile in the browser tab: arrow taps and Enter, nothing racing', async () => {
  const h = harness({ adapterOnline: false, profile: 'puzzle' });
  await loadBackground(h.globals);
  await h.pad('left', 'pulse');
  await h.voice('select', 'pulse');
  const unused = await h.voice('gearUp', 'pulse');
  assert.deepEqual(h.tabKeys(), [['ArrowLeft', 'pulse'], ['Enter', 'pulse']]);
  assert.equal(unused.ok, false);
  assert.match(unused.error, /Puzzle/);
});

test('old desktop adapter + a non-racing key: refused with an update hint, not doubled into the tab', async () => {
  const h = harness({ adapterOnline: true, adapterVersion: '0.2.7', profile: 'platformer' });
  await loadBackground(h.globals);
  const res = await h.pad('jump', 'pulse');
  assert.equal(res.ok, false);
  assert.ok(/0\.2\.8/.test(res.error) || /mapping/i.test(res.error), res.error);
  assert.deepEqual(h.tabKeys(), []);
});

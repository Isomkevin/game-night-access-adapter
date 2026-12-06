import test from 'node:test';
import assert from 'node:assert/strict';
import { InputRouter } from '../lib/input-router.js';

function fixture({ adapter = 'ok', usable = true } = {}) {
  const log = [];
  let clock = 0;
  let tickFn = null;
  const outcomes = { value: adapter };
  const router = new InputRouter({
    adapterUsable: () => usable,
    adapterPress: async (action, state) => {
      log.push(['adapter', action, state]);
      const outcome = typeof outcomes.value === 'function' ? outcomes.value(action, state) : outcomes.value;
      return { outcome };
    },
    tabApply: async (_id, code, state) => log.push(['tab', code, state]),
    adapterReleaseAll: async () => log.push(['adapter', '*', 'release-all']),
    now: () => clock,
    setInterval: (fn) => { tickFn = fn; return 1; },
    clearInterval: () => { tickFn = null; },
  });
  return {
    router, log, outcomes,
    advance(ms) { clock += ms; },
    async tick() { await router.tick(); },
    get renewing() { return tickFn !== null; },
  };
}

const W = { adapterAction: 'go', code: 'KeyW' };
const A = { adapterAction: 'turnLeft', code: 'KeyA' };

test('a hold goes to the adapter only, never also to the tab', async () => {
  const f = fixture();
  await f.router.handle({ source: 'demo', action: 'throttle', state: 'down' }, W);
  await f.router.handle({ source: 'demo', action: 'throttle', state: 'up' }, W);
  assert.deepEqual(f.log, [['adapter', 'go', 'down'], ['adapter', 'go', 'up']]);
});

test('the up follows the down even if the adapter vanished in between', async () => {
  const f = fixture();
  await f.router.handle({ source: 'demo', action: 'throttle', state: 'down' }, W);
  f.outcomes.value = 'offline';
  await f.router.handle({ source: 'demo', action: 'throttle', state: 'up' }, W);
  assert.ok(!f.log.some(([target]) => target === 'tab'), 'no stray keyup sent to the tab');
});

test('the up follows the down when the adapter appears mid-hold', async () => {
  const f = fixture({ adapter: 'offline' });
  await f.router.handle({ source: 'phone', action: 'tiltLeft', state: 'down' }, A);
  f.outcomes.value = 'ok';
  await f.router.handle({ source: 'phone', action: 'tiltLeft', state: 'up' }, A);
  assert.deepEqual(f.log.filter(([t]) => t === 'tab'), [['tab', 'KeyA', 'down'], ['tab', 'KeyA', 'up']]);
  assert.deepEqual(f.log.filter(([t]) => t === 'adapter'), [['adapter', 'turnLeft', 'down']]);
});

test('a timed-out press is not replayed into the tab (no double fire)', async () => {
  const f = fixture({ adapter: 'unknown' });
  await f.router.handle({ source: 'voice', action: 'boost', state: 'pulse' }, { adapterAction: 'boost', code: 'Space' });
  await f.router.handle({ source: 'demo', action: 'throttle', state: 'down' }, W);
  assert.ok(!f.log.some(([t]) => t === 'tab'));
  await f.router.handle({ source: 'demo', action: 'throttle', state: 'up' }, W);
  assert.deepEqual(f.log.at(-1), ['adapter', 'go', 'up'], 'timed-out hold is owned by the adapter, so its up goes there');
});

test('a refused press (Send keys off) is not sent to the tab either', async () => {
  const f = fixture({ adapter: 'refused' });
  const res = await f.router.handle({ source: 'demo', action: 'throttle', state: 'down' }, W);
  assert.equal(res.ok, false);
  assert.ok(!f.log.some(([t]) => t === 'tab'));
  assert.deepEqual(f.router.snapshot(), {});
});

test('an offline adapter falls back to the tab exactly once', async () => {
  const f = fixture({ adapter: 'offline' });
  await f.router.handle({ source: 'demo', action: 'boost', state: 'pulse' }, { adapterAction: 'boost', code: 'Space' });
  assert.deepEqual(f.log, [['adapter', 'boost', 'pulse'], ['tab', 'Space', 'pulse']]);
});

test('two sources holding the same key: released only after the last lets go', async () => {
  const f = fixture();
  await f.router.handle({ source: 'phone', action: 'tiltLeft', state: 'down' }, A);
  await f.router.handle({ source: 'demo', action: 'steerLeft', state: 'down' }, A);
  await f.router.handle({ source: 'demo', action: 'steerLeft', state: 'up' }, A);
  assert.deepEqual(f.log, [['adapter', 'turnLeft', 'down']], 'still held for the phone');
  await f.router.handle({ source: 'phone', action: 'tiltLeft', state: 'up' }, A);
  assert.deepEqual(f.log.at(-1), ['adapter', 'turnLeft', 'up']);
});

test('the same on the tab route', async () => {
  const f = fixture({ usable: false });
  await f.router.handle({ source: 'phone', action: 'tiltLeft', state: 'down' }, A);
  await f.router.handle({ source: 'demo', action: 'steerLeft', state: 'down' }, A);
  await f.router.handle({ source: 'phone', action: 'tiltLeft', state: 'up' }, A);
  assert.deepEqual(f.log, [['tab', 'KeyA', 'down']]);
  await f.router.handle({ source: 'demo', action: 'steerLeft', state: 'up' }, A);
  assert.deepEqual(f.log.at(-1), ['tab', 'KeyA', 'up']);
});

test('pad and phone holds are renewed so the 2.5 s adapter lease does not drop them', async () => {
  const f = fixture();
  await f.router.handle({ source: 'demo', action: 'throttle', state: 'down' }, W);
  assert.equal(f.renewing, true);
  await f.tick();
  await f.tick();
  assert.deepEqual(f.log.filter(([, , s]) => s === 'down').length, 3);
  await f.router.handle({ source: 'demo', action: 'throttle', state: 'up' }, W);
  assert.equal(f.renewing, false, 'renewal stops when nothing is held');
});

test('voice/camera holds are not renewed by the router; their refreshes are forwarded', async () => {
  const f = fixture();
  await f.router.handle({ source: 'voice', action: 'go', state: 'down' }, W);
  await f.tick();
  assert.equal(f.log.length, 1, 'router does not keep voice alive on its own');
  await f.router.handle({ source: 'voice', action: 'go', state: 'down' }, W);
  assert.equal(f.log.length, 2, 'voice keepalive reaches the adapter');
});

test('a self-refreshing hold that goes quiet is forgotten', async () => {
  const f = fixture();
  await f.router.handle({ source: 'camera', action: 'tiltLeft', state: 'down' }, A);
  f.advance(5000);
  await f.tick();
  assert.deepEqual(f.router.snapshot(), {});
  assert.deepEqual(f.log.at(-1), ['adapter', 'turnLeft', 'up']);
});

test('remapping mid-hold releases the old key first', async () => {
  const f = fixture({ usable: false });
  await f.router.handle({ source: 'phone', action: 'tiltLeft', state: 'down' }, A);
  await f.router.handle({ source: 'phone', action: 'tiltLeft', state: 'down' }, { adapterAction: 'turnRight', code: 'KeyD' });
  assert.deepEqual(f.log, [['tab', 'KeyA', 'down'], ['tab', 'KeyA', 'up'], ['tab', 'KeyD', 'down']]);
});

test('a pulse on a key that is already held does not release it', async () => {
  const f = fixture({ usable: false });
  await f.router.handle({ source: 'demo', action: 'throttle', state: 'down' }, W);
  await f.router.handle({ source: 'voice', action: 'go', state: 'pulse' }, W);
  assert.deepEqual(f.log, [['tab', 'KeyW', 'down']]);
});

test('renewal that finds the adapter gone drops its holds without moving them to the tab', async () => {
  const f = fixture();
  await f.router.handle({ source: 'demo', action: 'throttle', state: 'down' }, W);
  f.outcomes.value = 'offline';
  await f.tick();
  assert.deepEqual(f.router.snapshot(), {});
  assert.ok(!f.log.some(([t]) => t === 'tab'));
  assert.equal(f.renewing, false);
});

test('stop all releases both routes and forgets every hold', async () => {
  const f = fixture();
  await f.router.handle({ source: 'demo', action: 'throttle', state: 'down' }, W);
  await f.router.releaseAll();
  assert.deepEqual(f.log.at(-1), ['adapter', '*', 'release-all']);
  assert.deepEqual(f.router.snapshot(), {});
  await f.router.handle({ source: 'demo', action: 'throttle', state: 'up' }, W);
  assert.equal(f.log.at(-1)[2], 'release-all', 'late up after stop-all sends nothing');
});

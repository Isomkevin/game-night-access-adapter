import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  GAME_PROFILES, PICKABLE_KEY_CODES, adapterKeyName, getProfile, profileKeyCodes, profileRemap,
} from '../lib/game-profiles.js';
import { LOGICAL_INPUTS, DEFAULT_REMAP, resolveRemap } from '../lib/protocol.js';
import { DEFAULT_KEY_CODES, HOLD_ACTIONS } from '../lib/actions.js';

const logicalIds = new Set(LOGICAL_INPUTS.map((x) => x.id));

for (const profile of Object.values(GAME_PROFILES)) {
  test(`${profile.label}: every default mapping targets one of its own actions`, () => {
    const ids = profile.actions.map((x) => x.id);
    assert.equal(new Set(ids).size, ids.length, 'action ids are unique');
    for (const [input, action] of Object.entries(profile.remap)) {
      assert.ok(ids.includes(action), `${input} → ${action}`);
      assert.ok(input.startsWith('demo:') || logicalIds.has(input), `${input} is offered in Setup`);
    }
  });

  test(`${profile.label}: every default key can be pressed by both routes`, () => {
    for (const action of profile.actions) {
      assert.ok(PICKABLE_KEY_CODES.includes(action.key), `${action.id}: ${action.key} is pickable`);
      assert.ok(adapterKeyName(action.key), `${action.id}: desktop adapter can press ${action.key}`);
    }
  });

  test(`${profile.label}: phone, voice and camera all reach this game`, () => {
    const sources = new Set(Object.keys(profile.remap).map((id) => id.split(':')[0]));
    for (const s of ['phone', 'voice', 'camera']) assert.ok(sources.has(s), s);
    assert.ok(profile.remap['phone:a'] && profile.remap['phone:tiltLeft'], 'gamepad + tilt mapped');
  });
}

test('racing stays exactly the old defaults (saved settings keep working)', () => {
  assert.equal(DEFAULT_REMAP['voice:go'], 'throttle');
  assert.equal(DEFAULT_KEY_CODES.throttle, 'KeyW');
  assert.equal(DEFAULT_KEY_CODES.restart, 'Backspace');
  assert.equal(resolveRemap({}, 'phone:throttle'), 'throttle');
  assert.ok(HOLD_ACTIONS.has('steerLeft') && HOLD_ACTIONS.has('jump'));
});

test('a profile resolves inputs through its own defaults', () => {
  const p = profileRemap('platformer');
  assert.equal(resolveRemap({}, 'voice:jump', p), 'jump');
  assert.equal(resolveRemap({}, 'phone:a', profileRemap('puzzle')), 'select');
  assert.equal(resolveRemap({ 'voice:jump': '' }, 'voice:jump', p), null, 'player can turn an input off');
  assert.deepEqual(profileKeyCodes('topdown').moveUp, 'KeyW');
  assert.equal(getProfile('nope').id, 'racing');
});

test('key names for the desktop adapter', () => {
  assert.equal(adapterKeyName('KeyW'), 'w');
  assert.equal(adapterKeyName('ArrowLeft'), 'left');
  assert.equal(adapterKeyName('Escape'), 'esc');
  assert.equal(adapterKeyName('Digit7'), '7');
  assert.equal(adapterKeyName('F12'), 'f12');
  assert.equal(adapterKeyName('MediaPlayPause'), null);
});

test('packages/shared/game-profiles.js matches the vendored copy', async () => {
  const a = await readFile(new URL('../lib/game-profiles.js', import.meta.url), 'utf8');
  const b = await readFile(new URL('../../packages/shared/game-profiles.js', import.meta.url), 'utf8');
  assert.equal(a, b);
});

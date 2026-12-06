import test from 'node:test';
import assert from 'node:assert/strict';
import { switchProfile, profileForHost, activeProfileId } from '../lib/profile-store.js';

function area(initial = {}) {
  const data = structuredClone(initial);
  return {
    data,
    get: async (keys) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => k in data).map((k) => [k, structuredClone(data[k])])),
    set: async (patch) => Object.assign(data, structuredClone(patch)),
  };
}

test('switching profile brings its defaults and keeps the old profile\'s customizations', async () => {
  const store = area({ gameProfile: 'racing', remap: { 'voice:go': 'boost' }, keyCodes: { throttle: 'ArrowUp' } });
  const p = await switchProfile('platformer', { area: store });
  assert.equal(p.keyCodes.jump, 'Space');
  assert.equal(store.data.remap['voice:jump'], 'jump');
  assert.equal(await activeProfileId(store), 'platformer');
  await switchProfile('racing', { area: store });
  assert.equal(store.data.remap['voice:go'], 'boost', 'racing customization restored');
  assert.equal(store.data.keyCodes.throttle, 'ArrowUp');
  await switchProfile('racing', { area: store, reset: true });
  assert.equal(store.data.keyCodes.throttle, 'KeyW', 'reset brings defaults back');
});

test('a game site remembers its profile', async () => {
  const store = area();
  await switchProfile('puzzle', { area: store, host: 'play2048.co' });
  assert.equal(await profileForHost('play2048.co', store), 'puzzle');
  assert.equal(await profileForHost('other.example', store), null);
});

/**
 * Service worker: bridge WebSocket client + remap + fan-out to the pinned game tab
 * (or LibreCorsa demo hosts when nothing is pinned).
 */

import {
  DEFAULT_BRIDGE_WS,
  DEFAULT_BRIDGE_HTTP,
  isInputEvent,
  isSetRemapEvent,
  createHello,
  resolveRemap,
} from './lib/protocol.js';
import { DEFAULT_KEY_CODES } from './lib/actions.js';
import { DEFAULT_PROFILE_ID, getProfile, profileKeyCodes, profileRemap, adapterKeyName } from './lib/game-profiles.js';
import { CameraKeys } from './lib/camera-keys.js';
import { badgeForBridge, GAME_TAB_URLS, GAME_OPEN_URL } from './lib/status.js';
import { InputRouter } from './lib/input-router.js';
import { switchProfile, profileForHost } from './lib/profile-store.js';

const STORAGE_KEYS = {
  remap: 'remap',
  keyCodes: 'keyCodes',
  bridgeUrl: 'bridgeUrl',
  gameProfile: 'gameProfile',
};

const SESSION_KEYS = {
  targetTabId: 'targetTabId',
  targetTabTitle: 'targetTabTitle',
  targetTabUrl: 'targetTabUrl',
  targetTabHost: 'targetTabHost',
  cameraDockOpen: 'cameraDockOpen',
  voiceTabId: 'voiceTabId',
};

/**
 * @param {string} [wsUrl]
 */
function httpFromBridge(wsUrl) {
  try {
    const u = new URL(String(wsUrl || DEFAULT_BRIDGE_WS).replace(/^ws/i, 'http'));
    return `${u.protocol}//${u.host}`;
  } catch {
    return DEFAULT_BRIDGE_HTTP;
  }
}

function cameraEmbedUrl(wsUrl) {
  return `${httpFromBridge(wsUrl)}/camera/?embed=1`;
}

const ADAPTER_URL = 'http://127.0.0.1:8765';
const ADAPTER_RULES_TTL_MS = 60_000;
const ADAPTER_DOWN_RETRY_MS = 2000;
const ADAPTER_PRESS_TIMEOUT_MS = 400;
const ADAPTER_WARM_MS = 8000;

/** Built-in control → adapter mapping ids (pressed immediately; no mappings GET on the hot path). */
const VOICE_ADAPTER_DEFAULTS = {
  go: { id: 'tilt-forward', label: 'Accelerate', keys: ['w'] },
  stop: { id: 'tilt-back', label: 'Brake', keys: ['s'] },
  turnLeft: { id: 'tilt-left', label: 'Steer left', keys: ['a'] },
  turnRight: { id: 'tilt-right', label: 'Steer right', keys: ['d'] },
};
/** Popup / remap game actions → the same adapter actions voice uses. */
const GAME_TO_ADAPTER_ACTION = {
  throttle: 'go',
  brake: 'stop',
  steerLeft: 'turnLeft',
  steerRight: 'turnRight',
  shiftUp: 'gearUp',
  shiftDown: 'gearDown',
};
const VOICE_ADAPTER_LABEL_WORDS = {
  go: ['accelerate', 'throttle', 'forward', 'gas'],
  stop: ['brake', 'reverse'],
  turnLeft: ['left'],
  turnRight: ['right'],
  boost: ['boost', 'nitro'],
  pause: ['pause', 'menu'],
  gearUp: ['gear up', 'shift up', 'upshift'],
  gearDown: ['gear down', 'shift down', 'downshift'],
  aero: ['aero', 'drs', 'wing'],
  restart: ['restart', 'reset'],
};

const ADAPTER_TIMEOUT = Object.freeze({
  ok: false,
  target: 'adapter',
  timeout: true,
  error: 'The desktop adapter did not answer in time.',
});

function isTimeout(err) {
  return err?.name === 'AbortError';
}

function toAdapterAction(action) {
  return GAME_TO_ADAPTER_ACTION[action] || action;
}

let adapterRules = null;
let adapterRulesAt = 0;
let adapterDownAt = 0;
/** @type {Record<string, {id: string, label: string, keys: string[]}>} */
let voicePressMap = { ...VOICE_ADAPTER_DEFAULTS };
let adapterWarmTimer = null;
let adapterSeen = false;

async function adapterFetch(path, body, timeoutMs = 800) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${ADAPTER_URL}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      cache: 'no-store',
    });
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function rebuildVoicePressMap(rules) {
  const next = { ...VOICE_ADAPTER_DEFAULTS };
  const enabled = (rules || []).filter((r) => r.enabled !== false);
  for (const [action, def] of Object.entries(VOICE_ADAPTER_DEFAULTS)) {
    const byId = enabled.find((r) => r.id === def.id);
    if (byId) next[action] = { id: byId.id, label: byId.label, keys: [...byId.keys] };
  }
  for (const [action, words] of Object.entries(VOICE_ADAPTER_LABEL_WORDS)) {
    if (VOICE_ADAPTER_DEFAULTS[action]) continue;
    const hit = enabled.find((r) =>
      words.some((w) => String(r.label || '').toLowerCase().includes(w))
    );
    if (hit) next[action] = { id: hit.id, label: hit.label, keys: [...hit.keys] };
  }
  voicePressMap = next;
}

/** Mapping rules from the desktop adapter, or null when it isn't running. */
async function loadAdapterRules() {
  const now = Date.now();
  if (adapterRules && now - adapterRulesAt < ADAPTER_RULES_TTL_MS) return adapterRules;
  if (!adapterRules && now - adapterDownAt < ADAPTER_DOWN_RETRY_MS) return null;
  try {
    const body = await adapterFetch('/api/v1/mappings', undefined, 600);
    adapterRules = body?.data?.rules || [];
    adapterRulesAt = now;
    adapterSeen = true;
    rebuildVoicePressMap(adapterRules);
  } catch {
    adapterRules = null;
    adapterDownAt = now;
  }
  return adapterRules;
}

function warmAdapter() {
  loadAdapterRules().catch(() => {});
  adapterFetch('/api/v1/health', undefined, 400)
    .then((body) => {
      if (!body?.ok) return;
      adapterSeen = true;
      if (body.data?.version) adapterKeysApi = versionAtLeast(body.data.version, '0.2.8');
    })
    .catch(() => {});
}

function startAdapterWarm() {
  warmAdapter();
  if (adapterWarmTimer) return;
  adapterWarmTimer = setInterval(warmAdapter, ADAPTER_WARM_MS);
}

function stopAdapterWarm() {
  if (!adapterWarmTimer) return;
  clearInterval(adapterWarmTimer);
  adapterWarmTimer = null;
}

/**
 * Press a desktop-adapter mapping (system-wide keys for any focused game).
 * Hot path: one POST /press using the cached mapping id (no mappings GET).
 * @returns {Promise<{ok: boolean, target?: string, label?: string, keys?: string[], error?: string}|null>}
 *   `null` means the adapter is offline — caller may fall back to the browser tab.
 */
async function pressAdapterMapping(action, state) {
  const key = toAdapterAction(action);
  const cached = voicePressMap[key];
  if (cached && (adapterSeen || adapterRules)) {
    try {
      const body = await adapterFetch(
        '/api/v1/press',
        { mapping: cached.id, state },
        ADAPTER_PRESS_TIMEOUT_MS
      );
      if (body?.ok) {
        adapterSeen = true;
        return {
          ok: true,
          target: 'adapter',
          label: body.data.label || cached.label,
          keys: body.data.keys || cached.keys,
        };
      }
      if (body?.error?.message === 'Endpoint not found') {
        return { ok: false, target: 'adapter', error: 'Update the desktop adapter to 0.2.7 or newer.' };
      }
      if (body?.error?.code === 'NOT_FOUND') {
        adapterRulesAt = 0;
        await loadAdapterRules();
        const again = voicePressMap[key];
        if (again && again.id !== cached.id) {
          const retry = await adapterFetch(
            '/api/v1/press',
            { mapping: again.id, state },
            ADAPTER_PRESS_TIMEOUT_MS
          );
          if (retry?.ok) {
            return {
              ok: true,
              target: 'adapter',
              label: retry.data.label,
              keys: retry.data.keys,
            };
          }
        }
        return { ok: false, target: 'adapter', error: body.error.message };
      }
      if (body?.error) {
        return { ok: false, target: 'adapter', error: body.error.message };
      }
    } catch (err) {
      // A timeout may still have pressed the key; only a refused connection is a safe "offline".
      if (isTimeout(err)) return ADAPTER_TIMEOUT;
      adapterRules = null;
      adapterDownAt = Date.now();
      adapterSeen = false;
      return null;
    }
  } else if (!adapterSeen) {
    const def = VOICE_ADAPTER_DEFAULTS[key];
    if (def) {
      try {
        const body = await adapterFetch(
          '/api/v1/press',
          { mapping: def.id, state },
          ADAPTER_PRESS_TIMEOUT_MS
        );
        if (body?.ok) {
          adapterSeen = true;
          warmAdapter();
          return {
            ok: true,
            target: 'adapter',
            label: body.data.label,
            keys: body.data.keys,
          };
        }
        if (body?.error) {
          return { ok: false, target: 'adapter', error: body.error.message };
        }
      } catch (err) {
        if (isTimeout(err)) return ADAPTER_TIMEOUT;
        adapterDownAt = Date.now();
      }
    }
    return null;
  } else if (!cached) {
    await loadAdapterRules();
    if (!voicePressMap[key]) {
      const spoken = key.replace(/([A-Z])/g, ' $1').toLowerCase();
      return {
        ok: false,
        target: 'adapter',
        error: `No adapter mapping for “${spoken}”. Add one in the desktop adapter.`,
      };
    }
    return pressAdapterMapping(key, state);
  }
  return null;
}

/** @type {WebSocket|null} */
let socket = null;
let reconnectTimer = null;
let bridgeUrl = DEFAULT_BRIDGE_WS;
let bridgeStatus = 'disconnected';
let bridgeGeneration = 0;
let cameraInputQueue = Promise.resolve();
const cameraKeys = new CameraKeys((code, state) => sendToGameTabs({ type: 'gnaa-apply', code, state }));

async function loadSettings() {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.remap,
    STORAGE_KEYS.keyCodes,
    STORAGE_KEYS.bridgeUrl,
    STORAGE_KEYS.gameProfile,
  ]);
  const profile = getProfile(data[STORAGE_KEYS.gameProfile]).id;
  return {
    profile,
    remap: data[STORAGE_KEYS.remap] || profileRemap(profile),
    keyCodes: data[STORAGE_KEYS.keyCodes] || profileKeyCodes(profile),
    bridgeUrl: data[STORAGE_KEYS.bridgeUrl] || DEFAULT_BRIDGE_WS,
  };
}

async function ensureDefaults() {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.remap,
    STORAGE_KEYS.keyCodes,
    STORAGE_KEYS.gameProfile,
  ]);
  const profile = getProfile(data[STORAGE_KEYS.gameProfile]).id;
  const patch = {};
  if (!data[STORAGE_KEYS.gameProfile]) patch[STORAGE_KEYS.gameProfile] = DEFAULT_PROFILE_ID;
  if (!data[STORAGE_KEYS.remap]) patch[STORAGE_KEYS.remap] = profileRemap(profile);
  if (!data[STORAGE_KEYS.keyCodes]) patch[STORAGE_KEYS.keyCodes] = profileKeyCodes(profile);
  if (Object.keys(patch).length) await chrome.storage.local.set(patch);
}

function setBadge(text, color) {
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
}

function updateBadge() {
  const b = badgeForBridge(bridgeStatus);
  setBadge(b.text, b.color);
}

/**
 * @param {string} [url]
 */
function hostFromUrl(url) {
  if (!url) return '';
  try {
    return new URL(url).host || '';
  } catch {
    return '';
  }
}

async function getPinnedTarget() {
  const data = await chrome.storage.session.get([
    SESSION_KEYS.targetTabId,
    SESSION_KEYS.targetTabTitle,
    SESSION_KEYS.targetTabUrl,
    SESSION_KEYS.targetTabHost,
  ]);
  const id = data[SESSION_KEYS.targetTabId];
  if (typeof id !== 'number') {
    return {
      targetTabId: null,
      targetTabTitle: '',
      targetTabUrl: '',
      targetTabHost: '',
      tab: null,
    };
  }
  try {
    const tab = await chrome.tabs.get(id);
    if (!tab || tab.id == null) {
      await clearPinnedTarget();
      return {
        targetTabId: null,
        targetTabTitle: '',
        targetTabUrl: '',
        targetTabHost: '',
        tab: null,
      };
    }
    return {
      targetTabId: tab.id,
      targetTabTitle: tab.title || data[SESSION_KEYS.targetTabTitle] || '',
      targetTabUrl: tab.url || data[SESSION_KEYS.targetTabUrl] || '',
      targetTabHost: hostFromUrl(tab.url) || data[SESSION_KEYS.targetTabHost] || '',
      tab,
    };
  } catch {
    await clearPinnedTarget();
    return {
      targetTabId: null,
      targetTabTitle: '',
      targetTabUrl: '',
      targetTabHost: '',
      tab: null,
    };
  }
}

async function clearPinnedTarget() {
  await chrome.storage.session.remove([
    SESSION_KEYS.targetTabId,
    SESSION_KEYS.targetTabTitle,
    SESSION_KEYS.targetTabUrl,
    SESSION_KEYS.targetTabHost,
  ]);
}

/**
 * @param {chrome.tabs.Tab} tab
 */
async function setPinnedTarget(tab) {
  if (!tab || tab.id == null) {
    throw new Error('No tab to pin');
  }
  const url = tab.url || '';
  if (!/^https?:/i.test(url)) {
    throw new Error('Pin an http(s) game page (not chrome:// or the extension UI).');
  }
  await chrome.storage.session.set({
    [SESSION_KEYS.targetTabId]: tab.id,
    [SESSION_KEYS.targetTabTitle]: tab.title || '',
    [SESSION_KEYS.targetTabUrl]: url,
    [SESSION_KEYS.targetTabHost]: hostFromUrl(url),
  });
  return {
    targetTabId: tab.id,
    targetTabTitle: tab.title || '',
    targetTabUrl: url,
    targetTabHost: hostFromUrl(url),
  };
}

async function queryFallbackGameTabs() {
  return chrome.tabs.query({ url: GAME_TAB_URLS });
}

/**
 * Prefer the pinned tab; otherwise LibreCorsa demo hosts.
 * @returns {Promise<chrome.tabs.Tab[]>}
 */
async function resolveGameTabs() {
  const pinned = await getPinnedTarget();
  if (pinned.tab) return [pinned.tab];
  return queryFallbackGameTabs();
}

async function sendToGameTabs(payload) {
  const tabs = await resolveGameTabs();
  await Promise.all(
    tabs.map((tab) =>
      chrome.tabs.sendMessage(tab.id, payload).catch(() => {})
    )
  );
  return tabs.length;
}

async function buildStatusPayload() {
  const pinned = await getPinnedTarget();
  const fallback = pinned.tab ? [] : await queryFallbackGameTabs();
  const gameTabOpen = Boolean(pinned.tab) || fallback.length > 0;
  const session = await chrome.storage.session.get([SESSION_KEYS.cameraDockOpen, SESSION_KEYS.voiceTabId]);
  return {
    bridgeStatus,
    bridgeUrl,
    gameTabOpen,
    gameTabCount: pinned.tab ? 1 : fallback.length,
    targetTabId: pinned.targetTabId,
    targetTabTitle: pinned.targetTabTitle,
    targetTabUrl: pinned.targetTabUrl,
    targetTabHost: pinned.targetTabHost,
    cameraDockOpen: !!session[SESSION_KEYS.cameraDockOpen],
    voiceOn: typeof session[SESSION_KEYS.voiceTabId] === 'number',
    adapterConnected: adapterSeen || Boolean(await loadAdapterRules()),
    workerOk: true,
  };
}

/**
 * Start/stop/toggle voice listening inside the game tab.
 * @param {'start'|'stop'|'toggle'} action
 */
async function setVoice(action) {
  // Listening can happen in any page: keys go to the desktop adapter or the game tab either way.
  const session = await chrome.storage.session.get(SESSION_KEYS.voiceTabId);
  const candidates = [];
  const listening = session[SESSION_KEYS.voiceTabId];
  if (typeof listening === 'number') {
    candidates.push(await chrome.tabs.get(listening).catch(() => null));
  }
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  candidates.push(active, ...(await resolveGameTabs()));
  const tabs = candidates.filter(
    (t, i) => t && /^https?:/i.test(t.url || '') && candidates.findIndex((c) => c?.id === t.id) === i
  );
  if (!tabs.length) {
    return { ok: false, error: 'Open any https web page (or your browser game) and try again.' };
  }
  // Warm the adapter before the first spoken command so /press is one round-trip.
  if (action !== 'stop') startAdapterWarm();
  for (const tab of tabs) {
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'gnaa-voice', action });
      if (res?.listening) startAdapterWarm();
      else if (res?.ok && action !== 'start') stopAdapterWarm();
      return res;
    } catch {
      /* page loaded before the extension, or an error page; try the next one */
    }
  }
  return { ok: false, error: 'Reload this page so the extension can listen here, then try again.' };
}

/**
 * Show/hide/toggle the in-game camera dock on resolved game tabs.
 * @param {'show'|'hide'|'toggle'} action
 */
async function setCameraDock(action) {
  const tabs = await resolveGameTabs();
  if (!tabs.length) {
    return { ok: false, error: 'No game tab open. Pin a tab with Use this tab, or Open game.' };
  }
  const url = cameraEmbedUrl(bridgeUrl);
  let last = { ok: false, open: false };
  for (const tab of tabs) {
    try {
      last = await chrome.tabs.sendMessage(tab.id, {
        type: 'gnaa-camera-dock',
        action,
        url,
      });
    } catch {
      last = {
        ok: false,
        error: 'Reload the game tab so the extension content script can inject the camera dock.',
      };
    }
  }
  if (last?.ok) {
    await chrome.storage.session.set({
      [SESSION_KEYS.cameraDockOpen]: !!last.open,
    });
  }
  return last?.ok
    ? { ok: true, open: !!last.open }
    : { ok: false, error: last?.error || 'Could not update camera overlay.' };
}

/**
 * Merge or replace remap entries pushed from the camera setup page.
 * @param {{ entries: Record<string, string>, merge?: boolean }} msg
 */
async function handleSetRemap(msg) {
  const settings = await loadSettings();
  const entries = msg.entries || {};
  const next =
    msg.merge === false
      ? { ...profileRemap(settings.profile), ...entries }
      : { ...settings.remap, ...entries };
  for (const [k, v] of Object.entries(entries)) {
    if (!v) delete next[k];
  }
  await chrome.storage.local.set({ [STORAGE_KEYS.remap]: next });
}

/**
 * Desktop adapter 0.2.8+ presses any key by name (`POST /press {keys}`), so every game
 * profile works on that route with the keys chosen in Setup. Older adapters only press
 * their own mappings, which exist for the racing actions. null = not known yet.
 * @type {boolean|null}
 */
let adapterKeysApi = null;
/** `keys:<name>` route → racing mapping action to fall back on with an older adapter. */
const legacyActionFor = new Map();

function versionAtLeast(version, min) {
  const a = String(version || '').split('.').map(Number);
  const b = min.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) !== b[i]) return (a[i] || 0) > b[i];
  }
  return true;
}

/** The adapter route for a game action: its key by name, or the legacy mapping action. */
function adapterRefFor(gameAction, code) {
  const legacy = toAdapterAction(gameAction);
  const key = adapterKeyName(code);
  if (!key || adapterKeysApi === false) return legacy;
  const ref = `keys:${key}`;
  legacyActionFor.set(ref, legacy);
  return ref;
}

/** Whether the desktop adapter is worth trying for this route right now. */
function adapterUsable(ref) {
  if (adapterSeen || adapterRules) return true;
  if (Date.now() - adapterDownAt < ADAPTER_DOWN_RETRY_MS) return false;
  return ref.startsWith('keys:') || Boolean(VOICE_ADAPTER_DEFAULTS[ref]);
}

async function pressAdapterKey(ref, state) {
  const key = ref.slice('keys:'.length);
  let body;
  try {
    body = await adapterFetch('/api/v1/press', { keys: [key], state }, ADAPTER_PRESS_TIMEOUT_MS);
  } catch (err) {
    if (isTimeout(err)) return { ...ADAPTER_TIMEOUT, outcome: 'unknown' };
    adapterRules = null;
    adapterDownAt = Date.now();
    adapterSeen = false;
    return { outcome: 'offline' };
  }
  if (body?.ok) {
    adapterSeen = true;
    adapterKeysApi = true;
    const keys = body.data?.keys || [key];
    return { outcome: 'ok', ok: true, target: 'adapter', label: body.data?.label || keys.join('+').toUpperCase(), keys };
  }
  if (body?.error?.code === 'INVALID_PAYLOAD' && /mapping is required/i.test(body.error.message || '')) {
    // Desktop adapter 0.2.7 or older: only its own (racing) mappings can be pressed.
    adapterSeen = true;
    adapterKeysApi = false;
    const legacy = legacyActionFor.get(ref);
    if (legacy && (VOICE_ADAPTER_DEFAULTS[legacy] || voicePressMap[legacy])) return adapterPressOutcome(legacy, state);
    return {
      outcome: 'refused', ok: false, target: 'adapter',
      error: 'Update the Game Night desktop adapter to 0.2.8 or newer to press this key.',
    };
  }
  return { outcome: 'refused', ok: false, target: 'adapter', error: body?.error?.message || 'The desktop adapter refused the key.' };
}

/** One adapter press, reported as an outcome the router can route on. */
async function adapterPressOutcome(ref, state) {
  if (ref.startsWith('keys:')) return pressAdapterKey(ref, state);
  const res = await pressAdapterMapping(ref, state);
  if (!res) return { outcome: 'offline' };
  if (res.timeout) return { ...res, outcome: 'unknown' };
  return { ...res, outcome: res.ok ? 'ok' : 'refused' };
}

/**
 * Single owner per held key: each hold goes to the desktop adapter or the game tab,
 * never both, and its up follows its down. See lib/input-router.js.
 */
const router = new InputRouter({
  adapterUsable,
  adapterPress: adapterPressOutcome,
  tabApply: (_holdId, code, state, evt) => {
    if (evt?.source === 'camera') {
      // Camera keeps its own per-action expiry in the tab path.
      return state === 'up' ? cameraKeys.release(evt.action) : cameraKeys.apply(evt.action, code, state);
    }
    return sendToGameTabs({ type: 'gnaa-apply', code, state });
  },
  adapterReleaseAll: () => adapterFetch('/api/v1/press/release-all', {}).catch(() => {}),
});

/**
 * Apply a logical input through the router: the desktop adapter when it is running
 * (any focused game), otherwise the pinned browser tab.
 * @param {{ source: string, action: string, state: string }} evt
 */
async function handleInputEvent(evt) {
  const generation = bridgeGeneration;
  const settings = await loadSettings();
  if (evt.source === 'camera' && (generation !== bridgeGeneration || bridgeStatus !== 'connected')) {
    return { ok: false, error: 'Bridge disconnected.' };
  }
  const logicalId = `${evt.source}:${evt.action}`;
  let gameAction = resolveRemap(settings.remap, logicalId, profileRemap(settings.profile));
  if (!gameAction && (settings.keyCodes[evt.action] || DEFAULT_KEY_CODES[evt.action])) {
    gameAction = evt.action;
  }
  if (!gameAction) {
    // An up must still release what its down pressed, even if the player unmapped it mid-hold.
    if (evt.state === 'up') return router.handle(evt, { adapterAction: '', code: '' });
    return {
      ok: false,
      target: 'none',
      error: `Not used in the ${getProfile(settings.profile).label} profile. Map it in Setup → Customize.`,
    };
  }
  const code = settings.keyCodes[gameAction] || DEFAULT_KEY_CODES[gameAction] || '';
  return router.handle(evt, { adapterAction: adapterRefFor(gameAction, code), code });
}

/** Voice: same router; the result tells the in-game pill where the command went. */
async function handleVoiceInput(action, state) {
  return handleInputEvent({ source: 'voice', action, state });
}

async function releaseAllInputs() {
  await cameraInputQueue;
  await router.releaseAll();
  await cameraKeys.releaseAll();
  await sendToGameTabs({ type: 'gnaa-release-all' });
  if (adapterSeen || adapterRules) {
    await adapterFetch('/api/v1/press/release-all', {}).catch(() => {});
  }
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectBridge();
  }, 3000);
}

function connectBridge() {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    return;
  }
  bridgeStatus = 'connecting';
  updateBadge();
  try {
    socket = new WebSocket(bridgeUrl);
  } catch {
    bridgeStatus = 'disconnected';
    updateBadge();
    scheduleReconnect();
    return;
  }

  socket.addEventListener('open', () => {
    bridgeStatus = 'connected';
    updateBadge();
    socket.send(JSON.stringify(createHello('extension')));
  });

  socket.addEventListener('message', (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (isInputEvent(msg)) {
      if (msg.source === 'camera') {
        const generation = bridgeGeneration;
        cameraInputQueue = cameraInputQueue.then(() => {
          if (generation !== bridgeGeneration || bridgeStatus !== 'connected') return;
          return handleInputEvent(msg);
        }).catch((error) => console.error('[Camera] Input handling failed', error));
      } else {
        handleInputEvent(msg);
      }
      return;
    }
    if (isSetRemapEvent(msg)) {
      handleSetRemap(msg);
    }
  });

  socket.addEventListener('close', () => {
    bridgeGeneration++;
    cameraKeys.releaseAll();
    router.dropSource('camera').catch(() => {});
    bridgeStatus = 'disconnected';
    updateBadge();
    socket = null;
    scheduleReconnect();
  });

  socket.addEventListener('error', () => {
    try {
      socket.close();
    } catch {
      /* ignore */
    }
  });
}

chrome.runtime.onInstalled.addListener(() => {
  ensureDefaults().then(() => {
    updateBadge();
    connectBridge();
    startAdapterWarm();
  });
});

chrome.runtime.onStartup.addListener(() => {
  ensureDefaults().then(() => {
    updateBadge();
    connectBridge();
    startAdapterWarm();
  });
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const data = await chrome.storage.session.get(SESSION_KEYS.targetTabId);
  if (data[SESSION_KEYS.targetTabId] === tabId) {
    await clearPinnedTarget();
  }
  const voice = await chrome.storage.session.get(SESSION_KEYS.voiceTabId);
  if (voice[SESSION_KEYS.voiceTabId] === tabId) {
    await chrome.storage.session.remove(SESSION_KEYS.voiceTabId);
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes[STORAGE_KEYS.bridgeUrl]) {
    bridgeUrl = changes[STORAGE_KEYS.bridgeUrl].newValue || DEFAULT_BRIDGE_WS;
    if (socket) {
      try {
        socket.close();
      } catch {
        /* ignore */
      }
    }
    connectBridge();
  }
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-voice') setVoice('toggle');
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;

  if (msg.type === 'gnaa-demo-input') {
    handleInputEvent({
      source: 'demo',
      action: msg.action,
      state: msg.state || 'pulse',
    }).then((res) => sendResponse(res || { ok: true }));
    return true;
  }

  if (msg.type === 'gnaa-voice-input') {
    handleVoiceInput(msg.action, msg.state || 'pulse')
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (msg.type === 'gnaa-voice-state') {
    const tabId = sender.tab?.id;
    if (msg.listening) startAdapterWarm();
    else stopAdapterWarm();
    (msg.listening && tabId != null
      ? chrome.storage.session.set({ [SESSION_KEYS.voiceTabId]: tabId })
      : chrome.storage.session.remove(SESSION_KEYS.voiceTabId)
    ).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === 'gnaa-voice') {
    setVoice(msg.action || 'toggle')
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'gnaa-get-status') {
    buildStatusPayload()
      .then((payload) => sendResponse(payload))
      .catch(() => {
        sendResponse({
          bridgeStatus,
          bridgeUrl,
          gameTabOpen: false,
          gameTabCount: 0,
          targetTabId: null,
          targetTabTitle: '',
          targetTabUrl: '',
          targetTabHost: '',
          workerOk: true,
        });
      });
    return true;
  }

  if (msg.type === 'gnaa-use-this-tab') {
    (async () => {
      let tab = null;
      if (typeof msg.tabId === 'number') {
        tab = await chrome.tabs.get(msg.tabId);
      } else {
        const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
        tab = active || null;
      }
      // Popup may be the "active" context; prefer last focused window's selected tab.
      if (!tab || !tab.url || tab.url.startsWith('chrome-extension://')) {
        const [focused] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (focused) tab = focused;
      }
      if (!tab) throw new Error('Could not find an active tab.');
      const pinned = await setPinnedTarget(tab);
      // A game site remembers its game type: switch to it when the tab is pinned.
      const remembered = await profileForHost(pinned.targetTabHost);
      if (remembered) {
        await releaseAllInputs();
        await switchProfile(remembered);
      }
      sendResponse({ ok: true, ...pinned, profile: remembered || (await loadSettings()).profile });
    })().catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (msg.type === 'gnaa-set-profile') {
    (async () => {
      // Keys held under the old profile are released before their meaning changes.
      await releaseAllInputs();
      const pinned = await getPinnedTarget();
      const res = await switchProfile(msg.profile, { host: pinned.targetTabHost, reset: !!msg.reset });
      sendResponse({ ok: true, profile: res.profile, host: pinned.targetTabHost || '' });
    })().catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (msg.type === 'gnaa-clear-game-tab') {
    clearPinnedTarget()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'gnaa-reconnect') {
    if (socket) {
      try {
        socket.close();
      } catch {
        /* ignore */
      }
    }
    connectBridge();
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === 'gnaa-release-all') {
    releaseAllInputs().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === 'gnaa-open-game') {
    const url = msg.url || GAME_OPEN_URL;
    (async () => {
      const pinned = await getPinnedTarget();
      if (pinned.tab) {
        await chrome.tabs.update(pinned.tab.id, { active: true });
        if (pinned.tab.windowId != null) {
          await chrome.windows.update(pinned.tab.windowId, { focused: true });
        }
        sendResponse({ ok: true, focused: true, pinned: true });
        return;
      }
      const tabs = await queryFallbackGameTabs();
      if (tabs[0]) {
        await chrome.tabs.update(tabs[0].id, { active: true });
        if (tabs[0].windowId != null) {
          await chrome.windows.update(tabs[0].windowId, { focused: true });
        }
        sendResponse({ ok: true, focused: true });
        return;
      }
      await chrome.tabs.create({ url });
      sendResponse({ ok: true, created: true });
    })().catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'gnaa-toggle-camera-dock') {
    setCameraDock(msg.action || 'toggle')
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'gnaa-camera-dock-closed') {
    chrome.storage.session
      .set({ [SESSION_KEYS.cameraDockOpen]: false })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'gnaa-content-ready') {
    sendResponse({ ok: true });
    return true;
  }
});

ensureDefaults().then(async () => {
  const s = await loadSettings();
  bridgeUrl = s.bridgeUrl;
  updateBadge();
  connectBridge();
  startAdapterWarm();
});

import {
  DEFAULT_BRIDGE_WS,
  DEFAULT_BRIDGE_HTTP,
  LOGICAL_INPUTS,
} from '../lib/protocol.js';
import { keyCodeLabel } from '../lib/actions.js';
import {
  GAME_PROFILES,
  PICKABLE_KEY_CODES,
  getProfile,
  profileKeyCodes,
  profileRemap,
} from '../lib/game-profiles.js';
import { switchProfile } from '../lib/profile-store.js';
import {
  METHOD_META,
  SOURCE_GROUP_LABELS,
  describeConnection,
  describeGame,
  describeMethodReady,
  GAME_OPEN_URL,
} from '../lib/status.js';

const STORAGE = {
  remap: 'remap',
  keyCodes: 'keyCodes',
  bridgeUrl: 'bridgeUrl',
  onboardingComplete: 'onboardingComplete',
  preferredMethod: 'preferredMethod',
  presets: 'presets',
  activePreset: 'activePreset',
  gameProfile: 'gameProfile',
};

const METHOD_ICONS = {
  demo: '▣',
  phone: '📱',
  camera: '◎',
  voice: '♫',
  custom: '⇄',
};

const VIEWS = ['welcome', 'choose', 'setup', 'customize', 'ready', 'advanced'];

/** @type {string} */
let preferredMethod = 'demo';
/** @type {Record<string, { remap: object, keyCodes: object }>} */
let presets = {};
/** @type {string} */
let activePreset = '';
/** Active game profile id (lib/game-profiles.js). */
let activeProfile = 'racing';

async function load() {
  const data = await chrome.storage.local.get([
    STORAGE.remap,
    STORAGE.keyCodes,
    STORAGE.bridgeUrl,
    STORAGE.onboardingComplete,
    STORAGE.preferredMethod,
    STORAGE.presets,
    STORAGE.activePreset,
    STORAGE.gameProfile,
  ]);
  activeProfile = getProfile(data[STORAGE.gameProfile]).id;
  preferredMethod = data[STORAGE.preferredMethod] || 'demo';
  presets = data[STORAGE.presets] || {};
  activePreset = data[STORAGE.activePreset] || '';
  return {
    remap: data[STORAGE.remap] || profileRemap(activeProfile),
    keyCodes: data[STORAGE.keyCodes] || profileKeyCodes(activeProfile),
    bridgeUrl: data[STORAGE.bridgeUrl] || DEFAULT_BRIDGE_WS,
    onboardingComplete: !!data[STORAGE.onboardingComplete],
  };
}

function showSave(message, isError = false) {
  const msg = document.getElementById('save-msg');
  msg.textContent = message;
  msg.classList.toggle('is-error', isError);
  if (!isError) {
    setTimeout(() => {
      if (msg.textContent === message) msg.textContent = '';
    }, 1800);
  }
}

async function save(partial) {
  await chrome.storage.local.set(partial);
  showSave('Saved');
}

function currentView() {
  const hash = (location.hash || '').replace(/^#/, '');
  return VIEWS.includes(hash) ? hash : '';
}

function showView(name) {
  const view = VIEWS.includes(name) ? name : 'welcome';
  for (const panel of document.querySelectorAll('[data-view-panel]')) {
    panel.hidden = panel.getAttribute('data-view-panel') !== view;
  }
  for (const btn of document.querySelectorAll('.nav-btn')) {
    const active = btn.dataset.view === view;
    btn.setAttribute('aria-current', active ? 'page' : 'false');
  }
  if (location.hash !== `#${view}`) {
    location.hash = view;
  }
  if (view === 'ready') refreshReady();
  if (view === 'advanced') refreshDiagnostics();
  if (view === 'setup') renderSetup();
  if (view === 'customize') {
    /* already rendered on load; refresh presets select */
    renderPresetSelect();
  }
  if (view === 'choose') renderMethodCards();
}

async function confirmDialog(title, body) {
  const dialog = document.getElementById('confirm-dialog');
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-body').textContent = body;
  dialog.showModal();
  return new Promise((resolve) => {
    const ok = document.getElementById('confirm-ok');
    const cancel = document.getElementById('confirm-cancel');
    const done = (value) => {
      ok.removeEventListener('click', onOk);
      cancel.removeEventListener('click', onCancel);
      dialog.removeEventListener('cancel', onCancel);
      dialog.close();
      resolve(value);
    };
    const onOk = () => done(true);
    const onCancel = () => done(false);
    ok.addEventListener('click', onOk);
    cancel.addEventListener('click', onCancel);
    dialog.addEventListener('cancel', onCancel);
  });
}

function actionOptions(selected) {
  const unmapped = `<option value="" ${!selected ? 'selected' : ''}>(not mapped)</option>`;
  const profile = getProfile(activeProfile);
  const known = profile.actions.some((x) => x.id === selected);
  const actions = profile.actions.map(
    (x) => `<option value="${x.id}" ${x.id === selected ? 'selected' : ''}>${x.label}</option>`
  ).join('');
  // A mapping to an action outside this profile (imported or older settings) stays visible.
  const stray = selected && !known ? `<option value="${selected}" selected>${selected} (other game type)</option>` : '';
  return unmapped + actions + stray;
}

function uniqueCodes(preferred) {
  return [...new Set([preferred, ...PICKABLE_KEY_CODES].filter(Boolean))];
}

function resolveCurrent(remap, logicalId) {
  if (remap && Object.prototype.hasOwnProperty.call(remap, logicalId)) {
    return remap[logicalId] || '';
  }
  return profileRemap(activeProfile)[logicalId] || '';
}

async function testLogical(logicalId) {
  const state = await load();
  const gameAction = resolveCurrent(state.remap, logicalId);
  if (!gameAction) {
    showSave('This input is not mapped', true);
    return;
  }
  // Test via demo path using the mapped game action so injection works without the source device
  try {
    await chrome.runtime.sendMessage({
      type: 'gnaa-demo-input',
      action: gameAction,
      state: 'pulse',
    });
    showSave('Test press sent — focus the game first');
  } catch {
    showSave('Could not send test — reload the extension', true);
  }
}

function renderRemap(remap) {
  /** @type {any} */ (window).__gnaaRemap = remap;
  const root = document.getElementById('remap-table');
  root.innerHTML = '';

  /** @type {Record<string, typeof LOGICAL_INPUTS>} */
  const bySource = {};
  // On-screen buttons are the active profile's actions themselves.
  const inputs = [
    ...getProfile(activeProfile).actions.map((x) => ({ id: `demo:${x.id}`, label: `On-screen — ${x.label}`, source: 'demo' })),
    ...LOGICAL_INPUTS.filter((x) => x.source !== 'demo'),
  ];
  for (const input of inputs) {
    const src = input.source || 'other';
    if (!bySource[src]) bySource[src] = [];
    bySource[src].push(input);
  }

  const order = ['demo', 'phone', 'camera', 'voice'];
  const sources = [
    ...order.filter((s) => bySource[s]),
    ...Object.keys(bySource).filter((s) => !order.includes(s)),
  ];

  for (const src of sources) {
    const section = document.createElement('section');
    section.className = 'remap-group';
    const h = document.createElement('h3');
    h.textContent = SOURCE_GROUP_LABELS[src] || src;
    section.append(h);

    if (src === 'camera') {
      const hint = document.createElement('p');
      hint.className = 'gnaa-hint';
      hint.textContent =
        'Enable and calibrate gestures on the vision page, then map them here.';
      section.append(hint);
    }
    if (src === 'voice') {
      const hint = document.createElement('p');
      hint.className = 'gnaa-hint';
      hint.textContent =
        '“Go” and “brake” hold until you say another command; left, right, up, down and jump are short presses; the rest are single taps.';
      section.append(hint);
    }

    const table = document.createElement('div');
    table.className = 'table';
    table.setAttribute('role', 'table');
    table.setAttribute('aria-label', `${SOURCE_GROUP_LABELS[src] || src} mappings`);

    for (const input of bySource[src]) {
      const current = resolveCurrent(remap, input.id);
      const row = document.createElement('div');
      row.className = 'row';
      row.setAttribute('role', 'row');

      const labelId = `label-${input.id.replace(/[:]/g, '-')}`;
      const label = document.createElement('label');
      label.id = labelId;
      label.textContent = input.label.replace(/^(On-screen|Head|Face|Hand|Finger|Say|Phone) — /, (m) => m);
      // Prefer shorter label without redundant group prefix when grouped
      label.textContent = input.label
        .replace(/^On-screen — /, '')
        .replace(/^Head — /, '')
        .replace(/^Face — /, '')
        .replace(/^Hand — /, '')
        .replace(/^Finger — /, '')
        .replace(/^Say /, 'Say ')
        .replace(/^Phone — /, '');

      const sel = document.createElement('select');
      const selId = `sel-${input.id.replace(/[:]/g, '-')}`;
      sel.id = selId;
      label.htmlFor = selId;
      sel.innerHTML = actionOptions(current);
      sel.dataset.logical = input.id;
      sel.setAttribute('aria-labelledby', labelId);

      sel.addEventListener('change', async () => {
        const state = await load();
        state.remap[sel.dataset.logical] = sel.value;
        await save({ [STORAGE.remap]: state.remap });
        /** @type {any} */ (window).__gnaaRemap = state.remap;
      });

      const testBtn = document.createElement('button');
      testBtn.type = 'button';
      testBtn.className = 'gnaa-btn gnaa-btn--ghost test-btn';
      testBtn.textContent = 'Test';
      testBtn.setAttribute('aria-label', `Test ${label.textContent}`);
      testBtn.addEventListener('click', () => testLogical(input.id));

      const labelCell = document.createElement('div');
      labelCell.setAttribute('role', 'cell');
      labelCell.append(label);
      const selCell = document.createElement('div');
      selCell.setAttribute('role', 'cell');
      selCell.append(sel);
      const testCell = document.createElement('div');
      testCell.setAttribute('role', 'cell');
      testCell.append(testBtn);

      row.append(labelCell, selCell, testCell);
      table.append(row);
    }
    section.append(table);
    root.append(section);
  }
}

function renderKeys(keyCodes) {
  const root = document.getElementById('keys-table');
  root.innerHTML = '';
  for (const { id, label: actionLabel, key } of getProfile(activeProfile).actions) {
    const code = keyCodes[id] || key;
    const row = document.createElement('div');
    row.className = 'row';

    const label = document.createElement('label');
    const selId = `key-${id}`;
    label.htmlFor = selId;
    label.textContent = actionLabel;

    const sel = document.createElement('select');
    sel.id = selId;
    sel.dataset.action = id;
    sel.setAttribute('aria-label', `${actionLabel} key`);
    for (const c of uniqueCodes(code)) {
      const opt = document.createElement('option');
      opt.value = c;
      opt.textContent = `${keyCodeLabel(c)} (${c})`;
      if (c === code) opt.selected = true;
      sel.append(opt);
    }

    sel.addEventListener('change', async () => {
      const state = await load();
      state.keyCodes[sel.dataset.action] = sel.value;
      await save({ [STORAGE.keyCodes]: state.keyCodes });
    });

    // Any key: press it on the keyboard instead of finding it in the list.
    const capture = document.createElement('button');
    capture.type = 'button';
    capture.className = 'gnaa-btn gnaa-btn--ghost test-btn';
    capture.textContent = 'Press a key';
    capture.setAttribute('aria-label', `Press the key for ${actionLabel}`);
    capture.addEventListener('click', () => {
      capture.textContent = 'Press it now… (Esc cancels)';
      const onKey = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        window.removeEventListener('keydown', onKey, true);
        capture.textContent = 'Press a key';
        if (e.code === 'Escape' && !e.shiftKey) return;
        const state = await load();
        state.keyCodes[id] = e.code;
        await save({ [STORAGE.keyCodes]: state.keyCodes });
        renderKeys(state.keyCodes);
        showSave(`${actionLabel} → ${keyCodeLabel(e.code)}`);
      };
      window.addEventListener('keydown', onKey, true);
    });
    row.append(label, sel, capture);
    root.append(row);
  }
}

function renderBridge(bridgeUrl) {
  const input = document.getElementById('bridge-url');
  input.value = bridgeUrl || DEFAULT_BRIDGE_WS;
}

function normalizeBridgeUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return DEFAULT_BRIDGE_WS;
  if (!/^wss?:\/\//i.test(value)) {
    throw new Error('Connection address must start with ws:// or wss://');
  }
  new URL(value.replace(/^ws/i, 'http'));
  return value;
}

function renderMethodCards() {
  const grid = document.getElementById('method-grid');
  grid.innerHTML = '';
  const order = ['demo', 'phone', 'camera', 'voice', 'custom'];
  for (const id of order) {
    const meta = METHOD_META[id];
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'method-card';
    card.setAttribute('role', 'listitem');
    card.setAttribute('aria-pressed', preferredMethod === id ? 'true' : 'false');
    card.dataset.method = id;

    const readinessClass =
      meta.readiness === 'available'
        ? 'gnaa-chip--ok'
        : meta.readiness === 'experimental'
          ? 'gnaa-chip--warn'
          : 'gnaa-chip--info';

    card.innerHTML = `
      <span class="icon" aria-hidden="true">${METHOD_ICONS[id] || '•'}</span>
      <h3>${meta.title}</h3>
      <p>${meta.blurb}</p>
      <span class="needs"><strong>Needs:</strong> ${meta.needs}</span>
      <span class="gnaa-chip ${readinessClass}">${meta.readinessLabel}</span>
    `;

    card.addEventListener('click', async () => {
      preferredMethod = id;
      await chrome.storage.local.set({ [STORAGE.preferredMethod]: id });
      renderMethodCards();
      document.getElementById('btn-choose-continue').disabled = false;
    });

    grid.append(card);
  }
  document.getElementById('btn-choose-continue').disabled = !preferredMethod;
}

function httpFromBridge(wsUrl) {
  try {
    const u = new URL(String(wsUrl || DEFAULT_BRIDGE_WS).replace(/^ws/i, 'http'));
    return `${u.protocol}//${u.host}`;
  } catch {
    return DEFAULT_BRIDGE_HTTP;
  }
}

function renderSetup() {
  const method = preferredMethod || 'demo';
  const meta = METHOD_META[method] || METHOD_META.demo;
  document.getElementById('setup-title').textContent = `Set up: ${meta.title}`;
  document.getElementById('setup-lede').textContent = meta.blurb;

  const steps = document.getElementById('setup-steps');
  const actions = document.getElementById('setup-actions');
  steps.innerHTML = '';
  actions.innerHTML = '';

  const addStep = (text) => {
    const li = document.createElement('li');
    li.textContent = text;
    steps.append(li);
  };

  const stack = document.createElement('div');
  stack.className = 'action-stack';

  const addAction = (label, onClick, variant = '') => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `gnaa-btn ${variant}`.trim();
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    stack.append(btn);
  };

  if (method === 'demo') {
    addStep('Pin the Game Night extension in Chrome.');
    addStep('Open your game, pin it with Use this tab, then focus the game.');
    addStep('Click the game so it can hear keys.');
    addStep('Open the extension popup, pick your game type, and try the on-screen buttons.');
    addStep('Optional: turn on Latch mode so you do not need to hold buttons.');
    addAction('Open game', () => chrome.runtime.sendMessage({ type: 'gnaa-open-game' }), 'gnaa-btn--amber');
    const first = getProfile(activeProfile).actions[0];
    addAction(`Test ${first.label.toLowerCase()}`, async () => {
      await chrome.runtime.sendMessage({ type: 'gnaa-demo-input', action: first.id, state: 'pulse' });
      showSave(`${first.label} press sent`);
    });
  } else if (method === 'phone') {
    addStep('Start the access bridge on this computer (if it is not already running).');
    addStep('Connect your phone to the same Wi‑Fi network as this computer.');
    addStep('On your phone, open the phone controller page from the bridge hub.');
    addStep('Tap Enable motion sensors if your phone asks.');
    addStep('Open the game, start playing, and test tilt + large buttons (or switch the phone page to Gamepad).');
    addAction(
      'Open bridge hub',
      async () => {
        const state = await load();
        const base = httpFromBridge(state.bridgeUrl);
        window.open(`${base}/`, '_blank', 'noopener');
      },
      'gnaa-btn--amber'
    );
    addAction('Open phone page', async () => {
      const state = await load();
      const base = httpFromBridge(state.bridgeUrl);
      window.open(`${base}/phone/`, '_blank', 'noopener');
    });
    addAction('Reconnect access inputs', () =>
      chrome.runtime.sendMessage({ type: 'gnaa-reconnect' })
    );
  } else if (method === 'camera') {
    addStep('Start the access bridge on this computer.');
    addStep('Open the game tab, then use the popup Camera overlay (keeps tracking while you play).');
    addStep('Allow camera access; expand the dock for gesture mapping if needed.');
    addStep('Sit comfortably and run calibration in a neutral pose.');
    addStep('This method is experimental — use Pause control if something goes wrong.');
    addAction(
      'Show camera overlay on game',
      () =>
        chrome.runtime.sendMessage({
          type: 'gnaa-toggle-camera-dock',
          action: 'show',
        }),
      'gnaa-btn--amber'
    );
    addAction(
      'Open full vision controller',
      async () => {
        const state = await load();
        const base = httpFromBridge(state.bridgeUrl);
        window.open(`${base}/camera/`, '_blank', 'noopener');
      }
    );
    addAction('Reconnect access inputs', () =>
      chrome.runtime.sendMessage({ type: 'gnaa-reconnect' })
    );
  } else if (method === 'voice') {
    addStep('For any game: run the desktop phone adapter with Send keys on. Voice presses its mapped keys system-wide.');
    addStep('Without the adapter, voice goes to the browser game tab (pin it with Use this tab in the popup).');
    addStep('Click Voice control in the popup, or press Alt+Shift+V, and allow the microphone.');
    addStep('Racing: say “go” / “brake” to hold, “coast” to let go, “left” / “right” to steer. Other games: “left”, “right”, “up”, “down”, “jump”, “fire”, “select”, “back”.');
    addStep('Say “stop listening”, or press Stop on the game page, to turn it off.');
    addStep('No bridge needed. Chrome sends speech to Google for recognition.');
    addAction(
      'Start voice on game tab',
      () => chrome.runtime.sendMessage({ type: 'gnaa-voice', action: 'start' }),
      'gnaa-btn--amber'
    );
  } else {
    addStep('Open Customize to assign each input to a game action.');
    addStep('Use Test on a row while the game is focused.');
    addStep('Save a preset if you want to switch layouts later.');
    addAction('Go to Customize', () => showView('customize'), 'gnaa-btn--amber');
  }

  actions.append(stack);
}

function renderPresetSelect() {
  const sel = document.getElementById('preset-select');
  sel.innerHTML = '';
  const empty = document.createElement('option');
  empty.value = '';
  empty.textContent = presets && Object.keys(presets).length ? 'Select a preset…' : 'No saved presets yet';
  sel.append(empty);
  for (const name of Object.keys(presets).sort()) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    if (name === activePreset) opt.selected = true;
    sel.append(opt);
  }
}

async function refreshReady() {
  const list = document.getElementById('ready-checklist');
  list.innerHTML = '';

  let status = {
    bridgeStatus: 'disconnected',
    gameTabOpen: false,
    workerOk: true,
  };
  try {
    status = await chrome.runtime.sendMessage({ type: 'gnaa-get-status' });
  } catch {
    status.workerOk = false;
  }

  const items = [
    describeGame(status),
    describeConnection(status),
    describeMethodReady(preferredMethod, status),
    {
      tone: 'ok',
      title: 'Controls configured',
      detail: 'Your mappings are saved on this device. Open Customize anytime to change them.',
    },
  ];

  for (const item of items) {
    const li = document.createElement('li');
    const chip = document.createElement('span');
    chip.className = `gnaa-chip gnaa-chip--${item.tone}`;
    chip.textContent =
      item.tone === 'ok' ? 'Ready' : item.tone === 'danger' ? 'Action needed' : 'Check this';
    const body = document.createElement('div');
    body.className = 'check-body';
    body.innerHTML = `<strong>${item.title}</strong><span>${item.detail}</span>`;
    li.append(chip, body);
    list.append(li);
  }
}

async function refreshDiagnostics() {
  const el = document.getElementById('diag-status');
  try {
    const s = await chrome.runtime.sendMessage({ type: 'gnaa-get-status' });
    el.textContent = `Status: ${s.bridgeStatus}; game tabs: ${s.gameTabCount || 0}; address: ${s.bridgeUrl}`;
  } catch {
    el.textContent = 'Extension stopped — reload it from chrome://extensions.';
  }
}

// --- Event wiring ---

document.getElementById('btn-get-started').addEventListener('click', () => showView('choose'));
document.getElementById('btn-choose-continue').addEventListener('click', () => {
  if (preferredMethod === 'custom') showView('customize');
  else showView('setup');
});

document.querySelectorAll('[data-goto]').forEach((el) => {
  el.addEventListener('click', () => showView(el.getAttribute('data-goto')));
});

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => showView(btn.dataset.view));
});

document.getElementById('btn-open-game').addEventListener('click', async () => {
  try {
    await chrome.runtime.sendMessage({ type: 'gnaa-open-game', url: GAME_OPEN_URL });
  } catch {
    window.open(GAME_OPEN_URL, '_blank', 'noopener');
  }
  setTimeout(refreshReady, 500);
});

document.getElementById('btn-finish-onboarding').addEventListener('click', async () => {
  await chrome.storage.local.set({ [STORAGE.onboardingComplete]: true });
  showSave('Setup marked complete');
  showView('ready');
});

document.getElementById('save-bridge').addEventListener('click', async () => {
  const input = document.getElementById('bridge-url');
  try {
    const bridgeUrl = normalizeBridgeUrl(input.value);
    input.value = bridgeUrl;
    await save({ [STORAGE.bridgeUrl]: bridgeUrl });
    try {
      await chrome.runtime.sendMessage({ type: 'gnaa-reconnect' });
    } catch {
      /* storage change still applies */
    }
    refreshDiagnostics();
  } catch (err) {
    showSave(err.message || 'Invalid connection address', true);
  }
});

document.getElementById('reset').addEventListener('click', async () => {
  const ok = await confirmDialog(
    'Reset all controls?',
    'This restores default mappings, key codes, and the connection address. Saved presets are kept.'
  );
  if (!ok) return;
  await save({
    [STORAGE.remap]: profileRemap(activeProfile),
    [STORAGE.keyCodes]: profileKeyCodes(activeProfile),
    [STORAGE.bridgeUrl]: DEFAULT_BRIDGE_WS,
  });
  const state = await load();
  renderBridge(state.bridgeUrl);
  renderRemap(state.remap);
  renderKeys(state.keyCodes);
  try {
    await chrome.runtime.sendMessage({ type: 'gnaa-reconnect' });
  } catch {
    /* ignore */
  }
});

document.getElementById('export').addEventListener('click', async () => {
  const state = await load();
  const payload = {
    gameProfile: activeProfile,
    remap: state.remap,
    keyCodes: state.keyCodes,
    bridgeUrl: state.bridgeUrl,
    preferredMethod,
    presets,
    activePreset,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'game-night-settings.json';
  a.click();
  URL.revokeObjectURL(url);
});

document.getElementById('import').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      showSave('Could not read that file — use a Game Night settings JSON export.', true);
      return;
    }
    if (!parsed || typeof parsed !== 'object') {
      showSave('That file does not look like Game Night settings.', true);
      return;
    }
    // Older exports have no game type: they were racing settings.
    const importedProfile = getProfile(typeof parsed.gameProfile === 'string' ? parsed.gameProfile : 'racing').id;
    await switchProfile(importedProfile);
    const remap = parsed.remap && typeof parsed.remap === 'object' ? parsed.remap : profileRemap(importedProfile);
    const keyCodes =
      parsed.keyCodes && typeof parsed.keyCodes === 'object' ? parsed.keyCodes : profileKeyCodes(importedProfile);
    const bridgeUrl = parsed.bridgeUrl || DEFAULT_BRIDGE_WS;
    const patch = {
      [STORAGE.remap]: remap,
      [STORAGE.keyCodes]: keyCodes,
      [STORAGE.bridgeUrl]: bridgeUrl,
    };
    if (parsed.presets && typeof parsed.presets === 'object') {
      presets = parsed.presets;
      patch[STORAGE.presets] = presets;
    }
    if (typeof parsed.preferredMethod === 'string') {
      preferredMethod = parsed.preferredMethod;
      patch[STORAGE.preferredMethod] = preferredMethod;
    }
    if (typeof parsed.activePreset === 'string') {
      activePreset = parsed.activePreset;
      patch[STORAGE.activePreset] = activePreset;
    }
    await save(patch);
    const state = await load();
    renderBridge(state.bridgeUrl);
    renderRemap(state.remap);
    renderKeys(state.keyCodes);
    renderProfilePicker();
    renderPresetSelect();
    try {
      await chrome.runtime.sendMessage({ type: 'gnaa-reconnect' });
    } catch {
      /* ignore */
    }
  } finally {
    e.target.value = '';
  }
});

document.getElementById('preset-save').addEventListener('click', async () => {
  const name = window.prompt('Name this preset');
  if (!name || !name.trim()) return;
  const key = name.trim();
  const state = await load();
  presets = { ...presets, [key]: { profile: activeProfile, remap: state.remap, keyCodes: state.keyCodes } };
  activePreset = key;
  await chrome.storage.local.set({
    [STORAGE.presets]: presets,
    [STORAGE.activePreset]: activePreset,
  });
  renderPresetSelect();
  showSave(`Preset “${key}” saved`);
});

document.getElementById('preset-load').addEventListener('click', async () => {
  const name = document.getElementById('preset-select').value;
  if (!name || !presets[name]) {
    showSave('Choose a preset to load', true);
    return;
  }
  const p = presets[name];
  const presetProfile = getProfile(p.profile || 'racing').id;
  await switchProfile(presetProfile);
  await save({
    [STORAGE.remap]: p.remap || profileRemap(presetProfile),
    [STORAGE.keyCodes]: p.keyCodes || profileKeyCodes(presetProfile),
    [STORAGE.activePreset]: name,
  });
  activePreset = name;
  const state = await load();
  renderRemap(state.remap);
  renderKeys(state.keyCodes);
  renderProfilePicker();
  renderPresetSelect();
});

document.getElementById('preset-delete').addEventListener('click', async () => {
  const name = document.getElementById('preset-select').value;
  if (!name || !presets[name]) {
    showSave('Choose a preset to delete', true);
    return;
  }
  const ok = await confirmDialog('Delete preset?', `Remove “${name}” from this device?`);
  if (!ok) return;
  const next = { ...presets };
  delete next[name];
  presets = next;
  if (activePreset === name) activePreset = '';
  await chrome.storage.local.set({
    [STORAGE.presets]: presets,
    [STORAGE.activePreset]: activePreset,
  });
  renderPresetSelect();
  showSave('Preset deleted');
});

function renderProfilePicker() {
  const sel = document.getElementById('profile-select');
  sel.innerHTML = '';
  for (const p of Object.values(GAME_PROFILES)) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = p.label;
    o.selected = p.id === activeProfile;
    sel.append(o);
  }
  const p = getProfile(activeProfile);
  document.getElementById('profile-help').textContent = `${p.description} For example: ${p.examples}.`;
}

async function applyProfile(id, reset = false) {
  // The service worker releases held keys, switches, and remembers it for the pinned game site.
  try {
    await chrome.runtime.sendMessage({ type: 'gnaa-set-profile', profile: id, reset });
  } catch {
    await switchProfile(id, { reset });
  }
  const state = await load();
  renderProfilePicker();
  renderRemap(state.remap);
  renderKeys(state.keyCodes);
  showSave(`${getProfile(activeProfile).label} controls${reset ? ' reset to defaults' : ''}`);
}

document.getElementById('profile-select').addEventListener('change', (e) => applyProfile(e.target.value));
document.getElementById('profile-reset').addEventListener('click', async () => {
  const p = getProfile(activeProfile);
  const ok = await confirmDialog(`Reset ${p.label} controls?`, 'Mappings and keys for this game type go back to their defaults. Other game types and saved presets are kept.');
  if (ok) await applyProfile(activeProfile, true);
});

window.addEventListener('hashchange', () => {
  const v = currentView();
  if (v) showView(v);
});

const initial = await load();
renderBridge(initial.bridgeUrl);
renderRemap(initial.remap);
renderKeys(initial.keyCodes);
renderProfilePicker();
renderMethodCards();
renderPresetSelect();

const start = currentView() || (initial.onboardingComplete ? 'ready' : 'welcome');
showView(start);

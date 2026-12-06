/**
 * Game profiles: what the player's inputs mean for a kind of game.
 *
 * Every input source speaks in fixed logical ids (`phone:tiltLeft`, `voice:jump`,
 * `camera:mouthOpen`, …). A profile says which game actions exist for a genre,
 * which key each one presses by default, whether it is held or tapped, and how each
 * logical input maps onto those actions. Switching profile swaps all three; the
 * player can still remap anything and pick any key afterwards.
 *
 * Vendored to packages/shared/game-profiles.js — keep both copies identical.
 */

/**
 * @typedef {object} GameAction
 * @property {string} id
 * @property {string} label   What the player sees.
 * @property {string} key     Default KeyboardEvent.code.
 * @property {boolean} hold   Held while pressed (movement, pedals) vs. a single tap (menus, toggles).
 */

/**
 * @typedef {object} GameProfile
 * @property {string} id
 * @property {string} label
 * @property {string} description
 * @property {string} examples
 * @property {GameAction[]} actions
 * @property {Record<string, string>} remap  logical input id → action id
 */

const a = (id, label, key, hold) => ({ id, label, key, hold });

/** Phone "Gamepad" layout + racing layout buttons, shared shape for each profile. */
const phone = (m) => ({
  'phone:tiltLeft': m.left,
  'phone:tiltRight': m.right,
  'phone:throttle': m.btn1,
  'phone:brake': m.btn2,
  'phone:boost': m.btn3,
  'phone:up': m.up,
  'phone:down': m.down,
  'phone:left': m.left,
  'phone:right': m.right,
  'phone:a': m.a,
  'phone:b': m.b,
  'phone:start': m.start,
});

/** @type {Record<string, GameProfile>} */
export const GAME_PROFILES = Object.freeze({
  racing: {
    id: 'racing',
    label: 'Racing',
    description: 'Steer, throttle and brake held down; boost, gears and pause as taps.',
    examples: 'LibreCorsa, kart and driving games',
    actions: [
      a('steerLeft', 'Steer left', 'KeyA', true),
      a('steerRight', 'Steer right', 'KeyD', true),
      a('throttle', 'Throttle', 'KeyW', true),
      a('brake', 'Brake', 'KeyS', true),
      a('boost', 'Boost (hold)', 'Space', true),
      a('pause', 'Pause menu', 'Escape', false),
      a('shiftUp', 'Gear up', 'KeyE', false),
      a('shiftDown', 'Gear down', 'KeyQ', false),
      a('aero', 'Active aero / DRS', 'KeyX', false),
      a('restart', 'Restart', 'Backspace', false),
    ],
    remap: {
      'demo:steerLeft': 'steerLeft',
      'demo:steerRight': 'steerRight',
      'demo:throttle': 'throttle',
      'demo:brake': 'brake',
      'demo:boost': 'boost',
      'demo:pause': 'pause',
      'camera:tiltLeft': 'steerLeft',
      'camera:tiltRight': 'steerRight',
      'voice:turnLeft': 'steerLeft',
      'voice:turnRight': 'steerRight',
      'voice:go': 'throttle',
      'voice:stop': 'brake',
      'voice:boost': 'boost',
      'voice:pause': 'pause',
      'voice:gearUp': 'shiftUp',
      'voice:gearDown': 'shiftDown',
      'voice:aero': 'aero',
      'voice:restart': 'restart',
      ...phone({ left: 'steerLeft', right: 'steerRight', btn1: 'throttle', btn2: 'brake', btn3: 'boost',
        up: 'throttle', down: 'brake', a: 'boost', b: 'shiftUp', start: 'pause' }),
    },
  },

  platformer: {
    id: 'platformer',
    label: 'Platformer',
    description: 'Run left and right, jump, climb or crouch, one action button.',
    examples: 'Side-scrollers, jump-and-run games',
    actions: [
      a('moveLeft', 'Move left', 'ArrowLeft', true),
      a('moveRight', 'Move right', 'ArrowRight', true),
      a('jump', 'Jump', 'Space', true),
      a('up', 'Up / climb', 'ArrowUp', true),
      a('down', 'Down / crouch', 'ArrowDown', true),
      a('action', 'Action / attack', 'KeyX', true),
      a('pause', 'Pause', 'Escape', false),
      a('restart', 'Restart', 'KeyR', false),
    ],
    remap: {
      'camera:tiltLeft': 'moveLeft',
      'camera:tiltRight': 'moveRight',
      'voice:turnLeft': 'moveLeft',
      'voice:turnRight': 'moveRight',
      'voice:go': 'moveRight',
      'voice:jump': 'jump',
      'voice:up': 'up',
      'voice:down': 'down',
      'voice:fire': 'action',
      'voice:pause': 'pause',
      'voice:restart': 'restart',
      ...phone({ left: 'moveLeft', right: 'moveRight', btn1: 'jump', btn2: 'action', btn3: 'down',
        up: 'up', down: 'down', a: 'jump', b: 'action', start: 'pause' }),
    },
  },

  topdown: {
    id: 'topdown',
    label: 'Top-down / arcade',
    description: 'Move in four directions (WASD), fire or act, interact.',
    examples: 'Arcade shooters, adventure and maze games, Snake, Pac-Man style',
    actions: [
      a('moveUp', 'Move up', 'KeyW', true),
      a('moveDown', 'Move down', 'KeyS', true),
      a('moveLeft', 'Move left', 'KeyA', true),
      a('moveRight', 'Move right', 'KeyD', true),
      a('action', 'Fire / action', 'Space', true),
      a('interact', 'Use / interact', 'KeyE', false),
      a('pause', 'Pause', 'Escape', false),
      a('restart', 'Restart', 'KeyR', false),
    ],
    remap: {
      'camera:tiltLeft': 'moveLeft',
      'camera:tiltRight': 'moveRight',
      'camera:headPitchUp': 'moveUp',
      'camera:headPitchDown': 'moveDown',
      'voice:turnLeft': 'moveLeft',
      'voice:turnRight': 'moveRight',
      'voice:up': 'moveUp',
      'voice:down': 'moveDown',
      'voice:go': 'moveUp',
      'voice:fire': 'action',
      'voice:use': 'interact',
      'voice:pause': 'pause',
      'voice:restart': 'restart',
      ...phone({ left: 'moveLeft', right: 'moveRight', btn1: 'moveUp', btn2: 'moveDown', btn3: 'action',
        up: 'moveUp', down: 'moveDown', a: 'action', b: 'interact', start: 'pause' }),
    },
  },

  puzzle: {
    id: 'puzzle',
    label: 'Puzzle / menus',
    description: 'Arrow keys one step at a time, select, back, undo. Good for turn-based games.',
    examples: '2048, Sokoban, card and board games, Tetris-style, menu navigation',
    actions: [
      a('up', 'Up', 'ArrowUp', false),
      a('down', 'Down', 'ArrowDown', false),
      a('left', 'Left', 'ArrowLeft', false),
      a('right', 'Right', 'ArrowRight', false),
      a('select', 'Select / OK', 'Enter', false),
      a('back', 'Back / cancel', 'Escape', false),
      a('secondary', 'Rotate / secondary', 'Space', false),
      a('undo', 'Undo', 'KeyZ', false),
    ],
    remap: {
      'camera:tiltLeft': 'left',
      'camera:tiltRight': 'right',
      'camera:headPitchUp': 'up',
      'camera:headPitchDown': 'down',
      'voice:turnLeft': 'left',
      'voice:turnRight': 'right',
      'voice:up': 'up',
      'voice:down': 'down',
      'voice:select': 'select',
      'voice:back': 'back',
      'voice:undo': 'undo',
      'voice:jump': 'secondary',
      'voice:pause': 'back',
      ...phone({ left: 'left', right: 'right', btn1: 'select', btn2: 'back', btn3: 'secondary',
        up: 'up', down: 'down', a: 'select', b: 'back', start: 'back' }),
    },
  },

  custom: {
    id: 'custom',
    label: 'Any game (custom)',
    description: 'A blank gamepad: four directions and four buttons. Pick the key each one presses.',
    examples: 'Anything else that is played with a keyboard',
    actions: [
      a('up', 'Up', 'ArrowUp', true),
      a('down', 'Down', 'ArrowDown', true),
      a('left', 'Left', 'ArrowLeft', true),
      a('right', 'Right', 'ArrowRight', true),
      a('buttonA', 'Button A', 'Space', true),
      a('buttonB', 'Button B', 'Enter', true),
      a('buttonC', 'Button C', 'KeyE', true),
      a('menu', 'Menu', 'Escape', false),
    ],
    remap: {
      'camera:tiltLeft': 'left',
      'camera:tiltRight': 'right',
      'voice:turnLeft': 'left',
      'voice:turnRight': 'right',
      'voice:up': 'up',
      'voice:down': 'down',
      'voice:jump': 'buttonA',
      'voice:fire': 'buttonA',
      'voice:select': 'buttonB',
      'voice:use': 'buttonC',
      'voice:back': 'menu',
      'voice:pause': 'menu',
      ...phone({ left: 'left', right: 'right', btn1: 'buttonA', btn2: 'buttonB', btn3: 'buttonC',
        up: 'up', down: 'down', a: 'buttonA', b: 'buttonB', start: 'menu' }),
    },
  },
});

export const DEFAULT_PROFILE_ID = 'racing';

/** @param {string} [id] */
export function getProfile(id) {
  return GAME_PROFILES[id] || GAME_PROFILES[DEFAULT_PROFILE_ID];
}

/** @param {string} [id] */
export function profileKeyCodes(id) {
  return Object.fromEntries(getProfile(id).actions.map((x) => [x.id, x.key]));
}

/** Default remap for a profile. On-screen buttons need no entry: `demo:<action>` presses that action. */
export function profileRemap(id) {
  return { ...getProfile(id).remap };
}

/** @param {string} [id] */
export function profileActionLabels(id) {
  return Object.fromEntries(getProfile(id).actions.map((x) => [x.id, x.label]));
}

/** Every key any profile uses by default, so a stale action id still resolves to a key. */
export const ALL_DEFAULT_KEY_CODES = Object.freeze(
  Object.assign({}, ...Object.values(GAME_PROFILES).reverse().map((p) => profileKeyCodes(p.id)))
);

/** Keys the player can pick in Setup (plus any key they capture by pressing it). */
export const PICKABLE_KEY_CODES = Object.freeze([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Space', 'Enter', 'Escape', 'Backspace', 'Tab',
  'ShiftLeft', 'ControlLeft', 'AltLeft',
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => `Key${c}`),
  ...'0123456789'.split('').map((d) => `Digit${d}`),
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
  'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'Insert',
]);

/**
 * KeyboardEvent.code → desktop adapter key name (access_adapter.keys), or null when the
 * adapter cannot press it (the browser-tab route still can).
 * @param {string} code
 */
export function adapterKeyName(code) {
  if (!code) return null;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return code.slice(6);
  if (/^F([1-9]|1[0-2])$/.test(code)) return code.toLowerCase();
  const named = {
    Space: 'space', Enter: 'enter', NumpadEnter: 'enter', Tab: 'tab', Escape: 'esc',
    ShiftLeft: 'shift', ShiftRight: 'shift', ControlLeft: 'ctrl', ControlRight: 'ctrl',
    AltLeft: 'alt', AltRight: 'alt', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left',
    ArrowRight: 'right', Backspace: 'backspace', Delete: 'delete', Home: 'home', End: 'end',
    PageUp: 'pageup', PageDown: 'pagedown', Insert: 'insert',
  };
  return named[code] || null;
}

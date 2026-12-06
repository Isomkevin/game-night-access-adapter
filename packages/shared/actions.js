/**
 * Shared copy; the extension vendors it as extension/lib/actions.js (MV3 cannot import outside its folder). Keep both identical apart from this line.
 *
 * Racing-profile names kept for older imports. New code reads actions from the
 * active game profile (lib/game-profiles.js).
 */
import { GAME_PROFILES, ALL_DEFAULT_KEY_CODES, profileActionLabels } from './game-profiles.js';

const racing = GAME_PROFILES.racing.actions;

/** Racing profile actions (LibreCorsa demo). */
export const GAME_ACTIONS = Object.freeze(racing.map((x) => x.id));

/** Labels for every action in every profile (racing wins on shared ids). */
export const ACTION_LABELS = Object.freeze({
  ...Object.assign({}, ...Object.keys(GAME_PROFILES).reverse().map((id) => profileActionLabels(id))),
});

/** Default key for every action in every profile. */
export const DEFAULT_KEY_CODES = ALL_DEFAULT_KEY_CODES;

export function keyCodeLabel(code) {
  if (!code) return '—';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const named = {
    Space: 'Space', Escape: 'Esc', Backspace: '⌫', Enter: 'Enter', Tab: 'Tab',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    ShiftLeft: 'Shift', ControlLeft: 'Ctrl', AltLeft: 'Alt',
  };
  return named[code] || code;
}

/** Actions held down while pressed, across all profiles. */
export const HOLD_ACTIONS = new Set(
  Object.values(GAME_PROFILES).flatMap((p) => p.actions.filter((x) => x.hold).map((x) => x.id))
);

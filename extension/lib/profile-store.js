/**
 * Active game profile + each profile's own customizations, in chrome.storage.local.
 *
 * `remap` / `keyCodes` always hold the ACTIVE profile's settings (that is what the
 * service worker reads). Switching profile files the current ones away under
 * `profileSettings[<old>]` and brings back `profileSettings[<new>]` (or the new
 * profile's defaults), so customizing Racing and then trying Platformer loses nothing.
 * `siteProfiles[host]` remembers which profile a game site uses.
 */
import { DEFAULT_PROFILE_ID, getProfile, profileKeyCodes, profileRemap } from './game-profiles.js';

export const PROFILE_KEYS = Object.freeze({
  gameProfile: 'gameProfile',
  profileSettings: 'profileSettings',
  siteProfiles: 'siteProfiles',
  remap: 'remap',
  keyCodes: 'keyCodes',
});

/** @param {chrome.storage.StorageArea} [area] */
export async function activeProfileId(area = chrome.storage.local) {
  const data = await area.get(PROFILE_KEYS.gameProfile);
  return getProfile(data[PROFILE_KEYS.gameProfile]).id;
}

/**
 * Make `profileId` the active profile.
 * @param {string} profileId
 * @param {{ host?: string, reset?: boolean, area?: chrome.storage.StorageArea }} [opts]
 *   host: remember this profile for that game site. reset: use the profile's defaults
 *   instead of the player's saved customizations for it.
 * @returns {Promise<{ profile: string, remap: Record<string,string>, keyCodes: Record<string,string> }>}
 */
export async function switchProfile(profileId, { host = '', reset = false, area = chrome.storage.local } = {}) {
  const next = getProfile(profileId).id;
  const data = await area.get(Object.values(PROFILE_KEYS));
  const current = getProfile(data[PROFILE_KEYS.gameProfile] || DEFAULT_PROFILE_ID).id;
  const saved = { ...(data[PROFILE_KEYS.profileSettings] || {}) };
  if (data[PROFILE_KEYS.remap] && data[PROFILE_KEYS.keyCodes]) {
    saved[current] = { remap: data[PROFILE_KEYS.remap], keyCodes: data[PROFILE_KEYS.keyCodes] };
  }
  const restored = !reset && saved[next];
  const remap = restored ? restored.remap : profileRemap(next);
  const keyCodes = restored ? { ...profileKeyCodes(next), ...restored.keyCodes } : profileKeyCodes(next);
  saved[next] = { remap, keyCodes };
  const patch = {
    [PROFILE_KEYS.gameProfile]: next,
    [PROFILE_KEYS.profileSettings]: saved,
    [PROFILE_KEYS.remap]: remap,
    [PROFILE_KEYS.keyCodes]: keyCodes,
  };
  if (host) {
    patch[PROFILE_KEYS.siteProfiles] = { ...(data[PROFILE_KEYS.siteProfiles] || {}), [host]: next };
  }
  await area.set(patch);
  return { profile: next, remap, keyCodes };
}

/** Profile remembered for a game site, or null. */
export async function profileForHost(host, area = chrome.storage.local) {
  if (!host) return null;
  const data = await area.get(PROFILE_KEYS.siteProfiles);
  const id = (data[PROFILE_KEYS.siteProfiles] || {})[host];
  return id ? getProfile(id).id : null;
}

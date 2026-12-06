/**
 * One owner per held key.
 *
 * Keys can reach a game two ways: the desktop adapter (OS-level keys for the
 * focused window) or the browser tab (synthetic KeyboardEvents). Sending the
 * same press both ways fires it twice; sending a down one way and its up the
 * other way leaves a key stuck. This router enforces three rules:
 *
 * 1. A hold picks its route once, at `down`. Its `up` and every refresh go the
 *    same way, even if the adapter comes or goes in between.
 * 2. A press is only re-sent to the tab when the adapter definitely did not get
 *    it (connection refused). A timeout is ambiguous, so it is not re-sent:
 *    a missed press is better than a doubled one.
 * 3. Holds on the same target key are counted. The key goes down for the first
 *    holder and up after the last one lets go, so the phone and the on-screen
 *    pad can both hold W without one releasing it under the other.
 *
 * The adapter treats holds as 2.5 s leases. Sources that do not refresh their
 * own holds (on-screen pad, phone page) are renewed here; camera and voice
 * already re-send `down` while held, so their refreshes are forwarded instead.
 */

/** Sources that re-send `down` while a hold lasts. */
export const SELF_REFRESHING_SOURCES = new Set(['camera', 'voice']);

/** @typedef {'ok'|'offline'|'unknown'|'refused'} AdapterOutcome */

export class InputRouter {
  /**
   * @param {object} deps
   * @param {(adapterAction: string) => boolean} deps.adapterUsable
   *   Whether to try the desktop adapter for this action right now.
   * @param {(adapterAction: string, state: string) => Promise<{outcome: AdapterOutcome} & object>} deps.adapterPress
   *   `offline`: definitely not delivered. `unknown`: timed out, may have landed.
   *   `refused`: the adapter answered no (Send keys off, no mapping).
   * @param {(holdId: string, code: string, state: string, evt: object) => Promise<unknown>|unknown} deps.tabApply
   * @param {() => Promise<unknown>|unknown} [deps.adapterReleaseAll]
   * @param {() => number} [deps.now]
   * @param {(fn: () => void, ms: number) => unknown} [deps.setInterval]
   * @param {(id: unknown) => void} [deps.clearInterval]
   * @param {number} [deps.renewMs] Adapter lease renewal period (lease is 2.5 s).
   * @param {number} [deps.staleMs] Forget a self-refreshing hold after this much silence.
   */
  constructor({
    adapterUsable,
    adapterPress,
    tabApply,
    adapterReleaseAll = () => {},
    now = () => Date.now(),
    setInterval: setIntervalFn = globalThis.setInterval?.bind(globalThis),
    clearInterval: clearIntervalFn = globalThis.clearInterval?.bind(globalThis),
    renewMs = 1000,
    staleMs = 3000,
  }) {
    this.adapterUsable = adapterUsable;
    this.adapterPress = adapterPress;
    this.tabApply = tabApply;
    this.adapterReleaseAll = adapterReleaseAll;
    this.now = now;
    this.setIntervalFn = setIntervalFn;
    this.clearIntervalFn = clearIntervalFn;
    this.renewMs = renewMs;
    this.staleMs = staleMs;
    /** @type {Map<string, {target: 'adapter'|'tab', ref: string, code: string, selfRefresh: boolean, seen: number}>} */
    this.holds = new Map();
    /** @type {Map<string, number>} `${target}|${ref}` → number of holders */
    this.counts = new Map();
    this.timer = null;
  }

  /** Where each held logical input went, for tests and status. */
  snapshot() {
    return Object.fromEntries([...this.holds].map(([id, h]) => [id, h.target]));
  }

  /**
   * @param {{source: string, action: string, state: string}} evt
   * @param {{adapterAction: string, code: string}} route  What this press means on each target.
   * @returns {Promise<object>} Result for the caller (voice shows it to the player).
   */
  async handle(evt, route) {
    await this.purgeStale();
    const holdId = `${evt.source}:${evt.action}`;
    if (evt.state === 'up') return this.release(holdId, evt);
    if (evt.state === 'down') return this.hold(holdId, evt, route);
    return this.pulse(holdId, evt, route);
  }

  async hold(holdId, evt, route) {
    const existing = this.holds.get(holdId);
    if (existing) {
      const sameMeaning = existing.target === 'adapter'
        ? existing.ref === route.adapterAction
        : existing.code === route.code;
      if (sameMeaning) {
        existing.seen = this.now();
        // Camera/voice refresh: forward so the adapter lease and camera expiry stay alive.
        if (existing.selfRefresh) return this.send(existing, 'down', evt);
        return { ok: true, target: existing.target };
      }
      // The player remapped mid-hold: let go of the old meaning first.
      await this.release(holdId, evt);
    }

    const selfRefresh = SELF_REFRESHING_SOURCES.has(evt.source);
    if (route.adapterAction && this.adapterUsable(route.adapterAction)) {
      const hold = { target: 'adapter', ref: route.adapterAction, code: route.code, selfRefresh, seen: this.now() };
      const first = this.addCount(hold) === 1;
      if (!first) {
        this.holds.set(holdId, hold);
        return { ok: true, target: 'adapter' };
      }
      const res = await this.adapterPress(hold.ref, 'down');
      if (res.outcome === 'ok' || res.outcome === 'unknown') {
        // `unknown`: it may have landed, so the adapter owns this hold (its up goes there too).
        this.holds.set(holdId, hold);
        this.ensureRenewal();
        return { ...res, ok: res.outcome === 'ok', target: 'adapter' };
      }
      this.subCount(hold);
      if (res.outcome === 'refused') return { ...res, ok: false, target: 'adapter' };
      // `offline`: the adapter never saw it, so the tab can take it without doubling.
    }

    if (!route.code) return { ok: false, target: 'tab', error: 'No key code for this action.' };
    const hold = { target: 'tab', ref: route.code, code: route.code, selfRefresh, seen: this.now() };
    this.holds.set(holdId, hold);
    // Camera keys keep their own per-action expiry in the tab path, so forward every down.
    if (this.addCount(hold) === 1 || evt.source === 'camera') await this.tabApply(holdId, hold.code, 'down', evt);
    return { ok: true, target: 'tab' };
  }

  async release(holdId, evt) {
    const hold = this.holds.get(holdId);
    if (!hold) {
      // Camera ups after a disconnect/expiry still clear the tab-side camera receiver.
      if (evt?.source === 'camera') await this.tabApply(holdId, '', 'up', evt);
      return { ok: true, target: 'none' };
    }
    this.holds.delete(holdId);
    const last = this.subCount(hold) === 0;
    if (hold.target === 'tab' && (last || evt?.source === 'camera')) {
      await this.tabApply(holdId, hold.code, 'up', evt);
    } else if (hold.target === 'adapter' && last) {
      const res = await this.adapterPress(hold.ref, 'up');
      if (res.outcome === 'offline') {
        // Nothing to release there any more; its lease runs out on its own.
      }
    }
    this.stopRenewalIfIdle();
    return { ok: true, target: hold.target };
  }

  async pulse(holdId, evt, route) {
    if (route.adapterAction && this.adapterUsable(route.adapterAction)) {
      if (this.isHeld('adapter', route.adapterAction)) return { ok: true, target: 'adapter' };
      const res = await this.adapterPress(route.adapterAction, 'pulse');
      if (res.outcome === 'ok') return { ...res, ok: true, target: 'adapter' };
      if (res.outcome === 'unknown') return { ...res, ok: false, target: 'adapter', error: 'The desktop adapter did not answer in time.' };
      if (res.outcome === 'refused') return { ...res, ok: false, target: 'adapter' };
    }
    if (!route.code) return { ok: false, target: 'tab', error: 'No key code for this action.' };
    if (this.isHeld('tab', route.code) && evt.source !== 'camera') return { ok: true, target: 'tab' };
    await this.tabApply(holdId, route.code, 'pulse', evt);
    return { ok: true, target: 'tab' };
  }

  /** Stop all inputs: forget every hold and release both routes. */
  async releaseAll() {
    const adapterHeld = [...this.holds.values()].some((h) => h.target === 'adapter');
    this.holds.clear();
    this.counts.clear();
    this.stopRenewalIfIdle();
    if (adapterHeld) await this.adapterReleaseAll();
  }

  /** Forget camera holds (bridge closed). Tab side is released by the camera receiver. */
  async dropSource(source) {
    for (const [id, hold] of [...this.holds]) {
      if (!id.startsWith(`${source}:`)) continue;
      this.holds.delete(id);
      if (this.subCount(hold) === 0 && hold.target === 'adapter') await this.adapterPress(hold.ref, 'up');
    }
    this.stopRenewalIfIdle();
  }

  /** Renew pad/phone adapter leases; forget self-refreshing holds that went quiet. */
  async tick() {
    await this.purgeStale();
    const renew = new Set();
    for (const hold of this.holds.values()) {
      if (hold.target === 'adapter' && !hold.selfRefresh) renew.add(hold.ref);
    }
    for (const ref of renew) {
      const res = await this.adapterPress(ref, 'down');
      if (res.outcome === 'offline') {
        // Adapter went away: its keys are released with it. Do not move holds to the tab
        // mid-press; the player presses again and the new hold picks the tab.
        for (const [id, hold] of [...this.holds]) {
          if (hold.target === 'adapter' && hold.ref === ref) {
            this.holds.delete(id);
            this.subCount(hold);
          }
        }
      }
    }
    this.stopRenewalIfIdle();
  }

  /** Camera/voice holds whose source went quiet: their key is already released or expiring. */
  async purgeStale() {
    const now = this.now();
    for (const [id, hold] of [...this.holds]) {
      if (!hold.selfRefresh || now - hold.seen <= this.staleMs) continue;
      this.holds.delete(id);
      if (this.subCount(hold) === 0 && hold.target === 'adapter') await this.adapterPress(hold.ref, 'up');
    }
  }

  isHeld(target, ref) {
    return (this.counts.get(`${target}|${ref}`) || 0) > 0;
  }

  addCount(hold) {
    const key = `${hold.target}|${hold.ref}`;
    const n = (this.counts.get(key) || 0) + 1;
    this.counts.set(key, n);
    return n;
  }

  subCount(hold) {
    const key = `${hold.target}|${hold.ref}`;
    const n = Math.max(0, (this.counts.get(key) || 0) - 1);
    if (n) this.counts.set(key, n);
    else this.counts.delete(key);
    return n;
  }

  send(hold, state, evt) {
    if (hold.target === 'adapter') return this.adapterPress(hold.ref, state).then((res) => ({ ...res, ok: res.outcome === 'ok', target: 'adapter' }));
    return Promise.resolve(this.tabApply(`${evt.source}:${evt.action}`, hold.code, state, evt)).then(() => ({ ok: true, target: 'tab' }));
  }

  ensureRenewal() {
    if (this.timer != null || !this.setIntervalFn) return;
    this.timer = this.setIntervalFn(() => {
      this.tick().catch((error) => console.error('[Router] Renewal failed', error));
    }, this.renewMs);
  }

  stopRenewalIfIdle() {
    if (this.timer == null) return;
    if ([...this.holds.values()].some((h) => h.target === 'adapter')) return;
    this.clearIntervalFn?.(this.timer);
    this.timer = null;
  }
}

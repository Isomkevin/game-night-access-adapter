# What this project is supposed to be and do

**Game Night Access Adapter** is an accessibility adapter for gaming controls. It lets players with different motor access needs — starting with co-designer **Justin Machogu** (limited finger mobility) — play keyboard-driven browser games using remappable camera, voice, phone, and on-screen controls instead of mouse and multi-key keyboard chords. [LibreCorsa](https://github.com/KhazP/librecorsa) is the included demo game, not the product limit.

The game itself is **not** rewritten. Alternate inputs are translated into the keyboard codes the focused game already understands.

New developers: [ONBOARDING.md](ONBOARDING.md) (run the stack) → [DEPLOY.md](DEPLOY.md) (local + Render) → [GLOSSARY.md](GLOSSARY.md) (terms) → [DEV_ENVIRONMENT.md](DEV_ENVIRONMENT.md) (ports/terminals). Technical data flow: [architecture.md](architecture.md). Wire contract: [protocol.md](protocol.md). Short judging write-up: [writeup.md](writeup.md). Full index: [README.md](README.md).

## Problem

Browser games often assume the player can hold several keys, use a mouse, and react continuously. That locks people with motor access needs out of playing with friends and family. Justin likes racing games, but stock controls are not something he can rebind to the body movements he can actually use.

Justin’s core ask: **fully remappable controls** — change mappings without editing code.

Challenge constraints:

- **No extra hardware** (no USB gamepad requirement; phone is a software controller, not ADB/USB)
- Must work on Justin’s **macOS** MacBook as well as Windows/Chrome
- Prefer in-browser APIs (WebSocket, getUserMedia, Web Speech)

## What it is supposed to do

Any accessible input becomes a **logical** action, gets remapped by the player, and is injected as a key the game already listens for:

```text
Camera / voice / phone / demo (on-screen) UI
        ↓  JSON events
 Local bridge (WebSocket, port 18765)
        ↓
 Chrome extension (player’s remap table)
        ↓
 Game keyboard codes (defaults: KeyW, KeyA, KeyS, KeyD, Space, …)
```

### Intended input methods

| Input | How it is meant to work |
| --- | --- |
| **Camera / vision** | Webcam + MediaPipe. Head tilt, face/hand/finger gestures map to remappable `camera:*` actions (steer, throttle, etc.). Head-only steering page available under `/camera/head-steering.html`. |
| **Voice** | Spoken phrases such as “turn left”, “go”, “stop”, “boost”, “pause”. Demo in `voice/`; judged path uses the AI for Accessibility Toolkit **Controller**. |
| **Phone** | A web page on the same Wi‑Fi. Tilt the phone to steer; large on-screen buttons for throttle, brake, and boost. Software controller only — not USB/ADB. |
| **On-screen / demo pad** | Buttons in the extension popup (hold or latch). Never needs the bridge. With the desktop adapter running it presses OS keys in the focused game window; otherwise it injects into the pinned tab. |

### Remapping (Justin’s core need)

1. An input source sends logical `action` + `source` (e.g. phone + `tiltLeft`).
2. The extension builds a key such as `phone:tiltLeft`.
3. It looks up the player’s remap → game action (e.g. `steerLeft`).
4. It looks up the key code (`KeyA` or a player override).
5. It injects `keydown` / `keyup` into the pinned game tab.

Settings live in `chrome.storage.local` and can be exported/imported as JSON from the extension Options / Setup UI.

### Game types (not just racing)

The game actions come from the active **game type** (`extension/lib/game-profiles.js`). Switching game type swaps the action list, the default keys and the default mapping of every input; each game type keeps its own customizations, and the extension remembers the game type per game site (`extension/lib/profile-store.js`).

| Game type | For | Actions (default keys) |
| --- | --- | --- |
| **Racing** | LibreCorsa, kart and driving games | Steer A/D, throttle W, brake S, boost Space, pause Esc, gears E/Q, aero X, restart Backspace |
| **Platformer** | Side-scrollers, jump-and-run | Move ←/→, jump Space, up/climb ↑, down/crouch ↓, action X, pause Esc, restart R |
| **Top-down / arcade** | Shooters, adventure, maze, Snake / Pac-Man style | Move W/A/S/D, fire Space, interact E, pause Esc, restart R |
| **Puzzle / menus** | 2048, Sokoban, card and board games, menus | ↑ ↓ ← → one step at a time, select Enter, back Esc, rotate Space, undo Z |
| **Any game (custom)** | Anything else played with a keyboard | Four directions + buttons A/B/C + menu, each set to any key |

Input sources do not change per game: they send fixed logical ids (`phone:a`, `voice:jump`, `camera:headPitchUp`, …) and the game type maps them. The phone page offers a Racing and a Gamepad layout; voice adds general commands next to the racing ones.

Holds (`down` then `up`) are for movement, steering and pedals. Voice (and some camera pulses) use a short `pulse` (keydown, then keyup after ~120 ms). Sources that send `down` must eventually send `up`, or the game treats the key as stuck.

### When keys matter

On the browser-tab route, each key is one `KeyboardEvent` built in the page's own world (`content/page-hook.js`), fired at the focused element so it reaches listeners on a canvas, `document` and `window`, with `key`, `code`, `keyCode` and `which` set (older games such as 2048 read `which`). Games that require `event.isTrusted` need the desktop adapter route.

## How the pieces fit

This is a monorepo. `game/` (LibreCorsa) and `toolkit/` (fork of the [AI for Accessibility Toolkit](https://github.com/AI-for-Accessibility-Collective/AI-for-Accessibility-Toolkit)) are git submodules and stay upstream code. The adapter is everything around them.

| Piece | Role |
| --- | --- |
| `camera/`, `voice/`, `phone-controller/` | Turn sensors/buttons into JSON `{ type:"input", source, action, state, … }` |
| `bridge/` | Local Node HTTP + WebSocket hub on port **18765**; serves controller pages; fans `input` events to the extension |
| `extension/` | Chrome MV3 remap UI, WebSocket client, keystroke injection into the game tab |
| `packages/shared/` | Action IDs + protocol (vendored into `extension/lib/` because MV3 cannot import outside the extension folder) |

```text
[phone | camera | voice | demo popup]
        │  JSON { type:"input", source, action, state }
        ▼
   bridge :18765  (fans out to role=extension)
        ▼
   extension background  (remap source:action → game action → KeyW/…)
        ▼
   content script on pinned game tab  (keydown/keyup)
        ▼
   game physics
```

Demo / on-screen controls talk to the extension **directly** (no bridge required). Badge `OFF` = bridge offline; badge `ON` = bridge connected.

## How keys reach the game

The extension has two routes to the game, and every input (pad, phone page, camera, voice) goes through one router (`extension/lib/input-router.js`) that picks one of them:

| Route | When | What the game receives |
| --- | --- | --- |
| **Desktop adapter** (`access_adapter/`, local API on `127.0.0.1:8765`) | The Game Night desktop adapter is running | Real OS keys (X11 XTest / Windows `SendInput`) in the **focused window** — any game, browser or not. From 0.2.8 the extension presses the key chosen in Setup by name (`POST /api/v1/press {"keys": [...]}`), so every game type works; 0.2.7 and older only press their racing mappings |
| **Browser tab** (content script) | No desktop adapter | One synthetic `KeyboardEvent` per key in the **pinned tab** |

Rules that keep the two from fighting:

1. **A hold picks its route once, at `down`.** Its `up` and every refresh follow the same route, even if the adapter starts or stops mid-press.
2. **No replay on timeout.** A press is re-sent to the tab only when the adapter definitely did not receive it (connection refused). A slow reply might still have pressed the key, so it is not re-sent: a missed press beats a doubled one.
3. **Shared holds are counted.** If the phone page and the pad both hold W, W goes up only after both let go — in the extension and in the desktop adapter, where phone tilt (ADB) and extension presses share one keyboard (`SharedKeyboard` in `access_adapter/keys.py`).
4. **Adapter holds are leases.** The adapter drops a hold that is not refreshed within 2.5 s, so a crashed tab cannot leave a key down. Camera and voice refresh their own holds; the extension renews pad and phone holds every second.

If the adapter refuses a press (for example **Send keys** is off, or no mapping exists for that action) nothing is sent to the tab either — check the adapter window.

On the desktop-adapter route, keys go to whichever window has keyboard focus. If the car does not respond while you hold a popup button, switch the popup to **Latch**, tap the control, then click back into the game (the extension keeps latched holds alive).

### Why not only the toolkit adapter runtime?

The toolkit’s `extension/` runs accessibility **page adapters** (DOM/CSS). Continuous racing input needs a dedicated content script + remap store. Voice still targets the toolkit **Controller**; contribution materials live in [toolkit-contribution/](toolkit-contribution/). Upstream example PR: [AI-for-Accessibility-Toolkit#55](https://github.com/AI-for-Accessibility-Collective/AI-for-Accessibility-Toolkit/pull/55).

### Deployment

Default: everything local (`game` via `npm run dev`, bridge, Load unpacked extension). Step-by-step: [DEPLOY.md](DEPLOY.md).

**Local:** `cd game && npm run dev` → Load unpacked `extension/` → `cd bridge && npm start` (http://127.0.0.1:18765/).

**Cloud (Render):** https://game-night-bridge.onrender.com hosts landing / hub / phone / camera / voice. Point the extension at `wss://game-night-bridge.onrender.com`. Latency-sensitive co-designer racing still prefers LAN/localhost.

## Who it is for

| Role | Focus |
| --- | --- |
| Justin (co-designer / tester) | Remap UI + camera / voice / phone; feedback in [testing-log.md](testing-log.md) |
| Kevin | Extension, monorepo, coordination |
| Omar | Bridge, phone controller |
| Tim | Camera / MediaPipe vision |
| Bunny | Toolkit voice + merges / toolkit PR |

## Status and “done”

**Status:** Verified with Justin and demoed live at the AI for Accessibility hackathon, where the team won. Changes after that session are re-checked end to end (game + extension + bridge + desktop adapter) and recorded in [testing-log.md](testing-log.md); re-test with Justin before calling new input methods supported.

What “done” means for the challenge Saturday:

- Public monorepo with game + toolkit submodules and a working extension demo path
- Remappable controls Justin can change without editing code
- At least one accessible input beyond the on-screen pad (voice and/or camera and/or phone)
- Testing log + toolkit issues + demo video + [writeup.md](writeup.md)

Deliverable checklist: root [README.md](../README.md). Presentation: [presentation.html](presentation.html).

## Credits / license

Game Night team with co-designer Justin Machogu. Demo game LibreCorsa (MIT). AI for Accessibility Toolkit (Apache-2.0). Original adapter code in this repository: MIT (see `LICENSE`).

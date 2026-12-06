# Architecture

## Goal

Remap camera, voice, and phone inputs onto the keyboard actions browser games already understand — with **no extra hardware**. The extension can pin any `http(s)` game tab; [LibreCorsa](https://github.com/KhazP/librecorsa) is the included demo and co-design target (Justin, limited finger mobility).

Product intent (what this is supposed to be and do): [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md).  
New developers: [ONBOARDING.md](ONBOARDING.md).

## Components

| Path | Owner | Role |
| --- | --- | --- |
| `extension/` | Kevin | Chrome MV3: remap UI, WebSocket client, keystroke injection |
| `bridge/` | Omar (+ Kevin stub) | Local Node WebSocket hub; serves phone/camera/voice over LAN |
| `phone-controller/` | Omar / Kevin | DeviceOrientation → protocol events |
| `camera/` | Tim (Kevin backup) | MediaPipe vision controller (head/face/hand/finger) → protocol events |
| `voice/` | Bunny (demo); toolkit Controller for real integration | Speech → protocol events |
| `toolkit/` submodule | Bunny / Kevin | AI-for-Accessibility fork |
| `game/` submodule | upstream | LibreCorsa (unchanged for PoC) |
| `packages/shared/` | shared | Action IDs + protocol (vendored into extension) |

## Data flow

```text
Camera / Voice / Phone / Demo UI
          ↓  (JSON input events)
   Local bridge :18765
          ↓  WebSocket
   Chrome extension (remap table in chrome.storage)
          ↓  KeyboardEvent.code on window
   Pinned game tab (or LibreCorsa demo hosts as fallback)
```

```mermaid
flowchart LR
  subgraph sources [Inputs]
    Demo[Extension demo pad]
    Cam[Camera vision controller]
    Voice[Voice / toolkit]
    Phone[Phone gyro page]
  end
  Bridge[Bridge WS :18765]
  Ext[Extension background]
  Remap[chrome.storage remap]
  Pin[Pinned target tab]
  CS[Content script]
  Game[Browser game]
  Demo --> Ext
  Cam --> Bridge
  Voice --> Bridge
  Phone --> Bridge
  Bridge --> Ext
  Remap --> Ext
  Pin --> Ext
  Ext --> CS
  CS --> Game
```

**Tab targeting:** content scripts load on all `http(s)` pages. Inputs are sent only to the tab pinned via popup **Use this tab** (`chrome.storage.session`). If nothing is pinned (or the pin closed), the extension falls back to LibreCorsa demo URL matches (`localhost:3000`, GitHub Pages).

**In-game camera dock:** popup **Camera overlay** injects a floating iframe of `/camera/?embed=1` into the game tab so MediaPipe keeps running while you play (avoids `document.hidden` releasing inputs when a separate camera tab loses focus). Full gesture setup stays available inside the expanded dock or the standalone camera page.

Demo mode works **without** the bridge so day-one testing does not block on Omar.

## Keystroke injection (spike result)

LibreCorsa (`game/src/components/LibreCorsaSimulator.tsx`) listens for `window` `keydown` / `keyup` and maps `e.code` through `buildKeyLookup` (`game/src/lib/input/bindings.ts`). It does **not** check `event.isTrusted`.

| Path | Mechanism |
| --- | --- |
| Browser tab | `inject.js` asks `page-hook.js` (a MAIN-world content script) for the key; it builds **one** `KeyboardEvent` in the page's world with `key`, `code`, `keyCode`, `which` and fires it at the focused element, so it bubbles to `document` and `window` |
| Desktop adapter | `POST /api/v1/press` on `127.0.0.1:8765` → OS keys in the focused window (any game, including ones that check `isTrusted`) |

Until 2026-12-06 the content script dispatched on `window` **and** a `postMessage` hook dispatched a second copy, so every key arrived twice (pause, gear shift and aero flipped on and straight back off), and games listening on `document` or reading `keyCode`/`which` (2048) got nothing usable. Route selection and hold counting: [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md#how-keys-reach-the-game).

Validated against LibreCorsa source on 2026-11-04 (codes like `KeyW`, `KeyA`, `Space`, `Escape`).

**Phase gate:** injection only matters while the sim phase is `driving`. Menus own the keyboard otherwise.

## Remapping

1. Input source sends logical `action` + `source` (e.g. phone + `tiltLeft`)
2. Extension builds key `phone:tiltLeft`
3. Looks up player remap → game action `steerLeft`
4. Looks up key code `KeyA` (or override)
5. Sends `{ type: "gnaa-apply", code, state }` to content scripts

Profiles live in `chrome.storage.local` and can be exported as JSON from Options.

### Camera steering and recovery

The head-only page (`/camera/head-steering.html`) calibrates a resting head yaw, smooths active motion, and
pulses the existing logical down/up events for partial steering. It does
not bypass the remap table or inject keys directly. The extension's
camera-only receiver tracks original mapped key codes, expires unrefreshed
holds after 800 ms, and releases camera keys when the bridge disconnects.
The camera UI separates bridge status from tracker status and provides
Start, Stop, Recenter, sensitivity, and direction controls. Keep it in a
separate visible window beside the game; a hidden camera page releases
steering. Details and manual checks: [camera/README.md](../camera/README.md).

### Vision controller layers

```text
getUserMedia
  → Face Landmarker (+ optional Gesture Recognizer)
  → continuous signals (pose, blendshapes, hand landmarks)
  → baseline calibration
  → interpreter (thresholds / hysteresis / hold|pulse|toggle)
  → camera:* input events (+ optional setRemap)
```

Camera detection profiles (enabled gestures, thresholds, calibration) live in the page `localStorage`. Game remapping stays in the extension (Options UI and/or `setRemap` from the camera page).

The vision controller remains the `/camera/` entry point. Its link to
`head-steering.html` exposes the independent head-only controller without
replacing gesture profiles or hand/face detection. Fresh valid vision frames
refresh toggle holds; camera pulses release after 120 ms. Both paths share
the camera receiver's expiry and the updated extension payload format.

## Why not the toolkit adapter runtime?

The toolkit’s `extension/` runs accessibility **page adapters** (DOM/CSS). Continuous racing input needs a dedicated content script + remap store. Voice still uses the toolkit **Controller**; Bunny maps phrases to bridge `input` events ([toolkit-contribution/](toolkit-contribution/)).

## Two phone paths (do not confuse them)

| Path | Location | Mechanism | When to use |
| --- | --- | --- | --- |
| **Web phone (default for onboarding / Justin macOS)** | `phone-controller/` via bridge | DeviceOrientation → WebSocket → extension keys | Challenge “no extra hardware”; LAN demo |
| **Desktop ADB tilt (optional)** | `access_adapter/`, `adapters/phone_tilt/` | Wireless/USB ADB sensors → OS keystrokes | Windows/Linux desktop app; see [phone-tilt-adapter.md](phone-tilt-adapter.md) |

New developers should learn the **web** path first ([ONBOARDING.md](ONBOARDING.md)).

## Cross-platform

- Target: Chrome on Windows **and** macOS for the web stack
- Prefer WebSocket + getUserMedia + Web Speech for co-designer sessions
- ADB desktop path is optional and not required to claim the web PoC works

## Deployment

Canonical how-to: **[DEPLOY.md](DEPLOY.md)** · day-to-day ports: [DEV_ENVIRONMENT.md](DEV_ENVIRONMENT.md).

**Local (default):** game `npm run dev`, Load unpacked extension, bridge `npm start` on `:18765`.

**Cloud (Render):** https://game-night-bridge.onrender.com hosts landing / hub / phone / camera / voice over HTTPS. Point the extension Setup → connection address at `wss://game-night-bridge.onrender.com`. Latency-sensitive co-designer racing still prefers LAN/localhost; cloud is for demos and remote controller pages. The game itself can stay on `localhost:3000` or [khazp.github.io/librecorsa](https://khazp.github.io/librecorsa/). Blueprint: [`../render.yaml`](../render.yaml).

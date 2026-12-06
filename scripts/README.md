# Scripts

## `run-tests.mjs`

Runs every suite from the repo root. The root `package.json` wires it up:

```bash
npm test          # JS (extension + camera) then Python (desktop adapter)
npm run test:js   # JS only — Node 20+
npm run test:py   # Python only — pip install -r requirements-dev.txt first
```

## `extension-smoke.mjs`

Optional Playwright smoke that loads the unpacked extension in Chrome and opens Options + popup.

```bash
# from repo root (dev dependency only — kept out of the root package.json)
npm install playwright-core --no-save
node scripts/extension-smoke.mjs
```

Requires LibreCorsa on `http://localhost:3000`. Prefer manual Load unpacked for judging demos.  
How to run the full stack: [docs/DEPLOY.md](../docs/DEPLOY.md).

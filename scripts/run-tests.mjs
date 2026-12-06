/**
 * Run every test suite in the repo from the root: `npm test`.
 *
 *   npm test          JS (extension + camera) then Python (desktop adapter)
 *   npm run test:js   JS only (needs Node 20+)
 *   npm run test:py   Python only (needs `pip install -r requirements-dev.txt`)
 *
 * Node's --test does not expand globs on Windows, so test files are listed here.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JS_DIRS = ['extension/tests', 'camera/tests'];
const which = process.argv[2] || 'all';

function run(cmd, args) {
  const res = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: false });
  if (res.error) return { missing: res.error.code === 'ENOENT', status: 1 };
  return { status: res.status ?? 1 };
}

function jsTests() {
  const files = JS_DIRS.flatMap((dir) =>
    readdirSync(path.join(root, dir))
      .filter((name) => name.endsWith('.test.mjs'))
      .map((name) => path.join(dir, name))
  );
  console.log(`\n▶ JS tests (${files.length} files)`);
  // vm.SourceTextModule (used to load the real background.js / camera pages) is behind this flag.
  return run(process.execPath, ['--experimental-vm-modules', '--test', ...files]).status;
}

function pyTests() {
  console.log('\n▶ Python tests (desktop adapter)');
  for (const python of process.platform === 'win32' ? ['py', 'python'] : ['python3', 'python']) {
    const res = run(python, ['-m', 'pytest', '-q']);
    if (!res.missing) return res.status;
  }
  console.error('Python not found. Install Python 3.10+ and `pip install -r requirements-dev.txt`.');
  return 1;
}

let failed = 0;
if (which === 'all' || which === 'js') failed |= jsTests();
if (which === 'all' || which === 'py') failed |= pyTests();
process.exit(failed ? 1 : 0);

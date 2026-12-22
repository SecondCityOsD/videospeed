// Shared paths and loaders for the upstream-test tooling (see sync.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/** Fork repository root. */
export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Upstream checkout every tool here works against: the port generator, the
 * engine comparison and upstream's own tests (override: VSC_UPSTREAM).
 */
export const upstreamRoot = path.resolve(
  process.env.VSC_UPSTREAM || path.join(repoRoot, '..', 'videospeed-0.12.0')
);

/**
 * Scratch run directory holding the copied tests, the fork's src/ and the
 * test dependencies — kept outside the repository (override: VSC_TEST_RUN_DIR).
 */
export const runDir = path.resolve(
  process.env.VSC_TEST_RUN_DIR || path.join(os.tmpdir(), 'vsc-uxp-upstream-tests')
);

/**
 * Test dependencies. Upstream 0.12.0 itself moved to vitest 5 and jsdom 31;
 * its suite passes unchanged on these, so they stay until it does not.
 */
export const PINNED = { vitest: '4.1.10', jsdom: '30.0.1' };

export const INSTALL_HINT =
  `cd "${runDir}" && npm install --no-audit --no-fund --ignore-scripts ` +
  `vitest@${PINNED.vitest} jsdom@${PINNED.jsdom}`;

/** Page scripts in the fork's real injection order (overlay.js). */
export function overlayScripts() {
  const overlay = fs.readFileSync(path.join(repoRoot, 'chrome/content/overlay.js'), 'utf8');
  const block = overlay.match(/_contentScripts:\s*\[([\s\S]*?)\r?\n\s*\],/);
  if (!block) {
    throw new Error('Could not locate _contentScripts in chrome/content/overlay.js');
  }
  return [...block[1].matchAll(/"([^"]+\.js)"/g)].map((m) => m[1]);
}

/**
 * Give a jsdom window the media and layout it lacks: every media element is
 * playable (its `src` attribute is what it plays), keeps its playbackRate and
 * reports changes to it, and every element is 640x360 at (10, 10).
 */
export function simulateMedia(window) {
  const define = (proto, name, descriptor) =>
    Object.defineProperty(proto, name, { configurable: true, ...descriptor });
  const media = window.HTMLMediaElement.prototype;
  const rates = new WeakMap();
  define(media, 'readyState', { get: () => 4 });
  define(media, 'currentSrc', {
    get() {
      return this.getAttribute('src') || '';
    },
  });
  define(media, 'playbackRate', {
    get() {
      return rates.has(this) ? rates.get(this) : 1;
    },
    set(v) {
      const old = this.playbackRate;
      rates.set(this, v);
      if (old !== v) this.dispatchEvent(new window.Event('ratechange'));
    },
  });

  const element = window.HTMLElement.prototype;
  element.getBoundingClientRect = () => ({
    top: 10, left: 10, width: 640, height: 360, right: 650, bottom: 370, x: 10, y: 10,
  });
  for (const name of ['offsetWidth', 'clientWidth']) define(element, name, { get: () => 640 });
  for (const name of ['offsetHeight', 'clientHeight']) define(element, name, { get: () => 360 });
}

/** Wait until `test()` is truthy; false if that takes longer than `ms`. */
export async function until(test, ms = 4000) {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) return false;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return true;
}

/** Load a test dependency from the run directory, or explain how to get it. */
export function requireFromRunDir(name) {
  try {
    return createRequire(path.join(runDir, 'package.json'))(name);
  } catch {
    console.error(`Cannot load ${name} from ${runDir}.\nRun: node tools/upstream-tests/sync.mjs\nthen: ${INSTALL_HINT}`);
    process.exit(2);
  }
}

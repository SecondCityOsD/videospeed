// Planted bugs for the real-browser test: proof that its checks catch real
// regressions. Each mutant is the given XPI with one exact-match edit in
// one file; it runs the tests meant to catch it, and is "caught" when a
// check fails that passes on the unchanged XPI (same tests, same browser).
//
//   VSC_BROWSER_TEST_DIR=<dir> node tools/browser-test/mutate.mjs --xpi=<xpi>
//     [--browser=palemoon|basilisk] [--only=<mutant id part>] [--list] [--check]
//     [--lane=<n>/<of> --port=<n>]
//
// --check builds every mutant (each edit must match exactly once) and stops.
//
// Results: <dir>/mutants/results.json, one line per mutant on stdout.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// id: short name; file: path inside the XPI; find/replace: the planted bug
// (find must occur exactly once); scenario/only: the tests that should fail.
const MUTANTS = [
  { id: 'sheets-not-attached', file: 'chrome/content/overlay.js',
    find: 'utils.loadSheetUsingURIString(uri, utils[level]);', replace: '/* planted */',
    scenario: 'basics.js', only: 'controller appears over a video' },
  { id: 'popup-commands-dropped', file: 'chrome/content/overlay.js',
    find: 'self._dispatch(bridge, "VSC_MESSAGE", command);', replace: '/* planted */',
    scenario: 'basics.js', only: 'toolbar popup' },
  { id: 'speed-not-remembered', file: 'chrome/content/overlay.js',
    find: 'VSCPrefs.set("lastSpeed", lastSpeed);', replace: '/* planted */',
    scenario: 'basics.js', only: 'remember speed' },
  { id: 'site-rules-ignored', file: 'chrome/content/overlay.js',
    find: 'if (!this._resolveSettings(bridge)) return;', replace: '/* planted */',
    scenario: 'basics.js', only: 'site rules' },
  { id: 'live-settings-not-relayed', file: 'chrome/content/overlay.js',
    find: 'self._dispatch(bridge, "VSC_STORAGE_CHANGED", changes);', replace: '/* planted */',
    scenario: 'basics.js', only: 'mouse wheel: unbound by default, bindable' },
  { id: 'no-teardown-on-disable', file: 'chrome/content/overlay.js',
    find: 'self._dispatch(bridge, "VSC_MESSAGE", { type: self._modules().MESSAGE_TYPES.TEARDOWN });', replace: '/* planted */',
    scenario: 'basics.js', only: 'disable and enable from settings' },
  { id: 'blob-frames-unstyled', file: 'chrome/content/overlay.js',
    find: 'if (!owner || !owner.sheets) return;', replace: 'return;',
    scenario: 'matrix.js', only: 'frames: ' },
  { id: 'settings-answered-every-time', file: 'chrome/content/overlay.js',
    find: 'root.removeEventListener("VSC_REQUEST_SETTINGS", onRequest, false);', replace: '/* planted */',
    scenario: 'stress.js', only: 'booby-trapped' },
  { id: 'remember-setting-ignored', file: 'chrome/content/overlay.js',
    find: '!modules.readPreference(stored, "rememberSpeed")', replace: 'false',
    scenario: 'stress.js', only: 'remember-speed messages' },
  { id: 'page-getters-run-in-chrome', file: 'chrome/content/overlay.js',
    find: 'speed = event.detail.lastSpeed;', replace: 'speed = event.detail.wrappedJSObject.lastSpeed;',
    scenario: 'stress.js', only: 'booby-trapped' },
  { id: 'faster-goes-slower', file: 'src/core/action-handler.js',
    find: "this.adjustSpeed(video, value, { relative: true, authorityBatch: options.authorityBatch });\n        break;\n      }\n\n      case 'slower'",
    replace: "this.adjustSpeed(video, -value, { relative: true, authorityBatch: options.authorityBatch });\n        break;\n      }\n\n      case 'slower'",
    scenario: 'basics.js', only: 'speed shortcuts' },
  { id: 'display-key-dead', file: 'src/core/action-handler.js',
    find: 'this.toggleControllerVisibility(video);', replace: '/* planted */',
    scenario: 'basics.js', only: 'seek shortcuts' },
  { id: 'typing-guard-gone', file: 'src/utils/event-manager.js',
    find: "target.nodeName === 'INPUT' || target.nodeName === 'TEXTAREA' || target.isContentEditable", replace: 'false',
    scenario: 'basics.js', only: 'typing is not a shortcut' },
  { id: 'page-writes-always-win', file: 'src/core/intent-classifier.js',
    find: 'if (clickInWindow && !isNormalReset) {', replace: 'if (true) {',
    scenario: 'stress.js', only: 'arbitration' },
  { id: 'site-choices-never-win', file: 'src/core/intent-classifier.js',
    find: '    if (strong) {', replace: '    if (false) {',
    scenario: 'stress.js', only: 'arbitration' },
  { id: 'endless-fight', file: 'src/core/arbiter.js',
    find: 'const DEFAULT_MAX_FIGHT = 4;', replace: 'const DEFAULT_MAX_FIGHT = 400000;',
    scenario: 'matrix.js', only: 'hostile: page resets the speed every 250 ms' },
  { id: 'no-mutation-observer', file: 'src/observers/mutation-observer.js',
    find: 'this.observer.observe(document, observerOptions);', replace: '/* planted */',
    scenario: 'matrix.js', only: 'dynamic: created, moved and removed' },
  { id: 'shadow-controller-not-escaped', file: 'src/core/video-controller.js',
    find: 'if (window.VSC.ControllerPlacement.mustEscape(positioning.insertionPoint)) {', replace: 'if (false) {',
    scenario: 'matrix.js', only: 'shadow: open shadow root' },
  { id: 'badge-placed-40px-low', file: 'src/ui/controller-placement.js',
    find: 'this.moveInner(Math.max(rect.top - origin.top, 0),', replace: 'this.moveInner(Math.max(rect.top - origin.top, 0) + 40,',
    scenario: 'basics.js', only: 'controller appears over a video' },
  { id: 'badge-stays-behind', file: 'src/ui/controller-placement.js',
    find: "    this.update();\n  }\n\n  /**\n   * A controller in <body>", replace: "  }\n\n  /**\n   * A controller in <body>",
    scenario: 'matrix.js', only: 'layout: the video moves' },
  { id: 'badge-floats-over-the-page', file: 'src/ui/controller-placement.js',
    find: "this.inner.style.visibility = away ? 'hidden' : '';", replace: '/* planted */',
    scenario: 'matrix.js', only: 'layout: player inside a scrolling box' },
  { id: 'thrown-out-for-good', file: 'src/ui/controller-placement.js',
    find: 'this.reinserts < MAX_REINSERTS', replace: 'false',
    scenario: 'matrix.js', only: 'hostile: page throws the controller out' },
  { id: 'puts-it-back-forever', file: 'src/ui/controller-placement.js',
    find: 'const MAX_REINSERTS = 5;', replace: 'const MAX_REINSERTS = 1e9;',
    scenario: 'matrix.js', only: 'hostile: page removes styles' },
  { id: 'waits-for-the-load-event', file: 'src/utils/dom-utils.js',
    find: 'window.VSC.DomUtils.after(START_LIMIT_MS, handleWindowLoad);', replace: '/* planted */',
    scenario: 'matrix.js', only: 'slow: page whose load event' },
  { id: 'waits-for-the-whole-page', file: 'chrome/content/overlay.js',
    find: 'gBrowser.addEventListener("loadeddata", this, true);', replace: '/* planted */',
    scenario: 'matrix.js', only: 'slow: page that never stops' },
  { id: 'waits-for-an-idle-moment', file: 'src/utils/dom-utils.js',
    find: 'const cancelLimit = window.VSC.DomUtils.after(native ? limit : 50, once);',
    replace: 'const cancelLimit = native ? () => {} : window.VSC.DomUtils.after(50, once);',
    scenario: 'matrix.js', only: 'slow: page with a requestIdleCallback' },
  { id: 'trusts-the-page-timers', file: 'src/utils/dom-utils.js',
    find: '  if (hasFrames) {\n    frameId = window.requestAnimationFrame(onFrame);', replace: '  if (false) {\n    frameId = 0;',
    scenario: 'matrix.js', only: 'slow: page that keeps its timers waiting' },
  { id: 'hidden-until-an-attribute-changes', file: 'src/ui/controller-placement.js',
    find: "if (controller && this.host.classList.contains('vsc-hidden')) {", replace: 'if (false) {',
    scenario: 'matrix.js', only: 'layout: a stylesheet gives the video its size later' },
  { id: 'believes-the-event-time', file: 'src/core/rate-watch.js',
    find: '? Math.min(sighting.at, event.timeStamp)', replace: '? event.timeStamp',
    scenario: 'matrix.js', only: 'hostile: page where ratechange comes late' },
  { id: 'fixed-in-fullscreen', file: 'src/ui/controller-placement.js',
    find: "inside ? 'absolute' : 'fixed'", replace: "'fixed'",
    scenario: 'matrix.js', only: 'fullscreen: container inside a transformed one' },
  { id: 'unstyled-in-shadow-fullscreen', file: 'chrome/content/overlay.js',
    find: 'this._loadShadowSheet(target);', replace: '/* planted */',
    scenario: 'matrix.js', only: 'fullscreen: container inside a shadow root' },
  { id: 'rewritten-page-not-restarted', file: 'src/content/restart.js',
    find: 'if (!running || running.root === document.documentElement) {', replace: 'if (true) {',
    scenario: 'matrix.js', only: 'navigation: page rewritten' },
  { id: 'frame-keys-unheard', file: 'src/core/video-controller.js',
    find: 'eventManager.observeFrameDocument(target.ownerDocument);', replace: '/* planted */',
    scenario: 'matrix.js', only: 'frames: blob' },
  { id: 'badge-lies-at-the-limit', file: 'src/core/action-handler.js',
    find: '(limited ? played : numericSpeed)', replace: 'numericSpeed',
    scenario: 'stress.js', only: 'limits' },
  { id: 'controllers-never-released', file: 'src/core/video-controller.js',
    find: 'window.VSC.stateManager.removeController(this.controllerId);', replace: '/* planted */',
    scenario: 'stress.js', only: 'scale: 100 players' },
  { id: 'options-save-writes-nothing', file: 'chrome/content/options/options.js',
    find: 'const ok = await window.VSC.videoSpeedConfig.save(settingsToSave);', replace: 'const ok = true;',
    scenario: 'settings-ui.js', only: 'settings: record a key, save, use it' },
  { id: 'options-take-any-number', file: 'chrome/content/options/options.js',
    find: 'const problem = numberProblem();', replace: 'const problem = null;',
    scenario: 'settings-ui.js', only: 'settings: checkboxes and numbers' },
  { id: 'options-duplicate-unmarked', file: 'chrome/content/options/options.js',
    find: "input.dispatchEvent(new Event('input', { bubbles: true }));\n  markDuplicateKeys();", replace: "input.dispatchEvent(new Event('input', { bubbles: true }));",
    scenario: 'settings-ui.js', only: 'settings: same key on two shortcuts' },
  { id: 'options-failed-save-looks-saved', file: 'chrome/content/options/options.js',
    find: 'if (await save_options()) {', replace: 'await save_options(); if (true) {',
    scenario: 'settings-ui.js', only: 'settings: checkboxes and numbers' },
  { id: 'popup-power-dead', file: 'chrome/content/popup/popup.js',
    find: 'VSCPrefs.set("enabled", enabled);', replace: '/* planted */',
    scenario: 'settings-ui.js', only: 'popup: power button' },
];

// --- ZIP (enough for an XPI: stored or deflated entries, no zip64) -------------

function readZip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(dataAt, dataAt + size);
    entries.push({ name, data: method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function writeZip(entries) {
  const parts = [], central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const packed = zlib.deflateRawSync(data);
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(0, 10); local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0, 8); cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(0, 12); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(packed.length, 20); cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28); cd.writeUInt32LE(offset, 42);
    parts.push(local, nameBuf, packed);
    central.push(cd, nameBuf);
    offset += 30 + nameBuf.length + packed.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBuf, end]);
}

// The XPI's files use CRLF (core.autocrlf on this checkout): edits are
// written with \n and matched either way.
function plant(entries, m) {
  const entry = entries.find((x) => x.name === m.file);
  if (!entry) throw new Error(`${m.id}: no ${m.file} in the XPI`);
  const text = entry.data.toString('utf8');
  const crlf = text.includes('\r\n');
  const find = crlf ? m.find.replace(/\n/g, '\r\n') : m.find;
  const replace = crlf ? m.replace.replace(/\n/g, '\r\n') : m.replace;
  const hits = text.split(find).length - 1;
  if (hits !== 1) throw new Error(`${m.id}: the edit matches ${hits} times in ${m.file}`);
  return entries.map((x) => (x === entry ? { name: x.name, data: Buffer.from(text.replace(find, () => replace), 'utf8') } : x));
}

// --- Runs ---------------------------------------------------------------------------

function failures(report) {
  const out = [];
  for (const t of report.tests) {
    if (t.error) out.push(`${t.name}: ERROR ${String(t.error).split('\n')[0]}`);
    for (const c of t.checks) if (!c.ok) out.push(`${t.name}: ${c.label}`);
  }
  return out;
}

function runOnce(xpi, m, browser, dir) {
  const out = path.join(dir, browser, 'out', 'report.json');
  try { fs.rmSync(out, { force: true }); } catch (e) { /* none */ }
  const started = Date.now();
  spawnSync(process.execPath, [path.join(HERE, 'run.mjs'), `--browser=${browser}`, `--scenario=${m.scenario}`,
    `--only=${m.only}`, `--xpi=${xpi}`, '--timeout=600', ...(args.port ? [`--port=${args.port}`] : [])], { stdio: 'ignore', env: process.env, timeout: 700000 });
  const seconds = Math.round((Date.now() - started) / 1000);
  if (!fs.existsSync(out)) return { seconds, report: null, failed: ['NO REPORT (browser exited or hung)'] };
  const report = JSON.parse(fs.readFileSync(out, 'utf8'));
  if (!report.tests.length) return { seconds, report, failed: ['NO TESTS MATCHED'] };
  return { seconds, report, failed: failures(report) };
}

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
  return m ? [m[1], m[2] == null ? true : m[2]] : [a, true];
}));
// --lane=1/3 is the first of three shares to run side by side, each with its
// own VSC_BROWSER_TEST_DIR and --port. Mutants with a common baseline stay
// together.
const [lane, lanes] = (args.lane || '1/1').split('/').map(Number);
const keys = [...new Set(MUTANTS.map((m) => `${m.scenario}|${m.only}`))];
const selected = MUTANTS.filter((m) => (!args.only || m.id.includes(args.only)) &&
  keys.indexOf(`${m.scenario}|${m.only}`) % lanes === lane - 1);
if (args.list) {
  for (const m of selected) console.log(`${m.id.padEnd(32)} ${m.file}  ->  ${m.scenario} "${m.only}"`);
  process.exit(0);
}
const dir = process.env.VSC_BROWSER_TEST_DIR;
if (!dir || !args.xpi) {
  console.error('usage: VSC_BROWSER_TEST_DIR=<dir> node mutate.mjs --xpi=<xpi> [--browser=] [--only=] [--lane=1/3 --port=] [--list]');
  process.exit(2);
}
const browser = args.browser || 'palemoon';
const base = readZip(fs.readFileSync(args.xpi));
const mutantsDir = path.join(dir, 'mutants');
fs.mkdirSync(mutantsDir, { recursive: true });

// Build every mutant first: an edit that no longer matches is a harness error.
const built = selected.map((m) => {
  const file = path.join(mutantsDir, `${m.id}.xpi`);
  fs.writeFileSync(file, writeZip(plant(base, m)));
  return { m, file };
});

if (args.check) {
  console.log(`${built.length} mutants built in ${mutantsDir}`);
  process.exit(0);
}

const baselines = new Map();
const results = [];
for (const { m, file } of built) {
  const key = `${m.scenario}|${m.only}`;
  if (!baselines.has(key)) {
    const b = runOnce(args.xpi, m, browser, dir);
    baselines.set(key, b);
    console.log(`baseline ${key}: ${b.failed.length} failing (${b.seconds} s)${b.failed.length ? ' — ' + b.failed.slice(0, 3).join(' | ') : ''}`);
  }
  const baseline = baselines.get(key);
  const r = runOnce(file, m, browser, dir);
  const fresh = r.failed.filter((f) => !baseline.failed.includes(f));
  const caught = fresh.length > 0;
  results.push({ id: m.id, scenario: m.scenario, only: m.only, caught, seconds: r.seconds, newFailures: fresh, baselineFailures: baseline.failed });
  console.log(`${caught ? 'CAUGHT ' : 'MISSED '} ${m.id.padEnd(32)} (${r.seconds} s) ${fresh.slice(0, 3).join(' | ')}`);
  fs.writeFileSync(path.join(mutantsDir, 'results.json'), JSON.stringify(results, null, 2));
}
const missed = results.filter((r) => !r.caught);
console.log(`\n${results.length - missed.length} of ${results.length} planted bugs caught${missed.length ? '; missed: ' + missed.map((r) => r.id).join(', ') : ''}`);
process.exit(missed.length ? 1 : 0);

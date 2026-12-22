// Real-browser test: the extension in Pale Moon and/or Basilisk, each in a
// fresh throwaway profile, driven from inside the browser by a small test
// add-on (driver.js) against a local test server (pages.mjs).
//
// Usage: node tools/browser-test/run.mjs [--browser=palemoon|basilisk|all]
//          [--scenario=<file in scenarios/>] [--only=<test name part>]
//          [--xpi=<path>] [--timeout=<seconds>] [--port=<n>]
//
// Without --xpi the XPI is built from the working tree (build-xpi.ps1) into
// the work folder. Work folder: VSC_BROWSER_TEST_DIR, else <tmp>/vsc-browser-test.
// Browsers start with -no-remote and their own profile, so running
// instances and real profiles are never touched. The test pages use W3C
// sample media from media.w3.org (network needed). Sound is off
// (media.volume_scale 0).
//
// The server answers on three loopback addresses, three origins:
// 127.0.0.1 (the site under test), 127.0.0.2 (an embedded third party) and
// 127.0.0.3 (a disabled site in the site-rule checks).

import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { page } from './pages.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const WORK = process.env.VSC_BROWSER_TEST_DIR || path.join(os.tmpdir(), 'vsc-browser-test');
const DRIVER_ID = 'vsc-test-driver@local';

const BROWSERS = {
  palemoon: { name: 'Pale Moon', exe: process.env.UXP_PALEMOON || 'C:\\Program Files\\Pale Moon\\palemoon.exe' },
  basilisk: { name: 'Basilisk', exe: process.env.UXP_BASILISK || 'C:\\Program Files\\Basilisk\\basilisk.exe' },
};

// Quiet, deterministic startup; sideloaded add-ons enabled without asking.
const PREFS = {
  'app.update.enabled': false,
  'app.update.auto': false,
  'browser.shell.checkDefaultBrowser': false,
  'browser.startup.page': 0,
  'browser.startup.homepage': 'about:blank',
  'browser.startup.homepage_override.mstone': 'ignore',
  'startup.homepage_welcome_url': '',
  'startup.homepage_override_url': '',
  'browser.sessionstore.resume_from_crash': false,
  'toolkit.startup.max_resumed_crashes': -1,
  'browser.tabs.warnOnClose': false,
  'browser.warnOnQuit': false,
  'browser.safebrowsing.enabled': false,
  'browser.safebrowsing.malware.enabled': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'toolkit.telemetry.enabled': false,
  'general.warnOnAboutConfig': false,
  'extensions.autoDisableScopes': 0,
  'extensions.enabledScopes': 15,
  'extensions.update.enabled': false,
  'extensions.update.autoUpdateDefault': false,
  'extensions.getAddons.cache.enabled': false,
  'extensions.blocklist.enabled': false,
  'extensions.showMismatchUI': false,
  'extensions.shownSelectionUI': true,
  'xpinstall.signatures.required': false,
  // No plugin (GMP) update checks: browser noise in the console.
  'media.gmp-manager.url': '',
  'media.gmp-manager.updateEnabled': false,
  'media.gmp-provider.enabled': false,
  'devtools.chrome.enabled': true,
  'javascript.options.showInConsole': true,
  'browser.dom.window.dump.enabled': true,
  // Media: autoplay allowed, no sound on the machine running the test.
  'media.autoplay.enabled': true,
  'media.volume_scale': '0.0',
  'full-screen-api.warning.timeout': 0,
  'full-screen-api.warning.delay': 0,
  'full-screen-api.allow-trusted-requests-only': false,
  // Page fullscreen fills the test window only, never the whole screen.
  'full-screen-api.restrict-to-window': true,
  'dom.disable_open_during_load': false,
  // Pages may run long under test; never stop them with a slow-script prompt.
  'dom.max_script_run_time': 0,
  'dom.max_chrome_script_run_time': 0,
  // Real sites: no "leave page?" prompts when the harness closes tabs.
  'dom.disable_beforeunload': true,
};

function parseArgs() {
  const options = { browser: 'all', scenario: 'basics.js', only: '', xpi: '', timeout: 900, port: 8790 };
  for (const arg of process.argv.slice(2)) {
    const match = /^--([a-z]+)=(.*)$/.exec(arg);
    if (!match || !(match[1] in options)) throw new Error(`unknown argument ${arg}`);
    options[match[1]] = typeof options[match[1]] === 'number' ? Number(match[2]) : match[2];
  }
  return options;
}

function buildXpi() {
  const outDir = path.join(WORK, 'xpi');
  fs.mkdirSync(outDir, { recursive: true });
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(REPO, 'build-xpi.ps1'), '-OutDir', outDir], { stdio: 'inherit' });
  const xpis = fs.readdirSync(outDir).filter((f) => f.endsWith('.xpi'))
    .map((f) => path.join(outDir, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  if (!xpis.length) throw new Error('build-xpi.ps1 made no XPI');
  return xpis[0];
}

function addonIdOf(rdfText) {
  const match = /<em:id>([^<]+)<\/em:id>/.exec(rdfText);
  if (!match) throw new Error('no add-on ID in install.rdf');
  return match[1];
}

const DRIVER_RDF = `<?xml version="1.0" encoding="utf-8"?>
<RDF xmlns="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:em="http://www.mozilla.org/2004/em-rdf#">
  <Description about="urn:mozilla:install-manifest">
    <em:id>${DRIVER_ID}</em:id>
    <em:name>VSC test driver</em:name>
    <em:version>1</em:version>
    <em:type>2</em:type>
    <em:bootstrap>true</em:bootstrap>
    <em:unpack>true</em:unpack>
    <em:targetApplication><Description><em:id>{8de7fcbb-c55c-4fbe-bfc5-fc555c87dbc4}</em:id><em:minVersion>28.0</em:minVersion><em:maxVersion>*</em:maxVersion></Description></em:targetApplication>
    <em:targetApplication><Description><em:id>{ec8030f7-c20a-464f-9b0e-13a3a9e97384}</em:id><em:minVersion>52.0</em:minVersion><em:maxVersion>*</em:maxVersion></Description></em:targetApplication>
  </Description>
</RDF>
`;

function prepareProfile(key, xpi, options, base) {
  const profile = path.join(WORK, key, 'profile');
  const out = path.join(WORK, key, 'out');
  fs.rmSync(profile, { recursive: true, force: true });
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(profile, 'extensions', DRIVER_ID), { recursive: true });
  fs.mkdirSync(out, { recursive: true });
  // Downloads (the settings export) land in out/ without a dialog.
  const prefs = {
    ...PREFS,
    'browser.download.folderList': 2,
    'browser.download.dir': out,
    'browser.download.useDownloadDir': true,
    'browser.download.manager.showWhenStarting': false,
    'browser.download.panel.shown': true,
    'browser.helperApps.neverAsk.saveToDisk': 'application/json',
  };
  fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(prefs)
    .map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`).join('\n') + '\n');
  // The add-on under test as its XPI; the driver unpacked.
  const rdf = execFileSync('powershell.exe', ['-NoProfile', '-Command',
    `Add-Type -A System.IO.Compression.FileSystem; $z=[IO.Compression.ZipFile]::OpenRead('${xpi.replace(/'/g, "''")}'); ` +
    `$e=$z.GetEntry('install.rdf'); $r=New-Object IO.StreamReader($e.Open()); $r.ReadToEnd(); $z.Dispose()`]).toString();
  fs.copyFileSync(xpi, path.join(profile, 'extensions', `${addonIdOf(rdf)}.xpi`));
  fs.writeFileSync(path.join(profile, 'extensions', DRIVER_ID, 'install.rdf'), DRIVER_RDF);
  fs.copyFileSync(path.join(HERE, 'driver.js'), path.join(profile, 'extensions', DRIVER_ID, 'bootstrap.js'));
  fs.writeFileSync(path.join(profile, 'vsc-test.json'), JSON.stringify({
    out,
    scenario: path.resolve(HERE, 'scenarios', options.scenario), // a bare name or any path
    only: options.only,
    base,
    browser: key,
  }, null, 2));
  return { profile, out };
}

function startServer(port) {
  const handler = (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const answer = page(url, req.headers.host);
    if (!answer) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }
    res.writeHead(answer.status || 200, {
      'content-type': answer.type || 'text/html; charset=utf-8',
      'cache-control': 'no-cache',
      ...(answer.headers || {}),
    });
    if (answer.hold) {
      res.write(answer.body || ' ');
    } else {
      res.end(answer.body);
    }
  };
  const servers = ['127.0.0.1', '127.0.0.2', '127.0.0.3'].map((host) =>
    new Promise((resolve, reject) => {
      const server = http.createServer(handler);
      server.on('error', reject);
      server.listen(port, host, () => resolve(server));
    }));
  return Promise.all(servers);
}

function killTree(child) {
  try {
    execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } catch (e) { /* already gone */ }
}

function waitForRun(child, doneFile, timeoutMs) {
  return new Promise((resolve) => {
    let exited = false;
    child.on('exit', () => { exited = true; });
    const started = Date.now();
    const tick = () => {
      if (fs.existsSync(doneFile)) return resolve('done');
      if (exited) return resolve('exited');
      if (Date.now() - started > timeoutMs) return resolve('timeout');
      setTimeout(tick, 250);
    };
    tick();
  });
}

function waitForExit(child, ms) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve(true);
    const timer = setTimeout(() => resolve(false), ms);
    child.on('exit', () => { clearTimeout(timer); resolve(true); });
  });
}

function printReport(name, out) {
  const file = path.join(out, 'report.json');
  if (!fs.existsSync(file)) {
    console.log(`  no report (${file})`);
    return false;
  }
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  let failed = 0;
  for (const test of report.tests) {
    const bad = test.checks.filter((c) => !c.ok);
    failed += bad.length + (test.error ? 1 : 0);
    const mark = test.error || bad.length ? 'FAIL' : 'ok  ';
    console.log(`  ${mark} ${test.name} (${test.checks.length - bad.length}/${test.checks.length}, ${(test.ms / 1000).toFixed(1)} s)`);
    for (const c of bad) console.log(`         - ${c.label}: got ${JSON.stringify(c.got)}${'want' in c ? `, want ${JSON.stringify(c.want)}` : ''}`);
    if (test.error) console.log(`         ! ${test.error}`);
    for (const n of test.notes) console.log(`         · ${n}`);
  }
  const own = report.consoleErrors.filter((e) => e.own);
  console.log(`  console: ${own.length} error(s) from the extension, ${report.consoleErrors.length - own.length} from pages/browser`);
  for (const e of own.slice(0, 20)) console.log(`         ! ${e.text}`);
  console.log(`  ${report.tests.length} tests, ${failed} failure(s); report ${file}`);
  return failed === 0;
}

async function main() {
  const options = parseArgs();
  fs.mkdirSync(WORK, { recursive: true });
  const xpi = options.xpi ? path.resolve(options.xpi) : buildXpi();
  console.log(`XPI: ${xpi}`);
  const servers = await startServer(options.port);
  const base = `http://127.0.0.1:${options.port}`;
  const keys = options.browser === 'all' ? Object.keys(BROWSERS) : options.browser.split(',');
  let allOk = true;
  try {
    for (const key of keys) {
      const browser = BROWSERS[key];
      if (!browser) throw new Error(`unknown browser ${key}`);
      if (!fs.existsSync(browser.exe)) {
        console.log(`== ${browser.name}: not found at ${browser.exe} (skipped)`);
        continue;
      }
      const { profile, out } = prepareProfile(key, xpi, options, base);
      const started = Date.now();
      const child = spawn(browser.exe, ['-no-remote', '-profile', profile, 'about:blank'],
        { stdio: 'ignore', env: { ...process.env, MOZ_CRASHREPORTER_DISABLE: '1' } });
      const outcome = await waitForRun(child, path.join(out, 'done'), options.timeout * 1000);
      if (outcome !== 'exited' && !(await waitForExit(child, 15000))) killTree(child);
      // A crash shows only in the exit code: 0 is a browser that closed itself.
      const how = outcome === 'exited' ? `exited by itself (code 0x${(child.exitCode >>> 0).toString(16)})` : outcome;
      console.log(`== ${browser.name}: ${how} after ${((Date.now() - started) / 1000).toFixed(1)} s`);
      allOk = printReport(browser.name, out) && outcome === 'done' && allOk;
    }
  } finally {
    for (const server of servers) {
      server.close();
      server.closeAllConnections(); // the answers held back on purpose
    }
  }
  process.exitCode = allOk ? 0 : 1;
}

main().catch((e) => {
  console.error(e.stack || e);
  process.exitCode = 2;
});

// Chrome-side bridge test: the real chrome/content/overlay.js and
// chrome/modules/VSCPrefs.jsm, loaded against the simulated XPCOM layer in
// xpcom.mjs (plus a stub gBrowser), driving jsdom content documents that run
// the fork's real page scripts. Covers injection decisions, upstream's settings
// contract (docs/settings-trust-boundary.md: the handshake, page writes,
// preference relays, popup commands), frames, disable/teardown, site rules and
// migrations.
//   node tools/upstream-tests/bridge.mjs
// Exits non-zero on any failed expectation.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { repoRoot, overlayScripts, requireFromRunDir } from './lib.mjs';
import { makePrefs } from './xpcom.mjs';

const { JSDOM } = requireFromRunDir('jsdom');
const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
function expect(label, actual, wanted) {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  (got ${JSON.stringify(actual)}, want ${JSON.stringify(wanted)})`}`);
}

/** Every page script overlay.js injects. */
const SCRIPTS = overlayScripts().length;
/** What VSC_SETTINGS_READY's settings hold: the start speed and the nine
 *  runtime preferences (upstream runtime-settings.js), in this order. */
const RUNTIME_KEYS = ['initialSpeed', 'rememberSpeed', 'exclusiveKeys', 'audioBoolean', 'startHidden', 'controllerOpacity', 'controllerButtonSize', 'customCSS', 'keyBindings', 'logLevel'];
const DEFAULT_RULES = ['imgur.com', 'teams.microsoft.com', 'meet.google.com'].map((pattern) => ({ pattern, enabled: false, speed: null }));

// --- Chrome window ---------------------------------------------------------------
// The real overlay.js over the simulated XPCOM layer (xpcom.mjs).
function makeChrome(userPrefs = {}) {
  const prefs = makePrefs(userPrefs);
  const { Components, Services, utils, VSCPrefs } = prefs;
  const button = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } };
  const gBrowser = { browsers: [], selectedBrowser: null, addEventListener() {}, removeEventListener() {} };
  const overlayCtx = {
    Components: { ...Components, utils: { ...utils, import() { overlayCtx.VSCPrefs = VSCPrefs; } } },
    Services,
    gBrowser,
    document: { getElementById: (id) => (id === 'videospeed-button' ? button : null) },
    window: { addEventListener() {} },
    // The browser window's timers (overlay.js batches its pref relay).
    setTimeout,
    clearTimeout,
  };
  vm.createContext(overlayCtx);
  vm.runInContext(fs.readFileSync(path.join(repoRoot, 'chrome/content/overlay.js'), 'utf8'), overlayCtx);
  return { VSCPrefs, overlay: overlayCtx.VideoSpeedOverlay, gBrowser, button, user: prefs.user, errors: prefs.errors, branch: prefs.branch };
}

// A content document: jsdom page with a sized, playable <video>. The real
// overlay decides whether to inject; the harness then runs the page scripts
// overlay.js would have loaded (resource:// URLs do not load in jsdom), unless
// `run` is false (a document whose scripts have not run yet).
function makePage(chrome, url, { run = true } = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="p"><video src="a.mp4"></video></div></body></html>', {
    url,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const pageErrors = [];
  const pageWarnings = []; // the VSC logger's WARNING:/ERROR: lines
  window.addEventListener('error', (e) => pageErrors.push(e.message));
  window.console.log = (...a) => {
    const line = a.join(' ');
    if (/^(WARNING|ERROR):/.test(line)) pageWarnings.push(line);
  };
  window.console.error = (...a) => pageErrors.push(a.join(' '));
  const rates = new WeakMap();
  const proto = window.HTMLMediaElement.prototype;
  Object.defineProperty(proto, 'readyState', { configurable: true, get: () => 4 });
  Object.defineProperty(proto, 'currentSrc', { configurable: true, get() { return this.getAttribute('src') || ''; } });
  Object.defineProperty(proto, 'playbackRate', {
    configurable: true,
    get() { return rates.has(this) ? rates.get(this) : 1; },
    set(v) {
      const old = rates.has(this) ? rates.get(this) : 1;
      rates.set(this, v);
      if (old !== v) this.dispatchEvent(new window.Event('ratechange'));
    },
  });
  window.HTMLElement.prototype.getBoundingClientRect = () => ({ top: 10, left: 10, width: 640, height: 360, right: 650, bottom: 370 });
  for (const p of ['offsetWidth', 'clientWidth']) Object.defineProperty(window.HTMLElement.prototype, p, { configurable: true, get: () => 640 });
  for (const p of ['offsetHeight', 'clientHeight']) Object.defineProperty(window.HTMLElement.prototype, p, { configurable: true, get: () => 360 });

  // nsIDOMWindowUtils author sheets, as Gecko keeps them: a per-document list
  // outside the DOM (loading one twice is an error). `sheets` holds their CSS.
  const sheetURIs = [];
  const windowUtils = {
    AUTHOR_SHEET: 2,
    loadSheetUsingURIString(uri, type) {
      if (type !== 2) throw new Error(`unexpected sheet type ${type}`);
      if (sheetURIs.includes(uri)) throw new Error('NS_ERROR_INVALID_ARG: sheet already loaded');
      sheetURIs.push(uri);
    },
    removeSheetUsingURIString(uri) {
      const at = sheetURIs.indexOf(uri);
      if (at !== -1) sheetURIs.splice(at, 1);
    },
  };
  window.QueryInterface = () => ({ getInterface: () => windowUtils });
  const sheets = () => sheetURIs.map((uri) => decodeURIComponent(uri.replace('data:text/css;charset=utf-8,', '')));

  // What the chrome side sends the page, as the page receives it.
  const doc = window.document;
  const ready = [];
  const changes = [];
  const messages = [];
  const record = (type, list) => doc.documentElement.addEventListener(type, (e) => list.push(JSON.parse(JSON.stringify(e.detail))));
  record('VSC_SETTINGS_READY', ready);
  record('VSC_STORAGE_CHANGED', changes);
  record('VSC_MESSAGE', messages);
  chrome.overlay.handleEvent({ type: 'DOMContentLoaded', originalTarget: doc });
  const injected = doc.querySelectorAll('script[src^="resource://videospeed/"]').length;
  if (injected && run) {
    const ctx = dom.getInternalVMContext();
    for (const rel of overlayScripts()) {
      new vm.Script(fs.readFileSync(path.join(repoRoot, 'src', rel), 'utf8'), { filename: rel }).runInContext(ctx);
    }
  }
  return { window, doc, video: doc.querySelector('video'), injected, pageErrors, pageWarnings, ready, changes, messages, sheets, frames: [] };
}

const asWindow = (page) => ({ document: page.doc, frames: page.frames.map(asWindow) });
function selectTab(chrome, page) {
  const browser = { contentWindow: asWindow(page) };
  chrome.gBrowser.browsers.push(browser);
  chrome.gBrowser.selectedBrowser = browser;
}

/** A page-dispatched VSC_WRITE_STORAGE (what a hostile page can send, too). */
const write = (page, detail) => page.doc.documentElement.dispatchEvent(new page.window.CustomEvent('VSC_WRITE_STORAGE', { detail }));
const rates = (...pages) => pages.map((p) => p.video.playbackRate);

// --- 1. Handshake, remembered speed, page writes, relays, frames, disable ----
{
  const chrome = makeChrome({ rememberSpeed: true, lastSpeed: '1.5' });
  chrome.overlay.init();
  const top = makePage(chrome, 'https://www.example.com/watch');
  const frame = makePage(chrome, 'https://embed.example.org/player');
  top.frames.push(frame);
  selectTab(chrome, top);
  await tick(500);

  expect('every page script is injected into an enabled page', top.injected, SCRIPTS);
  expect('handshake: the remembered speed applies at load', rates(top, frame), [1.5, 1.5]);
  const answer = top.ready[0] || {};
  expect('one VSC_SETTINGS_READY answer, carrying {settings} only (no hostname)', [top.ready.length, Object.keys(answer)], [1, ['settings']]);
  expect('settings: the start speed and the nine runtime preferences, nothing else from storage', Object.keys(answer.settings || {}), RUNTIME_KEYS);
  expect('the start speed is the remembered one', [(answer.settings || {}).initialSpeed, (answer.settings || {}).rememberSpeed], [1.5, true]);
  expect('toolbar icon shows enabled', chrome.button.attrs.status, undefined);

  top.doc.body.dispatchEvent(new top.window.KeyboardEvent('keydown', { code: 'KeyD', key: 'd', keyCode: 68, bubbles: true }));
  await tick(1200);
  expect('a user speed change is written back through VSC_WRITE_STORAGE', chrome.user.get('lastSpeed'), '1.6');

  write(top, { lastSpeed: 99, enabled: false, siteRules: [] });
  expect('page writes: only lastSpeed crosses, clamped to 16', [chrome.user.get('lastSpeed'), chrome.user.has('enabled'), chrome.user.has('siteRules')], ['16', false, false]);
  write(top, { lastSpeed: 1.234 });
  expect('a written speed is rounded to two decimals, as VSC stores speeds', chrome.user.get('lastSpeed'), '1.23');
  write(top, { lastSpeed: '2.5' });
  expect('a numeric string counts (upstream readNumber)', chrome.user.get('lastSpeed'), '2.5');
  for (const detail of [{ lastSpeed: 'fast' }, { lastSpeed: 0 }, { lastSpeed: -2 }, { lastSpeed: null }, {}, null]) write(top, detail);
  expect('non-numeric, non-positive and missing speeds are ignored', chrome.user.get('lastSpeed'), '2.5');

  chrome.VSCPrefs.set('customCSS', 'vsc-controller { top: 5px; }');
  await tick(20);
  expect('live pref change reaches the page settings and the custom sheet', [top.window.VSC.videoSpeedConfig.settings.customCSS, top.sheets()[1]], ['vsc-controller { top: 5px; }', 'vsc-controller { top: 5px; }']);
  expect('the page hears only the changed preference and its new value', [top.changes.splice(0), frame.changes.splice(0)], [[{ customCSS: { newValue: 'vsc-controller { top: 5px; }' } }], [{ customCSS: { newValue: 'vsc-controller { top: 5px; }' } }]]);

  chrome.VSCPrefs.setMultiple({ controllerOpacity: 0.5, exclusiveKeys: true, lastSpeed: 3, siteRules: [{ pattern: 'x.invalid', enabled: false, speed: null }] });
  await tick(20);
  const batch = [{ exclusiveKeys: { newValue: true }, controllerOpacity: { newValue: 0.5 } }];
  expect('one save is one VSC_STORAGE_CHANGED, runtime preferences only (no lastSpeed, no siteRules)', [top.changes.splice(0), frame.changes.splice(0)], [batch, batch]);
  chrome.VSCPrefs.set('logLevel', 99);
  await tick(20);
  expect('a change that keeps every canonical value is not relayed (logLevel 99 reads as the default)', top.changes.splice(0), []);

  chrome.VSCPrefs.set('rememberSpeed', false);
  let lastSpeed = chrome.user.get('lastSpeed');
  write(top, { lastSpeed: 2.2 });
  expect('with rememberSpeed off, the page cannot store a speed', chrome.user.get('lastSpeed'), lastSpeed);
  await tick(20);
  chrome.VSCPrefs.set('rememberSpeed', true);
  await tick(20);
  expect('rememberSpeed changes are relayed, one per save', top.changes.splice(0), [{ rememberSpeed: { newValue: false } }, { rememberSpeed: { newValue: true } }]);

  // A document whose page scripts have not asked for settings yet.
  const early = makePage(chrome, 'https://www.example.com/early', { run: false });
  lastSpeed = chrome.user.get('lastSpeed');
  write(early, { lastSpeed: 4 });
  expect('before its handshake a document cannot store a speed', chrome.user.get('lastSpeed'), lastSpeed);
  early.doc.documentElement.dispatchEvent(new early.window.CustomEvent('VSC_REQUEST_SETTINGS'));
  early.doc.documentElement.dispatchEvent(new early.window.CustomEvent('VSC_REQUEST_SETTINGS'));
  write(early, { lastSpeed: 4 });
  expect('after it, it can; the settings request is answered once', [early.ready.length, chrome.user.get('lastSpeed')], [1, '4']);

  top.messages.splice(0);
  chrome.overlay.sendToSelectedTab({ type: 'VSC_SET_SPEED', payload: { speed: 2, delta: 5 }, extra: 'x' });
  expect('popup command reaches the top page and its frame', rates(top, frame), [2, 2]);
  expect('…rebuilt from its known fields (upstream readCommand)', [top.messages.splice(0), frame.messages.splice(0)], [[{ type: 'VSC_SET_SPEED', payload: { speed: 2 } }], [{ type: 'VSC_SET_SPEED', payload: { speed: 2 } }]]);
  for (const message of [{ type: 'VSC_TEARDOWN' }, { type: 'VSC_SET_SPEED', payload: { speed: '3' } }, { type: 'VSC_ADJUST_SPEED' }, { type: 'toString' }, { payload: { speed: 3 } }, null]) {
    chrome.overlay.sendToSelectedTab(message);
  }
  expect('malformed commands, and VSC_TEARDOWN from the popup, go nowhere', [top.messages.length, frame.messages.length, !!top.video.vsc, rates(top, frame)], [0, 0, true, [2, 2]]);

  chrome.VSCPrefs.set('enabled', false);
  await tick(50);
  expect('disable tears down every frame and greys the icon', [!!top.video.vsc, !!frame.video.vsc, chrome.button.attrs.status], [false, false, 'disabled']);
  expect('…through VSC_TEARDOWN, and relays no preference change', [top.messages.splice(0), top.changes.splice(0)], [[{ type: 'VSC_TEARDOWN' }], []]);
  lastSpeed = chrome.user.get('lastSpeed');
  write(top, { lastSpeed: 5 });
  expect('a torn-down document cannot store a speed', chrome.user.get('lastSpeed'), lastSpeed);
  chrome.VSCPrefs.set('enabled', true);
  chrome.overlay.sendToSelectedTab({ type: 'VSC_SET_SPEED', payload: { speed: 3 } });
  expect('re-enable is reload-only for already-open pages (#1527)', [!!top.video.vsc, top.video.playbackRate], [false, 2]);
  const reloaded = makePage(chrome, 'https://www.example.com/watch');
  await tick(500);
  expect('a newly loaded page is injected again after re-enable', [reloaded.injected, !!reloaded.video.vsc], [SCRIPTS, true]);
  expect('…and starts at the latest remembered speed', [(reloaded.ready[0] || { settings: {} }).settings.initialSpeed, reloaded.video.playbackRate], [Number(lastSpeed), Number(lastSpeed)]);
  expect('no page errors', [...top.pageErrors, ...frame.pageErrors, ...reloaded.pageErrors], []);
  expect('no chrome errors', chrome.errors, []);
}

// --- 2. Site rules, exclusions and legacy blacklist ----------------------------
{
  const rules = [
    { pattern: 'lectures.example.org', enabled: true, speed: 2 },
    { pattern: 'blocked.example.net', enabled: false, speed: null },
    { pattern: 'example.com', enabled: true, speed: null },
    { pattern: 'www.example.com', enabled: false, speed: null },
  ];
  const chrome = makeChrome({ siteRules: JSON.stringify(rules) });
  chrome.overlay.init();
  const lecture = makePage(chrome, 'https://lectures.example.org/course/1');
  const blocked = makePage(chrome, 'https://blocked.example.net/');
  const firstMatch = makePage(chrome, 'https://www.example.com/');
  const meet = makePage(chrome, 'https://meet.google.com/abc-defg-hij');
  const about = makePage(chrome, 'about:blank');
  await tick(500);
  const startSpeed = (page) => (page.ready[0] || { settings: {} }).settings.initialSpeed;
  expect('a site rule speed is the start speed', [startSpeed(lecture), lecture.video.playbackRate], [2, 2]);
  expect('a disabled site gets no page scripts at all', [blocked.injected, typeof blocked.window.VSC], [0, 'undefined']);
  expect('the FIRST matching rule decides (upstream matchSiteRule); no speed opinion without one', [firstMatch.injected, startSpeed(firstMatch)], [SCRIPTS, null]);
  expect('meet.google.com is never injected (upstream exclude_matches)', meet.injected, 0);
  expect('about: documents are never injected', about.injected, 0);

  // A pattern that is not a string matches nothing, even one that would match
  // as text (['other.example.org'] stringifies to a matching domain).
  chrome.VSCPrefs.set('siteRules', [null, { enabled: false }, { pattern: ['other.example.org'], enabled: false }, 'lectures.example.org', { pattern: 'lectures.example.org', enabled: false, speed: null }]);
  const sturdy = makePage(chrome, 'https://lectures.example.org/course/3', { run: false });
  const other = makePage(chrome, 'https://other.example.org/', { run: false });
  expect('malformed rule entries match nothing and break no other rule', [sturdy.injected, other.injected, chrome.errors], [0, SCRIPTS, []]);

  chrome.VSCPrefs.set('blacklist', 'lectures.example.org');
  chrome.VSCPrefs.set('siteRules', []);
  const none = [makePage(chrome, 'https://lectures.example.org/course/2', { run: false }), makePage(chrome, 'https://imgur.com/x', { run: false })];
  expect('a saved empty rule list means no rules: neither the blacklist nor the defaults apply', none.map((p) => p.injected), [SCRIPTS, SCRIPTS]);
  chrome.VSCPrefs.reset('siteRules');
  const legacy = [makePage(chrome, 'https://lectures.example.org/course/4', { run: false }), makePage(chrome, 'https://imgur.com/y', { run: false })];
  expect('with no siteRules saved, the legacy blacklist applies in place of the defaults', legacy.map((p) => p.injected), [0, SCRIPTS]);
}

// --- 3. Migrations and stored site rules ---------------------------------------------
{
  const v1 = [
    { action: 'slower', key: 83, value: 0.1, force: false, predefined: true },
    { action: 'pause', key: 80, value: 0, force: false, predefined: false },
    { action: 'muted', key: 255, value: 0, force: false, predefined: false },
  ];
  const chrome = makeChrome({
    blacklist: 'foo.com\n  /bar\\.net/i  \n',
    keyBindings: JSON.stringify(v1),
    speeds: '{}',
    displayKeyCode: 86,
  });
  chrome.VSCPrefs.migrate();
  const s = chrome.VSCPrefs.getAll();
  expect('a legacy blacklist stays as it is, not converted to site rules', [s.siteRules, chrome.user.get('blacklist')], [null, 'foo.com\n  /bar\\.net/i  \n']);
  expect('deprecated keys are removed', [chrome.user.has('speeds'), chrome.user.has('displayKeyCode')], [false, false]);
  expect('v1 key bindings gain event.code (predefined, custom, unmappable)', s.keyBindings.slice(0, 3).map((b) => [b.action, b.code, b.keyCode, b.displayKey]), [
    ['slower', 'KeyS', 83, 's'],
    ['pause', 'KeyP', 80, 'p'],
    ['muted', null, 255, ''],
  ]);
  expect('missing predefined actions are added', s.keyBindings.map((b) => b.action).sort(), ['advance', 'display', 'fast', 'faster', 'jump', 'mark', 'muted', 'pause', 'reset', 'rewind', 'slower'].sort());
  expect('schemaVersion becomes 2', s.schemaVersion, 2);
  chrome.overlay.init();
  const read = ['https://foo.com/', 'https://www.bar.net/x', 'https://imgur.com/'].map((url) => makePage(chrome, url, { run: false }).injected);
  expect('…its lines disable their sites, in place of the default rules (upstream selectSiteRules)', read, [0, 0, SCRIPTS]);

  const fresh = makeChrome();
  fresh.VSCPrefs.migrate();
  expect('fresh install: no site rules stored, nothing stored at all', [fresh.VSCPrefs.getAll().siteRules, fresh.VSCPrefs.getStored()], [null, {}]);
  expect('fresh install writes nothing', [...fresh.user.keys()], []);

  // libpref drops a user value equal to the default: a saved list must never
  // equal the siteRules default, or saving the default rules would unsave
  // them and bring a legacy blacklist back.
  const saved = makeChrome({ blacklist: 'foo.com' });
  saved.overlay.init();
  saved.VSCPrefs.set('siteRules', DEFAULT_RULES);
  const kept = ['https://foo.com/', 'https://imgur.com/'].map((url) => makePage(saved, url, { run: false }).injected);
  expect('saving exactly the default rules keeps them saved; the blacklist is not read again', [saved.user.has('siteRules'), kept], [true, [SCRIPTS, 0]]);
}

// --- 4. Fresh install, as upstream's bridge sees it -------------------------------
{
  const chrome = makeChrome();
  chrome.overlay.init();
  const page = makePage(chrome, 'https://www.example.com/watch');
  const blocked = makePage(chrome, 'https://imgur.com/gallery/x');
  await tick(500);
  const answer = page.ready[0] || {};
  const s = answer.settings || {};
  expect('the answer: no start speed, every runtime preference at its default', [Object.keys(answer), ...RUNTIME_KEYS.filter((k) => k !== 'keyBindings').map((k) => s[k])], [['settings'], null, false, false, true, false, 0.3, 14, '', 3]);
  expect('the page runs on the built-in default shortcuts', page.window.VSC.videoSpeedConfig.settings.keyBindings.map((b) => b.code), page.window.VSC.Constants.DEFAULT_SETTINGS.keyBindings.map((b) => b.code));
  expect('nothing is written back and nothing is logged', [chrome.user.has('keyBindings'), page.pageWarnings, page.pageErrors], [false, [], []]);
  expect('the default site rules apply with nothing saved', blocked.injected, 0);
}

// --- 5. Documents that replace their <html> (document.write apps, page rebuilders) -------
// jsdom keeps the window across these (Chrome's behavior); what chrome code sees
// in Gecko — a new root, and a second DOMContentLoaded after document.open() /
// write() — is simulated directly.
{
  const chrome = makeChrome();
  chrome.overlay.init();
  const tick500 = () => tick(500);
  const scripts = (doc) => doc.querySelectorAll('script[src^="resource://videospeed/"]').length;
  const newRoot = (doc) => {
    const html = doc.createElement('html');
    html.appendChild(doc.createElement('head'));
    html.appendChild(doc.createElement('body'));
    doc.replaceChild(html, doc.documentElement);
    return html;
  };
  const answers = (root) => {
    const got = [];
    root.addEventListener('VSC_SETTINGS_READY', (e) => got.push(JSON.parse(JSON.stringify(e.detail))));
    return got;
  };

  // In-place swap, scripts alive: nothing is injected again, and both sides
  // keep talking on the original root.
  const live = makePage(chrome, 'https://www.example.com/watch');
  selectTab(chrome, live);
  await tick500();
  const injectedOnce = scripts(live.doc);
  chrome.overlay.handleEvent({ type: 'DOMContentLoaded', originalTarget: live.doc });
  expect('a repeated DOMContentLoaded on the same root adds nothing', [injectedOnce, scripts(live.doc)], [SCRIPTS, SCRIPTS]);
  newRoot(live.doc);
  const video = live.doc.createElement('video');
  video.src = 'b.mp4';
  live.doc.body.appendChild(video);
  await tick(1300);
  expect('a video in the swapped-in <html> gets a controller', !!video.vsc, true);
  expect('the controller sheet belongs to the document, not to the swapped <html>', live.sheets().length, 1);
  chrome.overlay.sendToSelectedTab({ type: 'VSC_SET_SPEED', payload: { speed: 2 } });
  await tick();
  expect('popup commands still reach the page', video.playbackRate, 2);
  expect('no second injection without a new DOMContentLoaded', scripts(live.doc), 0);

  // document.open()/write(): new root + DOMContentLoaded again → fresh injection
  // and a fresh bridge on the new root.
  const reopened = makePage(chrome, 'https://www.example.org/app');
  await tick500();
  const root2 = newRoot(reopened.doc);
  const got = answers(root2);
  chrome.overlay.handleEvent({ type: 'DOMContentLoaded', originalTarget: reopened.doc });
  root2.dispatchEvent(new reopened.window.CustomEvent('VSC_REQUEST_SETTINGS'));
  expect('a re-opened document is injected again and answered on its new root', [scripts(reopened.doc), got.length, !!(got[0] && got[0].settings)], [SCRIPTS, 1, true]);
  expect('…with its controller sheet replaced, not loaded twice', [reopened.sheets().length, chrome.errors], [1, []]);

  // Disabled while open: stays reload-only, as upstream's bridge keeps it.
  const off = makePage(chrome, 'https://www.example.net/');
  selectTab(chrome, off);
  await tick500();
  chrome.VSCPrefs.set('enabled', false);
  chrome.VSCPrefs.set('enabled', true);
  newRoot(off.doc);
  chrome.overlay.handleEvent({ type: 'DOMContentLoaded', originalTarget: off.doc });
  expect('a document disabled while open is not injected again', scripts(off.doc), 0);
  expect('no page errors around replaced documents', [...live.pageErrors, ...reopened.pageErrors, ...off.pageErrors], []);
}

// --- 6. Controller sheets ----------------------------------------------------------
// Upstream's CSS is out of the page's reach (manifest CSS, adopted sheets); the
// overlay attaches the fork's as nsIDOMWindowUtils author sheets.
{
  const chrome = makeChrome();
  chrome.overlay.init();
  const yt = makePage(chrome, 'https://www.youtube.com/watch?v=x');
  const other = makePage(chrome, 'https://www.example.com/watch');
  selectTab(chrome, yt);
  chrome.gBrowser.browsers.push({ contentWindow: { document: other.doc, frames: [] } });
  await tick(500);
  const hasYouTubeRules = (css) => css.includes('.ytp-hide-info-bar > vsc-controller');
  expect('an active page gets one controller sheet, and no <style> in its DOM', [yt.sheets().length, yt.doc.querySelectorAll('style').length], [1, 0]);
  expect('the sheet holds the inner controller CSS and the host rules', ['.vsc-controller .vsc-controller-inner .vsc-ctrl {', 'vsc-controller {'].map((s) => yt.sheets()[0].includes(s)), [true, true]);
  expect('site rules are preprocessed for the host (YouTube only on YouTube, no markers left)', [hasYouTubeRules(yt.sheets()[0]), hasYouTubeRules(other.sheets()[0]), yt.sheets()[0].includes('--vsc-domain')], [true, false, false]);
  expect('the controller is styled by it', yt.window.VSC.controllerSheetCSS('www.youtube.com'), yt.sheets()[0]);

  chrome.VSCPrefs.set('customCSS', '@import url(https://example.invalid/x.css);\nvsc-controller { top: 3px; }');
  await tick(20);
  expect('custom CSS becomes a second sheet, after the controller sheet, without @import', [yt.sheets().length, yt.sheets()[1], other.sheets()[1]], [2, '\nvsc-controller { top: 3px; }', '\nvsc-controller { top: 3px; }']);
  chrome.VSCPrefs.set('customCSS', 'vsc-controller { left: 1px; }');
  await tick(20);
  expect('a custom CSS change replaces that sheet', yt.sheets(), [yt.sheets()[0], 'vsc-controller { left: 1px; }']);
  chrome.VSCPrefs.set('customCSS', '');
  await tick(20);
  expect('clearing custom CSS removes it', yt.sheets().length, 1);

  const later = makePage(chrome, 'https://www.example.org/');
  chrome.gBrowser.browsers.push({ contentWindow: { document: later.doc, frames: [] } });
  chrome.VSCPrefs.set('customCSS', 'vsc-controller { top: 9px; }');
  await tick(500);
  expect('a page loaded with custom CSS set gets both sheets', later.sheets().length, 2);

  chrome.VSCPrefs.set('enabled', false);
  expect('disabling removes every sheet', [yt.sheets().length, other.sheets().length, later.sheets().length], [0, 0, 0]);
  chrome.VSCPrefs.set('enabled', true);
  expect('re-enabling attaches nothing (reload-only)', yt.sheets().length, 0);
  expect('no chrome or page errors with sheets', [chrome.errors, yt.pageErrors, other.pageErrors, later.pageErrors], [[], [], [], []]);
}

console.log(failures ? `\n${failures} expectation(s) FAILED` : '\nall expectations passed');
process.exitCode = failures ? 1 : 0;

// Chrome-side bridge test: the real chrome/content/overlay.js and
// chrome/modules/VSCPrefs.jsm, loaded against the simulated XPCOM layer in
// xpcom.mjs (plus a stub gBrowser), driving jsdom content documents that run
// the fork's real page scripts. Covers injection decisions, upstream's settings
// contract (docs/settings-trust-boundary.md: the handshake, page writes,
// preference relays, popup commands), frames, disable/teardown, site rules,
// sites that embed players, blob:/data: frames, wheel shortcuts and migrations.
//   node tools/upstream-tests/bridge.mjs
// Exits non-zero on any failed expectation.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { repoRoot, overlayScripts, requireFromRunDir, simulateMedia, until } from './lib.mjs';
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

// Document principals (nsIPrincipal), as far as overlay.js reads them.
function webPrincipal(url) {
  const { protocol, origin } = new URL(url);
  const principal = {
    URI: { scheme: protocol.slice(0, -1) },
    get originNoSuffix() {
      // nsPrincipal::GetOriginForURI: a path stands in for a missing host, and
      // one with "^" in it has no origin string at all.
      if (url.includes('^')) throw new Error('NS_ERROR_FAILURE');
      return /^https?:$/.test(protocol) ? origin : url;
    },
    subsumesConsideringDomain: (other) =>
      other === principal || (other.web !== undefined && other.web === principal.web),
  };
  if (/^https?:$/.test(protocol)) principal.web = origin;
  return principal;
}
const SANDBOXED = { URI: { scheme: 'moz-nullprincipal' }, originNoSuffix: 'moz-nullprincipal:{1}', subsumesConsideringDomain: (other) => other === SANDBOXED };
const SYSTEM = { URI: null, originNoSuffix: '[System Principal]', subsumesConsideringDomain: () => true };

// A content document: jsdom page with a sized, playable <video>, embedded in
// the page `parent` if there is one. The real overlay decides whether to
// inject, and its loadSubScript calls run the page scripts in the window,
// unless `run` is false (a document whose scripts have not run yet).
// `page.injected` counts those calls. With `load` false nothing happens until
// page.load().
function makePage(chrome, url, { run = true, parent = null, principal = webPrincipal(url), load = true } = {}) {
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
  simulateMedia(window);
  // Its place among the windows, and its principal.
  Object.defineProperty(window, 'frames', { value: [] });
  if (parent) {
    Object.defineProperty(window, 'parent', { value: parent.window });
    parent.window.frames.push(window);
  }
  Object.defineProperty(window.document, 'nodePrincipal', { value: principal });

  // nsIDOMWindowUtils sheets, as Gecko keeps them: per-document lists outside
  // the DOM (loading one twice is an error). `sheets` holds the CSS of the
  // author sheets, `userSheets` that of the user sheets.
  const sheetURIs = { 1: [], 2: [] };
  const windowUtils = {
    USER_SHEET: 1,
    AUTHOR_SHEET: 2,
    loadSheetUsingURIString(uri, type) {
      if (sheetURIs[type].includes(uri)) throw new Error('NS_ERROR_INVALID_ARG: sheet already loaded');
      sheetURIs[type].push(uri);
    },
    removeSheetUsingURIString(uri, type) {
      const at = sheetURIs[type].indexOf(uri);
      if (at !== -1) sheetURIs[type].splice(at, 1);
    },
  };
  window.QueryInterface = () => ({ getInterface: () => windowUtils });
  const cssOf = (uris) => uris.map((uri) => decodeURIComponent(uri.replace('data:text/css;charset=utf-8,', '')));
  const sheets = () => cssOf(sheetURIs[2]);
  const userSheets = () => cssOf(sheetURIs[1]);

  // What the chrome side sends the page, as the page receives it.
  const doc = window.document;
  const ready = [];
  const changes = [];
  const messages = [];
  const record = (type, list) => doc.documentElement.addEventListener(type, (e) => list.push(JSON.parse(JSON.stringify(e.detail))));
  record('VSC_SETTINGS_READY', ready);
  record('VSC_STORAGE_CHANGED', changes);
  record('VSC_MESSAGE', messages);
  const page = { window, doc, video: doc.querySelector('video'), injected: 0, pageErrors, pageWarnings, ready, changes, messages, sheets, userSheets };
  Object.defineProperty(window, 'wrappedJSObject', {
    value: {
      runScript(rel, text) {
        page.injected += 1;
        if (run) {
          new vm.Script(text, { filename: rel }).runInContext(dom.getInternalVMContext());
        }
      },
    },
  });
  page.load = () => {
    chrome.overlay.handleEvent({ type: 'DOMContentLoaded', originalTarget: doc });
    return page;
  };
  return load ? page.load() : page;
}

function openTab(chrome, page) {
  const browser = { contentWindow: page.window };
  chrome.gBrowser.browsers.push(browser);
  return browser;
}
function selectTab(chrome, page) {
  chrome.gBrowser.selectedBrowser = openTab(chrome, page);
}

/** The page asks for its settings, as its scripts do once loaded. */
const ask = (page) => page.doc.documentElement.dispatchEvent(new page.window.CustomEvent('VSC_REQUEST_SETTINGS'));

/** A page-dispatched VSC_WRITE_STORAGE (what a hostile page can send, too). */
const write = (page, detail) => page.doc.documentElement.dispatchEvent(new page.window.CustomEvent('VSC_WRITE_STORAGE', { detail }));
const rates = (...pages) => pages.map((p) => p.video.playbackRate);

// --- 1. Handshake, remembered speed, page writes, relays, frames, disable ----
{
  const chrome = makeChrome({ rememberSpeed: true, lastSpeed: '1.5' });
  chrome.overlay.init();
  const top = makePage(chrome, 'https://www.example.com/watch');
  const frame = makePage(chrome, 'https://embed.example.org/player', { parent: top });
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
  const { set } = chrome.VSCPrefs;
  let sets = 0;
  chrome.VSCPrefs.set = (...args) => { sets++; return set.apply(chrome.VSCPrefs, args); };
  for (let i = 0; i < 5; i++) write(top, { lastSpeed: 2.5 });
  expect('the speed stored already is not written again', sets, 0);
  chrome.VSCPrefs.set = set;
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
  ask(early);
  ask(early);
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
  const injectedOnce = live.injected;
  chrome.overlay.handleEvent({ type: 'DOMContentLoaded', originalTarget: live.doc });
  expect('a repeated DOMContentLoaded on the same root adds nothing', [injectedOnce, live.injected], [SCRIPTS, SCRIPTS]);
  expect('…and the page itself holds no trace of the scripts', live.doc.querySelectorAll('script').length, 0);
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
  expect('no second injection without a new DOMContentLoaded', live.injected, SCRIPTS);

  // document.open()/write(): new root + DOMContentLoaded again → fresh injection
  // and a fresh bridge on the new root.
  const reopened = makePage(chrome, 'https://www.example.org/app');
  await tick500();
  const root2 = newRoot(reopened.doc);
  const got = answers(root2);
  chrome.overlay.handleEvent({ type: 'DOMContentLoaded', originalTarget: reopened.doc });
  root2.dispatchEvent(new reopened.window.CustomEvent('VSC_REQUEST_SETTINGS'));
  expect('a re-opened document is injected again and answered on its new root', [reopened.injected, got.length, !!(got[0] && got[0].settings)], [2 * SCRIPTS, 1, true]);
  const rewritten = reopened.doc.createElement('video');
  rewritten.src = 'c.mp4';
  reopened.doc.body.appendChild(rewritten);
  selectTab(chrome, reopened);
  await tick(1300);
  expect('…where VSC starts over: the new video has a controller', !!rewritten.vsc, true);
  chrome.overlay.sendToSelectedTab({ type: 'VSC_SET_SPEED', payload: { speed: 2 } });
  await tick();
  expect('…that listens to the popup', rewritten.playbackRate, 2);
  expect('…with its controller sheet replaced, not loaded twice', [reopened.sheets().length, chrome.errors], [1, []]);

  // Disabled while open: stays reload-only, as upstream's bridge keeps it.
  const off = makePage(chrome, 'https://www.example.net/');
  selectTab(chrome, off);
  await tick500();
  chrome.VSCPrefs.set('enabled', false);
  chrome.VSCPrefs.set('enabled', true);
  newRoot(off.doc);
  chrome.overlay.handleEvent({ type: 'DOMContentLoaded', originalTarget: off.doc });
  expect('a document disabled while open is not injected again', off.injected, SCRIPTS);

  // A page that is still arriving, or never finishes: media with a picture to
  // show is reason enough.
  const slow = makePage(chrome, 'https://slow.example/', { load: false });
  const shows = () => chrome.overlay.handleEvent({ type: 'loadeddata', originalTarget: slow.video });
  Object.defineProperty(slow.doc, 'readyState', { value: 'complete', configurable: true });
  shows();
  expect('media in a finished page injects nothing', slow.injected, 0);
  Object.defineProperty(slow.doc, 'readyState', { value: 'loading', configurable: true });
  shows();
  expect('a page still loading is injected once its video has a picture', slow.injected, SCRIPTS);
  slow.load();
  expect('…and not again when it has loaded', slow.injected, SCRIPTS);
  await tick(3200);
  expect('…and gets its controller even if it never finishes loading', !!slow.video.vsc, true);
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
  openTab(chrome, other);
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
  openTab(chrome, later);
  chrome.VSCPrefs.set('customCSS', 'vsc-controller { top: 9px; }');
  await tick(500);
  expect('a page loaded with custom CSS set gets both sheets', later.sheets().length, 2);

  const goFullscreen = (page, element) => {
    Object.defineProperty(page.doc, 'fullscreenElement', { value: element, configurable: true });
    chrome.overlay.handleEvent({ type: 'fullscreenchange', originalTarget: page.doc });
  };
  goFullscreen(later, later.video.parentNode);
  expect('fullscreen in the page itself needs no other sheet', later.userSheets().length, 0);
  const host = later.doc.body.appendChild(later.doc.createElement('div'));
  host.attachShadow({ mode: 'open' });
  goFullscreen(later, host);
  goFullscreen(later, null);
  goFullscreen(later, host);
  expect('fullscreen inside a shadow root loads the user sheet, once', [later.userSheets().length, later.sheets().length], [1, 2]);
  const selectors = later.userSheets()[0].match(/[^{}]+(?=\{)/g).join(',').split(',').map((s) => s.trim());
  expect('…whose rules select controllers in shadow roots only', selectors.filter((s) => !/^\.?vsc-controller\.vsc-shadowed(?![\w-])/.test(s)), []);
  expect('…and leave the sizes to the inline styles', later.userSheets()[0].match(/(font-size|line-height):[^;]*important/g), null);

  chrome.VSCPrefs.set('enabled', false);
  expect('disabling removes every sheet', [yt.sheets().length, other.sheets().length, later.sheets().length, later.userSheets().length], [0, 0, 0, 0]);
  chrome.VSCPrefs.set('enabled', true);
  expect('re-enabling attaches nothing (reload-only)', yt.sheets().length, 0);
  expect('no chrome or page errors with sheets', [chrome.errors, yt.pageErrors, other.pageErrors, later.pageErrors], [[], [], [], []]);
}

// --- 7. Players embedded in other sites --------------------------------------------
// Upstream reads location.ancestorOrigins, which Goanna lacks; overlay.js
// builds the list. What it must hold is Chrome's: origins only, nearest first,
// "null" for a sandboxed or file: document (blink Location::ancestorOrigins,
// SecurityOrigin::ToString).
{
  const off = (...patterns) => patterns.map((pattern) => ({ pattern, enabled: false, speed: null }));
  const withRules = (siteRules) => {
    const chrome = makeChrome(siteRules ? { siteRules: JSON.stringify(siteRules) } : {});
    chrome.overlay.init();
    return chrome;
  };
  const chrome = withRules([
    ...off('host.example', 'path.example/watch', '/^https:\\/\\/re\\./'),
    { pattern: 'fast.example', enabled: true, speed: 3 },
    { pattern: 'twice.example', enabled: true, speed: null },
    ...off('twice.example'),
  ]);
  const open = (url, options) => makePage(chrome, url, { run: false, ...options });
  const player = (parent) => open('https://player.example/embed/1', { parent });
  const ancestors = (page) => chrome.overlay._bridges.get(page.doc).ancestorOrigins;
  const other = open('https://other.example/a');

  expect('a player in its own tab, or in a site without a rule, runs', [open('https://player.example/embed/1'), player(other)].map((p) => [p.injected, ancestors(p)]), [[SCRIPTS, []], [SCRIPTS, ['https://other.example']]]);
  expect('a player in a disabled site gets no page scripts (#1634)', ['https://host.example/a', 'https://www.host.example:8443/a', 'https://re.example/a'].map((url) => player(open(url)).injected), [0, 0, 0]);
  expect('…at any depth', player(open('https://mid.example/', { parent: open('https://host.example/a') })).injected, 0);
  expect('embedding sites are listed nearest first', ancestors(player(open('https://mid.example/', { parent: other }))), ['https://mid.example', 'https://other.example']);
  expect('a frame without an address counts as the site that made it', player(open('about:srcdoc', { parent: other, principal: webPrincipal('https://host.example/') })).injected, 0);
  expect('a rule with a path does not reach players: only origins are known', player(open('https://path.example/watch')).injected, SCRIPTS);
  expect('the FIRST rule matching the embedding site decides', player(open('https://twice.example/')).injected, SCRIPTS);
  expect('sandboxed, file: and built-in pages around a player have no site', [
    open('https://host.example/a', { principal: SANDBOXED }),
    open('file:///C:/videos/a.html'),
    open('file:///C:/videos/b.html', { principal: webPrincipal('file:///C:/videos/^b.html') }),
    open('https://shell.example/', { principal: SYSTEM }),
  ].map((parent) => ancestors(player(parent))), [['null'], ['null'], ['null'], ['null']]);
  const fast = player(open('https://fast.example/'));
  ask(fast);
  expect('the embedding site\'s speed is not the player\'s', fast.ready.map((r) => r.settings && r.settings.initialSpeed), [null]);

  const late = player(open('https://later.example/'));
  chrome.VSCPrefs.set('siteRules', off('later.example'));
  ask(late);
  expect('a rule saved before the player asks for its settings still counts', [late.injected, late.ready], [SCRIPTS, [{ abort: true }]]);

  const fresh = withRules(null);
  expect('the default rules count for embedding sites', makePage(fresh, 'https://player.example/', { run: false, parent: makePage(fresh, 'https://imgur.com/x') }).injected, 0);
  fresh.VSCPrefs.set('blacklist', 'old.example');
  expect('…and so does a legacy blacklist', makePage(fresh, 'https://player.example/', { run: false, parent: makePage(fresh, 'https://old.example/') }).injected, 0);
  expect('no chrome errors with embedded players', [chrome.errors, fresh.errors], [[], []]);
}

// --- 8. blob: and data: frames ---------------------------------------------------------
// VSC is injected into neither; the page around them runs the controllers in
// there, and overlay.js attaches that page's sheets.
{
  const chrome = makeChrome({ customCSS: 'vsc-controller { top: 5px; }', siteRules: JSON.stringify([{ pattern: 'host.example', enabled: false, speed: null }]) });
  chrome.overlay.init();
  const site = webPrincipal('https://www.example.com/');
  const frame = (parent, url, options) => makePage(chrome, url, { parent, principal: site, ...options });
  const counts = (pages) => pages.map((p) => p.sheets().length);

  const owner = makePage(chrome, 'https://www.example.com/', { run: false, load: false });
  selectTab(chrome, owner);
  const early = frame(owner, 'blob:https://www.example.com/early');
  const deep = frame(early, 'blob:https://www.example.com/deep');
  owner.load();
  const before = counts([early, deep]);
  ask(owner);
  expect('a blob: frame that loads first, and one inside it, get the sheets with their page', [before, owner.sheets().length, early.sheets(), deep.sheets()], [[0, 0], 2, owner.sheets(), owner.sheets()]);
  const late = frame(owner, 'blob:https://www.example.com/late');
  const data = frame(owner, 'data:text/html,<video>');
  const adopted = [early, deep, late, data];
  expect('blob: and data: frames that load later get them at once', [late.sheets(), data.sheets()], [owner.sheets(), owner.sheets()]);
  expect('no page script goes into any of them', adopted.map((p) => p.injected), [0, 0, 0, 0]);
  late.load();
  expect('a repeated DOMContentLoaded adds nothing', late.sheets(), owner.sheets());
  expect('about:, sandboxed, foreign and same-site https: frames are left alone', counts([
    frame(owner, 'about:blank'),
    frame(owner, 'blob:https://www.example.com/sandboxed', { principal: SANDBOXED }),
    frame(owner, 'blob:https://ads.example/x', { principal: webPrincipal('https://ads.example/') }),
    frame(owner, 'https://www.example.com/frame', { run: false }),
  ]), [0, 0, 0, 0]);
  const disabled = makePage(chrome, 'https://host.example/');
  expect('so are a blob: page in its own tab and one in a disabled site', counts([
    makePage(chrome, 'blob:https://www.example.com/tab', { principal: site }),
    frame(disabled, 'blob:https://host.example/x', { principal: webPrincipal('https://host.example/') }),
  ]), [0, 0]);

  const custom = 'vsc-controller { top: 9px; }';
  chrome.VSCPrefs.set('customCSS', custom);
  await until(() => owner.sheets()[1] === custom);
  expect('a custom CSS change reaches every frame', adopted.map((p) => p.sheets()[1]), [custom, custom, custom, custom]);
  expect('a frame that loads after the change gets the new CSS', frame(owner, 'blob:https://www.example.com/after').sheets(), owner.sheets());
  chrome.VSCPrefs.set('customCSS', '');
  await until(() => owner.sheets().length === 1);
  expect('clearing it removes it everywhere', adopted.map((p) => p.sheets()), adopted.map(() => owner.sheets()));
  late.doc.open();
  late.doc.write('<p>new</p>');
  late.doc.close();
  late.load();
  expect('a rewritten blob: document is styled again', late.sheets(), owner.sheets());

  chrome.VSCPrefs.set('enabled', false);
  expect('disabling removes the sheets everywhere', counts([owner, ...adopted]), [0, 0, 0, 0, 0]);
  chrome.VSCPrefs.set('enabled', true);
  expect('re-enabling is reload-only for new frames, too', frame(owner, 'blob:https://www.example.com/again').sheets(), []);
  expect('VSC events go only where VSC scripts run', [early, deep, data].map((p) => [p.ready, p.changes, p.messages]), [[[], [], []], [[], [], []], [[], [], []]]);
  expect('no chrome errors with blob: and data: frames', chrome.errors, []);
}
{
  // End to end, and both sides' idea of which frames the page serves.
  const chrome = makeChrome();
  chrome.overlay.init();
  const site = webPrincipal('https://www.example.com/');
  const owner = makePage(chrome, 'https://www.example.com/', { load: false });
  const inner = makePage(chrome, 'blob:https://www.example.com/x', { parent: owner, principal: site });
  const element = owner.doc.body.appendChild(owner.doc.createElement('iframe'));
  Object.defineProperty(element, 'contentDocument', { value: inner.doc });
  Object.defineProperty(element, 'contentWindow', { value: inner.window });
  let sheetsAtAttach = null;
  new inner.window.MutationObserver(() => {
    if (sheetsAtAttach === null && inner.doc.querySelector('vsc-controller')) sheetsAtAttach = inner.sheets().length;
  }).observe(inner.doc, { childList: true, subtree: true });
  owner.load();
  expect('a video in a blob: frame gets a controller, with its sheet already there', [await until(() => inner.video.vsc && sheetsAtAttach !== null), sheetsAtAttach], [true, 1]);
  const { mediaObserver } = owner.window.VSC_controller;
  const urls = ['blob:https://www.example.com/y', 'data:text/html,x', 'about:blank', 'https://www.example.com/f', 'http://www.example.com/f', 'file:///C:/f.html'];
  expect('the page scripts scan exactly the frames overlay.js styles', urls.map((url) => {
    const page = makePage(chrome, url, { parent: owner, principal: site, run: false });
    return [mediaObserver.unmanagedFrameDocument({ contentWindow: page.window, contentDocument: page.doc }) !== null, page.sheets().length > 0];
  }), [[true, true], [true, true], [false, false], [false, false], [false, false], [false, false]]);
  expect('no errors with a video in a blob: frame', [chrome.errors, owner.pageErrors, inner.pageErrors], [[], [], []]);
}

// --- 9. Wheel shortcuts, from storage to the page ----------------------------------------
{
  const up = { action: 'faster', code: 'WheelUp', key: null, keyCode: null, displayKey: 'Wheel Up', value: 0.1, predefined: false };
  const chrome = makeChrome({ schemaVersion: 2, keyBindings: JSON.stringify([up]) });
  chrome.overlay.init();
  const page = makePage(chrome, 'https://www.example.com/');
  selectTab(chrome, page);
  await until(() => page.video.vsc);
  expect('the start-up migration leaves a wheel shortcut as it is', chrome.VSCPrefs.getAll().keyBindings, [up]);
  const { ShadowDOMManager } = page.window.VSC;
  const controller = ShadowDOMManager.getController(ShadowDOMManager.getRoot(page.video.vsc.div));
  controller.dispatchEvent(new page.window.MouseEvent('mouseenter'));
  const entered = page.window.performance.now();
  await until(() => page.window.performance.now() - entered > 330);
  const turn = (deltaY) => {
    const e = new page.window.WheelEvent('wheel', { deltaY, deltaMode: 1, bubbles: true, cancelable: true });
    controller.dispatchEvent(e);
    return [page.video.playbackRate, e.defaultPrevented];
  };
  expect('a saved wheel shortcut works on the page', [turn(-3), turn(3)], [[1.1, true], [1.1, false]]);
  chrome.VSCPrefs.set('keyBindings', [{ ...up, code: 'WheelDown', displayKey: 'Wheel Down', value: 0.5 }]);
  await until(() => page.changes.length);
  expect('an edited one works on an open page', [turn(-3), turn(3)], [[1.1, false], [1.6, true]]);
  expect('no errors with wheel shortcuts', [chrome.errors, page.pageErrors], [[], []]);
}

console.log(failures ? `\n${failures} expectation(s) FAILED` : '\nall expectations passed');
// The pages' timers (a controller follows its video) would keep node running.
process.exit(failures ? 1 : 0);

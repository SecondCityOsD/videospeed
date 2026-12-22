// End-to-end smoke test through the fork's real boot path: classic scripts in
// overlay.js order, the settings handshake, inject.js init. A sized,
// playable <video> gets a controller; the test then drives shortcuts, site
// resets, R/G memory, V visibility, popup messages, wheel, drag, double-click
// reset and teardown, asserting each observable outcome. Then the fork's own
// adaptations of the page code: players in shadow roots, frames, wheel
// shortcuts, page navigation, and an engine without the newer web APIs.
//   node tools/upstream-tests/smoke.mjs
// Exits non-zero on any failed expectation or page error.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { repoRoot, overlayScripts, requireFromRunDir, simulateMedia, until } from './lib.mjs';

const { JSDOM } = requireFromRunDir('jsdom');

/** Stop drawing frames in a window and the frames in it. */
function stopFrames(window) {
  const last = window.requestAnimationFrame(() => {});
  for (let id = 1; id <= last; id++) window.cancelAnimationFrame(id);
  window.requestAnimationFrame = () => 0;
  for (let i = 0; i < window.length; i++) {
    try { stopFrames(window[i]); } catch (e) { /* another origin */ }
  }
}

/** Close a window; jsdom goes on drawing frames for a closed one. */
function closePage(window) {
  stopFrames(window);
  window.close();
}

/**
 * Open a page with `stored` as the saved settings and run the page scripts.
 * `before(window)` prepares the page first. `video` is its #v, once that has
 * a controller.
 */
async function boot(stored, { url = 'https://www.example.com/watch', body = '<div id="p"><video id="v" src="a.mp4"></video></div>', before = () => {} } = {}) {
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${body}</body></html>`, {
    url,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const errors = [];
  window.addEventListener('error', (e) => errors.push(`window error: ${e.message}`));
  window.console.log = () => {};
  window.console.error = (...a) => errors.push(`console.error: ${a.join(' ')}`);

  simulateMedia(window);
  before(window);

  const ctx = dom.getInternalVMContext();
  // Answer the settings handshake as overlay.js's bridge does — the runtime
  // settings resolved from `stored` (storage as saved) for this document —
  // attaching the controller sheet first (bridge.mjs tests the real bridge).
  // In Pale Moon that sheet is an author sheet outside the DOM; a marked
  // <style> stands in.
  window.document.documentElement.addEventListener('VSC_REQUEST_SETTINGS', () => {
    const sheet = window.document.createElement('style');
    sheet.setAttribute('data-author-sheet', 'controller');
    sheet.textContent = window.VSC.controllerSheetCSS(window.location.hostname);
    window.document.head.appendChild(sheet);
    const settings = window.VSC.resolveRuntimeSettings(stored, window.location.href);
    window.document.documentElement.dispatchEvent(
      new window.CustomEvent('VSC_SETTINGS_READY', {
        detail: window.JSON.parse(JSON.stringify({ settings })),
      })
    );
  });
  for (const rel of overlayScripts()) {
    try {
      new vm.Script(fs.readFileSync(path.join(repoRoot, 'src', rel), 'utf8'), {
        filename: rel,
      }).runInContext(ctx);
    } catch (e) {
      errors.push(`${rel}: ${e.name}: ${e.message}`);
    }
  }
  const video = window.document.getElementById('v');
  await until(() => window.VSC_controller && (!video || video.vsc));
  return { window, errors, video, ctx };
}

const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const press = (window, code, key, target = window.document.body) =>
  target.dispatchEvent(
    new window.KeyboardEvent('keydown', { code, key, keyCode: key.toUpperCase().charCodeAt(0), bubbles: true, composed: true })
  );
const controllerOf = (window, video) =>
  window.VSC.ShadowDOMManager.getController(window.VSC.ShadowDOMManager.getRoot(video.vsc.div));
/** Point at a controller until it accepts the wheel; returns a wheel turner. */
async function hover(window, video) {
  const controller = controllerOf(window, video);
  controller.dispatchEvent(new window.MouseEvent('mouseenter'));
  const entered = window.performance.now();
  await until(() => window.performance.now() - entered > 330);
  return (init) => {
    const e = new window.WheelEvent('wheel', { deltaMode: 1, bubbles: true, cancelable: true, ...init });
    controller.querySelector('.vsc-btn').dispatchEvent(e);
    return [video.playbackRate, e.defaultPrevented];
  };
}
let failures = 0;
function expect(label, actual, wanted) {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  (got ${JSON.stringify(actual)}, want ${JSON.stringify(wanted)})`}`);
}

// --- Main journey ----------------------------------------------------------
{
  const { window, errors, video } = await boot({ enabled: true, logLevel: 2, rememberSpeed: false, lastSpeed: 1 });
  const doc = window.document;
  const key = async (code, k) => {
    press(window, code, k);
    await tick(20);
  };
  const msg = async (type, payload) => {
    doc.documentElement.dispatchEvent(new window.CustomEvent('VSC_MESSAGE', { detail: { type, payload } }));
    await tick(20);
  };
  const rate = () => video.playbackRate;
  const vis = () => video.vsc.div.dataset.vscVisibility || 'auto';
  const epoch = () => window.VSC_controller.eventManager.arbitration.authorityEpoch;

  expect('controller attached as <vsc-controller>', video.vsc && video.vsc.div.tagName, 'VSC-CONTROLLER');
  expect('no opinion at load: native 1.0 untouched', [rate(), window.VSC.videoSpeedConfig.settings.lastSpeed], [1, null]);
  await key('KeyD', 'd');
  expect('D raises speed and badge', [rate(), video.vsc.speedIndicator.textContent], [1.1, '1.10']);
  await key('KeyD', 'd');
  await key('KeyS', 's');
  expect('D then S', rate(), 1.1);
  video.playbackRate = 1;
  await tick(20);
  expect('site reset without a gesture is fought back', rate(), 1.1);
  video.dispatchEvent(new window.Event('play'));
  await tick(20);
  expect('play keeps the authority', rate(), 1.1);

  await key('KeyR', 'r');
  expect('R remembers and resets', rate(), 1);
  await key('KeyR', 'r');
  expect('R again restores', rate(), 1.1);
  await key('KeyS', 's');
  await key('KeyR', 'r');
  expect('R at 1.0 with no memory cross-toggles to G', rate(), 1.8);

  await key('KeyV', 'v');
  expect('first V hides what is visible', vis(), 'hide');
  await key('KeyV', 'v');
  expect('second V shows', vis(), 'show');

  let start = epoch();
  await msg('VSC_SET_SPEED', { speed: 2 });
  expect('popup SET_SPEED: one authority epoch', [rate(), epoch() - start], [2, 1]);
  start = epoch();
  await msg('VSC_ADJUST_SPEED', { delta: 0.25 });
  expect('popup ADJUST_SPEED: one authority epoch', [rate(), epoch() - start], [2.25, 1]);
  await msg('VSC_RESET_SPEED');
  await msg('VSC_RESET_SPEED');
  expect('popup RESET twice restores', rate(), 2.25);

  const turn = await hover(window, video);
  expect('the wheel is no shortcut by default: it scrolls the page', [turn({ deltaY: -3 }), turn({ deltaY: 3 })], [[2.25, false], [2.25, false]]);

  // Drag from the badge; the move happens on the document.
  const ctrl = controllerOf(window, video);
  const badge = video.vsc.speedIndicator;
  const left0 = parseInt(ctrl.style.left, 10) || 0;
  const top0 = parseInt(ctrl.style.top, 10) || 0;
  badge.dispatchEvent(new window.MouseEvent('mousedown', { clientX: 100, clientY: 100, bubbles: true, cancelable: true }));
  const dragging = ctrl.classList.contains('dragging');
  doc.dispatchEvent(new window.MouseEvent('mousemove', { clientX: 130, clientY: 120, bubbles: true }));
  doc.dispatchEvent(new window.MouseEvent('mouseup', { clientX: 130, clientY: 120, bubbles: true }));
  expect('badge drag moves the controller and ends on mouseup', [dragging, parseInt(ctrl.style.left, 10) - left0, parseInt(ctrl.style.top, 10) - top0, ctrl.classList.contains('dragging')], [true, 30, 20, false]);
  ctrl.dispatchEvent(new window.MouseEvent('mousedown', { clientX: 5, clientY: 5, bubbles: true }));
  doc.dispatchEvent(new window.MouseEvent('mousemove', { clientX: 50, clientY: 50, bubbles: true }));
  expect('controller body (outside the badge) is not a drag handle', ctrl.classList.contains('dragging'), false);
  doc.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));

  badge.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  await tick(20);
  expect('double-click on the badge resets', rate(), 1);

  await msg('VSC_TOGGLE_DISPLAY');
  expect('popup TOGGLE_DISPLAY flips explicit intent', vis(), 'hide');

  await msg('VSC_TEARDOWN');
  expect('teardown removes every controller and stops accepting media', [!!video.vsc, doc.querySelectorAll('vsc-controller').length, window.VSC_controller.acceptingMedia], [false, 0, false]);
  const late = doc.createElement('video');
  late.src = 'b.mp4';
  doc.getElementById('p').appendChild(late);
  await tick(1300);
  expect('media added after teardown gets no controller (reload-only)', !!late.vsc, false);
  expect('no page errors in the main journey', errors, []);
  closePage(window);
}

// --- startHidden + remembered speed ------------------------------------------
{
  const { window, errors, video } = await boot({ enabled: true, logLevel: 2, rememberSpeed: true, lastSpeed: 1.5, startHidden: true });
  const shown = () => video.vsc.div.classList.contains('vsc-show');
  expect('remembered speed applies at load, without showing the controller', [video.playbackRate, shown()], [1.5, false]);
  expect('startHidden hides automatically', video.vsc.div.classList.contains('vsc-hidden'), true);
  video.playbackRate = 1;
  expect('a correction of the site does not show it either', [video.playbackRate, shown()], [1.5, false]);
  press(window, 'KeyD', 'd');
  expect('a speed the user sets shows it', [video.playbackRate, shown()], [1.6, true]);
  expect('…briefly', await until(() => !shown()), true);
  press(window, 'KeyV', 'v');
  expect('first V shows a hidden controller', video.vsc.div.dataset.vscVisibility, 'show');
  Object.defineProperty(video, 'readyState', { value: 0 });
  video.removeAttribute('src');
  video.dispatchEvent(new window.Event('emptied'));
  expect('a player that unloads its media hides the controller', video.vsc.div.classList.contains('vsc-nosource'), true);
  expect('no page errors with startHidden', errors, []);
  closePage(window);
}

// --- Wheel shortcuts -----------------------------------------------------------
{
  const faster = { action: 'faster', code: 'WheelUp', keyCode: null, displayKey: 'Wheel Up', value: 0.25, force: false, predefined: false };
  const chord = { ...faster, value: 1, modifiers: { ctrl: false, alt: true, shift: false, meta: false } };
  const { window, errors, video } = await boot({ enabled: true, logLevel: 2, keyBindings: [faster, chord] });
  const early = new window.WheelEvent('wheel', { deltaY: -3, deltaMode: 1, bubbles: true, cancelable: true });
  controllerOf(window, video).dispatchEvent(new window.MouseEvent('mouseenter'));
  controllerOf(window, video).dispatchEvent(early);
  expect('the wheel does nothing before the pointer has rested on the controller', [video.playbackRate, early.defaultPrevented], [1, false]);
  const turn = await hover(window, video);
  expect('a bound direction runs its action; the other one scrolls the page', [turn({ deltaY: -3 }), turn({ deltaY: 3 })], [[1.25, true], [1.25, false]]);
  expect('a chord is a shortcut of its own', turn({ deltaY: -3, altKey: true }), [2.25, true]);
  expect('Ctrl/pinch wheel is left to browser zoom (#1539)', turn({ deltaY: -3, ctrlKey: true }), [2.25, false]);
  expect('touchpad scrolling is ignored, a pixel-sized wheel notch is not', [turn({ deltaY: -8, deltaMode: 0 }), turn({ deltaY: -100, deltaMode: 0 })], [[2.25, false], [2.5, true]]);
  expect('no page errors with wheel shortcuts', errors, []);
  closePage(window);
}

// --- Players in shadow roots -----------------------------------------------------
// The engine stops document sheets at a shadow boundary, so the fork keeps the
// controller of such a player in <body>, pinned over the video.
{
  const { window, errors, video, ctx } = await boot(
    { enabled: true, logLevel: 2 },
    {
      body: '<video id="v" src="l.mp4"></video><x-player id="x"></x-player><late-player id="y"></late-player>',
      before(w) {
        const root = w.document.getElementById('x').attachShadow({ mode: 'open' });
        root.innerHTML = '<div id="box"><video src="s.mp4"></video><input id="t"></div>';
      },
    }
  );
  const doc = window.document;
  const root = doc.getElementById('x').shadowRoot;
  const inner = root.querySelector('video');
  expect('a player in a shadow root is found next to an ordinary one', await until(() => inner.vsc), true);
  const host = inner.vsc.div;
  // Nothing is laid out here: whether it is over the video, matrix.js checks.
  expect('its controller is pinned in <body>', [host.parentNode === doc.body, host.style.position], [true, 'fixed']);
  press(window, 'KeyD', 'd');
  expect('a shortcut drives both players', [inner.playbackRate, video.playbackRate], [1.1, 1.1]);
  inner.playbackRate = 1;
  expect('a site reset inside the shadow root is fought back', inner.playbackRate, 1.1);
  press(window, 'KeyD', 'd', root.getElementById('t'));
  expect('typing in a text box inside it is not a shortcut', inner.playbackRate, 1.1);

  const observer = window.VSC_controller.mutationObserver;
  await until(() => observer.awaitedDefinitions.has('late-player'));
  new vm.Script(`customElements.define('late-player', class extends HTMLElement {
    constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '<video src="z.mp4"></video>'; }
  });`).runInContext(ctx);
  const late = doc.getElementById('y').shadowRoot.querySelector('video');
  expect('a player element defined later gets its controller', await until(() => late.vsc), true);
  root.getElementById('box').remove();
  expect('removing the player removes its controller', await until(() => !inner.vsc && !host.isConnected), true);
  expect('no page errors with shadow roots', errors, []);
  closePage(window);
}

// --- Frames, and pages that navigate without loading --------------------------------
{
  const { window, errors } = await boot(
    { enabled: true, logLevel: 2 },
    { body: '<video id="v" src="l.mp4"></video><iframe id="f"></iframe><div id="x"></div>' }
  );
  const doc = window.document;
  const controller = window.VSC_controller;
  const frameDoc = doc.getElementById('f').contentDocument;
  const framed = frameDoc.createElement('video');
  framed.setAttribute('src', 'i.mp4');
  Object.defineProperty(framed, 'readyState', { value: 4 }); // the frame has its own prototypes
  frameDoc.body.appendChild(framed);
  controller.requestDeepScan(doc);
  await until(() => !controller.deepScanRunning);
  // Attachment follows the scan in a task of its own.
  expect('media in an about: frame is left alone (VSC is off there)', await until(() => framed.vsc, 300), false);
  const serves = (protocol, contentWindow = {}) =>
    controller.mediaObserver.unmanagedFrameDocument({ contentWindow, contentDocument: { location: { protocol } } }) !== null;
  expect('only frames out of overlay.js\'s reach are scanned from here', ['blob:', 'data:', 'http:', 'https:', 'file:', 'about:'].map((p) => serves(p)), [true, true, false, false, false, false]);
  expect('…and not one that runs VSC itself', serves('blob:', { VSC_controller: {} }), false);

  // A shadow root attached without any DOM change: only a new scan finds it.
  doc.getElementById('x').attachShadow({ mode: 'open' }).innerHTML = '<video src="n.mp4"></video>';
  const next = doc.getElementById('x').shadowRoot.querySelector('video');
  const early = await until(() => next.vsc, 300);
  window.history.pushState({}, '', '/next');
  expect('navigating without a page load scans again, shadow roots included', [early, await until(() => next.vsc)], [false, true]);
  expect('no page errors with frames and navigation', errors, []);
  closePage(window);
}

// --- Sites with a handler of their own (new in 0.12.0) -------------------------------
{
  const instagram = await boot(
    { enabled: true, logLevel: 2 },
    {
      url: 'https://www.instagram.com/reels/x/',
      body: '<div id="shared"><div id="branch"><div><div id="vp"><video id="v" src="r.mp4"></video></div></div></div><div><div role="group"></div></div></div>',
    }
  );
  expect('Instagram: the controller sits beside the click layer', instagram.video.vsc.div.parentNode.id, 'shared');
  const times = await boot(
    { enabled: true, logLevel: 2 },
    {
      url: 'https://www.nytimes.com/video/watch',
      body: '<nyt-betamax id="n" data-testid="feed-player"></nyt-betamax>',
      before(w) {
        const root = w.document.getElementById('n').attachShadow({ mode: 'open' });
        root.innerHTML = '<div data-testid="betamax-player"><div><video loop src="n.mp4"></video></div></div>';
        root.querySelector('video').muted = true;
      },
    }
  );
  const clip = times.window.document.getElementById('n').shadowRoot.querySelector('video');
  expect('New York Times: the muted looping player gets a controller, in <body>', [await until(() => clip.vsc), clip.vsc && clip.vsc.div.parentNode.nodeName], [true, 'BODY']);
  press(times.window, 'KeyD', 'd');
  expect('New York Times: shortcuts work', clip.playbackRate, 1.1);
  expect('no page errors with site handlers', [...instagram.errors, ...times.errors], []);
  closePage(instagram.window);
  closePage(times.window);
}

// --- An engine that delivers ratechange late -------------------------------------------
{
  const late = await boot(
    { enabled: true, logLevel: 2 },
    {
      before(w) {
        const handedOver = new WeakSet();
        w.addEventListener('ratechange', (e) => {
          if (handedOver.has(e)) return;
          e.stopImmediatePropagation();
          setTimeout(() => {
            const again = new w.Event('ratechange'); // stamped now
            handedOver.add(again);
            e.target.dispatchEvent(again);
          }, 500);
        }, true);
        w.document.addEventListener('keydown', (e) => {
          if (e.key === '>') w.document.getElementById('v').playbackRate = 1.5;
        });
      },
    }
  );
  press(late.window, 'KeyD', 'd');
  await tick(700);
  press(late.window, 'Period', '>');
  await tick(700);
  expect("late events: the site's own speed key is kept", late.video.playbackRate, 1.5);
  late.video.playbackRate = 1.25;
  expect('late events: a change of its own is undone', [await until(() => late.video.playbackRate !== 1.25), late.video.playbackRate], [true, 1.5]);
  expect('no page errors with late events', late.errors, []);
  closePage(late.window);
}

// --- An engine without the newer web APIs (Pale Moon 28) -----------------------------
{
  const { window, errors, video } = await boot(
    { enabled: true, logLevel: 2 },
    {
      before(w) {
        delete w.Node.prototype.getRootNode;
        delete w.Event.prototype.composedPath;
        delete w.Element.prototype.attachShadow;
        delete w.Element.prototype.shadowRoot;
        Object.defineProperty(w, 'customElements', { value: undefined });
        w.eval(`delete Promise.prototype.finally; delete Object.fromEntries; delete Object.hasOwn;
          delete window.globalThis; delete String.prototype.replaceAll; delete String.prototype.matchAll;
          delete Array.prototype.at;`);
      },
    }
  );
  const doc = window.document;
  expect('old engine: the controller sits next to the video', video.vsc && video.vsc.div.parentNode.id, 'p');
  press(window, 'KeyD', 'd');
  expect('old engine: shortcuts work', video.playbackRate, 1.1);
  expect('old engine: the deep scan finishes', await until(() => !window.VSC_controller.deepScanRunning), true);
  const late = doc.createElement('video');
  late.setAttribute('src', 'b.mp4');
  doc.getElementById('p').appendChild(late);
  expect('old engine: media added later is found', await until(() => late.vsc), true);
  const { documentLane } = window.VSC_controller.mutationObserver;
  doc.getElementById('p').appendChild(doc.createElement('i'));
  expect('old engine: changes wait for an idle moment', await until(() => documentLane.idleCallbackId !== null), true);
  doc.documentElement.dispatchEvent(new window.CustomEvent('VSC_MESSAGE', { detail: { type: 'VSC_TEARDOWN' } }));
  expect('old engine: teardown cancels that and removes every controller', [documentLane.idleCallbackId, !!video.vsc, doc.querySelectorAll('vsc-controller').length], [null, false, 0]);
  expect('old engine: no page errors', errors, []);
  closePage(window);
}

// --- Controller CSS ------------------------------------------------------------
// overlay.js attaches the sheets (bridge.mjs); here: the page adds none of its
// own, and the shared builders match upstream.
{
  const { window, errors, video } = await boot({ enabled: true, logLevel: 2, customCSS: 'vsc-controller { top: 3px; }' });
  const VSC = window.VSC;
  expect('the page scripts add no <style> of their own', window.document.querySelectorAll('style:not([data-author-sheet])').length, 0);
  expect('the controller is styled from the controller sheet', window.getComputedStyle(video.vsc.div).position, 'absolute');
  const hosts = ['www.youtube.com', 'youtube.com', 'www.youtube-nocookie.com', 'youtube.googleapis.com', 'www.netflix.com', 'www.example.com'];
  const upstream = (host) => window.VSC_controller.preprocessDomainCSS(VSC.Constants.DEFAULT_CONTROLLER_CSS, host);
  expect("the sheet's host and site rules are upstream's preprocessDomainCSS() output", hosts.filter((h) => !VSC.controllerSheetCSS(h).endsWith('\n' + upstream(h))), []);
  expect('YouTube rules only on YouTube', ['www.youtube.com', 'www.example.com'].map((h) => VSC.controllerSheetCSS(h).includes('.ytp-hide-info-bar > vsc-controller')), [true, false]);
  expect('the custom sheet drops @import (upstream replaceSync)', VSC.customSheetCSS('@import url(https://example.invalid/x.css);\nvsc-controller { top: 3px; }'), '\nvsc-controller { top: 3px; }');
  // [input, expected]: top-level @import statements go, wherever they sit;
  // strings, comments, blocks and look-alikes stay.
  const cases = [
    ['', ''],
    ['.a{color:red}', '.a{color:red}'],
    ['@import url(x.css);\n.a{}', '\n.a{}'],
    ['@IMPORT "x.css" screen;.a{}', '.a{}'],
    [String.raw`@\69mport url(x);.a{}`, '.a{}'],
    [String.raw`@\69 mport url(x);.a{}`, '.a{}'],
    [String.raw`@im\port url(x);.a{}`, '.a{}'],
    [String.raw`@\6d port url(x);.a{}`, String.raw`@\6d port url(x);.a{}`],
    ['@import url(a;b.css);.a{}', '.a{}'],
    ['@import "a;b.css";.a{}', '.a{}'],
    ['@import url(x) supports((a:b);c);.a{}', '.a{}'],
    ['@import url(x)', ''],
    ['@charset "utf-8";@import url(x);@namespace svg url(y);', '@charset "utf-8";@namespace svg url(y);'],
    ['.a{content:"@import x;"}', '.a{content:"@import x;"}'],
    ['/* @import url(x); */.a{}', '/* @import url(x); */.a{}'],
    ['@media screen{@import url(x);}', '@media screen{@import url(x);}'],
    ['.a{} @import url(late);', '.a{} '],
    ['@importx url(x);', '@importx url(x);'],
    ['@import url(x) {}.a{}', '@import url(x) {}.a{}'],
    ['.a{content:"}"} @import url(x);', '.a{content:"}"} '],
    ['@foo{} @import url(x); .b{}', '@foo{}  .b{}'],
  ];
  expect('stripCSSImports edge cases', cases.filter(([css, want]) => window.VSC.stripCSSImports(css) !== want).map(([css]) => css), []);
  expect('no page errors with the controller CSS', errors, []);
  closePage(window);
}

console.log(failures ? `\n${failures} expectation(s) FAILED` : '\nall expectations passed');
process.exitCode = failures ? 1 : 0;

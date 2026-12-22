// VSC real-browser test driver: the bootstrap.js of a throwaway add-on that
// run.mjs installs beside the extension in a fresh profile. It loads a
// scenario file, runs its tests with chrome privileges, writes
// <out>/report.json after every test, then <out>/done, and quits.
//
// Input is real input where it matters: mouse and wheel go through
// nsIDOMWindowUtils (hit-testing, hover state, trusted events); keys are
// trusted KeyboardEvents dispatched at the focused element, so they do not
// depend on the operating-system focus of the test window.
//
// Scenario files call test(name, async function (h) {...}, {timeout}); the
// helpers are documented where they are defined (makeHelpers).

"use strict";
var Cc = Components.classes, Ci = Components.interfaces, Cu = Components.utils;
Cu.import("resource://gre/modules/Services.jsm");

var HTML_NS = "http://www.w3.org/1999/xhtml";
var EXT_SOURCES = /videospeed/i;

var config = null;
var report = null;
var consoleListener = null;
var finished = false;

function readText(path) {
  var file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  file.initWithPath(path);
  var stream = Cc["@mozilla.org/network/file-input-stream;1"].createInstance(Ci.nsIFileInputStream);
  stream.init(file, 0x01, 0, 0);
  var converter = Cc["@mozilla.org/intl/converter-input-stream;1"].createInstance(Ci.nsIConverterInputStream);
  converter.init(stream, "UTF-8", 0, 0);
  var out = {}, text = "";
  while (converter.readString(0xffff, out)) text += out.value;
  converter.close();
  return text;
}

function writeFile(path, data, binary) {
  var file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  file.initWithPath(path);
  var stream = Cc["@mozilla.org/network/file-output-stream;1"].createInstance(Ci.nsIFileOutputStream);
  stream.init(file, 0x02 | 0x08 | 0x20, 420, 0);
  if (binary) {
    stream.write(data, data.length);
    stream.close();
    return;
  }
  var converter = Cc["@mozilla.org/intl/converter-output-stream;1"].createInstance(Ci.nsIConverterOutputStream);
  converter.init(stream, "UTF-8", 0, 0);
  converter.writeString(data);
  converter.close();
}

function joinPath(dir, name) {
  var file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  file.initWithPath(dir);
  file.append(name);
  return file.path;
}

function saveReport() {
  writeFile(joinPath(config.out, "report.json"), JSON.stringify(report, null, 2));
}

function startup() {
  var cfg = Services.dirsvc.get("ProfD", Ci.nsIFile);
  cfg.append("vsc-test.json");
  config = JSON.parse(readText(cfg.path));
  report = { browser: config.browser, app: Services.appinfo.name + " " + Services.appinfo.version,
    started: new Date().toISOString(), tests: [], consoleErrors: [] };
  consoleListener = {
    observe: function (message) {
      try {
        if (!(message instanceof Ci.nsIScriptError)) return;
        if (message.flags & Ci.nsIScriptError.warningFlag) {
          if (!EXT_SOURCES.test(message.sourceName + " " + message.errorMessage)) return;
        }
        var text = message.errorMessage + " (" + message.sourceName + ":" + message.lineNumber + ")";
        if (/vsc-test-driver/.test(message.sourceName)) text = "[driver] " + text;
        report.consoleErrors.push({
          text: text,
          own: EXT_SOURCES.test(message.sourceName) || /videospeed/i.test(message.errorMessage),
          warning: !!(message.flags & Ci.nsIScriptError.warningFlag),
          category: message.category,
          test: currentTest ? currentTest.name : null,
          time: Date.now(),
        });
      } catch (e) { /* never throw from the listener */ }
    },
  };
  Services.console.registerListener(consoleListener);
  whenBrowserReady(function (win) {
    win.setTimeout(function () {
      runAll(win).then(finish, function (e) {
        report.fatal = String(e && e.stack || e);
        finish();
      });
    }, 1500);
  });
}

function shutdown() {
  if (consoleListener) {
    try { Services.console.unregisterListener(consoleListener); } catch (e) {}
  }
}
function install() {}
function uninstall() {}

function whenBrowserReady(callback) {
  var win = Services.wm.getMostRecentWindow("navigator:browser");
  if (win && win.gBrowser && win.document.readyState === "complete" && win.VideoSpeedOverlay) {
    callback(win);
    return;
  }
  Services.obs.addObserver(function observer(subject) {
    Services.obs.removeObserver(observer, "browser-delayed-startup-finished");
    callback(subject);
  }, "browser-delayed-startup-finished", false);
}

function finish() {
  if (finished) return;
  finished = true;
  report.ended = new Date().toISOString();
  saveReport();
  writeFile(joinPath(config.out, "done"), "done");
  var win = Services.wm.getMostRecentWindow("navigator:browser");
  (win || { setTimeout: function (f) { f(); } }).setTimeout(function () {
    Services.startup.quit(Ci.nsIAppStartup.eForceQuit);
  }, 500);
}

// --- Test runner -----------------------------------------------------------

var tests = [];
var currentTest = null;

function test(name, fn, options) {
  tests.push({ name: name, fn: fn, options: options || {} });
}

function withTimeout(promise, ms, label) {
  return new Promise(function (resolve, reject) {
    var timer = setTimer(function () { reject(new Error("timed out after " + ms + " ms" + (label ? " (" + label + ")" : ""))); }, ms);
    promise.then(function (v) { clearTimer(timer); resolve(v); }, function (e) { clearTimer(timer); reject(e); });
  });
}

var timerWindow = null;
function setTimer(fn, ms) { return timerWindow.setTimeout(fn, ms); }
function clearTimer(id) { timerWindow.clearTimeout(id); }

async function runAll(win) {
  timerWindow = win;
  var scope = {
    test: test, Cc: Cc, Ci: Ci, Cu: Cu, Services: Services, config: config,
    dump: function (s) { dump("[vsc-test] " + s + "\n"); },
  };
  Services.scriptloader.loadSubScript(Services.io.newFileURI(fileOf(config.scenario)).spec, scope, "UTF-8");
  var h = makeHelpers(win);
  for (var i = 0; i < tests.length; i++) {
    var t = tests[i];
    if (config.only && t.name.indexOf(config.only) === -1) continue;
    var record = { name: t.name, checks: [], notes: [], ms: 0, error: null };
    report.tests.push(record);
    currentTest = { name: t.name, record: record };
    h._begin(record);
    var started = Date.now();
    try {
      await withTimeout(Promise.resolve().then(function () { return t.fn(h); }), t.options.timeout || 120000, t.name);
    } catch (e) {
      record.error = String(e && e.message || e) + (e && e.stack ? "\n" + String(e.stack).split("\n").slice(0, 4).join("\n") : "");
    }
    try { await h._end(); } catch (e) { record.notes.push("cleanup failed: " + e); }
    record.ms = Date.now() - started;
    var own = report.consoleErrors.filter(function (c) { return c.own && c.test === t.name && !c.warning; });
    if (own.length && !t.options.allowExtensionErrors) {
      record.checks.push({ label: "no extension errors in the console", ok: false, got: own.map(function (c) { return c.text; }) });
    }
    currentTest = null;
    saveReport();
  }
}

function fileOf(path) {
  var file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  file.initWithPath(path);
  return file;
}

// --- Helpers ---------------------------------------------------------------

function makeHelpers(win) {
  var gBrowser = win.gBrowser;
  var prefsModule = {};
  Cu.import("chrome://videospeed-modules/content/VSCPrefs.jsm", prefsModule);
  var VSCPrefs = prefsModule.VSCPrefs;
  var record = null;
  var openTabs = [];
  var openWindows = [];
  var shotCount = 0;

  function sleep(ms) {
    return new Promise(function (resolve) { setTimer(resolve, ms); });
  }

  async function until(testFn, ms, label) {
    var end = Date.now() + (ms || 10000);
    for (;;) {
      var value;
      try { value = testFn(); } catch (e) { value = false; }
      if (value) return value;
      if (Date.now() > end) {
        if (label) throw new Error("waited " + (ms || 10000) + " ms for " + label);
        return false;
      }
      await sleep(25);
    }
  }

  function same(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function utilsOf(w) {
    return w.QueryInterface(Ci.nsIInterfaceRequestor).getInterface(Ci.nsIDOMWindowUtils);
  }

  // Waived (page-world) view of a content object, and back.
  function page(obj) { return obj && obj.wrappedJSObject ? obj.wrappedJSObject : obj; }
  function xray(obj) { return obj ? Cu.unwaiveXrays(obj) : obj; }

  // An element's rectangle in its tab's top-window coordinates.
  function rectInTop(el) {
    var r = el.getBoundingClientRect();
    var x = r.left, y = r.top;
    var w = el.ownerDocument.defaultView;
    while (w && w.frameElement) {
      var frame = w.frameElement;
      var fr = frame.getBoundingClientRect();
      x += fr.left + frame.clientLeft;
      y += fr.top + frame.clientTop;
      w = w.parent;
    }
    return { left: x, top: y, width: r.width, height: r.height, right: x + r.width, bottom: y + r.height,
      cx: x + r.width / 2, cy: y + r.height / 2 };
  }

  // Every media element under a document: open shadow roots and frames too.
  function mediaIn(d, out) {
    out = out || [];
    if (!d) return out;
    var walk = function (root) {
      var all = root.querySelectorAll("*");
      for (var i = 0; i < all.length; i++) {
        var el = all[i];
        var name = el.localName;
        if (name === "video" || name === "audio") out.push(el);
        if (el.shadowRoot) walk(el.shadowRoot);
        if (name === "iframe" || name === "frame") {
          try { mediaIn(el.contentDocument, out); } catch (e) {}
        }
      }
    };
    walk(d);
    // Closed shadow roots are out of reach; test pages publish theirs.
    var roots = d.defaultView && d.defaultView.wrappedJSObject && d.defaultView.wrappedJSObject.__roots;
    if (roots && roots.length) {
      for (var r = 0; r < roots.length; r++) {
        var root = xray(roots[r]);
        if (root.mode === "closed") walk(root);
      }
    }
    return out;
  }

  // What the user would see of a media element's controller.
  function stateOf(media) {
    var pm = page(media);
    var vsc = pm.vsc;
    var s = { managed: !!vsc, rate: media.playbackRate, time: media.currentTime, paused: media.paused };
    if (!vsc) return s;
    var host = xray(vsc.div);
    s.attached = !!(host && host.isConnected);
    if (!s.attached) return s;
    var d = host.ownerDocument;
    var cs = d.defaultView.getComputedStyle.bind(d.defaultView);
    var badge = host.querySelector(".vsc-draggable");
    var ctrl = host.querySelector(".vsc-ctrl");
    var controls = host.querySelector(".vsc-controls");
    s.badge = badge ? badge.textContent : null;
    s.hostClass = host.className;
    s.inBody = host.parentNode === d.body;
    s.hidden = host.classList.contains("vsc-hidden");
    // Styled at all? An unstyled host is an inline element in normal flow
    // (site rules may make it relative, as YouTube's; pinned, it has an inline
    // position), and only the sheet positions what is inside it.
    s.hostPosition = cs(host).position;
    s.styled = s.hostPosition !== "static" && !!ctrl && cs(ctrl).position === "absolute";
    s.visibility = host.getAttribute("data-vsc-visibility");
    // The element's parent, stepping out of a shadow root to its host.
    var up = function (e) {
      var p = e.parentNode;
      return p && p.nodeType === 11 && p.host ? p.host : p;
    };
    var shown = function (el) {
      for (var e = el; e && e.nodeType === 1; e = up(e)) {
        var st = cs(e);
        if (st.display === "none" || st.visibility === "hidden") return false;
      }
      return true;
    };
    var opacity = function (el) {
      var o = 1;
      for (var e = el; e && e.nodeType === 1; e = up(e)) o *= Number(cs(e).opacity);
      return Math.round(o * 100) / 100;
    };
    s.visible = !!badge && shown(badge) && opacity(badge) > 0.01;
    s.opacity = badge ? opacity(badge) : 0;
    s.controlsShown = !!controls && shown(controls) && opacity(controls) > 0.01;
    if (badge) {
      var br = rectInTop(badge);
      var vr = rectInTop(media);
      s.badgeRect = { left: Math.round(br.left), top: Math.round(br.top), width: Math.round(br.width), height: Math.round(br.height) };
      s.mediaRect = { left: Math.round(vr.left), top: Math.round(vr.top), width: Math.round(vr.width), height: Math.round(vr.height) };
      s.offset = { x: Math.round(br.left - vr.left), y: Math.round(br.top - vr.top) };
      // Topmost element at the badge's centre, in the badge's own document.
      var r = badge.getBoundingClientRect();
      var x = r.left + r.width / 2, y = r.top + r.height / 2;
      var hit = d.elementFromPoint(x, y);
      // The document names the host of a shadow root; ask the root itself.
      for (var root = hit && hit.shadowRoot; root; root = hit.shadowRoot) {
        var inner = root.elementFromPoint(x, y);
        if (!inner || inner === hit) break;
        hit = inner;
      }
      s.onTop = !!hit && (host === hit || host.contains(hit));
      s.hit = hit ? hit.localName + (hit.id ? "#" + hit.id : "") + (hit.className && typeof hit.className === "string" ? "." + hit.className.split(" ").join(".") : "") : null;
      s.fontSize = cs(badge).fontSize;
    }
    return s;
  }

  function Tab(tab) {
    this.tab = tab;
    this.browser = tab.linkedBrowser;
  }
  Tab.prototype = {
    get win() { return this.browser.contentWindow; },
    get doc() { return this.browser.contentDocument; },
    get utils() { return utilsOf(this.browser.contentWindow); },
    $: function (sel, root) { return (root || this.doc).querySelector(sel); },
    media: function () { return mediaIn(this.doc); },
    // A frame's document by its iframe id in the top document.
    frameDoc: function (id) { return this.doc.getElementById(id).contentDocument; },
    state: function (media) { return stateOf(media || this.media()[0]); },

    // Wait for every media element (or `media`) to be playable and managed.
    ready: async function (media, opts) {
      opts = opts || {};
      var self = this;
      var list = media ? [media] : null;
      await until(function () {
        var all = list || self.media();
        return all.length && all.every(function (m) { return m.readyState >= 3 || m.getAttribute("data-ready"); });
      }, opts.ms || 30000, "media to load");
      if (opts.managed === false) return;
      await until(function () {
        var all = list || self.media();
        return all.every(function (m) { return stateOf(m).attached; });
      }, opts.ms || 15000, "controllers");
    },

    // A trusted key press at the focused element (or opts.target).
    key: async function (spec, opts) {
      opts = opts || {};
      var k = keySpec(spec);
      var target = opts.target || this.doc.activeElement || this.doc.body;
      var w = target.ownerDocument.defaultView;
      var init = { key: k.key, code: k.code, keyCode: k.keyCode, which: k.keyCode, bubbles: true, cancelable: true,
        composed: true, shiftKey: !!opts.shift, ctrlKey: !!opts.ctrl, altKey: !!opts.alt, metaKey: !!opts.meta, repeat: !!opts.repeat };
      var down = new w.KeyboardEvent("keydown", init);
      target.dispatchEvent(down);
      if (k.key.length === 1 && !opts.ctrl && !opts.alt) target.dispatchEvent(new w.KeyboardEvent("keypress", init));
      if (!opts.hold) target.dispatchEvent(new w.KeyboardEvent("keyup", init));
      await sleep(opts.after != null ? opts.after : 60);
      return down.defaultPrevented;
    },

    // Mouse input at an element's centre (or at {x, y} in top-window coordinates).
    mouse: async function (type, where, opts) {
      opts = opts || {};
      var p = pointOf(where, opts);
      var buttons = opts.buttons != null ? opts.buttons : (type === "mousedown" ? 1 : 0);
      this.utils.sendMouseEvent(type, p.x, p.y, opts.button || 0, opts.clickCount || (type === "mousemove" ? 0 : 1),
        opts.modifiers || 0, false, 0, 1, false, false, buttons);
      await sleep(opts.after != null ? opts.after : 30);
    },
    move: async function (where, opts) {
      await this.mouse("mousemove", where, opts);
    },
    click: async function (where, opts) {
      opts = opts || {};
      await this.move(where, { dx: opts.dx, dy: opts.dy, after: 40 });
      await this.mouse("mousedown", where, { dx: opts.dx, dy: opts.dy, button: opts.button, after: 20 });
      await this.mouse("mouseup", where, { dx: opts.dx, dy: opts.dy, button: opts.button, after: opts.after != null ? opts.after : 80 });
    },
    dblclick: async function (where) {
      await this.move(where, { after: 40 });
      await this.mouse("mousedown", where, { clickCount: 1, after: 10 });
      await this.mouse("mouseup", where, { clickCount: 1, after: 30 });
      await this.mouse("mousedown", where, { clickCount: 2, after: 10 });
      await this.mouse("mouseup", where, { clickCount: 2, after: 120 });
    },
    // Press at `where`, move by (dx, dy) in steps, release.
    drag: async function (where, dx, dy, opts) {
      opts = opts || {};
      var p = pointOf(where, {});
      var steps = opts.steps || 8;
      await this.move({ x: p.x, y: p.y }, { after: 40 });
      await this.mouse("mousedown", { x: p.x, y: p.y }, { after: 30 });
      for (var i = 1; i <= steps; i++) {
        await this.mouse("mousemove", { x: p.x + dx * i / steps, y: p.y + dy * i / steps }, { buttons: 1, after: 16 });
      }
      await this.mouse("mouseup", { x: p.x + dx, y: p.y + dy }, { after: 100 });
    },
    // Wheel notches (deltaLines: negative = away from the user, "up").
    wheel: async function (where, deltaLines, opts) {
      opts = opts || {};
      var p = pointOf(where, opts);
      var mode = opts.pixels ? 0 : 1;
      var delta = opts.pixels ? deltaLines : deltaLines;
      this.utils.sendWheelEvent(p.x, p.y, 0, delta, 0, mode, opts.modifiers || 0, 0, opts.pixels ? 0 : deltaLines, 0);
      await sleep(opts.after != null ? opts.after : 80);
    },

    // Real playback speed: media time per wall-clock time over `ms`.
    measure: async function (media, ms) {
      if (media.paused) {
        try { media.play(); } catch (e) {}
        await until(function () { return !media.paused; }, 5000);
        await sleep(300);
      }
      var t0 = media.currentTime, w0 = Date.now();
      await sleep(ms || 1500);
      var t1 = media.currentTime, w1 = Date.now();
      return Math.round((t1 - t0) / ((w1 - w0) / 1000) * 100) / 100;
    },

    reload: async function () {
      var self = this;
      var oldDoc = this.doc;
      this.browser.reload();
      await until(function () { return self.doc !== oldDoc && self.doc.readyState === "complete"; }, 30000, "reload");
      await sleep(300);
    },
    navigate: async function (url, opts) {
      opts = opts || {};
      var self = this;
      var oldDoc = this.doc;
      this.browser.loadURI(url);
      try {
        await until(function () {
          return self.doc !== oldDoc && (self.doc.readyState === "complete" || (opts.loose && self.doc.readyState === "interactive"));
        }, opts.ms || 30000, "navigation");
      } catch (e) {
        if (!opts.loose) throw e;
      }
      await sleep(opts.settle != null ? opts.settle : 300);
    },
    get gBrowser() { return this.tab.ownerDocument.defaultView.gBrowser; },
    select: async function () {
      this.gBrowser.selectedTab = this.tab;
      await sleep(200);
    },
    close: async function () {
      var i = openTabs.indexOf(this);
      if (i !== -1) openTabs.splice(i, 1);
      if (this.tab.parentNode) this.gBrowser.removeTab(this.tab);
      await sleep(100);
    },
    back: async function () {
      var self = this;
      var oldDoc = this.doc;
      this.browser.goBack();
      await until(function () { return self.doc !== oldDoc && self.doc.readyState === "complete"; }, 30000, "back");
      await sleep(400);
    },
    // Fullscreen an element (chrome-initiated, so no user gesture needed).
    fullscreen: async function (el) {
      var d = el.ownerDocument;
      // Gecko grants fullscreen only to the active window's selected tab.
      var chromeWin = this.tab.ownerDocument.defaultView;
      if (Services.focus.activeWindow !== chromeWin) {
        Services.focus.activeWindow = chromeWin;
        await sleep(400);
      }
      this.gBrowser.selectedTab = this.tab;
      if (el.requestFullscreen) el.requestFullscreen(); else el.mozRequestFullScreen();
      await until(function () { return (d.fullscreenElement || d.mozFullScreenElement); }, 5000, "fullscreen");
      await sleep(700);
    },
    exitFullscreen: async function () {
      var d = this.doc;
      if (d.exitFullscreen) d.exitFullscreen(); else d.mozCancelFullScreen();
      await until(function () { return !(d.fullscreenElement || d.mozFullScreenElement); }, 5000, "fullscreen exit");
      await sleep(500);
    },
    zoom: async function (factor) {
      this.browser.markupDocumentViewer.fullZoom = factor;
      await sleep(500);
    },
    // Controller hosts in a document (and its frames, if deep).
    controllers: function (d) {
      return (d || this.doc).querySelectorAll("vsc-controller").length;
    },
    // Run a function of the page (by global name) with arguments.
    call: function (name, a, b) {
      var w = page(this.win);
      return w[name](a, b);
    },
  };

  function pointOf(where, opts) {
    var p;
    if (where && where.getBoundingClientRect) {
      var r = rectInTop(where);
      p = { x: r.cx, y: r.cy };
      if (opts.corner) p = { x: r.left + 4, y: r.top + 4 };
    } else {
      p = { x: where.x, y: where.y };
    }
    return { x: p.x + (opts.dx || 0), y: p.y + (opts.dy || 0) };
  }

  function keySpec(spec) {
    if (typeof spec === "object") return spec;
    if (/^[A-Za-z]$/.test(spec)) {
      var up = spec.toUpperCase();
      return { code: "Key" + up, key: spec.toLowerCase(), keyCode: up.charCodeAt(0) };
    }
    if (/^[0-9]$/.test(spec)) return { code: "Digit" + spec, key: spec, keyCode: spec.charCodeAt(0) };
    var named = {
      Escape: [27, "Escape"], Enter: [13, "Enter"], Space: [32, " "], Backspace: [8, "Backspace"],
      ArrowLeft: [37, "ArrowLeft"], ArrowRight: [39, "ArrowRight"], ArrowUp: [38, "ArrowUp"], ArrowDown: [40, "ArrowDown"],
    };
    var n = named[spec];
    if (n) return { code: spec, key: n[1], keyCode: n[0] };
    throw new Error("unknown key " + spec);
  }

  var h = {
    win: win,
    gBrowser: gBrowser,
    VSCPrefs: VSCPrefs,
    overlay: win.VideoSpeedOverlay,
    sleep: sleep,
    until: until,
    page: page,
    xray: xray,
    stateOf: stateOf,
    rectInTop: rectInTop,
    mediaIn: mediaIn,
    base: config.base,
    url: function (path, host) {
      return config.base.replace("127.0.0.1", host || "127.0.0.1") + path;
    },

    // Open a tab (selected unless opts.background) and wait for its load.
    open: async function (url, opts) {
      opts = opts || {};
      var gb = opts.window ? opts.window.gBrowser : gBrowser;
      var tab = gb.addTab(url);
      if (!opts.background) gb.selectedTab = tab;
      var t = new Tab(tab);
      openTabs.push(t);
      // Real sites may never finish loading (long polls, endless ads):
      // loose waits for the parsed document and gives up quietly.
      try {
        await until(function () {
          var d = t.browser.contentDocument;
          return d && d.URL !== "about:blank" && (d.readyState === "complete" || (opts.loose && d.readyState === "interactive"));
        }, opts.ms || 30000, "page load " + url);
      } catch (e) {
        if (!opts.loose) throw e;
      }
      await sleep(opts.settle != null ? opts.settle : 400);
      return t;
    },

    // A new browser window (private on request); closed after the test.
    openWindow: async function (opts) {
      opts = opts || {};
      var w = win.OpenBrowserWindow(opts.private ? { private: true } : {});
      await until(function () { return w.gBrowser && w.VideoSpeedOverlay && w.document.readyState === "complete"; }, 20000, "new window");
      await sleep(1500);
      openWindows.push(w);
      return w;
    },

    // Settings through the extension's own prefs module (relayed live).
    set: async function (values) {
      VSCPrefs.setMultiple(values);
      await sleep(150);
    },
    resetPrefs: async function () {
      VSCPrefs.resetAll();
      await sleep(150);
    },
    // A popup command to the selected tab, as the toolbar popup sends it.
    command: async function (type, payload) {
      win.VideoSpeedOverlay.sendToSelectedTab(payload ? { type: type, payload: payload } : { type: type });
      await sleep(120);
    },

    // Checks and notes for the report.
    check: function (label, got, want) {
      var ok = same(got, want);
      record.checks.push(ok ? { label: label, ok: true } : { label: label, ok: false, got: got, want: want });
      return ok;
    },
    ok: function (label, condition, detail) {
      record.checks.push(condition ? { label: label, ok: true } : { label: label, ok: false, got: detail === undefined ? condition : detail });
      return !!condition;
    },
    near: function (label, got, want, tolerance) {
      var ok = typeof got === "number" && Math.abs(got - want) <= tolerance;
      record.checks.push(ok ? { label: label, ok: true } : { label: label, ok: false, got: got, want: want + " ± " + tolerance });
      return ok;
    },
    note: function (text) {
      record.notes.push(typeof text === "string" ? text : JSON.stringify(text));
    },

    // Run script text in a tab's page world (as an inline <script>).
    run: function (t, code, d) {
      d = d || t.doc;
      var s = d.createElement("script");
      s.textContent = code;
      (d.body || d.documentElement).appendChild(s);
      s.remove();
      return page(d.defaultView).__result;
    },

    // Collect garbage as hard as Gecko can: GC and CC rounds plus a
    // memory-pressure notice (what about:memory's "Minimize" sends).
    gc: async function (rounds) {
      for (var i = 0; i < (rounds || 3); i++) {
        Cu.forceGC();
        Cu.forceCC();
        try { utilsOf(win).garbageCollect(); } catch (e) {}
        Services.obs.notifyObservers(null, "memory-pressure", "heap-minimize");
        await sleep(500);
      }
    },
    // Process memory (bytes) and the browser's ghost-window count.
    memory: function () {
      var mgr = Cc["@mozilla.org/memory-reporter-manager;1"].getService(Ci.nsIMemoryReporterManager);
      var out = {};
      ["explicit", "resident", "heapAllocated", "ghostWindows"].forEach(function (k) {
        try { out[k] = mgr[k]; } catch (e) { out[k] = null; }
      });
      return out;
    },
    // Content windows as about:memory lists them: state (active, cached =
    // back/forward cache, detached = no tab shows it but it is still alive),
    // address, bytes in all, and dom/orphan-nodes bytes (nodes out of the
    // document that something still holds).
    windowReports: function () {
      var mgr = Cc["@mozilla.org/memory-reporter-manager;1"].getService(Ci.nsIMemoryReporterManager);
      var re = /^explicit\/window-objects\/top\((.*?)\)\/(active|cached|detached)\/window\((.*?)\)\/(.*)$/;
      return new Promise(function (resolve) {
        var wins = {};
        mgr.getReports(function (process, path, kind, units, amount) {
          var m = re.exec(path);
          if (!m || units !== Ci.nsIMemoryReporter.UNITS_BYTES) return;
          var url = m[3].replace(/\\/g, "/");
          var key = m[2] + " " + url;
          var w = wins[key] || (wins[key] = { state: m[2], url: url, bytes: 0, orphans: 0 });
          w.bytes += amount;
          if (m[4].indexOf("dom/orphan-nodes") === 0) w.orphans += amount;
        }, null, function () {
          resolve(Object.keys(wins).map(function (k) { return wins[k]; }));
        }, null, false);
      });
    },

    // A picture of a tab's viewport (what is composited, video included).
    shot: function (t, name) {
      var cw = t.win;
      var canvas = win.document.createElementNS(HTML_NS, "canvas");
      canvas.width = cw.innerWidth;
      canvas.height = cw.innerHeight;
      var ctx = canvas.getContext("2d");
      ctx.drawWindow(cw, cw.scrollX, cw.scrollY, cw.innerWidth, cw.innerHeight, "white", 0x08 /* USE_WIDGET_LAYERS */);
      var data = canvas.toDataURL("image/png").split(",")[1];
      var file = (++shotCount < 10 ? "0" : "") + shotCount + "-" + name.replace(/[^a-z0-9-]+/gi, "_") + ".png";
      writeFile(joinPath(config.out, file), win.atob(data), true);
      record.notes.push("picture: " + file);
      return file;
    },

    _begin: function (r) {
      record = r;
    },
    _end: async function () {
      for (var i = openTabs.length - 1; i >= 0; i--) {
        try { if (openTabs[i].tab.parentNode) openTabs[i].gBrowser.removeTab(openTabs[i].tab); } catch (e) {}
      }
      openTabs = [];
      for (var j = 0; j < openWindows.length; j++) {
        try { openWindows[j].close(); } catch (e) {}
      }
      openWindows = [];
      try {
        var fd = gBrowser.selectedBrowser.contentDocument;
        if (fd && (fd.fullscreenElement || fd.mozFullScreenElement)) (fd.exitFullscreen || fd.mozCancelFullScreen).call(fd);
      } catch (e) {}
      gBrowser.selectedBrowser.markupDocumentViewer.fullZoom = 1;
      VSCPrefs.resetAll();
      var panel = win.document.getElementById("videospeed-panel");
      if (panel && panel.state === "open") panel.hidePopup();
      await sleep(250);
    },
  };
  return h;
}

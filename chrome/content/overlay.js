"use strict";

Components.utils.import("resource://gre/modules/Services.jsm");
Components.utils.import("chrome://videospeed-modules/content/VSCPrefs.jsm");

/**
 * Chrome-side half of the extension: the UXP counterpart of upstream 0.11.2's
 * background.js (toolbar icon, settings migration) and
 * entries/content-bridge.js (the per-document settings bridge).
 *
 * For every http/https/file document (in every frame) that is not disabled,
 * a bridge object is registered and the page scripts are injected. The page
 * half (src/core/storage-manager.js) then talks to that bridge exactly as it
 * talks to upstream's ISOLATED-world bridge — CustomEvents on the document
 * element, under upstream's settings contract
 * (docs/settings-trust-boundary.md):
 *   VSC_REQUEST_SETTINGS  page → chrome   answered once with VSC_SETTINGS_READY:
 *                                         {settings} (the document's runtime
 *                                         settings) or {abort: true}
 *   VSC_WRITE_STORAGE     page → chrome   a speed to remember; stored only
 *                                         while rememberSpeed is on
 *   VSC_STORAGE_CHANGED   chrome → page   runtime preferences that changed
 *   VSC_MESSAGE           chrome → page   popup commands, rebuilt from their
 *                                         known fields; VSC_TEARDOWN
 * Every payload is built by upstream's own runtime-settings.js and
 * messages.js, loaded here into a chrome-side scope (see "Upstream modules").
 *
 * UXP differences from upstream's bridge:
 *   - Trust decisions run before injection: a disabled document gets no page
 *     scripts at all (upstream injects and the bridge aborts).
 *   - The bridge registry is a chrome-side WeakMap, invisible to the page.
 *   - The controller CSS is attached here, as author sheets the page cannot
 *     touch (see "Controller sheets") — upstream's manifest CSS and adopted
 *     stylesheets are out of the page's reach, too.
 *   - Preference changes that land together (one settings save) reach the page
 *     as one VSC_STORAGE_CHANGED, as one chrome.storage call does upstream:
 *     prefs notify one key at a time, so the relay waits for the batch.
 */
var VideoSpeedOverlay = {

  // Page-context scripts to inject in order on every content document.
  // Paths are relative to `resource://videospeed/`, which chrome.manifest
  // already aliases to `src/` — do NOT prefix entries with "src/".
  // This list is the single source of truth for shipped page scripts:
  // build-xpi.ps1 / build.sh refuse to build unless it matches the .js files
  // under src/ exactly (no missing entries, no unlisted files).
  // Order mirrors upstream 0.11.2's src/entries/inject-entry.js, minus
  // ui/vsc-controller-element.js (a comment-only file).
  _contentScripts: [
    // constants.js reads these five from window.VSC (upstream imports them,
    // so the bundle evaluates them first too, in this order).
    "utils/key-maps.js",
    "utils/messages.js",
    "utils/site-pattern.js",
    "utils/runtime-settings.js",
    "styles/controller-css-defaults.js",
    "utils/constants.js",
    "utils/logger.js",
    "utils/debug-helper.js",
    "utils/dom-utils.js",
    // Speed-arbitration decision core + intent classifier + adapter, and the
    // controller-visibility policy. Must precede event-manager.js and
    // video-controller.js, which construct the adapter.
    "core/arbiter.js",
    "core/intent-classifier.js",
    "core/speed-arbitration.js",
    "core/controller-visibility.js",
    "utils/event-manager.js",
    "core/storage-manager.js",
    "core/settings.js",
    "core/state-manager.js",
    "observers/media-observer.js",
    "observers/mutation-observer.js",
    "core/action-handler.js",
    "core/video-controller.js",
    "ui/controls.js",
    "ui/drag-handler.js",
    "ui/shadow-dom.js",
    // Every handler before index.js: SiteHandlerManager lists them eagerly.
    "site-handlers/base-handler.js",
    "site-handlers/netflix-handler.js",
    "site-handlers/youtube-handler.js",
    "site-handlers/facebook-handler.js",
    "site-handlers/amazon-handler.js",
    "site-handlers/apple-handler.js",
    "site-handlers/dailymotion-handler.js",
    "site-handlers/frame-handler.js",
    "site-handlers/index.js",
    // Netflix's page-world seek bridge (NetflixHandler posts to it).
    "site-handlers/scripts/netflix.js",
    "content/inject.js"
  ],

  // Upstream manifest content_scripts.exclude_matches: never injected.
  _EXCLUDED_URL: /^https:\/\/(hangouts|meet)\.google\.com\//,

  // Content document → bridge state. Weak: a navigated-away document and its
  // bridge are collected together. Doubles as the double-injection guard.
  _bridges: new WeakMap(),

  // Storage as of the last relay (_relayPreferenceChanges diffs against it),
  // and whether a relay is already scheduled for the current batch.
  _stored: null,
  _relayPending: false,

  init: function() {
    this._ensureToolbarButton();

    // Upstream runs its storage migrations from background.js on install and
    // update; VSCPrefs runs them once per application session.
    VSCPrefs.migrate();

    // Inject into every content document (all frames) as soon as its DOM is
    // ready.
    gBrowser.addEventListener("DOMContentLoaded", this, false);

    // Live settings: relay extensions.videospeed.* changes to the bridges of
    // already-open documents. The relay diffs against this copy of storage.
    this._stored = this._readStored();
    this._prefObserver = VSCPrefs.addObserver(this._onPrefChanged.bind(this));

    this.updateIcon(this._readSettings().enabled !== false);
  },

  uninit: function() {
    gBrowser.removeEventListener("DOMContentLoaded", this, false);
    if (this._prefObserver) {
      VSCPrefs.removeObserver(this._prefObserver);
      this._prefObserver = null;
    }
  },

  handleEvent: function(event) {
    if (event.type === "DOMContentLoaded") {
      this._onContentReady(event);
    }
  },

  _readSettings: function() {
    try {
      return VSCPrefs.getAll();
    } catch(e) {
      Components.utils.reportError("VSC: reading settings failed: " + e);
      return {};
    }
  },

  // Storage as upstream's bridge reads it (chrome.storage.sync.get(null)):
  // only keys with a saved value. Null when the read fails, which answers
  // every document with {abort}, as a failed startup read does upstream.
  _readStored: function() {
    try {
      return VSCPrefs.getStored();
    } catch(e) {
      Components.utils.reportError("VSC: reading settings failed: " + e);
      return null;
    }
  },

  // --- Upstream modules --------------------------------------------------
  // The bridge runs upstream's own settings contract: the shipped pure modules
  // and the controller CSS builders, loaded once into a chrome-side scope,
  // where they publish on scope.window.VSC as they do in the page. Their text
  // is the extension's own and never comes from the page.

  _MODULES: [
    "utils/key-maps.js",
    "utils/messages.js",
    "utils/site-pattern.js",
    "utils/runtime-settings.js",
    "styles/controller-css-defaults.js"
  ],

  _vsc: null,

  _modules: function() {
    if (!this._vsc) {
      var scope = { window: {} };
      this._MODULES.forEach(function(scriptPath) {
        Services.scriptloader.loadSubScript(
          "resource://videospeed/" + scriptPath, scope, "UTF-8");
      });
      this._vsc = scope.window.VSC;
    }
    return this._vsc;
  },

  // --- Injection ---------------------------------------------------------

  _ensureToolbarButton: function() {
    var prefBranch = Services.prefs.getBranch("extensions.videospeed.");
    var tbVersion = 2;
    try {
      if (prefBranch.getIntPref("toolbarbuttonVersion") >= tbVersion) {
        return;
      }
    } catch(e) {}

    prefBranch.setIntPref("toolbarbuttonVersion", tbVersion);

    var navbar = document.getElementById("nav-bar");
    if (!navbar) return;

    var newSet = navbar.currentSet + ",videospeed-button";
    navbar.currentSet = newSet;
    navbar.setAttribute("currentset", newSet);
    document.persist("nav-bar", "currentset");
  },

  _onContentReady: function(event) {
    var doc = event.originalTarget;
    if (!doc || doc.nodeType !== doc.DOCUMENT_NODE || !doc.location) return;
    var win = doc.defaultView;
    var root = doc.documentElement;
    if (!win || !root) return;

    // One injection per document *version*. document.open()/write() gives the
    // document a new root and fires DOMContentLoaded again; Gecko also gives
    // it a fresh window (Chrome keeps the old one, so upstream's scripts
    // survive), which takes the injected scripts with it — inject again, as
    // the 0.10.2 port did. A document disabled while open stays reload-only.
    var previous = this._bridges.get(doc);
    if (previous) {
      if (previous.root === root || previous.disabledForDocument) return;
      previous.active = false;
      this._removeSheets(previous);
      this._bridges.delete(doc);
    }

    // Upstream content_scripts.matches: http, https and file only (about:
    // frames fail closed there; here they are simply never injected).
    var scheme = doc.location.protocol;
    if (scheme !== "http:" && scheme !== "https:" && scheme !== "file:") return;
    var href = doc.location.href;
    if (this._EXCLUDED_URL.test(href)) return;

    // Where upstream's bridge would answer {abort}, inject nothing at all:
    // the page world never sees window.VSC.
    var stored = this._readStored();
    if (!stored || !this._modules().resolveRuntimeSettings(stored, href)) return;

    // `root` is the element both sides talk on for this document's life, even
    // if the page later swaps in another <html> (upstream's bridge and page
    // scripts capture document.documentElement once, too).
    var bridge = { doc: doc, win: win, root: root, active: false, disabledForDocument: false };
    this._bridges.set(doc, bridge);
    this._attachBridge(bridge);
    this._injectScripts(doc);
  },

  _injectScripts: function(doc) {
    var basePath = "resource://videospeed/";
    var head = doc.head || doc.documentElement;
    if (!head) return;

    this._contentScripts.forEach(function(scriptPath) {
      try {
        var script = doc.createElement("script");
        script.src = basePath + scriptPath;
        script.type = "application/javascript";
        script.async = false; // preserve execution order across all scripts
        // Surface load failures (404, CSP block, parse error) to Browser Console.
        script.onerror = function() {
          Components.utils.reportError("VSC: failed to load " + basePath + scriptPath);
        };
        head.appendChild(script);
      } catch(e) {
        Components.utils.reportError("VSC: Failed to inject " + scriptPath + ": " + e);
      }
    });
  },

  // --- Bridge ------------------------------------------------------------

  _attachBridge: function(bridge) {
    var self = this;
    var root = bridge.root;
    // wantsUntrusted: page-dispatched CustomEvents are untrusted.
    var onRequest = function() {
      root.removeEventListener("VSC_REQUEST_SETTINGS", onRequest, false);
      self._answerSettingsRequest(bridge);
    };
    root.addEventListener("VSC_REQUEST_SETTINGS", onRequest, false, true);
    root.addEventListener("VSC_WRITE_STORAGE", function(event) {
      self._onWriteStorage(bridge, event);
    }, false, true);
  },

  _dispatch: function(bridge, type, detail) {
    try {
      var evt = new bridge.win.CustomEvent(type, {
        detail: Components.utils.cloneInto(detail, bridge.win),
      });
      bridge.root.dispatchEvent(evt);
    } catch(e) {
      // The document went away (dead object) — nothing to deliver to.
    }
  },

  // Upstream's VSC_REQUEST_SETTINGS handler: the document's runtime settings
  // (the first matching rule's speed or the remembered one, and the nine
  // runtime preferences), resolved once from the latest state against the
  // document's own URL — rule edits after this take effect on the next load —
  // or {abort: true} when VSC is off here.
  _answerSettingsRequest: function(bridge) {
    var stored = this._readStored();
    var settings = (stored && !bridge.disabledForDocument)
      ? this._modules().resolveRuntimeSettings(stored, bridge.doc.location.href)
      : null;
    if (!settings) {
      this._dispatch(bridge, "VSC_SETTINGS_READY", { abort: true });
      return;
    }

    bridge.active = true;
    // Upstream's initialize() injects the controller CSS once settings load.
    this._loadSheets(bridge, settings.customCSS);
    this._dispatch(bridge, "VSC_SETTINGS_READY", { settings: settings });
  },

  // The one thing a page may ask storage to do: remember a speed. The page
  // cannot grant itself that; the user's own setting, as stored, decides.
  _onWriteStorage: function(bridge, event) {
    var modules = this._modules();
    var stored = this._readStored();
    if (!bridge.active || !stored || !modules.readPreference(stored, "rememberSpeed")) return;

    var detail = event.detail;
    var lastSpeed = modules.normalizeRememberedSpeed(detail != null ? detail.lastSpeed : undefined);
    if (lastSpeed === null) return;

    try {
      VSCPrefs.set("lastSpeed", lastSpeed);
    } catch(e) {
      Components.utils.reportError("VSC: could not remember speed: " + e);
    }
  },

  // --- Controller sheets -------------------------------------------------
  // Upstream's CSS is out of the page's reach: manifest CSS and adopted
  // stylesheets are not DOM nodes. The UXP counterpart is an author sheet
  // attached to the document through nsIDOMWindowUtils (as Firefox's own
  // WebExtensions did for content-script CSS): not a DOM node either, so a
  // page cannot remove, block or disable it — the VORAPIS V3 YouTube layout
  // sweeps every <style> — and page CSP does not govern it. The text comes
  // from the extension's own src/styles/controller-css-defaults.js and the
  // user's customCSS pref, never from anything the page sends.

  _windowUtils: function(bridge) {
    return bridge.win.QueryInterface(Components.interfaces.nsIInterfaceRequestor)
                     .getInterface(Components.interfaces.nsIDOMWindowUtils);
  },

  _addSheet: function(bridge, css) {
    var uri = "data:text/css;charset=utf-8," + encodeURIComponent(css);
    try {
      var utils = this._windowUtils(bridge);
      utils.loadSheetUsingURIString(uri, utils.AUTHOR_SHEET);
      return uri;
    } catch(e) {
      Components.utils.reportError("VSC: could not attach the controller CSS: " + e);
      return null;
    }
  },

  _removeSheet: function(bridge, uri) {
    if (!uri) return;
    try {
      var utils = this._windowUtils(bridge);
      utils.removeSheetUsingURIString(uri, utils.AUTHOR_SHEET);
    } catch(e) {
      // The document went away, and its sheets with it.
    }
  },

  // Upstream injectControllerCSS(): the controller sheet (inner controller
  // CSS + host and site rules for this host), then the user's custom sheet.
  _loadSheets: function(bridge, customCSS) {
    if (bridge.sheets) return;
    bridge.sheets = {
      controller: this._addSheet(bridge,
        this._modules().controllerSheetCSS(bridge.doc.location.hostname)),
      custom: null,
    };
    this._setCustomSheet(bridge, customCSS);
  },

  // Upstream setupCSSLiveUpdates(): replace the custom sheet. A newly loaded
  // sheet comes after the controller sheet, keeping the cascade order.
  _setCustomSheet: function(bridge, customCSS) {
    if (!bridge.sheets) return;
    this._removeSheet(bridge, bridge.sheets.custom);
    bridge.sheets.custom = null;
    var css = this._modules().customSheetCSS(customCSS);
    if (css) {
      bridge.sheets.custom = this._addSheet(bridge, css);
    }
  },

  _removeSheets: function(bridge) {
    if (!bridge.sheets) return;
    this._removeSheet(bridge, bridge.sheets.controller);
    this._removeSheet(bridge, bridge.sheets.custom);
    bridge.sheets = null;
  },

  // Call `callback(bridge)` for every bridged document in `win` and all of
  // its descendant frames.
  _forEachBridgeIn: function(win, callback) {
    if (!win) return;
    try {
      var bridge = this._bridges.get(win.document);
      if (bridge) callback(bridge);
      for (var i = 0; i < win.frames.length; i++) {
        this._forEachBridgeIn(win.frames[i], callback);
      }
    } catch(e) {
      // Frame navigated away mid-walk (dead object).
    }
  },

  _forEachBridge: function(callback) {
    var browsers = gBrowser ? gBrowser.browsers : [];
    for (var i = 0; i < browsers.length; i++) {
      this._forEachBridgeIn(browsers[i].contentWindow, callback);
    }
  },

  _onPrefChanged: function(prefKey) {
    var self = this;

    // The enabled pref only ever flips between true and false, so every
    // change has a disabled side: as upstream, any disabled state makes the
    // document reload-only from here on (#1527), and a disable also tears
    // down what is already running.
    if (prefKey === "enabled") {
      var enabled = this._readSettings().enabled !== false;
      this.updateIcon(enabled);
      this._forEachBridge(function(bridge) {
        bridge.disabledForDocument = true;
        if (!enabled) {
          bridge.active = false;
          self._dispatch(bridge, "VSC_MESSAGE", { type: self._modules().MESSAGE_TYPES.TEARDOWN });
          self._removeSheets(bridge);
        }
      });
    }

    // Prefs notify one key at a time, and a settings save sets several. Relay
    // once the whole batch has landed, as upstream's bridge hears one
    // onChanged per chrome.storage call.
    if (!this._relayPending) {
      this._relayPending = true;
      setTimeout(function() {
        self._relayPreferenceChanges();
      }, 0);
    }
  },

  // The page hears about a change only if it alters a runtime preference,
  // and then only that preference's new canonical value (upstream's
  // preferenceChanges); site rules, the blacklist, `enabled` and the
  // remembered speed never cross.
  _relayPreferenceChanges: function() {
    this._relayPending = false;
    var before = this._stored;
    var after = this._stored = this._readStored();
    if (!before || !after) return;

    var changes = this._modules().preferenceChanges(before, after);
    if (!changes) return;

    var self = this;
    this._forEachBridge(function(bridge) {
      if (!bridge.active) return;
      // Upstream's setupCSSLiveUpdates(), done here with the sheets.
      if (changes.customCSS) {
        self._setCustomSheet(bridge, changes.customCSS.newValue);
      }
      self._dispatch(bridge, "VSC_STORAGE_CHANGED", changes);
    });
  },

  // Popup commands reach every active bridge in the selected tab, in every
  // frame (upstream: chrome.tabs.sendMessage → all frames' bridges), rebuilt
  // from their known fields — a malformed one goes nowhere.
  sendToSelectedTab: function(message) {
    var command = this._modules().readCommand(message);
    if (!command) return;
    var self = this;
    this._forEachBridgeIn(gBrowser.selectedBrowser.contentWindow, function(bridge) {
      if (bridge.active) {
        self._dispatch(bridge, "VSC_MESSAGE", command);
      }
    });
  },

  // --- Toolbar -----------------------------------------------------------

  // As upstream's background.js: the icon reflects only whether the
  // extension is enabled.
  updateIcon: function(enabled) {
    var button = document.getElementById("videospeed-button");
    if (button) {
      if (enabled) {
        button.removeAttribute("status");
      } else {
        button.setAttribute("status", "disabled");
      }
    }
  },

  togglePanel: function(event) {
    var panel = document.getElementById("videospeed-panel");
    var button = document.getElementById("videospeed-button");
    if (panel.state === "open") {
      panel.hidePopup();
    } else {
      panel.openPopup(button, "after_start", 0, 0, false, false);
    }
  },

  onPanelShown: function() {
    var frame = document.getElementById("videospeed-popup-frame");
    if (frame && frame.contentWindow) {
      try {
        frame.contentWindow.postMessage({ type: "VSC_PANEL_SHOWN" }, "*");
      } catch(e) {}
    }
  },

  onPanelHidden: function() {}
};

window.addEventListener("load", function() {
  VideoSpeedOverlay.init();
}, false);

window.addEventListener("unload", function() {
  VideoSpeedOverlay.uninit();
}, false);

"use strict";

Components.utils.import("resource://gre/modules/Services.jsm");
Components.utils.import("chrome://videospeed-modules/content/VSCPrefs.jsm");

/**
 * Chrome-side half of the extension: the UXP counterpart of upstream 0.12.0's
 * background.js (toolbar icon, settings migration) and
 * entries/content-bridge.js (the per-document settings bridge).
 *
 * For every http/https/file document (in every frame) that is not disabled,
 * neither itself nor through a site it is embedded in, a bridge object is
 * registered and the page scripts are injected. The page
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
 *   - blob: and data: frames get those sheets from the document around them,
 *     whose page scripts run the controllers in there (see _adoptFrame).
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
  // Order mirrors upstream 0.12.0's src/entries/inject-entry.js, minus
  // ui/vsc-controller-element.js (a comment-only file) and plus the fork's own
  // content/restart.js, core/rate-watch.js and ui/controller-placement.js.
  _contentScripts: [
    // First: a rewritten document still holds the previous run.
    "content/restart.js",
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
    "core/rate-watch.js",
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
    "ui/controller-placement.js",
    // Every handler before index.js: SiteHandlerManager lists them eagerly.
    "site-handlers/base-handler.js",
    "site-handlers/netflix-handler.js",
    "site-handlers/youtube-handler.js",
    "site-handlers/facebook-handler.js",
    "site-handlers/amazon-handler.js",
    "site-handlers/apple-handler.js",
    "site-handlers/dailymotion-handler.js",
    "site-handlers/instagram-handler.js",
    "site-handlers/nytimes-handler.js",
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

    // Every content document (all frames) gets its scripts once its DOM is
    // ready, or as soon as media in it has a picture to show: a page that is
    // still arriving can play a video for a long time before DOMContentLoaded,
    // and one that never finishes arriving (nytimes.com) never fires it.
    gBrowser.addEventListener("DOMContentLoaded", this, false);
    gBrowser.addEventListener("loadeddata", this, true); // does not bubble
    gBrowser.addEventListener("fullscreenchange", this, true);

    // Live settings: relay extensions.videospeed.* changes to the bridges of
    // already-open documents. The relay diffs against this copy of storage.
    this._stored = this._readStored();
    this._prefObserver = VSCPrefs.addObserver(this._onPrefChanged.bind(this));

    this.updateIcon(this._readSettings().enabled !== false);
  },

  uninit: function() {
    gBrowser.removeEventListener("DOMContentLoaded", this, false);
    gBrowser.removeEventListener("loadeddata", this, true);
    gBrowser.removeEventListener("fullscreenchange", this, true);
    if (this._prefObserver) {
      VSCPrefs.removeObserver(this._prefObserver);
      this._prefObserver = null;
    }
  },

  handleEvent: function(event) {
    var target = event.originalTarget;
    if (event.type === "DOMContentLoaded") {
      this._openDocument(target);
    } else if (event.type === "fullscreenchange") {
      this._loadShadowSheet(target);
    } else if (target.ownerDocument && target.ownerDocument.readyState !== "complete") {
      this._openDocument(target.ownerDocument);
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

  // Give a document its bridge and its scripts, once per document version.
  _openDocument: function(doc) {
    if (!doc || doc.nodeType !== doc.DOCUMENT_NODE || !doc.location) return;
    var win = doc.defaultView;
    var root = doc.documentElement;
    if (!win || !root) return;

    // document.open()/write() gives the document a new root and fires
    // DOMContentLoaded again. It also drops every event listener in the page,
    // the injected scripts' own included (older engines replace the window
    // altogether), so they are injected again; content/restart.js clears away
    // what is left of the first run. A document disabled while open stays
    // reload-only.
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
    if (scheme !== "http:" && scheme !== "https:" && scheme !== "file:") {
      this._adoptFrame(doc);
      return;
    }
    if (this._EXCLUDED_URL.test(doc.location.href)) return;

    // `root` is the element both sides talk on for this document's life, even
    // if the page later swaps in another <html> (upstream's bridge and page
    // scripts capture document.documentElement once, too).
    var bridge = {
      doc: doc,
      win: win,
      root: root,
      ancestorOrigins: this._ancestorOrigins(win),
      active: false,
      disabledForDocument: false,
    };

    // Where upstream's bridge would answer {abort}, inject nothing at all:
    // the page world never sees window.VSC.
    if (!this._resolveSettings(bridge)) return;

    this._bridges.set(doc, bridge);
    this._attachBridge(bridge);
    this._injectScripts(bridge);
  },

  // Upstream's location.ancestorOrigins, which Goanna lacks: the origins of
  // the documents `win` is embedded in, nearest first. As in Chrome, a
  // sandboxed or file: document counts as "null"; so does any other that has
  // no web origin. Fixed for a document's life — when a document around it
  // goes away, it goes with it.
  _ancestorOrigins: function(win) {
    var origins = [];
    while (win.parent && win.parent !== win) {
      win = win.parent;
      var principal = win.document.nodePrincipal;
      var isWeb = principal.URI && /^https?$/.test(principal.URI.scheme);
      origins.push(isWeb ? principal.originNoSuffix : "null");
    }
    return origins;
  },

  // The document's runtime settings from the latest storage, or null where
  // VSC is off: its own site, or one it is embedded in, is disabled. Both
  // addresses are read on this side, where the page cannot alter them.
  _resolveSettings: function(bridge) {
    var stored = this._readStored();
    return stored && this._modules().resolveRuntimeSettings(
      stored, bridge.doc.location.href, bridge.ancestorOrigins);
  },

  // Run the page scripts in the page's own global. loadSubScript compiles them
  // for the scope it is given, so they are ordinary page code with the page's
  // principal, as a <script src> would make them — but nothing is added to the
  // page: no element it could sweep or find, no load that leaving the page or
  // pressing Stop could abort halfway, nothing for its CSP to judge.
  _injectScripts: function(bridge) {
    var page = bridge.win.wrappedJSObject;
    var scriptPath;
    try {
      for (var i = 0; i < this._contentScripts.length; i++) {
        scriptPath = this._contentScripts[i];
        Services.scriptloader.loadSubScript(
          "resource://videospeed/" + scriptPath, page, "UTF-8");
      }
    } catch(e) {
      // Something the page did to its globals (a window.VSC of its own). The
      // scripts are of no use without each other, so leave it at that.
      Components.utils.reportError("VSC: not running in this page, " + scriptPath + ": " + e);
    }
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
    if (bridge.adopted) return; // none of our scripts run in there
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
    var settings = bridge.disabledForDocument ? null : this._resolveSettings(bridge);
    if (!settings) {
      this._dispatch(bridge, "VSC_SETTINGS_READY", { abort: true });
      return;
    }

    bridge.active = true;
    // Upstream's initialize() injects the controller CSS once settings load.
    this._loadSheets(bridge, settings.customCSS);
    this._adoptFramesOf(bridge);
    this._dispatch(bridge, "VSC_SETTINGS_READY", { settings: settings });
  },

  // The one thing a page may ask storage to do: remember a speed. The page
  // cannot grant itself that; the user's own setting, as stored, decides.
  _onWriteStorage: function(bridge, event) {
    var modules = this._modules();
    var stored = this._readStored();
    if (!bridge.active || !stored || !modules.readPreference(stored, "rememberSpeed")) return;

    var speed;
    try {
      speed = event.detail.lastSpeed;
    } catch(e) {
      return; // no payload, or one with a getter, which chrome code may not run
    }
    var lastSpeed = modules.normalizeRememberedSpeed(speed);
    if (lastSpeed === null || lastSpeed === stored.lastSpeed) return;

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

  _sheetURI: function(css) {
    return "data:text/css;charset=utf-8," + encodeURIComponent(css);
  },

  // `level`: "AUTHOR_SHEET" or "USER_SHEET".
  _addSheet: function(bridge, uri, level) {
    try {
      var utils = this._windowUtils(bridge);
      utils.loadSheetUsingURIString(uri, utils[level]);
      return uri;
    } catch(e) {
      Components.utils.reportError("VSC: could not attach the controller CSS: " + e);
      return null;
    }
  },

  _removeSheet: function(bridge, uri, level) {
    if (!uri) return;
    try {
      var utils = this._windowUtils(bridge);
      utils.removeSheetUsingURIString(uri, utils[level]);
    } catch(e) {
      // The document went away, and its sheets with it.
    }
  },

  // Upstream injectControllerCSS(): the controller sheet (inner controller
  // CSS + host and site rules for this host), then the user's custom sheet.
  _loadSheets: function(bridge, customCSS) {
    if (bridge.sheets) return;
    bridge.sheets = {
      controller: this._addSheet(bridge, this._sheetURI(
        this._modules().controllerSheetCSS(bridge.doc.location.hostname)), "AUTHOR_SHEET"),
      custom: null,
      shadow: null,
    };
    this._setCustomSheet(bridge, customCSS);
  },

  // A player that goes fullscreen inside a shadow root takes its controller in
  // there with it (ui/controller-placement.js), where the sheets above do not
  // apply. A user sheet does; it is loaded the first time a page needs it.
  _loadShadowSheet: function(doc) {
    var bridge = this._bridges.get(doc);
    if (!bridge || !bridge.sheets || bridge.sheets.shadow) return;
    if (!doc.fullscreenElement || !doc.fullscreenElement.shadowRoot) return;
    bridge.sheets.shadow = this._addSheet(bridge, this._sheetURI(
      this._modules().shadowSheetCSS()), "USER_SHEET");
  },

  // A frame VSC is never injected into, but that its embedder can read — blob:,
  // and data:, which inherits its embedder's origin in Goanna — is served by
  // that embedder: its page scripts find the media in there and attach the
  // controllers (MediaObserver.unmanagedFrameDocument, which names the same
  // schemes). Upstream's controllers bring their CSS along in their shadow
  // root. Here the frame gets the embedder's own sheets, and a bridge of its
  // own so that they follow every later change.
  _adoptFrame: function(doc) {
    var root = doc.documentElement;
    if (!root || this._bridges.has(doc)) return;
    if (/^(https?|file|about):$/.test(doc.location.protocol)) return;

    var win = doc.defaultView;
    var owner = this._bridges.get(win.parent.document);
    if (!owner || !owner.sheets) return;
    if (!owner.doc.nodePrincipal.subsumesConsideringDomain(doc.nodePrincipal)) return;

    var bridge = {
      doc: doc,
      win: win,
      root: root,
      adopted: true,
      active: true,
      disabledForDocument: false,
    };
    this._bridges.set(doc, bridge);
    var sheets = owner.sheets;
    bridge.sheets = {
      controller: sheets.controller && this._addSheet(bridge, sheets.controller, "AUTHOR_SHEET"),
      custom: sheets.custom && this._addSheet(bridge, sheets.custom, "AUTHOR_SHEET"),
      shadow: null,
    };
    this._adoptFramesOf(bridge);
  },

  // Frames that finished loading before their embedder had its sheets; later
  // ones are adopted as they load (_openDocument).
  _adoptFramesOf: function(owner) {
    var frames = owner.win.frames;
    for (var i = 0; i < frames.length; i++) {
      this._adoptFrame(frames[i].document);
    }
  },

  // Upstream setupCSSLiveUpdates(): replace the custom sheet. A newly loaded
  // sheet comes after the controller sheet, keeping the cascade order.
  _setCustomSheet: function(bridge, customCSS) {
    if (!bridge.sheets) return;
    this._removeSheet(bridge, bridge.sheets.custom, "AUTHOR_SHEET");
    bridge.sheets.custom = null;
    var css = this._modules().customSheetCSS(customCSS);
    if (css) {
      bridge.sheets.custom = this._addSheet(bridge, this._sheetURI(css), "AUTHOR_SHEET");
    }
  },

  _removeSheets: function(bridge) {
    if (!bridge.sheets) return;
    this._removeSheet(bridge, bridge.sheets.controller, "AUTHOR_SHEET");
    this._removeSheet(bridge, bridge.sheets.custom, "AUTHOR_SHEET");
    this._removeSheet(bridge, bridge.sheets.shadow, "USER_SHEET");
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

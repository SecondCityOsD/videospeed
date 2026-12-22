# Video Speed Controller — Pale Moon / UXP Port

XUL overlay port of [igrigorik/videospeed](https://github.com/igrigorik/videospeed)
**0.12.0** (Chrome MV3) for Pale Moon / Basilisk. Goal: upstream's exact
behavior, every edge case, adapted only where UXP requires it.

- **Repo:** <https://github.com/SecondCityOsD/videospeed> (branch `main`)
- **Project root (Windows):** `D:\Vibe coding\videospeed-uxp0.12.0`
- **Upstream checkout:** `D:\Vibe coding\videospeed-0.12.0` (sibling folder;
  every tool takes it from `upstreamRoot` in `tools/upstream-tests/lib.mjs`,
  override `VSC_UPSTREAM`)
- **Extension ID:** `videospeed-uxp@secondcityosd` — version in `install.rdf`
- **Targets:** Pale Moon 28.0–35.*, Basilisk 52.0–56.*. Single process (UXP
  has no e10s): no frame scripts, no message manager.
- Restart required to install/update (non-bootstrapped XUL overlay).

## Layout

```
install.rdf, chrome.manifest        # metadata; content/skin/resource registration
defaults/preferences/prefs.js       # pref defaults = upstream DEFAULT_SETTINGS
build-xpi.ps1, build.sh             # XPI builders (same rules)
chrome/
  content/overlay.xul, overlay.js   # toolbar button + panel; chrome-side bridge
  content/popup/                    # XUL toolbar panel (tracks upstream popup)
  content/options/                  # upstream's settings page as XUL (generated)
    chrome-storage.js               #   fork-native chrome.storage shim
  modules/VSCPrefs.jsm              # prefs: read/write/observe, migrations
  skin/classic/                     # icons, toolbar CSS
src/                                # page scripts (resource://videospeed/)
tools/
  port-upstream.mjs                 # upstream → fork generator + check
  syntax-floor.mjs                  # finds syntax/APIs newer than Pale Moon 28
  diff-upstream.mjs                 # differential fuzz of the pure engines
  upstream-tests/                   # test harnesses (see Testing)
  browser-test/                     # the XPI in real Pale Moon / Basilisk
```

`src/` mirrors upstream's `src/` file for file, minus what the fork replaces:
`background.js` (→ `VSCPrefs.migrate()` + `overlay.js` icon), `entries/
content-bridge.js` (→ `overlay.js` bridge), `entries/inject-entry.js` (→
`overlay.js` `_contentScripts`, same order), `ui/popup/` (→ XUL popup),
`ui/vsc-controller-element.js` (a comment only), `styles/inject.css` (folded
into `styles/controller-css-defaults.js`). Three files are the fork's own:
`content/restart.js`, `core/rate-watch.js` and `ui/controller-placement.js`.

## How the code is produced

**Generated, never hand-edited:** every `src/**` file except the
fork-native ones below, plus `chrome/content/options/{options.xul,options.css,
options.js,row-renderer.js}`. `tools/port-upstream.mjs` holds a registry:
upstream path → exact-match edits (each asserted to match once, or `count`
times for `{every}`), optional `dest`, IIFE wrap (`wrap: false` for HTML/CSS,
`wrapNote` for the comment). Every adaptation is commented `UXP:` in the
output. Upstream's pure ES modules (`utils/key-maps.js`, `messages.js`,
`site-pattern.js`, `runtime-settings.js`) become classic scripts that publish
their exports on `window.VSC`; modules that import them destructure
`window.VSC` instead.

```sh
node tools/port-upstream.mjs            # check all: ok / native / differs
node tools/port-upstream.mjs --write    # regenerate (optionally list files)
```

The generator runs `syntax-floor.mjs` on every script (`FLOOR <file>`) and does
not write one that fails, so upstream code that needs lowering shows up by
itself.

**Fork-native:** `src/content/restart.js` (see Replaced documents),
`src/core/rate-watch.js` (see Late `ratechange` events),
`src/ui/controller-placement.js` (see Controller placement),
`src/ui/shadow-dom.js` (plain-DOM controller instead of a shadow root),
`src/styles/controller-css-defaults.js` (upstream inject.css +
site CSS with `:has()` lists split, the inner controller CSS, `stripCSSImports()`
and the sheet builders overlay.js uses), everything in `chrome/` except the
generated options files.

To follow a new upstream release: point `upstreamRoot` at the new checkout, run
the check, fix each edit that no longer matches and each `FLOOR` finding, add
new page scripts to `overlay.js` `_contentScripts`, regenerate, run all tests.
The check cannot see fork-added code that calls something upstream removed (the
page-navigation rescan in `inject.js` did): re-read every edit that adds code.

## Architecture

**Injection (`overlay.js`).** On every frame's `DOMContentLoaded`, or on the
first `loadeddata` of a player in a document still loading, for
http/https/file documents (Meet/Hangouts excluded, as upstream's
`exclude_matches`; `about:` documents never — upstream's bridge aborts them):
read storage (`VSCPrefs.getStored()`); if upstream's
`resolveRuntimeSettings(stored, href, ancestorOrigins)` returns null (`enabled`
false, or the first matching rule of `selectSiteRules(stored)` disables the URL
or an embedding site), inject nothing. Otherwise register a bridge (chrome-side
`WeakMap` doc → `{root, ancestorOrigins, active, disabledForDocument}`) and
run the page scripts with `Services.scriptloader.loadSubScript(url,
win.wrappedJSObject)`: page code with the page's principal, as a `<script src>`
would be, but no element, no network load (Stop or leaving the page used to
abort some of them, "failed to load") and no CSP. The first script that throws
(a page with a `window.VSC` of its own) ends it with one console message. Both
sides talk on `bridge.root` (the `<html>` at injection) for the document's life,
as upstream's bridge and page scripts capture it once.

**Embedding sites.** Goanna has no `location.ancestorOrigins`;
`overlay._ancestorOrigins()` builds Chrome's list from the parent windows'
principals: origins only, nearest first, `"null"` for everything without a web
origin (sandboxed, `file:` — as Blink's `SecurityOrigin::ToString`). It reads
`originNoSuffix` for http(s) principals only: that getter throws for a `file:`
path with `^` in it.

**Frames without scripts.** Upstream's page script also scans the same-origin
frames no VSC instance runs in (`MediaObserver.unmanagedFrameDocument`). In the
fork a missing instance in an http/https/file/about: frame means "switched
off", so only the others count: `blob:`, and `data:`, which inherits its
embedder's origin in Goanna. `overlay._adoptFrame()` covers the same schemes
(`bridge.mjs` holds the two lists together): it gives such a frame the
embedder's sheets and an `adopted` bridge, which follows custom-CSS changes and
disabling but is never sent an event. The embedder's `EventManager` listens for
keys in such a frame once a player in it gets a controller
(`observeFrameDocument`).

**Starting on slow pages.** Upstream starts at the window's `load` and then
waits for `requestIdleCallback`, which on busy pages comes late or never. In
the fork `DomUtils.initializeWhenReady` waits `START_LIMIT_MS` (2 s) for `load`
at most, and `DomUtils.whenIdle` races every idle wait with `IDLE_LIMIT_MS`
(0.5 s), so a page's broken polyfill cannot hold VSC back either. Timers are not
enough for that: on pages that keep many of them busy (ted.com, nytimes.com)
Goanna runs a page's `setTimeout` up to 15 s late and its idle callbacks up to
34 s late, while animation frames stay on time. `DomUtils.after(ms, callback)`
is a timeout that also watches the clock from animation frames.

**Upstream modules in chrome.** `overlay._modules()` loads `utils/key-maps.js`,
`messages.js`, `site-pattern.js`, `runtime-settings.js` and
`styles/controller-css-defaults.js` once with
`Services.scriptloader.loadSubScript(url, {window: {}}, "UTF-8")`; their exports
land on `scope.window.VSC`. Every bridge decision and payload comes from them,
as upstream's bridge imports the same modules.

**Replaced documents.** `document.open()`/`write()` (e.g. the VORAPIS V3
YouTube layout, sling.com) gives the document a new root and a second
`DOMContentLoaded`. UXP keeps the window, so `window.VSC` is still there, but
drops every event listener on the window, the document and its elements. The
overlay injects again when the event arrives with a new root, unless the
document was disabled while open; `content/restart.js`, the first page script,
then takes the previous run down (its modules skip what is already defined).

**Controller sheets.** Upstream's CSS is out of the page's reach (manifest CSS,
adopted stylesheets). The fork's counterpart: when a page goes active, the
overlay attaches author sheets through `nsIDOMWindowUtils.loadSheetUsingURIString`
(`data:` URIs; as Firefox's WebExtensions did for content-script CSS) — not
DOM nodes, so a page cannot remove, block or disable them (VORAPIS V3 sweeps
every `<style>` on YouTube, which left the controller unstyled and under the
video), and page CSP does not apply. In cascade order:
`controllerSheetCSS(hostname)` (inner controller CSS + upstream's host/site
rules run through a verbatim copy of `preprocessDomainCSS`) and
`customSheetCSS(customCSS)` (`@import` stripped), both from
`controller-css-defaults.js` loaded chrome-side (above) — the text never comes
from the page. The custom sheet is swapped when a relayed change carries
`customCSS`; all are removed on disable and before a re-opened document is
injected again. A third one, `shadowSheetCSS()`, comes in only when something
inside a shadow root goes fullscreen: author sheets stop at a shadow root, user
sheets do not. An `!important` in a user sheet beats an inline one, so that
sheet has none on the sizes the controller sets inline, and it selects only
`.vsc-shadowed` hosts. Page-side `injectControllerCSS`/`setupCSSLiveUpdates` are
no-ops; the page adds no `<style>` at all.

**Settings bridge** — upstream's content-bridge protocol and settings contract
(`../videospeed-0.12.0/docs/settings-trust-boundary.md`), CustomEvents on
`document.documentElement`, chrome listeners added with `wantsUntrusted`,
payloads via `cloneInto`:

| Event | Direction | Notes |
|---|---|---|
| `VSC_REQUEST_SETTINGS` | page → chrome | answered once with `VSC_SETTINGS_READY` |
| `VSC_SETTINGS_READY` | chrome → page | `{settings}` or exactly `{abort: true}`; `settings` = `resolveRuntimeSettings(getStored(), href, ancestorOrigins)`: `initialSpeed` (first matching rule's speed, else the remembered speed while `rememberSpeed` is on, else null) + the nine runtime preferences. No hostname, no raw storage |
| `VSC_WRITE_STORAGE` | page → chrome | only while the bridge is active and stored `rememberSpeed` is on; `lastSpeed` through `normalizeRememberedSpeed` (0.07–16, 2 decimals), else ignored |
| `VSC_STORAGE_CHANGED` | chrome → page | `preferenceChanges(before, after)` = `{key: {newValue}}` for runtime preferences whose canonical value changed; prefs notify per key, so one relay per batch (`setTimeout` 0) against the last relayed storage |
| `VSC_MESSAGE` | chrome → page | popup commands rebuilt by `readCommand` (unknown, malformed and `VSC_TEARDOWN` dropped); `VSC_TEARDOWN` on disable |

Any `enabled` change makes open documents reload-only; disabling tears them
down. Popup commands go to every active bridge in every frame of the selected
tab. `popup.xul` loads `utils/messages.js` for `MESSAGE_TYPES`.

**Page scripts** run upstream's 0.12 engine unchanged: `SpeedArbiter` (pure
transitions), `IntentClassifier`, `SpeedArbitration` (echo tokens, authority
epochs, fight budget), `ControllerVisibility`. Contracts:
`../videospeed-0.12.0/docs/speed-arbitration.md`, `controller-visibility.md`
and `media-discovery.md`.

**Late `ratechange` events (`core/rate-watch.js`).** The classifier takes a
site's change for the user's choice when it follows a click or the site's speed
key within 300 ms, and measures that by the event. Goanna delivers media events
up to 0.85 s late on busy pages (ted.com, youtube.com), so choices were undone.
`RateWatch` looks at the rate on animation frames during those 300 ms, and
`handleRateChange` passes the time it saw the change as `changedAt`. Seek and
media-reset evidence is still measured by the event's own time: those events are
late as well.

**Controller.** Upstream's unregistered `<vsc-controller class="vsc-controller">`
host, built as plain DOM (`shadow-dom.js`); `.vsc-controller-inner` stands in
for the shadow root and carries the visibility rules (the `data-vsc-visibility`
attribute), because `.vsc-ctrl`'s display is locked inline with `!important`.
Its CSS comes from the controller sheets above. Drag starts on the speed badge
only (mousedown + document capture). UXP stops document sheets at a shadow
boundary (`ShadowStyleManager`), so a controller whose place would be inside a
page's shadow root goes to `<body>` instead, as does one under a transformed or
zoomed ancestor; upstream's `hostCSS` option is accepted and unused.

**Controller placement (`controller-placement.js`).** Upstream computes the
place once, from `video.offsetParent`. The fork measures from the host itself
and keeps following the video: at once on scroll, resize and fullscreen
changes, every 0.5 s for everything else; one tracker (listeners + timer) per
window, only while it has controllers. A controller next to its video gets the
offset on `.vsc-ctrl`, on top of what the user dragged; one in `<body>` is
`position: fixed` over the video. In fullscreen that one moves into the
fullscreen element (its shadow root, if it has one) and is `position: absolute`
there: `fixed` can belong to a transformed ancestor (twitch.tv), and is then
drawn underneath. Hosts a site rule makes `position: relative` are left where they are.
Hidden while the video is scrolled out of a scrolling box. One that was hidden
with its video comes back within 0.5 s of the video; upstream looks again only
when a `style` or `class` attribute changes. A controller the
page removes is put back, up to 5 times in a row; the keys work without it.

**Settings page.** `chrome://videospeed/content/options/options.xul`, opened
in a tab (`em:optionsType` 3; the popup uses `switchToTabHavingURI`, like
`openOptionsPage()`), chrome-privileged. A XUL document generated from
upstream's `options.html`: upstream's markup as XHTML inside the XUL `window`,
in `#vsc-viewport` (scrolling viewport, canvas background, `medium` font,
selectable text) › `#vsc-html` › `#vsc-body`, which take upstream's `html` /
`body` rules — so it looks and behaves like the HTML page. In a XUL document
`document.createElement()` makes XUL elements and `document.body` is null:
the scripts use `createHTMLElement()` (row-renderer.js) and `pageBody()`;
`innerHTML` parses as XML (the CSS highlighter falls back to plain text).
Loads `resource://videospeed/` modules
plus `chrome-storage.js`, which gives upstream's unchanged storage-manager /
settings a `chrome.storage` over the prefs: `get` sees only user-set prefs,
absent keys take the caller's defaults, results are copies; keys without a pref
are ignored; `remove`/`clear` drop user values (`resetAll()`); one `onChanged`
event per call. Site rules shown = `selectSiteRules(storage)`, as the bridge
enforces them.

**Popup.** XUL `<panel>` with an `<iframe>` (`popup.xul`). The panel keeps the
document, so `overlay.onPanelShown` posts `VSC_PANEL_SHOWN` and the popup
re-reads labels and the enabled state each time (upstream's popup is a fresh
page). The overlay alone sets the toolbar icon.

## Conventions and gotchas

- **IIFE per module.** Each `src/**` file is its own classic script in page
  scope, so the generator wraps it in a strict-mode IIFE after the header
  comment (body not re-indented). Cross-module access only via `window.VSC.*`.
  Page globals must stay exactly upstream's: `VSC`, `VSC_controller`,
  `vscDebugHelper` (0.11.2 dropped `VSC_settings`; `classic-load.mjs`
  enforces it).
- **Syntax floor** for `src/` and the options page (Pale Moon 28+), checked by
  `node tools/syntax-floor.mjs`: no `?.`, `??`, `??=`/`||=`/`&&=`, class
  fields, `catch {}`, ES modules, `globalThis`, `Promise.prototype.finally`,
  `Object.fromEntries` (a module-local `fromEntries` helper), `Object.hasOwn`
  (`Object.prototype.hasOwnProperty.call`). Use `(x != null) ? x : y`.
  Wait for idle time through `DomUtils.whenIdle` only, and use
  `DomUtils.after` for a timeout that something visible depends on.
  `chrome/**` hand-written code is ES5-style.
- **`:has()` selector lists** drop the whole rule on engines without `:has()`
  — split them (controller CSS) or use classes (options page).
- **No Constructable Stylesheets / adoptedStyleSheets** on UXP. **Shadow DOM**
  is on by default only since Pale Moon 32.1: pages may use it (players in
  shadow roots must work), the fork's controller must not.
- **HTML inside a XUL window:** an HTML element laid out as a XUL box child
  grows to its full content height, so `overflow: auto` on it never scrolls.
  `options.xul`'s `#vsc-viewport` is `position: fixed` with all four edges at
  0 instead (and focused on load for keyboard scrolling).
- **Stylesheet `!important` beats normal inline styles**: the controller's
  `top`/`left` rules must not be `!important` (drag writes them inline).
- **Pref types:** read through `VSCPrefs.getAll()` / `getStored()` / typed
  getters, never `getStringPref`. libpref clears a user value when it is set
  to the default — a pref whose saved values must survive needs a default no
  save can produce (see `siteRules`).
- **`build-xpi.ps1`** writes forward-slash ZIP entries (.NET `ZipArchive`);
  `Compress-Archive` breaks chrome registration. Both builders fail unless
  `overlay.js` `_contentScripts` lists exactly the `.js` files under `src/`.
- **`core.autocrlf=true`** on this checkout; `.gitattributes` keeps `*.sh` LF.
  Scripts that parse repo files must accept `\r\n`.
- **Bash tool heredocs** turn `\\` into `\`: write text with backslashes via
  Edit/Write.

## Prefs (`extensions.videospeed.*`)

bool `enabled`, `rememberSpeed`, `exclusiveKeys`, `audioBoolean`,
`startHidden`; int `controllerButtonSize`, `logLevel`, `schemaVersion`,
`toolbarbuttonVersion` (overlay bookkeeping); char `lastSpeed`,
`controllerOpacity` (floats; `"null"` = stored null), `customCSS`, `blacklist`
(legacy), `keyBindings`, `siteRules` (JSON). `getStored()` = user-set prefs
only, as `chrome.storage.sync.get(null)` sees storage. `siteRules` defaults to
`""` = absent, so `selectSiteRules` picks a user-set `blacklist` (read in place
as disabled rules, never converted; the options page saves it as `siteRules` on
the next save), else `DEFAULT_SITE_RULES`; a saved list is never `""`, so
libpref keeps every one, the default rules and `[]` included.
`VSCPrefs.migrate()` runs once per session: removes upstream's deprecated keys,
migrates v1 key bindings to v2 (`event.code`) using `src/utils/key-maps.js`.

## Testing

No tsc/ESLint in this repo: verify with `node --check` (parse
`VSCPrefs.jsm` via `vm.Script`; node rejects the extension) and the harnesses
below. Run dir + `node_modules` of upstream's suite live outside the repo (`VSC_TEST_RUN_DIR`,
default `%TEMP%\vsc-uxp-upstream-tests`); `sync.mjs` prints the pinned
`npm install` (vitest 4.1.10, jsdom 30.0.1, `--ignore-scripts`) if missing —
never install anything else without asking. In the run dir only, `sync.mjs`
turns the four pure modules back into ES modules (imports of the modules
before them, named exports read from `window.VSC`) so upstream's unit tests
can import them.

| Command | What |
|---|---|
| `node tools/upstream-tests/sync.mjs` then `npx vitest run --reporter=json --outputFile=x.json` in the run dir | upstream's suite on the fork; 679 pass / 26 by-design failures + 2 test files that cannot load (`content-bridge.test.js`: the bridge is overlay.js; `github-release.test.js`: upstream's release script). The 26: real shadow DOM ×18 (controls 10, drag-and-reset 4, wheel-shortcut 3, action-handler 1), adoptedStyleSheets / page-side CSS injection ×5 (inject), inject.css file ×1 (controller-css), controller in `<body>` instead of the page's shadow root ×1 (nytimes-handler), frames where VSC is off ×1 (deep-scan) |
| `node tools/upstream-tests/compare.mjs a.json b.json` | per-test fixes/regressions |
| `classic-load.mjs` | scripts as classic scripts in one window: load errors, global leaks |
| `smoke.mjs` | real boot on a playable video: shortcuts, R/G, V, popup messages, wheel, drag, teardown, custom CSS; players in shadow roots, frames, page navigation, Instagram/NYT, an engine without newer web APIs |
| `css-matrix.mjs` | 40 visibility states rendered vs `ControllerVisibility.isVisible()` |
| `bridge.mjs` | real `overlay.js` + `VSCPrefs.jsm` on simulated XPCOM (`xpcom.mjs`): settings contract, site rules, embedding sites, relays, frames, sheets, wheel shortcuts, migrations |
| `options.mjs` | real settings page + shim + prefs, key and wheel recording |
| `popup.mjs` | real popup.xul (its scripts in order) / popup.js |
| `node tools/diff-upstream.mjs` | arbiter/classifier/arbitration/visibility vs upstream, seeded traces |
| `node tools/syntax-floor.mjs` | every shipped script within Pale Moon 28's JavaScript |
| `node tools/browser-test/run.mjs` | the XPI in the installed Pale Moon and Basilisk, see below |

**Real browsers (`tools/browser-test/`).** `run.mjs` starts the browser with a
throwaway profile holding the XPI and a driver add-on (`driver.js`), serves
`pages.mjs` from three local origins, and drives the pages with trusted key,
mouse and wheel events; the user's own profile is never touched.

```sh
VSC_BROWSER_TEST_DIR=<scratch dir> node tools/browser-test/run.mjs \
  --browser=palemoon|basilisk|all --scenario=matrix.js --only=<name part> --xpi=<file>
```

Without `--xpi` it builds one. Scenarios: `basics.js`, `matrix.js` (shadow
roots, frames, layouts, slow, fullscreen, dynamic, navigation, tabs and
hostile pages), `settings-ui.js` (settings page and toolbar panel),
`stress.js`, `leaks.js`, and `sites.js` (real sites over the network; results
change with the sites). Up to three runs go side by side with their own
`--port` and directory; only one of them may be a fullscreen test, which needs
the foreground. `mutate.mjs --xpi=<file>` plants 40 bugs one by one and expects
each to be caught; `--lane=1/3 --port=<n>` splits that over three runs.

Basilisk 2026.12.20 crashes when a page reads a CSS custom property that is not
set (`getComputedStyle(el).getPropertyValue('--x')`), with or without VSC;
nytimes.com does. A run that ends with "NO REPORT" there may be that.

Mutation-test new checks (plant the bug, see the check fail). Build test XPIs
with `-OutDir` into a scratch folder.

## Release

1. Bump `em:version` in `install.rdf` and `update.rdf`; point both
   `updateLink`s in `update.rdf` at the new release asset. Add a
   `CHANGELOG.md` section — short, gorhill (uBlock Origin) style: "Fixes /
   changes", "Closed as fixed", "Commits history since last version".
2. Port check clean, all harnesses green, suite without regressions.
3. `.\build-xpi.ps1` → `videospeed-uxp-<version>.xpi` in the root (`*.xpi` is
   gitignored); older release XPIs stay untouched.
4. Commit on `main` as `SecondCityOsD <sinfulosd@tutanota.com>`
   (`git -c user.name=… -c user.email=…`); push and publish the GitHub release
   only when asked.
5. GitHub release: tag `videospeed<version>`, title "Video Speed Controller
   <version>", the CHANGELOG section as notes, the XPI as asset. Installed
   copies read `update.rdf` from raw `main` (`em:updateURL`), so the release
   asset must exist before or with the push that changes `update.rdf`.

## Deliberate differences from upstream

- Disabled sites get no page scripts at all (upstream injects, then its bridge
  answers `{abort: true}`).
- The page's `window.VSC` also carries the bridge-only exports of
  `runtime-settings.js`, `site-pattern.js` and `messages.js`
  (`resolveRuntimeSettings`, `matchSiteRule`, `selectSiteRules`,
  `preferenceChanges`, `readCommand`, …), which upstream's page bundle leaves
  out: pure code; the page is never sent the data they work on.
- Preference changes that land together reach the page as one
  `VSC_STORAGE_CHANGED` (one per `chrome.storage` call upstream).
- Plain-DOM controller; custom CSS can reach its inner parts.
- The controller of a player inside a page's shadow root sits in `<body>`, and
  in the shadow root while that is fullscreen, where site rules and the user's
  custom CSS do not reach it.
- The controller follows its video and is put back when the page removes it.
- Starting does not wait for `load` or an idle moment longer than 2 s and 0.5 s.
- The badge shows 0.25 or 5 where the engine stops there (Goanna's own limits;
  VSC's are 0.07 and 16).
- A remembered speed that is stored already is not stored again.
- A speed picked with the site's own key or menu counts by when it changed, not
  by when its event arrives.
- Settings page: opacity, button size and shortcut values are checked before
  saving; a failed save keeps the unsaved mark, Restore and Import leave none;
  a key two shortcuts share is pointed out; a shortcut without a key reads
  "none" (upstream: "null").
- A disabled or `about:` frame is never served from the page around it
  (upstream's own script marks those frames, so it leaves them alone, too).
- Page navigation without a load (History API calls, `popstate`, `hashchange`)
  triggers a rescan when the URL changes.
- `controllerButtonSize` is an integer pref (fractions round down).
- `chrome.storage.sync` quotas are not emulated (the options page keeps its own
  8 KB custom-CSS guard).
- Fixed instead of ported: `window.VSC.inIframe()` (undefined upstream; fork
  uses `DomUtils.inIframe`), the `:root:root` Drive-embed rule (never matched
  upstream).

**Upstream bugs ported verbatim** (parity; candidates for upstream reports):
`IntentClassifier.clearTemporaryHoldsForMedia` compares owner entries to the
media element; the options page's focus/blur listeners never fire for a field
(not capturing); the options FAQ's "remember speed" answer contradicted
`settings.load()` (corrected in the fork's text).

## Verify in real Pale Moon

Confirmed by the user in Pale Moon (2026-11-13): the controller sheets attach
and style the controller, also on VORAPIS V3 YouTube pages; the settings
handshake works (chrome listeners added with `wantsUntrusted` receive page
CustomEvents); keyboard shortcuts work; the options page (then HTML) opens in
a tab.

Confirmed by `tools/browser-test/` in Pale Moon 35.1.0 and Basilisk 52.9
(2026-12): popup commands in embedded players, the chrome-side module load and
the batched relay, site rules on embedding sites, `blob:` / `data:` frames,
players in shadow roots, recording and using wheel shortcuts, the settings page
(scrolling, FAQ links, import, export, number fields) and the toolbar panel.

Still unverified: Pale Moon 28–34 and Basilisk before 52.9 (only the syntax
floor covers them), and the look of both panels in other themes.

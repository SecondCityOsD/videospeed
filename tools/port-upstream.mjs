// Regenerate or check the fork's ported src/ modules from upstream sources.
//
// Every module ported from upstream is recorded below as: upstream file +
// exact-match edits + an IIFE wrap (see CLAUDE.md, "Every src/** module is
// wrapped in a strict-mode IIFE"). That makes each UXP adaptation explicit:
//
//   node tools/port-upstream.mjs            # check: regenerate in memory and
//                                           # fail if any fork file differs
//   node tools/port-upstream.mjs --write    # rewrite the fork files
//   node tools/port-upstream.mjs --upstream ../videospeed-<version>/src
//                                           # dry-run against a newer upstream
//   node tools/port-upstream.mjs core/arbiter.js   # limit to some files
//
// Every edit's `from` text must occur exactly once in the upstream file, so on
// the next upstream upgrade the failures are that file's porting to-do list.
// An edit is either [from, to] (replace that exact text) or
// { from, through, to } (replace the span from the start of `from` to the end
// of `through`, each matching exactly once — for whole blocks whose body would
// be error-prone to transcribe) or { every, to, count } (replace every
// occurrence of `every`, which must occur exactly `count` times — for a
// repeated idiom). Edits apply in order, each to the result of the previous.
// A generated script must also pass syntax-floor.mjs: upstream syntax that
// Pale Moon 28 cannot parse is reported until an edit rewrites it.
// Default upstream tree: upstreamRoot in upstream-tests/lib.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { floorViolations } from './syntax-floor.mjs';
import { upstreamRoot } from './upstream-tests/lib.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PAGE_WRAP_NOTE = `// UXP: the fork runs every module as its own classic script in page scope;
// upstream gets one esbuild IIFE around the whole bundle. This wrapper keeps
// top-level bindings out of the page's global lexical scope, where a site
// script declaring the same name would throw a redeclaration SyntaxError.`;
const OPTIONS_WRAP_NOTE = `// UXP: upstream bundles the options page into one esbuild IIFE; the fork loads
// its modules as separate classic <script>s. This wrapper keeps top-level
// bindings out of the shared global scope, where two files declaring the same
// name (row-renderer's createRow and options.js's copy of it) would collide.`;
const iifeOpen = (note) => `${note}
(function () {
'use strict';

`;
const IIFE_CLOSE = `
})();
`;
const DEFAULT_ANCHOR = 'window.VSC = window.VSC || {};';

// ---------------------------------------------------------------------------
// Registry: upstream-relative path → { anchor?, edits: [edit, ...], dest?, wrap? }
//   dest — fork path relative to the repository root (default: src/<path>)
//   wrap — false for files that get no IIFE (HTML, CSS)
//   wrapNote — the comment above the IIFE (default: PAGE_WRAP_NOTE)
// ---------------------------------------------------------------------------
const PORTS = {
  'core/arbiter.js': {
    edits: [
      ['    warQuiet: warQuiet ?? true,', '    warQuiet: (warQuiet != null) ? warQuiet : true,'],
      [
        '    rearmBudget: rearmBudget ?? DEFAULT_REARM_BUDGET,',
        '    rearmBudget: (rearmBudget != null) ? rearmBudget : DEFAULT_REARM_BUDGET,',
      ],
      [
        '  const maxFight = options.maxFight ?? DEFAULT_MAX_FIGHT;',
        '  const maxFight = (options.maxFight != null) ? options.maxFight : DEFAULT_MAX_FIGHT;',
      ],
    ],
  },

  'core/controller-visibility.js': {
    edits: [
      [
        `class ControllerVisibility {
  static OVERRIDES = Object.freeze({
    AUTO: 'auto',
    SHOW: 'show',
    HIDE: 'hide',
  });

  static FLASH = Object.freeze({
    NONE: 'none',
    TIMED_ARMED: 'timed-armed',
    TIMED_DUE: 'timed-due',
  });

  static EVENTS = Object.freeze({
    TOGGLE: 'TOGGLE',
    FLASH_REQUEST: 'FLASH_REQUEST',
    TIMER_TICK: 'TIMER_TICK',
    FLASH_EXPIRE: 'FLASH_EXPIRE',
    AUTOMATIC_HIDE: 'AUTOMATIC_HIDE',
    AUTOMATIC_SHOW: 'AUTOMATIC_SHOW',
    SET_SITE_AUTOHIDE: 'SET_SITE_AUTOHIDE',
    SET_SOURCE_AVAILABLE: 'SET_SOURCE_AVAILABLE',
    SET_HOST_HIDDEN: 'SET_HOST_HIDDEN',
    SET_START_HIDDEN: 'SET_START_HIDDEN',
    RELEASE: 'RELEASE',
  });

`,
        `class ControllerVisibility {
`,
      ],
      [
        `  static allowsFlash(input) {
    return (
      input?.attached !== false && this.normalizeOverride(input?.override) !== this.OVERRIDES.HIDE
    );
  }`,
        `  static allowsFlash(input) {
    const value = (input != null) ? input : {};
    return (
      value.attached !== false && this.normalizeOverride(value.override) !== this.OVERRIDES.HIDE
    );
  }`,
      ],
      [
        `window.VSC.ControllerVisibility = ControllerVisibility;`,
        `// UXP: static class fields are below the Pale Moon syntax floor.
ControllerVisibility.OVERRIDES = Object.freeze({
  AUTO: 'auto',
  SHOW: 'show',
  HIDE: 'hide',
});

ControllerVisibility.FLASH = Object.freeze({
  NONE: 'none',
  TIMED_ARMED: 'timed-armed',
  TIMED_DUE: 'timed-due',
});

ControllerVisibility.EVENTS = Object.freeze({
  TOGGLE: 'TOGGLE',
  FLASH_REQUEST: 'FLASH_REQUEST',
  TIMER_TICK: 'TIMER_TICK',
  FLASH_EXPIRE: 'FLASH_EXPIRE',
  AUTOMATIC_HIDE: 'AUTOMATIC_HIDE',
  AUTOMATIC_SHOW: 'AUTOMATIC_SHOW',
  SET_SITE_AUTOHIDE: 'SET_SITE_AUTOHIDE',
  SET_SOURCE_AVAILABLE: 'SET_SOURCE_AVAILABLE',
  SET_HOST_HIDDEN: 'SET_HOST_HIDDEN',
  SET_START_HIDDEN: 'SET_START_HIDDEN',
  RELEASE: 'RELEASE',
});

window.VSC.ControllerVisibility = ControllerVisibility;`,
      ],
    ],
  },

  'core/intent-classifier.js': {
    edits: [
      [
        '    this.minRate = options.minRate ?? 0.07; // SPEED_LIMITS.MIN',
        '    this.minRate = (options.minRate != null) ? options.minRate : 0.07; // SPEED_LIMITS.MIN',
      ],
      [
        `   * @param {Object} ctx - { media?, timeStamp }
   * @returns {{clickInWindow: boolean, strong: boolean}}
   * @private
   */
  intentEvidence(ctx) {
    const withinWindow = (ts) =>
      ts > 0 && ctx.timeStamp - ts >= 0 && ctx.timeStamp - ts < USER_GESTURE_WINDOW_MS;
`,
        `   * @param {Object} ctx - { media?, timeStamp, changedAt? }
   * @returns {{clickInWindow: boolean, strong: boolean}}
   * @private
   */
  intentEvidence(ctx) {
    // UXP: the event can come long after the change (core/rate-watch.js). Only
    // the gesture is measured against the change itself: seeks and media
    // resets are known by their own, equally late, events.
    const at = (ctx.changedAt != null) ? ctx.changedAt : ctx.timeStamp;
    const withinWindow = (ts) => ts > 0 && at - ts >= 0 && at - ts < USER_GESTURE_WINDOW_MS;
`,
      ],
      [
        '      this.spaceHoldMedia ||= this.soleActivePointerMedia();',
        `      if (!this.spaceHoldMedia) {
        this.spaceHoldMedia = this.soleActivePointerMedia();
      }`,
      ],
      ['    const media = entry?.media || null;', '    const media = (entry && entry.media) || null;'],
      [
        '      this.activePointersByMedia.get(entry.media)?.delete(pointerId);',
        `      const ledger = this.activePointersByMedia.get(entry.media);
      if (ledger) {
        ledger.delete(pointerId);
      }`,
      ],
      [
        '        this.activePointersByMedia.get(entry.media)?.clear();',
        `        const ledger = this.activePointersByMedia.get(entry.media);
        if (ledger) {
          ledger.clear();
        }`,
      ],
      ['    if (scoped?.size) {', '    if (scoped && scoped.size) {'],
      [
        '      const downAt = this.pointerOwners.get(id)?.downAt ?? 0;',
        `      const owner = this.pointerOwners.get(id);
      const downAt = (owner && owner.downAt != null) ? owner.downAt : 0;`,
      ],
      [
        `    if (
      (this.activePointersByMedia.get(media)?.size ?? 0) > 0 ||`,
        `    const scoped = this.activePointersByMedia.get(media);
    if (
      (scoped ? scoped.size : 0) > 0 ||`,
      ],
      [
        `      if (!this.isStaleUnresolvedPress(this.pointerOwners.get(id)?.downAt ?? 0, timeStamp)) {`,
        `      const owner = this.pointerOwners.get(id);
      const downAt = (owner && owner.downAt != null) ? owner.downAt : 0;
      if (!this.isStaleUnresolvedPress(downAt, timeStamp)) {`,
      ],
      [
        `      window.VSC.logger?.debug(
        \`Hold-rate \${ctx.rate} without hold evidence: \` +
          \`scoped=\${ctx.media ? (this.activePointersByMedia.get(ctx.media)?.size ?? 0) : 'n/a'} \` +
          \`unresolved=\${this.activePointerIds.size} owners=\${this.pointerOwners.size} \` +
          \`space=\${this.spaceHoldActive}\`
      );`,
        `      if (window.VSC.logger) {
        const scoped = ctx.media ? this.activePointersByMedia.get(ctx.media) : null;
        window.VSC.logger.debug(
          \`Hold-rate \${ctx.rate} without hold evidence: \` +
            \`scoped=\${ctx.media ? (scoped ? scoped.size : 0) : 'n/a'} \` +
            \`unresolved=\${this.activePointerIds.size} owners=\${this.pointerOwners.size} \` +
            \`space=\${this.spaceHoldActive}\`
        );
      }`,
      ],
    ],
  },

  'core/speed-arbitration.js': {
    edits: [
      [
        `    this.eventManager = eventManager;
    this.classifier = new window.VSC.IntentClassifier({`,
        `    this.eventManager = eventManager;
    const siteHandlerManager = window.VSC.siteHandlerManager;
    const siteRules =
      siteHandlerManager != null && siteHandlerManager.getClassifierRules != null
        ? siteHandlerManager.getClassifierRules()
        : undefined;
    this.classifier = new window.VSC.IntentClassifier({`,
      ],
      [
        '        ...(window.VSC.siteHandlerManager?.getClassifierRules?.() || {}),',
        '        ...(siteRules || {}),',
      ],
      [
        '        Number.isFinite(transaction.sourceEvent?.eventPhase) &&',
        `        transaction.sourceEvent != null &&
        Number.isFinite(transaction.sourceEvent.eventPhase) &&`,
      ],
      [
        `   * @param {{suppressRetryEcho?: boolean}} [options]
   */
  onExternalRate(video, event, verdict, { suppressRetryEcho = false } = {}) {`,
        `   * @param {{suppressRetryEcho?: boolean, changedAt?: number}} [options]
   */
  onExternalRate(video, event, verdict, { suppressRetryEcho = false, changedAt } = {}) {`,
      ],
      [
        '      this.classifier.hasStrongIntent({ media: video, timeStamp: event.timeStamp });',
        '      this.classifier.hasStrongIntent({ media: video, timeStamp: event.timeStamp, changedAt });',
      ],
      [
        '        temporaryOverride: conflict?.temporaryOverride ?? false,',
        `        temporaryOverride:
          (conflict && conflict.temporaryOverride != null) ? conflict.temporaryOverride : false,`,
      ],
      [
        '    if (!conflict?.temporaryOverride || this.temporaryReleaseTimers.get(video)) {',
        '    if (!(conflict && conflict.temporaryOverride) || this.temporaryReleaseTimers.get(video)) {',
      ],
      [
        `    if (write) {
      window.VSC.logger.info(
        \`Restoring shared speed \${write.speed} after temporary native override\`
      );
      this.eventManager?.actionHandler?.writeRate(video, write.speed);
      event?.stopImmediatePropagation();
    }
    if (sync) {
      this.eventManager?.actionHandler?.syncIndicator(video, sync.speed);
    }`,
        `    const actionHandler = this.eventManager && this.eventManager.actionHandler;
    if (write) {
      window.VSC.logger.info(
        \`Restoring shared speed \${write.speed} after temporary native override\`
      );
      if (actionHandler) {
        actionHandler.writeRate(video, write.speed);
      }
      if (event) {
        event.stopImmediatePropagation();
      }
    }
    if (sync && actionHandler) {
      actionHandler.syncIndicator(video, sync.speed);
    }`,
      ],
      [
        `    const rawRate = video.playbackRate;
    const { state, conflict } = this.stateFor(video);
    if (suppressRetryEcho) {`,
        `    const rawRate = video.playbackRate;
    const { state, conflict } = this.stateFor(video);
    const actionHandler = this.eventManager && this.eventManager.actionHandler;
    if (suppressRetryEcho) {`,
      ],
      [
        '        this.eventManager?.actionHandler?.syncIndicator(video, sync.speed);',
        `        if (actionHandler) {
          actionHandler.syncIndicator(video, sync.speed);
        }`,
      ],
      [
        `      this.eventManager?.actionHandler?.syncIndicator(video, adopted);
      this.eventManager?.actionHandler?.acknowledgeUserSpeed?.(video);`,
        `      if (actionHandler) {
        actionHandler.syncIndicator(video, adopted);
        if (actionHandler.acknowledgeUserSpeed != null) {
          actionHandler.acknowledgeUserSpeed(video);
        }
      }`,
      ],
      [
        `      this.eventManager?.actionHandler?.writeRate(video, state.desired, {
        suppressEchoPropagation: silent,
      });`,
        `      if (actionHandler) {
        actionHandler.writeRate(video, state.desired, {
          suppressEchoPropagation: silent,
        });
      }`,
      ],
      [
        '    this.eventManager?.actionHandler?.syncIndicator(video, rawRate);',
        `    if (actionHandler) {
      actionHandler.syncIndicator(video, rawRate);
    }`,
      ],
    ],
  },

  'utils/logger.js': {
    edits: [['      if (video.vsc?.controllerId) {', '      if (video.vsc && video.vsc.controllerId) {']],
  },

  'utils/key-maps.js': {
    // Upstream is a pure ES module with no window.VSC line; wrap after the
    // file header instead.
    anchor: `/**
 * Hardcoded mapping for the 9 predefined bindings.`,
    edits: [
      [
        ' * Pure ES module exports — no window/DOM dependencies.',
        ` * UXP: a classic script — the bindings are published on window.VSC at the
 * end of this file instead of being exported as ES module bindings.`,
      ],
      ['export const PREDEFINED_CODE_MAP', 'const PREDEFINED_CODE_MAP'],
      ['export const KEYCODE_TO_CODE', 'const KEYCODE_TO_CODE'],
      ['export function displayKeyFromCode', 'function displayKeyFromCode'],
      ['export function wheelInputFromEvent', 'function wheelInputFromEvent'],
      ['export function matchesWheelInput', 'function matchesWheelInput'],
      ['export function isTouchpadScroll', 'function isTouchpadScroll'],
      [
        `  return ['ctrl', 'alt', 'shift', 'meta'].every(
    (name) => Boolean(binding.modifiers?.[name]) === Boolean(input.modifiers?.[name])
  );`,
        `  const bound = binding.modifiers || {};
  const held = input.modifiers || {};
  return ['ctrl', 'alt', 'shift', 'meta'].every(
    (name) => Boolean(bound[name]) === Boolean(held[name])
  );`,
      ],
      ['export const PREDEFINED_ACTIONS', 'const PREDEFINED_ACTIONS'],
      ['export const DEFAULT_BINDINGS', 'const DEFAULT_BINDINGS'],
      ['export function defaultKeyBindings()', 'function defaultKeyBindings()'],
      [
        `export const BLACKLISTED_CODES = new Set([`,
        `const BLACKLISTED_CODES = new Set([`,
      ],
      [
        `  'ScrollLock',
]);`,
        `  'ScrollLock',
]);

// UXP: stands in for upstream's ES module exports (constants.js and
// runtime-settings.js read these).
window.VSC = window.VSC || {};
window.VSC.PREDEFINED_CODE_MAP = PREDEFINED_CODE_MAP;
window.VSC.KEYCODE_TO_CODE = KEYCODE_TO_CODE;
window.VSC.displayKeyFromCode = displayKeyFromCode;
window.VSC.wheelInputFromEvent = wheelInputFromEvent;
window.VSC.matchesWheelInput = matchesWheelInput;
window.VSC.isTouchpadScroll = isTouchpadScroll;
window.VSC.PREDEFINED_ACTIONS = PREDEFINED_ACTIONS;
window.VSC.DEFAULT_BINDINGS = DEFAULT_BINDINGS;
window.VSC.defaultKeyBindings = defaultKeyBindings;
window.VSC.BLACKLISTED_CODES = BLACKLISTED_CODES;`,
      ],
    ],
  },

  // The three modules below are pure, so overlay.js also loads them into a
  // chrome-side scope and runs the content bridge's half of the settings
  // contract on upstream's own code (docs/settings-trust-boundary.md).
  'utils/messages.js': {
    anchor: 'const MESSAGE_TYPES = Object.freeze({',
    edits: [
      [
        ' * script. Pure ES module, shared by the popup, the bridge, and the page.',
        ` * script. Pure ES module, shared by the popup, the bridge, and the page.
 * UXP: a classic script — the exports are published on window.VSC at the end
 * of this file; overlay.js (the bridge) and popup.xul load it too.`,
      ],
      ['export const MESSAGE_TYPES', 'const MESSAGE_TYPES'],
      ['export function readCommand', 'function readCommand'],
      ['  const type = request?.type;', '  const type = request != null ? request.type : undefined;'],
      [
        "  if (typeof type !== 'string' || !Object.hasOwn(COMMAND_PAYLOADS, type)) {",
        `  // UXP: Object.hasOwn (ES2022) is newer than Pale Moon 28's engine.
  if (
    typeof type !== 'string' ||
    !Object.prototype.hasOwnProperty.call(COMMAND_PAYLOADS, type)
  ) {`,
      ],
      [
        '  const value = request.payload?.[field];',
        '  const value = request.payload != null ? request.payload[field] : undefined;',
      ],
      [
        `    ? { type, payload: { [field]: value } }
    : null;
}`,
        `    ? { type, payload: { [field]: value } }
    : null;
}

// UXP: stands in for upstream's ES module exports.
window.VSC = window.VSC || {};
window.VSC.MESSAGE_TYPES = MESSAGE_TYPES;
window.VSC.readCommand = readCommand;`,
      ],
    ],
  },

  'utils/site-pattern.js': {
    anchor: 'const regStrip = ',
    edits: [
      [
        ' * Pure ES module — no DOM dependencies.',
        ` * Pure ES module — no DOM dependencies.
 * UXP: a classic script — the exports are published on window.VSC at the end
 * of this file.`,
      ],
      ['export const DEFAULT_SITE_RULES', 'const DEFAULT_SITE_RULES'],
      ['    } catch {', '    } catch (e) {'],
      ['export function matchSiteRule', 'function matchSiteRule'],
      [
        "    const regexp = typeof rule?.pattern === 'string' ? compilePattern(rule.pattern) : null;",
        `    const regexp =
      rule != null && typeof rule.pattern === 'string' ? compilePattern(rule.pattern) : null;`,
      ],
      ['export function selectSiteRules', 'function selectSiteRules'],
      [
        `  return DEFAULT_SITE_RULES;
}`,
        `  return DEFAULT_SITE_RULES;
}

// UXP: stands in for upstream's ES module exports.
window.VSC = window.VSC || {};
window.VSC.DEFAULT_SITE_RULES = DEFAULT_SITE_RULES;
window.VSC.matchSiteRule = matchSiteRule;
window.VSC.selectSiteRules = selectSiteRules;`,
      ],
    ],
  },

  'utils/runtime-settings.js': {
    anchor: '// UXP: upstream imports these from key-maps.js and site-pattern.js',
    edits: [
      [
        ` * Pure ES module: no DOM, no chrome.*, no window.VSC. Shared by the bridge
 * (ISOLATED world), the page script (MAIN world), and the options page.`,
        ` * Pure ES module: no DOM, no chrome.*, no window.VSC. Shared by the bridge
 * (ISOLATED world), the page script (MAIN world), and the options page.
 * UXP: a classic script — imports and exports go through window.VSC; the
 * bridge is overlay.js, which loads this file into a chrome-side scope. The
 * page gets the whole module, bridge-only functions included (upstream's
 * page bundle drops them): pure code over data the page is never sent.`,
      ],
      [
        `import { defaultKeyBindings } from './key-maps.js';
import { matchSiteRule, selectSiteRules } from './site-pattern.js';`,
        `// UXP: upstream imports these from key-maps.js and site-pattern.js; the
// fork's classic scripts publish them on window.VSC, loaded before this one.
const { defaultKeyBindings, matchSiteRule, selectSiteRules } = window.VSC;

// UXP: Object.fromEntries (ES2019) is newer than Pale Moon 28's engine. The
// keys passed here are fixed setting and modifier names.
const fromEntries = (entries) => {
  const object = {};
  for (const [key, value] of entries) {
    object[key] = value;
  }
  return object;
};`,
      ],
      { every: 'Object.fromEntries(', to: 'fromEntries(', count: 3 },
      { every: 'export const ', to: 'const ', count: 4 },
      { every: 'export function ', to: 'function ', count: 8 },
      [
        "    .filter((binding) => typeof binding?.action === 'string')",
        "    .filter((binding) => binding != null && typeof binding.action === 'string')",
      ],
      [
        '  return read(source[key]) ?? read(fallback);',
        `  const value = read(source[key]);
  return value != null ? value : read(fallback);`,
      ],
      ['  if (rule?.enabled === false) {', '  if (rule != null && rule.enabled === false) {'],
      [
        '  if (ancestorOrigins.some((origin) => matchSiteRule(rules, origin)?.enabled === false)) {',
        `  const disabledBy = (origin) => {
    const embedderRule = matchSiteRule(rules, origin);
    return embedderRule != null && embedderRule.enabled === false;
  };
  if (ancestorOrigins.some(disabledBy)) {`,
      ],
      [
        '  return { initialSpeed: normalizeSpeed(rule?.speed) ?? remembered, ...preferences };',
        `  const ruleSpeed = normalizeSpeed(rule != null ? rule.speed : undefined);
  return { initialSpeed: ruleSpeed != null ? ruleSpeed : remembered, ...preferences };`,
      ],
      [
        `  return { initialSpeed: normalizeSpeed(received.initialSpeed), ...projectPreferences(received) };
}`,
        `  return { initialSpeed: normalizeSpeed(received.initialSpeed), ...projectPreferences(received) };
}

// UXP: stands in for upstream's ES module exports.
window.VSC = window.VSC || {};
window.VSC.SPEED_LIMITS = SPEED_LIMITS;
window.VSC.DEFAULT_LAST_SPEED = DEFAULT_LAST_SPEED;
window.VSC.LOG_LEVELS = LOG_LEVELS;
window.VSC.normalizeModifiers = normalizeModifiers;
window.VSC.PREFERENCE_DEFAULTS = PREFERENCE_DEFAULTS;
window.VSC.readPreference = readPreference;
window.VSC.projectPreferences = projectPreferences;
window.VSC.preferenceChanges = preferenceChanges;
window.VSC.normalizeSpeed = normalizeSpeed;
window.VSC.normalizeRememberedSpeed = normalizeRememberedSpeed;
window.VSC.resolveRuntimeSettings = resolveRuntimeSettings;
window.VSC.normalizeRuntimeSettings = normalizeRuntimeSettings;`,
      ],
    ],
  },

  'utils/constants.js': {
    edits: [
      {
        from: '// Keyboard identity maps — shared with background.js (service worker context).',
        through: "import { DEFAULT_CONTROLLER_CSS } from '../styles/controller-css-defaults.js';\n\n",
        to: '',
      },
      [
        `window.VSC.Constants = {};
`,
        `window.VSC.Constants = {};

// UXP: upstream imports these from key-maps.js, messages.js,
// runtime-settings.js, site-pattern.js and controller-css-defaults.js; the
// fork's classic scripts publish them on window.VSC, and overlay.js loads all
// of them before this one (the bundle's import evaluation order).
const {
  PREDEFINED_CODE_MAP,
  KEYCODE_TO_CODE,
  displayKeyFromCode,
  PREDEFINED_ACTIONS,
  BLACKLISTED_CODES,
  defaultKeyBindings,
  wheelInputFromEvent,
  matchesWheelInput,
  isTouchpadScroll,
  MESSAGE_TYPES,
  DEFAULT_LAST_SPEED,
  LOG_LEVELS,
  PREFERENCE_DEFAULTS,
  SPEED_LIMITS,
  DEFAULT_SITE_RULES,
  DEFAULT_CONTROLLER_CSS,
} = window.VSC;
`,
      ],
    ],
  },

  'core/settings.js': {
    edits: [
      {
        from: 'import {\n  normalizeModifiers,',
        through: "import { selectSiteRules } from '../utils/site-pattern.js';\n\n",
        to: '',
      },
      [
        `window.VSC = window.VSC || {};
`,
        `window.VSC = window.VSC || {};

// UXP: upstream imports these from runtime-settings.js and site-pattern.js;
// the fork's classic scripts publish them on window.VSC, loaded before this
// one.
const {
  normalizeModifiers,
  normalizeRememberedSpeed,
  normalizeRuntimeSettings,
  projectPreferences,
  selectSiteRules,
} = window.VSC;
`,
      ],
    ],
  },

  'utils/event-manager.js': {
    edits: [
      [
        `    try {
      if (window.VSC.inIframe()) {
        docs.push(window.top.document);
      }
    } catch {
      // Cross-origin iframe - ignore
    }`,
        `    try {
      // UXP: upstream calls window.VSC.inIframe(), which dom-utils never
      // defines (the helper is DomUtils.inIframe), so the TypeError lands in
      // this catch and same-origin frames silently lose top-document
      // shortcuts. Call the real helper.
      if (window.VSC.DomUtils.inIframe()) {
        docs.push(window.top.document);
      }
    } catch (e) {
      // Cross-origin iframe - ignore
    }`,
      ],
      [
        `  /**
   * Set up keyboard shortcuts
`,
        `  /**
   * UXP: listen in the document of media served from this one: a blob: or
   * data: frame has no instance of its own (docs/media-discovery.md). Its
   * events never reach the document around it, so without this the shortcuts
   * are dead while the frame has the focus, and speed changes made in there
   * go unnoticed.
   * @param {Document} doc - The media's document
   */
  observeFrameDocument(doc) {
    if (this.listeners.size > 0 && !this.listeners.has(doc)) {
      this.setupEventListeners(doc);
    }
  }

  /**
   * Set up keyboard shortcuts
`,
      ],
      [
        '    docs.forEach((doc) => {',
        `    // UXP: the top document has its listeners when a frame's turn comes.
    const unheard = docs.filter((doc) => !this.listeners.has(doc));
    unheard.forEach((doc) => {`,
      ],
      [
        '        const bKey = b.keyCode ?? b.key;',
        '        const bKey = (b.keyCode != null) ? b.keyCode : b.key;',
      ],
      [
        '        return (b.keyCode ?? b.key) === keyCode;',
        '        return ((b.keyCode != null) ? b.keyCode : b.key) === keyCode;',
      ],
      [
        `      const video = event?.composedPath ? event.composedPath()[0] : event?.target;
      if (
        event?.currentTarget &&
        video?.getRootNode &&
        event.currentTarget !== video.getRootNode()
      ) {`,
        `      const source = event || {};
      const video = source.composedPath ? source.composedPath()[0] : source.target;
      if (
        source.currentTarget &&
        video &&
        video.getRootNode &&
        source.currentTarget !== video.getRootNode()
      ) {`,
      ],
      [
        "      return path.some((node) => node?.localName === 'vsc-controller');",
        "      return path.some((node) => node != null && node.localName === 'vsc-controller');",
      ],
      [
        "    return Boolean(event.target?.closest?.('vsc-controller'));",
        `    const target = event.target;
    return Boolean(target && target.closest && target.closest('vsc-controller'));`,
      ],
      [
        "    if (!root?.host || typeof root.addEventListener !== 'function') {",
        "    if (!root || !root.host || typeof root.addEventListener !== 'function') {",
      ],
      [
        '    const resolved = window.VSC.siteHandlerManager?.resolveGestureMedia?.(event, mediaElements);',
        `    const siteHandlerManager = window.VSC.siteHandlerManager;
    const resolved =
      siteHandlerManager != null && siteHandlerManager.resolveGestureMedia != null
        ? siteHandlerManager.resolveGestureMedia(event, mediaElements)
        : undefined;`,
      ],
      [
        '    this.arbitration = new window.VSC.SpeedArbitration(config, this);\n',
        `    this.arbitration = new window.VSC.SpeedArbitration(config, this);

    // UXP: tells when the rate changed, as a \`ratechange\` can come late here.
    this.rateWatch = new window.VSC.RateWatch();
`,
      ],
      [
        '      this.arbitration.classifier.observeUnhandledKey(event);\n',
        `      this.arbitration.classifier.observeUnhandledKey(event);
      if (this.arbitration.classifier.lastGestureAt === event.timeStamp) {
        this.rateWatch.start(event, mediaElements);
      }
`,
      ],
      [
        `      this.arbitration.classifier.observeClick(event, this.resolveGestureMedia(event));
    };`,
        `      this.arbitration.classifier.observeClick(event, this.resolveGestureMedia(event));
      if (window.VSC.stateManager) {
        this.rateWatch.start(event, window.VSC.stateManager.getControlledElements());
      }
    };`,
      ],
      [
        `      window.VSC.logger.debug('Skipping ratechange - no VSC controller attached');
      return;
    }
`,
        `      window.VSC.logger.debug('Skipping ratechange - no VSC controller attached');
      return;
    }
    const changedAt = this.rateWatch.changedAt(video, event);
`,
      ],
      [
        `          timeStamp: event.timeStamp,
          readyState: video.readyState,`,
        `          timeStamp: event.timeStamp,
          changedAt,
          readyState: video.readyState,`,
      ],
      [
        `      suppressRetryEcho: reactiveRewrite,
    });`,
        `      suppressRetryEcho: reactiveRewrite,
      changedAt,
    });`,
      ],
    ],
  },

  'core/action-handler.js': {
    edits: [
      [
        '      targetController = e.target.getRootNode().host;',
        `      // UXP: the controller is plain DOM — there is no shadow root to climb
      // out of, so find the owning \`.vsc-controller\` wrapper directly. Like
      // upstream's getRootNode().host, tolerate non-Element targets (a key
      // event dispatched at the document has no closest()).
      const target = e.target;
      targetController =
        target && typeof target.closest === 'function' ? target.closest('.vsc-controller') : null;`,
      ],
      ['      const controller = v.vsc?.div;', '      const controller = v.vsc && v.vsc.div;'],
      ['    const controller = video.vsc?.div;', '    const controller = video.vsc && video.vsc.div;'],
      [
        `    const innerController = controller.shadowRoot
      ? window.VSC.ShadowDOMManager.getController(controller.shadowRoot)
      : null;`,
        `    // UXP: plain-DOM controller — ShadowDOMManager.getRoot() stands in for
    // the host's shadowRoot.
    const root = window.VSC.ShadowDOMManager.getRoot(controller);
    const innerController = root ? window.VSC.ShadowDOMManager.getController(root) : null;`,
      ],
      [
        '    if (this.eventManager?.arbitration) {',
        '    if (this.eventManager && this.eventManager.arbitration) {',
      ],
      [
        '    if (video.playbackRate !== numericSpeed && this.eventManager?.arbitration) {',
        `    if (
      video.playbackRate !== numericSpeed &&
      this.eventManager &&
      this.eventManager.arbitration
    ) {`,
      ],
      [
        '    const speedIndicator = video.vsc?.speedIndicator;',
        '    const speedIndicator = video.vsc && video.vsc.speedIndicator;',
      ],
      ['    if (video.vsc?.div) {', '    if (video.vsc && video.vsc.div) {'],
      [
        '    speedIndicator.textContent = numericSpeed.toFixed(2);',
        `    // UXP: Goanna plays no slower than 0.25 and no faster than 5; a rate
    // outside that ends up at the limit. Show what is played.
    const played = video.playbackRate;
    const limited =
      (played === 0.25 && numericSpeed < played) || (played === 5 && numericSpeed > played);
    speedIndicator.textContent = (limited ? played : numericSpeed).toFixed(2);`,
      ],
    ],
  },

  'core/video-controller.js': {
    edits: [
      [
        `    this.rateChangeRoot =
      this.actionHandler?.eventManager?.observeShadowRateChange?.(target.getRootNode?.()) || null;`,
        `    const eventManager = this.actionHandler && this.actionHandler.eventManager;
    if (eventManager && eventManager.observeFrameDocument) {
      eventManager.observeFrameDocument(target.ownerDocument);
    }
    this.rateChangeRoot =
      (eventManager &&
        eventManager.observeShadowRateChange &&
        eventManager.observeShadowRateChange(
          typeof target.getRootNode === 'function' ? target.getRootNode() : undefined
        )) ||
      null;`,
      ],
      [
        '      this.arbitration.classifier?.observeMediaInit(this.video, performance.now());',
        `      if (this.arbitration.classifier) {
        this.arbitration.classifier.observeMediaInit(this.video, performance.now());
      }`,
      ],
      {
        from: '    // THEN compute position based on actual DOM state.',
        through: `      innerController.style.left = position.left;
    }`,
        to: `    // UXP: THEN move it over the video and keep it there. Upstream measures the
    // place here once; see ui/controller-placement.js, which also puts the
    // controller back if the page throws it out.
    this.placement = new window.VSC.ControllerPlacement(this.video, wrapper, () => {
      this.parent = this.video.parentElement || this.parent;
      this.insertIntoDOM(document, wrapper);
    });`,
      },
      [
        `      window.VSC.siteHandlerManager.getControllerPosition(this.parent, this.video);

    switch (positioning.insertionMethod) {`,
        `      window.VSC.siteHandlerManager.getControllerPosition(this.parent, this.video);

    // UXP: in some places the controller would be unstyled or distorted.
    if (window.VSC.ControllerPlacement.mustEscape(positioning.insertionPoint)) {
      window.VSC.ControllerPlacement.pin(wrapper, document);
      window.VSC.logger.debug('Controller placed in document.body, pinned over the video');
      return;
    }

    switch (positioning.insertionMethod) {`,
      ],
      [
        '      this.arbitration.classifier?.observeSeek(this.video, event.timeStamp);',
        `      if (this.arbitration.classifier) {
        this.arbitration.classifier.observeSeek(this.video, event.timeStamp);
      }`,
      ],
      [
        '      this.arbitration.classifier?.observeMediaInit(this.video, event.timeStamp);',
        `      if (this.arbitration.classifier) {
        this.arbitration.classifier.observeMediaInit(this.video, event.timeStamp);
      }`,
      ],
      [
        '    if (this.div?.flashTimer !== undefined) {',
        '    if (this.div && this.div.flashTimer !== undefined) {',
      ],
      [
        `    // Remove DOM element
    if (this.div && this.div.parentNode) {`,
        `    // UXP: stop following the video, and stop putting the element back.
    if (this.placement) {
      this.placement.release();
      this.placement = null;
    }

    // Remove DOM element
    if (this.div && this.div.parentNode) {`,
      ],
      [
        `    this.actionHandler?.eventManager?.unobserveShadowRateChange?.(this.rateChangeRoot);
    this.rateChangeRoot = null;
    this.actionHandler?.eventManager?.arbitration?.release(this.video);`,
        `    const eventManager = this.actionHandler && this.actionHandler.eventManager;
    if (eventManager && eventManager.unobserveShadowRateChange) {
      eventManager.unobserveShadowRateChange(this.rateChangeRoot);
    }
    this.rateChangeRoot = null;
    if (eventManager && eventManager.arbitration) {
      eventManager.arbitration.release(this.video);
    }`,
      ],
      [
        "    this.div?.classList.toggle('vsc-nosource', this.hasNoSource());",
        `    if (this.div) {
      this.div.classList.toggle('vsc-nosource', this.hasNoSource());
    }`,
      ],
    ],
  },

  'core/state-manager.js': {
    edits: [
      [
        "    window.VSC.logger?.debug('VSCStateManager initialized');",
        `    if (window.VSC.logger) {
      window.VSC.logger.debug('VSCStateManager initialized');
    }`,
      ],
      [
        "      window.VSC.logger?.warn('Invalid controller registration attempt');",
        `      if (window.VSC.logger) {
        window.VSC.logger.warn('Invalid controller registration attempt');
      }`,
      ],
      [
        '      tagName: controller.video?.tagName,',
        '      tagName: controller.video ? controller.video.tagName : undefined,',
      ],
      [
        '      videoSrc: controller.video?.src || controller.video?.currentSrc,',
        `      videoSrc: controller.video
        ? controller.video.src || controller.video.currentSrc
        : undefined,`,
      ],
      [
        '    window.VSC.logger?.debug(`Controller registered: ${controller.controllerId}`);',
        `    if (window.VSC.logger) {
      window.VSC.logger.debug(\`Controller registered: \${controller.controllerId}\`);
    }`,
      ],
      [
        '      window.VSC.logger?.debug(`Controller unregistered: ${controllerId}`);',
        `      if (window.VSC.logger) {
        window.VSC.logger.debug(\`Controller unregistered: \${controllerId}\`);
      }`,
      ],
      [
        '      const video = info.controller?.video || info.element;',
        '      const video = (info.controller && info.controller.video) || info.element;',
      ],
      [
        '    return info?.controller?.video || info?.element || null;',
        '    return (info && info.controller && info.controller.video) || (info && info.element) || null;',
      ],
      [
        "window.VSC.logger?.info('State Manager module loaded');",
        `if (window.VSC.logger) {
  window.VSC.logger.info('State Manager module loaded');
}`,
      ],
    ],
  },

  'content/inject.js': {
    // Upstream has no window.VSC line; wrap after the file header.
    anchor: 'class VideoSpeedExtension {',
    edits: [
      [
        `      this.logger.error(\`Failed to initialize Video Speed Controller: \${error.message}\`);
      this.logger.error(\`Error stack: \${error.stack}\`);`,
        `      // UXP: also report to the console — the logger buffers until settings
      // load, so an early failure would otherwise never be printed (and
      // this.logger is unset if the failure came before it was assigned).
      console.error('[VSC] Init failed: ' + error.message, error.stack);
      if (this.logger) {
        this.logger.error(\`Failed to initialize Video Speed Controller: \${error.message}\`);
        this.logger.error(\`Error stack: \${error.stack}\`);
      }`,
      ],
      {
        from: '  /**\n   * Inject controller CSS via adoptedStyleSheets',
        through: '        this._customSheet = null;\n      }\n    });\n  }',
        to: `  /**
   * UXP: the controller sheets are not the page's to add. Upstream's CSS is out
   * of the page's reach (manifest CSS, adopted stylesheets); the fork's
   * counterpart is overlay.js loading them into the document as author sheets
   * (nsIDOMWindowUtils), built by styles/controller-css-defaults.js: a page
   * cannot remove, block or disable them (the VORAPIS V3 YouTube layout sweeps
   * every <style>), and page CSP does not apply. overlay.js also swaps the
   * custom sheet when the setting changes and removes both on teardown.
   */
  injectControllerCSS() {}

  /** UXP: custom CSS updates are applied by overlay.js (see injectControllerCSS). */
  setupCSSLiveUpdates() {}`
      },
      [
        `    // Remove adopted controller CSS (both default and custom sheets)
    if (document.adoptedStyleSheets) {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
        (s) => s !== this._controllerSheet && s !== this._customSheet
      );
    }`,
        `    // UXP: overlay.js removes the controller sheets when it tears the page down
    // (see injectControllerCSS).`
      ],
      [
        `    window.VSC.DomUtils.runInBackground(walk)
      .catch((error) => {
        this.logger.error(\`Deep media scan failed: \${error.message}\`);
      })
      .finally(() => {
        this.deepScanRunning = false;
      });`,
        `    // UXP: Promise.prototype.finally (ES2018) is newer than Pale Moon 28.
    const finished = () => {
      this.deepScanRunning = false;
    };
    window.VSC.DomUtils.runInBackground(walk)
      .catch((error) => {
        this.logger.error(\`Deep media scan failed: \${error.message}\`);
      })
      .then(finished, finished);`,
      ],
      [
        `    if (window.requestIdleCallback) {
      requestIdleCallback(callback);
    } else {
      setTimeout(callback, 100);
    }`,
        '    window.VSC.DomUtils.whenIdle(callback);',
      ],
      [
        `    if (window.requestIdleCallback) {
      requestIdleCallback(performScan);
    } else {
      setTimeout(performScan, 200);
    }`,
        '    window.VSC.DomUtils.whenIdle(performScan);',
      ],
      [
        `    if (window.requestIdleCallback) {
      requestIdleCallback(attach);
    } else {
      setTimeout(attach, 0);
    }`,
        '    window.VSC.DomUtils.whenIdle(attach);',
      ],
      [
        `    if (window.requestIdleCallback) {
      requestIdleCallback(doWork);
    } else {
      setTimeout(doWork, 0);
    }`,
        '    window.VSC.DomUtils.whenIdle(doWork);',
      ],
      [
        `(function () {
  const extension = new VideoSpeedExtension();
`,
        `(function () {
  // UXP: single-flight guard hoisted to the top. Upstream registers its
  // VSC_MESSAGE listener first, then skips only an already-initialized
  // instance; a second injection into the same document must neither
  // double-register listeners nor run initialize() twice in parallel. (After
  // a document.write() the page starts over: see content/restart.js.)
  if (window.VSC_controller) {
    return;
  }

  const extension = new VideoSpeedExtension();
  extension.root = document.documentElement;
  window.VSC_controller = extension;

  // UXP: SPA-navigation safety net.
  //
  // YouTube, Twitter, Vimeo, etc. swap videos via history.pushState — no
  // DOMContentLoaded refires, and the mutation observer doesn't always catch
  // the new <video> (racing rebuilds, lazy media loaders, aggressive
  // userscript reskins like VORAPIS V3).
  //
  // We share the page's JS world, so instead of polling location.href on a
  // permanent 1 s interval (which ran on EVERY page forever, even pages with
  // no media), hook the History API plus popstate/hashchange. On any URL
  // change we wait 500 ms for the SPA to settle, then rescan and attach
  // controllers to any video that doesn't already have one.
  let __vscLastUrl = location.href;
  const __vscRescan = () => {
    if (location.href === __vscLastUrl) {
      return;
    }
    __vscLastUrl = location.href;
    window.VSC.logger.debug('SPA navigation detected — re-scanning for media');
    window.VSC.DomUtils.after(500, () => {
      // The same discovery as at startup: light scan, then the deep walk.
      // Media that already has a controller is left alone. The instance is
      // looked up now: the history wrappers below outlive a restart.
      const current = window.VSC_controller;
      if (current && current.mediaObserver) {
        current.deferredMediaScan(document);
      }
    });
  };

  // Wrap pushState/replaceState so programmatic navigations notify us. The
  // __vscWrapped guard prevents double-wrapping if another script (or a second
  // injection) also wraps them.
  const __vscWrapHistory = (method) => {
    try {
      const orig = history[method];
      if (typeof orig !== 'function' || orig.__vscWrapped) {
        return;
      }
      const wrapped = function () {
        const ret = orig.apply(this, arguments);
        try {
          __vscRescan();
        } catch (e) {
          /* ignored */
        }
        return ret;
      };
      wrapped.__vscWrapped = true;
      history[method] = wrapped;
    } catch (e) {
      // history not writable on this page — popstate/hashchange still cover
      // back/forward and hash navigations.
    }
  };
  __vscWrapHistory('pushState');
  __vscWrapHistory('replaceState');
  window.addEventListener('popstate', __vscRescan);
  window.addEventListener('hashchange', __vscRescan);
`,
      ],
      [
        `            window.VSC.logger?.debug(
              \`Set speed to \${targetSpeed} on \${videos.length} media elements\`
            );`,
        `            if (window.VSC.logger) {
              window.VSC.logger.debug(
                \`Set speed to \${targetSpeed} on \${videos.length} media elements\`
              );
            }`,
      ],
      [
        `            window.VSC.logger?.debug(
              \`Adjusted speed by \${delta} on \${videos.length} media elements\`
            );`,
        `            if (window.VSC.logger) {
              window.VSC.logger.debug(
                \`Adjusted speed by \${delta} on \${videos.length} media elements\`
              );
            }`,
      ],
      [
        '          window.VSC.logger?.debug(`Reset speed on ${videos.length} media elements`);',
        `          if (window.VSC.logger) {
            window.VSC.logger.debug(\`Reset speed on \${videos.length} media elements\`);
          }`,
      ],
      [
        `  // Prevent double injection
  if (window.VSC_controller && window.VSC_controller.initialized) {
    window.VSC.logger?.info('VSC already initialized, skipping re-injection');
    return;
  }

  // Auto-initialize
  extension.initialize().catch((error) => {
    window.VSC.logger.error(\`Extension initialization failed: \${error.message}\`);
  });

  // Export only what's needed with consistent VSC_ prefix
  window.VSC_controller = extension; // The initialized instance
})();`,
        `  // Auto-initialize (the double-injection guard and the VSC_controller export
  // moved to the top of this function — see above).
  extension.initialize().catch((error) => {
    // UXP: console too — see initialize().
    console.error('[VSC] Extension initialization failed:', error.message);
    window.VSC.logger.error(\`Extension initialization failed: \${error.message}\`);
  });
})();`,
      ],
    ],
  },

  // --- Site handlers ---------------------------------------------------------
  'site-handlers/base-handler.js': { edits: [] },
  'site-handlers/amazon-handler.js': { edits: [] },
  'site-handlers/apple-handler.js': { edits: [] },
  'site-handlers/dailymotion-handler.js': { edits: [] },
  'site-handlers/instagram-handler.js': { edits: [] },
  'site-handlers/nytimes-handler.js': {
    // The file's constants come before its window.VSC line.
    anchor: "const NYT_PLAYER_HOST = 'nyt-betamax';",
    edits: [
      [
        `    const host = video.getRootNode?.()?.host;
    if (host?.localName !== NYT_PLAYER_HOST) {
      return null;
    }
    const container = video.closest?.(NYT_PLAYER_CONTAINER_SELECTOR);`,
        `    const root = typeof video.getRootNode === 'function' ? video.getRootNode() : null;
    const host = root && root.host;
    if (!host || host.localName !== NYT_PLAYER_HOST) {
      return null;
    }
    const container =
      typeof video.closest === 'function' ? video.closest(NYT_PLAYER_CONTAINER_SELECTOR) : null;`,
      ],
      [
        '      (context.host.dataset?.testid === NYT_FEED_PLAYER_TESTID ||',
        `      ((context.host.dataset && context.host.dataset.testid) === NYT_FEED_PLAYER_TESTID ||`,
      ],
    ],
  },
  'site-handlers/facebook-handler.js': { edits: [] },
  'site-handlers/frame-handler.js': { edits: [] },
  // Upstream's eager handler list: overlay.js loads every handler first.
  'site-handlers/index.js': { edits: [] },
  // Netflix seeks through this page-world bridge, exactly as upstream bundles
  // it into its inject script (the 0.10.2-era fork never loaded it).
  'site-handlers/scripts/netflix.js': { anchor: 'window.addEventListener(', edits: [] },

  'site-handlers/netflix-handler.js': {
    edits: [
      [
        "      video.parentElement?.classList.contains('billboard-row')",
        "      (video.parentElement && video.parentElement.classList.contains('billboard-row'))",
      ],
    ],
  },

  'site-handlers/youtube-handler.js': {
    edits: [
      [
        "      document.body?.querySelector(':scope > #player-controls')",
        "      document.body && document.body.querySelector(':scope > #player-controls')",
      ],
      [
        `    const player =
      video.closest?.('.html5-video-player') ||
      video.closest?.('#movie_player') ||
      video.closest?.('.ytp-player-content');`,
        `    const closest = (selector) =>
      typeof video.closest === 'function' ? video.closest(selector) : undefined;
    const player =
      closest('.html5-video-player') || closest('#movie_player') || closest('.ytp-player-content');`,
      ],
      [
        '      path.some((node) => node === container || (node?.nodeType && container.contains(node)));',
        `      path.some(
        (node) => node === container || (node != null && node.nodeType && container.contains(node))
      );`,
      ],
      [
        '    const embeddedControls = Array.from(player.parentElement?.children || []).find(',
        `    const siblings = (player.parentElement && player.parentElement.children) || [];
    const embeddedControls = Array.from(siblings).find(`,
      ],
      [
        "      video.parentElement?.classList.contains('ytp-ad-player-overlay')",
        "      (video.parentElement && video.parentElement.classList.contains('ytp-ad-player-overlay'))",
      ],
      [
        `        } catch {
          // Cross-origin iframe, ignore`,
        `        } catch (err) {
          // Cross-origin iframe, ignore`,
      ],
    ],
  },

  // --- Controller UI ---------------------------------------------------------
  'ui/controls.js': {
    edits: [
      [
        "    const draggable = shadow.querySelector('.draggable');",
        `    // UXP: the fork's plain-DOM element names live behind ShadowDOMManager.
    const draggable = window.VSC.ShadowDOMManager.getSpeedIndicator(shadow);`,
      ],
      [
        `    // Pointer-based drag (unified mouse + touch)
    draggable.addEventListener(
      'pointerdown',`,
        `    // UXP: mousedown, not pointerdown — Goanna builds may ship without pointer
    // events, so a pointerdown listener might never fire. DragHandler then
    // tracks the mouse drag on the document (see drag-handler.js).
    draggable.addEventListener(
      'mousedown',`,
      ],
      [
        `  setupWheelHandler(shadow) {
    const controller = shadow.querySelector('#controller');`,
        `  setupWheelHandler(shadow) {
    const controller = window.VSC.ShadowDOMManager.getController(shadow);`,
      ],
      [
        `  setupClickPrevention(shadow) {
    const controller = shadow.querySelector('#controller');`,
        `  setupClickPrevention(shadow) {
    const controller = window.VSC.ShadowDOMManager.getController(shadow);`,
      ],
    ],
  },

  'ui/drag-handler.js': {
    edits: [
      [
        "    const shadowController = controller.shadowRoot.querySelector('#controller');",
        `    // UXP: plain-DOM controller — getRoot() stands in for shadowRoot.
    const shadowController = window.VSC.ShadowDOMManager.getController(
      window.VSC.ShadowDOMManager.getRoot(controller)
    );
    const doc = controller.ownerDocument;`,
      ],
      [
        `      // Mouse fallbacks
      draggable.removeEventListener('mousemove', onMove);
      draggable.removeEventListener('mouseup', onEnd);`,
        `      // Mouse fallbacks (UXP: on the document — see below)
      doc.removeEventListener('mousemove', onMove, true);
      doc.removeEventListener('mouseup', onEnd, true);`,
      ],
      [
        `      // Fallback for environments without pointer events
      draggable.addEventListener('mousemove', onMove);
      draggable.addEventListener('mouseup', onEnd);`,
        `      // UXP: the normal path — controls.js starts drags from mousedown.
      // Mouse events have no setPointerCapture equivalent, so listen on the
      // document in the capture phase: the drag keeps tracking when the
      // cursor outruns the small badge, and a mouseup anywhere ends it.
      doc.addEventListener('mousemove', onMove, true);
      doc.addEventListener('mouseup', onEnd, true);`,
      ],
    ],
  },

  // --- Observers and utilities -----------------------------------------------
  'observers/media-observer.js': {
    edits: [
      [
        `    try {
      return frame.contentWindow?.VSC_controller ? null : frame.contentDocument;
    } catch {
      // Cross-origin frame: not ours to read.
      return null;
    }`,
        `    try {
      const frameWindow = frame.contentWindow;
      const frameDocument = frame.contentDocument;
      if (!frameDocument || (frameWindow && frameWindow.VSC_controller)) {
        return null;
      }
      // UXP: upstream's script runs in every http(s), file and about: frame,
      // also where it is switched off, so those are never scanned from here.
      // overlay.js injects nothing at all into a disabled or about: frame, so
      // a missing VSC_controller there means "off", not "out of reach".
      return /^(https?|file|about):$/.test(frameDocument.location.protocol) ? null : frameDocument;
    } catch (e) {
      // Cross-origin frame: not ours to read.
      return null;
    }`,
      ],
    ],
  },

  'observers/mutation-observer.js': {
    edits: [
      [
        'class VideoMutationObserver {',
        `// UXP: upstream calls these two unguarded; the fork's idle waits are bounded
// (DomUtils.whenIdle, which returns its cancel function).
const requestIdleCallback = (...args) => window.VSC.DomUtils.whenIdle(...args);
const cancelIdleCallback = (cancel) => cancel();

class VideoMutationObserver {`,
      ],
      [
        '    const controllers = window.VSC.stateManager?.controllers;',
        '    const controllers = window.VSC.stateManager && window.VSC.stateManager.controllers;',
      ],
      [
        '      const media = info.controller?.video || info.element;',
        '      const media = (info.controller && info.controller.video) || info.element;',
      ],
      [
        '    const registry = element.ownerDocument?.defaultView?.customElements;',
        `    const view = element.ownerDocument && element.ownerDocument.defaultView;
    const registry = view && view.customElements;`,
      ],
      [
        '    if (!added && document.body?.contains(node)) {',
        '    if (!added && document.body && document.body.contains(node)) {',
      ],
    ],
  },

  'utils/dom-utils.js': {
    edits: [
      ['  } catch {', '  } catch (e) {'],
      [
        `/**
 * Initialize document when ready`,
        `// UXP: upstream starts once the page has finished loading, so that a page
// framework is done with its own startup before a controller is inserted. A
// page can play video for a long time before that (Twitch, YouTube, TED), or
// never get there, so loading may hold the start back for this long at most.
// Should a framework redraw its page after all, the controller comes back
// (VideoMutationObserver for a new video, ControllerPlacement for the old).
const START_LIMIT_MS = 2000;

// UXP: the longest wait for an idle moment (see whenIdle).
const IDLE_LIMIT_MS = 500;

/**
 * UXP: setTimeout() that keeps time on a busy page. Goanna runs a page's timers
 * only when little else is waiting: on ted.com and nytimes.com they came up to
 * 15 seconds late while the page was still drawing its frames. So every frame
 * looks at the clock, too. The timer alone counts where nothing is drawn, as in
 * a background tab.
 * @param {number} ms - Delay
 * @param {Function} callback - Called once, without arguments
 * @returns {Function} Cancels the call
 */
window.VSC.DomUtils.after = function (ms, callback) {
  const hasFrames = typeof window.requestAnimationFrame === 'function';
  const due = Date.now() + ms;
  let timer;
  let frameId;
  const cancel = () => {
    clearTimeout(timer);
    if (hasFrames) {
      window.cancelAnimationFrame(frameId);
    }
  };
  const finish = () => {
    cancel();
    callback();
  };
  const onFrame = () => {
    if (Date.now() >= due) {
      finish();
    } else {
      frameId = window.requestAnimationFrame(onFrame);
    }
  };
  try {
    timer = setTimeout(finish, ms);
  } catch (e) {
    return () => {}; // the engine refuses in a frame that is being removed
  }
  if (hasFrames) {
    frameId = window.requestAnimationFrame(onFrame);
  }
  return cancel;
};

/**
 * UXP: run a callback when the browser is idle, or after a limit. Upstream
 * waits for requestIdleCallback alone, which promises nothing: Pale Moon 28
 * may lack it, a page that is always busy starves it (34 seconds on ted.com),
 * and a page's own polyfill replaces it, working or not.
 * @param {Function} callback - Called once
 * @param {IdleRequestOptions} [options] - Passed on; its timeout is the limit
 * @returns {Function} Cancels the call
 */
window.VSC.DomUtils.whenIdle = function (callback, ...options) {
  const limit = (options[0] && options[0].timeout) || IDLE_LIMIT_MS;
  const native = typeof window.requestIdleCallback === 'function';
  let idleId;
  const cancel = () => {
    cancelLimit();
    if (native && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(idleId);
    }
  };
  let called = false;
  const once = (...args) => {
    if (!called) {
      called = true;
      cancelLimit();
      callback(...args);
    }
  };
  const cancelLimit = window.VSC.DomUtils.after(native ? limit : 50, once);
  if (native) {
    try {
      idleId = window.requestIdleCallback(once, ...options);
    } catch (e) {
      // Thrown in a frame that is being taken off its page.
    }
  }
  return cancel;
};

/**
 * Initialize document when ready`,
      ],
      [
        `      document.addEventListener('readystatechange', handleReadyStateChange);
`,
        `      document.addEventListener('readystatechange', handleReadyStateChange);
      window.VSC.DomUtils.after(START_LIMIT_MS, handleWindowLoad);
`,
      ],
      [
        `    if (window.requestIdleCallback) {
      requestIdleCallback(run);
    } else {
      setTimeout(run, 0);
    }`,
        '    window.VSC.DomUtils.whenIdle(run);',
      ],
      [
        '  return new Promise((resolve) => setTimeout(resolve, 0));',
        '  return new Promise((resolve) => window.VSC.DomUtils.after(0, resolve));',
      ],
      // UXP: no browser on this engine has window.scheduler so far, and
      // globalThis is newer than Pale Moon 28; in page scope window is the same
      // object.
      {
        every: '  const scheduler = globalThis.scheduler;',
        to: '  const scheduler = window.scheduler;',
        count: 2,
      },
      {
        every: "  if (typeof scheduler?.postTask === 'function') {",
        to: "  if (scheduler && typeof scheduler.postTask === 'function') {",
        count: 2,
      },
      [
        "  if (typeof scheduler?.yield === 'function') {",
        "  if (scheduler && typeof scheduler.yield === 'function') {",
      ],
    ],
  },

  'utils/debug-helper.js': {
    edits: [
      [
        '      if (window.VSC.MediaElementObserver && window.VSC_controller?.mediaObserver) {',
        `      if (
        window.VSC.MediaElementObserver &&
        window.VSC_controller &&
        window.VSC_controller.mediaObserver
      ) {`,
      ],
      [
        "      const innerController = controller.shadowRoot?.querySelector('#controller');",
        `      // UXP: plain-DOM controller — getRoot() stands in for shadowRoot.
      const root = window.VSC.ShadowDOMManager.getRoot(controller);
      const innerController = root ? window.VSC.ShadowDOMManager.getController(root) : null;`,
      ],
      [
        `        // Dispatch the same event that content script would dispatch
        window.dispatchEvent(`,
        `        // Dispatch the same event that content script would dispatch.
        // UXP: on documentElement, where inject.js listens — upstream
        // dispatches on window, which that listener never sees.
        document.documentElement.dispatchEvent(`,
      ],
    ],
  },

  // Page half of the settings bridge; the chrome half is overlay.js (the
  // counterpart of upstream's entries/content-bridge.js).
  'core/storage-manager.js': {
    edits: [
      [
        `  const hasChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync;
`,
        `  const hasChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync;

  // UXP: stands in for upstream's \`window.VSC.logger?.<level>?.(message)\`.
  const log = (level, message) => {
    const logger = window.VSC.logger;
    if (logger != null && logger[level] != null) {
      logger[level](message);
    }
  };
`,
      ],
      { every: 'window.VSC.logger?.debug?.(', to: "log('debug', ", count: 4 },
      { every: 'window.VSC.logger?.error?.(', to: "log('error', ", count: 5 },
      { every: 'window.VSC.logger?.warn?.(', to: "log('warn', ", count: 3 },
      [
        `  class StorageManager {
    static errorCallback = null;

    /** True in MAIN world, where the content bridge is the only way to storage. */
    static isBridged = !hasChrome;

`,
        `  class StorageManager {
`,
      ],
      [
        '  window.VSC.StorageManager = StorageManager;',
        `  // UXP: static class fields are below the Pale Moon syntax floor.
  StorageManager.errorCallback = null;

  /** True in MAIN world, where the content bridge is the only way to storage. */
  StorageManager.isBridged = !hasChrome;

  window.VSC.StorageManager = StorageManager;`,
      ],
    ],
  },

  // --- Options page: upstream's HTML page as a XUL document -----------------
  // (chrome://videospeed/content/options/options.xul, opened in a tab). The
  // page's markup stays upstream's, as XHTML inside the XUL window, so it looks
  // and behaves as the HTML page does. Its chrome.storage calls reach the prefs
  // through chrome/content/options/chrome-storage.js.
  'ui/options/options.html': {
    dest: 'chrome/content/options/options.xul',
    wrap: false,
    edits: [
      {
        from: '<!doctype html>',
        through: '  <body>\n',
        to: `<?xml version="1.0" encoding="utf-8"?>
<?xml-stylesheet href="options.css" type="text/css"?>
<!-- UXP: upstream's options.html as a XUL document. The page's own markup is
     XHTML (the default namespace from #vsc-viewport down), laid out as in an
     HTML document: #vsc-viewport stands in for the scrolling viewport and
     paints the canvas background, #vsc-html and #vsc-body for <html> and
     <body> (options.css). -->
<window xmlns="http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul"
        id="vsc-options"
        title="Video Speed Controller: Options">
  <!-- UXP: upstream bundles these into one options.js. Load order matters:
       chrome-storage.js (the chrome.storage shim) must precede
       storage-manager.js, which picks its backend when it loads. -->
  <script type="application/javascript" src="resource://videospeed/utils/key-maps.js"/>
  <script type="application/javascript" src="resource://videospeed/utils/messages.js"/>
  <script type="application/javascript" src="resource://videospeed/utils/site-pattern.js"/>
  <script type="application/javascript" src="resource://videospeed/utils/runtime-settings.js"/>
  <script type="application/javascript" src="resource://videospeed/styles/controller-css-defaults.js"/>
  <script type="application/javascript" src="resource://videospeed/utils/constants.js"/>
  <script type="application/javascript" src="resource://videospeed/utils/logger.js"/>
  <script type="application/javascript" src="chrome-storage.js"/>
  <script type="application/javascript" src="resource://videospeed/core/storage-manager.js"/>
  <script type="application/javascript" src="resource://videospeed/core/settings.js"/>
  <script type="application/javascript" src="row-renderer.js"/>
  <script type="application/javascript" src="options.js"/>

  <div id="vsc-viewport" xmlns="http://www.w3.org/1999/xhtml" tabindex="-1">
  <div id="vsc-html">
  <div id="vsc-body">
`,
      },
      ['  </body>\n</html>', '  </div>\n  </div>\n  </div>\n</window>'],
      // UXP: XML has no valueless attributes and predefines only five named
      // entities.
      [
        '<div id="split-menu" class="split-dropdown" hidden>',
        '<div id="split-menu" class="split-dropdown" hidden="hidden">',
      ],
      [
        '<input type="file" id="importFile" accept=".json" hidden />',
        '<input type="file" id="importFile" accept=".json" hidden="hidden" />',
      ],
      { every: '&mdash;', to: '&#8212;', count: 5 },
      [
        '<img src="../../assets/icons/icon48.png"',
        '<img src="chrome://videospeed/skin/icon48.png"',
      ],
      // UXP: classes stand in for the static `.row:has(#…)` selectors (see
      // options.css), which Goanna without :has() would drop.
      [
        `        <div class="row">
          <label
            >Site rules<br />`,
        `        <div class="row row-site-rules">
          <label
            >Site rules<br />`,
      ],
      [
        `        <div class="row">
          <label for="controllerCSS"`,
        `        <div class="row row-css">
          <label for="controllerCSS"`,
      ],
      [
        '<li><a href="#faq-local">Local files / Incognito</a></li>',
        '<li><a href="#faq-local">Local files / Private windows</a></li>',
      ],
      {
        // UXP: upstream's answer is Chrome-specific (chrome://extensions).
        from: '          <h4 id="faq-local">',
        through: `          </ul>

          <h4 id="faq-disable">`,
        to: `          <h4 id="faq-local">
            Do the speed controls work for local videos and in private windows?
          </h4>
          <p>
            Yes. In Pale Moon and Basilisk the extension runs on local files (e.g. File &gt; Open
            File) and in private windows without any extra permissions.
          </p>

          <h4 id="faq-disable">`,
      },
      [
        // UXP: upstream's text contradicts its own settings.load() and
        // speed-resolution tests — a matching site rule wins at page load.
        `            When <code>rememberSpeed</code> is <strong>on</strong>, the last speed you set is stored
            and persists across sessions. This stored speed <strong>takes precedence</strong> over
            site rule defaults. To let a site rule win again, either turn off
            <code>rememberSpeed</code> or manually reset to 1x.`,
        `            When <code>rememberSpeed</code> is <strong>on</strong>, the last speed you set is stored
            and persists across sessions. On a site with a matching rule, the rule's speed is still
            the starting speed; a speed you choose there takes over for the rest of the page and is
            remembered for sites without a rule.`,
      ],
    ],
  },

  'ui/options/options.css': {
    dest: 'chrome/content/options/options.css',
    wrap: false,
    edits: [
      // UXP: options.xul — the HTML root and body rules move to their
      // stand-ins, after the rules for the XUL window and the viewport.
      [
        `html {
  max-width: 720px;`,
        `/* UXP: options.xul. The XUL window and #vsc-viewport stand in for the HTML
   document's root and scrolling viewport: the viewport is pinned to the
   window's edges and scrolls the page — fixed, because as a box child of the
   XUL window it would be laid out at its full content height and never
   scroll — and paints the canvas background (an HTML root background covers
   the whole viewport). It also restores what an HTML page starts from: the
   medium font size (XUL windows use the small UI font) and selectable text
   (XUL turns selection off). options.js focuses it so the keyboard scrolls
   it. #vsc-html and #vsc-body take upstream's html and body rules. */
window {
  -moz-appearance: none;
  background-color: var(--md-surface);
}

#vsc-viewport {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  overflow: auto;
  outline: none;
  background-color: var(--md-surface);
  font-size: medium;
  -moz-user-select: text;
}

#vsc-html {
  max-width: 720px;`,
      ],
      [
        `body {
  margin: 0;
  padding: 0 20px 40px;
}`,
        `#vsc-body {
  margin: 0;
  padding: 0 20px 40px;
}`,
      ],
      // UXP: the static rows carry classes instead (options.xul); Goanna
      // without :has() would drop these rules and lay the editors out beside
      // their labels. The dynamic `.row.customs:has(...)` rules stay and
      // degrade to a slightly wider shortcut row.
      { every: '.row:has(#site-rules-container)', to: '.row.row-site-rules', count: 2 },
      { every: '.row:has(#controllerCSS)', to: '.row.row-css', count: 2 },
      // UXP: Goanna knows only the prefixed property; without it a <select>
      // shows the native arrow on top of upstream's SVG one.
      { every: '  appearance: none;\n', to: '  -moz-appearance: none;\n  appearance: none;\n', count: 2 },
      // UXP: :-moz-focusring is Goanna's :focus-visible. Separate rules, since
      // an engine missing either pseudo-class drops the whole rule.
      [
        `.header-tab:focus-visible {
  color: var(--md-on-surface);
}
`,
        `.header-tab:focus-visible {
  color: var(--md-on-surface);
}

.header-tab:-moz-focusring {
  color: var(--md-on-surface);
}
`,
      ],
      [
        `.removeParent:focus-visible,
button:focus-visible {
  outline: 2px solid var(--md-primary);
  outline-offset: 2px;
}
`,
        `.removeParent:focus-visible,
button:focus-visible {
  outline: 2px solid var(--md-primary);
  outline-offset: 2px;
}

.removeParent:-moz-focusring,
button:-moz-focusring {
  outline: 2px solid var(--md-primary);
  outline-offset: 2px;
}
`,
      ],
    ],
  },

  'ui/options/row-renderer.js': {
    dest: 'chrome/content/options/row-renderer.js',
    wrapNote: OPTIONS_WRAP_NOTE,
    anchor: `/**
 * Create a DOM row element from a column spec and optional initial data.`,
    edits: [
      // UXP: options.xul (see createHTMLElement below). First, so the count
      // sees upstream's text only.
      { every: 'document.createElement(', to: 'createHTMLElement(', count: 6 },
      ['export function createRow(', 'function createRow('],
      [
        '      el.checked = data[col.key] ?? col.default ?? false;',
        `      el.checked =
        data[col.key] != null ? data[col.key] : col.default != null ? col.default : false;`,
      ],
      [
        '      const val = data[col.key] ?? col.default;',
        '      const val = (data[col.key] != null) ? data[col.key] : col.default;',
      ],
      [
        `  return row;
}`,
        `  return row;
}

// UXP: the options page is a XUL document (options.xul), where
// document.createElement() makes XUL elements; the page's are XHTML.
function createHTMLElement(name) {
  return document.createElementNS('http://www.w3.org/1999/xhtml', name);
}

// UXP: stands in for upstream's ES module exports (options.js reads them).
window.VSC = window.VSC || {};
window.VSC.createRow = createRow;
window.VSC.createHTMLElement = createHTMLElement;`,
      ],
    ],
  },

  'ui/options/options.js': {
    dest: 'chrome/content/options/options.js',
    wrapNote: OPTIONS_WRAP_NOTE,
    edits: [
      // UXP: options.xul (see createHTMLElement / pageBody below). First, so
      // the counts see upstream's text only.
      { every: 'document.createElement(', to: 'createHTMLElement(', count: 3 },
      { every: 'document.body', to: 'pageBody()', count: 6 },
      {
        from: '// Core utilities and constants - must load first',
        through: "import { createRow } from './row-renderer.js';",
        to: `// UXP: options.xul loads the modules upstream bundles here as <script>
// tags, before this file: key-maps, controller-css-defaults, constants,
// logger, chrome-storage (the chrome.storage shim over the prefs),
// storage-manager, settings and row-renderer.`,
      },
      [
        'let keyBindings = [];',
        `// UXP: row-renderer.js publishes createRow and createHTMLElement on
// window.VSC. options.xul is a XUL document: document.createElement() would
// make XUL elements, and there is no document.body — the page's body is the
// XHTML #vsc-body.
const { createRow, createHTMLElement } = window.VSC;
const pageBody = () => document.getElementById('vsc-body');

let keyBindings = [];`,
      ],
      [
        '    highlight.innerHTML = `${highlightCSS(textarea.value)}\\n`;',
        `    // UXP: in a XUL document innerHTML parses as XML, which rejects what
    // the HTML parser forgives (stray control characters): show plain text.
    try {
      highlight.innerHTML = \`\${highlightCSS(textarea.value)}\\n\`;
    } catch (e) {
      highlight.textContent = \`\${textarea.value}\\n\`;
    }`,
      ],
      { every: '} catch {', to: '} catch (e) {', count: 3 },
      [
        '  const kc = binding.keyCode ?? binding.key;',
        '  const kc = (binding.keyCode != null) ? binding.keyCode : binding.key;',
      ],
      [
        '    : layoutMap?.get(e.code) || window.VSC.Constants.displayKeyFromCode(e.code) || e.key;',
        `    : (layoutMap && layoutMap.get(e.code)) ||
      window.VSC.Constants.displayKeyFromCode(e.code) ||
      e.key;`,
      ],
      [
        '  input.keyCode = binding.keyCode ?? binding.key;',
        '  input.keyCode = (binding.keyCode != null) ? binding.keyCode : binding.key;',
      ],
      ['    return s ?? null;', '    return (s != null) ? s : null;'],
      [
        "    document.getElementById('controllerCSS').value = storage.customCSS ?? '';",
        `    document.getElementById('controllerCSS').value =
      (storage.customCSS != null) ? storage.customCSS : '';`,
      ],
      [
        `  const dropped = [];
  const probe = new CSSStyleSheet();
  for (const block of blocks) {
    try {
      probe.replaceSync(block);`,
        `  const dropped = [];
  for (const block of blocks) {
    try {
      const probe = parseStyleSheet(block);`,
      ],
      [
        `    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);`,
        '    const sheet = parseStyleSheet(css);',
      ],
      [
        'function validateControllerCSS(css) {',
        `// UXP: Pale Moon has no Constructable Stylesheets (new CSSStyleSheet() /
// replaceSync()). Parse through an inert <style media="not all"> instead and
// return a snapshot with the \`cssRules\` the validator reads. Like
// replaceSync(), drop @import rules first — this privileged page must not
// fetch them either.
function parseStyleSheet(css) {
  const style = createHTMLElement('style');
  style.media = 'not all';
  style.textContent = window.VSC.stripCSSImports(css);
  pageBody().appendChild(style);
  const cssRules = Array.from(style.sheet.cssRules);
  style.remove();
  return { cssRules };
}

function validateControllerCSS(css) {`,
      ],
      [
        `document.addEventListener('DOMContentLoaded', async () => {
  // Optional: Set up storage error monitoring for debugging/telemetry`,
        `document.addEventListener('DOMContentLoaded', async () => {
  // UXP: options.xul scrolls inside #vsc-viewport, not the window; focus it so
  // PageDown, Space and the arrow keys scroll the page as in an HTML document.
  document.getElementById('vsc-viewport').focus();

  // Optional: Set up storage error monitoring for debugging/telemetry`,
      ],
      ['    const text = await file.text();', '    const text = await readFileText(file);'],
      // UXP: a shortcut without a key reads "none", not the code's "null".
      { every: ": 'null',", to: ": 'none',", count: 3 },
      ["    return 'null';", "    return 'none';"],
      { every: "    e.target.value = 'null';", to: "    e.target.value = 'none';", count: 2 },
      // UXP: say so when a key is taken already: only the first shortcut with
      // it works.
      [
        `function notifyRecorded(input) {
  input.dispatchEvent(new Event('input', { bubbles: true }));
}`,
        `function notifyRecorded(input) {
  input.dispatchEvent(new Event('input', { bubbles: true }));
  markDuplicateKeys();
}

/** UXP: a note under every shortcut whose key an earlier one already has. */
function markDuplicateKeys() {
  document.querySelectorAll('.shortcut-duplicate').forEach((note) => note.remove());
  const taken = new Map();
  document.querySelectorAll('.customs').forEach((row) => {
    const input = row.querySelector('.customKey');
    const key = input.code || input.keyCode;
    if (!key) {
      return;
    }
    const mods = input.modifiers || {};
    const chord = JSON.stringify([key, !!mods.ctrl, !!mods.alt, !!mods.shift, !!mods.meta]);
    const select = row.querySelector('.customDo');
    if (!taken.has(chord)) {
      taken.set(chord, select.options[select.selectedIndex].textContent);
      return;
    }
    const note = createHTMLElement('span');
    note.className = 'shortcut-duplicate';
    note.textContent = \`Not used: this key is already set for "\${taken.get(chord)}" above.\`;
    note.style.cssText = 'display:block;color:#c57600;font-size:11px;margin-top:2px;';
    input.parentNode.insertBefore(note, input.nextSibling);
  });
}`,
      ],
      [
        `        setShortcutInput(row.querySelector('.customKey'), item);
      }
    }
`,
        `        setShortcutInput(row.querySelector('.customKey'), item);
      }
    }
    markDuplicateKeys();
`,
      ],
      [
        `      event.target.closest('.row').remove();
      markDirty();`,
        `      event.target.closest('.row').remove();
      markDuplicateKeys();
      markDirty();`,
      ],
      // UXP: upstream stores whatever was typed into the number fields.
      [
        `// Validates settings before saving
function validate() {`,
        `/** UXP: what is wrong with the number fields, or null. */
function numberProblem() {
  const read = (field) => (field.value.trim() === '' ? NaN : Number(field.value));
  const opacity = read(document.getElementById('controllerOpacity'));
  if (!(opacity >= 0 && opacity <= 1)) {
    return 'Controller opacity must be a number from 0 to 1.';
  }
  const size = read(document.getElementById('controllerButtonSize'));
  if (!(size >= 1 && size <= 200)) {
    return 'Controller button size must be a number from 1 to 200.';
  }
  for (const row of document.querySelectorAll('.customs')) {
    const select = row.querySelector('.customDo');
    if (
      !window.VSC.Constants.CUSTOM_ACTIONS_NO_VALUES.includes(select.value) &&
      !(read(row.querySelector('.customValue')) > 0)
    ) {
      return \`"\${select.options[select.selectedIndex].textContent}" needs a value above 0.\`;
    }
  }
  return null;
}

// Validates settings before saving
function validate() {`,
      ],
      [
        `  return valid;
}

// Saves options using VideoSpeedConfig system
async function save_options() {
  if (validate() === false) {
    return;
  }
`,
        `  const problem = numberProblem();
  if (problem) {
    status.textContent = \`Error: \${problem}\`;
    status.classList.add('show', 'error');
    valid = false;
    window.validationTimeout = setTimeout(() => {
      status.textContent = '';
      status.classList.remove('show', 'error');
    }, 5000);
  }

  return valid;
}

// Saves options using VideoSpeedConfig system. UXP: resolves to whether they
// were saved, as do restore_defaults and handleImportFile: the Save button
// marked everything saved also when it was not.
async function save_options() {
  if (validate() === false) {
    return false;
  }
`,
      ],
      [
        `        status.classList.remove('show', 'error');
      }, 3000);
    }
  } catch (error) {
    console.error('Failed to save options:', error);`,
        `        status.classList.remove('show', 'error');
      }, 3000);
    }
    return ok;
  } catch (error) {
    console.error('Failed to save options:', error);`,
      ],
      [
        `    status.textContent = 'Default options restored';
    status.classList.add('success');
    setTimeout(() => {
      status.textContent = '';
      status.classList.remove('show', 'success');
    }, 2000);`,
        `    status.textContent = 'Default options restored';
    status.classList.add('success');
    setTimeout(() => {
      status.textContent = '';
      status.classList.remove('show', 'success');
    }, 2000);
    return true;`,
      ],
      [
        `    status.textContent = 'Settings imported successfully';
    status.classList.remove('error');
    status.classList.add('show', 'success');
    setTimeout(() => {
      status.textContent = '';
      status.classList.remove('show', 'success');
    }, 2000);`,
        `    status.textContent = 'Settings imported successfully';
    status.classList.remove('error');
    status.classList.add('show', 'success');
    setTimeout(() => {
      status.textContent = '';
      status.classList.remove('show', 'success');
    }, 2000);
    return true;`,
      ],
      [
        `    await save_options();
    markClean();`,
        `    if (await save_options()) {
      markClean();
    }`,
      ],
      [
        `    await restore_defaults();
    markDirty();`,
        `    if (await restore_defaults()) {
      markClean();
    }`,
      ],
      [
        "  document.getElementById('importFile').addEventListener('change', handleImportFile);",
        `  document.getElementById('importFile').addEventListener('change', async (e) => {
    e.stopPropagation(); // choosing a file edits nothing
    if (await handleImportFile(e)) {
      markClean();
    }
  });`,
      ],
      // UXP: Goanna fires focus and blur at the document itself, too, which has
      // no classList.
      [
        '    if (!event.target.classList.contains(className)) {',
        '    if (!event.target.classList || !event.target.classList.contains(className)) {',
      ],
      [
        `/**
 * Import settings from a JSON file. Validates structure before applying.
 */`,
        `// UXP: Blob.text() is newer than some Goanna builds; FileReader reads the
// same text everywhere.
function readFileText(file) {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

/**
 * Import settings from a JSON file. Validates structure before applying.
 */`,
      ],
      // UXP: the fork's repository (install.rdf homepageURL).
      [
        "    window.open('https://github.com/igrigorik/videospeed');",
        "    window.open('https://github.com/SecondCityOsD/videospeed');",
      ],
      [
        "    window.open('https://github.com/igrigorik/videospeed/issues');",
        "    window.open('https://github.com/SecondCityOsD/videospeed/issues');",
      ],
      [
        `  document.addEventListener('beforeinput', (event) => {
    eventCaller(event, 'customValue', inputFilterNumbersOnly);
  });`,
        `  document.addEventListener('beforeinput', (event) => {
    eventCaller(event, 'customValue', inputFilterNumbersOnly);
  });
  // UXP: Goanna builds without the beforeinput event get the same filter from
  // keypress (typed characters) and paste.
  if (!('onbeforeinput' in pageBody())) {
    const filterInput = (event, inputType, data) => {
      eventCaller(
        { target: event.target, inputType, data, preventDefault: () => event.preventDefault() },
        'customValue',
        inputFilterNumbersOnly
      );
    };
    document.addEventListener('keypress', (event) => {
      // Shortcuts (Ctrl+V, Alt+menu keys) insert nothing; AltGr reports
      // Ctrl+Alt and does type a character.
      if (event.charCode && !event.metaKey && event.ctrlKey === event.altKey) {
        filterInput(event, 'insertText', String.fromCharCode(event.charCode));
      }
    });
    document.addEventListener('paste', (event) => {
      if (event.clipboardData) {
        filterInput(event, 'insertFromPaste', event.clipboardData.getData('text/plain'));
      }
    });
  }`,
      ],
    ],
  },
};

// ---------------------------------------------------------------------------
// Fork-native files: rewritten for UXP instead of generated from upstream,
// because upstream's version is built on something Pale Moon lacks. Listed so
// the inventory is complete; on every upgrade, review each one by hand against
// the upstream file(s) it tracks.
// ---------------------------------------------------------------------------
const NATIVE = {
  'content/restart.js': 'nothing upstream (a document.write() page starts over)',
  'core/rate-watch.js': 'nothing upstream (Goanna delivers ratechange late)',
  'ui/controller-placement.js':
    'upstream ShadowDOMManager.calculatePosition() (measured from the host, and kept current)',
  'ui/shadow-dom.js':
    'upstream ui/shadow-dom.js (plain-DOM controller instead of a shadow root)',
  'styles/controller-css-defaults.js':
    'upstream styles/inject.css + styles/controller-css-defaults.js (no manifest CSS; :has() lists split; inner controller CSS + the sheets overlay.js loads)',
};

// ---------------------------------------------------------------------------

/**
 * Apply one registry entry to upstream text. Returns { text, problems }.
 */
function generate(rel, upstreamText) {
  const { anchor = DEFAULT_ANCHOR, edits, wrap = true, wrapNote = PAGE_WRAP_NOTE } = PORTS[rel];
  const problems = [];
  let text = upstreamText.replace(/\r\n/g, '\n');
  const countOf = (needle) => text.split(needle).length - 1;
  for (const edit of edits) {
    if (!Array.isArray(edit) && edit.every !== undefined) {
      const found = countOf(edit.every);
      if (found !== edit.count) {
        problems.push(
          `edit expected exactly ${edit.count} matches, found ${found}:\n      ${edit.every.split('\n')[0]}`
        );
        continue;
      }
      text = text.split(edit.every).join(edit.to);
      continue;
    }
    const { from, through, to } = Array.isArray(edit) ? { from: edit[0], to: edit[1] } : edit;
    const markers = through === undefined ? [from] : [from, through];
    const bad = markers.filter((marker) => countOf(marker) !== 1);
    if (bad.length) {
      for (const marker of bad) {
        problems.push(
          `edit expected exactly 1 match, found ${countOf(marker)}:\n      ${marker.split('\n')[0]}`
        );
      }
      continue;
    }
    const start = text.indexOf(from);
    const end = through === undefined ? start + from.length : text.indexOf(through) + through.length;
    if (end < start + from.length) {
      problems.push(`range edit: 'through' precedes 'from':\n      ${from.split('\n')[0]}`);
      continue;
    }
    text = text.slice(0, start) + to + text.slice(end);
  }
  if (!wrap) {
    return { text, problems };
  }
  const at = text.indexOf(anchor);
  if (at === -1 || text.indexOf(anchor, at + 1) !== -1) {
    problems.push(`IIFE anchor must occur exactly once: ${anchor}`);
  } else {
    text = text.slice(0, at) + iifeOpen(wrapNote) + text.slice(at).replace(/\n*$/, '\n') + IIFE_CLOSE;
  }
  return { text, problems };
}

function main(argv) {
  let write = false;
  let upstream = path.join(upstreamRoot, 'src');
  const only = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--write') write = true;
    else if (argv[i] === '--upstream') upstream = path.resolve(argv[++i]);
    else only.push(argv[i].replace(/\\/g, '/').replace(/^src\//, ''));
  }
  const unknown = only.filter((rel) => !PORTS[rel]);
  if (unknown.length) {
    console.error(`Not in the port registry: ${unknown.join(', ')}`);
    return 2;
  }

  let failures = 0;
  // Fork-native scripts are held to the same engine floor.
  const floorProblems = (name, text) => {
    const found = floorViolations(text).map(({ line, what }) => `line ${line}: ${what}`);
    if (found.length) {
      failures++;
      console.error(`FLOOR ${name}: newer than Pale Moon 28\n    ${found.join('\n    ')}`);
    }
    return found.length > 0;
  };
  for (const rel of only.length ? only : Object.keys(PORTS)) {
    const forkPath = path.join(repoRoot, PORTS[rel].dest || path.join('src', rel));
    const { text, problems } = generate(rel, fs.readFileSync(path.join(upstream, rel), 'utf8'));
    if (problems.length) {
      failures++;
      console.error(`FAIL ${rel}\n    ${problems.join('\n    ')}`);
      continue;
    }
    if (rel.endsWith('.js') && floorProblems(rel, text)) {
      continue;
    }
    if (write) {
      fs.writeFileSync(forkPath, text);
      console.log(`wrote ${rel}`);
      continue;
    }
    const current = fs.existsSync(forkPath)
      ? fs.readFileSync(forkPath, 'utf8').replace(/\r\n/g, '\n')
      : null;
    if (current === text) {
      console.log(`ok   ${rel}`);
    } else {
      failures++;
      console.error(
        `DIFF ${rel}: fork file ${current === null ? 'is missing' : 'differs from upstream + registered edits'}`
      );
    }
  }

  // Full runs also account for every other src/ file: fork-native ones must
  // exist, and the rest are reported as still on their pre-upgrade code.
  if (!only.length) {
    for (const [rel, tracks] of Object.entries(NATIVE)) {
      const nativePath = path.join(repoRoot, 'src', rel);
      if (fs.existsSync(nativePath)) {
        if (!floorProblems(rel, fs.readFileSync(nativePath, 'utf8'))) {
          console.log(`native ${rel} — tracks ${tracks}`);
        }
      } else {
        failures++;
        console.error(`MISSING native ${rel}`);
      }
    }
    const unported = fs
      .readdirSync(path.join(repoRoot, 'src'), { recursive: true })
      .map((rel) => rel.replace(/\\/g, '/'))
      .filter((rel) => rel.endsWith('.js') && !PORTS[rel] && !NATIVE[rel])
      .sort();
    if (unported.length) {
      console.log(`not yet ported (${unported.length}): ${unported.join(', ')}`);
    }
  }
  return failures ? 1 : 0;
}

process.exitCode = main(process.argv.slice(2));

/**
 * DOM utility functions for Video Speed Controller
 */

// UXP: the fork runs every module as its own classic script in page scope;
// upstream gets one esbuild IIFE around the whole bundle. This wrapper keeps
// top-level bindings out of the page's global lexical scope, where a site
// script declaring the same name would throw a redeclaration SyntaxError.
(function () {
'use strict';

window.VSC = window.VSC || {};
window.VSC.DomUtils = {};

/**
 * Check if we're running in an iframe
 * @returns {boolean} True if in iframe
 */
window.VSC.DomUtils.inIframe = function () {
  try {
    return window.self !== window.top;
  } catch (e) {
    return true;
  }
};

/**
 * Get all elements in shadow DOMs recursively
 * @param {Element} parent - Parent element to search
 * @param {number} maxDepth - Maximum recursion depth to prevent infinite loops
 * @returns {Array<Element>} Flattened array of all elements
 */
window.VSC.DomUtils.getShadow = function (parent, maxDepth = 10) {
  const result = [];
  const visited = new WeakSet(); // Prevent infinite loops

  function getChild(element, depth = 0) {
    // Prevent infinite recursion and excessive depth
    if (depth > maxDepth || visited.has(element)) {
      return;
    }

    visited.add(element);

    if (element.firstElementChild) {
      let child = element.firstElementChild;
      do {
        result.push(child);
        getChild(child, depth + 1);

        // Only traverse shadow roots if we haven't exceeded depth limit
        if (child.shadowRoot && depth < maxDepth - 2) {
          // Always handle shadow roots synchronously to maintain function contract
          result.push(...window.VSC.DomUtils.getShadow(child.shadowRoot, maxDepth - depth));
        }

        child = child.nextElementSibling;
      } while (child);
    }
  }

  getChild(parent);
  return result.flat(Infinity);
};

/**
 * Find nearest parent of same size as video parent
 * @param {Element} element - Starting element
 * @returns {Element} Parent element
 */
window.VSC.DomUtils.findVideoParent = function (element) {
  let parentElement = element.parentElement;

  while (
    parentElement.parentNode &&
    parentElement.parentNode.offsetHeight === parentElement.offsetHeight &&
    parentElement.parentNode.offsetWidth === parentElement.offsetWidth
  ) {
    parentElement = parentElement.parentNode;
  }

  return parentElement;
};

// UXP: upstream starts once the page has finished loading, so that a page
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
 * Initialize document when ready
 * @param {Document} document - Document to initialize
 * @param {Function} callback - Callback to run when ready
 */
window.VSC.DomUtils.initializeWhenReady = function (document, callback) {
  window.VSC.logger.debug('Begin initializeWhenReady');

  const handleWindowLoad = () => {
    callback(window.document);
  };

  window.addEventListener('load', handleWindowLoad, { once: true });

  if (document) {
    if (document.readyState === 'complete') {
      callback(document);
    } else {
      const handleReadyStateChange = () => {
        if (document.readyState === 'complete') {
          document.removeEventListener('readystatechange', handleReadyStateChange);
          callback(document);
        }
      };
      document.addEventListener('readystatechange', handleReadyStateChange);
      window.VSC.DomUtils.after(START_LIMIT_MS, handleWindowLoad);
    }
  }

  window.VSC.logger.debug('End initializeWhenReady');
};

/**
 * Run read-only work below the page's own tasks.
 *
 * A background-priority task only gets a turn when the page has no
 * user-visible work queued, and a `scheduler.yield()` inside it inherits
 * that priority. Plain `scheduler.yield()` would instead resume ahead of the
 * page's queued timers and tasks, which is the wrong manners for an
 * extension. Falls back to an idle callback where the scheduler is missing.
 * @param {Function} task - Sync or async work to run
 * @returns {Promise} Settles with the task
 */
window.VSC.DomUtils.runInBackground = function (task) {
  const scheduler = window.scheduler;
  if (scheduler && typeof scheduler.postTask === 'function') {
    return scheduler.postTask(task, { priority: 'background' });
  }
  return new Promise((resolve, reject) => {
    const run = () => Promise.resolve().then(task).then(resolve, reject);
    window.VSC.DomUtils.whenIdle(run);
  });
};

/**
 * Give the page a turn from inside runInBackground() work, then resume.
 * `scheduler.yield()` is newer than our minimum Chrome; queuing an empty
 * background task and resuming behind it has the same effect.
 * @returns {Promise<void>}
 */
window.VSC.DomUtils.yieldToPage = function () {
  const scheduler = window.scheduler;
  if (scheduler && typeof scheduler.yield === 'function') {
    return scheduler.yield();
  }
  if (scheduler && typeof scheduler.postTask === 'function') {
    return scheduler.postTask(() => {}, { priority: 'background' });
  }
  return new Promise((resolve) => window.VSC.DomUtils.after(0, resolve));
};

/**
 * Check if element or its children are video/audio elements
 * Recursively searches through nested shadow DOM structures
 * @param {Element} node - Node to check
 * @param {boolean} audioEnabled - Whether to check for audio elements
 * @returns {Array<Element>} Array of media elements found
 */
window.VSC.DomUtils.findMediaElements = function (node, audioEnabled = false) {
  if (!node) {
    return [];
  }

  const mediaElements = [];
  const selector = audioEnabled ? 'video,audio' : 'video';

  // Check the node itself
  if (node && node.matches && node.matches(selector)) {
    mediaElements.push(node);
  }

  // Check children
  if (node.querySelectorAll) {
    mediaElements.push(...Array.from(node.querySelectorAll(selector)));
  }

  // Recursively check shadow roots
  if (node.shadowRoot) {
    mediaElements.push(...window.VSC.DomUtils.findShadowMedia(node.shadowRoot, selector));
  }

  return mediaElements;
};

/**
 * Recursively find media elements in shadow DOM trees
 * @param {ShadowRoot|Document|Element} root - Root to search from
 * @param {string} selector - CSS selector for media elements
 * @returns {Array<Element>} Array of media elements found
 */
window.VSC.DomUtils.findShadowMedia = function (root, selector) {
  const results = [];

  // If root is an element with shadowRoot, search in its shadow first
  if (root.shadowRoot) {
    results.push(...window.VSC.DomUtils.findShadowMedia(root.shadowRoot, selector));
  }

  // Add any matching elements in current root (if it's a shadowRoot/document)
  if (root.querySelectorAll) {
    results.push(...Array.from(root.querySelectorAll(selector)));
  }

  // Recursively check all elements with shadow roots
  if (root.querySelectorAll) {
    const allElements = Array.from(root.querySelectorAll('*'));
    allElements.forEach((element) => {
      if (element.shadowRoot) {
        results.push(...window.VSC.DomUtils.findShadowMedia(element.shadowRoot, selector));
      }
    });
  }

  return results;
};

// Global variables available for both browser and testing

})();

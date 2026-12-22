/**
 * Clears the way for a second run in the same document — fork-native, no
 * upstream counterpart. Runs before every other page script.
 *
 * overlay.js injects again when a document gets a new <html>, which is what
 * document.open()/write() does to a page. The page keeps its window, so the
 * first run is still there, but deaf: rewriting a document drops every event
 * listener in it. Left alone, it would also keep the second run from starting:
 * several modules, and inject.js itself, skip what is already defined.
 */

// Wrapped like every src/ module (see CLAUDE.md).
(function () {
'use strict';

const running = window.VSC_controller;
if (!running || running.root === document.documentElement) {
  return;
}

try {
  // Every controller, also those whose media the rewrite threw out: they hold
  // timers and window listeners.
  window.VSC.stateManager.controllers.forEach((info) => {
    if (info.controller) {
      info.controller.remove();
    }
  });
  running.teardown();
} catch (e) {
  console.error('[VSC] Clearing the previous run failed:', e);
}
delete window.VSC_controller;
delete window.VSC;

})();

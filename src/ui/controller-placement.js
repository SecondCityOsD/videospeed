/**
 * Controller placement — fork-native, no upstream counterpart.
 *
 * Upstream computes a controller's place once, right after inserting it, from
 * the rectangle of `video.offsetParent`. That is the wrong origin wherever the
 * video has no positioned ancestor (offsetParent is <body>, but the host is
 * positioned against the page, so the body's margin pushed the badge out of
 * the video), and a page that moves its video later leaves the controller
 * behind. Here the place is measured from the host itself and kept current.
 *
 * A controller has one of two homes:
 *   - next to the video, where the site handler wants it. The host sits at the
 *     origin of its containing block; `.vsc-ctrl` inside it is offset to the
 *     video. Site rules that make the host `position: relative` (YouTube,
 *     Netflix, ...) place it themselves, so it gets no offset.
 *   - in <body>, pinned over the video with position: fixed, where the first
 *     home would break it (mustEscape). In fullscreen it moves into the
 *     fullscreen element for as long as that lasts (moveIntoView).
 *
 * Wherever it is, it is hidden while the video is scrolled out of a box, and
 * shown again once a video that was not to be seen is.
 *
 * Every tracked controller of a window shares one set of listeners and one
 * timer, which run only while there is something to track.
 */

// Wrapped like every src/ module: keeps ControllerPlacement out of the page's
// global lexical scope (see CLAUDE.md).
(function () {
'use strict';

window.VSC = window.VSC || {};

// Scrolling, resizing and fullscreen changes are followed at once; everything
// else that can move a video (a banner sliding in, an animated ancestor) has
// no event of its own and is picked up by this timer.
const FOLLOW_INTERVAL_MS = 500;

// A page can throw the controller out: a framework redrawing a player's
// container, a script that removes elements it does not know. It is put back,
// but not forever against a page that keeps removing it. The count starts over
// once the controller has stayed for STAYED_TICKS timer ticks.
const MAX_REINSERTS = 5;
const STAYED_TICKS = 10;

/** window → { placements, stop() } */
const trackers = new WeakMap();

/** The shadow root a node is in, or null. */
function shadowRootOf(node) {
  let top = node;
  while (top.parentNode) {
    top = top.parentNode;
  }
  return top.nodeType === Node.DOCUMENT_FRAGMENT_NODE && top.host ? top : null;
}

/**
 * The fullscreen element, or null. For one inside a shadow root (archive.org,
 * nytimes.com) the document names the root's host, and the root the element.
 */
function fullscreenElement(doc) {
  let element = doc.fullscreenElement || doc.mozFullScreenElement || null;
  while (element && element.shadowRoot && element.shadowRoot.fullscreenElement) {
    element = element.shadowRoot.fullscreenElement;
  }
  return element;
}

/**
 * Put a pinned host where it shows: into <body>, or into the element that is
 * fullscreen, as nothing outside of that one is drawn.
 *
 * In there it is position: absolute, which the fullscreen element (always
 * position: fixed itself) is the containing block of. position: fixed could
 * belong to an ancestor of that element with a transform or will-change
 * (twitch.tv), and the engine then draws it underneath the fullscreen element.
 * @param {HTMLElement} host
 * @param {Element|null} fullscreen - See fullscreenElement
 */
function moveIntoView(host, fullscreen) {
  // The root element is the exception: it does not become position: fixed.
  const inside = fullscreen && fullscreen !== host.ownerDocument.documentElement;
  host.style.setProperty('position', inside ? 'absolute' : 'fixed', 'important');
  // Children of an element with a shadow root show only where its page put a
  // <slot> for them; what is in the root shows.
  const home = fullscreen ? fullscreen.shadowRoot || fullscreen : host.ownerDocument.body;
  if (host.parentNode !== home) {
    home.appendChild(host);
    // Selects the sheet overlay.js loads for this (shadowSheetCSS).
    host.classList.toggle('vsc-shadowed', shadowRootOf(host) !== null);
  }
}

/** The elements around a node, nearest first, stepping out of shadow roots. */
function ancestorsOf(node) {
  const found = [];
  for (let el = node.parentNode; el && el.nodeType !== Node.DOCUMENT_NODE; el = el.parentNode) {
    if (el.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
      el = el.host;
      if (!el) {
        break;
      }
    }
    found.push(el);
  }
  return found;
}

/** Follow every placement of one window until the last one is released. */
function createTracker(view) {
  const doc = view.document;
  const placements = new Set();
  const updateAll = () => placements.forEach((placement) => placement.update());

  // At most one round of measuring per frame, however many events arrive.
  let framePending = false;
  const schedule = () => {
    if (framePending) {
      return;
    }
    framePending = true;
    view.requestAnimationFrame(() => {
      framePending = false;
      updateAll();
    });
  };
  const onFullscreen = () => {
    placements.forEach((placement) => placement.enterFullscreen(fullscreenElement(doc)));
    updateAll();
  };
  const tick = () => {
    if (!doc.hidden) {
      placements.forEach((placement) => placement.tick());
    }
  };

  // capture: a scroll inside any scrollable ancestor moves the video, too.
  view.addEventListener('scroll', schedule, true);
  view.addEventListener('resize', schedule);
  doc.addEventListener('fullscreenchange', onFullscreen, true);
  doc.addEventListener('mozfullscreenchange', onFullscreen, true);
  const timer = view.setInterval(tick, FOLLOW_INTERVAL_MS);

  return {
    placements,
    stop() {
      view.removeEventListener('scroll', schedule, true);
      view.removeEventListener('resize', schedule);
      doc.removeEventListener('fullscreenchange', onFullscreen, true);
      doc.removeEventListener('mozfullscreenchange', onFullscreen, true);
      view.clearInterval(timer);
    },
  };
}

class ControllerPlacement {
  /**
   * @param {HTMLMediaElement} video
   * @param {HTMLElement} host - <vsc-controller>, already in the document
   * @param {Function} insert - Puts the host into the document (again)
   */
  constructor(video, host, insert) {
    this.video = video;
    this.host = host;
    this.insert = insert;
    this.inner = window.VSC.ShadowDOMManager.getController(
      window.VSC.ShadowDOMManager.getRoot(host)
    );
    // The offset this class gave `.vsc-ctrl`. Dragging moves it on from there,
    // so updates move it by the difference and keep the user's drag.
    this.offset = { top: 0, left: 0 };
    this.scrolledAway = false;
    this.reinserts = 0;
    this.ticksInPlace = 0;

    this.view = host.ownerDocument.defaultView;
    if (!trackers.has(this.view)) {
      trackers.set(this.view, createTracker(this.view));
    }
    trackers.get(this.view).placements.add(this);
    this.update();
  }

  /** Stop following the video. */
  release() {
    const tracker = trackers.get(this.view);
    if (!tracker || !tracker.placements.delete(this)) {
      return;
    }
    if (tracker.placements.size === 0) {
      tracker.stop();
      trackers.delete(this.view);
    }
  }

  /**
   * Whether the host is in <body>, or in the fullscreen element, pinned over
   * the video (see pin). Only moveIntoView gives it an inline position.
   */
  isPinned() {
    return this.host.style.position !== '';
  }

  /** Follow the video: be where it is now, and out of sight when it is. */
  update() {
    if (!this.video.isConnected || !this.host.isConnected) {
      return;
    }
    const rect = this.video.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      return; // not laid out: keep the last place until it is shown
    }
    this.moveOver(rect);
    this.hideIfScrolledAway();
  }

  /** @private */
  moveOver(rect) {
    if (this.host.getClientRects().length === 0) {
      return; // inside something hidden: nothing to measure from
    }
    const style = this.view.getComputedStyle(this.host);
    if (this.isPinned()) {
      const origin = this.originOf(style);
      this.host.style.setProperty('top', `${rect.top - origin.top}px`, 'important');
      this.host.style.setProperty('left', `${rect.left - origin.left}px`, 'important');
      this.moveInner(0, 0);
      return;
    }
    // A drag computes from where it started; do not move the ground under it.
    if (this.inner.classList.contains('dragging')) {
      return;
    }
    if (style.position === 'relative') {
      this.moveInner(0, 0);
      return;
    }
    const origin = this.originOf(style);
    // A video that starts above or left of its container is clipped there.
    this.moveInner(Math.max(rect.top - origin.top, 0), Math.max(rect.left - origin.left, 0));
  }

  /**
   * Where the host would be without its own `top`, `left` and margins. On a
   * host next to its video those are 0 unless a site or custom rule nudges the
   * controller, and a nudge that is wanted must not be measured away. For a
   * pinned host this is the corner of the window or of the fullscreen element,
   * but a <body> with a transform moves it.
   * @param {CSSStyleDeclaration} style - The host's computed style
   * @private
   */
  originOf(style) {
    const { top, left } = this.host.getBoundingClientRect();
    const px = (name) => parseFloat(style[name]) || 0;
    return { top: top - px('top') - px('marginTop'), left: left - px('left') - px('marginLeft') };
  }

  /** @private */
  moveInner(top, left) {
    const style = this.inner.style;
    const down = top - this.offset.top;
    const right = left - this.offset.left;
    // Subpixel noise is not a move.
    if (Math.abs(down) < 0.5 && Math.abs(right) < 0.5) {
      return;
    }
    style.top = `${(parseFloat(style.top) || 0) + down}px`;
    style.left = `${(parseFloat(style.left) || 0) + right}px`;
    this.offset = { top, left };
  }

  /**
   * A video scrolled out of a scrolling box is cut off at the box's edge. The
   * controller need not be inside that box, and would float over whatever is
   * there instead.
   * @private
   */
  hideIfScrolledAway() {
    const box = this.inner.getBoundingClientRect();
    const away =
      box.width > 0 && this.isCutOff(box.left + box.width / 2, box.top + box.height / 2);
    if (away !== this.scrolledAway) {
      this.scrolledAway = away;
      this.inner.style.visibility = away ? 'hidden' : '';
    }
  }

  /**
   * Whether a point on the video is outside a scrolled box around it.
   * @private
   */
  isCutOff(x, y) {
    const { documentElement, scrollingElement } = this.host.ownerDocument;
    const boxes = ancestorsOf(this.video).filter(
      (el) => el !== documentElement && el !== scrollingElement
    );
    // The common case ends here, without asking for any style.
    if (!boxes.some((el) => el.scrollTop !== 0 || el.scrollLeft !== 0)) {
      return false;
    }
    // Only a box in the video's chain of containing blocks cuts it off.
    let { position } = this.view.getComputedStyle(this.video);
    for (const el of boxes) {
      if (position === 'fixed') {
        return false;
      }
      const style = this.view.getComputedStyle(el);
      if (position === 'absolute' && style.position === 'static') {
        continue;
      }
      position = style.position;
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
        const edge = el.getBoundingClientRect();
        if (x < edge.left || x > edge.right || y < edge.top || y > edge.bottom) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Timer tick: put a removed controller back, show one that was hidden with
   * its video, then follow the video.
   */
  tick() {
    if (this.host.isConnected) {
      this.ticksInPlace += 1;
      if (this.ticksInPlace >= STAYED_TICKS) {
        this.reinserts = 0;
      }
    } else if (this.video.isConnected && this.reinserts < MAX_REINSERTS) {
      this.ticksInPlace = 0;
      this.reinserts += 1;
      window.VSC.logger.debug('The page removed the controller, putting it back');
      ['position', 'top', 'left'].forEach((name) => this.host.style.removeProperty(name));
      try {
        this.insert();
      } catch (e) {
        window.VSC.logger.debug(`No place for the controller: ${e.message}`);
      }
    }
    // Upstream looks again only when a style or class attribute changes. A
    // video that a stylesheet gives its size later (nytimes.com) changes none.
    const controller = this.video.vsc;
    if (controller && this.host.classList.contains('vsc-hidden')) {
      controller.updateVisibility();
    }
    this.update();
  }

  /**
   * A controller in <body> is outside the element a site makes fullscreen,
   * and so invisible exactly when it is wanted. Follow it in, and back out.
   * @param {Element|null} element - The document's fullscreen element
   */
  enterFullscreen(element) {
    // Nothing shows inside a <video> element that is fullscreen by itself.
    if (this.isPinned() && element !== this.video) {
      moveIntoView(this.host, element);
    }
  }

  /**
   * Whether a controller placed here would be unstyled or distorted, so that
   * it has to live in <body> instead.
   *
   * A page's shadow root is out of reach of the controller's CSS: the
   * controller is plain DOM styled by the document sheets overlay.js loads,
   * and the engine stops document sheets at a shadow boundary (upstream's
   * controller brings its own shadow stylesheet along). In fullscreen it goes
   * in there all the same, with a sheet that has the controller's own rules
   * only: neither site rules nor the user's custom CSS.
   *
   * An ancestor with a CSS `transform` or `zoom` (VORAPIS V3, scaled players)
   * scales everything inside it, which no rule on the controller can undo.
   * @param {Node} insertionPoint
   * @returns {boolean}
   */
  static mustEscape(insertionPoint) {
    if (shadowRootOf(insertionPoint)) {
      return true;
    }

    const doc = insertionPoint.ownerDocument;
    const view = doc.defaultView;
    for (let el = insertionPoint; el && el !== doc.documentElement; el = el.parentElement) {
      const style = view.getComputedStyle(el);
      if (style.transform && style.transform !== 'none') {
        return true;
      }
      // Not a standard property; its value is a number or 'normal'.
      if (style.zoom && style.zoom !== '1' && style.zoom !== 'normal') {
        return true;
      }
    }
    return false;
  }

  /**
   * Put a host into <body>. position: fixed escapes the ancestors' transforms
   * because <body> has none of them above it.
   * @param {HTMLElement} host
   * @param {Document} doc
   */
  static pin(host, doc) {
    host.style.setProperty('top', '0px', 'important');
    host.style.setProperty('left', '0px', 'important');
    moveIntoView(host, fullscreenElement(doc));
  }
}

window.VSC.ControllerPlacement = ControllerPlacement;

})();

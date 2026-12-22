/**
 * Notices a speed change without waiting for its event — fork-native, no
 * upstream counterpart.
 *
 * IntentClassifier takes a change the page makes for the user's own choice when
 * its `ratechange` comes within 300 ms of a click or of the site's speed key.
 * Goanna delivers media events late on busy pages (up to 0.85 s measured on
 * ted.com and youtube.com), and VSC then undid what the user had just picked.
 * Animation frames stay on time there, so for as long as the classifier would
 * accept a change, this looks at the rate itself, frame by frame, and tells
 * when it really changed once the event comes.
 */

// Wrapped like every src/ module: keeps RateWatch out of the page's global
// lexical scope (see CLAUDE.md).
(function () {
'use strict';

window.VSC = window.VSC || {};

class RateWatch {
  constructor() {
    // The last known rate of each media element, while watching.
    this.rates = new Map();
    this.gestureAt = 0; // on the events' clock
    this.startedAt = 0; // on performance.now()'s
    this.frameId = 0;
    // Changes whose event is still to come: media -> { rate, at }.
    this.sightings = new WeakMap();
  }

  /**
   * Watch these media elements from now on.
   * @param {Event} event - The user's click or key press
   * @param {HTMLMediaElement[]} mediaElements
   */
  start(event, mediaElements) {
    this.look(); // what the previous gesture did is not this one's doing
    window.cancelAnimationFrame(this.frameId);
    this.rates = new Map(mediaElements.map((media) => [media, media.playbackRate]));
    this.gestureAt = event.timeStamp;
    this.startedAt = performance.now();
    this.nextFrame();
  }

  /** @private */
  nextFrame() {
    this.frameId = window.requestAnimationFrame(() => {
      const watched = this.look();
      if (watched < window.VSC.IntentClassifier.USER_GESTURE_WINDOW_MS) {
        this.nextFrame();
      } else {
        this.rates.clear();
      }
    });
  }

  /**
   * Note the changes since the last look.
   * @returns {number} For how long this has been watching, in ms
   * @private
   */
  look() {
    const watched = performance.now() - this.startedAt;
    this.rates.forEach((before, media) => {
      const rate = media.playbackRate;
      if (rate !== before) {
        this.rates.set(media, rate);
        this.sightings.set(media, { rate, at: this.gestureAt + watched });
      }
    });
    return watched;
  }

  /**
   * When the change behind a `ratechange` was made. To be asked once for every
   * such event, as each one settles what was noticed before it.
   * @param {HTMLMediaElement} media
   * @param {Event} event
   * @returns {number} On the events' clock
   */
  changedAt(media, event) {
    const sighting = this.sightings.get(media);
    this.sightings.delete(media);
    if (this.rates.has(media)) {
      this.rates.set(media, media.playbackRate);
    }
    return sighting && sighting.rate === media.playbackRate
      ? Math.min(sighting.at, event.timeStamp)
      : event.timeStamp;
  }
}

window.VSC.RateWatch = RateWatch;

})();

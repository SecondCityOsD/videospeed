// Real sites and player libraries: find the main player, play it, and use
// VSC on it as a person would. A site that does not play in this browser at
// all is reported as such (a site fault, not a VSC one).
/* global test */

var SET = "VSC_SET_SPEED";

function round2(x) { return Math.round(x * 100) / 100; }

// The biggest visible media element (sites keep hidden spares around, and
// hide the main video while an advert plays).
function mainMedia(h, t) {
  var best = null, bestArea = 0;
  t.media().forEach(function (m) {
    var r, cs;
    try { r = h.rectInTop(m); cs = m.ownerDocument.defaultView.getComputedStyle(m); } catch (e) { return; }
    var area = r.width * r.height;
    if (m.localName === "audio" && area === 0) area = 1;
    if (cs && (cs.visibility === "hidden" || cs.opacity === "0")) area = area / 1000;
    if (area > bestArea) { best = m; bestArea = area; }
  });
  return best;
}

function describeMedia(h, t, m) {
  var r = h.rectInTop(m);
  var src = String(m.currentSrc || m.src || (m.srcObject ? "srcObject" : ""));
  var where = m.ownerDocument === t.doc ? "page" : "frame " + m.ownerDocument.location.host;
  var root = m.getRootNode && m.getRootNode();
  if (!m.isConnected) where += ", removed from the page";
  else if (root && root !== m.ownerDocument) where += ", shadow root";
  return m.localName + " " + Math.round(r.width) + "x" + Math.round(r.height) + " in " + where +
    ", source " + (src.indexOf("blob:") === 0 ? "MSE (blob:)" : src.slice(0, 70)) +
    ", duration " + (isFinite(m.duration) ? Math.round(m.duration) + " s" : m.duration) + ", readyState " + m.readyState;
}

function describePage(t) {
  var d = t.doc;
  return JSON.stringify({ url: String(d.location.href).slice(0, 100), title: d.title.slice(0, 60), readyState: d.readyState,
    videos: d.querySelectorAll("video").length, iframes: d.querySelectorAll("iframe").length });
}

// Bring the player into view, as a person scrolls to it.
function bringIntoView(h, t, v) {
  var r = h.rectInTop(v);
  if (r.top < 0 || r.top + Math.min(r.height, 200) > t.win.innerHeight) {
    t.win.scrollBy(0, r.top - Math.max(0, (t.win.innerHeight - r.height) / 2));
  }
}

// Speed while really playing: intervals where the media stalled
// (buffering) or jumped (a seek or a gap skip) are left out.
async function playRate(h, v, ms) {
  var media = 0, wall = 0, stalls = 0, jumps = 0;
  var lastT = v.currentTime, lastW = Date.now(), end = lastW + ms;
  while (Date.now() < end) {
    await h.sleep(100);
    var nowT = v.currentTime, nowW = Date.now();
    var dm = nowT - lastT, dw = (nowW - lastW) / 1000;
    if (dm <= 0) stalls++;
    else if (dm > dw * 4 + 0.05) jumps++;
    else { media += dm; wall += dw; }
    lastT = nowT; lastW = nowW;
  }
  return { rate: wall > 0.8 ? round2(media / wall) : null, played: round2(wall), stalls: stalls, jumps: jumps };
}

// Click the first visible element matching selector whose text is text.
function pressText(selector, text) {
  return async function (h, t) {
    var el = null;
    await h.until(function () {
      el = Array.prototype.filter.call(t.doc.querySelectorAll(selector), function (b) {
        return b.textContent.trim() === text && b.getBoundingClientRect().width > 0;
      })[0];
      return el;
    }, 20000);
    if (!el) { h.note("no '" + text + "' button"); return; }
    h.note("pressing '" + text + "'");
    await t.click(el, { after: 1000 });
  };
}

function inside(s) {
  return !!s.offset && s.offset.x >= 0 && s.offset.y >= 0 &&
    s.badgeRect.left + s.badgeRect.width <= s.mediaRect.left + s.mediaRect.width + 1 &&
    s.badgeRect.top + s.badgeRect.height <= s.mediaRect.top + s.mediaRect.height + 1;
}

// The player box a site would fullscreen: the highest ancestor about the
// video's size.
function playerBox(v) {
  var vr = v.getBoundingClientRect();
  var box = null;
  var el = v.parentElement;
  while (el && el !== v.ownerDocument.body) {
    var r = el.getBoundingClientRect();
    if (Math.abs(r.width - vr.width) > 60 || Math.abs(r.height - vr.height) > 120) break;
    box = el;
    el = el.parentElement;
  }
  return box;
}

var PLAY_BUTTONS = [".ytp-large-play-button", ".vjs-big-play-button", ".plyr__control--overlaid", ".jw-display-icon-container",
  ".mejs__overlay-button", "media-play-button", "[aria-label='Play']", "[aria-label='play']", "button[title='Play']", ".play-button", ".playButton"];

async function findPlayer(h, t, entry) {
  var found = null;
  try { await h.until(function () { found = mainMedia(h, t); return found; }, entry.wait || 15000, "a media element"); } catch (e) {}
  if (found) return found;
  // Click-to-load players: press the first play button there is.
  for (var i = 0; i < PLAY_BUTTONS.length; i++) {
    var b = t.doc.querySelector(PLAY_BUTTONS[i]);
    if (b && b.getBoundingClientRect().width) {
      h.note("no media yet; pressing " + PLAY_BUTTONS[i]);
      await t.click(b, { after: 500 });
      break;
    }
  }
  try { await h.until(function () { found = mainMedia(h, t); return found; }, 15000, "a media element"); } catch (e) {}
  return found;
}

async function startPlaying(h, t, v) {
  var advancing = async function (ms) {
    var t0 = v.currentTime;
    return !!(await h.until(function () { return !v.paused && v.currentTime > t0 + 0.3; }, ms));
  };
  if (await advancing(4000)) return "already playing";
  try { h.page(v).play(); } catch (e) {}
  if (await advancing(12000)) return "play()";
  await t.click(v, { after: 300 });
  if (await advancing(10000)) return "click";
  return null;
}

function discover(home, selector, filter) {
  return async function (h, t) {
    var link = null;
    try {
      await h.until(function () {
        var all = t.doc.querySelectorAll(selector);
        for (var i = 0; i < all.length; i++) {
          if (!filter || filter(all[i].href)) { link = all[i]; return true; }
        }
        return false;
      }, 20000, "a video link");
    } catch (e) {}
    if (!link) { h.note("no video link on " + home); return; }
    h.note("picked " + link.href);
    await t.navigate(link.href, { loose: true, ms: 45000, settle: 1500 });
  };
}

function site(entry) {
  test("site: " + entry.name, async function (h) {
    var url = entry.embed ? h.url("/iframe?src=" + encodeURIComponent(entry.embed)) : entry.lib ? h.url("/lib?name=" + entry.lib) : entry.url;
    var opened = Date.now();
    var t = await h.open(url, { loose: true, ms: 45000, settle: 2500 });
    var loaded = null;
    var watchLoad = function () { if (!loaded && t.doc.readyState === "complete") loaded = Date.now(); };
    watchLoad();
    if (entry.before) await entry.before(h, t);
    var v = await findPlayer(h, t, entry);
    if (!v) {
      h.note("SITE: no player appeared. " + describePage(t));
      h.shot(t, entry.name + "-noplayer");
      return;
    }
    var found = Date.now();
    bringIntoView(h, t, v);
    var how = await startPlaying(h, t, v);
    if (!how) {
      // Players that swap in a new element when asked to play.
      var other = mainMedia(h, t);
      if (other && other !== v) {
        h.note("the site replaced the player");
        v = other;
        how = await startPlaying(h, t, v);
      }
    }
    var playing = Date.now();
    h.note("player: " + describeMedia(h, t, v) + "; " + (how ? "playing (" + how + ")" : "SITE: would not play") +
      (entry.lib ? "; page title: " + t.doc.title : ""));
    await h.until(function () { watchLoad(); return t.state(v).attached; }, 45000);
    var attached = Date.now();
    var sec = function (a) { return a ? ((a - opened) / 1000).toFixed(1) + " s" : "never"; };
    h.note("timeline: player found " + sec(found) + ", playing " + (how ? sec(playing) : "never") + ", page load done " + sec(loaded) +
      ", controller " + (t.state(v).attached ? sec(attached) : "never (waited 45 s)"));
    var s = t.state(v);
    h.note("controller: " + JSON.stringify({ attached: s.attached, styled: s.styled, visible: s.visible, onTop: s.onTop, hit: s.hit, offset: s.offset, badge: s.badge }));
    h.check("controller attached", s.attached, true);
    if (!s.attached) { h.shot(t, entry.name + "-nocontroller"); return; }
    h.check("controller styled", s.styled, true);
    await t.move(v, { after: 300 });
    await t.move(v, { dx: 40, dy: 20, after: 700 });
    s = t.state(v);
    h.check("controller visible over the video", s.visible, true);
    h.ok("nothing covers the badge", s.onTop, s.hit);
    h.ok("badge over the video", inside(s), s.offset);
    h.shot(t, entry.name);

    // Keys go where a person's focus would be: the player's document.
    var target = v.ownerDocument.body || v.ownerDocument.documentElement;
    var r0 = v.playbackRate;
    await t.key("d", { target: target, after: 300 });
    h.near("D: +0.1", v.playbackRate, round2(r0 + 0.1), 0.001);
    h.check("badge follows the speed", t.state(v).badge, v.playbackRate.toFixed(2));
    await t.key("s", { target: target, after: 300 });
    h.near("S: back again", v.playbackRate, r0, 0.001);

    await h.command(SET, { speed: 2 });
    await h.sleep(300);
    h.check("popup: 2.0", v.playbackRate, 2);
    await h.sleep(4000);
    h.check("the site leaves 2.0 alone for 4 s", v.playbackRate, 2);
    if (how && isFinite(v.duration) && !entry.live) {
      var real = await playRate(h, v, 4000);
      h.note("measured speed at 2.0: " + JSON.stringify(real));
      if (real.rate === null || real.stalls + real.jumps > 2) h.note("SITE: buffering while measuring, no verdict");
      else h.ok("plays at about 2x", Math.abs(real.rate - 2) < 0.2, real.rate);
    }

    // The site changing the speed on its own (no input from the person).
    try { h.page(v).playbackRate = 1.25; } catch (e) {}
    await h.sleep(1500);
    h.note("site wrote 1.25 by itself: rate " + v.playbackRate + ", badge " + t.state(v).badge);
    h.check("badge tells the truth after the site's own change", t.state(v).badge, v.playbackRate.toFixed(2));

    // The person using the site's own speed controls. Upstream trusts a
    // site's change right after its speed key (> or <) or a click sequence
    // (a menu is two clicks deep); anything else reads as the site's own.
    var doc = v.ownerDocument;
    // (A site with its own > key, as YouTube, answers it itself.)
    var before = v.playbackRate;
    var onKey = function (e) { if (e.key === ">") v.playbackRate = 1.5; };
    doc.addEventListener("keydown", onKey);
    await t.key({ code: "Period", key: ">", keyCode: 190 }, { target: target, shift: true, after: 1500 });
    doc.removeEventListener("keydown", onKey);
    h.note("site's speed key > (test handler sets 1.5): rate " + v.playbackRate + ", badge " + t.state(v).badge);
    h.ok("site's speed key is kept", v.playbackRate !== before && v.playbackRate !== 2, v.playbackRate);
    h.check("badge shows the site's speed key choice", t.state(v).badge, v.playbackRate.toFixed(2));
    var menu = doc.createElement("button");
    menu.textContent = "speed";
    menu.style.cssText = "position:fixed;right:8px;top:8px;width:90px;height:32px;z-index:2147483647";
    doc.body.appendChild(menu);
    var clicks = 0;
    menu.addEventListener("click", function () { if (++clicks === 2) v.playbackRate = 1.75; });
    await t.click(menu, { after: 400 });
    await t.click(menu, { after: 1500 });
    menu.remove();
    h.note("site's speed menu, two clicks (site set 1.75): rate " + v.playbackRate + ", badge " + t.state(v).badge + ", clicks seen " + clicks);
    if (clicks < 2) h.note("TEST: the clicks did not reach the test menu");
    else {
      h.check("site's speed menu choice is kept", v.playbackRate, 1.75);
      h.check("badge shows the site's menu choice", t.state(v).badge, "1.75");
    }
    if (entry.siteMenu) await entry.siteMenu(h, t, v);

    await t.key("v", { target: target, after: 300 });
    h.check("V hides the controller", t.state(v).visible, false);
    await t.key("v", { target: target, after: 300 });
    h.check("V shows it again", t.state(v).visible, true);

    var offset0 = t.state(v).offset;
    t.win.scrollBy(0, 120);
    await h.sleep(600);
    var offset1 = t.state(v).offset;
    t.win.scrollBy(0, -120);
    h.check("badge stays put on the video when the page scrolls", offset1, offset0);

    var box = entry.fullscreen === false ? null : (entry.fullscreen ? v.ownerDocument.querySelector(entry.fullscreen) : playerBox(v));
    if (box) {
      try {
        await t.fullscreen(box);
        await t.move(v, { after: 600 });
        var f = t.state(v);
        h.note("fullscreen (" + box.localName + (box.id ? "#" + box.id : "") + "): " + JSON.stringify({ visible: f.visible, onTop: f.onTop, hit: f.hit, offset: f.offset }));
        h.check("fullscreen: controller visible", f.visible && f.onTop, true);
        var rf = v.playbackRate;
        await t.key("d", { target: target, after: 300 });
        h.near("fullscreen: D works", v.playbackRate, round2(rf + 0.1), 0.001);
        h.shot(t, entry.name + "-fullscreen");
        await t.exitFullscreen();
      } catch (e) {
        h.note("fullscreen not possible: " + e.message);
      }
    }
  }, { timeout: 200000 });
}

// YouTube's own speed menu, clicked like a person does.
async function youtubeMenu(h, t, v) {
  var label = function (el) { var l = el.querySelector(".ytp-menuitem-label"); return l ? l.textContent.trim() : ""; };
  var pick = function (re) {
    return Array.prototype.filter.call(t.doc.querySelectorAll(".ytp-settings-menu .ytp-menuitem"), function (el) { return re.test(label(el)); })[0];
  };
  // The 2026 speed panel: preset chips, not menu items.
  var chip = function (text) {
    return Array.prototype.filter.call(t.doc.querySelectorAll(".ytp-settings-menu *"), function (el) {
      return el.children.length === 0 && el.textContent.trim() === text && el.getBoundingClientRect().width > 0;
    })[0];
  };
  await t.move(v, { after: 500 });
  var gear = t.doc.querySelector(".ytp-settings-button");
  if (!gear) { h.note("YouTube menu: no settings button"); return; }
  await t.click(gear, { after: 800 });
  var speed = pick(/speed/i);
  if (!speed) { h.note("YouTube menu: no speed item"); return; }
  await t.click(speed, { after: 300 });
  var choice = null;
  await h.until(function () { choice = pick(/^1\.75$/) || chip("1.75"); return choice; }, 3000);
  if (!choice) {
    h.note("YouTube menu: the speed item did not open on a click; trying Enter on it");
    speed.focus();
    await t.key({ code: "Enter", key: "Enter", keyCode: 13 }, { target: speed, after: 300 });
    await h.until(function () { choice = pick(/^1\.75$/) || chip("1.75"); return choice; }, 3000);
  }
  if (!choice) {
    var items = Array.prototype.filter.call(t.doc.querySelectorAll(".ytp-settings-menu *"), function (el) { return /^\s*1\.75\s*$/.test(el.textContent); });
    h.note("YouTube menu: no 1.75 item; candidates: " + items.map(function (el) {
      var r = el.getBoundingClientRect();
      return el.localName + "." + String(el.className).split(" ").join(".") + " children " + el.children.length + " size " + Math.round(r.width) + "x" + Math.round(r.height) + " text " + JSON.stringify(el.textContent);
    }).join(" | "));
    return;
  }
  await t.click(choice, { after: 2000 });
  h.note("YouTube speed menu 1.75: rate " + v.playbackRate + ", badge " + t.state(v).badge);
  h.check("YouTube's own speed menu is kept", v.playbackRate, 1.75);
  h.check("badge shows YouTube's speed", t.state(v).badge, "1.75");
}

[
  // Video sites
  { name: "YouTube watch page", url: "https://www.youtube.com/watch?v=aqz-KE-bpKQ", fullscreen: "#movie_player", siteMenu: youtubeMenu },
  { name: "YouTube embedded on another site", embed: "https://www.youtube.com/embed/aqz-KE-bpKQ?autoplay=1&mute=1" },
  { name: "Vimeo page", url: "https://vimeo.com/1084537" },
  { name: "Vimeo embedded on another site", embed: "https://player.vimeo.com/video/1084537?autoplay=1&muted=1" },
  { name: "Dailymotion", url: "https://www.dailymotion.com/", before: discover("dailymotion", "a[href*='/video/']") },
  { name: "Twitch live", url: "https://www.twitch.tv/", live: true, wait: 25000 },
  { name: "9GAG feed", url: "https://9gag.com/trending", wait: 20000 },
  { name: "PeerTube (Framatube)", url: "https://framatube.org/videos/browse", before: discover("framatube", "a[href*='/w/']") },
  { name: "archive.org", url: "https://archive.org/details/BigBuckBunny_124" },
  { name: "TED", url: "https://www.ted.com/talks/sir_ken_robinson_do_schools_kill_creativity", wait: 25000 },
  { name: "Wikimedia Commons video", url: "https://commons.wikimedia.org/wiki/File:Big_Buck_Bunny_4K.webm" },
  { name: "Wikimedia Commons audio", url: "https://commons.wikimedia.org/wiki/File:Example.ogg", fullscreen: false },
  { name: "NYT video", url: "https://www.nytimes.com/video", wait: 25000 },
  { name: "BBC video", url: "https://www.bbc.com/video", wait: 25000 },
  // Player library demo sites
  { name: "hls.js demo site", url: "https://hlsjs.video-dev.org/demo/" },
  { name: "dash.js reference player", url: "https://reference.dashif.org/dash.js/latest/samples/dash-if-reference-player/index.html", before: pressText("button", "Load") },
  // Player libraries, current releases from their CDN, on a local page
  { name: "video.js 8 (HLS)", lib: "videojs" },
  { name: "video.js 7 (HLS)", lib: "videojs7" },
  { name: "Plyr 3", lib: "plyr" },
  { name: "hls.js 1", lib: "hlsjs" },
  { name: "dash.js 4", lib: "dashjs" },
  { name: "Shaka Player 4 with its UI", lib: "shaka" },
  { name: "MediaElement.js 7", lib: "mediaelement" },
  { name: "Clappr", lib: "clappr" },
  { name: "Media Chrome 4 (web components)", lib: "mediachrome" },
].forEach(site);

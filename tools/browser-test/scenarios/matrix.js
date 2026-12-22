// The player matrix on local pages: Shadow DOM, frames, layouts, fullscreen,
// players that come and go, navigation, windows, and hostile pages.
/* global test */

var SET = "VSC_SET_SPEED";

// The facts every placement check wants, and the usual verdicts on them.
function look(h, t, v, label, opts) {
  opts = opts || {};
  var s = t.state(v);
  var inside = !!s.offset && s.offset.x >= 0 && s.offset.y >= 0 &&
    s.badgeRect.left + s.badgeRect.width <= s.mediaRect.left + s.mediaRect.width + 1 &&
    s.badgeRect.top + s.badgeRect.height <= s.mediaRect.top + s.mediaRect.height + 1;
  h.note(label + ": " + JSON.stringify({ managed: s.managed, styled: s.styled, visible: s.visible, onTop: s.onTop,
    hit: s.hit, offset: s.offset, inBody: s.inBody, badge: s.badge }));
  if (opts.expectManaged === false) return s;
  h.check(label + ": has a controller", s.attached, true);
  if (!s.attached) return s;
  h.check(label + ": controller styled", s.styled, true);
  if (opts.visible !== false) h.check(label + ": controller visible", s.visible, true);
  if (opts.onTop !== false) h.check(label + ": nothing covers it", s.onTop, true);
  if (opts.inside !== false) h.ok(label + ": badge over the video", inside, s.offset);
  return s;
}

async function keyWorks(h, t, v, label, target) {
  var before = v.playbackRate;
  await t.key("d", { target: target || t.doc.body, after: 150 });
  return h.near(label + ": D raises the speed", v.playbackRate, Math.round((before + 0.1) * 100) / 100, 0.001);
}

async function ready(h, t, v, managed) {
  await t.ready(v, { managed: managed !== false, ms: 30000 });
  if (managed === false) await h.sleep(1500);
}

// --- Shadow DOM ---------------------------------------------------------------

var shadowCases = [
  ["open shadow root", "mode=open"],
  ["closed shadow root", "mode=closed"],
  ["nested open shadow roots", "mode=open&nest=1"],
  ["slotted light-DOM video", "mode=open&slot=1"],
  ["custom element defined late", "mode=open&late=1"],
];
shadowCases.forEach(function (c) {
  test("shadow: " + c[0], async function (h) {
    var t = await h.open(h.url("/shadow?" + c[1]));
    await h.until(function () { return t.media().length; }, 8000, "the player");
    var v = t.media()[0];
    var closed = c[1].indexOf("closed") !== -1;
    await t.ready(v, { managed: false });
    await h.sleep(1500);
    var s = look(h, t, v, c[0], { expectManaged: !closed });
    if (closed) {
      h.note("closed shadow root: managed=" + s.managed + " (no page script can see into a closed root, upstream included)");
      return;
    }
    await keyWorks(h, t, v, c[0]);
    var roots = h.page(t.win).__roots;
    var input = roots && roots.length ? h.xray(roots[roots.length - 1]).getElementById("sin2") || h.xray(roots[0]).getElementById("sin") : null;
    if (input) {
      input.focus();
      var before = v.playbackRate;
      await t.key("d", { target: input });
      h.check(c[0] + ": typing in a text box inside the shadow root is no shortcut", v.playbackRate, before);
    }
    h.shot(t, "shadow-" + c[0]);
  });
});

// --- Frames ------------------------------------------------------------------

var frameCases = [
  ["same-origin frame", "same", true],
  ["cross-origin frame", "cross", true],
  ["nested frames, 3 deep", "nested", true],
  ["sandboxed frame (scripts only)", "sandbox", true],
  ["sandboxed frame (scripts + same origin)", "sandboxsame", true],
  ["blob: frame", "blob", true],
  ["data: frame", "data", true],
  ["srcdoc frame", "srcdoc", null],
  ["about:blank frame filled by the page", "blank", null],
];
frameCases.forEach(function (c) {
  test("frames: " + c[0], async function (h) {
    var t = await h.open(h.url("/frames?kind=" + c[1]));
    await h.until(function () { return t.media().length; }, 10000, "the player");
    var v = t.media()[0];
    await t.ready(v, { managed: false });
    await h.sleep(2000);
    var s = look(h, t, v, c[0], { expectManaged: c[2] !== null });
    if (c[2] === null) {
      h.note(c[0] + ": " + (s.managed ? "has a controller" : "no controller (upstream leaves about: frames alone on purpose)"));
      if (!s.managed) return;
    }
    if (!s.attached) return;
    await keyWorks(h, t, v, c[0] + ", key inside the frame", v.ownerDocument.body);
    var before = v.playbackRate;
    await h.command(SET, { speed: 2 });
    h.check(c[0] + ": popup command reaches the frame", v.playbackRate, 2);
    await t.key("d", { target: t.doc.body });
    h.note(c[0] + ": D in the outer page -> " + v.playbackRate + " (was 2)");
    h.shot(t, "frame-" + c[1]);
  });
});

// --- Layouts -----------------------------------------------------------------

test("layout: positioned container with padding", async function (h) {
  var t = await h.open(h.url("/layout?kind=relative"));
  var v = t.media()[0];
  await ready(h, t, v);
  look(h, t, v, "relative");
  var s = t.state(v);
  h.check("badge 15/10 px in from the corner plus padding (upstream's margins)", [s.offset.x >= 10 && s.offset.x <= 22, s.offset.y >= 10 && s.offset.y <= 20], [true, true]);
});

test("layout: transformed ancestor", async function (h) {
  var t = await h.open(h.url("/layout?kind=transform"));
  var v = t.media()[0];
  await ready(h, t, v);
  look(h, t, v, "transform");
  t.win.scrollTo(0, 60);
  await h.sleep(400);
  look(h, t, v, "transform, scrolled");
  h.shot(t, "transform");
});

test("layout: clipped by overflow hidden", async function (h) {
  var t = await h.open(h.url("/layout?kind=overflow"));
  var v = t.media()[0];
  await ready(h, t, v);
  var s = look(h, t, v, "overflow", { inside: false, visible: false, onTop: false });
  h.note("video's top-left corner is clipped away; badge visible=" + s.visible + ", onTop=" + s.onTop + " hit=" + s.hit);
  h.shot(t, "overflow");
});

test("layout: fixed mini-player follows scrolling", async function (h) {
  var t = await h.open(h.url("/layout?kind=fixed"));
  var v = t.media()[0];
  await ready(h, t, v);
  var a = look(h, t, v, "fixed");
  t.win.scrollTo(0, 900);
  await h.sleep(500);
  var b = look(h, t, v, "fixed, scrolled 900");
  h.check("fixed: badge stays on the video after scrolling", b.offset, a.offset);
  h.shot(t, "fixed");
});

test("layout: sticky player", async function (h) {
  var t = await h.open(h.url("/layout?kind=sticky"));
  var v = t.media()[0];
  await ready(h, t, v);
  var a = look(h, t, v, "sticky");
  t.win.scrollTo(0, 700);
  await h.sleep(500);
  var b = look(h, t, v, "sticky, scrolled 700");
  h.check("sticky: badge stays on the video after scrolling", b.offset, a.offset);
});

test("layout: page overlay above the video", async function (h) {
  var t = await h.open(h.url("/layout?kind=overlay&z=10"));
  var v = t.media()[0];
  await ready(h, t, v);
  look(h, t, v, "overlay z-index 10");
  var u = await h.open(h.url("/layout?kind=overlay&z=2147483647"));
  var w = u.media()[0];
  await ready(h, u, w);
  var s = look(h, u, w, "overlay z-index max", { onTop: false });
  h.note("overlay at the maximum z-index: controller onTop=" + s.onTop + " (upstream's z-index is 9999999)");
});

test("layout: the video moves after the controller is placed", async function (h) {
  var t = await h.open(h.url("/basic?m=webm"));
  var v = t.media()[0];
  await ready(h, t, v);
  var a = t.state(v);
  var banner = t.doc.createElement("div");
  banner.style.height = "120px";
  banner.textContent = "a banner the page inserts above the player";
  t.doc.body.insertBefore(banner, t.doc.body.firstChild);
  await h.sleep(1200);
  var b = t.state(v);
  h.note("offset before " + JSON.stringify(a.offset) + ", after a 120 px banner " + JSON.stringify(b.offset));
  h.check("controller follows the video when the page shifts it", b.offset, a.offset);
  var u = await h.open(h.url("/layout?kind=centered"));
  var w = u.media()[0];
  await ready(h, u, w);
  var c = u.state(w);
  u.doc.getElementById("row").style.width = "800px";
  await h.sleep(1200);
  var d = u.state(w);
  h.note("centered: offset before " + JSON.stringify(c.offset) + ", after the row narrows " + JSON.stringify(d.offset));
  h.check("controller follows a centered video when its row narrows", d.offset, c.offset);
  h.shot(u, "centered-moved");
});

test("layout: tiny and hidden videos", async function (h) {
  var t = await h.open(h.url("/layout?kind=tiny"));
  var v = t.media()[0];
  await t.ready(v, { managed: false });
  await h.sleep(1500);
  h.note("120x68 video: " + JSON.stringify({ managed: t.state(v).managed, visible: t.state(v).visible }));
  var u = await h.open(h.url("/layout?kind=hidden"));
  var w = u.media()[0];
  await h.sleep(3000);
  h.note("display:none video: " + JSON.stringify({ managed: u.state(w).managed, visible: u.state(w).visible }));
  h.check("display:none video shows no controller", u.state(w).visible === true, false);
  w.style.display = "block";
  await h.sleep(2000);
  h.note("after display:block: " + JSON.stringify({ managed: u.state(w).managed, visible: u.state(w).visible }));
  look(h, u, w, "hidden video shown");
});

test("layout: a stylesheet gives the video its size later", async function (h) {
  var t = await h.open(h.url("/layout?kind=late"));
  var v = t.media()[0];
  await ready(h, t, v);
  t.doc.getElementById("player").className = "loading";
  await h.sleep(800);
  h.check("no controller for a video without a size", t.state(v).visible, false);
  h.page(t.win).arrive();
  await h.sleep(1200);
  look(h, t, v, "with its size");
  await t.key("v", { after: 1500 });
  h.check("hidden by V, it stays hidden", t.state(v).visible, false);
  await h.set({ startHidden: true });
  t = await h.open(h.url("/layout?kind=plain"));
  v = t.media()[0];
  await ready(h, t, v);
  await h.sleep(1500);
  h.check("hidden by the setting, it stays hidden", t.state(v).visible, false);
});

test("layout: right-to-left page and 150% zoom", async function (h) {
  var t = await h.open(h.url("/layout?kind=rtl"));
  var v = t.media()[0];
  await ready(h, t, v);
  look(h, t, v, "rtl");
  h.shot(t, "rtl");
  var u = await h.open(h.url("/layout?kind=relative"));
  var w = u.media()[0];
  await ready(h, u, w);
  await u.zoom(1.5);
  look(h, u, w, "150% zoom");
  await u.reload();
  w = u.media()[0];
  await ready(h, u, w);
  look(h, u, w, "150% zoom, loaded zoomed");
  h.shot(u, "zoom150");
});

test("layout: player inside a scrolling box", async function (h) {
  var t = await h.open(h.url("/layout?kind=scrollbox"));
  var v = t.media()[0];
  await ready(h, t, v);
  var a = look(h, t, v, "scrollbox");
  t.doc.getElementById("box").scrollTop = 30;
  await h.sleep(400);
  var b = look(h, t, v, "scrollbox, scrolled 30");
  h.check("scrollbox: badge moves with the video", b.offset, a.offset);
  t.doc.getElementById("box").scrollTop = 900;
  await h.sleep(400);
  h.check("scrollbox: no badge where the video is scrolled away", t.state(v).visible, false);
  t.doc.getElementById("box").scrollTop = 0;
  await h.sleep(400);
  look(h, t, v, "scrollbox, back again");
});

test("layout: player in a table cell", async function (h) {
  var t = await h.open(h.url("/layout?kind=table"));
  var v = t.media()[0];
  await ready(h, t, v);
  look(h, t, v, "table");
});

test("layout: a dragged controller stays where it was put when the video moves", async function (h) {
  var t = await h.open(h.url("/basic?m=webm"));
  var v = t.media()[0];
  await ready(h, t, v);
  var a = t.state(v);
  await t.drag(h.xray(h.page(v).vsc.div).querySelector(".vsc-draggable"), 200, 100);
  var b = t.state(v);
  h.check("dragged by 200, 100", [b.offset.x - a.offset.x, b.offset.y - a.offset.y], [200, 100]);
  var banner = t.doc.createElement("div");
  banner.style.height = "120px";
  t.doc.body.insertBefore(banner, t.doc.body.firstChild);
  await h.sleep(1200);
  h.check("same place on the video after it moved", t.state(v).offset, b.offset);
});

// --- Slow pages ---------------------------------------------------------------

[["load", "whose load event never comes"], ["stream", "that never stops arriving"],
 ["idle", "with a requestIdleCallback that never calls back"],
 ["busy", "that keeps its timers waiting"]].forEach(function (c) {
  test("slow: page " + c[1], async function (h) {
    var t = await h.open(h.url("/slow?kind=" + c[0]), { loose: true, ms: 1500, settle: 0 });
    var v = await h.until(function () { return t.media()[0]; }, 8000, "the video");
    await h.until(function () { return v.readyState >= 2; }, 20000, "a picture");
    var t0 = Date.now();
    await h.until(function () { return t.state(v).attached; }, 20000, "a controller");
    var waited = Date.now() - t0;
    h.note("page is " + t.doc.readyState + "; controller " + waited + " ms after the first picture");
    h.ok(c[0] + ": controller within 4 s", waited < 4000, waited);
    look(h, t, v, c[0]);
    await keyWorks(h, t, v, c[0]);
    await h.command(SET, { speed: 2 });
    h.check(c[0] + ": popup command", v.playbackRate, 2);
  });
});

// --- Fullscreen --------------------------------------------------------------

test("fullscreen: player container", async function (h) {
  var t = await h.open(h.url("/fullscreen?target=container"));
  var v = t.media()[0];
  await ready(h, t, v);
  await t.fullscreen(t.doc.getElementById("box"));
  look(h, t, v, "container fullscreen");
  await keyWorks(h, t, v, "container fullscreen");
  h.shot(t, "fullscreen-container");
  await t.exitFullscreen();
  look(h, t, v, "after leaving fullscreen");
});

test("fullscreen: container inside a transformed one", async function (h) {
  var t = await h.open(h.url("/fullscreen?target=moved"));
  var v = t.media()[0];
  await ready(h, t, v);
  look(h, t, v, "before");
  await t.fullscreen(t.doc.getElementById("box"));
  look(h, t, v, "moved container fullscreen");
  await t.exitFullscreen();
  look(h, t, v, "after leaving fullscreen");
});

test("fullscreen: the video element itself", async function (h) {
  var t = await h.open(h.url("/fullscreen?target=video"));
  var v = t.media()[0];
  await ready(h, t, v);
  await t.fullscreen(v);
  var s = look(h, t, v, "video fullscreen", { visible: false, onTop: false, inside: false });
  h.note("video element fullscreen: controller onTop=" + s.onTop + " (Chrome shows nothing over a fullscreened <video> either)");
  await keyWorks(h, t, v, "video fullscreen");
  await t.exitFullscreen();
  look(h, t, v, "after leaving video fullscreen");
});

test("fullscreen: container inside a shadow root", async function (h) {
  var t = await h.open(h.url("/fullscreen?target=shadow"));
  var v = t.media()[0];
  await ready(h, t, v);
  look(h, t, v, "shadow player");
  var box = h.xray(h.page(t.win).__roots[0]).getElementById("box");
  await t.fullscreen(box);
  var s = look(h, t, v, "shadow container fullscreen");
  h.check("size set by the controller itself", s.fontSize, "14px");
  h.check("buttons hidden until hovered", s.controlsShown, false);
  await keyWorks(h, t, v, "shadow container fullscreen");
  var badge = h.xray(h.page(v).vsc.div).querySelector(".vsc-draggable");
  await t.move(badge, { after: 400 });
  h.check("hover shows the buttons in there, too", t.state(v).controlsShown, true);
  h.shot(t, "fullscreen-shadow");
  await t.exitFullscreen();
  look(h, t, v, "shadow player after fullscreen");
});

// --- Players that come and go -------------------------------------------------

test("dynamic: created, moved and removed by the page", async function (h) {
  var t = await h.open(h.url("/dynamic?kind=create"));
  var started = Date.now();
  t.call("make");
  var v = await h.until(function () { return t.media()[0]; }, 3000, "the new video");
  await ready(h, t, v);
  h.note("controller ready " + (Date.now() - started) + " ms after the page made the video (includes loading)");
  look(h, t, v, "created");
  t.doc.getElementById("other").appendChild(v);
  await h.sleep(1500);
  look(h, t, v, "moved to another parent");
  h.check("one controller after the move", t.controllers(), 1);
  v.remove();
  await h.sleep(1500);
  h.check("removed: controller gone", t.controllers(), 0);
});

test("dynamic: churn, 40 players made and removed quickly", async function (h) {
  var t = await h.open(h.url("/dynamic?kind=create"));
  for (var i = 0; i < 40; i++) {
    t.call("make");
    await h.sleep(i % 3 === 0 ? 0 : 30);
    var v = t.media()[0];
    if (v) v.remove();
  }
  t.call("make");
  var last = t.media()[0];
  await ready(h, t, last);
  await h.sleep(1500);
  h.check("exactly one controller left", t.controllers(), 1);
  look(h, t, last, "the survivor");
});

test("dynamic: 24 players on one page", async function (h) {
  var t = await h.open(h.url("/dynamic?kind=many&n=24"));
  var started = Date.now();
  await h.until(function () { var m = t.media(); return m.length === 24 && m.every(function (x) { return t.state(x).attached; }); }, 30000, "24 controllers");
  h.note("24 controllers in " + (Date.now() - started) + " ms after load");
  await t.key("d", { after: 300 });
  var rates = t.media().map(function (x) { return x.playbackRate; });
  h.check("D reaches all 24", rates.every(function (r) { return r === 1.1; }), true);
  h.shot(t, "many");
});

test("dynamic: video without a source, then one", async function (h) {
  var t = await h.open(h.url("/dynamic?kind=nosrc"));
  var v = t.media()[0];
  await h.sleep(2000);
  var s = t.state(v);
  h.note("no source: " + JSON.stringify({ managed: s.managed, visible: s.visible, cls: s.hostClass }));
  h.check("no source: no visible controller", s.visible === true, false);
  v.src = "https://media.w3.org/2010/05/sintel/trailer.webm";
  await ready(h, t, v);
  await h.sleep(500);
  look(h, t, v, "source set later");
});

test("dynamic: live stream from a canvas", async function (h) {
  var t = await h.open(h.url("/dynamic?kind=stream"));
  var v = t.media()[0];
  await h.sleep(3000);
  var s = t.state(v);
  h.note("MediaStream video: " + JSON.stringify({ managed: s.managed, visible: s.visible, badge: s.badge }));
  if (s.attached) {
    await t.key("d");
    h.note("D on a live stream: rate " + v.playbackRate + ", badge " + t.state(v).badge);
  }
});

// --- Navigation ----------------------------------------------------------------

test("navigation: single-page app swaps the player", async function (h) {
  var t = await h.open(h.url("/spa"));
  var v = t.media()[0];
  await ready(h, t, v);
  await t.key("d");
  await t.key("d", { after: 200 });
  t.call("go", 1);
  var w = await h.until(function () { var m = t.media()[0]; return m !== v && m; }, 5000, "the new player");
  await ready(h, t, w);
  await h.sleep(800);
  look(h, t, w, "after pushState + new element");
  h.note("new element's speed " + w.playbackRate + " (the session speed was 1.2)");
  h.check("one controller after the swap", t.controllers(), 1);
  t.call("go", 2, true);
  await h.sleep(2500);
  h.note("same element, new source: rate " + w.playbackRate + ", badge " + t.state(w).badge + ", paused " + w.paused);
  t.win.location.hash = "#x";
  await h.sleep(800);
  h.check("hash change: still one controller", t.controllers(), 1);
  t.win.history.back();
  await h.sleep(1500);
  h.check("history back inside the app: still one controller", t.controllers(), 1);
});

test("navigation: back/forward cache", async function (h) {
  var t = await h.open(h.url("/nav?p=a"));
  var v = t.media()[0];
  await ready(h, t, v);
  await t.key("d");
  await t.key("d", { after: 200 });
  h.page(t.win).__marker = "kept";
  await t.navigate(h.url("/nav?p=b"));
  await ready(h, t, t.media()[0]);
  await t.back();
  var restored = h.page(t.win).__marker === "kept";
  h.note("back: page restored from the back/forward cache = " + restored);
  v = t.media()[0];
  await h.until(function () { return t.state(v).attached; }, 8000);
  look(h, t, v, "after back");
  h.check("after back: one controller", t.controllers(), 1);
  await keyWorks(h, t, v, "after back");
  // The same without the extension, to see whether it is what keeps pages out of the cache.
  await h.set({ siteRules: [{ pattern: "127.0.0.1", enabled: false }] });
  var u = await h.open(h.url("/nav?p=a"));
  await u.ready(null, { managed: false });
  h.page(u.win).__marker = "kept";
  await u.navigate(h.url("/nav?p=b"));
  await u.back();
  h.note("without the extension: restored from the cache = " + (h.page(u.win).__marker === "kept"));
}, { timeout: 120000 });

test("navigation: page rewritten with document.write", async function (h) {
  var t = await h.open(h.url("/rewrite"));
  await h.until(function () { return t.doc.title === "rewritten"; }, 8000, "the rewrite");
  await h.sleep(500);
  var v = t.media()[0];
  await ready(h, t, v);
  look(h, t, v, "rewritten page");
  await keyWorks(h, t, v, "rewritten page");
  h.check("one controller after the rewrite", t.controllers(), 1);
});

test("navigation: reload five times quickly", async function (h) {
  var t = await h.open(h.url("/basic?m=webm"));
  for (var i = 0; i < 5; i++) { t.browser.reload(); await h.sleep(120); }
  await h.until(function () { return t.doc.readyState === "complete"; }, 20000);
  var v = t.media()[0];
  await ready(h, t, v);
  await h.sleep(800);
  h.check("one controller after rapid reloads", t.controllers(), 1);
  await keyWorks(h, t, v, "after rapid reloads");
});

// --- Tabs and windows -----------------------------------------------------------

test("tabs: player opened in a background tab", async function (h) {
  var t = await h.open(h.url("/basic?m=webm"), { background: true });
  var v = t.media()[0];
  await t.ready(v, { managed: false });
  await h.sleep(1500);
  h.note("in the background: managed=" + t.state(v).managed);
  await t.select();
  await h.sleep(500);
  look(h, t, v, "background tab, now selected");
  await keyWorks(h, t, v, "background tab, now selected");
  await h.command(SET, { speed: 1.7 });
  h.check("popup command reaches the newly selected tab", v.playbackRate, 1.7);
});

test("windows: private window and a second window", async function (h) {
  var pw = await h.openWindow({ private: true });
  var t = await h.open(h.url("/basic?m=webm"), { window: pw });
  var v = t.media()[0];
  await ready(h, t, v);
  look(h, t, v, "private window");
  await keyWorks(h, t, v, "private window");
  var main = await h.open(h.url("/basic?m=mp4"));
  var mv = main.media()[0];
  await ready(h, main, mv);
  pw.VideoSpeedOverlay.sendToSelectedTab({ type: SET, payload: { speed: 2.5 } });
  await h.sleep(300);
  h.check("a command from the private window's popup reaches only its tab", [v.playbackRate, mv.playbackRate], [2.5, 1]);
});

// --- Hostile pages ---------------------------------------------------------------

test("hostile: page catches every key first", async function (h) {
  var t = await h.open(h.url("/hostile?kind=swallow"));
  var v = t.media()[0];
  await ready(h, t, v);
  look(h, t, v, "swallow");
  await t.key("d", { after: 200 });
  h.note("page stops keys at window capture: D -> " + v.playbackRate + " (upstream listens on the document, after the window)");
  await h.command(SET, { speed: 1.5 });
  h.check("popup still works", v.playbackRate, 1.5);
});

test("hostile: page turns every speed write into 1.0", async function (h) {
  var t = await h.open(h.url("/hostile?kind=proto"));
  var v = t.media()[0];
  await ready(h, t, v);
  await t.key("d", { after: 300 });
  var w0 = h.page(t.win).__writes || 0;
  await h.sleep(5000);
  var w1 = h.page(t.win).__writes || 0;
  h.note("locked speed: rate " + v.playbackRate + ", badge " + t.state(v).badge + ", writes in the next 5 s: " + (w1 - w0));
  h.ok("no endless write loop against a locked speed", w1 - w0 < 20, w1 - w0);
  h.check("badge tells the truth (1.00)", t.state(v).badge, "1.00");
});

test("hostile: page resets the speed every 250 ms", async function (h) {
  var t = await h.open(h.url("/hostile?kind=fight"));
  var v = t.media()[0];
  await ready(h, t, v);
  await t.key("d");
  await t.key("d", { after: 200 });
  var r0 = h.page(t.win).__resets;
  await h.sleep(6000);
  var r1 = h.page(t.win).__resets;
  h.note("fight: rate " + v.playbackRate + ", badge " + t.state(v).badge + ", page resets in 6 s: " + (r1 - r0));
  h.ok("the fight ends (not 24 resets in 6 s)", r1 - r0 < 20, r1 - r0);
  h.check("badge agrees with the rate", t.state(v).badge, v.playbackRate.toFixed(2));
}, { timeout: 60000 });

test("hostile: page where ratechange comes late", async function (h) {
  var t = await h.open(h.url("/hostile?kind=late"));
  var v = t.media()[0];
  await ready(h, t, v);
  var press = function (id, after) { return t.click(t.doc.getElementById(id), { after: after }); };
  var holds = function (what, speed) {
    h.near(what, v.playbackRate, speed, 0.001);
    h.check(what + ": badge", t.state(v).badge, speed.toFixed(2));
  };
  await h.command("VSC_SET_SPEED", { speed: 2 });
  await h.sleep(1500);
  holds("VSC's own speed", 2);
  await t.key({ code: "Period", key: ">", keyCode: 190 }, { shift: true, after: 1500 });
  holds("the site's speed key is kept", 1.5);
  await h.sleep(500);
  await press("menu", 700);
  await press("choice", 1500);
  holds("the site's speed menu is kept", 1.75);
  h.page(v).playbackRate = 1.25;
  await h.sleep(1500);
  holds("a change of the site's own is undone", 1.75);
  await press("nothing", 500);
  h.page(v).playbackRate = 1.25;
  await h.sleep(1500);
  holds("also one half a second after a click", 1.75);
  await h.sleep(3000);
  await press("skip", 700);
  await press("skip", 1500);
  holds("a reset that comes with a seek is undone", 1.75);
});

test("hostile: page removes styles and unknown elements", async function (h) {
  var t = await h.open(h.url("/hostile?kind=sweep"));
  var v = t.media()[0];
  await t.ready(v, { managed: false });
  await h.sleep(5000);
  var removed = h.page(t.win).__removed;
  var s = t.state(v);
  h.note("sweep: managed=" + s.managed + " attached=" + s.attached + ", page removed " + removed + " nodes");
  await h.sleep(2500);
  h.check("VSC stops putting it back", h.page(t.win).__removed - removed, 0);
  await t.key("d", { after: 200 });
  h.near("keys work without the controller, too", v.playbackRate, 1.1, 0.001);
});

test("hostile: page throws the controller out", async function (h) {
  var t = await h.open(h.url("/basic?m=webm"));
  var v = t.media()[0];
  await ready(h, t, v);
  var a = t.state(v);
  h.xray(h.page(v).vsc.div).remove();
  await h.sleep(1200);
  var s = look(h, t, v, "thrown out once");
  h.check("back in the same place", s.offset, a.offset);
  h.check("one controller", t.controllers(), 1);
  await keyWorks(h, t, v, "thrown out once");
});

test("hostile: aggressive page CSS", async function (h) {
  var t = await h.open(h.url("/hostile?kind=css"));
  var v = t.media()[0];
  await ready(h, t, v);
  var s = look(h, t, v, "css");
  await t.move(h.xray(h.page(v).vsc.div).querySelector(".vsc-draggable"), { after: 400 });
  var host = h.xray(h.page(v).vsc.div);
  var b = host.querySelector("button");
  var cs = t.win.getComputedStyle(b);
  h.note("page CSS vs controller: badge font " + s.fontSize + ", button " + cs.width + " x " + cs.height + " bg " + cs.backgroundColor + " border " + cs.borderTopWidth);
  h.check("badge font size untouched by page CSS (14px)", s.fontSize, "14px");
  h.shot(t, "hostile-css");
});

test("hostile: page owns a global called VSC", async function (h) {
  var t = await h.open(h.url("/hostile?kind=global"));
  var v = t.media()[0];
  await t.ready(v, { managed: false });
  await h.sleep(2000);
  h.note("page's frozen window.VSC: managed=" + t.state(v).managed);
}, { allowExtensionErrors: true });

test("hostile: strict Content-Security-Policy", async function (h) {
  var t = await h.open(h.url("/csp"));
  var v = t.media()[0];
  await ready(h, t, v);
  look(h, t, v, "csp");
  await keyWorks(h, t, v, "csp");
});

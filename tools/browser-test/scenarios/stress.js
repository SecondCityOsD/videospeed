// Break it: speed limits, speed wars, floods and booby-trapped messages
// from the page, built-ins changed by the page, hundreds of players, DOM
// churn, settings storms, fast navigation. Each test says what "survived"
// means; numbers that have no right answer (time, page lag) go in notes.
/* global test, Services */

var SET = "VSC_SET_SPEED";

function round2(x) { return Math.round(x * 100) / 100; }

async function plain(h, query) {
  var t = await h.open(h.url("/stress?kind=plain" + (query || "")));
  var v = t.media()[0];
  await t.ready(v, { ms: 30000 });
  try { await v.play(); } catch (e) {}
  return { t: t, v: v };
}

// Count ratechange events on a media element from chrome (the page cannot
// hide them).
function rateEvents(v) {
  var c = { n: 0 };
  c.fn = function () { c.n++; };
  v.addEventListener("ratechange", c.fn);
  c.stop = function () { v.removeEventListener("ratechange", c.fn); return c.n; };
  return c;
}

function truthful(h, t, v, label) {
  var s = t.state(v);
  return h.check(label + ": badge shows the real speed", s.badge, v.playbackRate.toFixed(2));
}

function lag(h, t) { return h.page(t.win).__lag ? h.page(t.win).__lag.max : null; }
function lagReset(h, t) { if (h.page(t.win).__lagReset) h.page(t.win).__lagReset(); }

function vscState(h, t) {
  var w = h.page(t.win);
  var sm = w.VSC && w.VSC.stateManager;
  var ctl = w.VSC_controller;
  return {
    controllers: sm && sm.controllers ? sm.controllers.size : null,
    deferred: ctl && ctl.deferredMediaListeners ? ctl.deferredMediaListeners.size : null,
    hosts: t.doc.querySelectorAll("vsc-controller").length,
  };
}

// --- Limits -------------------------------------------------------------------

test("limits: holding D and S, extreme popup values", async function (h) {
  var p = await plain(h);
  var t = p.t, v = p.v;
  var target = t.doc.body;
  // Hold D: the first keydown, then auto-repeat every 33 ms.
  var ev = rateEvents(v);
  var max = 0;
  for (var i = 0; i < 70; i++) {
    await t.key("d", { target: target, repeat: i > 0, hold: true, after: 33 });
    max = Math.max(max, v.playbackRate);
  }
  await t.key("d", { target: target, after: 300 });
  var duringHold = ev.n;
  await h.sleep(1200);
  var settled = ev.stop() - duringHold;
  h.note("held D 70 times: highest rate " + max + ", now " + v.playbackRate + ", badge " + t.state(v).badge +
    ", ratechange events " + duringHold + " while held, " + settled + " in the 1.2 s after");
  truthful(h, t, v, "after holding D");
  h.check("no ratechange storm after the key is released", settled, 0);
  var top = v.playbackRate;

  ev = rateEvents(v);
  for (var j = 0; j < 200; j++) {
    await t.key("s", { target: target, repeat: j > 0, hold: true, after: 10 });
  }
  await t.key("s", { target: target, after: 300 });
  var held = ev.n;
  await h.sleep(1200);
  settled = ev.stop() - held;
  h.note("held S 200 times: rate " + v.playbackRate + ", badge " + t.state(v).badge + ", events after release " + settled);
  truthful(h, t, v, "after holding S");
  h.check("no ratechange storm after S is released", settled, 0);
  var bottom = v.playbackRate;
  h.note("this browser's range as VSC reaches it: " + bottom + " to " + top + " (VSC's own: 0.07 to 16)");

  var values = [16, 0.07, 0, -1, 1e9, 2.345, 0.0001, 5, 4.99, 0.25, 0.24];
  for (var k = 0; k < values.length; k++) {
    await h.command(SET, { speed: values[k] });
    await h.sleep(400);
    var s = t.state(v);
    h.check("popup " + values[k] + ": badge shows the real speed", s.badge, v.playbackRate.toFixed(2));
  }
  // Not numbers: the overlay drops them, nothing changes.
  var before = v.playbackRate;
  var junk = [NaN, Infinity, "2", null, { speed: 3 }];
  for (var m = 0; m < junk.length; m++) await h.command(SET, { speed: junk[m] });
  await h.command(SET, null);
  await h.command("VSC_NOT_A_COMMAND", { speed: 3 });
  await h.sleep(400);
  h.check("malformed popup commands change nothing", v.playbackRate, before);
}, { timeout: 120000 });

// --- Wars and floods -------------------------------------------------------------

test("arbitration: the page's own writes vs the person's choices made through the site", async function (h) {
  var p = await plain(h);
  var t = p.t, v = p.v;
  await h.command(SET, { speed: 1.8 });
  await h.sleep(300);
  h.page(v).playbackRate = 1.25;
  await h.sleep(1200);
  h.check("a write the page makes by itself is put back", v.playbackRate, 1.8);
  truthful(h, t, v, "after the page's own write");
  var onKey = function (e) { if (e.key === ">") v.playbackRate = 1.5; };
  t.doc.addEventListener("keydown", onKey);
  await t.key({ code: "Period", key: ">", keyCode: 190 }, { target: t.doc.body, shift: true, after: 1200 });
  t.doc.removeEventListener("keydown", onKey);
  h.check("the site's own speed key is kept", v.playbackRate, 1.5);
  truthful(h, t, v, "after the site's speed key");
  var menu = t.doc.createElement("button");
  menu.textContent = "speed";
  menu.style.cssText = "position:fixed;right:8px;top:8px;width:90px;height:32px;z-index:2147483647";
  t.doc.body.appendChild(menu);
  var clicks = 0;
  menu.addEventListener("click", function () { if (++clicks === 2) v.playbackRate = 1.75; });
  await t.click(menu, { after: 300 });
  await t.click(menu, { after: 1200 });
  menu.remove();
  h.check("test clicks reached the menu", clicks, 2);
  h.check("the site's own menu choice (two clicks) is kept", v.playbackRate, 1.75);
  truthful(h, t, v, "after the site's menu");
  h.page(v).playbackRate = 1.1;
  await h.sleep(1200);
  h.check("a later write by the page itself is put back to the menu choice", v.playbackRate, 1.75);
}, { timeout: 60000 });

test("war: the page answers every speed change with 1.0", async function (h) {
  var p = await plain(h);
  var t = p.t, v = p.v;
  h.run(t, "window.__wars = 0; document.getElementById('v').addEventListener('ratechange', function () {" +
    " if (this.playbackRate !== 1) { __wars++; this.playbackRate = 1; } });");
  lagReset(h, t);
  var ev = rateEvents(v);
  await h.command(SET, { speed: 2 });
  await h.sleep(5000);
  var n = ev.stop();
  var wars = h.page(t.win).__wars;
  h.note("after popup 2.0: " + n + " ratechange events and " + wars + " page resets in 5 s; rate " + v.playbackRate +
    ", badge " + t.state(v).badge + ", worst page lag " + lag(h, t) + " ms");
  h.ok("the fight ends by itself (fewer than 60 ratechanges in 5 s)", n < 60, n);
  h.ok("the page stays responsive (worst lag under 500 ms)", lag(h, t) < 500, lag(h, t));
  truthful(h, t, v, "after the war");
  // The person tries again: a key press must still do something visible.
  ev = rateEvents(v);
  await t.key("d", { target: t.doc.body, after: 1500 });
  h.note("D after the war: rate " + v.playbackRate + ", badge " + t.state(v).badge + ", " + ev.stop() + " events");
  truthful(h, t, v, "D after the war");
}, { timeout: 60000 });

test("flood: the page writes a random speed every 10 ms for 3 s", async function (h) {
  var p = await plain(h);
  var t = p.t, v = p.v;
  await h.command(SET, { speed: 1.5 });
  lagReset(h, t);
  h.run(t, "window.__spam = setInterval(function () { document.getElementById('v').playbackRate = 0.5 + Math.random() * 2; }, 10);" +
    " setTimeout(function () { clearInterval(__spam); }, 3000);");
  await h.sleep(4500);
  h.note("after the flood: rate " + v.playbackRate + ", badge " + t.state(v).badge + ", worst page lag " + lag(h, t) + " ms");
  h.ok("the page stays responsive", lag(h, t) < 500, lag(h, t));
  truthful(h, t, v, "after the flood");
  var r = v.playbackRate;
  await t.key("d", { target: t.doc.body, after: 400 });
  h.near("D still works after the flood", v.playbackRate, round2(r + 0.1), 0.001);
}, { timeout: 60000 });

test("flood: 5000 remember-speed messages from the page", async function (h) {
  await h.set({ rememberSpeed: true });
  var p = await plain(h);
  var t = p.t;
  var writes = 0;
  var obs = { observe: function () { writes++; } };
  Services.prefs.addObserver("extensions.videospeed.lastSpeed", obs, false);
  var started = Date.now();
  h.run(t, "for (var i = 0; i < 5000; i++) document.documentElement.dispatchEvent(new CustomEvent('VSC_WRITE_STORAGE'," +
    " { detail: { lastSpeed: 0.5 + (i % 100) / 50 } }));" +
    " document.documentElement.dispatchEvent(new CustomEvent('VSC_WRITE_STORAGE', { detail: { lastSpeed: 1.37 } }));");
  var ms = Date.now() - started;
  await h.sleep(500);
  Services.prefs.removeObserver("extensions.videospeed.lastSpeed", obs);
  h.note("5001 messages took " + ms + " ms in the page's turn; lastSpeed pref changed " + writes + " times");
  h.check("the last valid speed is stored", h.VSCPrefs.getAll().lastSpeed, 1.37);
  h.ok("the flood does not stall the page for long (under 2 s)", ms < 2000, ms);

  await h.set({ rememberSpeed: false, lastSpeed: 1.0 });
  h.run(t, "document.documentElement.dispatchEvent(new CustomEvent('VSC_WRITE_STORAGE', { detail: { lastSpeed: 3 } }));");
  await h.sleep(300);
  h.check("with remember speed off, a page message stores nothing", h.VSCPrefs.getAll().lastSpeed, 1);
}, { timeout: 60000 });

test("booby-trapped messages from the page", async function (h) {
  await h.set({ rememberSpeed: true, lastSpeed: 1.0 });
  var p = await plain(h);
  var t = p.t;
  // Every trap counts in window.__sprung if chrome code ever runs it.
  h.run(t, [
    "window.__sprung = 0; window.__ready = 0;",
    "document.documentElement.addEventListener('VSC_SETTINGS_READY', function () { __ready++; });",
    "function send(d) { document.documentElement.dispatchEvent(new CustomEvent('VSC_WRITE_STORAGE', { detail: d })); }",
    "send(Object.defineProperty({}, 'lastSpeed', { enumerable: true, get: function () { __sprung++; throw new Error('trap'); } }));",
    "send(new Proxy({}, { get: function () { __sprung++; return 2; }, has: function () { __sprung++; return true; } }));",
    "send({ lastSpeed: { valueOf: function () { __sprung++; return 2; }, toString: function () { __sprung++; return '2'; } } });",
    "send({ lastSpeed: '2.5' }); send({ lastSpeed: [2] }); send({ lastSpeed: NaN }); send({ lastSpeed: -3 }); send({ lastSpeed: 1e300 });",
    "send(null); send(undefined); send(7); send('lastSpeed'); send(function () { __sprung++; });",
    "var deep = {}; for (var i = 0, o = deep; i < 5000; i++) { o.next = {}; o = o.next; } deep.lastSpeed = 2.25; send(deep);",
    "send({ lastSpeed: 2.25, junk: new Array(5 * 1024 * 1024).join('x') });",
    "var cyc = { lastSpeed: 1.75 }; cyc.self = cyc; send(cyc);",
    "for (var r = 0; r < 1000; r++) document.documentElement.dispatchEvent(new CustomEvent('VSC_REQUEST_SETTINGS'));",
    "document.dispatchEvent(new CustomEvent('VSC_WRITE_STORAGE', { bubbles: true, detail: { lastSpeed: 3.5 } }));",
    "window.dispatchEvent(new CustomEvent('VSC_WRITE_STORAGE', { detail: { lastSpeed: 3.6 } }));",
  ].join("\n"));
  await h.sleep(800);
  var w = h.page(t.win);
  h.note("traps sprung " + w.__sprung + ", settings answers after 1000 more requests " + w.__ready + ", stored lastSpeed " + h.VSCPrefs.getAll().lastSpeed);
  h.check("chrome code never ran a page getter, trap or function", w.__sprung, 0);
  h.check("no second settings answer, however often the page asks", w.__ready, 0);
  h.ok("stored speed is one the page sent as a plain number (1.75 or 2.25), never a trap's", [1.75, 2.25].indexOf(h.VSCPrefs.getAll().lastSpeed) !== -1, h.VSCPrefs.getAll().lastSpeed);
  // A new <html> element: messages sent on it are not the bridge's.
  h.run(t, "var old = document.documentElement, n = document.createElement('html'); n.appendChild(document.createElement('body'));" +
    " document.replaceChild(n, old); n.dispatchEvent(new CustomEvent('VSC_WRITE_STORAGE', { detail: { lastSpeed: 4.25 } }));");
  await h.sleep(300);
  h.note("after a new <html> element: stored lastSpeed " + h.VSCPrefs.getAll().lastSpeed);
}, { timeout: 60000 });

// --- Built-ins changed by the page ------------------------------------------------

[
  ["Object and Array carry enumerable extras (old libraries)", "enumerable"],
  ["every listener runs through a wrapper (zone.js style)", "zone"],
  ["requestIdleCallback is a 1 s polyfill", "slowidle"],
  ["requestIdleCallback never calls back (broken polyfill)", "deadidle"],
].forEach(function (c) {
  test("patched page: " + c[0], async function (h) {
    var t = await h.open(h.url("/stress?kind=plain&patch=" + c[1]));
    var v = t.media()[0];
    await t.ready(v, { managed: false, ms: 30000 });
    var managed = await h.until(function () { return t.state(v).attached; }, 15000);
    h.note("controller " + (managed ? "attached" : "never attached (waited 15 s)") + "; " + JSON.stringify(vscState(h, t)));
    h.check("controller appears", !!managed, true);
    if (!managed) return;
    var r = v.playbackRate;
    await t.key("d", { target: t.doc.body, after: 300 });
    h.near("D works", v.playbackRate, round2(r + 0.1), 0.001);
    await h.command(SET, { speed: 1.8 });
    await h.sleep(300);
    h.check("popup works", v.playbackRate, 1.8);
    truthful(h, t, v, c[1]);
  }, { timeout: 90000 });
});

// --- Scale and churn ----------------------------------------------------------------

test("scale: 100 players on one page", async function (h) {
  var t = await h.open(h.url("/stress?kind=many&n=100"));
  var opened = Date.now();
  await h.until(function () { return t.doc.title === "many ready"; }, 20000, "the page's clip");
  var all = function () { return t.media(); };
  await h.until(function () { return all().length === 100 && all().every(function (m) { return m.readyState >= 2; }); }, 40000);
  var loaded = Date.now();
  lagReset(h, t);
  var done = await h.until(function () { return all().every(function (m) { return t.state(m).attached; }); }, 60000);
  var attachedAt = Date.now();
  var count = all().filter(function (m) { return t.state(m).attached; }).length;
  h.note("100 players: loaded after " + ((loaded - opened) / 1000).toFixed(1) + " s, " + count + " controllers after " +
    ((attachedAt - loaded) / 1000).toFixed(1) + " s more; worst page lag " + lag(h, t) + " ms; " + JSON.stringify(vscState(h, t)));
  h.check("every player gets a controller", count, 100);
  h.check("one controller element per player", t.controllers(), 100);
  if (!done) return;
  lagReset(h, t);
  var started = Date.now();
  await t.key("d", { target: t.doc.body, after: 300 });
  var rates = all().map(function (m) { return m.playbackRate; });
  var same = rates.filter(function (r) { return r === 1.1; }).length;
  h.note("D: " + same + " of 100 players at 1.1 (took " + (Date.now() - started) + " ms, lag " + lag(h, t) + " ms)");
  h.ok("D applies to the players", same > 0, rates.slice(0, 5));
  // Remove them all.
  h.run(t, "document.getElementById('list').innerHTML = '';");
  await h.until(function () { return vscState(h, t).controllers === 0; }, 15000);
  var after = vscState(h, t);
  h.note("all removed: " + JSON.stringify(after));
  h.check("every controller is released when its player goes", after.controllers, 0);
  h.check("no controller element left behind", after.hosts, 0);
}, { timeout: 180000 });

test("churn: one playing player moved 300 times, then 50 times slowly", async function (h) {
  var p = await plain(h);
  var t = p.t, v = p.v;
  await h.command(SET, { speed: 1.6 });
  h.run(t, "var v = document.getElementById('v'), a = document.getElementById('a'), b = document.getElementById('b');" +
    " for (var i = 0; i < 300; i++) (i % 2 ? a : b).appendChild(v);");
  await h.sleep(1500);
  h.note("after 300 quick moves: " + JSON.stringify(vscState(h, t)) + ", rate " + v.playbackRate);
  for (var i = 0; i < 50; i++) {
    h.run(t, "var v = document.getElementById('v'); (v.parentNode.id === 'a' ? document.getElementById('b') : document.getElementById('a')).appendChild(v);");
    await h.sleep(20);
  }
  await h.sleep(2500);
  var st = vscState(h, t);
  h.note("after 50 slow moves: " + JSON.stringify(st) + ", rate " + v.playbackRate + ", playing " + !v.paused);
  h.check("exactly one controller element", st.hosts, 1);
  h.check("exactly one registered controller", st.controllers, 1);
  h.check("the controller belongs to the player", t.state(v).attached, true);
  h.check("the speed survives the moves", v.playbackRate, 1.6);
  var r = v.playbackRate;
  await t.key("d", { target: t.doc.body, after: 300 });
  h.near("D works after the moves", v.playbackRate, round2(r + 0.1), 0.001);
}, { timeout: 90000 });

test("churn: removed and put back 100 times, source swapped 40 times", async function (h) {
  var p = await plain(h);
  var t = p.t, v = p.v;
  for (var i = 0; i < 100; i++) {
    h.run(t, "var v = document.getElementById('v'); window.__keep = v; window.__parent = v.parentNode; v.remove();");
    await h.sleep(15);
    h.run(t, "__parent.appendChild(__keep);");
  }
  var sources = ["https://media.w3.org/2010/05/sintel/trailer.webm", "https://media.w3.org/2010/05/bunny/trailer.mp4", "https://media.w3.org/2010/05/video/movie_300.webm"];
  for (var j = 0; j < 40; j++) {
    v.src = sources[j % 3];
    await h.sleep(50);
  }
  await t.ready(v, { managed: false, ms: 30000 });
  await h.sleep(2500);
  var st = vscState(h, t);
  h.note("after 100 removals and 40 source swaps: " + JSON.stringify(st) + ", rate " + v.playbackRate);
  h.check("exactly one controller element", st.hosts, 1);
  h.check("exactly one registered controller", st.controllers, 1);
  h.check("no waiting listeners left", st.deferred, 0);
  h.check("the controller belongs to the player", t.state(v).attached, true);
  var r = v.playbackRate;
  await t.key("d", { target: t.doc.body, after: 300 });
  h.near("D works after the churn", v.playbackRate, round2(r + 0.1), 0.001);
}, { timeout: 90000 });

test("scale: 40,000 elements and 30 nested shadow roots", async function (h) {
  var opened = Date.now();
  var t = await h.open(h.url("/stress?kind=deep&roots=30"));
  var v = await h.until(function () { return t.media()[0]; }, 15000, "the player");
  await t.ready(v, { managed: false, ms: 30000 });
  var loaded = Date.now();
  var managed = await h.until(function () { return t.state(v).attached; }, 30000);
  h.note("player loaded " + ((loaded - opened) / 1000).toFixed(1) + " s after opening, controller " +
    (managed ? ((Date.now() - loaded) / 1000).toFixed(1) + " s later" : "never (30 s)") + "; worst page lag " + lag(h, t) + " ms");
  h.check("controller appears", !!managed, true);
  if (!managed) return;
  var s = t.state(v);
  h.note(JSON.stringify({ styled: s.styled, visible: s.visible, onTop: s.onTop, offset: s.offset, inBody: s.inBody }));
  h.check("controller styled and visible", s.styled && s.visible, true);
  var r = v.playbackRate;
  await t.key("d", { target: t.doc.body, after: 300 });
  h.near("D works", v.playbackRate, round2(r + 0.1), 0.001);
}, { timeout: 120000 });

// --- Settings and lifecycle storms -------------------------------------------------

test("storm: custom CSS changed 100 times, opacity and size 30 times", async function (h) {
  var p = await plain(h);
  var t = p.t, v = p.v;
  // Each sheet also styles an element of its own: one that is still styled
  // afterwards means an old sheet left attached. (Not custom properties:
  // Basilisk 2026.12.20 crashes when one is read that is not set.)
  var probes = [];
  for (var n = 0; n < 100; n++) {
    var probe = t.doc.createElement("i");
    probe.className = "storm-" + n;
    probes.push(t.doc.body.appendChild(probe));
  }
  for (var i = 0; i < 100; i++) {
    h.VSCPrefs.set("customCSS", ".storm-" + i + " { text-indent: 7px !important; } .vsc-controller-inner .vsc-draggable { outline: " + (i % 5 + 1) + "px solid rgb(" + i + ", 0, 0) !important; }");
    if (i % 10 === 0) await h.sleep(0);
  }
  for (var j = 0; j < 30; j++) {
    h.VSCPrefs.setMultiple({ controllerOpacity: 0.3 + (j % 7) / 10, controllerButtonSize: 12 + j % 10 });
  }
  h.VSCPrefs.set("customCSS", ".vsc-controller-inner .vsc-draggable { outline: 3px solid rgb(0, 200, 0) !important; }");
  await h.sleep(1500);
  var bridge = h.overlay._bridges.get(t.doc);
  var badge = h.xray(h.page(v).vsc.div).querySelector(".vsc-draggable");
  var outline = t.win.getComputedStyle(badge).outlineColor;
  h.note("after the storm: sheets " + JSON.stringify(bridge && bridge.sheets ? { controller: !!bridge.sheets.controller, custom: !!bridge.sheets.custom } : null) +
    ", badge outline " + outline);
  h.check("the last custom CSS wins", outline, "rgb(0, 200, 0)");
  var left = [];
  for (var k = 0; k < 100; k++) if (t.win.getComputedStyle(probes[k]).textIndent === "7px") left.push(k);
  h.check("no old custom sheet still applies", left, []);
  truthful(h, t, v, "after the storm");
}, { timeout: 60000 });

test("storm: VSC switched off and on 20 times with a player open", async function (h) {
  var p = await plain(h);
  var t = p.t;
  for (var i = 0; i < 20; i++) {
    h.VSCPrefs.set("enabled", i % 2 === 1);
    await h.sleep(i % 4 === 0 ? 0 : 30);
  }
  h.VSCPrefs.set("enabled", true);
  await h.sleep(1000);
  h.note("after the flips, before reload: " + JSON.stringify(vscState(h, t)) + ", attached " + !!t.state(t.media()[0]).attached);
  await t.reload();
  var v = t.media()[0];
  await t.ready(v, { ms: 30000 });
  h.check("after a reload the controller is back", t.state(v).attached, true);
  var r = v.playbackRate;
  await t.key("d", { target: t.doc.body, after: 300 });
  h.near("D works", v.playbackRate, round2(r + 0.1), 0.001);
}, { timeout: 90000 });

test("storm: 15 tabs with players opened at once, then closed at once", async function (h) {
  var tabs = [];
  var started = Date.now();
  for (var i = 0; i < 15; i++) {
    tabs.push(h.open(h.url("/basic?m=" + (i % 2 ? "bunny" : "webm") + "&tab=" + i), { background: i < 14, ms: 45000 }));
  }
  tabs = await Promise.all(tabs);
  var ok = await h.until(function () {
    return tabs.every(function (t) { var m = t.media()[0]; return m && t.state(m).attached; });
  }, 60000);
  var count = tabs.filter(function (t) { var m = t.media()[0]; return m && t.state(m).attached; }).length;
  h.note(count + " of 15 tabs have a controller after " + ((Date.now() - started) / 1000).toFixed(1) + " s");
  h.check("every tab gets its controller", count, 15);
  for (var j = 0; j < tabs.length; j++) await tabs[j].close();
  await h.sleep(500);
  h.check("all closed", tabs.filter(function (t) { return t.tab.parentNode; }).length, 0);
}, { timeout: 150000 });

test("storm: a new page every 150 ms in one tab", async function (h) {
  var t = await h.open(h.url("/basic?n=0"));
  for (var i = 1; i <= 20; i++) {
    t.browser.loadURI(h.url("/basic?m=" + (i % 2 ? "bunny" : "webm") + "&n=" + i));
    await h.sleep(150);
  }
  await h.until(function () { return /n=20/.test(t.doc.URL) && t.doc.readyState === "complete"; }, 30000, "the last page");
  var v = t.media()[0];
  await t.ready(v, { ms: 30000 });
  h.check("the last page has its controller", t.state(v).attached, true);
  var r = v.playbackRate;
  await t.key("d", { target: t.doc.body, after: 300 });
  h.near("D works on the last page", v.playbackRate, round2(r + 0.1), 0.001);
}, { timeout: 90000 });

// Memory: does VSC keep windows or players alive after they are gone, or
// grow with use? Every measurement runs twice, VSC on and VSC off (no page
// scripts at all), so the browser's own share can be told apart.
/* global test */

var SET = "VSC_SET_SPEED";
var KB = 1024, MB = 1024 * 1024;

function mb(x) { return Math.round(x / MB * 10) / 10; }

async function settle(h) {
  await h.sleep(1500);
  await h.gc(4);
  await h.sleep(1500);
  await h.gc(2);
}

async function usePlayer(h, t) {
  var v = t.media()[0];
  await t.ready(v, { managed: h.VSCPrefs.getAll().enabled, ms: 30000 });
  try { await v.play(); } catch (e) {}
  if (h.VSCPrefs.getAll().enabled) {
    await t.key("d", { target: t.doc.body });
    await h.command(SET, { speed: 1.5 });
    await t.key("v", { target: t.doc.body });
    await t.key("v", { target: t.doc.body });
  }
}

test("leaks: closed tabs, frames and navigations leave no window alive", async function (h) {
  async function round(tag) {
    for (var i = 0; i < 10; i++) {
      var t = await h.open(h.url("/basic?leak=" + tag + "-tab" + i));
      await usePlayer(h, t);
      await t.close();
    }
    for (var j = 0; j < 4; j++) {
      var e = await h.open(h.url("/embed?m=" + encodeURIComponent("webm&leak=" + tag + "-frame" + j)));
      await h.sleep(2500);
      await e.close();
    }
    var n = await h.open(h.url("/basic?leak=" + tag + "-nav0"));
    for (var k = 1; k < 8; k++) await n.navigate(h.url("/basic?leak=" + tag + "-nav" + k));
    await n.close();
  }
  await round("on");
  await h.set({ enabled: false });
  await round("off");
  await h.set({ enabled: true });
  await settle(h);
  var wins = await h.windowReports();
  var alive = function (tag) {
    return wins.filter(function (w) { return w.state !== "active" && new RegExp("leak(=|%3D)" + tag + "-").test(w.url); });
  };
  var on = alive("on"), off = alive("off");
  h.note("windows still alive with VSC on: " + on.length + (on.length ? " " + JSON.stringify(on.map(function (w) { return w.state + " " + w.url.replace(/^.*\//, ""); })) : ""));
  h.note("windows still alive with VSC off: " + off.length + (off.length ? " " + JSON.stringify(off.map(function (w) { return w.state + " " + w.url.replace(/^.*\//, ""); })) : ""));
  h.note("ghost windows (browser count): " + h.memory().ghostWindows);
  h.ok("VSC keeps no closed window alive (no more than without VSC)", on.length <= off.length, on.length + " vs " + off.length);
}, { timeout: 400000 });

test("leaks: players created and removed 150 times are released", async function (h) {
  async function churn(tag) {
    var t = await h.open(h.url("/stress?kind=many&n=0&leak=" + tag));
    await h.until(function () { return t.doc.title === "many ready"; }, 20000, "the page's clip");
    var enabled = h.VSCPrefs.getAll().enabled;
    for (var i = 0; i < 150; i++) {
      var v = h.page(t.win).__make();
      await h.until(function () { return v.readyState >= 2; }, 10000);
      if (enabled) {
        await h.until(function () { return h.stateOf(v).attached; }, 10000);
        if (i % 10 === 0) await h.command(SET, { speed: 1 + (i % 7) / 10 });
        if (i % 25 === 0) { h.page(v).playbackRate = 0.8; await h.sleep(50); }
      }
      v.remove();
    }
    await h.sleep(2000);
    var w = h.page(t.win);
    var state = enabled ? {
      controllers: w.VSC.stateManager.controllers.size,
      deferred: w.VSC_controller.deferredMediaListeners.size,
      hosts: t.doc.querySelectorAll("vsc-controller").length,
    } : null;
    await settle(h);
    var rep = (await h.windowReports()).filter(function (r) { return r.state === "active" && r.url.indexOf("leak=" + tag) !== -1; })[0];
    return { tab: t, state: state, orphans: rep ? rep.orphans : null, bytes: rep ? rep.bytes : null };
  }
  var on = await churn("players-on");
  await on.tab.close();
  await h.set({ enabled: false });
  var off = await churn("players-off");
  await off.tab.close();
  await h.set({ enabled: true });
  h.note("VSC on: " + JSON.stringify(on.state) + ", window " + mb(on.bytes) + " MB, orphan nodes " + Math.round(on.orphans / KB) + " KB");
  h.note("VSC off: window " + mb(off.bytes) + " MB, orphan nodes " + Math.round(off.orphans / KB) + " KB");
  h.check("no controller left registered", on.state.controllers, 0);
  h.check("no waiting listener left", on.state.deferred, 0);
  h.check("no controller element left", on.state.hosts, 0);
  h.ok("removed players are not held (orphan nodes within 64 KB of VSC off)", on.orphans <= off.orphans + 64 * KB,
    Math.round(on.orphans / KB) + " KB vs " + Math.round(off.orphans / KB) + " KB");
}, { timeout: 400000 });

test("leaks: memory over 30 tab cycles, VSC on and off", async function (h) {
  async function cycles(n, tag) {
    for (var i = 0; i < n; i++) {
      var t = await h.open(h.url("/basic?m=" + (i % 2 ? "bunny" : "webm") + "&cycle=" + tag + i));
      await usePlayer(h, t);
      await t.close();
    }
  }
  var result = {};
  var modes = [["on", true], ["off", false]];
  for (var m = 0; m < modes.length; m++) {
    await h.set({ enabled: modes[m][1] });
    var began = Date.now();
    await cycles(5, modes[m][0] + "warm");
    h.note(modes[m][0] + ": warm-up done at " + Math.round((Date.now() - began) / 1000) + " s");
    await settle(h);
    var start = h.memory();
    h.note(modes[m][0] + ": first reading at " + Math.round((Date.now() - began) / 1000) + " s");
    await cycles(30, modes[m][0]);
    h.note(modes[m][0] + ": 30 cycles done at " + Math.round((Date.now() - began) / 1000) + " s");
    await settle(h);
    var end = h.memory();
    // heapAllocated: what the allocator holds after GC (Pale Moon has no "explicit" total).
    result[modes[m][0]] = { heap: end.heapAllocated - start.heapAllocated, resident: end.resident - start.resident };
  }
  await h.set({ enabled: true });
  h.note("growth over 30 cycles, VSC on: heap " + mb(result.on.heap) + " MB, resident " + mb(result.on.resident) + " MB");
  h.note("growth over 30 cycles, VSC off: heap " + mb(result.off.heap) + " MB, resident " + mb(result.off.resident) + " MB");
  h.ok("VSC adds no steady growth (heap within 8 MB of VSC off)", result.on.heap - result.off.heap < 8 * MB,
    mb(result.on.heap) + " vs " + mb(result.off.heap) + " MB");
}, { timeout: 600000 });

test("leaks: 1500 actions on one page", async function (h) {
  var t = await h.open(h.url("/basic?leak=session"));
  var v = t.media()[0];
  await t.ready(v, { ms: 30000 });
  try { await v.play(); } catch (e) {}
  var report = async function () {
    await settle(h);
    var r = (await h.windowReports()).filter(function (w) { return w.state === "active" && w.url.indexOf("leak=session") !== -1; })[0];
    return r ? r.bytes : null;
  };
  var before = await report();
  h.note("first reading done");
  var began = Date.now();
  var keys = ["d", "s", "d", "v", "v", "r", "g", "d"];
  for (var i = 0; i < 1500; i++) {
    if (i % 50 === 49) await h.command(SET, { speed: 1 + (i % 9) / 10 });
    else if (i % 30 === 29) await t.move(v, { dx: i % 40, after: 0 });
    else await t.key(keys[i % keys.length], { target: t.doc.body, after: 0 });
    if (i % 100 === 99) await h.sleep(30);
    if (i % 300 === 299) h.note((i + 1) + " actions at " + Math.round((Date.now() - began) / 1000) + " s");
  }
  await h.sleep(1500);
  var after = await report();
  h.note("page window: " + mb(before) + " MB before, " + mb(after) + " MB after 1500 actions");
  h.ok("the page's memory does not grow with use (under 2 MB)", after - before < 2 * MB, mb(after - before) + " MB");
  h.check("one controller element", t.controllers(), 1);
}, { timeout: 300000 });

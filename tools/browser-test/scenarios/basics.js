// Basics on local pages: what a user does with one player, with real mouse
// and wheel input, and the real playback speed behind the badge.
/* global test */

var T = "VSC_SET_SPEED";

async function player(h, query) {
  var t = await h.open(h.url("/basic?" + (query || "m=webm")));
  var v = t.media()[0];
  await t.ready(v);
  return { t: t, v: v };
}

async function pressTimes(t, key, n) {
  for (var i = 0; i < n; i++) await t.key(key, { after: i === n - 1 ? 200 : 40 });
}

test("controller appears over a video", async function (h) {
  var p = await player(h);
  var s = p.t.state(p.v);
  h.check("controller attached", s.attached, true);
  h.check("badge shows 1.00", s.badge, "1.00");
  h.check("visible", s.visible, true);
  h.near("default opacity 0.3", s.opacity, 0.3, 0.02);
  h.ok("badge inside the video, near its top-left corner", s.offset && s.offset.x >= 0 && s.offset.x < 40 && s.offset.y >= 0 && s.offset.y < 40, s.offset);
  h.check("nothing covers the badge", [s.onTop, s.hit], [true, s.hit]);
  h.check("controls hidden until hovered", s.controlsShown, false);
  h.check("no page speed change at load", p.v.playbackRate, 1);
  h.shot(p.t, "controller");
});

test("speed shortcuts S D R G", async function (h) {
  var p = await player(h);
  var t = p.t, v = p.v;
  await pressTimes(t, "d", 5);
  h.check("D x5: 1.5", [v.playbackRate, t.state(v).badge], [1.5, "1.50"]);
  await pressTimes(t, "s", 2);
  h.check("S x2: 1.3", [v.playbackRate, t.state(v).badge], [1.3, "1.30"]);
  await t.key("r");
  h.check("R resets to 1.0", v.playbackRate, 1);
  await t.key("r");
  h.check("R again restores 1.3", v.playbackRate, 1.3);
  await t.key("g");
  h.check("G: preferred speed 1.8", v.playbackRate, 1.8);
  await t.key("g");
  h.check("G again: back to 1.3", v.playbackRate, 1.3);
  await t.key("s", { ctrl: true });
  h.check("Ctrl+S is not S", v.playbackRate, 1.3);
  await t.key("d", { shift: true });
  h.note("Shift+D: " + v.playbackRate);
  await t.key("d", { repeat: true });
  h.note("D with repeat flag: " + v.playbackRate);
});

test("real playback speed matches the badge", async function (h) {
  var p = await player(h, "m=long");
  var t = p.t, v = p.v;
  var speeds = [1, 0.5, 1.5, 2, 3, 4, 5, 6, 0.25, 0.1];
  for (var i = 0; i < speeds.length; i++) {
    await h.command(T, { speed: speeds[i] });
    await h.sleep(300);
    var s = t.state(v);
    var real = await t.measure(v, 2000);
    var expected = Math.min(5, Math.max(0.25, speeds[i]));
    h.near("set " + speeds[i] + ": real speed (Pale Moon plays 0.25-5)", real, expected, Math.max(0.12, expected * 0.12));
    h.check("set " + speeds[i] + ": badge equals the element's rate", s.badge, v.playbackRate.toFixed(2));
    h.note("set " + speeds[i] + " -> element " + v.playbackRate + ", badge " + s.badge + ", measured " + real);
  }
}, { timeout: 120000 });

test("seek shortcuts Z X, display V, mark M / jump J", async function (h) {
  var p = await player(h, "m=long");
  var t = p.t, v = p.v;
  v.pause();
  v.currentTime = 60;
  await h.until(function () { return Math.abs(v.currentTime - 60) < 0.5 && !v.seeking; }, 10000);
  await t.key("x", { after: 300 });
  await h.until(function () { return !v.seeking; }, 5000);
  h.near("X advances 10 s", v.currentTime, 70, 0.6);
  await t.key("z", { after: 300 });
  await h.until(function () { return !v.seeking; }, 5000);
  h.near("Z rewinds 10 s", v.currentTime, 60, 0.6);
  await t.key("m");
  v.currentTime = 100;
  await h.until(function () { return !v.seeking && Math.abs(v.currentTime - 100) < 0.5; }, 10000);
  await t.key("j", { after: 300 });
  await h.until(function () { return !v.seeking; }, 5000);
  h.near("J jumps back to the mark (60)", v.currentTime, 60, 0.6);
  await t.key("v");
  h.check("V hides the controller", [t.state(v).visible, t.state(v).visibility], [false, "hide"]);
  await t.key("v");
  h.check("V shows it again", t.state(v).visible, true);
});

test("controller buttons with the mouse", async function (h) {
  var p = await player(h, "m=long");
  var t = p.t, v = p.v;
  var host = h.xray(h.page(v).vsc.div);
  var badge = host.querySelector(".vsc-draggable");
  await t.move(v, { after: 300 });
  h.note("over the video: " + JSON.stringify({ opacity: t.state(v).opacity, controls: t.state(v).controlsShown }));
  await t.move(badge, { after: 400 });
  var s = t.state(v);
  h.check("hovering the badge reveals the buttons", s.controlsShown, true);
  h.note("hover opacity " + s.opacity);
  h.shot(t, "hover");
  var btn = function (action) { return host.querySelector('button[data-action="' + action + '"]'); };
  await t.click(btn("faster"));
  h.check("+ button: 1.1", v.playbackRate, 1.1);
  await t.click(btn("faster"));
  await t.click(btn("slower"));
  h.check("+ + − : 1.1", v.playbackRate, 1.1);
  v.pause();
  v.currentTime = 100;
  await h.until(function () { return !v.seeking && Math.abs(v.currentTime - 100) < 0.5; }, 10000);
  await t.click(btn("advance"), { after: 300 });
  h.near("» button advances 10 s", v.currentTime, 110, 0.6);
  await t.click(btn("rewind"), { after: 300 });
  h.near("« button rewinds 10 s", v.currentTime, 100, 0.6);
  h.check("clicking buttons does not toggle play", v.paused, true);
  await t.dblclick(badge);
  h.check("double-click on the badge resets to 1.0", v.playbackRate, 1);
  var close = host.querySelector('button[data-action="display"]') || host.querySelector(".vsc-btn.hideButton") ;
  h.note("buttons: " + Array.prototype.map.call(host.querySelectorAll("button"), function (b) { return b.getAttribute("data-action") + "=" + b.textContent; }).join(" "));
  if (close) {
    await t.click(close, { after: 200 });
    h.check("× hides the controller", t.state(v).visible, false);
  }
  await t.move({ x: 5, y: 5 }, { after: 400 });
  h.check("leaving hides the buttons again", t.state(v).controlsShown, false);
});

test("drag the speed badge", async function (h) {
  var p = await player(h);
  var t = p.t, v = p.v;
  var host = h.xray(h.page(v).vsc.div);
  var badge = host.querySelector(".vsc-draggable");
  var before = t.state(v);
  await t.drag(badge, 120, 70);
  var after = t.state(v);
  h.near("moved right by 120", after.badgeRect.left - before.badgeRect.left, 120, 3);
  h.near("moved down by 70", after.badgeRect.top - before.badgeRect.top, 70, 3);
  h.check("speed unchanged by the drag", v.playbackRate, 1);
  h.check("play state unchanged by the drag", v.paused, before.paused);
  await t.move({ x: 5, y: 5 }, { after: 300 });
  h.shot(t, "dragged");
});

test("mouse wheel: unbound by default, bindable", async function (h) {
  var p = await player(h, "m=webm&tall=1");
  var t = p.t, v = p.v;
  var host = h.xray(h.page(v).vsc.div);
  var badge = host.querySelector(".vsc-draggable");
  await t.move(badge, { after: 600 });
  var y0 = t.win.scrollY;
  await t.wheel(badge, 3, { after: 400 });
  h.check("default: wheel over the controller leaves the speed", v.playbackRate, 1);
  h.ok("default: wheel over the controller scrolls the page", t.win.scrollY > y0, t.win.scrollY);
  t.win.scrollTo(0, 0);
  await h.sleep(300);
  var bindings = h.page(t.win).VSC.defaultKeyBindings ? JSON.parse(JSON.stringify(h.page(t.win).VSC.defaultKeyBindings())) : null;
  h.ok("default bindings readable", !!bindings);
  bindings.push({ action: "faster", code: "WheelUp", keyCode: null, displayKey: "Wheel Up", value: 0.25, force: false, predefined: false });
  bindings.push({ action: "slower", code: "WheelDown", keyCode: null, displayKey: "Wheel Down", value: 0.25, force: false, predefined: false });
  await h.set({ keyBindings: bindings });
  await h.sleep(300);
  await t.move({ x: 5, y: 5 }, { after: 200 });
  await t.move(badge, { after: 700 });
  await t.wheel(badge, -3, { after: 200 });
  h.check("bound: wheel up over the controller +0.25", v.playbackRate, 1.25);
  await t.wheel(badge, 3, { after: 200 });
  await t.wheel(badge, 3, { after: 200 });
  h.check("bound: wheel down twice -0.5", v.playbackRate, 0.75);
  y0 = t.win.scrollY;
  await t.wheel(badge, 3, { after: 300 });
  h.check("bound: the wheel over the controller does not scroll the page", t.win.scrollY, y0);
  await t.move(v, { dy: 100, after: 600 });
  await t.wheel(v, -3, { dy: 100, after: 300 });
  h.check("bound: the wheel over the video (not the controller) leaves the speed", v.playbackRate, 0.5);
  await t.wheel(badge, -3, { modifiers: 2 /* CONTROL */, after: 300 });
  h.check("bound: Ctrl+wheel is zoom, not a shortcut", v.playbackRate, 0.5);
}, { timeout: 60000 });

test("typing is not a shortcut", async function (h) {
  var p = await player(h);
  var t = p.t, v = p.v;
  var fields = ["text", "area", "editable", "range", "button", "select"];
  for (var i = 0; i < fields.length; i++) {
    var el = t.doc.getElementById(fields[i]);
    el.focus();
    await h.sleep(50);
    await t.key("d", { target: el });
    h.note(fields[i] + ": D -> " + v.playbackRate);
    if (i < 3) h.check("D typed in #" + fields[i] + " leaves the speed", v.playbackRate, 1);
  }
  t.doc.activeElement.blur();
  t.doc.body.focus();
  await t.key("d");
  h.check("after leaving the fields, D works", v.playbackRate > 1, true);
});

test("live settings: opacity, button size, custom CSS, hide by default", async function (h) {
  var p = await player(h);
  var t = p.t, v = p.v;
  var before = t.state(v).fontSize;
  await h.set({ controllerOpacity: "0.8", controllerButtonSize: 24 });
  await h.sleep(300);
  h.note("open controller after the change (upstream reads both at creation): opacity " + t.state(v).opacity + ", font " + t.state(v).fontSize);
  await t.reload();
  v = t.media()[0];
  await t.ready(v);
  h.near("opacity 0.8 after a reload", t.state(v).opacity, 0.8, 0.02);
  h.ok("button size 24 makes the badge bigger after a reload", parseFloat(t.state(v).fontSize) > parseFloat(before), t.state(v).fontSize);
  await h.set({ customCSS: ".vsc-controller .vsc-draggable { outline: 3px solid rgb(255, 0, 0) !important; }" });
  await h.sleep(300);
  var badge = h.xray(h.page(v).vsc.div).querySelector(".vsc-draggable");
  h.check("custom CSS applies live", t.win.getComputedStyle(badge).outlineColor, "rgb(255, 0, 0)");
  h.shot(t, "custom-css");
  await h.set({ startHidden: true, customCSS: "" });
  await t.reload();
  v = t.media()[0];
  await t.ready(v);
  h.check("hide by default: hidden after a reload", t.state(v).visible, false);
  await t.key("d", { after: 100 });
  h.check("hidden: D still changes the speed", v.playbackRate, 1.1);
  h.check("hidden: the speed change shows it briefly", t.state(v).visible, true);
  await h.sleep(3500);
  h.check("hidden: and hides it again", t.state(v).visible, false);
}, { timeout: 60000 });

test("remember speed", async function (h) {
  await h.set({ rememberSpeed: true });
  var p = await player(h);
  await pressTimes(p.t, "d", 7);
  h.check("1.7 set", p.v.playbackRate, 1.7);
  await h.sleep(1500); // the page saves the speed 1 s after the last change (upstream SAVE_DELAY)
  h.check("remembered speed stored", h.VSCPrefs.getStored().lastSpeed, 1.7);
  var q = await player(h, "m=mp4");
  h.check("new page starts at the remembered 1.7", q.v.playbackRate, 1.7);
  await h.set({ rememberSpeed: false });
  var r = await player(h, "m=webm");
  h.check("remember off: new page at 1.0", r.v.playbackRate, 1);
});

test("site rules: disabled site, its embedded players, embedded third party", async function (h) {
  var rules = [{ pattern: "127.0.0.3", enabled: false }];
  await h.set({ siteRules: rules });
  var t = await h.open(h.url("/basic?m=webm", "127.0.0.3"));
  await t.ready(null, { managed: false });
  await h.sleep(1000);
  h.check("disabled site: no controller", t.state().managed, false);
  h.check("disabled site: no page scripts", typeof h.page(t.win).VSC, "undefined");
  var e = await h.open(h.url("/embed?m=webm&frame=127.0.0.2:" + h.base.split(":")[2], "127.0.0.3"));
  await e.ready(null, { managed: false });
  await h.sleep(1500);
  h.check("player of another site embedded in a disabled site: off", e.state().managed, false);
  var ok = await h.open(h.url("/embed?m=webm&frame=127.0.0.2:" + h.base.split(":")[2]));
  await ok.ready();
  h.check("same player embedded in an enabled site: on", ok.state().managed, true);
}, { timeout: 90000 });

test("keys and the embedded cross-origin player", async function (h) {
  var e = await h.open(h.url("/embed?m=webm"));
  var v = e.media()[0];
  await e.ready(v);
  e.doc.getElementById("text").focus();
  e.doc.activeElement.blur();
  await e.key("d", { target: e.doc.body });
  var outer = v.playbackRate;
  h.note("D in the outer page (focus outside the frame): rate " + outer + " (upstream: nothing happens)");
  var fdoc = e.frameDoc("f");
  await e.key("d", { target: fdoc.body });
  h.near("D inside the frame: +0.1", v.playbackRate, outer + 0.1, 0.001);
  await e.click(fdoc.querySelector("video"), { dy: 100 });
  h.note("after a click on the embedded video: paused=" + v.paused);
});

test("toolbar popup", async function (h) {
  var p = await player(h);
  var panel = h.win.document.getElementById("videospeed-panel");
  h.overlay.togglePanel();
  await h.until(function () { return panel.state === "open"; }, 5000, "panel open");
  await h.sleep(500);
  var frame = h.win.document.getElementById("videospeed-popup-frame");
  var pd = frame.contentDocument;
  var clickXul = async function (id) {
    var el = pd.getElementById(id);
    var r = el.getBoundingClientRect();
    var u = frame.contentWindow.QueryInterface(Ci.nsIInterfaceRequestor).getInterface(Ci.nsIDOMWindowUtils);
    u.sendMouseEvent("mousemove", r.left + r.width / 2, r.top + r.height / 2, 0, 0, 0);
    u.sendMouseEvent("mousedown", r.left + r.width / 2, r.top + r.height / 2, 0, 1, 0);
    u.sendMouseEvent("mouseup", r.left + r.width / 2, r.top + r.height / 2, 0, 1, 0);
    await h.sleep(250);
  };
  await clickXul("speed-increase");
  h.check("popup +0.1", p.v.playbackRate, 1.1);
  await clickXul("speed-reset");
  h.check("popup reset", p.v.playbackRate, 1);
  var presets = pd.querySelectorAll("#speed-presets button");
  h.note("presets: " + Array.prototype.map.call(presets, function (b) { return b.getAttribute("label"); }).join(" "));
  if (presets.length) {
    var last = presets[presets.length - 1];
    if (!last.id) last.id = "vsc-test-preset";
    await clickXul(last.id);
    h.note("last preset (" + last.getAttribute("label") + ") -> " + p.v.playbackRate);
  }
  h.ok("panel still open after button clicks (upstream popup stays open)", panel.state === "open", panel.state);
  await clickXul("disable");
  await h.sleep(500);
  h.check("power button: controller torn down", p.t.state(p.v).managed, false);
  h.check("power button: pref off", h.VSCPrefs.getStored().enabled, false);
});

test("audio element and the audio setting", async function (h) {
  var p = await player(h, "m=audio");
  h.check("audio gets a controller", p.t.state(p.v).attached, true);
  await p.t.key("d");
  h.check("D on audio", p.v.playbackRate, 1.1);
  await h.set({ audioBoolean: false });
  var q = await h.open(h.url("/basic?m=audio"));
  await q.ready(null, { managed: false });
  await h.sleep(1500);
  h.check("audio off: no controller on a new page", q.state().attached === true, false);
});

test("disable and enable from settings", async function (h) {
  var p = await player(h);
  await h.set({ enabled: false });
  await h.sleep(500);
  h.check("disabled: controller removed from the open page", p.t.state(p.v).managed && p.t.state(p.v).attached === true, false);
  await p.t.reload();
  await h.sleep(1500);
  h.check("disabled: nothing after a reload", p.t.state().managed, false);
  await h.set({ enabled: true });
  await h.sleep(300);
  await p.t.reload();
  await p.t.ready();
  h.check("enabled again: controller after a reload", p.t.state().attached, true);
});

test("two players", async function (h) {
  var t = await h.open(h.url("/two"));
  await t.ready();
  var m = t.media();
  await t.key("d");
  h.check("D reaches both players", [m[0].playbackRate, m[1].playbackRate], [1.1, 1.1]);
  var hostB = h.xray(h.page(m[1]).vsc.div);
  await t.move(hostB.querySelector(".vsc-draggable"), { after: 400 });
  await t.click(hostB.querySelector('button[data-action="faster"]'));
  h.check("+ on the second player's controller changes only that one", [m[0].playbackRate, m[1].playbackRate], [1.1, 1.2]);
});

test("pause, play, seek and source change keep or reset the speed", async function (h) {
  var p = await player(h, "m=long");
  var t = p.t, v = p.v;
  await pressTimes(t, "d", 5);
  v.pause();
  await h.sleep(300);
  v.play();
  await h.sleep(500);
  h.check("pause + play keeps 1.5", v.playbackRate, 1.5);
  v.currentTime = 120;
  await h.until(function () { return !v.seeking; }, 10000);
  await h.sleep(500);
  h.check("page seek keeps 1.5", v.playbackRate, 1.5);
  v.playbackRate = 1;
  await h.sleep(800);
  h.check("page sets 1.0 without a gesture: fought back to 1.5", v.playbackRate, 1.5);
  v.src = "https://media.w3.org/2010/05/bunny/trailer.mp4";
  await h.until(function () { return v.readyState >= 3; }, 20000);
  await h.sleep(800);
  h.note("after a new source, paused: rate " + v.playbackRate + ", badge " + t.state(v).badge + ", paused " + v.paused);
  v.play();
  await h.sleep(800);
  h.check("new source, played: the user's 1.5 is back, badge agrees", [v.playbackRate, t.state(v).badge], [1.5, "1.50"]);
});

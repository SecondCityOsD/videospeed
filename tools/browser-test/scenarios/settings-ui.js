// The settings page and the toolbar popup, driven like a user would:
// clicks, recorded keys and wheel notches, Save, and what pages do after.
/* global test, Cu, Ci, Cc, config */

var OPTIONS = "chrome://videospeed/content/options/options.xul";

async function openOptions(h) {
  var t = await h.open(OPTIONS);
  await h.until(function () { return t.doc.querySelectorAll(".customs").length > 0; }, 10000, "shortcut rows");
  await h.sleep(400);
  return t;
}

function stored(h, key) {
  return h.VSCPrefs.getStored()[key];
}

function binding(h, action) {
  var list = stored(h, "keyBindings") || [];
  return list.filter(function (b) { return b.action === action; })[0] || null;
}

// A real mouse click in the settings page, after scrolling the element into
// view; notes when something else would take the click.
async function press(h, t, el, label) {
  // Mouse events only reach the selected tab.
  if (t.gBrowser.selectedTab !== t.tab) await t.select();
  el.scrollIntoView({ block: "center" });
  await h.sleep(150);
  var r = el.getBoundingClientRect();
  var hit = t.doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  if (hit !== el && !el.contains(hit)) {
    h.note((label || el.id || el.className) + ": covered by " + (hit && (hit.localName + (hit.id ? "#" + hit.id : ""))));
  }
  await t.click(el, { after: 300 });
}

function typeInto(t, input, text) {
  input.focus();
  input.value = text;
  input.dispatchEvent(new t.win.Event("input", { bubbles: true }));
  input.dispatchEvent(new t.win.Event("change", { bubbles: true }));
}

// Restore defaults and Export sit in the Save button's drop-down.
async function menuItem(h, t, id) {
  await press(h, t, t.doc.getElementById("split-toggle"), "menu arrow");
  h.check(id + ": menu opens", t.doc.getElementById("split-menu").hidden, false);
  await press(h, t, t.doc.getElementById(id));
  h.check(id + ": menu closes after the action", t.doc.getElementById("split-menu").hidden, true);
}

async function save(h, t) {
  await press(h, t, t.doc.getElementById("save"), "Save");
  await h.sleep(500);
}

function statusText(t) {
  return t.doc.getElementById("status").textContent;
}

function dirty(t) {
  return t.doc.getElementById("save").classList.contains("has-changes");
}

async function player(h, query, host) {
  var t = await h.open(h.url("/basic?" + (query || "m=webm"), host));
  var v = t.media()[0];
  await t.ready(v);
  return { t: t, v: v };
}

// --- The popup ---------------------------------------------------------------

async function openPopup(h) {
  var panel = h.win.document.getElementById("videospeed-panel");
  if (panel.state !== "open") h.overlay.togglePanel();
  await h.until(function () { return panel.state === "open"; }, 5000, "panel open");
  await h.sleep(500);
  var frame = h.win.document.getElementById("videospeed-popup-frame");
  var pd = frame.contentDocument;
  return {
    panel: panel,
    frame: frame,
    doc: pd,
    el: function (id) { return pd.getElementById(id); },
    click: async function (id) {
      var el = typeof id === "string" ? pd.getElementById(id) : id;
      var r = el.getBoundingClientRect();
      var u = frame.contentWindow.QueryInterface(Ci.nsIInterfaceRequestor).getInterface(Ci.nsIDOMWindowUtils);
      u.sendMouseEvent("mousemove", r.left + r.width / 2, r.top + r.height / 2, 0, 0, 0);
      u.sendMouseEvent("mousedown", r.left + r.width / 2, r.top + r.height / 2, 0, 1, 0);
      u.sendMouseEvent("mouseup", r.left + r.width / 2, r.top + r.height / 2, 0, 1, 0);
      await h.sleep(300);
    },
    close: async function () {
      if (panel.state === "open") panel.hidePopup();
      await h.sleep(300);
    },
  };
}

test("popup: settings button opens the settings page once", async function (h) {
  // From a page tab: a blank tab would simply be reused for the settings.
  var page = await h.open(h.url("/empty"));
  var p = await openPopup(h);
  await p.click("config");
  await h.until(function () { return h.gBrowser.selectedBrowser.currentURI.spec === OPTIONS; }, 8000, "settings tab");
  h.ok("panel closed after opening the settings", p.panel.state !== "open", p.panel.state);
  var count = function () {
    return Array.prototype.filter.call(h.gBrowser.tabs, function (tab) { return tab.linkedBrowser.currentURI.spec === OPTIONS; }).length;
  };
  h.check("opened in a new tab", h.gBrowser.selectedTab !== page.tab, true);
  await page.select();
  p = await openPopup(h);
  await p.click("config");
  await h.sleep(800);
  h.check("second press switches to the same tab", count(), 1);
  h.check("settings tab selected", h.gBrowser.selectedBrowser.currentURI.spec, OPTIONS);
  var tab = h.gBrowser.selectedTab;
  h.gBrowser.removeTab(tab);
  await h.sleep(300);
});

test("popup: labels follow the shortcut values", async function (h) {
  var t = await openOptions(h);
  var bindings = JSON.parse(JSON.stringify(t.win.VSC.defaultKeyBindings()));
  bindings.forEach(function (b) {
    if (b.action === "faster") b.value = 0.25;
    if (b.action === "slower") b.value = 0.5;
    if (b.action === "fast") b.value = 2;
  });
  await h.set({ keyBindings: bindings });
  var pl = await player(h);
  var p = await openPopup(h);
  h.check("labels", [p.el("speed-decrease").getAttribute("label"), p.el("speed-reset").getAttribute("label"), p.el("speed-increase").getAttribute("label")], ["-0.5", "2", "+0.25"]);
  await p.click("speed-increase");
  h.check("+0.25 from the popup", pl.v.playbackRate, 1.25);
  await p.click("speed-decrease");
  h.check("-0.5 from 1.25 stops at 1.0 (upstream snaps when a step crosses 1.0)", pl.v.playbackRate, 1);
  await p.click("speed-decrease");
  h.check("-0.5 from the popup", pl.v.playbackRate, 0.5);
  await p.click("speed-reset");
  h.note("middle button (label 2) -> " + pl.v.playbackRate);
  var cr = p.doc.getElementById("popup-container").getBoundingClientRect();
  h.note("popup frame " + p.frame.getBoundingClientRect().height + " px for " + cr.height + " px of content");
  h.ok("popup frame fits its content", Math.abs(p.frame.getBoundingClientRect().height - Math.ceil(cr.height)) <= 1, p.frame.getBoundingClientRect().height);
  h.shot({ win: p.frame.contentWindow }, "popup");
  await p.close();
});

test("popup: power button, status line and icon", async function (h) {
  var pl = await player(h);
  var button = h.win.document.getElementById("videospeed-button");
  var p = await openPopup(h);
  await p.click("disable");
  var status = p.el("status");
  h.check("status after disabling", [status.hidden, status.getAttribute("value")], [false, "Disabled. Reload page."]);
  h.check("toolbar icon shows disabled", button.getAttribute("status"), "disabled");
  h.check("open page torn down", pl.t.state(pl.v).managed, false);
  await p.click("speed-increase");
  h.check("popup buttons do nothing while disabled", pl.v.playbackRate, 1);
  await p.close();
  p = await openPopup(h);
  h.check("reopened: status line cleared, still off", [p.el("status").hidden, p.el("disable").getAttribute("disabled-state")], [true, "true"]);
  var q = await h.open(h.url("/basic?m=mp4"));
  await q.ready(null, { managed: false });
  await h.sleep(1200);
  h.check("new page while disabled: no controller", q.state().attached === true, false);
  p = await openPopup(h);
  await p.click("disable");
  h.check("status after enabling", p.el("status").getAttribute("value"), "Enabled. Reload page.");
  h.check("toolbar icon back", button.hasAttribute("status"), false);
  await p.close();
  await q.reload();
  await q.ready();
  h.check("after reload: controller back", q.state().attached, true);
});

test("popup: pages without a player and chrome pages", async function (h) {
  await h.open(h.url("/empty"));
  var p = await openPopup(h);
  await p.click("speed-increase");
  await p.click("speed-reset");
  await p.close();
  await openOptions(h);
  p = await openPopup(h);
  await p.click("speed-increase");
  await p.close();
  h.ok("no errors (checked below)", true);
});

// --- The settings page ----------------------------------------------------------

test("settings: page shows the stored shortcuts", async function (h) {
  var t = await openOptions(h);
  var rows = t.doc.querySelectorAll(".customs");
  var shown = Array.prototype.map.call(rows, function (r) {
    return r.querySelector(".customDo").value + "=" + r.querySelector(".customKey").value;
  });
  h.note("rows: " + shown.join(", "));
  var defaults = t.win.VSC.defaultKeyBindings();
  h.check("one row per default shortcut", rows.length, defaults.length);
  h.check("Save shows no unsaved changes on load", dirty(t), false);
  h.shot(t, "options-settings");
  await press(h, t, t.doc.getElementById("tab-advanced"));
  h.check("advanced tab shown", t.win.getComputedStyle(t.doc.getElementById("panel-advanced")).display !== "none", true);
  h.shot(t, "options-advanced");
});

test("settings: record a key, save, use it", async function (h) {
  var t = await openOptions(h);
  var input = t.doc.getElementById("faster").querySelector(".customKey");
  input.focus();
  await t.key("f", { target: input });
  h.check("field shows the key", input.value, "F");
  h.check("Save shows unsaved changes", dirty(t), true);
  await save(h, t);
  h.check("Save state after saving", dirty(t), false);
  h.check("stored", [binding(h, "faster").code, binding(h, "faster").displayKey], ["KeyF", "f"]);
  var pl = await player(h);
  await pl.t.key("f");
  h.check("F speeds up", pl.v.playbackRate, 1.1);
  await pl.t.key("d");
  h.check("D no longer does", pl.v.playbackRate, 1.1);
});

test("settings: shortcut with a modifier", async function (h) {
  var t = await openOptions(h);
  var input = t.doc.getElementById("faster").querySelector(".customKey");
  input.focus();
  await t.key("f", { target: input, shift: true });
  h.note("Shift+F shows as " + JSON.stringify(input.value) + ", modifiers " + JSON.stringify(input.modifiers));
  await save(h, t);
  h.note("stored: " + JSON.stringify(binding(h, "faster")));
  var pl = await player(h);
  await pl.t.key("f", { shift: true });
  h.check("Shift+F speeds up", pl.v.playbackRate, 1.1);
  await pl.t.key("f");
  h.check("F alone does not", pl.v.playbackRate, 1.1);
});

test("settings: Backspace clears, Escape disables", async function (h) {
  var t = await openOptions(h);
  var slower = t.doc.getElementById("slower").querySelector(".customKey");
  slower.focus();
  await t.key("Backspace", { target: slower });
  h.check("Backspace empties the field", slower.value, "");
  var rewind = t.doc.getElementById("rewind").querySelector(".customKey");
  rewind.focus();
  await t.key("Escape", { target: rewind });
  h.check("Escape shows none", rewind.value, "none");
  await save(h, t);
  h.note("stored slower " + JSON.stringify(binding(h, "slower")) + ", rewind " + JSON.stringify(binding(h, "rewind")));
  var pl = await player(h);
  pl.v.currentTime = 20;
  await h.sleep(200);
  await pl.t.key("s");
  h.check("S does nothing", pl.v.playbackRate, 1);
  var before = pl.v.currentTime;
  await pl.t.key("z");
  h.ok("Z does nothing", pl.v.currentTime >= before - 0.5, [before, pl.v.currentTime]);
  var u = await openOptions(h);
  h.note("reopened: slower shows " + JSON.stringify(u.doc.getElementById("slower").querySelector(".customKey").value) +
    ", rewind shows " + JSON.stringify(u.doc.getElementById("rewind").querySelector(".customKey").value));
});

test("settings: record a wheel notch, use it over the controller", async function (h) {
  var t = await openOptions(h);
  var input = t.doc.getElementById("faster").querySelector(".customKey");
  input.scrollIntoView({ block: "center" });
  await h.sleep(150);
  input.focus();
  var top0 = t.doc.getElementById("vsc-viewport").scrollTop;
  await t.wheel(input, -1, { after: 300 });
  h.check("field shows the wheel", input.value, "Wheel Up");
  h.check("no touchpad warning for a notch", !!input.parentNode.querySelector(".shortcut-warning"), false);
  h.check("recording does not scroll the page", t.doc.getElementById("vsc-viewport").scrollTop, top0);
  await t.wheel(input, -30, { pixels: true, after: 300 });
  var warn = input.parentNode.querySelector(".shortcut-warning");
  h.note("pixel scroll: field " + JSON.stringify(input.value) + ", warning " + JSON.stringify(warn && warn.textContent));
  h.ok("smooth scroll warns", !!warn);
  h.shot(t, "options-wheel-warning");
  await t.wheel(input, -1, { after: 300 });
  await save(h, t);
  h.check("stored", binding(h, "faster").code, "WheelUp");
  var pl = await player(h, "m=webm&tall=1");
  var badge = h.xray(h.page(pl.v).vsc.div).querySelector(".vsc-draggable");
  await pl.t.move(badge, { after: 700 });
  await pl.t.wheel(badge, -3, { after: 300 });
  h.check("wheel up over the controller", pl.v.playbackRate, 1.1);
  await pl.t.key("d");
  h.check("D is free now", pl.v.playbackRate, 1.1);
});

test("settings: add and remove a shortcut", async function (h) {
  var t = await openOptions(h);
  var before = t.doc.querySelectorAll(".customs").length;
  await press(h, t, t.doc.getElementById("add"));
  var rows = t.doc.querySelectorAll(".customs");
  h.check("Add New makes a row", rows.length, before + 1);
  var row = rows[rows.length - 1];
  var sel = row.querySelector(".customDo");
  sel.value = "pause";
  sel.dispatchEvent(new t.win.Event("change", { bubbles: true }));
  h.check("pause hides the value field", row.querySelector(".customValue").style.display, "none");
  var input = row.querySelector(".customKey");
  input.focus();
  await t.key("p", { target: input });
  await save(h, t);
  h.check("stored", binding(h, "pause") && binding(h, "pause").code, "KeyP");
  var pl = await player(h);
  await pl.v.play();
  await h.sleep(300);
  await pl.t.key("p", { after: 300 });
  h.check("P pauses", pl.v.paused, true);
  await press(h, t, row.querySelector(".removeParent"));
  h.check("row removed", t.doc.querySelectorAll(".customs").length, before);
  await save(h, t);
  h.check("pause binding gone", binding(h, "pause"), null);
});

test("settings: same key on two shortcuts", async function (h) {
  var t = await openOptions(h);
  var input = t.doc.getElementById("faster").querySelector(".customKey");
  input.focus();
  await t.key("s", { target: input });
  var warn = input.parentNode.querySelector(".shortcut-duplicate");
  h.check("a note says the key is taken", warn && warn.textContent, "Not used: this key is already set for \"Decrease speed\" above.");
  h.shot(t, "options-duplicate");
  await save(h, t);
  h.check("saved all the same", binding(h, "faster").code, "KeyS");
  var pl = await player(h);
  await pl.t.key("s", { after: 200 });
  h.check("S does what the note says", pl.v.playbackRate, 0.9);
});

test("settings: checkboxes and numbers", async function (h) {
  var t = await openOptions(h);
  var remember = t.doc.getElementById("rememberSpeed");
  var hidden = t.doc.getElementById("startHidden");
  var r0 = remember.checked, s0 = hidden.checked;
  await press(h, t, remember);
  await press(h, t, hidden);
  h.check("checkboxes flip on click", [remember.checked, hidden.checked], [!r0, !s0]);
  await press(h, t, t.doc.getElementById("tab-advanced"));
  typeInto(t, t.doc.getElementById("controllerOpacity"), "0.5");
  typeInto(t, t.doc.getElementById("controllerButtonSize"), "20");
  await save(h, t);
  h.check("stored", [stored(h, "rememberSpeed"), stored(h, "startHidden"), stored(h, "controllerOpacity"), stored(h, "controllerButtonSize")],
    [!r0, !s0, 0.5, 20]);
  typeInto(t, t.doc.getElementById("controllerOpacity"), "abc");
  typeInto(t, t.doc.getElementById("controllerButtonSize"), "-5");
  await save(h, t);
  h.check("opacity abc and size -5 are refused", statusText(t), "Error: Controller opacity must be a number from 0 to 1.");
  h.check("nothing of it is stored", [stored(h, "controllerOpacity"), stored(h, "controllerButtonSize")], [0.5, 20]);
  h.check("Save still shows unsaved changes", dirty(t), true);
});

test("settings: site rules editor", async function (h) {
  var t = await openOptions(h);
  await press(h, t, t.doc.getElementById("tab-advanced"));
  var rowsBefore = t.doc.querySelectorAll(".row.site-rule").length;
  h.note("default site rules shown: " + rowsBefore);
  await press(h, t, t.doc.getElementById("add-site-rule"));
  var rows = t.doc.querySelectorAll(".row.site-rule");
  var off = rows[rows.length - 1];
  typeInto(t, off.querySelector(".rulePattern"), "127.0.0.3");
  await press(h, t, off.querySelector(".ruleDisabled"));
  await press(h, t, t.doc.getElementById("add-site-rule"));
  rows = t.doc.querySelectorAll(".row.site-rule");
  var fast = rows[rows.length - 1];
  typeInto(t, fast.querySelector(".rulePattern"), "127.0.0.2");
  typeInto(t, fast.querySelector(".ruleSpeed"), "1.5");
  await save(h, t);
  var rules = stored(h, "siteRules") || [];
  h.note("stored rules: " + JSON.stringify(rules.slice(-2)));
  h.ok("both rules stored", rules.some(function (r) { return r.pattern === "127.0.0.3" && r.enabled === false; }) &&
    rules.some(function (r) { return r.pattern === "127.0.0.2" && r.speed === 1.5; }), rules);
  var a = await h.open(h.url("/basic?m=webm", "127.0.0.3"));
  await a.ready(null, { managed: false });
  await h.sleep(1200);
  h.check("disabled site: no controller", a.state().attached === true, false);
  var b = await player(h, "m=webm", "127.0.0.2");
  await h.sleep(500);
  h.check("speed rule: starts at 1.5", b.v.playbackRate, 1.5);
  // Bad input
  typeInto(t, fast.querySelector(".rulePattern"), "/[/");
  var kept = JSON.stringify(stored(h, "siteRules"));
  await save(h, t);
  h.note("bad regex: status " + JSON.stringify(statusText(t)));
  h.check("bad regex: nothing saved", JSON.stringify(stored(h, "siteRules")), kept);
  h.check("bad regex: Save still shows unsaved changes", dirty(t), true);
  typeInto(t, fast.querySelector(".rulePattern"), "127.0.0.2");
  typeInto(t, fast.querySelector(".ruleSpeed"), "40");
  await save(h, t);
  h.note("speed 40: status " + JSON.stringify(statusText(t)));
  h.check("speed out of range: nothing saved", JSON.stringify(stored(h, "siteRules")), kept);
  h.shot(t, "options-site-rules");
});

test("settings: custom CSS, live and invalid", async function (h) {
  var pl = await player(h);
  var t = await openOptions(h);
  await press(h, t, t.doc.getElementById("tab-advanced"));
  var css = t.doc.getElementById("controllerCSS");
  typeInto(t, css, ".vsc-controller .vsc-draggable { color: rgb(255, 0, 0) !important; }");
  await save(h, t);
  var badge = h.xray(h.page(pl.v).vsc.div).querySelector(".vsc-draggable");
  h.check("open page restyled live", pl.t.win.getComputedStyle(badge).color, "rgb(255, 0, 0)");
  var kept = stored(h, "customCSS");
  typeInto(t, css, ".vsc-controller { color: red; ");
  h.note("unclosed rule: validation " + JSON.stringify(t.doc.getElementById("cssValidation").textContent));
  await save(h, t);
  h.note("unclosed rule: status " + JSON.stringify(statusText(t)) + ", stored changed " + (stored(h, "customCSS") !== kept));
  typeInto(t, css, "@import url(http://127.0.0.1:" + config.port + "/x.css); .vsc-controller .vsc-draggable { color: rgb(0, 128, 0) !important; }");
  await save(h, t);
  await h.sleep(300);
  h.note("@import: badge color " + pl.t.win.getComputedStyle(badge).color);
});

test("settings: restore defaults", async function (h) {
  var t = await openOptions(h);
  var input = t.doc.getElementById("faster").querySelector(".customKey");
  input.focus();
  await t.key("f", { target: input });
  await save(h, t);
  h.check("changed first", binding(h, "faster").code, "KeyF");
  await menuItem(h, t, "restore");
  await h.sleep(800);
  h.check("restored, nothing left to save", dirty(t), false);
  h.check("faster back on D", (binding(h, "faster") || { code: "KeyD" }).code, "KeyD");
  h.check("field shows D", t.doc.getElementById("faster").querySelector(".customKey").value, "D");
  h.check("one row per default shortcut", t.doc.querySelectorAll(".customs").length, t.win.VSC.defaultKeyBindings().length);
});

test("settings: import a settings file", async function (h) {
  var t = await openOptions(h);
  var bindings = JSON.parse(JSON.stringify(t.win.VSC.defaultKeyBindings()));
  bindings.forEach(function (b) { if (b.action === "faster") { b.code = "KeyF"; b.displayKey = "f"; b.keyCode = 70; b.key = 70; } });
  var file = new t.win.File([JSON.stringify({ keyBindings: bindings, rememberSpeed: true })], "vsc.json", { type: "application/json" });
  var input = t.doc.getElementById("importFile");
  input.mozSetFileArray([file]);
  input.dispatchEvent(new t.win.Event("change", { bubbles: true }));
  await h.sleep(1000);
  h.note("import: status " + JSON.stringify(statusText(t)));
  h.check("imported", [binding(h, "faster") && binding(h, "faster").code, stored(h, "rememberSpeed")], ["KeyF", true]);
  h.check("page shows the imported key", t.doc.getElementById("faster").querySelector(".customKey").value, "F");
  var bad = new t.win.File(["not json"], "bad.json", { type: "application/json" });
  input.mozSetFileArray([bad]);
  input.dispatchEvent(new t.win.Event("change", { bubbles: true }));
  await h.sleep(800);
  h.note("bad file: status " + JSON.stringify(statusText(t)));
  h.check("bad file changes nothing", binding(h, "faster").code, "KeyF");
});

test("settings: export a settings file", async function (h) {
  var t = await openOptions(h);
  await menuItem(h, t, "export");
  var f = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  f.initWithPath(config.out);
  f.append("videospeed-settings.json");
  var found = false;
  try {
    await h.until(function () { return f.exists() && f.fileSize > 0; }, 8000, "the exported file");
    found = true;
  } catch (e) {}
  h.note("export: status " + JSON.stringify(statusText(t)) + ", file " + (found ? f.fileSize + " bytes" : "missing"));
  h.ok("export wrote a file", found);
  if (found) {
    var OS = Cu.import("resource://gre/modules/osfile.jsm", {}).OS;
    var text = await OS.File.read(f.path, { encoding: "utf-8" });
    var json = JSON.parse(text);
    h.ok("file holds the key bindings", Array.isArray(json.keyBindings) && json.keyBindings.length > 0, Object.keys(json));
  }
});

test("settings: FAQ links, tabs and wheel scrolling", async function (h) {
  var t = await openOptions(h);
  var viewport = t.doc.getElementById("vsc-viewport");
  h.ok("viewport focused on load", t.doc.activeElement === viewport, t.doc.activeElement && t.doc.activeElement.id);
  var y0 = viewport.scrollTop;
  await t.wheel(viewport, 5, { after: 500 });
  h.ok("wheel scrolls the page", viewport.scrollTop > y0, viewport.scrollTop);
  await press(h, t, t.doc.getElementById("tab-faq"));
  h.check("FAQ tab shown", t.win.getComputedStyle(t.doc.getElementById("panel-faq")).display !== "none", true);
  var links = t.doc.querySelectorAll('#panel-faq a[href^="#faq-"]');
  h.note("FAQ links: " + links.length);
  if (links.length) {
    var link = links[links.length - 1];
    var target = t.doc.getElementById(link.getAttribute("href").slice(1));
    viewport.scrollTop = 0;
    await h.sleep(200);
    await press(h, t, link, "FAQ link");
    await h.sleep(600);
    var r = target.getBoundingClientRect();
    h.note("after clicking " + link.getAttribute("href") + ": target top " + Math.round(r.top) + ", viewport scrollTop " + viewport.scrollTop);
    h.ok("FAQ link scrolls its answer into view", r.top >= -5 && r.top < t.win.innerHeight - 40, r.top);
  }
  h.shot(t, "options-faq");
});

test("settings: speed fields take numbers only", async function (h) {
  var t = await openOptions(h);
  var value = t.doc.getElementById("faster").querySelector(".customValue");
  value.focus();
  value.value = "";
  // Trusted keypresses reach the text editor, which types the character
  // unless the page's filter cancelled the event first.
  var type1 = function (ch) {
    value.dispatchEvent(new t.win.KeyboardEvent("keypress", { key: ch, charCode: ch.charCodeAt(0), bubbles: true, cancelable: true }));
  };
  h.note("has beforeinput: " + ("onbeforeinput" in value));
  ["1", "a", ".", "-", "5", ".", "e"].forEach(type1);
  h.check("typing 1 a . - 5 . e leaves 1.5", value.value, "1.5");
});

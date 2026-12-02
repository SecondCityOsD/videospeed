// Video Speed Controller — default preferences (upstream 0.11.2 DEFAULT_SETTINGS)
pref("extensions.videospeed.enabled", true);
pref("extensions.videospeed.lastSpeed", "1.0");
pref("extensions.videospeed.rememberSpeed", false);
pref("extensions.videospeed.exclusiveKeys", false);
pref("extensions.videospeed.audioBoolean", true);
pref("extensions.videospeed.startHidden", false);
pref("extensions.videospeed.controllerOpacity", "0.3");
pref("extensions.videospeed.controllerButtonSize", 14);
pref("extensions.videospeed.customCSS", "");
pref("extensions.videospeed.logLevel", 3);
pref("extensions.videospeed.schemaVersion", 1);
// Empty: the page falls back to the built-in v2 default bindings.
pref("extensions.videospeed.keyBindings", "[]");
// Empty: no saved rules, so the default rules apply (site-pattern.js
// DEFAULT_SITE_RULES), as upstream applies them without storing them. A saved
// list is never empty text, so libpref (which drops a user value equal to the
// default) keeps every saved list, the default rules included.
pref("extensions.videospeed.siteRules", "");
// Legacy; read as disabled rules only while no siteRules are saved.
pref("extensions.videospeed.blacklist", "imgur.com\nteams.microsoft.com\nmeet.google.com");

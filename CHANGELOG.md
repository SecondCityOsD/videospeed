# Changelog

## 0.12.0

Now based on upstream [Video Speed Controller 0.12.0](https://github.com/igrigorik/videospeed).

#### Fixes / changes

- The mouse wheel over the controller no longer changes the speed by itself; to get it back, add it as a shortcut: Settings → Shortcuts, click a key field and scroll over it (any action, also with Alt or Shift)
- Changing the speed briefly shows a hidden controller
- Disabling a site also covers the players embedded in it
- Speeds above 2x hold on Twitch and similar players
- Your speed survives quick repeated skips on players that reset it at every seek (ARD, ZDF)
- Controller buttons work on Instagram; New York Times players get a controller
- Players built as web components are found right away, and typing in their text boxes no longer triggers shortcuts
- Controllers of finished ads no longer cover the next video
- Controllers in `blob:` and `data:` frames are styled, and shortcuts work in them
- The controller no longer waits for a slow page to finish loading
- A speed picked with a site's own key or menu is no longer undone on busy pages (YouTube, TED)
- The controller sits in the corner of the video and follows it when the page scrolls or moves it
- The controller shows in fullscreen on Twitch, archive.org and the New York Times
- Pages that rewrite themselves while loading keep the controller and the shortcuts
- A controller removed by the page comes back
- No more "failed to load" errors in the console
- The badge shows the real speed at the browser's limits (0.25x and 5x)
- Settings page: recording or clearing a shortcut enables the Save button; numbers are checked before saving; a key used twice is pointed out

#### Closed as fixed (upstream):

- [Mouse wheel over the controller changes the speed by accident](https://github.com/igrigorik/videospeed/issues/1352)
- [No way to turn the mouse wheel off](https://github.com/igrigorik/videospeed/issues/1646)
- [Show the controller for a moment when changing the speed with keys](https://github.com/igrigorik/videospeed/issues/1625)
- [Site rules do not disable players embedded in a site](https://github.com/igrigorik/videospeed/issues/1634)
- [Twitch limited to 2x](https://github.com/igrigorik/videospeed/issues/1651)
- [Speed resets when skipping several times in a row](https://github.com/igrigorik/videospeed/issues/1617)
- [Instagram Reels: controller buttons not clickable](https://github.com/igrigorik/videospeed/issues/1657)
- [Shortcuts fire while typing Bilibili comments](https://github.com/igrigorik/videospeed/issues/1614)
- [Memory leak on busy or background tabs](https://github.com/igrigorik/videospeed/issues/1678)

#### Commits history since last version

- https://github.com/SecondCityOsD/videospeed/compare/videospeed0.11.2...videospeed0.12.0

## 0.11.2

Now based on upstream [Video Speed Controller 0.11.2](https://github.com/igrigorik/videospeed).

#### Fixes / changes

- Pages get only what they run on: the speed to start at and the controller preferences; a page can save a speed only while "Remember playback speed" is on (upstream's settings hardening)
- Toolbar panel commands are rebuilt before they reach a page; speed buttons pressed while a page is still starting no longer raise an error
- Saving exactly the default site rules no longer brings back, at the next start, sites disabled in older versions
- Settings saved together reach open pages as one change

#### Commits history since last version

- https://github.com/SecondCityOsD/videospeed/compare/videospeed0.11.1...videospeed0.11.2

## 0.11.1

Now based on upstream [Video Speed Controller 0.11.1](https://github.com/igrigorik/videospeed).

#### Fixes / changes

- New speed engine: keeps speeds picked in a player's own menu, re-applies yours when a site resets it (up to 4 times per conflict)
- New settings page: site rules (per-site speed or disable), exclusive shortcuts, controller CSS editor, import/export/reset, FAQ
- Shortcuts are recorded by physical key, with Ctrl/Alt/Shift; existing shortcuts and disabled-sites list are converted
- Remembered speed is saved only for your own changes and no longer changes other open tabs
- `R` resets to 1.0x, press again to go back; `V` flips what is showing
- Drag the controller by its speed badge; double-click the badge to reset
- Controller stays visible on pages that restyle or rewrite themselves (e.g. VORAPIS V3)
- Toolbar panel refreshes on every opening and reaches players in frames
- Default disabled sites: imgur, Microsoft Teams, Google Meet (no longer Instagram, x.com)
- Automatic updates through the Add-ons Manager — versions before 0.11.1 can't check, so install this one manually once; settings are kept
- Pale Moon 28–35, Basilisk 52–56

#### Closed as fixed (upstream):

- [YouTube click-and-hold / Space hold-for-2x](https://github.com/igrigorik/videospeed/issues/1554)
- [Arrow-key seeking and progress-bar clicks reset the speed](https://github.com/igrigorik/videospeed/issues/1546)
- [Speed forced at page load / native speed menu choices not kept](https://github.com/igrigorik/videospeed/issues/1521)
- [Remembered speed bleeds into other open tabs](https://github.com/igrigorik/videospeed/issues/1559)
- [Remembered speed lost when seeking resets playback to 1x](https://github.com/igrigorik/videospeed/issues/1600)
- [Granular speeds lost on players that clamp speed changes](https://github.com/igrigorik/videospeed/issues/1606)
- [`V` show/hide fights the player's auto-hiding controls](https://github.com/igrigorik/videospeed/issues/1584)
- [Controller centered or offset in flex/grid layouts](https://github.com/igrigorik/videospeed/issues/1557)
- [Controller missing in YouTube embeds](https://github.com/igrigorik/videospeed/issues/1501)
- [Ctrl+wheel / pinch zoom over the controller changes speed](https://github.com/igrigorik/videospeed/issues/1539)
- [Bilibili scroll-to-volume broken](https://github.com/igrigorik/videospeed/issues/1598)

#### Commits history since last version

- https://github.com/SecondCityOsD/videospeed/compare/videospeed0.9.1...videospeed0.11.1

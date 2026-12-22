// Test pages for the real-browser test (run.mjs serves them on three
// loopback origins). Media: W3C's long-standing samples on media.w3.org.
// Query parameters pick the variant; every page sets document.title once
// its media can play, so a test can wait for it.

export const MEDIA = {
  webm: 'https://media.w3.org/2010/05/sintel/trailer.webm', // 52 s, VP8/Vorbis
  mp4: 'https://media.w3.org/2010/05/sintel/trailer.mp4', // 52 s, H.264/AAC
  long: 'https://media.w3.org/2010/05/video/movie_300.webm', // 300 s
  bunny: 'https://media.w3.org/2010/05/bunny/trailer.mp4', // 33 s
  audio: 'https://media.w3.org/2010/07/bunny/04-Death_Becomes_Fur.oga',
  audiomp4: 'https://media.w3.org/2010/07/bunny/04-Death_Becomes_Fur.mp4',
};

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function doc(title, body, { head = '', script = '' } = {}) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
  body { font: 14px sans-serif; margin: 20px; }
  video { width: 640px; height: 360px; background: #000; display: block; }
  .tall { height: 2000px; }
</style>${head}</head>
<body>${body}
<script>
// Every page: report when each media element can play (data-ready="1").
(function () {
  function mark(m) { m.setAttribute('data-ready', '1'); }
  document.addEventListener('canplay', function (e) { mark(e.target); }, true);
  document.addEventListener('loadeddata', function (e) { mark(e.target); }, true);
})();
${script}
</script></body></html>`;
}

function mediaTag(kind, { id = 'v', controls = true, autoplay = false, loop = true, muted = false, extra = '' } = {}) {
  const src = MEDIA[kind] || MEDIA.webm;
  const tag = kind.startsWith('audio') ? 'audio' : 'video';
  const attrs = [`id="${id}"`, `src="${esc(src)}"`, 'preload="auto"',
    controls && 'controls', autoplay && 'autoplay', loop && 'loop', muted && 'muted', extra].filter(Boolean).join(' ');
  return `<${tag} ${attrs}></${tag}>`;
}

const flag = (q, name, fallback = false) => (q.has(name) ? q.get(name) !== '0' : fallback);

// Player libraries as sites ship them: the library's own build from a CDN
// (major-version ranges, the newest of each), over public test streams.
const STREAMS = {
  hls: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', // Big Buck Bunny, HLS
  dash: 'https://dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd', // Big Buck Bunny, DASH
};
const CDN = 'https://cdn.jsdelivr.net/npm/';
const LIBS = {
  videojs: {
    css: [CDN + 'video.js@8/dist/video-js.min.css'], js: [CDN + 'video.js@8/dist/video.min.js'],
    body: `<video id="p" class="video-js" controls preload="auto" width="640" height="360"><source src="${STREAMS.hls}" type="application/x-mpegURL"></video>`,
    init: "window.player = videojs('p', { playbackRates: [0.5, 1, 1.5, 2] });",
  },
  videojs7: {
    css: [CDN + 'video.js@7/dist/video-js.min.css'], js: [CDN + 'video.js@7/dist/video.min.js'],
    body: `<video id="p" class="video-js" controls preload="auto" width="640" height="360"><source src="${STREAMS.hls}" type="application/x-mpegURL"></video>`,
    init: "window.player = videojs('p', { playbackRates: [0.5, 1, 1.5, 2] });",
  },
  plyr: {
    css: [CDN + 'plyr@3/dist/plyr.css'], js: [CDN + 'plyr@3/dist/plyr.polyfilled.min.js'],
    body: `<div style="width:640px"><video id="p" playsinline controls><source src="${MEDIA.mp4}" type="video/mp4"></video></div>`,
    init: "window.player = new Plyr('#p', { speed: { selected: 1, options: [0.5, 1, 1.5, 2] } });",
  },
  hlsjs: {
    js: [CDN + 'hls.js@1/dist/hls.min.js'],
    body: '<video id="p" controls width="640" height="360"></video>',
    init: `var hls = new Hls(); hls.loadSource('${STREAMS.hls}'); hls.attachMedia(document.getElementById('p'));`,
  },
  dashjs: {
    js: [CDN + 'dashjs@4/dist/dash.all.min.js'],
    body: '<video id="p" controls width="640" height="360"></video>',
    init: `window.player = dashjs.MediaPlayer().create(); player.initialize(document.getElementById('p'), '${STREAMS.dash}', false);`,
  },
  shaka: {
    css: [CDN + 'shaka-player@4/dist/controls.css'], js: [CDN + 'shaka-player@4/dist/shaka-player.ui.js'],
    body: '<div id="box" style="width:640px;height:360px"><video id="p" style="width:100%;height:100%"></video></div>',
    init: `shaka.polyfill.installAll(); var v = document.getElementById('p'); var p = new shaka.Player(); var ui = new shaka.ui.Overlay(p, document.getElementById('box'), v);
      p.attach(v).then(function () { return p.load('${STREAMS.dash}'); }).catch(function (e) { document.title = 'shaka error ' + (e && e.code); });`,
  },
  mediaelement: {
    css: [CDN + 'mediaelement@7/build/mediaelementplayer.min.css'], js: [CDN + 'mediaelement@7/build/mediaelement-and-player.min.js'],
    body: `<video id="p" width="640" height="360" controls preload="auto"><source src="${MEDIA.mp4}" type="video/mp4"></video>`,
    init: "window.player = new MediaElementPlayer('p', {});",
  },
  clappr: {
    js: [CDN + '@clappr/player@0/dist/clappr.min.js'],
    body: '<div id="p"></div>',
    init: `window.player = new Clappr.Player({ source: '${MEDIA.mp4}', parentId: '#p', width: 640, height: 360 });`,
  },
  mediachrome: {
    module: CDN + 'media-chrome@4/+esm',
    body: `<media-controller style="width:640px;height:360px"><video slot="media" src="${MEDIA.mp4}" preload="auto"></video>
      <media-control-bar><media-play-button></media-play-button><media-playback-rate-button></media-playback-rate-button><media-time-range></media-time-range><media-fullscreen-button></media-fullscreen-button></media-control-bar></media-controller>`,
  },
};

const PAGES = {
  // A player library built from its CDN release: /lib?name=videojs|plyr|...
  '/lib'(q) {
    const lib = LIBS[q.get('name')];
    if (!lib) return null;
    const css = (lib.css || []).map((h) => `<link rel="stylesheet" href="${esc(h)}">`).join('');
    const js = (lib.js || []).map((s) => `<script src="${esc(s)}"></script>`).join('');
    const mod = lib.module ? `<script type="module" src="${esc(lib.module)}"></script>` : '';
    return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(q.get('name'))}</title>${css}</head>
<body style="margin:20px;font:14px sans-serif"><h1>${esc(q.get('name'))}</h1>${lib.body}${js}${mod}
<script>window.addEventListener('error', function (e) { document.title = 'error: ' + e.message; });
try { ${lib.init || ''} } catch (e) { document.title = 'init error: ' + e.message; }</script></body></html>`;
  },

  // One player (video or audio), text fields below it, optional tall page.
  '/basic'(q) {
    const kind = q.get('m') || 'webm';
    return doc(`basic ${kind}`, `
      <h1>basic</h1>
      ${mediaTag(kind, { controls: flag(q, 'controls', true), autoplay: flag(q, 'autoplay'), muted: flag(q, 'muted') })}
      <p><input id="text" value=""> <textarea id="area"></textarea></p>
      <div id="editable" contenteditable="true" style="border:1px solid #888;min-height:2em">edit me</div>
      <p><input id="range" type="range"> <button id="button">button</button> <select id="select"><option>a</option></select></p>
      ${flag(q, 'tall') ? '<div class="tall"></div>' : ''}`);
  },

  // Two players on one page.
  '/two'(q) {
    return doc('two', `${mediaTag(q.get('m') || 'webm', { id: 'a' })}<br>${mediaTag(q.get('m2') || 'bunny', { id: 'b' })}`);
  },

  // A page that embeds /basic from another origin (`embed` = host:port of the frame).
  '/embed'(q, host) {
    const frameHost = q.get('frame') || host.replace('127.0.0.1', '127.0.0.2');
    const inner = `http://${frameHost}/basic?m=${encodeURIComponent(q.get('m') || 'webm')}`;
    return doc('embed', `
      <h1>embed</h1>
      <p><input id="text"></p>
      <iframe id="f" src="${esc(inner)}" width="700" height="560" style="border:2px solid #444"></iframe>`);
  },

  // Any address in a frame, as a foreign site embeds a player.
  '/iframe'(q) {
    return doc('iframe', `
      <h1>embedded player</h1>
      <p><input id="text"></p>
      <iframe id="f" src="${esc(q.get('src') || '')}" width="${Number(q.get('w')) || 800}" height="${Number(q.get('h')) || 450}"
        style="border:0" allow="autoplay; fullscreen" allowfullscreen></iframe>`);
  },

  // No media at all.
  '/empty'() {
    return doc('empty', '<h1>no media here</h1><p><input id="text"></p>');
  },

  // A player inside a shadow root. mode=open|closed; nest=1: a shadow root
  // inside the shadow root; slot=1: the video stays in the light DOM and is
  // slotted; late=1: the custom element is defined 1.5 s after load. Every
  // root lands in window.__roots (closed ones too, for the test).
  '/shadow'(q) {
    const video = JSON.stringify(mediaTag(q.get('m') || 'webm'));
    return doc('shadow', `
      <h1>shadow</h1>
      <x-player id="x">${flag(q, 'slot') ? mediaTag(q.get('m') || 'webm') : ''}</x-player>
      <p><input id="text"></p>`, { script: `
      var mode = ${JSON.stringify(q.get('mode') || 'open')};
      var nest = ${flag(q, 'nest')}, slot = ${flag(q, 'slot')}, late = ${flag(q, 'late')};
      window.__roots = [];
      function build(host) {
        var root = host.attachShadow({ mode: mode });
        __roots.push(root);
        if (slot) {
          root.innerHTML = '<div class="frame" style="border:4px solid #08f"><slot></slot></div><input id="sin">';
        } else if (nest) {
          root.innerHTML = '<div><y-inner id="y"></y-inner></div><input id="sin">';
          var inner = root.getElementById('y').attachShadow({ mode: mode });
          __roots.push(inner);
          inner.innerHTML = '<div class="box">' + ${video} + '</div><input id="sin2">';
        } else {
          root.innerHTML = '<div class="box" style="padding:6px;background:#eee">' + ${video} + '</div><input id="sin">';
        }
        var css = document.createElement('style');
        css.textContent = 'video { width: 640px; height: 360px; background: #000; display: block; }';
        root.appendChild(css);
      }
      function define() {
        if (window.customElements) {
          customElements.define('x-player', class extends HTMLElement {
            constructor() { super(); build(this); }
          });
        } else {
          build(document.getElementById('x'));
        }
      }
      if (late) setTimeout(define, 1500); else define();` });
  },

  // A player in a frame of some kind.
  '/frames'(q, host) {
    const kind = q.get('kind') || 'same';
    const m = q.get('m') || 'webm';
    const inner = `<!doctype html><html><head><style>video{width:600px;height:338px;display:block}</style></head><body>${mediaTag(m)}<input id="fin"></body></html>`;
    const frame = (attrs) => `<iframe id="f" ${attrs} width="660" height="420" style="border:2px solid #444"></iframe>`;
    let body = '';
    let script = '';
    switch (kind) {
      case 'same': body = frame(`src="/basic?m=${m}"`); break;
      case 'cross': body = frame(`src="http://${host.replace('127.0.0.1', '127.0.0.2')}/basic?m=${m}"`); break;
      case 'srcdoc': body = frame(`srcdoc="${esc(inner)}"`); break;
      case 'data': body = frame(`src="data:text/html;charset=utf-8,${encodeURIComponent(inner)}"`); break;
      case 'sandbox': body = frame(`sandbox="allow-scripts" src="/basic?m=${m}"`); break;
      case 'sandboxsame': body = frame(`sandbox="allow-scripts allow-same-origin" src="/basic?m=${m}"`); break;
      case 'blob':
        body = frame('');
        script = `document.getElementById('f').src = URL.createObjectURL(new Blob([${JSON.stringify(inner)}], { type: 'text/html' }));`;
        break;
      case 'blank':
        body = frame('');
        script = `(function () { var d = document.getElementById('f').contentDocument;
          d.body.innerHTML = ${JSON.stringify(mediaTag(m) + '<input id="fin">')}; })();
          document.getElementById('f').addEventListener('load', function () {
            var d = this.contentDocument;
            if (!d.querySelector('video')) d.body.innerHTML = ${JSON.stringify(mediaTag(m) + '<input id="fin">')};
          });`;
        break;
      case 'nested': {
        const depth = Number(q.get('depth') || 3);
        body = frame(`src="${depth > 1 ? `/frames?kind=nested&m=${m}&depth=${depth - 1}` : `/basic?m=${m}`}"`).replace('height="420"', `height="${420 + depth * 60}"`).replace('width="660"', `width="${660 + depth * 40}"`);
        break;
      }
      default: body = '<p>unknown kind</p>';
    }
    return doc(`frames ${kind}`, `<h1>frames ${esc(kind)}</h1><p><input id="text"></p>${body}`, { script });
  },

  // Layouts that are hard for an overlay.
  '/layout'(q) {
    const kind = q.get('kind') || 'plain';
    const v = (style) => mediaTag(q.get('m') || 'webm', { extra: style ? `style="${style}"` : '' });
    const layouts = {
      plain: v(''),
      transform: `<div style="transform: translate(40px, 30px) scale(0.9); transform-origin: 0 0">${v('')}</div>`,
      overflow: `<div style="overflow:hidden;width:480px;height:300px;position:relative;border:2px solid #444">${v('position:absolute;left:-60px;top:-30px')}</div>`,
      fixed: `${v('position:fixed;right:20px;bottom:20px;width:320px;height:180px;z-index:5')}<div class="tall"></div>`,
      sticky: `<div style="position:sticky;top:0;z-index:5;background:#fff">${v('')}</div><div class="tall"></div>`,
      overlay: `<div style="position:relative;width:640px;height:360px">${v('')}<div id="layer" style="position:absolute;left:0;top:0;right:0;bottom:0;z-index:${q.get('z') || 10};background:rgba(0,0,255,0.15)"></div></div>`,
      centered: `<div id="row" style="display:flex;justify-content:center;width:100%">${v('')}</div>`,
      tiny: v('width:120px;height:68px'),
      hidden: v('display:none'),
      rtl: v(''),
      relative: `<div style="position:relative;padding:30px;background:#eee"><p>above the video</p>${v('')}</div>`,
      // A scrolling box nothing in is positioned against.
      scrollbox: `<div id="box" style="overflow:auto;width:700px;height:400px;border:2px solid #444"><p>in the box</p>${v('')}<div class="tall"></div></div>`,
      // A container that is not where the video ends up.
      // Without a size until window.arrive(), and then by a stylesheet alone.
      late: `<style id="css">#v { width: 0 !important; height: 0 !important; }</style><div id="player">${v('')}</div>
        <script>window.arrive = function () { document.getElementById('css').sheet.deleteRule(0); };</script>`,
      table: `<table border="1" cellpadding="25"><tr><td>a cell</td><td>${v('')}</td></tr></table>`,
    };
    const body = layouts[kind] || '<p>unknown kind</p>';
    return doc(`layout ${kind}`, `<h1 id="top">layout ${esc(kind)}</h1>${body}<p><input id="text"></p>`)
      .replace('<html>', kind === 'rtl' ? '<html dir="rtl">' : '<html>');
  },

  // Pages that take their time. kind=load: the load event never comes (a
  // picture that is never answered). kind=stream: the page itself is never
  // finished, so not even DOMContentLoaded comes. kind=idle: the page's own
  // requestIdleCallback never calls back. kind=busy: like load, and 600 timer
  // loops keep every timer of the page waiting for seconds, as on ted.com.
  '/slow'(q) {
    const kind = q.get('kind') || 'load';
    const video = mediaTag(q.get('m') || 'webm');
    const heads = {
      idle: '<script>window.requestIdleCallback = function () { return 1; };</script>',
      busy: `<script>
        function work() { for (var end = performance.now() + 10; performance.now() < end;) {} setTimeout(work, 0); }
        for (var i = 0; i < 600; i++) setTimeout(work, 0);
      </script>`,
    };
    if (kind === 'stream') {
      const whole = doc('slow stream', `<h1>slow stream</h1>${video}`);
      return { body: whole.replace('</body></html>', '<p>and more to come</p>'), hold: true };
    }
    return doc(`slow ${kind}`, `<h1>slow ${esc(kind)}</h1>${video}${kind === 'idle' ? '' : '<img src="/never">'}`,
      { head: heads[kind] || '' });
  },
  '/never': () => ({ type: 'image/png', body: '', hold: true }),

  // Fullscreen targets: the video itself, a container around it, or a
  // container inside an open shadow root.
  '/fullscreen'(q) {
    const target = q.get('target') || 'container';
    const box = `<div id="box" style="position:relative;width:640px;height:360px;background:#000">${mediaTag(q.get('m') || 'webm', { extra: 'style="width:100%;height:100%"' })}<div style="position:absolute;bottom:0;left:0;right:0;height:30px;background:rgba(255,255,255,0.3)">custom controls</div></div>`;
    if (target === 'shadow') {
      return doc('fullscreen shadow', '<h1>fullscreen shadow</h1><div id="x"></div>', { script: `
        window.__roots = [document.getElementById('x').attachShadow({ mode: 'open' })];
        __roots[0].innerHTML = ${JSON.stringify(box)};` });
    }
    if (target === 'moved') {
      // position: fixed inside is measured from this one, in fullscreen too.
      return doc('fullscreen moved', `<h1>fullscreen moved</h1><div style="transform:translate(120px, 40px)">${box}</div>`);
    }
    return doc(`fullscreen ${target}`, `<h1>fullscreen ${esc(target)}</h1>${box}`);
  },

  // Players that come and go. kind=create (window.make()), many, nosrc, stream.
  '/dynamic'(q) {
    const kind = q.get('kind') || 'create';
    const m = q.get('m') || 'webm';
    if (kind === 'many') {
      let list = '';
      for (let i = 0; i < Number(q.get('n') || 24); i++) list += mediaTag(m, { id: `v${i}`, extra: 'style="width:200px;height:113px;display:inline-block;margin:2px" preload="metadata"' });
      return doc('many', `<h1>many</h1>${list}`);
    }
    if (kind === 'nosrc') return doc('nosrc', '<h1>nosrc</h1><video id="v" controls></video>');
    if (kind === 'stream') {
      return doc('stream', '<h1>stream</h1><canvas id="c" width="320" height="180"></canvas><video id="v" autoplay muted></video>', { script: `
        var c = document.getElementById('c'), g = c.getContext('2d'), n = 0;
        setInterval(function () { g.fillStyle = 'hsl(' + (n++ % 360) + ',80%,50%)'; g.fillRect(0, 0, 320, 180); }, 40);
        document.getElementById('v').srcObject = c.captureStream(25);` });
    }
    return doc('create', '<h1>create</h1><div id="slot"></div><div id="other"></div>', { script: `
      window.make = function (where) {
        var holder = document.createElement('div');
        holder.innerHTML = ${JSON.stringify(mediaTag(m, { id: 'v' }))};
        document.getElementById(where || 'slot').appendChild(holder.firstChild);
      };` });
  },

  // A single-page app: go(n) changes the URL with pushState and swaps the player.
  '/spa'(q) {
    return doc('spa', `<h1 id="h">spa</h1><div id="slot">${mediaTag(q.get('m') || 'webm')}</div>`, { script: `
      var sources = ${JSON.stringify([MEDIA.webm, MEDIA.bunny, MEDIA.mp4])};
      window.go = function (n, keepElement) {
        history.pushState({ n: n }, '', '/spa?p=' + n);
        document.getElementById('h').textContent = 'spa page ' + n;
        if (keepElement) { document.getElementById('v').src = sources[n % 3]; return; }
        document.getElementById('slot').innerHTML = '<video id="v" src="' + sources[n % 3] + '" controls loop preload="auto"></video>';
      };` });
  },

  // Plain pages for back/forward (bfcache) checks.
  '/nav'(q) {
    const p = q.get('p') || 'a';
    return { headers: { 'cache-control': 'private, max-age=0' }, body: doc(`nav ${p}`, `<h1>nav ${esc(p)}</h1>${mediaTag(p === 'a' ? 'webm' : 'bunny')}<p><a id="next" href="/nav?p=b">next</a></p>`) };
  },

  // document.open()/write() replaces the page 800 ms after load.
  '/rewrite'() {
    const replacement = `<!doctype html><html><head><title>rewritten</title><style>video{width:640px;height:360px;display:block}</style></head><body><h1>rewritten</h1>${mediaTag('bunny')}</body></html>`;
    return doc('rewrite', `<h1>before rewrite</h1>${mediaTag('webm')}`, { script: `
      setTimeout(function () { document.open(); document.write(${JSON.stringify(replacement)}); document.close(); }, 800);` });
  },

  // Pages that get in the way, on purpose.
  '/hostile'(q) {
    const kind = q.get('kind') || 'swallow';
    const scripts = {
      // Every key is caught first and stopped (some players and editors do this).
      swallow: `window.addEventListener('keydown', function (e) { e.stopImmediatePropagation(); }, true);`,
      // Speed writes are turned into 1.0 (a player that locks its speed).
      proto: `(function () { var d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'playbackRate');
        Object.defineProperty(HTMLMediaElement.prototype, 'playbackRate', { configurable: true, get: d.get,
          set: function (v) { window.__writes = (window.__writes || 0) + 1; d.set.call(this, 1); } }); })();`,
      // The page puts 1.0 back every 250 ms.
      fight: `window.__resets = 0; setInterval(function () { var v = document.getElementById('v');
        if (v.playbackRate !== 1) { window.__resets++; v.playbackRate = 1; } }, 250);`,
      // Removes every <style> and any element it does not know, as it appears.
      sweep: `window.__removed = 0; new MutationObserver(function (list) { list.forEach(function (r) {
        Array.prototype.forEach.call(r.addedNodes, function (n) {
          if (n.nodeType === 1 && (n.localName === 'style' || n.localName.indexOf('-') !== -1)) { window.__removed++; n.remove(); } }); }); })
        .observe(document.documentElement, { childList: true, subtree: true });`,
      // A page whose own global is called VSC.
      global: `Object.defineProperty(window, 'VSC', { value: Object.freeze({ site: 'mine' }), writable: false, configurable: false });`,
      // Every ratechange comes 600 ms late, as on ted.com and youtube.com. The
      // site has a speed key (>), a speed menu and a skip button of its own.
      late: `window.addEventListener('ratechange', function (e) {
          if (!e.isTrusted) return;
          e.stopImmediatePropagation();
          var v = e.target, due = performance.now() + 600;
          requestAnimationFrame(function look() { if (performance.now() < due) requestAnimationFrame(look); else v.dispatchEvent(new Event('ratechange')); });
        }, true);
        document.addEventListener('DOMContentLoaded', function () {
          var v = document.getElementById('v');
          var top = 80;
          var button = function (id, act) { var b = document.createElement('button'); b.id = b.textContent = id; b.onclick = act;
            b.style.cssText = 'position:fixed;right:8px;width:90px;height:32px;top:' + (top += 40) + 'px'; document.body.appendChild(b); };
          document.addEventListener('keydown', function (e) { if (e.key === '>') v.playbackRate = 1.5; });
          button('menu', function () {});
          button('choice', function () { v.playbackRate = 1.75; });
          button('skip', function () { v.currentTime += 1; v.playbackRate = 1; });
          button('nothing', function () {});
        });`,
      css: '',
    };
    const css = kind === 'css' ? `<style>
      * { margin: 0 !important; padding: 0 !important; box-sizing: border-box !important; font: 28px/1 serif !important; letter-spacing: 3px !important; }
      div, span { display: block !important; background: rgba(255,255,0,0.3) !important; border: 1px solid orange !important; }
      button { width: 90px !important; height: 50px !important; background: red !important; color: blue !important; border: 5px solid green !important; border-radius: 0 !important; }
      body * { position: static; transition: all 2s !important; }
    </style>` : '';
    return doc(`hostile ${kind}`, `<h1>hostile ${esc(kind)}</h1>${mediaTag(q.get('m') || 'webm')}<p><input id="text"></p>`,
      { head: css + (scripts[kind] ? `<script>${scripts[kind]}</script>` : '') });
  },

  // Stress pages. Every kind has a jank meter: window.__lag.max is how late
  // (ms) an every-50-ms timer ran at worst since __lagReset().
  // kind=plain: one player. kind=many&n=: n players of one clip the page
  // records itself (MediaRecorder; no network per player), __make() adds
  // one more. kind=deep: 40,000 elements and `roots` nested shadow roots
  // around the player. patch=: the page changes built-ins before anything
  // else runs, as some old libraries and polyfills do.
  '/stress'(q) {
    const kind = q.get('kind') || 'plain';
    const n = Math.min(Number(q.get('n') || 100), 400);
    const patches = {
      // Prototype/MooTools era: enumerable members on Object and Array.
      enumerable: `Object.prototype.extend = function () { return this; };
        Array.prototype.remove = function (x) { var i = this.indexOf(x); if (i !== -1) this.splice(i, 1); return this; };`,
      // zone.js style: every listener runs through a wrapper.
      zone: `(function () { var add = EventTarget.prototype.addEventListener, rem = EventTarget.prototype.removeEventListener;
        var wrapped = new WeakMap(); window.__zoneCalls = 0;
        function wrap(fn) { if (!fn) return fn; var w = wrapped.get(fn); if (w) return w;
          w = function (e) { window.__zoneCalls++; return typeof fn === 'function' ? fn.call(this, e) : fn.handleEvent(e); };
          wrapped.set(fn, w); return w; }
        EventTarget.prototype.addEventListener = function (type, fn, opts) { return add.call(this, type, wrap(fn), opts); };
        EventTarget.prototype.removeEventListener = function (type, fn, opts) { return rem.call(this, type, wrap(fn), opts); }; })();`,
      // A requestIdleCallback polyfill that waits a second.
      slowidle: `window.requestIdleCallback = function (cb) { return setTimeout(function () {
          cb({ didTimeout: false, timeRemaining: function () { return 50; } }); }, 1000); };
        window.cancelIdleCallback = function (id) { clearTimeout(id); };`,
      // A broken requestIdleCallback polyfill that never calls back.
      deadidle: `window.requestIdleCallback = function () { return 1; }; window.cancelIdleCallback = function () {};`,
    };
    const head = `<script>
      window.__lag = { max: 0, last: Date.now() };
      window.__lagReset = function () { __lag.max = 0; __lag.last = Date.now(); };
      setInterval(function () { var now = Date.now(); __lag.max = Math.max(__lag.max, now - __lag.last - 50); __lag.last = now; }, 50);
      ${patches[q.get('patch')] || ''}
    </script>`;
    if (kind === 'many') {
      return doc(`stress many ${n}`, `<h1>many</h1><div id="list"></div><p><input id="text"></p>`, { head, script: `
        function recorded(ms, done) {
          var c = document.createElement('canvas'); c.width = 160; c.height = 90;
          var g = c.getContext('2d'), k = 0;
          var timer = setInterval(function () { g.fillStyle = 'hsl(' + (k++ * 7 % 360) + ',80%,50%)'; g.fillRect(0, 0, 160, 90);
            g.fillStyle = '#fff'; g.font = '30px sans-serif'; g.fillText(String(k), 20, 60); }, 33);
          var stream = c.captureStream(30), rec;
          try { rec = new MediaRecorder(stream, { mimeType: 'video/webm' }); } catch (e) { rec = new MediaRecorder(stream); }
          var parts = [];
          rec.ondataavailable = function (e) { if (e.data && e.data.size) parts.push(e.data); };
          rec.onstop = function () { clearInterval(timer); done(URL.createObjectURL(new Blob(parts, { type: 'video/webm' }))); };
          rec.start(); setTimeout(function () { rec.stop(); }, ms);
        }
        window.__make = function () {
          var v = document.createElement('video');
          v.src = window.__src; v.preload = 'auto'; v.muted = true; v.loop = true; v.controls = true; // without controls = a "GIF video", which VSC skips
          v.style.cssText = 'width:120px;height:68px;display:inline-block;margin:2px';
          document.getElementById('list').appendChild(v);
          return v;
        };
        function start(src) {
          window.__src = src;
          for (var i = 0; i < ${n}; i++) __make().id = 'v' + i;
          document.title = 'many ready';
        }
        if (window.MediaRecorder && HTMLCanvasElement.prototype.captureStream) {
          try { recorded(3000, start); } catch (e) { start(${JSON.stringify(MEDIA.webm)}); }
        } else start(${JSON.stringify(MEDIA.webm)});` });
    }
    if (kind === 'deep') {
      const roots = Math.min(Number(q.get('roots') || 30), 200);
      return doc('stress deep', `<h1>deep</h1><div id="deep"></div><x-host id="host"></x-host><p><input id="text"></p>`, { head, script: `
        var html = '', row = new Array(201).join('<span>x</span>');
        for (var i = 0; i < 200; i++) html += '<section>' + row + '</section>';
        document.getElementById('deep').innerHTML = html;
        var host = document.getElementById('host');
        for (var d = 0; d < ${roots}; d++) {
          var r = host.attachShadow({ mode: 'open' });
          r.innerHTML = '<div><x-level></x-level></div>';
          host = r.querySelector('x-level');
        }
        host.attachShadow({ mode: 'open' }).innerHTML = ${JSON.stringify('<style>video{width:640px;height:360px;display:block}</style>' + mediaTag('webm'))};` });
    }
    return doc(`stress ${kind}`, `<h1>stress</h1><div id="a">${mediaTag(q.get('m') || 'webm')}</div><div id="b"></div><p><input id="text"></p>`, { head });
  },

  // A strict Content-Security-Policy (sent as a header): no scripts, no styles.
  '/csp'(q) {
    return {
      body: doc('csp', `<h1>csp</h1>${mediaTag(q.get('m') || 'webm')}`),
      headers: { 'content-security-policy': "default-src 'none'; media-src https://media.w3.org; script-src 'none'; style-src 'none'" },
    };
  },
};

/** The answer for a request: {status, type, body, headers, hold} or null (404).
 *  `hold`: send what there is and never finish. */
export function page(url, host) {
  const make = PAGES[url.pathname];
  if (!make) return null;
  const made = make(url.searchParams, host);
  return typeof made === 'string' ? { body: made } : made;
}
